"""End-to-end portal boundaries with a deterministic gateway stand-in."""

import io
import json
import zipfile
from copy import deepcopy

import pytest
from acm.access import CONFIG_KEYS, DAY, millis
from acm.common import now
from acm.main import create_app
from fastapi import HTTPException
from fastapi.testclient import TestClient

from tests.test_api import login, system  # noqa: F401
from tests.test_applications import applicant, create

ROOT = "/api/access"
REQUESTS = ROOT + "/requests"
OP = "kingdee.worktime.sales-contracts.v1"
HIDDEN = "kingdee.other.v1"
FIELDS = {"recordId": "FULL", "amount": "FULL"}
STAT = {"last": None, "calls": 0, "rows": 0, "denied": 0, "failed": 0, "limited": 0}


def config():
    return {
        "name": "Work time · contracts",
        "purpose": "Read monthly costs",
        "owner": "Owner",
        "rpm": 60,
        "allowedIps": ["203.0.113.0/24"],
        "mode": "service",
        "expires": None,
        "rules": [
            {
                "operation": OP,
                "ids": ["100", "101"],
                "scope": "KINGDEE_ORGS",
                "filter": False,
                "person": None,
                "fields": FIELDS.copy(),
            }
        ],
    }


def proposal(**values):
    return {
        "system": "Work time",
        "department": "Sales",
        "technicalOwner": "John",
        "businessOwner": "Joe",
        "contact": "john@example.com",
        "environment": "production",
        "ssoId": None,
        "action": "create",
        "appId": None,
        "rev": None,
        "kid": None,
        "reason": "Time card costing",
        "config": config(),
        **values,
    }


class TestIssuer:
    __test__ = False

    def __init__(self):
        self.store = {}
        self.receipts = {}
        self.calls = []
        self.fail = False

    def call(self, path, data=None):
        if path == "/catalog":
            return {
                "operations": {
                    op: {
                        "fields": list(FIELDS),
                        "required": ["recordId"],
                        "source": "kingdee",
                        "path": "/api/v1/" + op,
                        "labels": {},
                        "title": "Contracts",
                        "module": "Sales",
                        "scopes": ["KINGDEE_ORGS"],
                        "serviceOnly": True,
                        "params": {},
                        "note": "",
                        "collection": True,
                    }
                    for op in (OP, HIDDEN)
                },
                "delegated": False,
            }
        if path == "/inventory":
            return {"apps": list(self.store.values())}
        self.calls.append((path, deepcopy(data)))
        rid = data["requestId"]
        if path == "/apply":
            if rid in self.receipts:
                return self.receipts[rid]
            aid = data["appId"] or "managed-app"
            if data["action"] == "create":
                assert aid not in self.store
                self.store[aid] = {
                    **data["config"],
                    "id": aid,
                    "rev": 0,
                    "created": millis(),
                    "enabled": True,
                    "managed": True,
                    "credentials": [],
                    "stats": STAT.copy(),
                }
            item = self.store[aid]
            item.update(data["config"])
            item["rev"] += 1
            if data["action"] in ("suspend", "resume"):
                item["enabled"] = data["action"] == "resume"
            kid, deadline = None, None
            if data["action"] in ("create", "rotate"):
                kid = f"credential-{item['rev']}"
                deadline = millis() + DAY
                item["credentials"].append(
                    {
                        "kid": kid,
                        "created": millis(),
                        "expires": None,
                        "claimUntil": deadline,
                        "revoked": None,
                        "used": None,
                        "claimed": None,
                    }
                )
            item["ownerBinding"] = "private-" + data["applicant"]
            result = {
                "ownerBinding": item["ownerBinding"],
                "appId": aid,
                "kid": kid,
                "claimUntil": deadline,
                "rev": item["rev"],
                "extra": "must-not-persist",
            }
            self.receipts[rid] = result
            if self.fail:
                self.fail = False
                raise HTTPException(503, "Temporary outage")
            return result
        assert path == "/claim"
        receipt = self.receipts[rid]
        key = next(
            k
            for k in self.store[receipt["appId"]]["credentials"]
            if k["kid"] == receipt["kid"]
        )
        if key["claimed"]:
            raise HTTPException(409, "Already claimed")
        key["claimed"] = millis()
        return {"token": "example-one-time-value"}


