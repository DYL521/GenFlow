# Patch passlib 1.7.4 + bcrypt 4.x compatibility
# bcrypt 4.0+ removed __about__ module; passlib tries to read it for version check.
try:
    import bcrypt
    if not hasattr(bcrypt, "__about__"):
        bcrypt.__about__ = type("obj", (object,), {"__version__": bcrypt.__version__})()
except Exception:
    pass

import logging
from contextlib import asynccontextmanager

from beanie import init_beanie
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from motor.motor_asyncio import AsyncIOMotorClient

from config import settings
from models import ALL_MODELS


@asynccontextmanager
async def lifespan(app: FastAPI):
    weak = settings.insecure_secrets()
    if weak:
        msg = (
            f"Insecure secrets: {', '.join(weak)} are default, placeholder or shorter than 32 chars. "
            "Generate with: python -c \"import secrets; print(secrets.token_urlsafe(48))\""
        )
        if not settings.allow_insecure_secrets:
            raise RuntimeError(msg + " (set ALLOW_INSECURE_SECRETS=true for local development only)")
        logging.getLogger("genflow").warning(msg + " — ALLOW_INSECURE_SECRETS=true, local development only.")
    client = AsyncIOMotorClient(settings.mongo_uri)
    await init_beanie(database=client[settings.mongo_db], document_models=ALL_MODELS)
    yield
    client.close()

app = FastAPI(
    title="GenFlow API",
    version="0.1.0",
    description="GenFlow scRNA-seq 分析平台后端 API，提供用户认证、项目管理、样本上传、流水线运行、结果查看等能力。",
    contact={"name": "GenFlow Team"},
    lifespan=lifespan,
    openapi_tags=[
        {"name": "auth", "description": "用户认证与个人信息"},
        {"name": "projects", "description": "项目 CRUD、样本分组、报告与结果资源"},
        {"name": "steps", "description": "步骤参数、日志与文件下载"},
        {"name": "runs", "description": "流水线运行生命周期"},
        {"name": "upload", "description": "预签名上传地址与完成回调"},
        {"name": "ws", "description": "WebSocket 实时进度推送"},
        {"name": "admin", "description": "系统配置与限制"},
    ],
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.get_cors_origins(),
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
    allow_credentials=True,
)

@app.get(
    "/health",
    summary="健康检查",
    response_description="服务状态",
    tags=["admin"],
)
async def health():
    return {"status": "ok"}

from api.admin import router as admin_router
from api.annotation import router as annotation_router
from api.auth import router as auth_router
from api.drafts import router as drafts_router
from api.projects import router as projects_router
from api.results import router as results_router
from api.runs import router as runs_router
from api.steps import router as steps_router
from api.upload import router as upload_router
from api.ws import router as ws_router

app.include_router(auth_router,     prefix="/api/auth",     tags=["auth"])
app.include_router(projects_router,   prefix="/api/projects", tags=["projects"])
app.include_router(drafts_router,     prefix="/api/projects", tags=["projects"])
app.include_router(annotation_router, prefix="/api/projects", tags=["projects"])
app.include_router(results_router,    prefix="/api/projects", tags=["projects"])
app.include_router(steps_router,    prefix="/api/projects", tags=["steps"])
app.include_router(runs_router,     prefix="/api/projects", tags=["runs"])
app.include_router(upload_router,   prefix="/api/upload",   tags=["upload"])
app.include_router(ws_router,                               tags=["ws"])
app.include_router(admin_router,    prefix="/api/admin",    tags=["admin"])
