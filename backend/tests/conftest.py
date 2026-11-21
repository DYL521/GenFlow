import os

import pytest
import pytest_asyncio
from beanie import init_beanie
from httpx import ASGITransport, AsyncClient
from motor.motor_asyncio import AsyncIOMotorClient
from pymongo.errors import ServerSelectionTimeoutError

from models import ALL_MODELS

TEST_MONGO_URI = os.environ.get("TEST_MONGO_URI", "mongodb://localhost:27017")
TEST_DB = os.environ.get("TEST_DB", "genflow_test")

@pytest_asyncio.fixture(autouse=True)
async def setup_db():
    # Short server-selection timeout so the suite skips quickly when there's
    # no Mongo around (e.g. CI without a mongo service container).
    client = AsyncIOMotorClient(TEST_MONGO_URI, serverSelectionTimeoutMS=2000)
    try:
        await client.admin.command("ping")
    except ServerSelectionTimeoutError:
        client.close()
        pytest.skip(f"Mongo not reachable at {TEST_MONGO_URI}")
    await init_beanie(database=client[TEST_DB], document_models=ALL_MODELS)
    yield
    await client[TEST_DB].drop_collection("users")
    await client[TEST_DB].drop_collection("projects")
    client.close()

@pytest.fixture(autouse=True)
def _auth_settings(monkeypatch):
    """Tests exercise OTP flows via mock SMS and assume open registration."""
    from config import settings
    monkeypatch.setattr(settings, "sms_mock", True)
    monkeypatch.setattr(settings, "allow_registration", True)


@pytest_asyncio.fixture
async def client(setup_db):
    from main import app
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        yield ac
