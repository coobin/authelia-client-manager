"""The console inherits an ACM login, never a gateway administrator cookie."""

import json
from uuid import uuid4

import pytest
from acm.common import now
from acm.main import create_app
from acm.management import MAX_BODY, PREFIX
from fastapi.testclient import TestClient

from tests.test_api import login, system  # noqa: F401
from tests.test_applications import applicant

APP = "00000000-0000-4000-8000-000000000001"
KID = "00000000-0000-4000-8000-000000000002"


class Bridge:
    def __init__(self):
        self.sent = []
        self.reject = False

    def call(self, path, data):
        assert path == "/manage"
        self.sent.append(data)
        if self.reject == "stale":
            return {
                "status": 503,
                "data": {
                    "requestId": APP,
                    "error": {
                        "code": "STALE_DIRECTORY",
                        "message": "private-exception",
                    },
                },
            }
        if self.reject:
            return {
                "status": 403,
                "data": {
                    "error": {"message": "private-exception", "code": "secret-value"},
                    "token": "private-example",
                },
            }
        result = {"ok": True}
        if data["path"] == "/state":
            result = {"role": "admin", "operator": "admin", "csrf": "secondary-token"}
        if data["path"] == "/kingdee/report-template":
            result = [{"title": "Example"}]
        if data["path"].endswith("/reveal"):
            result = {"kid": KID, "token": "temporary-example"}
        return {"status": 200, "data": result}


@pytest.fixture
def console(request, monkeypatch):
    original = request.getfixturevalue("system")
    monkeypatch.setenv("ACM_GATEWAY_ADMIN", "admin")
    monkeypatch.setenv("ACM_APPLICATION_APPROVER", "admin")
    monkeypatch.setenv("ACM_GATEWAY_CIDRS", "127.0.0.1/32,203.0.113.0/24")
    monkeypatch.setenv("PORTAL_ENVIRONMENT", "production")
    monkeypatch.setenv("PORTAL_SOCKET", "/example.sock")
    monkeypatch.setenv("PORTAL_SECRET_FILE", "/example.key")
    monkeypatch.setenv("PORTAL_API_BASE", "https://api.example.com/")

    def setup(address="127.0.0.1"):
        app = create_app(
            original[1],
            original[0].app.state.agent,
            origin="http://testserver",
            secure=False,
        )
        app.state.gateway = Bridge()
        client = TestClient(app, client=(address, 1234))
        client.headers["Origin"] = "http://testserver"
        return (client, *original[1:])

    return setup


def send(client, path, body=None, **headers):
    headers.setdefault("Idempotency-Key", uuid4().hex)
    return client.post(
        PREFIX + path, json={} if body is None else body, headers=headers
    )


def test_closed_configuration_and_direct_ip_enforcement(console, monkeypatch):
    for key, value in (
        ("ACM_GATEWAY_CIDRS", ""),
        ("ACM_GATEWAY_CIDRS", "127.0.0.1"),
        ("ACM_GATEWAY_CIDRS", "127.0.0.1/32,invalid"),
        ("ACM_GATEWAY_ADMIN", ""),
        ("ACM_APPLICATION_APPROVER", ""),
        ("ACM_GATEWAY_ADMIN", "different-approver"),
        ("PORTAL_SOCKET", ""),
        ("PORTAL_SECRET_FILE", ""),
        ("PORTAL_ENVIRONMENT", "development"),
        ("PORTAL_ENVIRONMENT", ""),
    ):
        with monkeypatch.context() as patch:
            patch.setenv(key, value)
            client = login(console())
            me = client.get("/api/me").json()
            assert not me["can_manage_gateway"] and "gateway_api_base" not in me
            assert client.get(PREFIX + "/state").status_code == 403
            assert not client.app.state.gateway.sent
    client = login(console("198.51.100.1"))
    client.headers.update({"X-Forwarded-For": "127.0.0.1", "X-Real-IP": "127.0.0.1"})
    assert not client.get("/api/me").json()["can_manage_gateway"]
    assert send(client, "/switch", {"enabled": False}).status_code == 403
    assert not client.app.state.gateway.sent


