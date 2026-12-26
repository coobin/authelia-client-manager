"""Run with python -m pytest scripts/check_api_gateway.py and API_GATEWAY_SOURCE set.
Uses real HTTP over a private socket, a disposable sandbox, and fictional identities.
"""

from contextlib import contextmanager
from copy import deepcopy
from datetime import datetime, timezone
from io import BytesIO
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import tempfile
import time
from zipfile import ZipFile

import httpx
from tests.test_api import system, login  # noqa: F401
from tests.test_applications import applicant, create

PREFIX = "/api/access"
REQUEST = PREFIX + "/requests"


@contextmanager
def sandbox(monkeypatch):
    src = Path(os.environ["API_GATEWAY_SOURCE"]).resolve()
    forms = [
        dict(
            id=name,
            kind="bill",
            title=name,
            group="Demo",
            pk="FID",
            numeric=True,
            org=["FOrgId", "Org"],
            columns=[["FBillNo", "单号"], ["FEquipmentBudget", "其他预算"]],
        )
        for name in ("PARA_SaleContract", "PARA_ServiceIncome")
    ]
    with tempfile.TemporaryDirectory(prefix="acm-", dir="/tmp") as tmp:
        main = Path(tmp)
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        origin = "http://127.0.0.1:" + str(port)
        (main / "secret").write_text(secrets.token_hex(32))
        (main / "registry.json").write_text(
            json.dumps(
                {
                    "tenant": "c" * 64,
                    "schema": 1,
                    "objects": 2,
                    "items": forms,
                    "checkedAt": datetime.now(timezone.utc)
                    .isoformat()
                    .replace("+00:00", "Z"),
                }
            )
        )
        options = dict(
            PORTAL_SOCKET=tmp + "/access.sock",
            PORTAL_SECRET_FILE=tmp + "/secret",
            PORTAL_API_BASE=origin,
            PORTAL_ENVIRONMENT="production",
        )
        for k, v in options.items():
            monkeypatch.setenv(k, v)
        monkeypatch.setenv("ACM_APPLICATION_DOMAIN", "example.com")
        process = subprocess.Popen(
            ["node", str(src / "src/server.js"), "--sandbox"],
            cwd=tmp,
            env={
                "PATH": os.environ["PATH"],
                "PORT": str(port),
                "KINGDEE_REGISTRY": tmp + "/registry.json",
                **options,
            },
        )
        try:
            with httpx.Client(base_url=origin, trust_env=False) as business:
                for _ in range(300):
                    assert process.poll() is None, "Sandbox exited"
                    try:
                        if business.get("/readyz").is_success:
                            break
                    except httpx.TransportError:
                        pass
                    time.sleep(0.1)
                else:
                    raise TimeoutError("gateway")
                yield business
        finally:
            process.terminate()
            process.wait(20)


def state(client):
    response = client.get(PREFIX + "/state")
    assert response.status_code == 200
    return response.json()


def post(client, path, body):
    response = client.post(path, json=body)
    assert response.status_code == 200, (
        path,
        response.status_code,
        response.json().get("detail"),
    )
    return response.json()


