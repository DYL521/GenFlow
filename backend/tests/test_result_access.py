"""Exercise the real bearer auth and ownership guard without a database."""
import io
import secrets
import zipfile
from datetime import datetime, timezone
from types import SimpleNamespace

import pytest
from beanie import PydanticObjectId
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.results import router
from api.steps import router as steps_router
from config import settings
from models.project import Project
from models.user import User
from services.jwt_service import create_token

PID = "000000000000000000000001"
OWNER = PydanticObjectId("000000000000000000000002")
OTHER = PydanticObjectId("000000000000000000000003")
PATHS = [
    "report",
    "report.pdf",
    "report.zip",
    "result.zip",
    "figures/figure.png",
    "tables/table.csv",
    "assets",
    "steps/1/files/projects/000000000000000000000001/results/parse_stats.json",
]


@pytest.fixture(autouse=True)
def setup_db():
    """Never connect to MongoDB or touch live research files."""
    yield


@pytest.fixture
def access_client(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "jwt_secret", secrets.token_urlsafe(48))
    monkeypatch.setattr(settings, "local_storage_root", str(tmp_path))
    monkeypatch.setattr(settings, "oss_access_key_id", "")
    base = tmp_path / "projects" / PID
    (base / "report").mkdir(parents=True)
    (base / "figures").mkdir()
    (base / "tables").mkdir()
    (base / "results").mkdir()
    (base / "report" / "index.html").write_text("<h1>Private study</h1>")
    (base / "report" / "report.pdf").write_bytes(b"%PDF-private-study")
    (base / "figures" / "figure.png").write_bytes(b"private-figure")
    (base / "tables" / "table.csv").write_text("gene,note\nALB,private\n")
    (base / "results" / "parse_stats.json").write_text('{"study": "private"}')

    async def get_user(_cls, user_id):
        return SimpleNamespace(id=user_id) if user_id in (OWNER, OTHER) else None

    step_file_key = f"projects/{PID}/results/parse_stats.json"

    async def get_project(_cls, project_id):
        if str(project_id) != PID:
            return None
        return SimpleNamespace(
            id=PydanticObjectId(PID),
            user_id=OWNER,
            result_url="ready",
            updated_at=datetime.now(timezone.utc),
            current_run_id=None,
            step_cache=[
                SimpleNamespace(
                    step=1,
                    outputs=[SimpleNamespace(key=step_file_key)],
                    log_key="",
                    model_dump=lambda mode="json": {"step": 1},
                )
            ],
        )

    async def no_active_run(_project_id):
        return None

    monkeypatch.setattr(User, "get", classmethod(get_user))
    monkeypatch.setattr(Project, "get", classmethod(get_project))
    monkeypatch.setattr("api.results.active_run", no_active_run)
    app = FastAPI()
    app.include_router(router, prefix="/api/projects")
    app.include_router(steps_router, prefix="/api/projects")
    with TestClient(app) as client:
        yield client


@pytest.mark.parametrize("path", PATHS)
def test_private_results_reject_anonymous_and_invalid_token(access_client, path):
    url = f"/api/projects/{PID}/{path}"
    assert access_client.get(url).status_code in (401, 403)
    assert access_client.get(url, headers={"Authorization": "Bearer invalid"}).status_code == 401


@pytest.mark.parametrize("path", PATHS)
def test_private_results_reject_another_account(access_client, path):
    response = access_client.get(f"/api/projects/{PID}/{path}", headers={"Authorization": f"Bearer {create_token(str(OTHER))}"})
    assert response.status_code == 404
    assert "private" not in response.text.lower()


@pytest.mark.parametrize("path", PATHS)
def test_owner_can_read_private_results_without_shared_caching(access_client, path):
    response = access_client.get(f"/api/projects/{PID}/{path}", headers={"Authorization": f"Bearer {create_token(str(OWNER))}"})
    assert response.status_code == 200
    assert response.headers["cache-control"] == "private, no-store"
    if path == "report.zip":
        with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
            assert b"Private study" in archive.read("index.html")
    elif path == "result.zip":
        with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
            assert b"private-figure" in archive.read("figures/figure.png")
    elif path == "assets":
        assert response.json() == {"figures": ["figure.png"], "tables": ["table.csv"], "has_h5ad": False}
    else:
        assert b"private" in response.content.lower()
