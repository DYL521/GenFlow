"""Contract tests for GET/PATCH /api/auth/me without requiring MongoDB."""
import secrets
from datetime import datetime, timezone

import pytest
from beanie import PydanticObjectId
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.auth import router
from config import settings
from models.user import User
from services.jwt_service import create_token

USER_ID = PydanticObjectId("000000000000000000000010")
OTHER_ID = PydanticObjectId("000000000000000000000011")


@pytest.fixture(autouse=True)
def setup_db():
    yield


@pytest.fixture
def profile_client(monkeypatch):
    monkeypatch.setattr(settings, "jwt_secret", secrets.token_urlsafe(48))

    class FakeUser:
        def __init__(self, uid, name, email, phone):
            self.id = uid
            self.name = name
            self.email = email
            self.phone = phone
            self.password_hash = "hashed"
            self.phone_verified = True
            self.quota_gb = 10
            self.created_at = datetime(2026, 7, 13, 4, 37, tzinfo=timezone.utc)
            self.saved = 0

        async def save(self):
            self.saved += 1

    owner = FakeUser(USER_ID, "Researcher", None, "13800138000")
    other = FakeUser(OTHER_ID, "Other", "taken@example.com", "13900139000")

    async def get_user(_cls, uid):
        return owner if uid == USER_ID else None

    async def find_one(_cls, expr):
        # Beanie comparison expressions expose .right in tests; fall back to string check.
        text = str(expr)
        if "taken@example.com" in text:
            return other
        if "13900139000" in text:
            return other
        return None

    monkeypatch.setattr(User, "get", classmethod(get_user))
    monkeypatch.setattr(User, "find_one", classmethod(find_one))
    # Patch User.email / User.phone class attributes so equality builds a simple marker string.
    class _Field:
        def __init__(self, name):
            self.name = name

        def __eq__(self, val):
            return f"{self.name}=={val}"

    monkeypatch.setattr(User, "email", _Field("email"), raising=False)
    monkeypatch.setattr(User, "phone", _Field("phone"), raising=False)

    app = FastAPI()
    app.include_router(router, prefix="/api/auth")
    with TestClient(app) as client:
        yield client, owner


def _headers():
    return {"Authorization": f"Bearer {create_token(str(USER_ID))}"}


def test_get_me_returns_profile_metadata_without_caching(profile_client):
    client, _owner = profile_client
    r = client.get("/api/auth/me", headers=_headers())
    assert r.status_code == 200
    assert r.headers["cache-control"] == "private, no-store"
    body = r.json()
    assert body["name"] == "Researcher"
    assert body["phone"] == "13800138000"
    assert body["quota_gb"] == 10
    assert body["created_at"].startswith("2026-07-13")


def test_patch_me_updates_name_and_binds_email(profile_client):
    client, owner = profile_client
    r = client.patch("/api/auth/me", json={"name": "Dr. Lin", "email": "lin@lab.org"}, headers=_headers())
    assert r.status_code == 200
    assert r.headers["cache-control"] == "private, no-store"
    assert r.json()["name"] == "Dr. Lin"
    assert r.json()["email"] == "lin@lab.org"
    assert owner.saved == 1


def test_patch_me_rejects_empty_name_and_clearing_last_identifier(profile_client):
    client, _owner = profile_client
    assert client.patch("/api/auth/me", json={"name": "   "}, headers=_headers()).status_code == 400
    assert client.patch("/api/auth/me", json={"phone": ""}, headers=_headers()).status_code == 400
    assert client.patch("/api/auth/me", json={"phone": "12345"}, headers=_headers()).status_code == 400


def test_patch_me_rejects_duplicate_email_or_phone(profile_client):
    client, _owner = profile_client
    assert client.patch("/api/auth/me", json={"email": "taken@example.com"}, headers=_headers()).status_code == 400
    assert client.patch("/api/auth/me", json={"phone": "13900139000"}, headers=_headers()).status_code == 400
