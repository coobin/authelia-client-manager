"""End-to-end portal administration with a disposable worker and fictional data.
Set API_GATEWAY_SOURCE to a local checkout with the test dependencies installed.
"""

from contextlib import contextmanager
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import secrets
import subprocess
import tempfile
import time

from fastapi.testclient import TestClient
from tests.test_api import system, login  # noqa: F401
from tests.test_applications import applicant

WORKER = """
import { database, set } from './src/database.js';
import { createGateway } from './src/app.js';
import { openListeners, closeListeners } from './src/listeners.js';
import { listenPortal } from './src/portal.js';
import { fixture } from './src/fixture.js';
import { random } from './src/shared.js';
import { sandboxKd } from './src/sources.js';
const db=await database();
const ctx={db,pepper:random(),env:'production',sandbox:false,liveOps:[],
 portalManagement:{username:'admin',cidrs:['127.0.0.1/32']},kingdee:sandboxKd,
 connector:async op=>op==='sync'?fixture():{configured:true}};
await set(db,'source.kingdee',{enabled:true,revision:1,version:'demo'});
const api={...ctx,adminCidrs:['127.0.0.1/32']};
const app=await createGateway(api);
await openListeners(app,api,process.env,0);
const p=await listenPortal(ctx,process.env);
process.once('SIGTERM',async()=>{await p.close();await closeListeners(app,api);await db.close()});
"""
PREFIX = "/api/management/v1"


@contextmanager
def management_worker(patch):
    src = Path(os.environ["API_GATEWAY_SOURCE"]).resolve()
    with tempfile.TemporaryDirectory(prefix="acmg-", dir="/tmp") as tmp:
        secret = Path(tmp) / "bridge"
        secret.write_text(secrets.token_hex(32))
        registry = Path(tmp) / "demo.json"
        registry.write_text(
            json.dumps(
                {
                    "tenant": "a" * 64,
                    "schema": 1,
                    "objects": 2,
                    "checkedAt": datetime.now(timezone.utc)
                    .isoformat()
                    .replace("+00:00", "Z"),
                    "items": [
                        dict(
                            id=name,
                            kind="bill",
                            title=name,
                            group="Demo",
                            pk="FID",
                            numeric=True,
                            org=["FOrgId", "业务组织"],
                            columns=[["FBillNo", "单号"]],
                        )
                        for name in ("PARA_SaleContract", "PARA_ServiceIncome")
                    ],
                }
            )
        )
        opts = dict(PORTAL_SECRET_FILE=str(secret), PORTAL_SOCKET=tmp + "/portal.sock")
        private = Path(tmp) / "data"
        private.mkdir()
        private.chmod(0o770)
        opts.update(
            BUSINESS_SOCKET=str(private / "api.sock"), BUSINESS_SOCKET_ONLY="true"
        )
        for k, v in dict(
            **opts,
            ACM_BUSINESS_SOCKET=opts["BUSINESS_SOCKET"],
            ACM_APPLICATION_APPROVER="admin",
            ACM_GATEWAY_ADMIN="admin",
            ACM_GATEWAY_CIDRS="127.0.0.1/32",
            PORTAL_ENVIRONMENT="production",
            PORTAL_API_BASE="http://testserver",
        ).items():
            patch.setenv(k, v)
        process = subprocess.Popen(
            ["node", "--input-type=module", "-e", WORKER],
            cwd=src,
            env=dict(PATH=os.environ["PATH"], KINGDEE_REGISTRY=str(registry), **opts),
        )
        try:
            for _ in range(250):
                assert process.poll() is None
                if Path(opts["PORTAL_SOCKET"]).is_socket():
                    break
                time.sleep(0.1)
            else:
                raise TimeoutError("offline worker startup")
            yield
        finally:
            process.terminate()
            process.wait(15)


def browser(fixture):
    client = TestClient(fixture[0].app, client=("127.0.0.1", 1234))
    client.headers["Origin"] = "http://testserver"
    return login((client, *fixture[1:]))


def post(c, path, body=None, rev=None, status=200, idem=None):
    h = {"Idempotency-Key": idem or secrets.token_hex(16)}
    if rev is not None:
        h["If-Match"] = str(rev)
    r = c.post(PREFIX + path, json=body or {}, headers=h)
    assert r.status_code == status, (path, r.status_code, r.json().get("detail"))
    return r.json()


def provision(c, custom_rules=None):
    post(c, "/directory/refresh")
    post(c, "/switch", {"enabled": True})
    meta = dict(
        name="演示工时系统",
        owner="演示负责人",
        purpose="考勤管理",
        mode="service",
        rpm=60,
        permanent=True,
        allowedIps=[],
    )
    once = secrets.token_hex(16)
    app = post(c, "/apps", meta, idem=once)
    assert post(c, "/apps", meta, idem=once) == app
    path = "/apps/" + app["id"]
    rules = custom_rules or [
        dict(
            operation="employees.list",
            scope="CUSTOM_DEPARTMENTS",
            ids=["d11"],
            fields={"employeeId": "FULL", "name": "FULL"},
            filter=False,
            person=None,
        )
    ]
    d = post(c, path + "/drafts", dict(revision=0, rules=rules))
    draft = "/drafts/" + d["draft"]
    assert post(c, draft + "/preview")["digest"] == d["digest"]
    post(c, draft + "/publish", {"digest": d["digest"]}, 1, 409)
    post(c, draft + "/publish", {"digest": d["digest"]}, 0)
    post(c, path + "/enable")
    key = post(c, path + "/credentials", {"permanent": True})
    return path, key


