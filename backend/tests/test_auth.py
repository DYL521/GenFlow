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
async def test_login_wrong_password(client):
    await client.post("/api/auth/register", json={
        "email": "wp@example.com", "password": "correct1", "name": "WP"
    })
    r = await client.post("/api/auth/login", json={
        "identifier": "wp@example.com", "password": "wrong12"
    })
    assert r.status_code == 401
