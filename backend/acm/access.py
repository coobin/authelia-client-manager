"""API access requests. Only the gateway can issue and consume credentials."""

import json
import os
import re
import time
from collections import defaultdict
from ipaddress import ip_network
from pathlib import Path
from typing import Annotated, Literal
from uuid import uuid4

import httpx
from fastapi import APIRouter, Depends, HTTPException, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from .common import now

DAY = 86_400_000
# Internal, non-login principals are provisioned offline for legacy grants. They
# never become employee sessions or recipients of newly issued credentials.
CUSTODY_PREFIX = "custody:"
CUSTODY_ACTIONS = frozenset({"change", "renew", "owner", "suspend", "resume", "revoke"})

DAILY_REPORT = "xrxs.attendance.report.daily"
LEGACY_HOURS = {
    f"column.holidayType{suffix}Hour": f"假期类型 {number} 时长（小时）"
    for suffix, number in (("One", 1), ("Two", 2), ("Three", 3), ("Eleven", 11))
}

IDENT = Annotated[
    str, Field(min_length=1, max_length=200, pattern=r"^[^\x00-\x1f\x7f]+$")
]
TITLE = Annotated[
    str, Field(min_length=1, max_length=60, pattern=r"^[^\x00-\x1f\x7f]+$")
]
ID = Annotated[str, Field(min_length=1, max_length=128, pattern=r"^[a-zA-Z0-9_.-]+$")]
CONFIG_KEYS = (
    "name",
    "owner",
    "purpose",
    "mode",
    "rpm",
    "expires",
    "allowedIps",
    "rules",
)
FIELDS_BY_ACTION = {
    "change": {"rules", "rpm", "allowedIps"},
    "renew": {"expires"},
    "owner": {"owner"},
}
ACTION = Literal[
    "create", "change", "renew", "owner", "rotate", "suspend", "resume", "revoke"
]


def millis():
    return time.time_ns() // 1_000_000


def encode(data):
    return json.dumps(data, ensure_ascii=False, separators=(",", ":"))


def ensure(condition, detail="申请内容有误，请检查后重试", status=422):
    if not condition:
        raise HTTPException(status, detail)


def conflict(condition):
    ensure(condition, "版本或状态已变更，请刷新后重试", 409)


class Gateway:
    """A fixed set of operations on a dedicated private socket. No user-supplied URLs."""

    def call(self, path, data=None):
        sock = os.getenv("PORTAL_SOCKET")
        secret_file = os.getenv("PORTAL_SECRET_FILE")
        ensure(
            sock
            and secret_file
            and path in {"/catalog", "/inventory", "/apply", "/claim", "/manage"},
            "API 开放平台尚未连接",
            503,
        )
        try:
            secret = Path(secret_file).read_text().strip()
            if not re.fullmatch("[a-fA-F0-9]{64}", secret):
                raise ValueError
            with httpx.Client(
                transport=httpx.HTTPTransport(uds=sock),
                base_url="http://portal",
                headers={"Authorization": f"Bearer {secret}"},
                trust_env=False,
                timeout=130 if path == "/manage" else 12,
            ) as client:
                response = client.request(
                    "GET" if data is None else "POST", path, json=data
                )
            if response.status_code != 200:
                status = response.status_code
                message = {
                    400: "开放平台拒绝了配置，请核对字段、授权范围和有效期",
                    403: "开放平台未授权此项操作",
                    404: "开放平台找不到目标应用或凭证",
                    409: "开放平台版本、领取状态或应用名称冲突，请检查当前授权及凭证",
                    410: "凭证领取窗口已关闭",
                    422: "开放平台配置校验失败",
                    429: "请求较多，请稍后重试",
                }.get(status)
                if message:
                    raise HTTPException(status, message)
                raise ValueError
            payload = response.json()
            if not isinstance(payload, dict):
                raise ValueError
            return payload
        except (httpx.HTTPError, OSError, ValueError):
            raise HTTPException(503, "API 开放平台暂时不可用，请稍后重试") from None


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, strict=True)


class Rule(Strict):
    operation: ID
    scope: ID
    ids: list[IDENT] = Field(max_length=500)
    fields: dict[IDENT, Literal["FULL", "MASK"]] = Field(min_length=1, max_length=1000)
    person: ID | None = None
    filter: Literal[False] = False


class Config(Strict):
    name: TITLE
    owner: TITLE
    purpose: IDENT
    mode: Literal["service", "delegated"]
    rpm: int = Field(ge=1, le=600)
    expires: Annotated[int, Field(gt=0, le=8640000000000000)] | None
    allowedIps: list[IDENT] = Field(max_length=40)
    rules: list[Rule] = Field(min_length=1, max_length=200)

    @field_validator("allowedIps")
    @classmethod
    def normalize_ips(cls, values):
        result = [str(ip_network(v, strict=True)) for v in values]
        if len(set(result)) != len(result):
            raise ValueError
        return result


