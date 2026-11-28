"""Verify WebSocket progress stream enforces JWT auth and project ownership."""
import asyncio
import json
import secrets
from types import SimpleNamespace

import pytest
from beanie import PydanticObjectId
from fastapi import FastAPI
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from api.ws import router
from config import settings
from models.project import Project
from models.user import User
from services.jwt_service import create_token

PID = "000000000000000000000001"
MISSING_PID = "000000000000000000000099"
OWNER = PydanticObjectId("000000000000000000000002")
OTHER = PydanticObjectId("000000000000000000000003")


@pytest.fixture(autouse=True)
def setup_db():
    """Never connect to MongoDB or Redis in WebSocket contract tests."""
    yield


class _FakePubSub:
    async def subscribe(self, *_args):
        return None

    async def psubscribe(self, *_args):
        return None

    async def get_message(self, **_kwargs):
        await asyncio.sleep(0.05)
        return None

    async def unsubscribe(self, *_args):
        return None

    async def punsubscribe(self, *_args):
        return None

    async def aclose(self):
        return None


class _FakeRedis:
    def pubsub(self):
        return _FakePubSub()

    async def aclose(self):
        return None


@pytest.fixture
def ws_client(monkeypatch):
    monkeypatch.setattr(settings, "jwt_secret", secrets.token_urlsafe(48))

    async def get_user(_cls, user_id):
        return SimpleNamespace(id=user_id) if user_id in (OWNER, OTHER) else None

    async def get_project(_cls, project_id):
        return SimpleNamespace(id=project_id, user_id=OWNER) if str(project_id) == PID else None

    monkeypatch.setattr(User, "get", classmethod(get_user))
    monkeypatch.setattr(Project, "get", classmethod(get_project))
    monkeypatch.setattr("api.ws.AsyncRedis.from_url", lambda _url: _FakeRedis())

    app = FastAPI()
    app.include_router(router)
    with TestClient(app) as client:
        yield client


def test_ws_rejects_invalid_token(ws_client):
    with pytest.raises(WebSocketDisconnect) as exc:
        with ws_client.websocket_connect(f"/ws/projects/{PID}/progress?token=invalid"):
            pass
    assert exc.value.code == 4001


def test_ws_rejects_other_account(ws_client):
    other_token = create_token(str(OTHER))
    with pytest.raises(WebSocketDisconnect) as exc:
        with ws_client.websocket_connect(f"/ws/projects/{PID}/progress?token={other_token}"):
            pass
    assert exc.value.code == 4003


def test_ws_rejects_missing_project(ws_client):
    owner_token = create_token(str(OWNER))
    with pytest.raises(WebSocketDisconnect) as exc:
        with ws_client.websocket_connect(f"/ws/projects/{MISSING_PID}/progress?token={owner_token}"):
            pass
    assert exc.value.code == 4003


def test_ws_allows_project_owner(ws_client):
    owner_token = create_token(str(OWNER))
    with ws_client.websocket_connect(f"/ws/projects/{PID}/progress?token={owner_token}") as ws:
        msg = json.loads(ws.receive_text())
        assert msg == {"type": "connected", "project_id": PID}
