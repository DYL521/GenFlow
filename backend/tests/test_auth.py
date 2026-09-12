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