class Submission(Strict):
    system: IDENT
    department: IDENT
    businessOwner: IDENT
    technicalOwner: IDENT
    contact: str = Field(min_length=1, max_length=254)
    environment: Literal["development", "test", "production"]
    reason: str = Field(min_length=1, max_length=2000)
    ssoId: ID | None = None
    action: ACTION
    appId: ID | None = None
    rev: Annotated[int, Field(ge=0)] | None = None
    kid: ID | None = None
    ownerEmail: str = Field(default="", max_length=254)
    config: Config

    @model_validator(mode="after")
    def valid_target(self):
        is_new = self.action == "create"
        if (self.appId is None) != is_new or (self.rev is None) != is_new:
            raise ValueError
        if (self.action in ("rotate", "revoke", "renew")) != (self.kid is not None):
            raise ValueError
        if self.action == "owner" and not self.ownerEmail:
            raise ValueError
        return self


class Version(Strict):
    version: int = Field(ge=1)


class Resubmit(Version):
    payload: Submission


class Review(Version):
    decision: Literal["approve", "reject", "return"]
    comment: str = Field(default="", max_length=2000)
    config: Config | None = None


class Check(Strict):
    rev: int
    comment: str = Field(min_length=1, max_length=2000)


class Group(Strict):
    rev: int
    system: IDENT


class Template(Strict):
    name: TITLE
    operations: list[ID] = Field(min_length=1, max_length=200)


class Catalog(Version):
    visible: list[ID] = Field(max_length=5000)
    templates: list[Template] = Field(max_length=100)


class Claim(Strict):
    pass


def default_catalog(operations):
    # No generic bill or report becomes visible simply by registering it.
    worktime = [
        op
        for slug in (
            "sales-contracts",
            "personnel-budgets",
            "tax-rates",
            "items",
            "receipts",
            "terms",
            "industries",
            "service-income",
        )
        for op in operations
        if op.startswith("kingdee.worktime." + slug + ".")
    ]
    options = [
        ("工时系统数据同步", worktime),
        ("员工基础信息", ["employees.list"]),
        ("考勤日报", ["xrxs.attendance.report.daily"]),
    ]
    templates = [
        {"name": n, "operations": ids}
        for n, ids in options
        if ids and set(ids) <= operations.keys()
    ]
    return {
        "version": 1,
        "templates": templates,
        "visible": [k for t in templates for k in t["operations"]],
    }


def catalog(c, operations):
    r = c.execute("SELECT content FROM access_catalog WHERE id=1").fetchone()
    data = json.loads(r[0]) if r else default_catalog(operations)
    data["visible"] = [key for key in data["visible"] if key in operations]
    data["templates"] = [
        t for t in data["templates"] if set(t["operations"]) <= set(data["visible"])
    ]
    return data


def retained_hours(app):
    """Describe the four pre-existing optional columns only on this grant."""
    if not app.get("managed") or app.get("mode") != "service":
        return {}
    return {
        field: title
        for rule in app["rules"]
        if rule["operation"] == DAILY_REPORT
        and rule["scope"] == "CUSTOM_DEPARTMENTS"
        and not rule.get("deny")
        for field, title in LEGACY_HOURS.items()
        if rule["fields"].get(field) == "FULL"
    }


