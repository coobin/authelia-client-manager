"""Build a private documentation snapshot from the live, effective gateway grant."""

import csv
import io
import json
import re
from html import escape
from urllib.parse import urlsplit
from zipfile import ZIP_DEFLATED, ZipFile

from fastapi import HTTPException

_KINDS = {
    "date": "YYYY-MM-DD",
    "month": "YYYYMM",
    "monthInt": "YYYYMM",
    "compactDate": "YYYY-MM-DD",
    "code": "编码，精确匹配",
    "id": "对象 ID",
    "keyword": "关键词",
    "long": "长整数",
    "int": "整数",
    "ints": "用英文逗号分隔的整数",
    "seconds": "秒级时间戳",
    "flag": "0 或 1",
    "period": "期间或日期",
}
_GUIDE = [
    "仅从后端用 GET 调用，使用环境变量 API_TOKEN 注入完整凭证。不要将明文写入网址、仓库或日志。",
    "请求头为 Authorization: Bearer <完整凭证>。未指定 fields 时按行返回获批字段，实际范围受拒绝规则和当前权限限制。",
    "列表请求保持参数和凭证不变，将 page.nextCursor 作为 cursor 传入下一页。游标有效期 5 分钟，返回 null 时结束。",
    "400 检查参数或过期游标。401 检查凭证。403 检查授权与应用状态。409 从首页重新同步。429 按 Retry-After 退避。",
    "发生上游故障时保留上次完整结果。排查时提供 requestId、时间及接口名，勿发送密钥或完整响应。",
    "可导入 openapi.json，也可设置环境变量后执行 python3 example.py 查看可调用的路径，附加路径及 name=value 参数试读一页。",
]
_SAMPLE = '''"""仅使用标准库，拒绝跳转，不打印业务响应。"""
import json
import os
import re
import sys
from pathlib import Path
from urllib.parse import quote, urlencode
from urllib.request import build_opener, HTTPRedirectHandler, ProxyHandler, Request


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


spec = json.loads(Path(__file__).with_name("openapi.json").read_text(encoding="utf-8"))
client = build_opener(ProxyHandler({}), NoRedirect())


def read_page(path, query, assertion=None):
    operation = spec["paths"][path]["get"]
    query = dict(query)
    for p in operation["parameters"]:
        key = p["name"]
        if p["in"] == "path":
            value = str(query.pop(key))
            if not re.fullmatch(r"[a-zA-Z0-9_.-]+", value) or value in (".", ".."):
                raise ValueError("请核对路径参数")
            path = path.replace("{" + key + "}", quote(value, safe=""))
        elif p["in"] == "query" and p["required"] and key not in query:
            raise ValueError("缺少参数 " + key)
    url = spec["servers"][0]["url"] + path
    if query:
        url += "?" + urlencode(query)
    headers = {"Authorization": "Bearer " + os.environ["API_TOKEN"]}
    if "employee" in spec["security"][0]:
        headers["X-User-Assertion"] = assertion or os.environ["USER_ASSERTION"]
    with client.open(Request(url, headers=headers), timeout=60) as response:
        return json.load(response)


if __name__ == "__main__":
    if len(sys.argv) == 1:
        for route, item in spec["paths"].items():
            print(route, item["get"]["summary"])
    else:
        payload = read_page(sys.argv[1], dict(x.split("=", 1) for x in sys.argv[2:]))
        data = payload["data"]
        print("已读", len(data) if isinstance(data, list) else int(data is not None),
              "条，是否有下一页", bool((payload.get("page") or {}).get("nextCursor")))
'''


def _safe_csv(s):
    return "'" + s if s.lstrip().startswith(("=", "+", "-", "@")) else s


def _parameters(op, common):
    params = []
    for key in re.findall(r"\{(\w+)\}", op["path"]):
        params.append(
            dict(name=key, **{"in": "path"}, required=True, schema={"type": "string"})
        )
    for key, kind in (op.get("params") or {}).items():
        if (
            op["source"] == "kingdee"
            and key not in common
            and not kind.startswith("date")
        ):
            continue
        params.append(
            dict(
                name=key,
                **{"in": "query"},
                required=not kind.endswith("?"),
                description=_KINDS.get(kind.rstrip("?"), kind.rstrip("?")),
                schema={"type": "string"},
            )
        )
    if op.get("pagination"):
        params.extend(
            [
                {
                    "name": "limit",
                    "in": "query",
                    "required": False,
                    "description": "每页行数",
                    "schema": dict(type="integer", minimum=1, maximum=100, default=20),
                },
                {
                    "name": "cursor",
                    "in": "query",
                    "required": False,
                    "description": "下一页游标",
                    "schema": {"type": "string"},
                },
            ]
        )
    if op.get("selectableFields") and common:
        params.append(
            {
                "name": "fields",
                "in": "query",
                "required": False,
                "description": "英文逗号分隔，包含必需字段，仅可选各授权范围共有的列",
                "schema": {"type": "string"},
            }
        )
    return params


def _operation(key, op, rules):
    common = set.intersection(*(set(r["fields"]) for r in rules))
    fields = set.union(*(set(r["fields"]) for r in rules))
    required = [k for k in op["required"] if k in common]
    props = {}
    for k in dict.fromkeys([*op["fields"], *sorted(fields)]):
        if k not in fields:
            continue
        column = {"description": op["labels"].get(k) or k}
        if op["source"] == "kingdee":
            column.update(type="string", nullable=k not in required)
        props[k] = column
    item = {"type": "object", "properties": props, "additionalProperties": False}
    if required:
        item["required"] = required
    response = {
        "requestId": {"type": "string"},
        "data": {"type": "array", "items": item} if op.get("collection") else item,
    }
    if op.get("pagination"):
        response["page"] = {
            "type": "object",
            "properties": {"nextCursor": {"type": "string", "nullable": True}},
        }
    action = {
        "summary": op["title"],
        "operationId": key,
        "description": op.get("note") or op["title"],
        "parameters": _parameters(op, common),
        "responses": {
            "200": {
                "description": "读取成功",
                "content": {
                    "application/json": {
                        "schema": {"type": "object", "properties": response}
                    }
                },
            },
            "default": {"description": "请求未完成，请保留 requestId"},
        },
    }
    return action, [
        (
            k,
            column["description"],
            "必选" if k in required else "可选",
            "各范围可见" if k in common else "按行返回",
        )
        for k, column in props.items()
    ]


