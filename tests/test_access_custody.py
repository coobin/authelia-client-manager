"""A migrated service is not an employee and cannot collect credentials."""

from copy import deepcopy

import pytest
from acm.access import CONFIG_KEYS, DAY, millis

from tests.test_access import (
    REQUESTS,
    ROOT,
    STAT,
    access,  # noqa: F401
    config,
    post,
    proposal,
    publish,
    state,
    submit,
)
from tests.test_api import system  # noqa: F401


@pytest.fixture
def custody(request):
    employee, reviewer, colleague, issuer, storage = request.getfixturevalue("access")
    at = millis() - DAY
    for aid in ("first", "second"):
        principal = "custody:" + aid
        binding = "private-" + principal
        issuer.store[aid] = {
            **config(),
            "name": "Legacy " + aid,
            "id": aid,
            "managed": True,
            "ownerBinding": binding,
            "enabled": True,
            "created": at,
            "rev": 2,
            "credentials": [
                {
                    "kid": "original-" + aid,
                    "created": at,
                    "expires": None,
                    "revoked": None,
                    "used": at,
                    "claimUntil": None,
                    "claimed": at,
                }
            ],
            "stats": STAT.copy(),
        }
        with storage.connect() as c:
            c.execute(
                "INSERT INTO access_profiles(app_id,applicant,system,binding) VALUES(?,?,?,?)",
                (aid, principal, "Work time", binding),
            )
    return employee, reviewer, colleague, issuer, storage


def action(issuer, verb, **change):
    row = issuer.store["first"]
    cfg = {k: deepcopy(row[k]) for k in CONFIG_KEYS}
    cfg.update(change)
    return proposal(
        action=verb,
        config=cfg,
        appId=row["id"],
        kid="original-first" if verb in ("rotate", "renew", "revoke") else None,
        rev=row["rev"],
    )


def test_custody_governance_roundtrip_and_isolation(custody):
    employee, reviewer, _, issuer, storage = custody
    before = deepcopy(issuer.store)
    for row in state(reviewer)["apps"]:
        assert row["managed"] and row["bound"] and row["custodied"]
        assert row["applicant_name"] == "平台代管"
        assert row["profile"] is None
    assert state(employee)["apps"] == []
    assert employee.get(ROOT + "/apps/first/docs.zip").status_code == 404
    assert reviewer.get(ROOT + "/apps/first/docs.zip").status_code == 200
    post(employee, REQUESTS, action(issuer, "suspend"), 404)
    post(reviewer, REQUESTS, action(issuer, "rotate"), 403)
    assert issuer.store == before and not issuer.calls
    for verb, changes in (
        ("suspend", {}),
        ("resume", {}),
        ("renew", {"expires": millis() + 60 * DAY}),
        ("change", {"rpm": 10}),
        ("revoke", {}),
    ):
        req = submit(reviewer, action(issuer, verb, **changes))
        publish(reviewer, req)
        posted = issuer.calls[-1][1]
        assert posted["actor"] == "admin" and posted["applicant"] == "custody:first"
        assert posted["action"] == verb
        post(employee, req + "/claim", {}, 404)
        post(reviewer, req + "/claim", {}, 403)
    assert all(
        r["custodied"] and r["applicant_name"] == "平台代管"
        for r in state(reviewer)["requests"]
    )
    assert not state(employee)["requests"] and not state(employee)["apps"]
    assert issuer.store["second"] == before["second"]
    assert all(path == "/apply" for path, _ in issuer.calls)
    with storage.connect() as c:
        assert not c.execute(
            "SELECT * FROM admins WHERE username LIKE 'custody:%'"
        ).fetchall()


def test_transfer_only_one_grant_and_rotate_only_after_approved_handoff(custody):
    employee, reviewer, colleague, issuer, _ = custody
    transfer = {
        **action(issuer, "owner", owner="Other"),
        "ownerEmail": "other@example.com",
    }
    req = submit(reviewer, transfer)
    post(reviewer, req + "/review", {"decision": "approve", "version": 1})
    assert state(colleague)["apps"] == []
    post(reviewer, REQUESTS, action(issuer, "rotate"), 403)
    post(reviewer, req + "/publish", {"version": 2})
    assert issuer.calls[-1][1]["applicant"] == "other"
    assert not state(employee)["apps"]
    apps = state(colleague)["apps"]
    assert len(apps) == 1 and apps[0]["id"] == "first"
    assert not apps[0]["custodied"] and apps[0]["applicant_name"] == "other"
    assert apps[0]["ssoId"] is None and apps[0]["credentials"][0]["claimed"]
    post(colleague, req + "/claim", {}, 404)
    post(colleague, REQUESTS, action(issuer, "suspend") | {"appId": "second"}, 404)
    replacement = submit(colleague, action(issuer, "rotate"))
    publish(reviewer, replacement)
    post(employee, replacement + "/claim", {}, 404)
    assert post(colleague, replacement + "/claim", {})["token"]
    assert issuer.calls[-1][1]["applicant"] == "other"