def validate_rules(cfg, catalog_data, visible, prior_rules=()):
    delegated = cfg.mode == "delegated"
    ensure(not delegated or catalog_data["delegated"], "当前开放平台不支持员工委托调用")
    pairs = defaultdict(set)
    for r in cfg.rules:
        op = catalog_data["operations"].get(r.operation)
        ensure(
            op and r.operation in visible,
            "所选接口不在可申请目录内，请刷新后重新选择",
            403,
        )
        ensure(not (op["serviceOnly"] and delegated), "所选接口仅支持后台同步")
        ensure(r.scope in op["scopes"], "数据范围不可用")
        extras = r.fields.keys() - set(op["fields"])
        if extras:
            # The permission is specific to one rule, never to a field name alone.
            # Do not union department sets across two rules with different fields.
            ensure(
                not delegated
                and r.person is None
                and r.operation == DAILY_REPORT
                and r.scope == "CUSTOM_DEPARTMENTS"
                and extras <= LEGACY_HOURS.keys()
                and any(
                    old["operation"] == r.operation
                    and old["scope"] == r.scope
                    and old.get("person") is None
                    and not old.get("deny")
                    and not old.get("filter")
                    and set(r.ids) <= set(old["ids"])
                    and all(
                        old["fields"].get(k) == r.fields[k] == "FULL" for k in extras
                    )
                    for old in prior_rules
                ),
                "额外字段不在可申请目录内，存量假期列只能在原部门范围内保留或缩减",
                403,
            )
        ensure(set(op["required"]) <= r.fields.keys(), "请保留接口的必选字段")
        ensure(
            all(
                v == "FULL" or (k == "mobile" and v == "MASK")
                for k, v in r.fields.items()
            )
        )
        ensure(
            delegated
            or (
                r.person is None
                and r.scope
                not in ("SELF", "DEPARTMENT", "DIRECT_REPORTS", "ALL_REPORTS")
            ),
            "请检查调用身份",
        )
        requires = r.scope in (
            "KINGDEE_RECORDS",
            "KINGDEE_ORGS",
            "CUSTOM_EMPLOYEES",
            "CUSTOM_DEPARTMENTS",
            "DEPARTMENT_TREE",
            "RESOURCE_IDS",
            "COMPANY",
        )
        ensure(
            bool(r.ids) == requires and len(set(r.ids)) == len(r.ids),
            "请核对授权范围的目标编码",
        )
        if r.scope.startswith("KINGDEE_"):
            ensure(
                len(r.ids) <= 100
                and (
                    "*" not in r.ids
                    or (r.scope == "KINGDEE_RECORDS" and r.ids == ["*"])
                ),
                "请核对金蝶授权范围",
            )
        pairs[r.operation].add(r.person is None)
    ensure(
        all(
            pair == ({True, False} if delegated else {True}) for pair in pairs.values()
        ),
        "委托调用需要应用和员工两级授权",
    )


def check_reduction(original, approved):
    """Review may reduce but never silently widen an employee's request."""
    valid = all(
        getattr(original, key) == getattr(approved, key)
        for key in ("name", "owner", "purpose", "mode")
    )
    valid = valid and approved.rpm <= original.rpm
    if original.expires is not None:
        valid = (
            valid
            and approved.expires is not None
            and approved.expires <= original.expires
        )
    if original.allowedIps:
        previous = [ip_network(ip) for ip in original.allowedIps]
        valid = (
            valid
            and bool(approved.allowedIps)
            and all(
                any(
                    cidr.version == prior.version and cidr.subnet_of(prior)
                    for prior in previous
                )
                for cidr in map(ip_network, approved.allowedIps)
            )
        )
    for rule in approved.rules:
        valid = valid and any(
            rule.operation == old.operation
            and rule.person == old.person
            and rule.scope == old.scope
            and (old.ids == ["*"] or set(rule.ids) <= set(old.ids))
            and all(
                old.fields.get(f) == v or (old.fields.get(f) == "FULL" and v == "MASK")
                for f, v in rule.fields.items()
            )
            for old in original.rules
        )
    ensure(valid, "仅可在申请范围内缩减权限，扩大范围请退回补充", 403)


def alerts(app, due, at):
    stats = app["stats"]
    messages = []
    if stats["denied"]:
        messages.append(f"近 30 天拒绝 {stats['denied']} 次")
    if stats["limited"]:
        messages.append(f"近 30 天限流 {stats['limited']} 次")
    if stats["failed"]:
        messages.append(f"近 30 天失败 {stats['failed']} 次")
    if app["enabled"] and at - (stats["last"] or app["created"]) >= 30 * DAY:
        messages.append("已连续 30 天无成功调用，请考虑暂停")
    if due <= at:
        messages.append("已到 90 天复核期")
    for key in app["credentials"]:
        if key["revoked"] is not None:
            continue
        if key["claimUntil"] and not key["claimed"] and key["claimUntil"] <= at:
            messages.append("有凭证超过领取期限")
        if key["expires"] and key["expires"] <= at + 7 * DAY:
            messages.append(
                "有凭证已过期" if key["expires"] <= at else "有凭证将在 7 天内到期"
            )
    return list(dict.fromkeys(messages))


def audit(c, u, action, *, rid=None, aid=None, comment="", snapshot=None):
    c.execute(
        "INSERT INTO access_events(request_id,app_id,at,actor,action,comment,snapshot) VALUES(?,?,?,?,?,?,?)",
        (
            rid,
            aid,
            millis(),
            u["username"],
            action,
            comment,
            encode(snapshot) if snapshot else None,
        ),
    )
    c.execute(
        "INSERT INTO audit(at,actor,action,target) VALUES(?,?,?,?)",
        (now(), u["username"], "api-access-" + action, rid or aid or "catalog"),
    )


