"""Fixed operations for the API administration UI under an ACM reviewer session."""

import ipaddress
import json
import os
import re
from urllib.parse import parse_qsl, urlencode

from fastapi import Depends, HTTPException, Request
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool

from .common import now

PREFIX = "/api/management/v1"
MAX_BODY = 131072
GET = {"/state", "/kingdee/catalog", "/kingdee/report-template", "/audit-events"}
ID = r"[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}"
AUDIT_QUERY = {
    "status": r"[245][0-9]{2}",
    "before": r"[0-9]{1,18}",
    "source": r"xrxs|kingdee",
    "app": ID,
}
# Route, audit action, acceptable body keys. Business/field validation and
# atomic policy, credential and managed-grant checks stay at the issuer.
SUBJECT = r"[a-zA-Z0-9_.-]{1,100}"
EXPIRY = {"permanent", "expires", "makeAppPermanent"}
POST = (
    (
        "/apps",
        "create",
        {
            "name",
            "owner",
            "purpose",
            "mode",
            "rpm",
            "allowedIps",
            "expires",
            "permanent",
        },
    ),
    (f"/apps/{ID}/drafts", "draft", {"revision", "rules"}),
    (f"/drafts/{ID}/preview", "preview", set()),
    (f"/drafts/{ID}/publish", "publish", {"digest"}),
    (f"/drafts/{ID}/discard", "discard", set()),
    (f"/apps/{ID}/enable", "enable", set()),
    (f"/apps/{ID}/suspend", "suspend", set()),
    (f"/apps/{ID}/credentials", "issue", EXPIRY),
    (f"/apps/{ID}/credentials/{ID}/expiry", "expiry", EXPIRY),
    (f"/apps/{ID}/credentials/{ID}/reveal", "reveal", set()),
    (f"/credentials/{ID}/revoke", "revoke", set()),
    (f"/subjects/{SUBJECT}/suspend", "subject-suspend", set()),
    ("/sources/(kingdee|xrxs)/switch", "source-switch", {"enabled", "revision"}),
    ("/sources/kingdee/probe", "probe", set()),
    ("/switch", "switch", {"enabled"}),
    ("/directory/refresh", "refresh", set()),
)
ERRORS = {
    400: ("INVALID_ARGUMENT", "请检查请求参数"),
    401: ("INVALID_CREDENTIAL", "当前会话已失效"),
    403: ("ACCESS_DENIED", "无权执行此操作。托管授权请通过接入申请办理变更。"),
    404: ("NOT_FOUND", "记录不存在或已失效"),
    409: ("REVISION_CHANGED", "版本或状态已变化，请刷新后重新核对"),
    413: ("PAYLOAD_TOO_LARGE", "请求过大，请缩小范围"),
    422: ("INVALID_ARGUMENT", "请检查输入内容"),
    429: ("RATE_LIMITED", "操作过于频繁，请稍后再试"),
    502: ("UPSTREAM_INVALID", "上游数据校验失败"),
    503: ("DEPENDENCY_UNAVAILABLE", "API 管理服务暂不可用"),
    504: ("UPSTREAM_TIMEOUT", "上游请求超时"),
}


def error(status, message=None, code=None, headers=None, request_id=None):
    if status not in ERRORS:
        status = 503
    standard, tip = ERRORS[status]
    text = message or tip
    payload = {"detail": text, "error": {"code": code or standard, "message": text}}
    if isinstance(request_id, str) and re.fullmatch(ID, request_id):
        payload["requestId"] = request_id
    return JSONResponse(payload, status_code=status, headers=headers)


def invalid_if(condition):
    if condition:
        raise ValueError


def audit_path(query):
    if not query:
        return "/audit-events"
    invalid_if(len(query) > 256 or b"%" in query)
    items = parse_qsl(
        query.decode("ascii"),
        strict_parsing=True,
        keep_blank_values=True,
        max_num_fields=4,
    )
    invalid_if(len(dict(items)) != len(items))
    for key, value in items:
        invalid_if(key not in AUDIT_QUERY or not re.fullmatch(AUDIT_QUERY[key], value))
    return "/audit-events?" + urlencode(items)


def unique_object(pairs):
    item = dict(pairs)
    invalid_if(len(item) != len(pairs))
    return item


