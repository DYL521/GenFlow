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
async def test_delete_project(client):
    token = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {token}"}
    pid = (await client.post("/api/projects", json={"name": "DeleteMe"}, headers=headers)).json()["id"]
    r = await client.delete(f"/api/projects/{pid}", headers=headers)
    assert r.status_code == 200
    assert r.json()["status"] == "deleted"
    # Gone from listing and 404 on direct fetch.
    assert (await client.get("/api/projects", headers=headers)).json() == []
    assert (await client.get(f"/api/projects/{pid}", headers=headers)).status_code == 404

@pytest.mark.asyncio
async def test_delete_project_rejects_other_user(client):
    owner = await _register_and_login(client)
    pid = (await client.post("/api/projects", json={"name": "Owned"},
                             headers={"Authorization": f"Bearer {owner}"})).json()["id"]
    await client.post("/api/auth/register", json={
        "email": "other@example.com", "password": "pw12345", "name": "Other"})
    other = (await client.post("/api/auth/login", json={
        "identifier": "other@example.com", "password": "pw12345"})).json()["access_token"]
    r = await client.delete(f"/api/projects/{pid}", headers={"Authorization": f"Bearer {other}"})
    assert r.status_code == 404  # ownership scoped: not found for a non-owner

@pytest.mark.asyncio
async def test_list_projects_reflects_running_run(client):
    # Guards the batched active-run lookup (no N+1): a project with a running
    # PipelineRun must surface as running, others as idle, in one list call.
    from beanie import PydanticObjectId

    from models.project import Project as ProjectModel
    from models.run import PipelineRun
    token = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {token}"}
    p1 = (await client.post("/api/projects", json={"name": "Running"}, headers=headers)).json()["id"]
    await client.post("/api/projects", json={"name": "Idle"}, headers=headers)
    proj = await ProjectModel.get(PydanticObjectId(p1))
    await PipelineRun(project_id=proj.id, run_number=1, run_type="full",
                     triggered_by=proj.user_id, status="running").insert()
    by_name = {p["name"]: p for p in (await client.get("/api/projects", headers=headers)).json()}
    assert by_name["Running"]["display_status"] == "running"
    assert by_name["Idle"]["display_status"] == "idle"

@pytest.mark.asyncio
async def test_get_project_step_cache_includes_params(client):
    # Cross-device draft restore reads step_cache[*].params; regression guard so
    # the backend keeps honoring that contract (was previously omitted → /new
    # crashed when reopening a saved project with no local draft).
    token = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {token}"}
    pid = (await client.post("/api/projects", json={"name": "ParamsRoundTrip"}, headers=headers)).json()["id"]
    await client.patch(f"/api/projects/{pid}/steps/2/params", json={"params": {"min_genes": 321}}, headers=headers)
    cache = (await client.get(f"/api/projects/{pid}", headers=headers)).json()["step_cache"]
    step2 = next(c for c in cache if c["step"] == 2)
    assert "params" in step2 and step2["params"].get("min_genes") == 321

@pytest.mark.asyncio
async def test_page_draft_round_trip(client):
    token = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {token}"}
    pid = (await client.post("/api/projects", json={"name": "Drafts"}, headers=headers)).json()["id"]
    # Empty before any write.
    assert (await client.get(f"/api/projects/{pid}/drafts/annotation", headers=headers)).json()["data"] is None
    # Store and read back an opaque blob.
    blob = {"source": "sig", "clusters": [{"id": "c0"}], "mergeMap": {"c1": "c0"}}
    assert (await client.put(f"/api/projects/{pid}/drafts/annotation", json={"data": blob}, headers=headers)).status_code == 200
    assert (await client.get(f"/api/projects/{pid}/drafts/annotation", headers=headers)).json()["data"] == blob
    # Unrelated key is independent; delete clears only the target.
    await client.put(f"/api/projects/{pid}/drafts/markers", json={"data": {"text": "x"}}, headers=headers)
    await client.delete(f"/api/projects/{pid}/drafts/annotation", headers=headers)
    assert (await client.get(f"/api/projects/{pid}/drafts/annotation", headers=headers)).json()["data"] is None
    assert (await client.get(f"/api/projects/{pid}/drafts/markers", headers=headers)).json()["data"] == {"text": "x"}