def require_request(c, rid, version=None):
    r = c.execute("SELECT * FROM access_requests WHERE id=?", (rid,)).fetchone()
    ensure(r, "找不到该申请", 404)
    if version is not None:
        conflict(r["version"] == version)
    return r


def employee(c, username):
    return c.execute(
        "SELECT * FROM applicants WHERE username=?", (username,)
    ).fetchone()


def reserved(username):
    return bool(username and username.startswith(CUSTODY_PREFIX))


def applicant_name(names, username):
    return "平台代管" if reserved(username) else names.get(username, "")


def target_owner(c, payload):
    if payload.action != "owner":
        return None
    matches = c.execute(
        "SELECT a.username FROM applicants a JOIN admins b ON b.username=a.username WHERE lower(a.email)=lower(?) AND b.role='applicant'",
        (payload.ownerEmail,),
    ).fetchall()
    ensure(
        len(matches) == 1 and not reserved(matches[0]["username"]),
        "请填写已登录过本平台的唯一员工邮箱，由管理员核实身份",
    )
    return matches[0]["username"]


def grant(inventory, aid):
    item = next((x for x in inventory if x["id"] == aid), None)
    ensure(item, "找不到该授权", 404)
    return item


def profile(c, aid):
    return c.execute("SELECT * FROM access_profiles WHERE app_id=?", (aid,)).fetchone()


def validate_request(c, payload, owner, catalog_data, inventory, environment):
    if reserved(owner):
        ensure(
            payload.appId
            and owner == CUSTODY_PREFIX + payload.appId
            and payload.action in CUSTODY_ACTIONS,
            "代管授权不能直接签发或轮换密钥，请先交接给真实员工",
            403,
        )
    else:
        ensure(employee(c, owner), "请使用统一认证员工账号申请", 403)
    ensure(payload.environment == environment, "申请环境与连接的开放平台环境不一致")
    cfg = payload.config
    if payload.action in ("create", "renew"):
        ensure(cfg.expires is None or cfg.expires > millis(), "有效期需晚于当前时间")
    visible = set(catalog(c, catalog_data["operations"])["visible"])
    if payload.action == "create":
        if payload.ssoId:
            sso = c.execute(
                "SELECT payload FROM applications WHERE id=? AND applicant=? AND status!='rejected'",
                (payload.ssoId, owner),
            ).fetchone()
            ensure(
                sso
                and json.loads(sso["payload"])["environment"] == payload.environment,
                "只能关联本人同一环境的认证申请",
                403,
            )
    else:
        p = profile(c, payload.appId)
        ensure(p and p["applicant"] == owner, "找不到该授权", 404)
        live = grant(inventory, payload.appId)
        ensure(bound(p, live), "授权归属已变化，请由管理员核对档案", 403)
        conflict(live["rev"] == payload.rev)
        ensure(
            p["system"] == payload.system and p["sso_id"] == payload.ssoId,
            "不能借变更申请切换所属应用",
        )
        if payload.kid:
            ensure(
                any(
                    x["kid"] == payload.kid and x["revoked"] is None
                    for x in live["credentials"]
                ),
                "凭证不属于该授权或已撤销",
            )
        current = {k: live[k] for k in CONFIG_KEYS}
        allowed_changes = FIELDS_BY_ACTION.get(payload.action, set())
        ensure(
            all(
                v == current[k]
                for k, v in cfg.model_dump().items()
                if k not in allowed_changes
            ),
            "变更包含与所选操作无关的授权内容",
        )
        # A hidden operation may be retained or removed, but never expanded by a policy change.
        if payload.action == "change":
            previous = [r for r in current["rules"] if r["operation"] not in visible]
            for r in cfg.rules:
                if r.operation not in visible:
                    ensure(r.model_dump() in previous, "未公开的接口不可新增权限", 403)
            visible.update(r["operation"] for r in previous)
    if payload.action in ("create", "change"):
        validate_rules(
            cfg,
            catalog_data,
            visible,
            current["rules"] if payload.action == "change" else (),
        )


def bound(p, item):
    # A stale local backup must not expose a transferred application to its previous owner.
    return bool(
        item["managed"]
        and p
        and p["applicant"]
        and (
            not reserved(p["applicant"])
            or p["applicant"] == CUSTODY_PREFIX + item["id"]
        )
        and p["binding"]
        and p["binding"] == item.get("ownerBinding")
    )


def default_group(item):
    if item["managed"]:
        return item["name"]
    groups = json.loads(os.getenv("PORTAL_LEGACY_GROUPS", "{}"))
    return groups.get(item["name"], item["name"])


