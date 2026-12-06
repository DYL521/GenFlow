"""Per-page UI drafts: cross-device continuation of unsaved work."""
import json

from beanie import PydanticObjectId
from fastapi import APIRouter, Body, Depends, HTTPException, Response
from fastapi import Path as PathParam

from api.project_common import get_owned_project
from models.project import (
    Project,
)
from models.user import User
from services.jwt_service import get_current_user

router = APIRouter()


# ── Per-page UI drafts (cross-device continuation of unsaved work) ─────────────

_DRAFT_KEYS = {"annotation", "markers", "report"}
_MAX_DRAFT_BYTES = 512 * 1024


def _check_draft_key(key: str) -> None:
    if key not in _DRAFT_KEYS:
        raise HTTPException(404, "Unknown draft key")


@router.get("/{project_id}/drafts/{key}", summary="读取页面草稿")
async def get_draft(
    response: Response,
    project_id: str = PathParam(description="项目 ID"),
    key: str = PathParam(description="草稿键：annotation | markers | report"),
    user: User = Depends(get_current_user),
):
    _check_draft_key(key)
    proj = await get_owned_project(project_id, user)
    response.headers["Cache-Control"] = "private, no-store"
    return {"key": key, "data": (proj.drafts or {}).get(key)}


@router.put("/{project_id}/drafts/{key}", summary="保存页面草稿")
async def put_draft(
    project_id: str = PathParam(description="项目 ID"),
    key: str = PathParam(description="草稿键：annotation | markers | report"),
    body: dict = Body(description="草稿内容，形如 {\"data\": <json>}"),
    user: User = Depends(get_current_user),
):
    _check_draft_key(key)
    await get_owned_project(project_id, user)
    data = body.get("data")
    if len(json.dumps(data).encode("utf-8")) > _MAX_DRAFT_BYTES:
        raise HTTPException(413, "Draft too large")
    # Targeted $set so a draft write never clobbers concurrent edits to other
    # fields (grouping/params) on the same project document.
    await Project.get_motor_collection().update_one(
        {"_id": PydanticObjectId(project_id)},
        {"$set": {f"drafts.{key}": data}},
    )
    return {"status": "ok"}


@router.delete("/{project_id}/drafts/{key}", summary="清除页面草稿")
async def delete_draft(
    project_id: str = PathParam(description="项目 ID"),
    key: str = PathParam(description="草稿键：annotation | markers"),
    user: User = Depends(get_current_user),
):
    _check_draft_key(key)
    await get_owned_project(project_id, user)
    await Project.get_motor_collection().update_one(
        {"_id": PydanticObjectId(project_id)},
        {"$unset": {f"drafts.{key}": ""}},
    )
    return {"status": "ok"}
