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
    # Multi-pod aware zombie sweep: ping celery, fail only the steps whose
    # owner worker is no longer alive. Live workers' tasks are untouched.
    try:
        from services.zombie_sweep import reconcile_via_ping
        await reconcile_via_ping()
    except Exception as e:
        import logging
        logging.getLogger(__name__).warning("zombie_sweep on backend start failed: %s", e)
    yield
    client.close()

app = FastAPI(title="GenFlow API", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.get_cors_origins(),
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
    allow_credentials=True,
)

@app.get("/health")
async def health():
    return {"status": "ok"}

from api.auth import router as auth_router
from api.projects import router as projects_router
from api.upload import router as upload_router
from api.ws import router as ws_router
from api.steps import router as steps_router
from api.runs import router as runs_router
from api.admin import router as admin_router

app.include_router(auth_router,     prefix="/api/auth",     tags=["auth"])
app.include_router(projects_router, prefix="/api/projects", tags=["projects"])
app.include_router(steps_router,    prefix="/api/projects", tags=["steps"])
app.include_router(runs_router,     prefix="/api/projects", tags=["runs"])
app.include_router(upload_router,   prefix="/api/upload",   tags=["upload"])
app.include_router(ws_router,                               tags=["ws"])
app.include_router(admin_router,    prefix="/api/admin",    tags=["admin"])
