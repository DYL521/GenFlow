import pytest
from unittest.mock import patch, MagicMock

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
