"""Shareable read-only review links API (v1.3.0).

Owner endpoints (authenticated, mounted under `/api/projects`):
  - POST   /api/projects/{project_id}/shares
  - GET    /api/projects/{project_id}/shares
  - DELETE /api/projects/{project_id}/shares/{share_id}

Public read-only reviewer endpoints (unauthenticated, mounted under `/api/share`):
  - GET /api/share/{token}/summary
  - GET /api/share/{token}/assets
  - GET /api/share/{token}/figures/{filename}
  - GET /api/share/{token}/tables/{filename}
  - GET /api/share/{token}/result.zip
  - GET /api/share/{token}/export/h5ad
"""
from __future__ import annotations

import asyncio
import csv
import io
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path

from beanie import PydanticObjectId
from fastapi import APIRouter, Body, Depends, HTTPException, Query, Response
from fastapi import Path as PathParam

from api.project_common import get_owned_project
from api.results import (
    _build_result_zip_for_project,
    _validate_asset_name,
    build_project_summary,
)
from models.project import Project
from models.share_link import ShareLink, generate_share_token, hash_share_token
from models.user import User
from services.jwt_service import get_current_user
from services.storage import StorageNotConfiguredError, get_storage, serve_storage_file

project_share_router = APIRouter()
public_share_router = APIRouter()


def _share_meta_out(link: ShareLink) -> dict:
    return {
        "id": str(link.id),
        "project_id": str(link.project_id),
        "token_prefix": link.token_prefix,
        "label": link.label,
        "expires_at": link.expires_at.isoformat(),
        "revoked": link.revoked,
        "active": link.is_active(),
        "access_count": link.access_count,
        "last_accessed_at": link.last_accessed_at.isoformat() if link.last_accessed_at else None,
        "created_at": link.created_at.isoformat(),
    }


async def _resolve_active_share(token: str) -> tuple[ShareLink, Project]:
    if not token or len(token) < 16:
        raise HTTPException(404, "分享链接无效或已失效")
    link = await ShareLink.find_one(ShareLink.token_hash == hash_share_token(token))
    if not link or not link.is_active():
        raise HTTPException(404, "分享链接无效、已过期或已被撤销")
    proj = await Project.get(link.project_id)
    if not proj:
        raise HTTPException(404, "项目不存在")
    return link, proj


async def _record_share_access(link: ShareLink) -> None:
    await ShareLink.get_motor_collection().update_one(
        {"_id": link.id},
        {"$inc": {"access_count": 1}, "$set": {"last_accessed_at": datetime.now(timezone.utc)}},
    )


# ── Owner management endpoints ────────────────────────────────────────────────


@project_share_router.post(
    "/{project_id}/shares",
    summary="创建审稿人/合作者只读分享链接",
    response_description="新创建的只读分享链接（明文 token 仅返回一次）",
)
async def create_share_link(
    project_id: str = PathParam(description="项目 ID"),
    body: dict = Body(default={}, description="可选 label 与 expires_days (1-90)"),
    user: User = Depends(get_current_user),
):
    proj = await get_owned_project(project_id, user)
    label = str(body.get("label") or "Reviewer link").strip()[:80] or "Reviewer link"
    try:
        expires_days = int(body.get("expires_days", 14))
    except (TypeError, ValueError):
        raise HTTPException(400, "expires_days 必须是整数") from None
    expires_days = max(1, min(90, expires_days))

    token, token_hash, prefix = generate_share_token()
    now = datetime.now(timezone.utc)
    link = ShareLink(
        project_id=proj.id,
        created_by=user.id,
        token_hash=token_hash,
        token_prefix=prefix,
        label=label,
        expires_at=now + timedelta(days=expires_days),
        created_at=now,
    )
    await link.insert()
    out = _share_meta_out(link)
    out["token"] = token
    out["share_path"] = f"/share/{token}"
    return out


@project_share_router.get(
    "/{project_id}/shares",
    summary="列出项目的审稿只读分享链接",
)
async def list_share_links(
    project_id: str = PathParam(description="项目 ID"),
    user: User = Depends(get_current_user),
):
    proj = await get_owned_project(project_id, user)
    links = await ShareLink.find(ShareLink.project_id == proj.id).sort("-created_at").to_list()
    return {"items": [_share_meta_out(link) for link in links]}


@project_share_router.delete(
    "/{project_id}/shares/{share_id}",
    summary="撤销审稿只读分享链接",
)
async def revoke_share_link(
    project_id: str = PathParam(description="项目 ID"),
    share_id: str = PathParam(description="分享链接 ID"),
    user: User = Depends(get_current_user),
):
    proj = await get_owned_project(project_id, user)
    try:
        oid = PydanticObjectId(share_id)
    except Exception:
        raise HTTPException(400, "无效的分享链接 ID") from None
    link = await ShareLink.find_one(ShareLink.id == oid, ShareLink.project_id == proj.id)
    if not link:
        raise HTTPException(404, "分享链接不存在")
    link.revoked = True
    await link.save()
    return _share_meta_out(link)