def _table(head, rows):
    header = "".join("<th>" + escape(k) + "</th>" for k in head)
    body = "".join(
        "<tr>" + "".join("<td>" + escape(x) + "</td>" for x in row) + "</tr>"
        for row in rows
    )
    return (
        "<table><thead><tr>"
        + header
        + "</tr></thead><tbody>"
        + body
        + "</tbody></table>"
    )


def make_bundle(app: dict, operations: dict, base: str) -> bytes:
    """Never serialize request metadata, credential records, staff identities or directory IDs."""
    origin = urlsplit(base)
    if (
        origin.scheme not in {"http", "https"}
        or not origin.hostname
        or origin.username
        or origin.password
        or origin.path.strip("/")
        or origin.query
        or origin.fragment
    ):
        raise HTTPException(503, "请配置 API 分发台服务地址")
    name = app["name"]
    paths, sections, contents = {}, [], []
    schemes = {"bearer": {"type": "http", "scheme": "bearer"}}
    guide = list(_GUIDE)
    if origin.scheme == "http":
        guide.insert(0, "此地址使用 HTTP，仅限可信内网。")
    if app["mode"] == "delegated":
        schemes["employee"] = {
            "type": "apiKey",
            "in": "header",
            "name": "X-User-Assertion",
        }
        guide.insert(
            0,
            "员工委托调用需为每个请求取得新的单次用户证明，示例通过 USER_ASSERTION 传入。",
        )
    grouped = {}
    for rule in app["rules"]:
        if not rule.get("deny"):
            grouped.setdefault(rule["operation"], []).append(rule)
    if not grouped or not grouped.keys() <= operations.keys():
        raise HTTPException(409, "授权与当前目录不一致，请管理员核对")
    columns = ("字段", "业务含义", "选取规则", "可见性")
    csv_file = io.StringIO(newline="")
    writer = csv.writer(csv_file)
    writer.writerow(("接口", "GET 路径", *columns))
    md = ["# API 接入说明", "", "服务地址 " + base, "", *guide, ""]
    for index, (key, rules) in enumerate(grouped.items()):
        op = operations[key]
        path, title = op["path"], op["title"]
        action, rows = _operation(key, op, rules)
        paths[path] = {"get": action}
        contents.append(f'<a href="#p{index}">{escape(title)}</a>')
        params = [
            (
                p["name"],
                "必填" if p["required"] else "可选",
                p.get("description", "路径参数"),
            )
            for p in action["parameters"]
        ]
        for row in rows:
            writer.writerow([_safe_csv(c) for c in (title, path, *row)])
        md.extend(
            [
                "## " + escape(title),
                "",
                "GET " + path,
                "",
                "、".join(k + "（" + req + "）" for k, req, _ in params) or "无参数",
                "",
                escape(action["description"]),
                "",
            ]
        )
        sections.append(
            f'<section id="p{index}"><h2>{escape(title)}</h2><code>GET {escape(path)}</code>'
            f"<p>{escape(action['description'])}</p>"
            + (_table(("参数", "要求", "格式"), params) if params else "")
            + _table(columns, rows)
            + '<a href="#top">回到目录 ↑</a></section>'
        )
    spec = {
        "openapi": "3.0.3",
        "info": {"title": name, "version": "1." + str(app["rev"])},
        "servers": [{"url": base.rstrip("/")}],
        "paths": paths,
        "components": {"securitySchemes": schemes},
        "security": [{s: [] for s in schemes}],
    }
    html = """<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline'">
<title>API 接入文档</title><style>
body{max-width:900px;padding:5vw;margin:auto;font:15px/1.8 system-ui;color:#183452;overflow-wrap:anywhere}
h1,h2{line-height:1.3}small{color:#516485}a{color:#2056af;display:inline-block;margin-right:16px}
code{font-size:14px;color:#057060}table{border-collapse:collapse;margin:20px 0;width:100%}
td,th{padding:9px;text-align:left;border-bottom:1px solid #d1dce7}th{background:#edf4fc}
section{margin-top:32px;border-top:2px solid #c5d6ee;break-before:page}tr{break-inside:avoid}
@media(max-width:600px){table{table-layout:fixed}td,th{font-size:13px;padding:6px}}
</style><body id="top"><small>承希应用接入中心　 /　 API 接入文档</small>"""
    html += f"<h1>{escape(name)}</h1><code>{escape(base)}</code><ul>"
    html += "".join(f"<li>{escape(line)}</li>" for line in guide) + "</ul>"
    html += "<h2>已授权接口</h2>" + "".join(contents + sections) + "</body></html>"
    buffer = io.BytesIO()
    with ZipFile(buffer, "w", ZIP_DEFLATED) as z:
        z.writestr("index.html", html)
        z.writestr("openapi.json", json.dumps(spec, ensure_ascii=False, indent=2))
        z.writestr("fields.csv", csv_file.getvalue().encode("utf-8-sig"))
        z.writestr("README.md", "\n\n".join(line for line in md if line) + "\n")
        z.writestr("example.py", _SAMPLE)
    return buffer.getvalue()
