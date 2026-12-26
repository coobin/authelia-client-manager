"""Bind the already-verified pair of historical grants, never modify credentials.

Run inside the Web service after verifying the operator's gateway plan. Takes
only grant metadata and binding hashes through PORTAL_ADOPTION_JSON. There is
no HTTP endpoint for importing applications.
"""

import hashlib
import json
import os
from pathlib import Path
import sqlite3
import sys

from acm.access import (
    CONFIG_KEYS,
    CUSTODY_PREFIX,
    DAILY_REPORT,
    LEGACY_HOURS,
    Config,
    Gateway,
    audit,
    bound,
    profile,
    validate_rules,
)


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def verify_pair(plan, inventory, catalog, mode):
    expected = plan["expect"]
    hashes = {r["kind"]: r["bindingHash"] for r in plan["proof"]["items"]}
    require(len(expected) == len(plan["proof"]["items"]) == 2, "pair")
    require(
        set(hashes) == {"hr", "kingdee"} and len(set(hashes.values())) == 2, "proof"
    )
    records = {}
    for target in expected:
        grant = next((a for a in inventory if a["id"] == target["appId"]), None)
        require(
            grant
            and grant["rev"] == target["rev"] == 2
            and grant["enabled"]
            and not grant["reviewRequired"]
            and grant["mode"] == "service"
            and grant["expires"] is None
            and len(grant["credentials"]) == 1,
            "grant",
        )
        credential = grant["credentials"][0]
        require(
            credential["kid"] == target["kid"]
            and credential["expires"] is None
            and credential["revoked"] is None,
            "credential",
        )
        rules = grant["rules"]
        if len(rules) == 1 and rules[0]["operation"] == DAILY_REPORT:
            kind = "hr"
            require(
                rules[0]["scope"] == "CUSTOM_DEPARTMENTS"
                and len(rules[0]["ids"]) == 3
                and len(rules[0]["fields"]) == 9
                and LEGACY_HOURS.keys() <= rules[0]["fields"].keys(),
                "daily report",
            )
        else:
            kind = "kingdee"
            require(
                len(rules) == 8
                and len({r["operation"] for r in rules}) == 8
                and sum(len(r["fields"]) for r in rules) == 223
                and all(
                    r["operation"].startswith("kingdee.worktime.")
                    and r["scope"] == "KINGDEE_ORGS"
                    for r in rules
                ),
                "worktime",
            )
        config = {k: grant[k] for k in CONFIG_KEYS}
        cfg = Config.model_validate(config)
        require(cfg.model_dump() == config, "rules changed")
        validate_rules(cfg, catalog, set(catalog["operations"]), rules)
        if grant["managed"]:
            binding = grant["ownerBinding"]
            require(
                binding
                and hashlib.sha256(binding.encode()).hexdigest() == hashes[kind]
                and credential["claimed"]
                and credential["claimed"] == credential["claimUntil"],
                "custody proof",
            )
        else:
            require(mode == "dry-run" and not credential["claimed"], "not yet adopted")
        require(kind not in records, "duplicate")
        records[kind] = grant
    require(len({a["managed"] for a in records.values()}) == 1, "partial gateway state")
    return records


def run(c, plan, inventory, catalog, mode):
    require(mode in ("dry-run", "commit", "rollback"), "mode")
    records = verify_pair(plan, inventory, catalog, mode)
    system = records["hr"]["name"]
    c.execute("BEGIN IMMEDIATE" if mode != "dry-run" else "BEGIN")
    with c:
        present = set()
        for item in records.values():
            aid = item["id"]
            owner = CUSTODY_PREFIX + aid
            require(
                not c.execute(
                    "SELECT 1 FROM admins WHERE username=?", (owner,)
                ).fetchone()
                and not c.execute(
                    "SELECT 1 FROM applicants WHERE username=?", (owner,)
                ).fetchone(),
                "reserved identity",
            )
            p = profile(c, aid)
            present.add(p is not None)
            if p is not None:
                require(
                    bound(p, item)
                    and p["applicant"] == owner
                    and p["system"] == system
                    and p["sso_id"] is None
                    and p["profile"] is None,
                    "binding mismatch",
                )
                if mode == "rollback":
                    require(
                        p["reviewed"] is None
                        and not c.execute(
                            "SELECT 1 FROM access_requests WHERE applicant=?", (owner,)
                        ).fetchone()
                        and not c.execute(
                            "SELECT 1 FROM access_events WHERE app_id=? AND action NOT IN ('adopt','unadopt')",
                            (aid,),
                        ).fetchone(),
                        "already in use",
                    )
        require(len(present) == 1, "partial local state")
        exists = present.pop()
        change = (mode == "commit" and not exists) or (mode == "rollback" and exists)
        if change:
            for item in records.values():
                aid = item["id"]
                if mode == "commit":
                    c.execute(
                        "INSERT INTO access_profiles(app_id,applicant,system,binding) VALUES(?,?,?,?)",
                        (aid, CUSTODY_PREFIX + aid, system, item["ownerBinding"]),
                    )
                else:
                    c.execute("DELETE FROM access_profiles WHERE app_id=?", (aid,))
                audit(
                    c,
                    {"username": "ssh-operator"},
                    "adopt" if mode == "commit" else "unadopt",
                    aid=aid,
                    comment="接入中心代管原有授权" if mode == "commit" else "撤回代管",
                    snapshot={"rev": item["rev"], "operations": len(item["rules"])},
                )
        return {
            "mode": mode,
            "changed": change,
            "profiles": 2 if exists != change else 0,
        }


def main():
    mode = sys.argv[1] if len(sys.argv) == 2 else "dry-run"
    require(os.getenv("PORTAL_ENVIRONMENT") == "production", "environment")
    db = Path(os.environ.get("ACM_DATA", "/data")) / "web.sqlite"
    gateway = Gateway()
    plan = json.loads(os.environ["PORTAL_ADOPTION_JSON"])
    c = sqlite3.connect(
        db.as_uri() + ("?mode=ro" if mode == "dry-run" else "?mode=rw"), uri=True
    )
    c.row_factory = sqlite3.Row
    try:
        print(
            json.dumps(
                run(
                    c,
                    plan,
                    gateway.call("/inventory")["apps"],
                    gateway.call("/catalog"),
                    mode,
                )
            )
        )
    finally:
        c.close()


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        sys.exit("Adoption rejected (" + type(exc).__name__ + ")")