# ── Public read-only reviewer endpoints ───────────────────────────────────────


@public_share_router.get(
    "/{token}/summary",
    summary="只读审稿视图：获取项目摘要与分析参数",
)
async def get_shared_summary(
    response: Response,
    token: str = PathParam(description="只读分享 token"),
):
    link, proj = await _resolve_active_share(token)
    await _record_share_access(link)
    response.headers["Cache-Control"] = "private, no-store"
    summary = await build_project_summary(proj)
    return {
        "project_name": proj.name,
        "description": proj.description,
        "tissue_preset": proj.tissue_preset,
        "share_label": link.label,
        "expires_at": link.expires_at.isoformat(),
        "summary": summary,
    }


@public_share_router.get(
    "/{token}/assets",
    summary="只读审稿视图：列出报告图表与表格清单",
)
async def get_shared_assets(
    response: Response,
    token: str = PathParam(description="只读分享 token"),
):
    _link, proj = await _resolve_active_share(token)
    response.headers["Cache-Control"] = "private, no-store"
    try:
        storage = get_storage()
    except (StorageNotConfiguredError, NotImplementedError) as exc:
        raise HTTPException(503, str(exc)) from None

    pid = str(proj.id)

    def _list() -> dict:
        figs = sorted(
            Path(o.key).name
            for o in storage.list_objects(f"projects/{pid}/figures/")
            if o.key.endswith(".png")
        )
        tabs = sorted(
            Path(o.key).name
            for o in storage.list_objects(f"projects/{pid}/tables/")
            if o.key.endswith(".csv")
        )
        has_h5ad = storage.exists(f"projects/{pid}/results/06_annotated.h5ad")
        return {"figures": figs, "tables": tabs, "has_h5ad": has_h5ad}

    return await asyncio.to_thread(_list)


@public_share_router.get(
    "/{token}/figures/{filename}",
    summary="只读审稿视图：获取单张结果图",
)
async def get_shared_figure(
    token: str = PathParam(description="只读分享 token"),
    filename: str = PathParam(description="图片文件名"),
):
    _link, proj = await _resolve_active_share(token)
    safe = _validate_asset_name(filename, (".png", ".pdf", ".svg"))
    try:
        storage = get_storage()
    except (StorageNotConfiguredError, NotImplementedError) as exc:
        raise HTTPException(503, str(exc)) from None
    return await serve_storage_file(storage, f"projects/{proj.id}/figures/{safe}", filename=safe, inline=True)


@public_share_router.get(
    "/{token}/tables/{filename}",
    summary="只读审稿视图：分页预览结果表",
)
async def get_shared_table(
    response: Response,
    token: str = PathParam(description="只读分享 token"),
    filename: str = PathParam(description="CSV 文件名"),
    limit: int = Query(default=50, ge=1, le=500),
):
    _link, proj = await _resolve_active_share(token)
    safe = _validate_asset_name(filename, (".csv",))
    response.headers["Cache-Control"] = "private, no-store"
    try:
        storage = get_storage()
    except (StorageNotConfiguredError, NotImplementedError) as exc:
        raise HTTPException(503, str(exc)) from None

    key = f"projects/{proj.id}/tables/{safe}"
    try:
        raw = await asyncio.to_thread(storage.read_text, key)
    except FileNotFoundError:
        raise HTTPException(404, "表格文件不存在") from None

    reader = csv.reader(io.StringIO(raw))
    columns = next(reader, [])
    rows = []
    total = 0
    for r in reader:
        total += 1
        if len(rows) < limit:
            rows.append(r)
    return {"filename": safe, "columns": columns, "rows": rows, "total_rows": total}


@public_share_router.get(
    "/{token}/result.zip",
    summary="只读审稿视图：下载完整分析归档包（含 SHA-256 清单）",
)
async def get_shared_result_zip(
    token: str = PathParam(description="只读分享 token"),
):
    _link, proj = await _resolve_active_share(token)
    return await _build_result_zip_for_project(proj)


@public_share_router.get(
    "/{token}/export/h5ad",
    summary="只读审稿视图：下载标准化 .h5ad (AnnData) 文件",
)
async def get_shared_h5ad(
    token: str = PathParam(description="只读分享 token"),
):
    _link, proj = await _resolve_active_share(token)
    try:
        storage = get_storage()
    except (StorageNotConfiguredError, NotImplementedError) as exc:
        raise HTTPException(503, str(exc)) from None
    key = f"projects/{proj.id}/results/06_annotated.h5ad"
    if not await asyncio.to_thread(storage.exists, key):
        raise HTTPException(404, "该项目尚未生成 .h5ad 文件")
    safe_name = re.sub(r"[^A-Za-z0-9._-]+", "_", proj.name or str(proj.id)).strip("_") or str(proj.id)
    return await serve_storage_file(
        storage,
        key,
        filename=f"{safe_name}_annotated.h5ad",
        media_type="application/octet-stream",
        inline=False,
    )
