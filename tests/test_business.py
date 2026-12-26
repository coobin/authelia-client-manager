"""Only read operations can reach the isolated business socket."""

import asyncio
import logging
import tempfile
from contextlib import asynccontextmanager

import httpx
import pytest
from acm import business
from acm.main import create_app

from tests.test_api import system  # noqa: F401

ORIGIN = "http://api.example.test:8098"
READ = "/api/v1/kingdee/objects"
PEER = "203.0.113.9"
TOKEN = "Bearer test-business-secret"
DATA = b'{"data":"' + b"z" * (2**21) + b'"}'


@pytest.fixture
async def bridge(request, monkeypatch):
    web, store, *_ = request.getfixturevalue("system")
    seen = []
    hanging = asyncio.Event()
    release = asyncio.Event()

    async def handle(reader, writer):
        try:
            raw = await reader.readuntil(b"\r\n\r\n")
            lines = raw.decode("ascii").split("\r\n")
            method, target, _ = lines[0].split(" ")
            headers = {
                k.lower(): v.strip()
                for line in lines[1:]
                if line
                for k, v in [line.split(":", 1)]
            }
            seen.append((method, target, headers))
            if target.endswith("delay"):
                hanging.set()
                await release.wait()
                return
            status = 200
            mime = "application/json; charset=utf-8"
            body = b'{"data":[]}'
            extra = ""
            if target.endswith("/busy"):
                status = 429
                extra = "Retry-After: 60\r\n"
                body = b'{"error":{"code":"RATE_LIMITED"}}'
            elif target.endswith("/redirect"):
                status = 302
                extra = "Location: http://private.invalid/\r\n"
            elif target.endswith("/html"):
                mime = "text/html"
            elif target.endswith("/large"):
                body = DATA
            elif "authorization" not in headers:
                status = 401
                body = b'{"error":{"code":"INVALID_CREDENTIAL"}}'
            writer.write(
                (
                    f"HTTP/1.1 {status} Reply\r\nContent-Type: {mime}\r\n"
                    f"Content-Length: {len(body)}\r\nX-Request-ID: test-id\r\n"
                    "Set-Cookie: unwanted=value\r\nCache-Control: public\r\n"
                    "X-Private: hidden\r\n" + extra + "\r\n"
                ).encode()
            )
            for index in range(0, len(body), 16384):
                writer.write(body[index : index + 16384])
                await writer.drain()
        finally:
            writer.close()
            await writer.wait_closed()

    with tempfile.TemporaryDirectory(dir="/tmp") as folder:
        path = folder + "/business.sock"
        monkeypatch.setenv("ACM_BUSINESS_SOCKET", path)
        monkeypatch.setenv("PORTAL_API_BASE", ORIGIN + "/")
        monkeypatch.setenv("ACM_ORIGIN", ORIGIN)
        server = await asyncio.start_unix_server(handle, path)

        @asynccontextmanager
        async def client(peer=PEER):
            app = create_app(store, web.app.state.agent)
            transport = httpx.ASGITransport(app, client=(peer, 2345))
            async with httpx.AsyncClient(
                base_url=ORIGIN, transport=transport, trust_env=False
            ) as c:
                yield c

        try:
            yield client, seen, hanging, path
        finally:
            release.set()
            server.close()
            await server.wait_closed()


async def test_uds_preserves_target_identity_status_and_large_response(bridge, caplog):
    client, seen, *_ = bridge
    url = READ + "?a=1&a=2&name=%E7%A4%BA%E4%BE%8B+x%20y&cursor=private-query%2F%3D"
    headers = {
        "Authorization": TOKEN,
        "X-User-Assertion": "test-proof",
        "Cookie": "acm_session=hidden; xg_admin_session=hidden",
        "X-CSRF-Token": "test-csrf",
        "X-Forwarded-For": "127.0.0.1",
        "X-Forwarded-Proto": "https",
        "X-Real-IP": "127.0.0.1",
        "X-Forwarded-Host": "internal",
        "X-Other": "unexpected",
    }
    async with client() as c:
        with caplog.at_level(logging.DEBUG):
            result = await c.get(url, headers=headers)
        assert result.status_code == 200
        assert seen == [
            (
                "GET",
                url,
                {
                    "host": "business.internal",
                    "x-real-ip": PEER,
                    "authorization": TOKEN,
                    "x-user-assertion": "test-proof",
                },
            )
        ]
        assert result.headers["content-type"] == "application/json; charset=utf-8"
        assert result.headers["cache-control"] == "no-store"
        assert result.headers["x-content-type-options"] == "nosniff"
        assert result.headers["x-request-id"] == "test-id"
        assert "set-cookie" not in result.headers and "x-private" not in result.headers
        # The outer ASGI test client logs its own URL, the worker transport must not.
        for record in caplog.records:
            if ORIGIN not in record.getMessage():
                assert "private-query" not in record.getMessage()
            assert TOKEN not in record.getMessage()
        denied = await c.get(READ, headers={"cookie": "acm_session=not-an-api-key"})
        assert denied.status_code == 401
        assert denied.json()["error"]["code"] == "INVALID_CREDENTIAL"
        busy = await c.get(READ + "/busy")
        assert busy.status_code == 429
        assert busy.headers["retry-after"] == "60"
        assert busy.json()["error"]["code"] == "RATE_LIMITED"
        large = await c.get(READ + "/large")
        assert large.content == DATA and int(large.headers["content-length"]) == len(
            DATA
        )
        for target in ("/redirect", "/html"):
            blocked = await c.get(READ + target)
            assert blocked.status_code == 502 and "location" not in blocked.headers
            assert "private.invalid" not in blocked.text
        assert len(seen) == 6


