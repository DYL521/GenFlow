# GenFlow Backend Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the FastAPI backend with MongoDB auth, project management, OSS upload, sample grouping, Celery task queue, and WebSocket progress streaming — the complete server foundation for GenFlow.

**Architecture:** FastAPI app with Beanie/Motor for async MongoDB access; Celery workers consume analysis jobs via Redis broker; WebSocket endpoint streams step progress to browsers in real-time; all user files flow through Alibaba Cloud OSS presigned URLs, never through the API server.

**Tech Stack:** Python 3.11, FastAPI 0.111, Beanie 1.26 (Mongo ODM), Motor 3.4 (async Mongo driver), Celery 5.4, Redis 7, python-jose (JWT), oss2 (Alibaba OSS), Docker Compose, pytest + httpx (async tests)

---

## File Map

```
backend/
├── Dockerfile
├── requirements.txt
├── .env.example
├── main.py                    # FastAPI app factory, lifespan, CORS
├── config.py                  # Pydantic Settings (env vars)
├── models/
│   ├── __init__.py
│   ├── user.py                # Beanie User document
│   └── project.py             # Beanie Project document (with GroupConfig, SampleMeta)
├── api/
│   ├── __init__.py
│   ├── auth.py                # /auth/register, /auth/login, /auth/me
│   ├── projects.py            # CRUD for projects
│   ├── upload.py              # OSS presigned URL generation, upload-complete callback
│   └── ws.py                  # WebSocket /ws/projects/{id}/progress
├── services/
│   ├── __init__.py
│   ├── jwt_service.py         # create_token, decode_token, get_current_user dep
│   └── oss_service.py         # OSSClient wrapper
├── tasks/
│   ├── __init__.py
│   ├── celery_app.py          # Celery app instance
│   └── pipeline.py            # pipeline_run task (skeleton, steps 1-12)
└── tests/
    ├── conftest.py            # async test client, test DB fixtures
    ├── test_auth.py
    ├── test_projects.py
    ├── test_upload.py
    └── test_ws.py

docker-compose.yml             # mongo, redis, backend, worker services
Dockerfile.worker              # same image as backend, CMD = celery worker
nginx.conf                     # proxy /api and /ws to backend:8000
```

---

### Task 0: Project Scaffold + Docker Compose

**Files:**
- Create: `docker-compose.yml`
- Create: `backend/requirements.txt`
- Create: `backend/.env.example`
- Create: `backend/Dockerfile`

- [ ] **Step 1: Write `docker-compose.yml`**

```yaml
version: "3.9"
services:
  mongo:
    image: mongo:7
    ports: ["27017:27017"]
    volumes: ["mongo_data:/data/db"]
    environment:
      MONGO_INITDB_DATABASE: genflow

  redis:
    image: redis:7-alpine
    ports: ["6379:6379"]

  backend:
    build:
      context: ./backend
      dockerfile: Dockerfile
    command: uvicorn main:app --host 0.0.0.0 --port 8000 --reload
    ports: ["8000:8000"]
    env_file: ./backend/.env
    volumes: ["./backend:/app"]
    depends_on: [mongo, redis]

  worker:
    build:
      context: ./backend
      dockerfile: Dockerfile
    command: celery -A tasks.celery_app worker --loglevel=info -Q analysis
    env_file: ./backend/.env
    volumes: ["./backend:/app"]
    depends_on: [mongo, redis]

volumes:
  mongo_data:
```

- [ ] **Step 2: Write `backend/requirements.txt`**

```
fastapi==0.111.0
uvicorn[standard]==0.30.1
beanie==1.26.0
motor==3.4.0
celery[redis]==5.4.0
redis==5.0.4
python-jose[cryptography]==3.3.0
passlib[bcrypt]==1.7.4
python-multipart==0.0.9
oss2==2.19.0
pydantic-settings==2.3.4
httpx==0.27.0
pytest==8.2.2
pytest-asyncio==0.23.7
anyio==4.4.0
```

- [ ] **Step 3: Write `backend/.env.example`**

```
MONGO_URI=mongodb://mongo:27017
MONGO_DB=genflow
REDIS_URL=redis://redis:6379/0
JWT_SECRET=change-me-in-production
JWT_ALGORITHM=HS256
JWT_EXPIRE_MINUTES=10080
OSS_ACCESS_KEY_ID=your-key
OSS_ACCESS_KEY_SECRET=your-secret
OSS_BUCKET=genflow-data
OSS_ENDPOINT=https://oss-cn-hangzhou.aliyuncs.com
OSS_REGION=cn-hangzhou
```

