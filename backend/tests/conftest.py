import pytest
import pytest_asyncio
from httpx import AsyncClient, ASGITransport
from beanie import init_beanie
from motor.motor_asyncio import AsyncIOMotorClient
from models import ALL_MODELS

TEST_MONGO_URI = "mongodb://localhost:27017"
TEST_DB = "genflow_test"

@pytest_asyncio.fixture(autouse=True)
async def setup_db():
    client = AsyncIOMotorClient(TEST_MONGO_URI)
    await init_beanie(database=client[TEST_DB], document_models=ALL_MODELS)
    yield
    await client[TEST_DB].drop_collection("users")
    await client[TEST_DB].drop_collection("projects")
    client.close()

@pytest_asyncio.fixture
async def client(setup_db):
    from main import app
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        yield ac
