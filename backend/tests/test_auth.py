import pytest


@pytest.mark.asyncio
async def test_health(client):
    r = await client.get("/health")
    assert r.status_code == 200
    assert r.json() == {"status": "ok"}

@pytest.mark.asyncio
async def test_register(client):
    r = await client.post("/api/auth/register", json={
        "email": "test@example.com",
        "password": "secret123",
        "name": "Test User"
    })
    assert r.status_code == 200
    data = r.json()
    assert data["email"] == "test@example.com"
    assert "password_hash" not in data

@pytest.mark.asyncio
async def test_register_duplicate(client):
    payload = {"email": "dup@example.com", "password": "pw12345", "name": "Dup"}
    await client.post("/api/auth/register", json=payload)
    r = await client.post("/api/auth/register", json=payload)
    assert r.status_code == 400

@pytest.mark.asyncio
async def test_login_and_me(client):
    await client.post("/api/auth/register", json={
        "email": "login@example.com", "password": "pw1234", "name": "Login User"
    })
    r = await client.post("/api/auth/login", json={
        "identifier": "login@example.com", "password": "pw1234"
    })
    assert r.status_code == 200
    token = r.json()["access_token"]

    me = await client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert me.status_code == 200
    assert me.json()["email"] == "login@example.com"

@pytest.mark.asyncio
async def test_change_password(client):
    await client.post("/api/auth/register", json={
        "email": "cp@example.com", "password": "oldpass1", "name": "CP"})
    token = (await client.post("/api/auth/login", json={
        "identifier": "cp@example.com", "password": "oldpass1"})).json()["access_token"]
    h = {"Authorization": f"Bearer {token}"}
    assert (await client.get("/api/auth/me", headers=h)).json()["has_password"] is True
    r = await client.post("/api/auth/change-password", json={
        "current_password": "oldpass1", "new_password": "newpass2"}, headers=h)
    assert r.status_code == 200
    # New password works, old one no longer does.
    assert (await client.post("/api/auth/login", json={
        "identifier": "cp@example.com", "password": "newpass2"})).status_code == 200
    assert (await client.post("/api/auth/login", json={
        "identifier": "cp@example.com", "password": "oldpass1"})).status_code == 401

@pytest.mark.asyncio
async def test_change_password_wrong_current(client):
    await client.post("/api/auth/register", json={
        "email": "cp2@example.com", "password": "oldpass1", "name": "CP2"})
    token = (await client.post("/api/auth/login", json={
        "identifier": "cp2@example.com", "password": "oldpass1"})).json()["access_token"]
    r = await client.post("/api/auth/change-password", json={
        "current_password": "wrongpw", "new_password": "newpass2"},
        headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 401

@pytest.mark.asyncio
async def test_set_password_for_otp_only_account(client):
    # OTP-only accounts have no password; they may set one without a current.
    from models.user import User
    from services.jwt_service import create_token
    user = User(name="OtpUser", phone="13900000000", phone_verified=True)
    await user.insert()
    h = {"Authorization": f"Bearer {create_token(str(user.id))}"}
    assert (await client.get("/api/auth/me", headers=h)).json()["has_password"] is False
    r = await client.post("/api/auth/change-password", json={"new_password": "brandnew1"}, headers=h)
    assert r.status_code == 200
    assert (await client.post("/api/auth/login", json={
        "identifier": "13900000000", "password": "brandnew1"})).status_code == 200

@pytest.mark.asyncio
async def test_login_rate_limited(client, monkeypatch):
    # When the limiter reports the identifier is over its failure budget, the
    # endpoint must refuse with 429 (fail-open path is covered by the other
    # login tests, which run without Redis).
    import services.rate_limit as rl
    async def _blocked(key, limit):
        return True
    monkeypatch.setattr(rl, "too_many", _blocked)
    await client.post("/api/auth/register", json={
        "email": "rl@example.com", "password": "pw12345", "name": "RL"
    })
    r = await client.post("/api/auth/login", json={
        "identifier": "rl@example.com", "password": "pw12345"
    })
    assert r.status_code == 429

@pytest.mark.asyncio
async def test_login_otp_rate_limited(client, monkeypatch):
    import services.rate_limit as rl
    async def _blocked(key, limit):
        return True
    monkeypatch.setattr(rl, "too_many", _blocked)
    r = await client.post("/api/auth/login-otp", json={"phone": "13800138000", "otp": "000000"})
    assert r.status_code == 429

@pytest.mark.asyncio
async def test_login_wrong_password(client):
    await client.post("/api/auth/register", json={
        "email": "wp@example.com", "password": "correct1", "name": "WP"
    })
    r = await client.post("/api/auth/login", json={
        "identifier": "wp@example.com", "password": "wrong12"
    })
    assert r.status_code == 401


# ── Self-hosting switches ─────────────────────────────────────────────────────

async def test_register_disabled(client, monkeypatch):
    from config import settings
    monkeypatch.setattr(settings, "allow_registration", False)
    r = await client.post("/api/auth/register", json={
        "name": "Nope", "email": "nope@example.com", "password": "secret123"})
    assert r.status_code == 403


async def test_otp_disabled_without_sms(client, monkeypatch):
    from config import settings
    monkeypatch.setattr(settings, "sms_mock", False)
    monkeypatch.setattr(settings, "sms_access_key_id", "")
    assert (await client.post("/api/auth/send-otp", json={"phone": "13900000001"})).status_code == 503
    r = await client.post("/api/auth/login-otp", json={"phone": "13900000001", "otp": "123456"})
    assert r.status_code == 503


async def test_otp_login_does_not_create_account_when_registration_closed(client, monkeypatch):
    import api.auth as auth_api
    from config import settings

    async def _ok(phone, code):
        return True
    monkeypatch.setattr(auth_api, "verify_otp", _ok)
    monkeypatch.setattr(settings, "allow_registration", False)
    r = await client.post("/api/auth/login-otp", json={"phone": "13900000002", "otp": "123456"})
    assert r.status_code == 403


async def test_system_config_exposes_auth_switches(client, monkeypatch):
    from config import settings
    monkeypatch.setattr(settings, "allow_registration", False)
    monkeypatch.setattr(settings, "sms_mock", False)
    monkeypatch.setattr(settings, "sms_access_key_id", "")
    body = (await client.get("/api/admin/config")).json()
    assert body["registration_enabled"] is False
    assert body["sms_login_enabled"] is False