- [ ] **Step 4: Write `backend/Dockerfile`**

```dockerfile
FROM python:3.11-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .
```

- [ ] **Step 5: Verify compose starts cleanly**

```bash
cd /Users/dyl/my/生信分析
docker compose up mongo redis -d
docker compose ps
```

Expected: `mongo` and `redis` show `running`.

- [ ] **Step 6: Commit**

```bash
git add docker-compose.yml backend/
git commit -m "chore: scaffold docker-compose and backend requirements"
```

---

### Task 1: FastAPI App Factory + Config + MongoDB Init

**Files:**
- Create: `backend/config.py`
- Create: `backend/main.py`
- Create: `backend/models/__init__.py`

- [ ] **Step 1: Write failing test**

Create `backend/tests/conftest.py`:

```python
import pytest
import pytest_asyncio
from httpx import AsyncClient, ASGITransport
from main import app

@pytest_asyncio.fixture
async def client():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        yield ac
```

Create `backend/tests/test_auth.py` (first test, just health):

```python
import pytest

@pytest.mark.asyncio
async def test_health(client):
    r = await client.get("/health")
    assert r.status_code == 200
    assert r.json() == {"status": "ok"}
```

- [ ] **Step 2: Run test to confirm failure**

```bash
cd backend
python -m pytest tests/test_auth.py::test_health -v
```

Expected: `ModuleNotFoundError: No module named 'main'`

- [ ] **Step 3: Write `backend/config.py`**

```python
from pydantic_settings import BaseSettings

class Settings(BaseSettings):
    mongo_uri: str = "mongodb://localhost:27017"
    mongo_db: str = "genflow"
    redis_url: str = "redis://localhost:6379/0"
    jwt_secret: str = "dev-secret"
    jwt_algorithm: str = "HS256"
    jwt_expire_minutes: int = 10080
    oss_access_key_id: str = ""
    oss_access_key_secret: str = ""
    oss_bucket: str = "genflow-data"
    oss_endpoint: str = "https://oss-cn-hangzhou.aliyuncs.com"
    oss_region: str = "cn-hangzhou"

    class Config:
        env_file = ".env"

settings = Settings()
```

- [ ] **Step 4: Write `backend/models/__init__.py`**

```python
from .user import User
from .project import Project

ALL_MODELS = [User, Project]
```

- [ ] **Step 5: Write `backend/main.py`**

```python
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from beanie import init_beanie
from motor.motor_asyncio import AsyncIOMotorClient
from config import settings
from models import ALL_MODELS

@asynccontextmanager
async def lifespan(app: FastAPI):
    client = AsyncIOMotorClient(settings.mongo_uri)
    await init_beanie(database=client[settings.mongo_db], document_models=ALL_MODELS)
    yield
    client.close()

app = FastAPI(title="GenFlow API", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.get("/health")
async def health():
    return {"status": "ok"}

from api.auth import router as auth_router
from api.projects import router as projects_router
from api.upload import router as upload_router
from api.ws import router as ws_router

app.include_router(auth_router, prefix="/api/auth", tags=["auth"])
app.include_router(projects_router, prefix="/api/projects", tags=["projects"])
app.include_router(upload_router, prefix="/api/upload", tags=["upload"])
app.include_router(ws_router, tags=["ws"])
```