def test_admin_identity_csrf_and_freshness(console):
    setup = console()
    client, db, *_ = setup
    bridge = client.app.state.gateway
    assert client.get(PREFIX + "/state").status_code == 401
    assert send(client, "/switch", {"enabled": True}).status_code == 401
    with db.connect() as con:
        assert (
            con.execute(
                "SELECT count(*) FROM audit WHERE action='gateway-session-denied'"
            ).fetchone()[0]
            == 1
        )
    employee = applicant(setup)
    local = TestClient(client.app, client=("127.0.0.1", 8000))
    local.cookies.update(employee.cookies)
    local.headers.update({"Origin": "http://testserver", "X-CSRF-Token": "employee"})
    assert not local.get("/api/me").json()["can_manage_gateway"]
    assert local.get(PREFIX + "/state").status_code == 403
    assert send(local, "/apps").status_code == 403
    reader = login(setup, "reader")
    assert reader.get(PREFIX + "/state").status_code == 403
    with db.connect() as c:
        c.execute("UPDATE admins SET role='admin' WHERE username='reader'")
    assert reader.get(PREFIX + "/state").status_code == 403
    admin = login(setup)
    me = admin.get("/api/me").json()
    assert (
        me["can_manage_gateway"] and me["gateway_api_base"] == "https://api.example.com"
    )
    assert send(admin, "/apps", **{"X-CSRF-Token": "different"}).status_code == 403
    assert send(admin, "/apps", Origin="https://other.example.com").status_code == 403
    assert not bridge.sent
    with db.connect() as c:
        c.execute("UPDATE sessions SET reauth=? WHERE username='admin'", (now() - 301,))
    r = send(admin, "/switch", {"enabled": True})
    assert r.status_code == 403 and r.json()["error"]["code"] == "REAUTH_REQUIRED"
    assert r.headers["X-ACM-Reauth-Required"] == "1"
    assert not bridge.sent
    state = admin.get(PREFIX + "/state")
    assert state.json()["csrf"] == me["csrf"]
    assert state.headers["cache-control"] == "no-store"
    assert bridge.sent[-1] == {
        "actor": "admin",
        "ip": "127.0.0.1",
        "method": "GET",
        "path": "/state",
        "requestId": None,
        "body": None,
        "revision": None,
    }
    with db.connect() as c:
        c.execute(
            "UPDATE sessions SET created=? WHERE username='admin'", (now() - 29000,)
        )
    assert admin.get(PREFIX + "/state").status_code == 401


def test_closed_routes_query_validation_and_no_echo(console):
    c = login(console())
    for path in [
        "/login",
        "/logout",
        "/ops",
        "/connection",
        "/sources/kingdee/connection",
        "/demo-proof",
        "/apps/" + APP + "/credentials/" + KID + "/store",
        "/%61pps",
        "/apps/invalid/credentials",
        "/switch?enabled=1",
        "/subjects/bad%2Fsubject/suspend",
        "/state",
        "/admin/v1/apps",
        "//apps",
    ]:
        assert send(c, path).status_code in (400, 404)
    for path in [
        "/state?fake=true",
        "/audit-events?status=200&status=403",
        "/audit-events?app=x",
        "/audit-events?source=provider",
        "/audit-events?before=-1",
        "/audit-events?x=3",
        "/kingdee/catalog?refresh=true",
        "/directory/refresh",
        "/login",
        "/apply",
        "/claim",
    ]:
        assert c.get(PREFIX + path).status_code in (400, 404)
    for headers in ({"Idempotency-Key": "x"}, {"If-Match": "v1"}):
        assert send(c, "/apps", **headers).status_code == 400
    assert send(c, "/apps", {"appSecret": "private-value"}).status_code == 400
    assert send(c, f"/drafts/{APP}/publish", {"digest": "fake"}).status_code == 400
    assert (
        send(
            c,
            f"/apps/{APP}/credentials/{KID}/expiry",
            {"permanent": True},
            **{"If-Match": "a"},
        ).status_code
        == 400
    )
    assert send(c, "/apps", {"name": "x" * MAX_BODY}).status_code == 413
    assert (
        send(
            c, f"/drafts/{APP}/publish", {"digest": "test"}, **{"If-Match": "1" * 11}
        ).status_code
        == 400
    )
    assert (
        send(
            c,
            f"/apps/{APP}/credentials/{KID}/expiry",
            {"permanent": True},
            **{"If-Match": "1" * 17},
        ).status_code
        == 400
    )
    assert not c.app.state.gateway.sent
    c.app.state.gateway.reject = "stale"
    stale = send(c, "/directory/refresh")
    assert stale.status_code == 503 and stale.json()["requestId"] == APP
    assert (
        stale.json()["error"]["code"] == "STALE_DIRECTORY"
        and "private" not in stale.text
    )
    c.app.state.gateway.reject = True
    rejected = send(c, f"/apps/{APP}/credentials/{KID}/reveal")
    assert rejected.status_code == 403
    assert "private" not in rejected.text and "secret-value" not in rejected.text