@pytest.fixture
def access(request, monkeypatch):
    setup_data = request.getfixturevalue("system")
    monkeypatch.setenv("ACM_APPLICATION_DOMAIN", "example.com")
    monkeypatch.setenv("ACM_APPLICATION_APPROVER", "admin")
    monkeypatch.setenv("PORTAL_API_BASE", "https://api.example.com")
    c = TestClient(
        create_app(
            setup_data[1],
            setup_data[0].app.state.agent,
            origin="http://testserver",
            secure=False,
        )
    )
    c.app.state.gateway = issuer = TestIssuer()
    c.headers["Origin"] = "http://testserver"
    setup = (c, *setup_data[1:])
    return (
        applicant(setup),
        login(setup),
        applicant(setup, "other"),
        issuer,
        setup_data[1],
    )


def state(client):
    r = client.get(ROOT + "/state")
    assert r.status_code == 200, r.text
    return r.json()


def post(client, path, body, expected=200):
    r = client.post(path, json=body)
    assert r.status_code == expected, r.text
    return r.json()


def submit(client, payload=None):
    return REQUESTS + "/" + post(client, REQUESTS, payload or proposal())["id"]


def publish(client, url):
    post(client, url + "/review", {"version": 1, "decision": "approve"})
    post(client, url + "/publish", {"version": 2})


def test_isolation_approval_replay_delivery_and_docs(access):
    emp, admin, other, issuer, s = access
    assert set(state(emp)["operations"]) == {OP}
    assert HIDDEN in state(admin)["operations"]
    req = submit(emp, proposal(ssoId=create(emp)))
    assert state(other)["requests"] == []
    post(emp, req + "/review", {"version": 1, "decision": "approve"}, 403)
    limited = config()
    limited["rules"][0]["fields"].pop("amount")
    limited["rules"][0]["ids"] = ["101"]
    limited["allowedIps"] = ["203.0.113.7"]
    limited["rpm"] = 20
    post(
        admin, req + "/review", {"version": 1, "decision": "approve", "config": limited}
    )
    post(admin, req + "/review", {"version": 1, "decision": "approve"}, 409)
    assert not issuer.calls
    issuer.fail = True
    post(admin, req + "/publish", {"version": 2}, 503)
    failed = state(admin)["requests"][0]
    assert failed["status"] == "failed"
    post(admin, req + "/publish", {"version": failed["version"]})
    assert issuer.calls[0] == issuer.calls[1]
    data = state(emp)
    assert len(data["apps"]) == 1
    assert data["apps"][0]["ssoId"]
    assert data["apps"][0]["allowedIps"] == ["203.0.113.7/32"]
    assert data["requests"][0]["approved"]["rpm"] == 20
    assert data["requests"][0]["status"] == "ready"
    assert "must-not-persist" not in json.dumps(data)
    path = ROOT + "/apps/managed-app/docs.zip"
    assert other.get(path).status_code == 404
    doc = emp.get(path)
    assert doc.status_code == 200, doc.text[:120]
    with zipfile.ZipFile(io.BytesIO(doc.content)) as bundle:
        spec = bundle.read("openapi.json")
        assert (
            b"recordId" in spec
            and b"amount" not in spec
            and HIDDEN.encode() not in spec
        )
    post(admin, req + "/claim", {}, 403)
    post(other, req + "/claim", {}, 404)
    assert post(emp, req + "/claim", {}) == {"token": "example-one-time-value"}
    post(emp, req + "/claim", {}, 409)
    assert state(emp)["apps"][0]["credentials"][0]["claimed"]
    with s.connect() as c:
        dump = " ".join(c.iterdump())
        assert "example-one-time-value" not in dump and "must-not-persist" not in dump