@pytest.mark.asyncio
async def test_page_draft_rejects_unknown_key(client):
    token = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {token}"}
    pid = (await client.post("/api/projects", json={"name": "Drafts2"}, headers=headers)).json()["id"]
    assert (await client.get(f"/api/projects/{pid}/drafts/evil", headers=headers)).status_code == 404
    assert (await client.put(f"/api/projects/{pid}/drafts/evil", json={"data": {}}, headers=headers)).status_code == 404

@pytest.mark.asyncio
async def test_summary_exposes_audit_step_params_only(client, monkeypatch, tmp_path):
    # The report must only surface parameters recorded in step_XX_audit.json,
    # never mutable project step_params or defaults for unrun steps.
    import json

    from config import settings
    monkeypatch.setattr(settings, "local_storage_root", str(tmp_path))
    monkeypatch.setattr(settings, "oss_access_key_id", "")
    token = await _register_and_login(client)
    h = {"Authorization": f"Bearer {token}"}
    pid = (await client.post("/api/projects", json={"name": "S"}, headers=h)).json()["id"]
    await client.patch(f"/api/projects/{pid}/steps/1/params", json={"params": {"organism": "mouse"}}, headers=h)

    sm_before = (await client.get(f"/api/projects/{pid}/summary", headers=h)).json()
    by_step_before = {s["step"]: s for s in sm_before["step_params"]}
    assert len(sm_before["step_params"]) == 12
    assert by_step_before[1]["source"] == "unavailable"
    assert by_step_before[1]["params"] == {}

    results_dir = tmp_path / "projects" / pid / "results"
    results_dir.mkdir(parents=True)
    (results_dir / "step_01_audit.json").write_text(
        json.dumps({"step": 1, "params_used": {"organism": "mouse", "min_cells": 5}}),
        encoding="utf-8",
    )
    sm_after = (await client.get(f"/api/projects/{pid}/summary", headers=h)).json()
    by_step_after = {s["step"]: s for s in sm_after["step_params"]}
    assert by_step_after[1]["source"] == "audit"
    assert by_step_after[1]["params"] == {"organism": "mouse", "min_cells": 5}
    assert by_step_after[8]["source"] == "unavailable"
    assert "organism" not in by_step_after[8]["params"]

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


# ── Tissue presets ────────────────────────────────────────────────────────────

def _step_params(project: dict, step: int) -> dict:
    return next(c for c in project["step_cache"] if c["step"] == step)["params"]


@pytest.mark.asyncio
async def test_default_preset_is_liver(client):
    token = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {token}"}
    data = (await client.post("/api/projects", json={"name": "Liver"}, headers=headers)).json()
    assert data["tissue_preset"] == "liver"
    assert all(_step_params(data, n)["enabled"] is True for n in (9, 10, 11))
    assert _step_params(data, 8)["deg_cell_types"] == ["EC", "Macrophage"]


@pytest.mark.asyncio
async def test_pbmc_preset_disables_liver_subtypes(client):
    token = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {token}"}
    data = (await client.post("/api/projects", json={"name": "Blood", "tissue_preset": "pbmc"},
                              headers=headers)).json()
    assert data["tissue_preset"] == "pbmc"
    assert all(_step_params(data, n)["enabled"] is False for n in (9, 10, 11))
    assert "CD14_Monocyte" in _step_params(data, 8)["deg_cell_types"]

    markers = (await client.get(f"/api/projects/{data['id']}/annotation/markers", headers=headers)).json()
    assert "CD14_Monocyte" in markers["markers"] and "Hepatocyte" not in markers["markers"]
    assert markers["default"] == markers["markers"]


@pytest.mark.asyncio
async def test_user_override_beats_preset(client):
    token = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {token}"}
    pid = (await client.post("/api/projects", json={"name": "G", "tissue_preset": "generic"},
                             headers=headers)).json()["id"]
    r = await client.patch(f"/api/projects/{pid}/steps/9/params", json={"params": {"enabled": True}},
                           headers=headers)
    assert r.status_code == 200
    data = (await client.get(f"/api/projects/{pid}", headers=headers)).json()
    assert _step_params(data, 9)["enabled"] is True
    assert _step_params(data, 10)["enabled"] is False


@pytest.mark.asyncio
async def test_unknown_preset_rejected(client):
    token = await _register_and_login(client)
    r = await client.post("/api/projects", json={"name": "X", "tissue_preset": "unknown-preset"},
                          headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 400


@pytest.mark.asyncio
async def test_system_config_lists_presets(client):
    body = (await client.get("/api/admin/config")).json()
    assert {p["id"] for p in body["tissue_presets"]} == {"liver", "pbmc", "generic", "tme", "lung", "brain", "kidney"}
