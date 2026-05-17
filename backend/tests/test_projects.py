import pytest
from httpx import AsyncClient

async def _register_and_login(client: AsyncClient) -> str:
    await client.post("/api/auth/register", json={
        "email": "proj@example.com", "password": "pw12345", "name": "Proj User"
    })
    r = await client.post("/api/auth/login", json={
        "identifier": "proj@example.com", "password": "pw12345"
    })
    return r.json()["access_token"]

@pytest.mark.asyncio
async def test_create_project(client):
    token = await _register_and_login(client)
    r = await client.post("/api/projects", json={
        "name": "Liver Cirrhosis scRNA",
        "description": "GSE136103 analysis"
    }, headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 200
    data = r.json()
    assert data["name"] == "Liver Cirrhosis scRNA"
    assert data["pipeline_status"] == "idle"   # API returns pipeline_status / display_status
    assert "id" in data

@pytest.mark.asyncio
async def test_list_projects(client):
    token = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {token}"}
    await client.post("/api/projects", json={"name": "P1"}, headers=headers)
    await client.post("/api/projects", json={"name": "P2"}, headers=headers)
    r = await client.get("/api/projects", headers=headers)
    assert r.status_code == 200
    assert len(r.json()) == 2

@pytest.mark.asyncio
async def test_get_project(client):
    token = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {token}"}
    create = await client.post("/api/projects", json={"name": "GetMe"}, headers=headers)
    pid = create.json()["id"]
    r = await client.get(f"/api/projects/{pid}", headers=headers)
    assert r.status_code == 200
    assert r.json()["id"] == pid

@pytest.mark.asyncio
async def test_update_grouping(client):
    token = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {token}"}
    create = await client.post("/api/projects", json={"name": "GroupTest"}, headers=headers)
    pid = create.json()["id"]
    r = await client.patch(f"/api/projects/{pid}/grouping", json={
        "groups": [
            {"name": "Normal", "color": "#00cfaa"},
            {"name": "Cirrhosis", "color": "#f5a623"}
        ],
        "samples": [
            {"sample_id": "GSM001", "name": "GSM001", "group": "Normal"},
            {"sample_id": "GSM002", "name": "GSM002", "group": "Cirrhosis"}
        ],
        "control_group": "Normal",
        "disease_group": "Cirrhosis"
    }, headers=headers)
    assert r.status_code == 200
    assert r.json()["grouping"]["control_group"] == "Normal"
