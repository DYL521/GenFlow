"""Unit tests for the unified StorageBackend (LocalStorage + OssStorage + reserved S3 slot)."""
from __future__ import annotations

import asyncio
from types import SimpleNamespace

import oss2
import pytest
from fastapi import HTTPException
from fastapi.responses import FileResponse

from config import settings
from services.storage import (
    LocalStorage,
    OssStorage,
    StorageBackend,
    StorageNotConfiguredError,
    get_storage,
    serve_storage_file,
)


@pytest.fixture(autouse=True)
def setup_db():
    """Pure storage unit tests do not require MongoDB."""
    yield


class _FakeOssBody:
    def __init__(self, data: bytes):
        self._data = data

    def read(self) -> bytes:
        return self._data


class _FakeOssBucket:
    def __init__(self):
        self.store: dict[str, bytes] = {}

    def put_object(self, key: str, data: bytes, headers=None):
        self.store[key] = data

    def head_object(self, key: str):
        if key not in self.store:
            raise oss2.exceptions.NoSuchKey(404, {}, b"", {})
        return SimpleNamespace(content_length=len(self.store[key]))

    def get_object(self, key: str):
        if key not in self.store:
            raise oss2.exceptions.NoSuchKey(404, {}, b"", {})
        return _FakeOssBody(self.store[key])

    def sign_url(self, method: str, key: str, expires: int, slash_safe: bool = True) -> str:
        return f"https://oss.example.com/{key}?method={method}&expires={expires}"

    def batch_delete_objects(self, keys: list[str]):
        for k in keys:
            self.store.pop(k, None)


def test_local_storage_crud_and_traversal_guard(tmp_path):
    st = LocalStorage(tmp_path)
    assert isinstance(st, StorageBackend)
    assert st.kind == "local"

    st.put_bytes("projects/p1/tables/a.csv", b"col\n1\n")
    st.put_bytes("projects/p1/figures/b.png", b"PNG")
    assert st.exists("projects/p1/tables/a.csv")
    assert st.read_text("projects/p1/tables/a.csv") == "col\n1\n"

    objs = st.list_objects("projects/p1")
    assert [o.key for o in objs] == ["projects/p1/figures/b.png", "projects/p1/tables/a.csv"]
    assert st.prefix_size_bytes("projects/p1") == len(b"col\n1\n") + len(b"PNG")

    with pytest.raises(PermissionError):
        st.read_bytes("../secret.txt")
    assert st.exists("../secret.txt") is False

    assert st.delete_prefix("projects/p1") == 2
    assert st.list_objects("projects/p1") == []


def test_oss_storage_crud_and_presign(monkeypatch):
    bucket = _FakeOssBucket()
    st = OssStorage(bucket=bucket)
    assert isinstance(st, StorageBackend)
    assert st.kind == "oss"
    assert st.resolve_local_path("projects/p1/a.txt") is None

    # Mock oss2.ObjectIterator to iterate our fake bucket store
    def _fake_iter(b, prefix=""):
        return [
            SimpleNamespace(key=k, size=len(v))
            for k, v in sorted(b.store.items())
            if k.startswith(prefix)
        ]

    monkeypatch.setattr(oss2, "ObjectIterator", _fake_iter)

    st.put_bytes("projects/p1/results/summary.json", b'{"ok":true}', content_type="application/json")
    assert st.exists("projects/p1/results/summary.json")
    assert not st.exists("projects/p1/results/missing.json")
    assert st.read_text("projects/p1/results/summary.json") == '{"ok":true}'

    with pytest.raises(FileNotFoundError):
        st.read_bytes("projects/p1/results/missing.json")

    assert st.prefix_size_bytes("projects/p1/") == len(b'{"ok":true}')
    assert "method=PUT" in st.presign_put("projects/p1/input/s1/a.h5")
    assert "method=GET" in st.presign_get("projects/p1/results/summary.json")

    assert st.delete_prefix("projects/p1") == 1
    assert not st.exists("projects/p1/results/summary.json")


def test_get_storage_factory_and_s3_guard(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "storage_backend", "s3")
    monkeypatch.setattr(settings, "s3_bucket", "")
    with pytest.raises(StorageNotConfiguredError, match="S3_BUCKET"):
        get_storage()

    monkeypatch.setattr(settings, "storage_backend", "auto")
    monkeypatch.setattr(settings, "oss_access_key_id", "")
    monkeypatch.setattr(settings, "s3_bucket", "")
    monkeypatch.setattr(settings, "local_storage_root", str(tmp_path))
    assert get_storage().kind == "local"

    monkeypatch.setattr(settings, "local_storage_root", "")
    with pytest.raises(StorageNotConfiguredError):
        get_storage()


def test_serve_storage_file_local_and_oss(tmp_path):
    local = LocalStorage(tmp_path)
    local.put_bytes("projects/p1/figures/umap.png", b"fakepng")
    resp = asyncio.run(serve_storage_file(local, "projects/p1/figures/umap.png", inline=True))
    assert isinstance(resp, FileResponse)
    assert resp.headers["cache-control"] == "private, no-store"

    oss = OssStorage(bucket=_FakeOssBucket())
    oss.put_bytes("projects/p1/tables/deg.csv", b"gene,fc\nPECAM1,2.1\n")
    resp2 = asyncio.run(
        serve_storage_file(oss, "projects/p1/tables/deg.csv", filename="deg.csv", media_type="text/csv")
    )
    assert resp2.body == b"gene,fc\nPECAM1,2.1\n"
    assert 'filename="deg.csv"' in resp2.headers["content-disposition"]

    with pytest.raises(HTTPException) as exc:
        asyncio.run(serve_storage_file(oss, "projects/p1/tables/missing.csv"))
    assert exc.value.status_code == 404


def test_result_zip_manifest_includes_sha256_checksums(tmp_path):
    import hashlib
    import json
    import zipfile

    from api.results import _package_result_zip

    base = tmp_path / "projects" / "p1"
    (base / "tables").mkdir(parents=True)
    (base / "results").mkdir(parents=True)
    csv_bytes = b"gene,avg_log2FC\nPECAM1,2.5\n"
    json_bytes = b'{"n_cells": 100}\n'
    (base / "tables" / "08_deg.csv").write_bytes(csv_bytes)
    (base / "results" / "step_06_audit.json").write_bytes(json_bytes)

    buf = _package_result_zip(
        base, "p1", "2026-01-01T00:00:00Z", [], {"materials_methods": "# Methods\nTest prose"}
    )
    with zipfile.ZipFile(buf, "r") as zf:
        manifest = json.loads(zf.read("manifest.json").decode("utf-8"))
        assert zf.read("materials-and-methods.md").decode("utf-8") == "# Methods\nTest prose"
    assert manifest["manifest_version"] == 2
    assert manifest["checksums_sha256"]["tables/08_deg.csv"] == hashlib.sha256(csv_bytes).hexdigest()
    assert manifest["checksums_sha256"]["results/step_06_audit.json"] == hashlib.sha256(json_bytes).hexdigest()
    assert "materials-and-methods.md" in manifest["checksums_sha256"]