Note: models/user.py, models/project.py, and api/*.py stubs must exist before this runs — create empty stubs in next steps.

- [ ] **Step 6: Create empty model stubs (will be filled in Tasks 2-3)**

`backend/models/user.py`:
```python
from beanie import Document

class User(Document):
    email: str
    class Settings:
        name = "users"
```

`backend/models/project.py`:
```python
from beanie import Document

class Project(Document):
    name: str
    class Settings:
        name = "projects"
```

- [ ] **Step 7: Create empty API stubs**

`backend/api/__init__.py`: empty

`backend/api/auth.py`:
```python
from fastapi import APIRouter
router = APIRouter()
```

`backend/api/projects.py`:
```python
from fastapi import APIRouter
router = APIRouter()
```

`backend/api/upload.py`:
```python
from fastapi import APIRouter
router = APIRouter()
```

`backend/api/ws.py`:
```python
from fastapi import APIRouter
router = APIRouter()
```

- [ ] **Step 8: Run test — should pass**

```bash
cd backend
python -m pytest tests/test_auth.py::test_health -v
```

Expected: `PASSED`

- [ ] **Step 9: Commit**

```bash
git add backend/
git commit -m "feat: FastAPI app factory with Beanie MongoDB init and health endpoint"
```

---

### Task 2: User Auth (Register / Login / Me)

**Files:**
- Modify: `backend/models/user.py`
- Create: `backend/services/jwt_service.py`
- Modify: `backend/api/auth.py`
- Modify: `backend/tests/test_auth.py`

- [ ] **Step 1: Write failing tests**

Append to `backend/tests/test_auth.py`:

```python
import pytest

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
    payload = {"email": "dup@example.com", "password": "pw", "name": "Dup"}
    await client.post("/api/auth/register", json=payload)
    r = await client.post("/api/auth/register", json=payload)
    assert r.status_code == 400

@pytest.mark.asyncio
async def test_login_and_me(client):
    await client.post("/api/auth/register", json={
        "email": "login@example.com", "password": "pw123", "name": "Login User"
    })
    r = await client.post("/api/auth/login", json={
        "email": "login@example.com", "password": "pw123"
    })
    assert r.status_code == 200
    token = r.json()["access_token"]

    me = await client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert me.status_code == 200
    assert me.json()["email"] == "login@example.com"

@pytest.mark.asyncio
async def test_login_wrong_password(client):
    await client.post("/api/auth/register", json={
        "email": "wp@example.com", "password": "correct", "name": "WP"
    })
    r = await client.post("/api/auth/login", json={
        "email": "wp@example.com", "password": "wrong"
    })
    assert r.status_code == 401
```

- [ ] **Step 2: Run tests to confirm failure**

```bash
cd backend
python -m pytest tests/test_auth.py -k "register or login" -v
```

Expected: All 4 tests FAIL (404 or similar)

- [ ] **Step 3: Rewrite `backend/models/user.py`**

```python
from datetime import datetime, timezone
from typing import Optional
from beanie import Document
from pydantic import EmailStr

class User(Document):
    email: EmailStr
    password_hash: str
    name: str
    created_at: datetime = None
    quota_gb: int = 10

    def model_post_init(self, __context):
        if self.created_at is None:
            self.created_at = datetime.now(timezone.utc)

    class Settings:
        name = "users"

    class Config:
        json_schema_extra = {}
```

- [ ] **Step 4: Write `backend/services/__init__.py`** (empty)

- [ ] **Step 5: Write `backend/services/jwt_service.py`**

```python
from datetime import datetime, timedelta, timezone
from typing import Optional
from jose import JWTError, jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from beanie import PydanticObjectId
from config import settings
from models.user import User

bearer = HTTPBearer()

def create_token(user_id: str) -> str:
    expire = datetime.now(timezone.utc) + timedelta(minutes=settings.jwt_expire_minutes)
    return jwt.encode(
        {"sub": user_id, "exp": expire},
        settings.jwt_secret,
        algorithm=settings.jwt_algorithm
    )

async def get_current_user(
    creds: HTTPAuthorizationCredentials = Depends(bearer)
) -> User:
    try:
        payload = jwt.decode(
            creds.credentials,
            settings.jwt_secret,
            algorithms=[settings.jwt_algorithm]
        )
        user_id: str = payload.get("sub")
    except JWTError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token")

    user = await User.get(PydanticObjectId(user_id))
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found")
    return user
```

- [ ] **Step 6: Rewrite `backend/api/auth.py`**

```python
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, EmailStr
from passlib.context import CryptContext
from models.user import User
from services.jwt_service import create_token, get_current_user
from fastapi import Depends

router = APIRouter()
pwd = CryptContext(schemes=["bcrypt"], deprecated="auto")

class RegisterIn(BaseModel):
    email: EmailStr
    password: str
    name: str

class LoginIn(BaseModel):
    email: EmailStr
    password: str

class UserOut(BaseModel):
    id: str
    email: str
    name: str

@router.post("/register", response_model=UserOut)
async def register(body: RegisterIn):
    existing = await User.find_one(User.email == body.email)
    if existing:
        raise HTTPException(status_code=400, detail="Email already registered")
    user = User(
        email=body.email,
        password_hash=pwd.hash(body.password),
        name=body.name
    )
    await user.insert()
    return UserOut(id=str(user.id), email=user.email, name=user.name)

@router.post("/login")
async def login(body: LoginIn):
    user = await User.find_one(User.email == body.email)
    if not user or not pwd.verify(body.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid credentials")
    return {"access_token": create_token(str(user.id)), "token_type": "bearer"}

@router.get("/me", response_model=UserOut)
async def me(user: User = Depends(get_current_user)):
    return UserOut(id=str(user.id), email=user.email, name=user.name)
```

- [ ] **Step 7: Update `conftest.py` to use in-memory test DB**

Replace `backend/tests/conftest.py`:

```python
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
```

Add `backend/pytest.ini`:
```ini
[pytest]
asyncio_mode = auto
```

- [ ] **Step 8: Run auth tests — should all pass**

```bash
cd backend
python -m pytest tests/test_auth.py -v
```

Expected: 5 tests PASS

- [ ] **Step 9: Commit**

```bash
git add backend/
git commit -m "feat: user auth with JWT register/login/me endpoints"
```

---

### Task 3: Project Model + CRUD API

**Files:**
- Modify: `backend/models/project.py`
- Modify: `backend/api/projects.py`
- Create: `backend/tests/test_projects.py`

- [ ] **Step 1: Write failing tests**

Create `backend/tests/test_projects.py`:

```python
import pytest
from httpx import AsyncClient

async def _register_and_login(client: AsyncClient) -> str:
    await client.post("/api/auth/register", json={
        "email": "proj@example.com", "password": "pw", "name": "Proj User"
    })
    r = await client.post("/api/auth/login", json={
        "email": "proj@example.com", "password": "pw"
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
    assert data["status"] == "pending"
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
```

- [ ] **Step 2: Run tests to confirm failure**

```bash
cd backend
python -m pytest tests/test_projects.py -v
```

Expected: All 4 FAIL (404 routes)

- [ ] **Step 3: Rewrite `backend/models/project.py`**

```python
from datetime import datetime, timezone
from typing import Optional, List
from beanie import Document, PydanticObjectId
from pydantic import BaseModel

class GroupDef(BaseModel):
    name: str
    color: str

class SampleMeta(BaseModel):
    sample_id: str
    name: str
    group: str
    oss_prefix: Optional[str] = None

class GroupingConfig(BaseModel):
    groups: List[GroupDef] = []
    samples: List[SampleMeta] = []
    control_group: Optional[str] = None
    disease_group: Optional[str] = None

class StepProgress(BaseModel):
    step: int
    name: str
    status: str = "pending"    # pending | running | done | failed
    progress_pct: int = 0
    message: str = ""
    started_at: Optional[datetime] = None
    finished_at: Optional[datetime] = None

class Project(Document):
    user_id: PydanticObjectId
    name: str
    description: str = ""
    status: str = "pending"    # pending | running | completed | failed
    grouping: Optional[GroupingConfig] = None
    parameters: dict = {}
    steps: List[StepProgress] = []
    result_url: Optional[str] = None
    error_message: Optional[str] = None
    created_at: datetime = None
    completed_at: Optional[datetime] = None

    def model_post_init(self, __context):
        if self.created_at is None:
            self.created_at = datetime.now(timezone.utc)

    class Settings:
        name = "projects"
```

- [ ] **Step 4: Rewrite `backend/api/projects.py`**

```python
from fastapi import APIRouter, HTTPException, Depends
from pydantic import BaseModel
from typing import List, Optional
from beanie import PydanticObjectId
from models.project import Project, GroupingConfig
from models.user import User
from services.jwt_service import get_current_user

router = APIRouter()

class ProjectIn(BaseModel):
    name: str
    description: str = ""

class ProjectOut(BaseModel):
    id: str
    name: str
    description: str
    status: str
    grouping: Optional[GroupingConfig] = None
    created_at: str

def _out(p: Project) -> ProjectOut:
    return ProjectOut(
        id=str(p.id),
        name=p.name,
        description=p.description,
        status=p.status,
        grouping=p.grouping,
        created_at=p.created_at.isoformat()
    )

@router.post("", response_model=ProjectOut)
async def create_project(body: ProjectIn, user: User = Depends(get_current_user)):
    proj = Project(user_id=user.id, name=body.name, description=body.description)
    await proj.insert()
    return _out(proj)

@router.get("", response_model=List[ProjectOut])
async def list_projects(user: User = Depends(get_current_user)):
    projects = await Project.find(Project.user_id == user.id).to_list()
    return [_out(p) for p in projects]

@router.get("/{project_id}", response_model=ProjectOut)
async def get_project(project_id: str, user: User = Depends(get_current_user)):
    proj = await Project.get(PydanticObjectId(project_id))
    if not proj or proj.user_id != user.id:
        raise HTTPException(status_code=404, detail="Project not found")
    return _out(proj)

@router.patch("/{project_id}/grouping")
async def update_grouping(
    project_id: str,
    body: GroupingConfig,
    user: User = Depends(get_current_user)
):
    proj = await Project.get(PydanticObjectId(project_id))
    if not proj or proj.user_id != user.id:
        raise HTTPException(status_code=404, detail="Project not found")
    proj.grouping = body
    await proj.save()
    return {"id": str(proj.id), "grouping": proj.grouping}
```

- [ ] **Step 5: Run tests — should all pass**

```bash
cd backend
python -m pytest tests/test_projects.py -v
```

Expected: 4 tests PASS

- [ ] **Step 6: Commit**

```bash
git add backend/
git commit -m "feat: project model with grouping config and CRUD endpoints"
```

---

### Task 4: OSS File Upload (Presigned URLs)

**Files:**
- Create: `backend/services/oss_service.py`
- Modify: `backend/api/upload.py`
- Create: `backend/tests/test_upload.py`

- [ ] **Step 1: Write failing tests**

Create `backend/tests/test_upload.py`:

```python
import pytest
from unittest.mock import patch, MagicMock

async def _auth(client) -> tuple[str, str]:
    await client.post("/api/auth/register", json={
        "email": "up@example.com", "password": "pw", "name": "Uploader"
    })
    r = await client.post("/api/auth/login", json={"email": "up@example.com", "password": "pw"})
    token = r.json()["access_token"]
    create = await client.post("/api/projects", json={"name": "UploadProj"},
                               headers={"Authorization": f"Bearer {token}"})
    pid = create.json()["id"]
    return token, pid

@pytest.mark.asyncio
async def test_presign_url(client):
    token, pid = await _auth(client)
    with patch("api.upload.oss_client.presign_put") as mock_presign:
        mock_presign.return_value = "https://oss.example.com/presigned-url"
        r = await client.post("/api/upload/presign", json={
            "project_id": pid,
            "sample_name": "GSM4041337",
            "filename": "barcodes.tsv.gz",
            "content_type": "application/gzip"
        }, headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 200
    assert "upload_url" in r.json()
    assert "oss_key" in r.json()

@pytest.mark.asyncio
async def test_upload_complete(client):
    token, pid = await _auth(client)
    with patch("api.upload.oss_client.presign_put") as mock_presign:
        mock_presign.return_value = "https://oss.example.com/presigned-url"
        presign = await client.post("/api/upload/presign", json={
            "project_id": pid,
            "sample_name": "GSM4041337",
            "filename": "barcodes.tsv.gz",
            "content_type": "application/gzip"
        }, headers={"Authorization": f"Bearer {token}"})
    oss_key = presign.json()["oss_key"]

    r = await client.post("/api/upload/complete", json={
        "project_id": pid,
        "sample_name": "GSM4041337",
        "sample_id": "GSM4041337",
        "oss_key": oss_key,
        "file_type": "barcodes"
    }, headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 200
```

- [ ] **Step 2: Run tests to confirm failure**

```bash
cd backend
python -m pytest tests/test_upload.py -v
```

Expected: Both FAIL

- [ ] **Step 3: Write `backend/services/oss_service.py`**

```python
import oss2
from config import settings

class OSSClient:
    def __init__(self):
        self._auth = oss2.Auth(
            settings.oss_access_key_id,
            settings.oss_access_key_secret
        )
        self._bucket = oss2.Bucket(
            self._auth,
            settings.oss_endpoint,
            settings.oss_bucket
        )

    def presign_put(self, key: str, expires: int = 3600) -> str:
        return self._bucket.sign_url("PUT", key, expires, slash_safe=True)

    def presign_get(self, key: str, expires: int = 3600) -> str:
        return self._bucket.sign_url("GET", key, expires, slash_safe=True)

    def object_exists(self, key: str) -> bool:
        try:
            self._bucket.head_object(key)
            return True
        except oss2.exceptions.NoSuchKey:
            return False

oss_client = OSSClient()
```

- [ ] **Step 4: Rewrite `backend/api/upload.py`**

```python
from fastapi import APIRouter, HTTPException, Depends
from pydantic import BaseModel
from beanie import PydanticObjectId
from models.project import Project, SampleMeta
from models.user import User
from services.jwt_service import get_current_user
from services.oss_service import oss_client

router = APIRouter()

class PresignIn(BaseModel):
    project_id: str
    sample_name: str
    filename: str
    content_type: str

class CompleteIn(BaseModel):
    project_id: str
    sample_name: str
    sample_id: str
    oss_key: str
    file_type: str   # barcodes | features | matrix | h5 | h5ad | rds

@router.post("/presign")
async def presign(body: PresignIn, user: User = Depends(get_current_user)):
    proj = await Project.get(PydanticObjectId(body.project_id))
    if not proj or proj.user_id != user.id:
        raise HTTPException(404, "Project not found")
    key = f"projects/{body.project_id}/input/{body.sample_name}/{body.filename}"
    url = oss_client.presign_put(key)
    return {"upload_url": url, "oss_key": key}

@router.post("/complete")
async def upload_complete(body: CompleteIn, user: User = Depends(get_current_user)):
    proj = await Project.get(PydanticObjectId(body.project_id))
    if not proj or proj.user_id != user.id:
        raise HTTPException(404, "Project not found")

    if proj.grouping is None:
        from models.project import GroupingConfig
        proj.grouping = GroupingConfig()

    existing = next((s for s in proj.grouping.samples if s.sample_id == body.sample_id), None)
    oss_prefix = f"projects/{body.project_id}/input/{body.sample_name}/"
    if existing:
        existing.oss_prefix = oss_prefix
    else:
        proj.grouping.samples.append(SampleMeta(
            sample_id=body.sample_id,
            name=body.sample_name,
            group="",
            oss_prefix=oss_prefix
        ))
    await proj.save()
    return {"status": "ok", "oss_key": body.oss_key}
```

- [ ] **Step 5: Run tests — should pass**

```bash
cd backend
python -m pytest tests/test_upload.py -v
```

Expected: 2 tests PASS

- [ ] **Step 6: Commit**

```bash
git add backend/
git commit -m "feat: OSS presigned URL upload with sample metadata tracking"
```

---

### Task 5: Celery Task Skeleton + Pipeline Orchestration

**Files:**
- Create: `backend/tasks/celery_app.py`
- Create: `backend/tasks/__init__.py`
- Create: `backend/tasks/pipeline.py`

- [ ] **Step 1: Write `backend/tasks/__init__.py`** (empty)

- [ ] **Step 2: Write `backend/tasks/celery_app.py`**

```python
from celery import Celery
from config import settings

celery_app = Celery(
    "genflow",
    broker=settings.redis_url,
    backend=settings.redis_url,
    include=["tasks.pipeline"]
)

celery_app.conf.update(
    task_serializer="json",
    result_serializer="json",
    accept_content=["json"],
    task_routes={"tasks.pipeline.*": {"queue": "analysis"}},
    worker_prefetch_multiplier=1,
    task_acks_late=True,
)
```

- [ ] **Step 3: Write `backend/tasks/pipeline.py`**

```python
import subprocess
import json
import asyncio
from datetime import datetime, timezone
from pathlib import Path
from celery import Task
from motor.motor_asyncio import AsyncIOMotorClient
from beanie import init_beanie, PydanticObjectId
from redis import Redis
from config import settings
from models.project import Project, StepProgress
from models import ALL_MODELS
from tasks.celery_app import celery_app

STEPS = [
    (1,  "数据解析",         "01_parse_data.R"),
    (2,  "质量控制",         "02_qc_filter.R"),
    (3,  "标准化",           "03_normalize.R"),
    (4,  "批次矫正 (Harmony)","04_batch_correct.R"),
    (5,  "降维 & 聚类",      "05_clustering.R"),
    (6,  "细胞类型注释",     "06_annotation.R"),
    (7,  "细胞通讯分析",     "07_cellchat.R"),
    (8,  "EC-Mac 富集分析",  "08_enrichment_comp.R"),
    (9,  "EC 亚群分析",      "09_ec_subtype.R"),
    (10, "LSEC 亚群分析",    "10_lsec_subtype.R"),
    (11, "Mac 亚群分析",     "11_mac_subtype.R"),
    (12, "报告生成",         "12_generate_report.R"),
]

R_SCRIPTS_DIR = Path(__file__).parent.parent.parent / "r_scripts"

def _publish_progress(redis: Redis, project_id: str, step: int, step_name: str,
                       status: str, pct: int, message: str):
    event = json.dumps({
        "project_id": project_id,
        "step": step,
        "step_name": step_name,
        "status": status,
        "progress_pct": pct,
        "message": message,
        "timestamp": datetime.now(timezone.utc).isoformat()
    })
    redis.publish(f"progress:{project_id}", event)

def _run_r_script(script_name: str, project_id: str, params: dict) -> tuple[bool, str]:
    script_path = R_SCRIPTS_DIR / script_name
    if not script_path.exists():
        return False, f"Script not found: {script_path}"
    cmd = [
        "Rscript", str(script_path),
        "--project_id", project_id,
        "--params", json.dumps(params)
    ]
    result = subprocess.run(cmd, capture_output=True, text=True, timeout=7200)
    if result.returncode != 0:
        return False, result.stderr[-2000:]
    return True, result.stdout

async def _update_step_db(project_id: str, step_num: int, status: str,
                           pct: int, message: str):
    mongo = AsyncIOMotorClient(settings.mongo_uri)
    await init_beanie(database=mongo[settings.mongo_db], document_models=ALL_MODELS)
    proj = await Project.get(PydanticObjectId(project_id))
    if not proj:
        mongo.close()
        return
    existing = next((s for s in proj.steps if s.step == step_num), None)
    now = datetime.now(timezone.utc)
    if existing:
        existing.status = status
        existing.progress_pct = pct
        existing.message = message
        if status == "running" and not existing.started_at:
            existing.started_at = now
        if status in ("done", "failed"):
            existing.finished_at = now
    else:
        step_info = next((s for s in STEPS if s[0] == step_num), None)
        name = step_info[1] if step_info else f"Step {step_num}"
        proj.steps.append(StepProgress(
            step=step_num, name=name, status=status,
            progress_pct=pct, message=message,
            started_at=now if status == "running" else None,
            finished_at=now if status in ("done", "failed") else None
        ))
    await proj.save()
    mongo.close()

@celery_app.task(bind=True, name="tasks.pipeline.pipeline_run", max_retries=0)
def pipeline_run(self: Task, project_id: str):
    redis = Redis.from_url(settings.redis_url)
    loop = asyncio.new_event_loop()

    try:
        loop.run_until_complete(_init_project(project_id))

        for step_num, step_name, script in STEPS:
            _publish_progress(redis, project_id, step_num, step_name, "running", 0,
                              f"Starting {step_name}...")
            loop.run_until_complete(
                _update_step_db(project_id, step_num, "running", 0, f"Starting {step_name}...")
            )

            params = loop.run_until_complete(_get_project_params(project_id))
            ok, output = _run_r_script(script, project_id, params)

            if ok:
                _publish_progress(redis, project_id, step_num, step_name, "done", 100,
                                  f"{step_name} completed.")
                loop.run_until_complete(
                    _update_step_db(project_id, step_num, "done", 100, f"{step_name} completed.")
                )
            else:
                _publish_progress(redis, project_id, step_num, step_name, "failed", 0, output)
                loop.run_until_complete(
                    _update_step_db(project_id, step_num, "failed", 0, output)
                )
                loop.run_until_complete(_mark_project_failed(project_id, output))
                return

        loop.run_until_complete(_mark_project_completed(project_id))

    finally:
        loop.close()
        redis.close()

async def _init_project(project_id: str):
    mongo = AsyncIOMotorClient(settings.mongo_uri)
    await init_beanie(database=mongo[settings.mongo_db], document_models=ALL_MODELS)
    proj = await Project.get(PydanticObjectId(project_id))
    if proj:
        proj.status = "running"
        proj.steps = []
        await proj.save()
    mongo.close()

async def _get_project_params(project_id: str) -> dict:
    mongo = AsyncIOMotorClient(settings.mongo_uri)
    await init_beanie(database=mongo[settings.mongo_db], document_models=ALL_MODELS)
    proj = await Project.get(PydanticObjectId(project_id))
    params = proj.parameters if proj else {}
    if proj and proj.grouping:
        params["grouping"] = proj.grouping.model_dump()
    mongo.close()
    return params

async def _mark_project_failed(project_id: str, error: str):
    mongo = AsyncIOMotorClient(settings.mongo_uri)
    await init_beanie(database=mongo[settings.mongo_db], document_models=ALL_MODELS)
    proj = await Project.get(PydanticObjectId(project_id))
    if proj:
        proj.status = "failed"
        proj.error_message = error[:1000]
        await proj.save()
    mongo.close()

async def _mark_project_completed(project_id: str):
    mongo = AsyncIOMotorClient(settings.mongo_uri)
    await init_beanie(database=mongo[settings.mongo_db], document_models=ALL_MODELS)
    proj = await Project.get(PydanticObjectId(project_id))
    if proj:
        proj.status = "completed"
        proj.completed_at = datetime.now(timezone.utc)
        proj.result_url = f"projects/{project_id}/report/index.html"
        await proj.save()
    mongo.close()
```

- [ ] **Step 4: Add pipeline start endpoint to `backend/api/projects.py`**

Append to `backend/api/projects.py`:

```python
from tasks.pipeline import pipeline_run

@router.post("/{project_id}/run")
async def run_project(project_id: str, user: User = Depends(get_current_user)):
    proj = await Project.get(PydanticObjectId(project_id))
    if not proj or proj.user_id != user.id:
        raise HTTPException(404, "Project not found")
    if proj.status == "running":
        raise HTTPException(400, "Project already running")
    pipeline_run.apply_async(args=[project_id], queue="analysis")
    return {"status": "queued", "project_id": project_id}
```

- [ ] **Step 5: Commit**

```bash
git add backend/
git commit -m "feat: Celery pipeline task skeleton with 12-step orchestration and Redis progress pub/sub"
```

---

### Task 6: WebSocket Progress Streaming

**Files:**
- Modify: `backend/api/ws.py`
- Create: `backend/tests/test_ws.py`

- [ ] **Step 1: Write failing test**

Create `backend/tests/test_ws.py`:

```python
import pytest
import json
from unittest.mock import patch, MagicMock, AsyncMock

@pytest.mark.asyncio
async def test_ws_connects(client):
    async with client.websocket_connect("/ws/projects/fake-id/progress") as ws:
        data = await ws.receive_text()
        msg = json.loads(data)
        assert msg["type"] == "connected"
```

- [ ] **Step 2: Run to confirm failure**

```bash
cd backend
python -m pytest tests/test_ws.py -v
```

Expected: FAIL (route returns 404)

- [ ] **Step 3: Rewrite `backend/api/ws.py`**

```python
import asyncio
import json
from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from redis.asyncio import Redis as AsyncRedis
from config import settings

router = APIRouter()

@router.websocket("/ws/projects/{project_id}/progress")
async def ws_progress(websocket: WebSocket, project_id: str):
    await websocket.accept()
    await websocket.send_text(json.dumps({"type": "connected", "project_id": project_id}))

    redis = AsyncRedis.from_url(settings.redis_url)
    pubsub = redis.pubsub()
    await pubsub.subscribe(f"progress:{project_id}")

    try:
        async for message in pubsub.listen():
            if message["type"] == "message":
                data = message["data"]
                if isinstance(data, bytes):
                    data = data.decode()
                await websocket.send_text(data)
    except WebSocketDisconnect:
        pass
    finally:
        await pubsub.unsubscribe(f"progress:{project_id}")
        await redis.aclose()
```

- [ ] **Step 4: Run WebSocket test**

```bash
cd backend
python -m pytest tests/test_ws.py -v
```

Expected: PASS

- [ ] **Step 5: Manual integration test (optional)**

```bash
# Start services
docker compose up mongo redis -d
cd backend && uvicorn main:app --reload &

# In another terminal, use wscat
npx wscat -c ws://localhost:8000/ws/projects/test123/progress
```

Expected: Receive `{"type": "connected", "project_id": "test123"}`

- [ ] **Step 6: Final test suite run**

```bash
cd backend
python -m pytest tests/ -v
```

Expected: All tests PASS (≥11 tests)

- [ ] **Step 7: Commit**

```bash
git add backend/
git commit -m "feat: WebSocket progress streaming via Redis pub/sub"
```

---

## Self-Review

### Spec Coverage Check

| Spec Requirement | Covered By |
|---|---|
| JWT auth (register/login/me) | Task 2 |
| Project model with status | Task 3 |
| Sample grouping config (groups + samples + control/disease) | Task 3 (GroupingConfig), Task 3 PATCH endpoint |
| OSS presigned PUT upload | Task 4 |
| Upload-complete callback updates sample metadata | Task 4 |
| Celery 12-step pipeline | Task 5 |
| Redis progress pub/sub events | Task 5 (pipeline.py) |
| WebSocket endpoint streaming progress | Task 6 |
| Per-step status in MongoDB | Task 5 (_update_step_db) |
| Pipeline start endpoint | Task 5 (POST /projects/{id}/run) |

### Placeholder Scan

No TBD or placeholder sections found. All code blocks are complete.

### Type Consistency

- `GroupingConfig` defined in `models/project.py`, referenced in `api/projects.py` PATCH and `tasks/pipeline.py` — consistent.
- `PydanticObjectId` from beanie used throughout — consistent.
- `get_current_user` returns `User` Beanie document — consistent across all API files.
- `pipeline_run.apply_async` called with `project_id: str` — matches task signature.