def test_two_services(monkeypatch, request):
    with sandbox(monkeypatch) as business:
        fixture = request.getfixturevalue("system")
        reviewer = login(fixture)
        alice = applicant(fixture, "alpha")
        bob = applicant(fixture, "bravo")
        form = create(alice)
        private = state(alice)
        assert not private["apps"] and len(state(reviewer)["apps"]) > 0
        public = private["operations"]
        budget = next(
            k for k in public if k.startswith("kingdee.worktime.personnel-budgets.")
        )
        assert len([k for k in public if k.startswith("kingdee.worktime.")]) == 8
        rule = dict(
            operation=budget,
            scope="KINGDEE_ORGS",
            ids=["100", "200"],
            fields=dict.fromkeys(public[budget]["fields"], "FULL"),
            filter=False,
            person=None,
        )
        cfg = dict(
            name="项目同步",
            purpose="核对项目",
            owner="甲",
            mode="service",
            expires=int(time.time() * 1000) + 86400000,
            rpm=60,
            allowedIps=[],
            rules=[rule],
        )
        original = dict(
            system="Example service",
            environment="production",
            ssoId=form,
            businessOwner="甲",
            technicalOwner="乙",
            contact="dev@example.com",
            reason="工时数据同步",
            department="测试部",
        )

        def send(who, action, config, app=None, kid=None, other=None, **kw):
            data = dict(
                original,
                action=action,
                config=config,
                rev=app and app["rev"],
                appId=app and app["id"],
                kid=kid,
                **kw,
            )
            rid = post(who, REQUEST, data)["id"]
            url = REQUEST + "/" + rid
            post(
                reviewer,
                url + "/review",
                dict(
                    version=1,
                    decision="approve",
                    config=other or config,
                    comment="已核对范围",
                ),
            )
            post(reviewer, url + "/publish", dict(version=2))
            return url

        approved = deepcopy(cfg)
        approved["rules"][0]["ids"] = ["100"]
        del approved["rules"][0]["fields"]["note"]
        url = send(alice, "create", cfg, other=approved)

        def claim(person, url):
            assert reviewer.post(url + "/claim", json={}).status_code in (403, 404)
            token = post(person, url + "/claim", {})["token"]
            assert person.post(url + "/claim", json={}).status_code in (403, 409, 410)
            return {"Authorization": "Bearer " + token}

        assert bob.post(url + "/claim", json={}).status_code in (403, 404)
        auth = claim(alice, url)
        path = public[budget]["path"]
        first = business.get(path, headers=auth)
        assert first.status_code == 200
        assert len(first.json()["data"]) == 3
        assert all(
            row["budgetCode"] == "YS004" and "note" not in row
            for row in first.json()["data"]
        )
        assert business.get(path + "?orgCode=200", headers=auth).status_code == 403
        assert business.get("/api/v1/employees", headers=auth).status_code == 403
        grant = state(alice)["apps"][0]
        aid = grant["id"]
        assert grant["stats"]["calls"] >= 3 and grant["stats"]["denied"] >= 2
        docs = PREFIX + "/apps/" + aid + "/docs.zip"
        assert bob.get(docs).status_code in (403, 404)
        with ZipFile(BytesIO(alice.get(docs).content)) as z:
            spec = json.loads(z.read("openapi.json"))
            assert list(spec["paths"]) == [path]
            assert '"note"' not in json.dumps(spec)
        post(
            reviewer,
            PREFIX + "/apps/" + aid + "/check",
            dict(rev=grant["rev"], comment="范围已复核"),
        )

        def fresh(client):
            return next(a for a in state(client)["apps"] if a["id"] == aid)

        assert fresh(alice)["reviewed"]
        kid = grant["credentials"][0]["kid"]
        approved["expires"] = None
        send(alice, "renew", approved, fresh(alice), kid)
        assert fresh(alice)["expires"] is None
        send(alice, "suspend", approved, fresh(alice))
        assert business.get(path, headers=auth).status_code == 403
        send(alice, "resume", approved, fresh(alice))
        approved["rules"][0]["fields"].pop("amount")
        send(alice, "change", approved, fresh(alice))
        assert "amount" not in business.get(path, headers=auth).json()["data"][0]
        approved["owner"] = "乙"
        send(alice, "owner", approved, fresh(alice), ownerEmail="bravo@example.com")
        assert not state(alice)["apps"] and alice.get(docs).status_code in (403, 404)
        assert fresh(bob)["ssoId"] is None
        original["ssoId"] = None
        url = send(bob, "rotate", approved, fresh(bob), kid)
        assert business.get(path, headers=auth).status_code == 200
        replacement = claim(bob, url)
        assert business.get(path, headers=auth).status_code == 401
        assert business.get(path, headers=replacement).status_code == 200
        target = next(c["kid"] for c in fresh(bob)["credentials"] if not c["revoked"])
        send(bob, "revoke", approved, fresh(bob), target)
        assert business.get(path, headers=replacement).status_code == 401
        assert all(
            "Bearer " not in json.dumps(state(c)) for c in (alice, bob, reviewer)
        )