def test_reserved_principal_cannot_log_in_or_rebind_by_name(custody):
    employee, reviewer, _, issuer, storage = custody
    # Simulate an invalid administrative restore with the wrong grant ID.
    with storage.connect() as c:
        c.execute(
            "UPDATE access_profiles SET applicant='custody:second' WHERE app_id='first'"
        )
        c.execute(
            "INSERT INTO admins(username,role) VALUES('custody:first','applicant')"
        )
        c.execute(
            "INSERT INTO applicants VALUES(?,?,?,?,?)",
            ("custody:first", "example", "one", "One", "one@example.com"),
        )
        c.execute(
            "UPDATE sessions SET username='custody:first' WHERE username='employee'"
        )
    assert employee.get(ROOT + "/state").status_code == 403
    post(employee, REQUESTS, action(issuer, "suspend"), 403)
    assert not next(x for x in state(reviewer)["apps"] if x["id"] == "first")["bound"]
    post(reviewer, REQUESTS, action(issuer, "suspend"), 403)
    assert not issuer.calls


def test_inherited_hours_cannot_expand_or_enter_global_catalog(custody, monkeypatch):
    from io import BytesIO
    from zipfile import ZipFile

    from acm.access import DAILY_REPORT, LEGACY_HOURS

    employee, reviewer, _, issuer, _ = custody
    original = issuer.call

    def with_daily(path, data=None):
        reply = original(path, data)
        if path == "/catalog":
            reply["operations"][DAILY_REPORT] = {
                "fields": ["employeeId", *LEGACY_HOURS],
                "required": ["employeeId"],
                "source": "xrxs",
                "title": "Daily",
                "path": "/api/v1/daily",
                "labels": LEGACY_HOURS,
                "serviceOnly": False,
                "scopes": ["CUSTOM_DEPARTMENTS", "DEPARTMENT_TREE"],
                "params": {},
                "collection": True,
            }
        return reply

    monkeypatch.setattr(issuer, "call", with_daily)
    current = issuer.store["first"]
    current["rules"] = [
        {
            "operation": DAILY_REPORT,
            "ids": ["a", "b"],
            "scope": "CUSTOM_DEPARTMENTS",
            "filter": False,
            "person": None,
            "fields": dict.fromkeys(["employeeId", *LEGACY_HOURS], "FULL"),
        }
    ]
    data = state(reviewer)
    assert data["operations"][DAILY_REPORT]["fields"] == ["employeeId"]
    assert not state(employee)["operations"][DAILY_REPORT]["labels"]
    assert (
        next(a for a in data["apps"] if a["id"] == "first")["retainedLabels"]
        == LEGACY_HOURS
    )
    doc = reviewer.get(ROOT + "/apps/first/docs.zip")
    assert doc.status_code == 200
    with ZipFile(BytesIO(doc.content)) as z:
        assert "假期类型 11 时长（小时）" in z.read("fields.csv").decode()
    post(employee, REQUESTS, proposal(config=action(issuer, "change")["config"]), 403)
    post(
        reviewer,
        REQUESTS,
        action(issuer, "change")
        | {
            "appId": "second",
            "config": {**config(), "name": "Legacy second", "rules": current["rules"]},
        },
        403,
    )
    for changed in [
        {"ids": ["a", "c"]},
        {"scope": "DEPARTMENT_TREE"},
        {"fields": {"employeeId": "FULL", "column.holidayTypeFiveHour": "FULL"}},
    ]:
        post(
            reviewer,
            REQUESTS,
            action(issuer, "change", rules=[{**current["rules"][0], **changed}]),
            403,
        )
    old = deepcopy(current["rules"])
    reduced = deepcopy(old)
    reduced[0]["ids"] = ["a"]
    reduced[0]["fields"].pop("column.holidayTypeOneHour")
    publish(reviewer, submit(reviewer, action(issuer, "change", rules=reduced)))
    assert current["rules"] == reduced
    old[0]["ids"] = ["a"]
    post(reviewer, REQUESTS, action(issuer, "change", rules=old), 403)
    post(
        reviewer,
        REQUESTS,
        action(issuer, "change", rules=[{**reduced[0], "ids": ["b"]}]),
        403,
    )
