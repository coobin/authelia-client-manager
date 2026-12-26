"""Offline operator path using entirely synthetic grant and binding data."""

from copy import deepcopy
from hashlib import sha256
import pytest

from acm.access import DAILY_REPORT, LEGACY_HOURS
from scripts.adopt_worktime import run
from tests.test_access import config, STAT
from tests.test_api import system  # noqa: F401


def pair():
    ops, inventory, plan = {}, [], {"expect": [], "proof": {"items": []}}
    for kind in ("hr", "kingdee"):
        app_id = "demo-" + kind
        binding = "example-" + kind
        kid = "key-" + kind
        rules = []
        for i in range(1 if kind == "hr" else 8):
            kd = kind == "kingdee"
            op = f"kingdee.worktime.sample{i}.v1" if kd else DAILY_REPORT
            fields = [f"x{n}" for n in range((27 if i == 7 else 28) if kd else 5)]
            scope = "KINGDEE_ORGS" if kd else "CUSTOM_DEPARTMENTS"
            ops[op] = {
                "required": [],
                "serviceOnly": True,
                "fields": fields,
                "scopes": [scope],
            }
            rules.append(
                {
                    "operation": op,
                    "filter": False,
                    "person": None,
                    "fields": dict.fromkeys(
                        fields if kd else fields + list(LEGACY_HOURS), "FULL"
                    ),
                    "scope": scope,
                    "ids": ["a", "b", "c", "d"] if kd else ["dep1", "dep2", "dep3"],
                }
            )
        key = dict(kid=kid, revoked=None, claimed=42, claimUntil=42, expires=None)
        inventory.append(
            dict(
                config(),
                id=app_id,
                name=kind,
                rev=2,
                enabled=True,
                reviewRequired=False,
                rules=rules,
                credentials=[key],
                managed=True,
                stats=STAT,
                ownerBinding=binding,
            )
        )
        plan["expect"].append(dict(appId=app_id, rev=2, kid=kid))
        plan["proof"]["items"].append(
            dict(kind=kind, bindingHash=sha256(binding.encode()).hexdigest())
        )
    return plan, inventory, {"operations": ops, "delegated": False}


def test_only_pair_with_operator_receipts_may_be_bound(system):
    storage = system[1]
    plan, inventory, cat = pair()
    before = deepcopy(inventory)

    def action(mode, plan=plan):
        with storage.connect() as db:
            return run(db, plan, inventory, cat, mode)

    def count(table):
        with storage.connect() as db:
            return db.execute("SELECT count(*) FROM " + table).fetchone()[0]

    assert action("dry-run")["profiles"] == 0
    bad = deepcopy(plan)
    bad["proof"]["items"][1]["bindingHash"] = "b" * 64
    with pytest.raises(ValueError):
        action("commit", bad)
    assert not count("access_profiles") and not count("access_events")
    assert action("commit")["profiles"] == 2
    assert not action("commit")["changed"] and count("access_events") == 2
    assert action("rollback")["profiles"] == 0
    assert count("access_profiles") == 0 and count("access_events") == 4
    assert action("commit")["changed"]
    with storage.connect() as db:
        db.execute("UPDATE access_profiles SET reviewed=1 WHERE app_id='demo-kingdee'")
    with pytest.raises(ValueError):
        action("rollback")
    assert count("access_profiles") == 2 and count("access_events") == 6
    assert (
        not count("access_requests") and not count("applicants") and inventory == before
    )