def test_protected_catalog_and_restricted_review(access):
    emp, admin, other, issuer, s = access
    post(emp, REQUESTS, proposal(ssoId=create(other)), 403)
    post(emp, REQUESTS, proposal(environment="test"), 422)
    post(emp, REQUESTS, {**proposal(), "username": "never-echo"}, 422)
    wrong = config()
    wrong["rules"][0]["operation"] = HIDDEN
    post(emp, REQUESTS, proposal(config=wrong), 403)
    req = submit(emp)
    for key, val in (("rpm", 90), ("allowedIps", []), ("mode", "delegated")):
        post(
            admin,
            req + "/review",
            {"version": 1, "decision": "approve", "config": {**config(), key: val}},
            403,
        )
    wider = config()
    wider["rules"][0]["ids"].append("103")
    post(
        admin,
        req + "/review",
        {"version": 1, "decision": "approve", "config": wider},
        403,
    )
    post(admin, req + "/review", {"version": 1, "decision": "return"}, 422)
    post(
        admin,
        req + "/review",
        {"version": 1, "decision": "return", "comment": "Missing purpose"},
    )
    post(other, req + "/resubmit", {"version": 2, "payload": proposal()}, 404)
    post(emp, req + "/resubmit", {"version": 2, "payload": proposal()})
    post(admin, req + "/review", {"version": 3, "decision": "approve"})
    settings = {
        "version": 1,
        "visible": [HIDDEN],
        "templates": [{"name": "Other", "operations": [HIDDEN]}],
    }
    post(emp, ROOT + "/catalog", settings, 403)
    post(admin, ROOT + "/catalog", settings)
    post(admin, ROOT + "/catalog", settings, 409)
    assert state(emp)["visible"] == [HIDDEN]
    post(admin, req + "/publish", {"version": 4}, 403)
    assert not issuer.calls
    req = submit(emp, proposal(config=wrong))
    with s.connect() as c:
        c.execute("UPDATE sessions SET reauth=? WHERE username='admin'", (now() - 500,))
    post(admin, req + "/review", {"version": 1, "decision": "approve"}, 403)
    post(admin, ROOT + "/catalog", {**settings, "version": 2}, 403)


def test_legacy_admin_grouping_and_reviews_never_grant_access(access):
    emp, admin, _other, issuer, _s = access
    item = {
        **config(),
        "id": "legacy",
        "managed": False,
        "enabled": True,
        "rev": 2,
        "created": millis() - 91 * DAY,
        "credentials": [],
        "stats": {**STAT, "denied": 3},
    }
    issuer.store["legacy"] = item
    before = deepcopy(item)
    assert not state(emp)["apps"]
    row = state(admin)["apps"][0]
    assert len(row["alerts"]) == 3
    path = ROOT + "/apps/legacy"
    post(emp, path + "/check", {"rev": 2, "comment": "ok"}, 403)
    post(admin, path + "/check", {"rev": 1, "comment": "ok"}, 409)
    post(admin, path + "/group", {"rev": 2, "system": "Work time"})
    post(admin, path + "/check", {"rev": 2, "comment": "Keep active"})
    row = state(admin)["apps"][0]
    assert row["reviewDue"] > millis() and row["reviewed"] and len(row["alerts"]) == 2
    assert row["system"] == "Work time" and row["lastReview"] == "Keep active"
    assert not state(emp)["apps"]
    assert emp.get(path + "/docs.zip").status_code == 404
    post(emp, REQUESTS, proposal(action="suspend", appId="legacy", rev=2), 404)
    assert not issuer.calls and issuer.store["legacy"] == before


def test_lifecycle_owner_identity_and_credential_isolation(access):
    emp, admin, other, issuer, _s = access
    req = submit(emp)
    publish(admin, req)
    post(emp, req + "/claim", {})

    def lifecycle(action, **kw):
        item = issuer.store["managed-app"]
        k = (
            item["credentials"][0]["kid"]
            if action in ("rotate", "renew", "revoke")
            else None
        )
        cfg = {k: item[k] for k in CONFIG_KEYS}
        cfg.update(kw)
        return proposal(
            action=action, appId=item["id"], rev=item["rev"], kid=k, config=cfg
        )

    post(other, REQUESTS, lifecycle("suspend"), 404)
    post(emp, REQUESTS, lifecycle("suspend", rpm=30), 422)
    old = lifecycle("suspend")
    publish(admin, submit(admin, old))
    assert not state(emp)["apps"][0]["enabled"]
    post(emp, REQUESTS, old, 409)
    publish(admin, submit(emp, lifecycle("resume")))
    publish(admin, submit(emp, lifecycle("change", rpm=25)))
    publish(admin, submit(emp, lifecycle("renew", expires=millis() + DAY)))
    transfer = {**lifecycle("owner", owner="Other"), "ownerEmail": "other@example.com"}
    publish(admin, submit(emp, transfer))
    assert not state(emp)["apps"]
    assert state(other)["apps"][0]["applicant_name"] == "other"
    post(emp, req + "/claim", {}, 404)
    new = submit(other, lifecycle("rotate"))
    publish(admin, new)
    assert post(other, new + "/claim", {})["token"]
    assert issuer.calls[-1][1]["applicant"] == "other"
    publish(admin, submit(admin, lifecycle("revoke")))
    assert [x[1]["action"] for x in issuer.calls if x[0] == "/apply"] == [
        "create",
        "suspend",
        "resume",
        "change",
        "renew",
        "owner",
        "rotate",
        "revoke",
    ]