async def test_untrusted_business_requests_and_unrelated_routes_do_not_reach_socket(
    bridge,
):
    client, seen, *_ = bridge
    async with client() as c:
        for name in (
            "origin",
            "remote-user",
            "x-employee-id",
            "x-chency-mcp-user",
            "x-chency-mcp-delegated",
            "x-user-id",
            "x-employee-number",
        ):
            assert (await c.get(READ, headers={name: ORIGIN})).status_code == 403
        for name in (
            "authorization",
            "x-user-assertion",
            "cookie",
            "host",
            "x-real-ip",
            "x-forwarded-proto",
            "x-csrf-token",
        ):
            result = await c.get(READ, headers=[(name, "first"), (name, "second")])
            assert result.status_code == 400, name
        assert (
            await c.get(READ, headers={"host": "api.example.test:8106"})
        ).status_code == 403
        assert (await c.get(READ, headers={"content-length": "0"})).status_code == 400
        assert (
            await c.get(READ, headers={"transfer-encoding": "chunked"})
        ).status_code == 400
        assert (await c.request("GET", READ, content=b"x")).status_code == 400
        for method in ("HEAD", "OPTIONS", "POST", "PUT", "DELETE", "PATCH"):
            assert (
                await c.request(method, READ, headers={"origin": ORIGIN})
            ).status_code == 405
        for invalid in (
            "/api/v1",
            "/api/v1/",
            "/api/v1/foo%2Fbar",
            "/api/v1/%2e%2e/admin",
            "/api/v1/foo\\bar",
            "/api/v1//foo",
            "/api/v1/%66oo",
            READ + "?q=" + "0" * 2400,
        ):
            assert (await c.get(invalid)).status_code == 400, invalid
        for other in ("/api/management/v1/state", "/api/access/state", "/api/me"):
            assert (await c.get(other)).status_code == 401
        for other in ("/admin/v1/state", "/manage", "/catalog", "/api/v11/hello"):
            assert (await c.get(other)).status_code == 404
    async with client("invalid-peer") as c:
        assert (await c.get(READ)).status_code == 400
    assert not seen


def test_dot_segments_rejected_before_url_normalization():
    for path in ("/api/v1/a/./b", "/api/v1/a/../b", "/api/v1/.."):
        with pytest.raises(ValueError):
            business.destination(
                {"raw_path": path.encode(), "path": path, "query_string": b""}
            )


async def test_closed_misconfiguration_and_uds_failure(bridge, monkeypatch):
    client, seen, _, sock = bridge
    for key, value, status in (
        ("ACM_BUSINESS_SOCKET", "", 404),
        ("ACM_BUSINESS_SOCKET", "relative/path", 503),
        ("ACM_BUSINESS_SOCKET", sock + ".absent", 503),
        ("PORTAL_SOCKET", sock, 503),
        ("PORTAL_SOCKET", sock.replace("/business.sock", "/./business.sock"), 503),
        ("ACM_AGENT_SOCKET", sock, 503),
        ("ACM_ORIGIN", "https://manager.example.test", 503),
        ("PORTAL_API_BASE", "", 503),
        ("PORTAL_API_BASE", ORIGIN + "/admin", 503),
    ):
        with monkeypatch.context() as patch:
            patch.setenv(key, value)
            async with client() as c:
                result = await c.get(READ, headers={"Authorization": TOKEN})
                assert result.status_code == status
                assert TOKEN not in result.text and sock not in result.text
                assert (await c.get("/api/health")).status_code == 200
    assert not seen


async def test_delayed_business_traffic_does_not_block_acm(bridge, monkeypatch):
    client, _, hanging, _ = bridge
    assert business.TIMEOUT.read > 65
    monkeypatch.setattr(business, "TIMEOUT", httpx.Timeout(0.3))
    async with client() as c:
        slow = asyncio.create_task(c.get(READ + "/delay"))
        await asyncio.wait_for(hanging.wait(), 1)
        assert (await c.get("/api/health")).status_code == 200 and not slow.done()
        assert (await slow).status_code == 504