async def parse_command(req, path):
    route = "/" + path
    invalid_if(req.scope["raw_path"] != (PREFIX + route).encode("ascii"))
    invalid_if(any(s in {"", ".", ".."} for s in path.split("/")))
    query = req.scope["query_string"]
    if req.method == "GET":
        invalid_if(route not in GET or (route != "/audit-events" and query))
        async for chunk in req.stream():
            invalid_if(chunk)
        return (
            "view",
            audit_path(query) if route == "/audit-events" else route,
            None,
            None,
            None,
        )
    invalid_if(
        query
        or req.headers.get("content-type", "").split(";")[0].strip().lower()
        != "application/json"
    )
    match = next((r for r in POST if re.fullmatch(r[0], route)), None)
    invalid_if(not match)
    _, action, keys = match
    request_id = req.headers.get("idempotency-key", "")
    invalid_if(
        len(req.headers.getlist("idempotency-key")) != 1
        or not re.fullmatch("[a-f0-9]{32}", request_id)
    )
    revision = req.headers.get("if-match")
    invalid_if(len(req.headers.getlist("if-match")) > 1)
    if action in ("publish", "expiry"):
        invalid_if(
            not re.fullmatch(
                r"[0-9]{1,10}" if action == "publish" else r"(?:permanent|[0-9]{1,16})",
                revision or "",
            )
        )
    else:
        invalid_if(revision is not None)
    raw = bytearray()
    async for chunk in req.stream():
        if len(raw) + len(chunk) > MAX_BODY:
            raise HTTPException(413)
        raw.extend(chunk)
    data = json.loads(raw.decode("utf8"), object_pairs_hook=unique_object)
    invalid_if(not isinstance(data, dict) or not data.keys() <= keys)
    # Reject invalid Unicode and non-finite numbers before the bridge serializes.
    json.dumps(data, allow_nan=False, ensure_ascii=False).encode()
    return action, route, data, request_id, revision


def present(result, route, action, csrf):
    status = result.get("status")
    data = result.get("data")
    if type(status) is not int or not isinstance(data, (dict, list)):
        return error(502)
    if status != 200:
        # User input and upstream exceptions must never be echoed to the browser.
        problem = data.get("error") if isinstance(data, dict) else None
        request_id = data.get("requestId") if isinstance(data, dict) else None
        if (
            status == 503
            and isinstance(problem, dict)
            and problem.get("code") == "STALE_DIRECTORY"
        ):
            return error(
                status,
                "请先在数据源管理中同步员工目录",
                "STALE_DIRECTORY",
                request_id=request_id,
            )
        return error(
            status,
            headers={"Retry-After": "60"} if status == 429 else None,
            request_id=request_id,
        )
    headers = {}
    if route == "/kingdee/report-template":
        headers["Content-Disposition"] = 'attachment; filename="kingdee-reports.json"'
    if route == "/state":
        if not isinstance(data, dict) or data.get("role") != "admin":
            return error(502)
        data = {**data, "csrf": csrf}
    if isinstance(data, dict) and "token" in data and action not in ("issue", "reveal"):
        return error(502)
    return JSONResponse(data, headers=headers)


def install_management(app, storage, current, can_review, approver):
    manager = os.getenv("ACM_GATEWAY_ADMIN", "").strip()
    try:
        entries = os.getenv("ACM_GATEWAY_CIDRS", "").split(",")
        invalid_if(any("/" not in entry for entry in entries))
        networks = tuple(ipaddress.ip_network(entry.strip()) for entry in entries)
    except ValueError:
        networks = ()
    configured = bool(
        re.fullmatch(SUBJECT, manager)
        and manager not in {".", "..", "ssh-operator"}
        and manager == approver
        and networks
        and os.getenv("PORTAL_SOCKET")
        and os.getenv("PORTAL_SECRET_FILE")
        and os.getenv("PORTAL_ENVIRONMENT") == "production"
    )

    def can_manage(req, u):
        if (
            not configured
            or not can_review(u)
            or u["username"] != manager
            or not req.client
            or "%" in req.client.host
        ):
            return False
        try:
            ip = ipaddress.ip_address(req.client.host)
        except ValueError:
            return False
        return any(ip in block for block in networks)

    @app.get(PREFIX + "/{path:path}")
    @app.post(PREFIX + "/{path:path}")
    async def command(path: str, req: Request, u=Depends(current)):
        actor = u["username"]
        if not can_manage(req, u):
            storage.audit(actor, "gateway-denied")
            return error(403)
        if req.method == "POST" and u["reauth"] < now() - 300:
            storage.audit(actor, "gateway-reauth-required")
            return error(
                403,
                "请先完成近期安全验证",
                "REAUTH_REQUIRED",
                {"X-ACM-Reauth-Required": "1"},
            )
        try:
            action, route, body, request_id, revision = await parse_command(req, path)
        except HTTPException as exc:
            storage.audit(actor, "gateway-invalid")
            return error(exc.status_code)
        except (ValueError, RecursionError):
            storage.audit(actor, "gateway-invalid")
            return error(400)
        payload = {
            "actor": actor,
            "ip": req.client.host,
            "method": req.method,
            "path": route,
            "body": body,
            "requestId": request_id,
            "revision": revision,
        }
        if req.method == "POST":
            storage.audit(actor, "gateway-" + action + "-requested", request_id)
        try:
            result = await run_in_threadpool(app.state.gateway.call, "/manage", payload)
            response = present(result, route, action, u["csrf"])
        except HTTPException as exc:
            response = error(exc.status_code)
        if req.method == "POST":
            storage.audit(
                actor, "gateway-" + action + "-" + str(response.status_code), request_id
            )
        return response

    return can_manage