def can_close(r):
    return r["status"] in ("approved", "failed") and not r["posted"]


def install_access(app, s, current, can_review, fresh_approver):
    api = APIRouter(prefix="/api/access")
    app.state.gateway = Gateway()
    environment = os.getenv("PORTAL_ENVIRONMENT", "production")
    base = os.getenv("PORTAL_API_BASE", "").rstrip("/")

    def participant(u=Depends(current)):
        ensure(
            not reserved(u["username"]) and (can_review(u) or u["role"] == "applicant"),
            "需要员工身份或指定审批人权限",
            403,
        )
        return u

    def inventory():
        return app.state.gateway.call("/inventory")["apps"]

    def definitions():
        result = app.state.gateway.call("/catalog")
        daily = result["operations"].get(DAILY_REPORT)
        if daily:
            # Dynamic leave columns can never become globally discoverable.
            daily["fields"] = [
                k for k in daily["fields"] if not k.startswith("column.")
            ]
            daily["labels"] = {
                k: v for k, v in daily["labels"].items() if not k.startswith("column.")
            }
        return result

    def checked_owner(c, payload, u):
        if not can_review(u):
            return u["username"]
        record = profile(c, payload.appId)
        ensure(record and record["applicant"], "审批人只能代办已托管授权的变更", 403)
        return record["applicant"]

    @api.get("/state")
    def state(u=Depends(participant)):
        catalog_data = definitions()
        apps = inventory()
        reviewer = can_review(u)
        at = millis()
        with s.connect() as c:
            c.execute("BEGIN")
            ops = catalog_data["operations"]
            conf = catalog(c, ops)
            requests = []
            app_ids = set()
            request_ids = set()
            grants = []
            visible = set(conf["visible"])
            notes = defaultdict(list)
            events = defaultdict(list)
            names = {
                r[0]: r[1] for r in c.execute("SELECT username,name FROM applicants")
            }
            profiles = {
                r["app_id"]: r for r in c.execute("SELECT * FROM access_profiles")
            }
            for item in apps:
                aid = item["id"]
                p = profiles.get(aid)
                matches = bound(p, item)
                if not reviewer and not (matches and p["applicant"] == u["username"]):
                    continue
                app_ids.add(aid)
                visible.update(r["operation"] for r in item["rules"])
                reviewed = (
                    p["reviewed"] if p and p["review_rev"] == item["rev"] else None
                )
                due = (reviewed or item["created"]) + 90 * DAY
                group_name = default_group(item)
                grants.append(
                    {
                        **{k: v for k, v in item.items() if k != "ownerBinding"},
                        "bound": matches,
                        "retainedLabels": retained_hours(item),
                        "custodied": matches and reserved(p["applicant"]),
                        "system": p["system"] if p else group_name,
                        "ssoId": p["sso_id"] if p else None,
                        "reviewed": reviewed,
                        "reviewDue": due,
                        "applicant_name": applicant_name(names, p["applicant"])
                        if p
                        else "",
                        "lastReview": p["last_review"] if p else "",
                        "profile": json.loads(p["profile"])
                        if p and p["profile"]
                        else None,
                        "notes": notes[aid],
                        "alerts": alerts(item, due, at),
                    }
                )
            for row in c.execute(
                "SELECT * FROM access_requests WHERE ? OR applicant=? ORDER BY (status='submitted') DESC,created DESC",
                (reviewer, u["username"]),
            ):
                req = dict(row)
                rid = req["id"]
                request_ids.add(rid)
                req["custodied"] = reserved(req["applicant"])
                req["applicant_name"] = applicant_name(names, req.pop("applicant"))
                req["canClose"] = can_close(req)
                req.pop("posted")
                req["target_name"] = names.get(req.pop("owner_target"), "")
                for field in ["payload", "approved", "result"]:
                    if req[field]:
                        req[field] = json.loads(req[field])
                req["events"] = events[rid]
                requests.append(req)
            for row in c.execute(
                "SELECT request_id,app_id,at,actor,action,comment FROM access_events ORDER BY id"
            ):
                e = dict(row)
                rid = e.pop("request_id")
                aid = e.pop("app_id")
                e["actor"] = names.get(e["actor"], e["actor"])
                if rid in request_ids:
                    events[rid].append(e)
                if aid in app_ids and (reviewer or (rid and rid in request_ids)):
                    notes[aid].append(e)
        return JSONResponse(
            {
                "requests": requests,
                "apps": grants,
                "operations": ops
                if reviewer
                else {k: v for k, v in ops.items() if k in visible},
                "templates": conf["templates"],
                "visible": conf["visible"],
                "catalogVersion": conf["version"],
                "delegated": catalog_data["delegated"],
                "base": base,
                "environment": environment,
            }
        )

    @api.post("/catalog")
    def update_catalog(body: Catalog, u=Depends(fresh_approver)):
        ops = definitions()["operations"]
        visible = set(body.visible)
        ensure(
            visible <= ops.keys() and len(visible) == len(body.visible),
            "请刷新目录后重新选择可见接口",
        )
        ensure(
            len({t.name for t in body.templates}) == len(body.templates),
            "模板名称不可重复",
        )
        for t in body.templates:
            ensure(
                set(t.operations) <= visible
                and len(t.operations) == len(set(t.operations)),
                "模板只能包含可申请的接口且不能重复",
            )
        with s.connect() as c:
            c.execute("BEGIN IMMEDIATE")
            conflict(catalog(c, ops)["version"] == body.version)
            after = {**body.model_dump(), "version": body.version + 1}
            c.execute(
                "INSERT OR REPLACE INTO access_catalog VALUES(1,?)", (encode(after),)
            )
            audit(c, u, "catalog", snapshot=after)
        return {"ok": True}

    def submit(payload, u, rid=None, version=None):
        ensure(
            s.limit(
                "api-access:" + u["username"],
                maximum=90 if can_review(u) else 30,
                window=3600,
            ),
            "提交较多，请稍后再试",
            429,
        )
        cat = definitions()
        inv = inventory() if payload.appId else []
        with s.connect() as c:
            c.execute("BEGIN IMMEDIATE")
            owner = checked_owner(c, payload, u)
            validate_request(c, payload, owner, cat, inv, environment)
            target = target_owner(c, payload)
            at = millis()
            if rid:
                r = require_request(c, rid, version)
                ensure(r["applicant"] == owner, "找不到该申请", 404)
                conflict(r["status"] == "returned")
                original = json.loads(r["payload"])
                ensure(
                    original["appId"] == payload.appId
                    and original["action"] == payload.action
                )
                c.execute(
                    """UPDATE access_requests SET status='submitted',payload=?,updated=?,version=version+1,comment='',
                           reviewer='',owner_target=? WHERE id=?""",
                    (payload.model_dump_json(), at, target, rid),
                )
                action = "resubmitted"
            else:
                rid = uuid4().hex
                c.execute(
                    """INSERT INTO access_requests(id,applicant,payload,status,created,updated,owner_target)
                          VALUES(?,?,?,'submitted',?,?,?)""",
                    (rid, owner, payload.model_dump_json(), at, at, target),
                )
                action = "submitted"
            audit(
                c, u, action, rid=rid, aid=payload.appId, snapshot=payload.model_dump()
            )
        return {"id": rid}

    @api.post("/requests")
    def create(payload: Submission, u=Depends(participant)):
        return submit(payload, u)

    @api.post("/requests/{rid}/resubmit")
    def resubmit(rid: str, body: Resubmit, u=Depends(participant)):
        return submit(body.payload, u, rid, body.version)

    @api.post("/requests/{rid}/review")
    def review(rid: str, body: Review, u=Depends(fresh_approver)):
        approving = body.decision == "approve"
        ensure(approving or body.comment, "退回或拒绝时请填写原因")
        if approving:
            cat = definitions()
            inv = inventory()
        with s.connect() as c:
            c.execute("BEGIN IMMEDIATE")
            r = require_request(c, rid, body.version)
            conflict(
                r["status"] == "submitted"
                or (body.decision == "reject" and can_close(r))
            )
            status = {
                "return": "returned",
                "reject": "rejected",
                "approve": "approved",
            }[body.decision]
            payload = Submission.model_validate_json(r["payload"])
            approved = None
            if approving:
                cfg = body.config or payload.config
                check_reduction(payload.config, cfg)
                conflict(target_owner(c, payload) == r["owner_target"])
                validate_request(
                    c,
                    payload.model_copy(update={"config": cfg}),
                    r["applicant"],
                    cat,
                    inv,
                    environment,
                )
                approved = cfg.model_dump_json()
            c.execute(
                """UPDATE access_requests SET status=?, version=version+1, updated=?, reviewer=?,comment=?,approved=? WHERE id=?""",
                (status, millis(), u["username"], body.comment, approved, rid),
            )
            audit(
                c,
                u,
                status,
                rid=rid,
                aid=payload.appId,
                comment=body.comment,
                snapshot=body.model_dump(),
            )
        return {"id": rid}

    @api.post("/requests/{rid}/publish")
    def publish(rid: str, body: Version, u=Depends(fresh_approver)):
        # Commit the exact command before sending. A lost response or web restart
        # must retry that command and ID, never create a second application/key.
        with s.connect() as c:
            before = require_request(c, rid, body.version)
            conflict(
                before["status"] in ("approved", "failed")
                or (
                    before["status"] == "publishing"
                    and before["updated"] < millis() - 30_000
                )
            )
        if not before["posted"]:
            cat = definitions()
            inv = inventory()
        with s.connect() as c:
            c.execute("BEGIN IMMEDIATE")
            r = require_request(c, rid, body.version)
            if r["posted"]:
                posted = json.loads(r["posted"])
            else:
                payload = Submission.model_validate_json(r["payload"])
                cfg = Config.model_validate_json(r["approved"])
                conflict(target_owner(c, payload) == r["owner_target"])
                validate_request(
                    c,
                    payload.model_copy(update={"config": cfg}),
                    r["applicant"],
                    cat,
                    inv,
                    environment,
                )
                posted = {
                    "requestId": rid,
                    "actor": u["username"],
                    "applicant": r["owner_target"] or r["applicant"],
                    "appId": payload.appId,
                    "action": payload.action,
                    "rev": payload.rev,
                    "kid": payload.kid,
                    "config": cfg.model_dump(),
                }
            c.execute(
                """UPDATE access_requests SET posted=?,version=version+1,status='publishing',
                         updated=?,error='' WHERE id=?""",
                (encode(posted), millis(), rid),
            )
            audit(c, u, "publishing", rid=rid, aid=posted["appId"])
        try:
            data = app.state.gateway.call("/apply", posted)
            # Only receipt fields belong in the portal. Never persist arbitrary gateway replies.
            binding = data.get("ownerBinding")
            if posted["action"] in ("create", "owner"):
                ensure(
                    isinstance(binding, str) and binding,
                    "开放平台授权归属回执不完整，请使用同一申请重试",
                    503,
                )
            result = {k: data.get(k) for k in ("appId", "rev", "kid", "claimUntil")}
            ensure(
                isinstance(result["appId"], str)
                and bool(result["appId"])
                and (posted["appId"] is None or result["appId"] == posted["appId"])
                and type(result["rev"]) is int
                and (
                    posted["action"] not in ("create", "rotate")
                    or (
                        isinstance(result["kid"], str)
                        and type(result["claimUntil"]) is int
                    )
                ),
                "开放平台回执不完整，请使用同一申请重试",
                503,
            )
        except HTTPException as exc:
            with s.connect() as c:
                c.execute("BEGIN IMMEDIATE")
                if c.execute(
                    """UPDATE access_requests SET status='failed',error=?,version=version+1,
                              updated=?, posted=CASE WHEN ? THEN NULL ELSE posted END
                              WHERE id=? AND status='publishing' AND version=?""",
                    (
                        exc.detail,
                        millis(),
                        exc.status_code in (400, 403, 404, 409, 410, 422),
                        rid,
                        body.version + 1,
                    ),
                ).rowcount:
                    audit(
                        c, u, "failed", rid=rid, aid=posted["appId"], comment=exc.detail
                    )
            raise
        with s.connect() as c:
            c.execute("BEGIN IMMEDIATE")
            r = require_request(c, rid)
            if r["status"] == "ready":
                return {"id": rid}
            ensure(r["posted"] == encode(posted), "发布版本冲突", 409)
            aid = result["appId"]
            original = json.loads(r["payload"])
            approved_profile = {**original, "config": posted["config"]}
            if posted["action"] == "create":
                c.execute(
                    """INSERT INTO access_profiles(app_id,applicant,system,sso_id,profile,binding)
                          VALUES(?,?,?,?,?,?) ON CONFLICT(app_id) DO UPDATE SET
                          applicant=excluded.applicant,system=excluded.system,
                          sso_id=excluded.sso_id,profile=excluded.profile,binding=excluded.binding
                          WHERE access_profiles.applicant IS NULL""",
                    (
                        aid,
                        r["applicant"],
                        original["system"],
                        original["ssoId"],
                        encode(approved_profile),
                        binding,
                    ),
                )
            elif posted["action"] == "owner":
                # A change of API owner conveys no SSO rights or old key delivery.
                approved_profile.update(
                    ssoId=None,
                    contact=original["ownerEmail"],
                    technicalOwner=posted["config"]["owner"],
                )
                c.execute(
                    "UPDATE access_profiles SET applicant=?,sso_id=NULL,profile=?,binding=? WHERE app_id=?",
                    (posted["applicant"], encode(approved_profile), binding, aid),
                )
            c.execute(
                """UPDATE access_requests SET result=?,version=version+1,status='ready',updated=?,error=''
                         WHERE id=?""",
                (encode(result), millis(), rid),
            )
            audit(c, u, "ready", rid=rid, aid=aid, snapshot=result)
        return {"id": rid}

    @api.post("/requests/{rid}/claim")
    def claim(rid: str, body: Claim, u=Depends(participant)):
        ensure(u["role"] == "applicant", "凭证仅由申请人本人领取", 403)
        with s.connect() as c:
            r = require_request(c, rid)
            ensure(r["applicant"] == u["username"], "找不到该申请", 404)
            ensure(
                r["status"] == "ready"
                and json.loads(r["payload"])["action"] in ("create", "rotate"),
                "此申请没有可领取的凭证",
                409,
            )
            result = json.loads(r["result"])
            p = profile(c, result["appId"])
            ensure(p and p["applicant"] == u["username"], "找不到该授权", 404)
            ensure(result["claimUntil"] > millis(), "凭证领取窗口已关闭", 410)
        # Only the issuer atomically consumes one-time claims, even if the portal
        # is restored from an earlier backup. No credential is stored in SQLite.
        try:
            key = app.state.gateway.call(
                "/claim", {"requestId": rid, "applicant": u["username"]}
            )
        except HTTPException:
            with s.connect() as c:
                audit(c, u, "claim_failed", rid=rid, aid=result["appId"])
            raise
        with s.connect() as c:
            audit(c, u, "claimed", rid=rid, aid=result["appId"])
        return {"token": key["token"]}

    @api.get("/apps/{aid}/docs.zip")
    def docs(aid: str, u=Depends(participant)):
        from .access_docs import make_bundle

        with s.connect() as c:
            p = profile(c, aid)
            reviewer = can_review(u)
            ensure(
                reviewer or (p and p["applicant"] == u["username"]), "找不到该授权", 404
            )
        item = grant(inventory(), aid)
        ensure(reviewer or bound(p, item), "找不到该授权", 404)
        ensure(base, "API 调用地址尚未配置", 503)
        ensure(
            item["rules"] and not item.get("reviewRequired"),
            "当前没有可生成文档的有效授权",
            409,
        )
        ops = definitions()["operations"]
        allowed = {r["operation"] for r in item["rules"] if not r.get("deny")}
        ensure(allowed and allowed <= ops.keys(), "接口目录已更新，请重新核对授权", 409)
        if DAILY_REPORT in allowed:
            daily = ops[DAILY_REPORT]
            daily["labels"] = {**daily["labels"], **retained_hours(item)}
        bundle = make_bundle(item, {op: ops[op] for op in allowed}, base)
        with s.connect() as c:
            if not reviewer:
                p = profile(c, aid)
                ensure(
                    bound(p, item) and p["applicant"] == u["username"],
                    "找不到该授权",
                    404,
                )
            audit(c, u, "download", aid=aid)
        return Response(
            content=bundle,
            media_type="application/zip",
            headers={"Content-Disposition": 'attachment; filename="api-access.zip"'},
        )

    @api.post("/apps/{aid}/check")
    def check(aid: str, body: Check, u=Depends(fresh_approver)):
        item = grant(inventory(), aid)
        conflict(item["rev"] == body.rev)
        with s.connect() as c:
            c.execute("BEGIN IMMEDIATE")
            c.execute(
                """INSERT INTO access_profiles(app_id,system,reviewed,review_rev,last_review)
                      VALUES(?,?,?,?,?) ON CONFLICT(app_id) DO UPDATE SET reviewed=excluded.reviewed,
                      review_rev=excluded.review_rev,last_review=excluded.last_review""",
                (aid, default_group(item), millis(), body.rev, body.comment),
            )
            audit(
                c,
                u,
                "checked",
                aid=aid,
                comment=body.comment,
                snapshot={"rev": body.rev, "rules": item["rules"]},
            )
        return {"ok": True}

    @api.post("/apps/{aid}/group")
    def group(aid: str, body: Group, u=Depends(fresh_approver)):
        item = grant(inventory(), aid)
        conflict(item["rev"] == body.rev)
        ensure(not item["managed"], "此操作仅用于存量应用归档", 403)
        with s.connect() as c:
            c.execute("BEGIN IMMEDIATE")
            c.execute(
                """INSERT INTO access_profiles(app_id,system) VALUES(?,?)
                      ON CONFLICT(app_id) DO UPDATE SET system=excluded.system""",
                (aid, body.system),
            )
            audit(c, u, "grouped", aid=aid, comment=body.system)
        return {"ok": True}

    app.include_router(api)
