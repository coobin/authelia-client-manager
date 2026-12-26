import csv
from io import BytesIO, StringIO
from zipfile import ZipFile
import json
import subprocess
import sys

import pytest
from fastapi import HTTPException
from acm.access_docs import make_bundle


def sample():
    op = {
        "path": "/api/v1/kingdee/test",
        "title": "合同明细",
        "source": "kingdee",
        "params": {"orgCode": "code?", "dateTo": "date", "recordId": "id?"},
        "fields": ["recordId", "otherBudget", "amount"],
        "required": ["recordId"],
        "labels": {"recordId": "内码", "otherBudget": "其他预算", "amount": "=10+10"},
        "collection": True,
        "pagination": True,
        "selectableFields": True,
    }
    client = {
        "name": "<img src=x>",
        "rev": 2,
        "mode": "service",
        "credentials": [{"token": "must_not_escape"}],
        "rules": [
            {"operation": "example", "fields": {"recordId": "FULL", "amount": "FULL"}},
            {"operation": "example", "fields": {"recordId": "FULL"}},
            {"operation": "ignored", "deny": True, "fields": {}},
        ],
    }
    return client, {"example": op, "ignored": {**op, "path": "/hidden"}}


def test_download_matches_grant_without_secrets(tmp_path):
    with ZipFile(
        BytesIO(make_bundle(*sample(), "https://gateway.example.com"))
    ) as bundle:
        assert {x for x in bundle.namelist()} == {
            "index.html",
            "fields.csv",
            "README.md",
            "example.py",
            "openapi.json",
        }
        for name in bundle.namelist():
            t = bundle.read(name).decode()
            for banned in ("must_not_escape", "/hidden", "otherBudget", "其他预算"):
                assert banned not in t
        assert "<img" not in bundle.read("index.html").decode()
        action = json.loads(bundle.read("openapi.json"))["paths"][
            "/api/v1/kingdee/test"
        ]["get"]
        assert {p["name"] for p in action["parameters"]} == {
            "recordId",
            "dateTo",
            "limit",
            "cursor",
            "fields",
        }
        assert next(
            p["required"] for p in action["parameters"] if p["name"] == "dateTo"
        )
        table = list(
            csv.reader(StringIO(bundle.read("fields.csv").decode("utf-8-sig")))
        )
        assert table[-1][3] == "'=10+10" and table[-1][-1] == "按行返回"
        bundle.extractall(tmp_path)
    output = subprocess.check_output(
        [sys.executable, str(tmp_path / "example.py")], text=True
    )
    assert "合同明细" in output


def test_missing_operation_or_invalid_origin_blocks_docs():
    client, catalog = sample()
    with pytest.raises(HTTPException):
        make_bundle(client, catalog, "https://u:p@gateway.example.com")
    with pytest.raises(HTTPException):
        make_bundle(client, {}, "https://gateway.example.com")