def test_all_supported_web_routes_and_redacted_audit(console):
    setup = console("203.0.113.9")
    c = login(setup)
    bridge = c.app.state.gateway
    for path in (
        "/state",
        "/kingdee/catalog",
        "/audit-events",
        "/audit-events?app=" + APP + "&source=kingdee&status=403&before=123",
    ):
        result = c.get(PREFIX + path)
        assert result.status_code == 200 and bridge.sent[-1]["path"] == path
    result = c.get(PREFIX + "/kingdee/report-template")
    assert result.json() == [{"title": "Example"}]
    assert (
        result.headers["Content-Disposition"]
        == 'attachment; filename="kingdee-reports.json"'
    )
    for path, body, revision in [
        (
            "/apps",
            {
                "name": "Private application",
                "mode": "service",
                "rpm": 10,
                "owner": "private-actor",
                "allowedIps": [],
                "purpose": "private-purpose",
                "permanent": True,
            },
            None,
        ),
        (f"/apps/{APP}/drafts", {"rules": [], "revision": 0}, None),
        (f"/drafts/{APP}/preview", {}, None),
        (f"/drafts/{APP}/publish", {"digest": "test"}, "0"),
        (f"/drafts/{APP}/discard", {}, None),
        (f"/apps/{APP}/enable", {}, None),
        (f"/apps/{APP}/suspend", {}, None),
        (f"/apps/{APP}/credentials", {"permanent": True}, None),
        (f"/apps/{APP}/credentials/{KID}/expiry", {"permanent": True}, "permanent"),
        (f"/apps/{APP}/credentials/{KID}/reveal", {}, None),
        (f"/credentials/{KID}/revoke", {}, None),
        ("/subjects/employee-1/suspend", {}, None),
        ("/sources/kingdee/switch", {"enabled": True, "revision": 1}, None),
        ("/sources/xrxs/switch", {"enabled": True, "revision": 1}, None),
        ("/sources/kingdee/probe", {}, None),
        ("/switch", {"enabled": True}, None),
        ("/directory/refresh", {}, None),
    ]:
        key = uuid4().hex
        headers = {"Idempotency-Key": key, "X-Real-IP": "192.0.2.1"}
        if revision:
            headers["If-Match"] = revision
        result = send(c, path, body, **headers)
        assert result.status_code == 200, (path, result.json())
        assert bridge.sent[-1] == {
            "actor": "admin",
            "ip": "203.0.113.9",
            "method": "POST",
            "path": path,
            "body": body,
            "requestId": key,
            "revision": revision,
        }
        if path.endswith("/reveal"):
            assert result.json()["token"] == "temporary-example"
    with setup[1].connect() as db:
        logs = json.dumps([dict(row) for row in db.execute("SELECT * FROM audit")])
        assert "gateway-reveal-200" in logs and key in logs
        assert "temporary-example" not in logs and "private-purpose" not in logs