def test_binding_rechecked_on_restore_and_unbound_docs_closed(access):
    emp, admin, _other, issuer, _s = access
    publish(admin, submit(emp))
    item = issuer.store["managed-app"]
    assert "ownerBinding" not in json.dumps(state(admin))
    assert "private-employee" not in json.dumps(state(emp))
    item["ownerBinding"] = "new-holder"
    assert not state(emp)["apps"]
    assert not state(admin)["apps"][0]["bound"]
    assert emp.get(ROOT + "/apps/managed-app/docs.zip").status_code == 404
    post(emp, REQUESTS, proposal(action="suspend", appId="managed-app", rev=1), 403)
    post(admin, REQUESTS, proposal(action="suspend", appId="managed-app", rev=1), 403)
    assert len(issuer.calls) == 1


def test_cancel_unissued_or_definitively_refused_with_reason(access, monkeypatch):
    emp, admin, _other, issuer, _s = access
    req = submit(emp)
    post(admin, req + "/review", {"version": 1, "decision": "approve"})
    assert state(admin)["requests"][0]["canClose"]
    post(
        admin,
        req + "/review",
        {"version": 2, "decision": "reject", "comment": "Expired"},
    )
    post(admin, req + "/publish", {"version": 3}, 409)
    req = submit(emp)
    post(admin, req + "/review", {"version": 1, "decision": "approve"})
    original = issuer.call

    def refuse(path, data=None):
        if path == "/apply":
            raise HTTPException(409, "Grant conflict")
        return original(path, data)

    monkeypatch.setattr(issuer, "call", refuse)
    post(admin, req + "/publish", {"version": 2}, 409)
    failed = next(r for r in state(admin)["requests"] if r["id"] == req.split("/")[-1])
    assert failed["canClose"]
    post(
        admin,
        req + "/review",
        {"version": failed["version"], "decision": "reject", "comment": "Duplicate"},
    )
    assert not issuer.calls


def test_csrf_roles_environment_and_offline_sso_independence(access, monkeypatch):
    emp, admin, other, _issuer, s = access
    with s.connect() as c:
        c.execute("UPDATE admins SET role='admin' WHERE username='other'")
    assert other.get(ROOT + "/state").status_code == 403
    assert TestClient(admin.app).get(ROOT + "/state").status_code == 401
    r = emp.post(REQUESTS, json=proposal(), headers={"X-CSRF-Token": "invalid"})
    assert r.status_code == 403
    r = emp.post(
        REQUESTS, json=proposal(), headers={"Origin": "https://untrusted.example.com"}
    )
    assert r.status_code == 403
    r = emp.post(REQUESTS, json={**proposal(), "secret": "sensitive-value"})
    assert r.status_code == 422 and "sensitive-value" not in r.text
    r = emp.post(REQUESTS, json={**proposal(), "reason": "x" * 524288})
    assert r.status_code == 413
    assert emp.get(ROOT + "/state").headers["cache-control"] == "no-store"
    from acm.access import Gateway

    monkeypatch.delenv("PORTAL_SOCKET", raising=False)
    admin.app.state.gateway = Gateway()
    assert emp.get(ROOT + "/state").status_code == 503
    assert emp.get("/api/applications").status_code == 200
