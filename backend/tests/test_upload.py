from unittest.mock import MagicMock, patch

import pytest


async def _auth(client) -> tuple[str, str]:
    await client.post("/api/auth/register", json={
        "email": "up@example.com", "password": "pw12345", "name": "Uploader"
    })
    r = await client.post("/api/auth/login", json={"identifier": "up@example.com", "password": "pw12345"})
    token = r.json()["access_token"]
    create = await client.post("/api/projects", json={"name": "UploadProj"},
                               headers={"Authorization": f"Bearer {token}"})
    pid = create.json()["id"]
    return token, pid

@pytest.mark.asyncio
async def test_presign_url(client):
    token, pid = await _auth(client)
    with patch("api.upload.get_oss_client") as mock_get:
        mock_client = MagicMock()
        mock_client.presign_put.return_value = "https://oss.example.com/presigned-url"
        mock_get.return_value = mock_client
        r = await client.post("/api/upload/presign", json={
            "project_id": pid,
            "sample_name": "GSM4041337",
            "filename": "barcodes.tsv.gz",
            "content_type": "application/gzip"
        }, headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 200
    assert "upload_url" in r.json()
    assert "oss_key" in r.json()

@pytest.mark.asyncio
async def test_presign_rejects_traversal_and_bad_type(client):
    token, pid = await _auth(client)
    h = {"Authorization": f"Bearer {token}"}
    # Path traversal in filename / sample_name, and a disallowed extension, are
    # all refused before a key is ever signed.
    for payload in (
        {"sample_name": "S1", "filename": "../../etc/passwd"},
        {"sample_name": "S1", "filename": "evil.sh"},
        {"sample_name": "../x", "filename": "matrix.mtx.gz"},
    ):
        r = await client.post("/api/upload/presign",
                              json={"project_id": pid, "content_type": "x", **payload}, headers=h)
        assert r.status_code == 400, payload

@pytest.mark.asyncio
async def test_local_upload_enforces_size_and_containment(client, monkeypatch, tmp_path):
    from urllib.parse import quote

    from api.upload import _sign_key
    from config import settings
    monkeypatch.setattr(settings, "local_storage_root", str(tmp_path))
    monkeypatch.setattr(settings, "oss_access_key_id", "")
    monkeypatch.setattr(settings, "max_file_size_gb", 0)  # cap 0 → any bytes over limit
    token, pid = await _auth(client)
    h = {"Authorization": f"Bearer {token}"}
    presign = await client.post("/api/upload/presign", json={
        "project_id": pid, "sample_name": "S1", "filename": "matrix.mtx.gz",
        "content_type": "application/gzip"}, headers=h)
    assert presign.status_code == 200
    # Oversized body rejected.
    r = await client.put(presign.json()["upload_url"], content=b"some bytes")
    assert r.status_code == 413
    # A signed key that resolves outside the storage root is refused (defense
    # in depth) — here an absolute path to the root's parent.
    bad_key = str(tmp_path.parent / "escape.txt")
    r = await client.put(f"/api/upload/local?key={quote(bad_key, safe='/')}&sig={_sign_key(bad_key)}")
    assert r.status_code == 403

@pytest.mark.asyncio
async def test_upload_complete(client):
    token, pid = await _auth(client)
    with patch("api.upload.get_oss_client") as mock_get:
        mock_client = MagicMock()
        mock_client.presign_put.return_value = "https://oss.example.com/presigned-url"
        mock_get.return_value = mock_client
        presign = await client.post("/api/upload/presign", json={
            "project_id": pid,
            "sample_name": "GSM4041337",
            "filename": "barcodes.tsv.gz",
            "content_type": "application/gzip"
        }, headers={"Authorization": f"Bearer {token}"})
    oss_key = presign.json()["oss_key"]

    r = await client.post("/api/upload/complete", json={
        "project_id": pid,
        "sample_name": "GSM4041337",
        "sample_id": "GSM4041337",
        "oss_key": oss_key,
        "file_type": "barcodes"
    }, headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 200
