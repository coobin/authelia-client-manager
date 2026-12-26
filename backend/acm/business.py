"""Read-only business API ingress. No ACM identity, operator or portal socket."""

import ipaddress
import os
import re
from urllib.parse import urlsplit
from uuid import uuid4

import anyio
import httpx
from fastapi import Request
from fastapi.responses import JSONResponse, StreamingResponse

PREFIX = "/api/v1"
INTERNAL = httpx.URL("http://business.internal")
TIMEOUT = httpx.Timeout(95, connect=3, pool=2, write=5)
CREDENTIALS = ("authorization", "x-user-assertion")
SINGLE = (
    *CREDENTIALS,
    "host",
    "cookie",
    "x-csrf-token",
    "x-real-ip",
    "x-forwarded-proto",
)
FORBIDDEN = (
    "origin",
    "remote-user",
    "x-employee-id",
    "x-chency-mcp-user",
    "x-chency-mcp-delegated",
    "x-user-id",
    "x-employee-number",
)
RESPONSE_HEADERS = ("content-type", "content-length", "retry-after", "x-request-id")
ERRORS = {
    400: ("INVALID_ARGUMENT", "请检查请求参数"),
    403: ("ACCESS_DENIED", "当前操作未获授权"),
    502: ("UPSTREAM_INVALID", "上游数据未通过校验"),
    503: ("DEPENDENCY_UNAVAILABLE", "服务暂不可用"),
    504: ("UPSTREAM_TIMEOUT", "上游请求超时"),
}


def error(status):
    code, message = ERRORS[status]
    return JSONResponse(
        {"requestId": str(uuid4()), "error": {"code": code, "message": message}},
        status_code=status,
    )


def authority(origin):
    """Fail closed if the advertised API and portal origins are different."""
    base = os.getenv("PORTAL_API_BASE", "").removesuffix("/")
    if not base or base != origin.removesuffix("/"):
        return None
    try:
        parts = urlsplit(base)
        if (
            parts.scheme not in {"http", "https"}
            or not parts.hostname
            or parts.username is not None
            or parts.port == 0
            or parts.netloc.endswith(":")
            or not re.fullmatch(r"[A-Za-z0-9.\-\[\]:]+", parts.netloc)
            or base != f"{parts.scheme}://{parts.netloc}"
        ):
            return None
    except ValueError:
        return None
    return parts.netloc


def destination(scope):
    raw = scope.get("raw_path", b"")
    query = scope["query_string"]
    target = raw + (b"?" + query if query else b"")
    if (
        len(target) >= 2400
        or not raw.startswith(b"/api/v1/")
        or raw != scope["path"].encode()
        or any(part in {b"", b".", b".."} for part in raw.split(b"/")[1:])
        or re.search(rb"[%\\?#]", raw)
        or not re.fullmatch(rb"[!-~]+", target)
    ):
        raise ValueError
    # Never parse/reorder query parameters or normalize a signed request target.
    url = INTERNAL.copy_with(raw_path=target)
    if url.raw_path != target:
        raise ValueError
    return url


class BusinessStream(StreamingResponse):
    """Release the bounded pool slot even on client disconnect or cancellation."""

    def __init__(self, upstream):
        self.upstream = upstream
        headers = {
            key: upstream.headers[key]
            for key in RESPONSE_HEADERS
            if key in upstream.headers
        }
        super().__init__(upstream.aiter_raw(), upstream.status_code, headers)

    async def __call__(self, scope, receive, send):
        try:
            await super().__call__(scope, receive, send)
        finally:
            with anyio.CancelScope(shield=True):
                await self.upstream.aclose()


def install_business(app, origin):
    sock = os.getenv("ACM_BUSINESS_SOCKET", "")
    if not sock:
        return
    expected = authority(origin)
    if not os.path.isabs(sock) or any(
        path and os.path.realpath(sock) == os.path.realpath(path)
        for path in (
            os.getenv("PORTAL_SOCKET"),
            os.getenv("ACM_AGENT_SOCKET", "runtime/agent.sock"),
        )
    ):
        expected = None

    # A separate bounded async pool. There are no idle connections to a stale
    # socket after a worker restart. The transport never follows redirects or
    # merges a cookie jar and avoids logging the request URI via httpx.Client.
    transport = httpx.AsyncHTTPTransport(
        uds=sock,
        trust_env=False,
        limits=httpx.Limits(max_connections=32, max_keepalive_connections=0),
    )

    @app.get(PREFIX)
    @app.get(PREFIX + "/{path:path}")
    async def business(req: Request):
        if not expected:
            return error(503)
        headers = req.headers
        if any(len(headers.getlist(name)) > 1 for name in SINGLE):
            return error(400)
        if (
            headers.get("host") != expected
            or any(name in headers for name in FORBIDDEN)
            or not req.client
            or "%" in req.client.host
        ):
            return error(403)
        if "content-length" in headers or "transfer-encoding" in headers:
            return error(400)
        async for chunk in req.stream():
            if chunk:
                return error(400)
        try:
            ipaddress.ip_address(req.client.host)
            forward = {"host": "business.internal", "x-real-ip": req.client.host}
            for name in CREDENTIALS:
                if name in headers:
                    if not re.fullmatch(r"[!-~](?:[ -~]*[!-~])?", headers[name]):
                        return error(400)
                    forward[name] = headers[name]
            request = httpx.Request(
                "GET",
                destination(req.scope),
                headers=forward,
                extensions={"timeout": TIMEOUT.as_dict()},
            )
        except (ValueError, httpx.InvalidURL):
            return error(400)
        try:
            upstream = await transport.handle_async_request(request)
        except httpx.TimeoutException:
            return error(504)
        except (OSError, httpx.HTTPError):
            return error(503)
        if (
            300 <= upstream.status_code < 400
            or "content-encoding" in upstream.headers
            or not re.fullmatch(
                r"application/(?:[a-z0-9.+-]+\+)?json",
                upstream.headers.get("content-type", "").split(";")[0].strip().lower(),
            )
        ):
            await upstream.aclose()
            return error(502)
        return BusinessStream(upstream)
