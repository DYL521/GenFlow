"""Unit tests for v1.3.0 features: DAG thread budgeting, S3Storage, ShareLink, and local_single_user auth."""
from __future__ import annotations

import io
from datetime import datetime, timedelta, timezone

import pytest
from beanie import PydanticObjectId

from config import settings
from flows.pipeline import _compute_r_threads
from models.share_link import ShareLink, generate_share_token, hash_share_token
from services.jwt_service import is_local_single_user_mode
from services.storage import S3Storage


class _FakeS3Error(Exception):
    def __init__(self, code: str, status: int):
        super().__init__(code)
        self.response = {"Error": {"Code": code}, "ResponseMetadata": {"HTTPStatusCode": status}}


class _FakeS3Client:
    def __init__(self):
        self.store: dict[str, bytes] = {}

    def put_object(self, Bucket: str, Key: str, Body: bytes, **kwargs):
        self.store[Key] = bytes(Body)

    def head_object(self, Bucket: str, Key: str):
        if Key not in self.store:
            raise _FakeS3Error("404", 404)
        return {"ContentLength": len(self.store[Key])}

    def get_object(self, Bucket: str, Key: str):
        if Key not in self.store:
            raise _FakeS3Error("NoSuchKey", 404)
        return {"Body": io.BytesIO(self.store[Key])}

    def list_objects_v2(self, Bucket: str, Prefix: str = "", **kwargs):
        items = [
            {"Key": k, "Size": len(v)}
            for k, v in sorted(self.store.items())
            if k.startswith(Prefix)
        ]
        return {"Contents": items, "IsTruncated": False}

    def generate_presigned_url(self, ClientMethod: str, Params: dict, ExpiresIn: int = 60):
        return f"https://s3.example/{Params['Bucket']}/{Params['Key']}?op={ClientMethod}&exp={ExpiresIn}"

    def delete_objects(self, Bucket: str, Delete: dict):
        for obj in Delete.get("Objects") or []:
            self.store.pop(obj["Key"], None)


def test_dag_parallel_thread_budgeting():
    assert _compute_r_threads(active_concurrency=1, total_threads=4) == 4
    assert _compute_r_threads(active_concurrency=2, total_threads=4) == 2
    assert _compute_r_threads(active_concurrency=3, total_threads=4) == 1
    assert _compute_r_threads(active_concurrency=8, total_threads=4) == 1


def test_s3_storage_full_contract():
    st = S3Storage(bucket="genflow-test", client=_FakeS3Client())
    assert st.kind == "s3"
    assert st.resolve_local_path("projects/p1/a.txt") is None
    assert not st.exists("projects/p1/results/06_annotated.h5ad")

    st.put_bytes("projects/p1/results/06_annotated.h5ad", b"h5ad-bytes", content_type="application/octet-stream")
    assert st.exists("projects/p1/results/06_annotated.h5ad")
    assert st.read_bytes("projects/p1/results/06_annotated.h5ad") == b"h5ad-bytes"

    listed = st.list_objects("projects/p1/")
    assert len(listed) == 1
    assert listed[0].size_bytes == len(b"h5ad-bytes")
    assert st.prefix_size_bytes("projects/p1/") == len(b"h5ad-bytes")

    assert "op=put_object" in st.presign_put("projects/p1/input/s1/a.h5")
    assert "op=get_object" in st.presign_get("projects/p1/results/06_annotated.h5ad")

    with pytest.raises(PermissionError):
        st.read_bytes("../etc/passwd")

    assert st.delete_prefix("projects/p1") == 1
    assert not st.exists("projects/p1/results/06_annotated.h5ad")


def test_share_link_token_hash_expiry_and_revocation():
    token, token_hash, prefix = generate_share_token()
    assert len(token) >= 32
    assert prefix == token[:8]
    assert hash_share_token(token) == token_hash
    assert hash_share_token(token + "x") != token_hash

    now = datetime.now(timezone.utc)
    active = ShareLink.model_construct(
        id=PydanticObjectId(),
        project_id=PydanticObjectId(),
        created_by=PydanticObjectId(),
        token_hash=token_hash,
        token_prefix=prefix,
        label="Reviewer #1",
        expires_at=now + timedelta(days=7),
        revoked=False,
    )
    assert active.is_active(now)

    active.revoked = True
    assert not active.is_active(now)

    expired = ShareLink.model_construct(
        id=PydanticObjectId(),
        project_id=PydanticObjectId(),
        created_by=PydanticObjectId(),
        token_hash=token_hash,
        token_prefix=prefix,
        label="Expired",
        expires_at=now - timedelta(seconds=1),
        revoked=False,
    )
    assert not expired.is_active(now)


def test_local_single_user_mode_toggle(monkeypatch):
    monkeypatch.setattr(settings, "auth_mode", "multi_user")
    assert not is_local_single_user_mode()

    monkeypatch.setattr(settings, "auth_mode", "local_single_user")
    assert is_local_single_user_mode()