def test_production_role_over_private_socket(monkeypatch, request):
    with management_worker(monkeypatch):
        fixture = request.getfixturevalue("system")
        c = browser(fixture)
        me = c.get("/api/me").json()
        assert (
            me["can_manage_gateway"] and me["gateway_api_base"] == "http://testserver"
        )
        path, key = provision(c)
        state = c.get(PREFIX + "/state").json()
        assert state["role"] == "admin" and state["csrf"] == me["csrf"]
        assert key["token"] not in json.dumps(state)
        assert state["apps"][0]["id"] == path.rsplit("/", 1)[1]
        cred = path + "/credentials/" + key["kid"]
        assert post(c, cred + "/reveal")["token"] == key["token"]
        post(c, cred + "/expiry", {"permanent": True}, "permanent")
        assert c.get(PREFIX + "/kingdee/catalog").status_code == 200
        assert (
            "attachment"
            in c.get(PREFIX + "/kingdee/report-template").headers["content-disposition"]
        )
        post(c, "/sources/kingdee/probe")
        events = c.get(
            PREFIX + "/audit-events?status=200&app=" + state["apps"][0]["id"]
        ).json()["events"]
        assert any(e["op"] == "policy.publish" for e in events)
        post(c, path + "/suspend")
        post(c, path + "/enable")
        post(c, "/credentials/" + key["kid"] + "/revoke")
        assert c.get(PREFIX + "/state").json()["credentials"][0]["revoked"]
        assert applicant(fixture, "demo").get(PREFIX + "/state").status_code == 403
        with fixture[1].connect() as db:
            assert key["token"] not in repr(list(db.iterdump()))


def test_shared_origin_business_and_management(monkeypatch, request):
    with management_worker(monkeypatch):
        fixture = request.getfixturevalue("system")
        manager = browser(fixture)
        path, key = provision(manager)
        auth = {"Authorization": "Bearer " + key["token"]}
        endpoint = "/api/v1/employees?fields=employeeId%2Cname&limit=1"
        with TestClient(fixture[0].app, client=("127.0.0.1", 2000)) as consumer:
            assert consumer.get(PREFIX + "/state", headers=auth).status_code == 401
            assert consumer.get(endpoint).status_code == 401
            assert manager.get(endpoint).status_code == 403  # browser Origin
            first = consumer.get(endpoint, headers=auth)
            assert first.status_code == 200
            data = first.json()["data"]
            assert len(data) == 1 and set(data[0]) == {"employeeId", "name"}
            assert (
                consumer.get("/api/v1/kingdee/openapi.json", headers=auth).status_code
                == 403
            )
            post(manager, path + "/suspend")
            assert consumer.get(endpoint, headers=auth).status_code == 403
            post(manager, path + "/enable")
            assert consumer.get(endpoint, headers=auth).status_code == 200
            post(manager, "/credentials/" + key["kid"] + "/revoke")
            assert consumer.get(endpoint, headers=auth).status_code == 401


def test_shared_origin_kingdee_grant(monkeypatch, request):
    with management_worker(monkeypatch):
        fixture = request.getfixturevalue("system")
        manager = browser(fixture)
        ops = manager.get(PREFIX + "/kingdee/catalog").json()["operations"]
        budget = next(
            k for k in ops if k.startswith("kingdee.worktime.personnel-budgets.")
        )
        endpoint = ops[budget]["path"]
        _, key = provision(
            manager,
            [
                dict(
                    operation=budget,
                    scope="KINGDEE_ORGS",
                    ids=["100"],
                    fields=dict.fromkeys(ops[budget]["fields"], "FULL"),
                    filter=False,
                    person=None,
                )
            ],
        )
        with TestClient(fixture[0].app, client=("127.0.0.1", 2000)) as consumer:
            consumer.headers["Authorization"] = "Bearer " + key["token"]
            row = consumer.get(endpoint + "?limit=1")
            assert row.status_code == 200
            payload = row.json()
            assert (
                len(payload["data"]) == 1
                and payload["data"][0]["budgetCode"] == "YS004"
            )
            params = {"limit": 1, "cursor": payload["page"]["nextCursor"]}
            assert (
                params["cursor"]
                and consumer.get(endpoint, params=params).status_code == 200
            )
            spec = consumer.get("/api/v1/kingdee/openapi.json")
            assert spec.status_code == 200 and list(spec.json()["paths"]) == [endpoint]
            assert consumer.get("/api/v1/employees").status_code == 403
            assert consumer.get(endpoint + "?orgCode=200").status_code == 403
