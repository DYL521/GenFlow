"""Projects: CRUD, sample grouping and sample removal."""
import asyncio
import shutil
from datetime import datetime, timezone
from pathlib import Path
from typing import List

from beanie import PydanticObjectId
from fastapi import APIRouter, Body, Depends, HTTPException, Query
from fastapi import Path as PathParam

from api.project_common import active_run, get_owned_project, project_out
from config import settings
from models.project import (
    PARAM_DEFAULTS_VERSION,
    TISSUE_PRESETS,
    GroupDef,
    GroupingConfig,
    Project,
    SampleMeta,
)
from models.run import PipelineRun
from models.user import User
from schemas.project import (
    GroupingConfigIn,
    GroupingOut,
    ProjectIn,
    ProjectOut,
    SampleDeleteOut,
)
from services.jwt_service import get_current_user

router = APIRouter()


# ── CRUD ─────────────────────────────────────────────────────────────────────

@router.post(
    "",
    summary="创建项目",
    response_description="创建成功后的项目详情",
    response_model=ProjectOut,
)
async def create_project(
    body: ProjectIn,
    user: User = Depends(get_current_user),
):
    if body.tissue_preset not in TISSUE_PRESETS:
        raise HTTPException(400, f"未知的组织预设：{body.tissue_preset}（可选：{', '.join(TISSUE_PRESETS)}）")
    now = datetime.now(timezone.utc)
    proj = Project(
        user_id=user.id,
        name=body.name,
        description=body.description,
        tissue_preset=body.tissue_preset,
        param_defaults_version=PARAM_DEFAULTS_VERSION,
        created_at=now,
        updated_at=now,
    )
    proj.init_step_cache()
    await proj.insert()
    return await project_out(proj)


@router.get(
    "",
    summary="列出当前用户的所有项目",
    response_description="项目列表",
    response_model=List[ProjectOut],
)
async def list_projects(user: User = Depends(get_current_user)):
    projects = await Project.find(Project.user_id == user.id).to_list()
    # Batch the running-run lookup into one query instead of one per project
    # (was N+1 — bench polls this list every few seconds).
    active_by_pid: dict = {}
    if projects:
        running = await PipelineRun.find({
            "project_id": {"$in": [p.id for p in projects]},
            "status": "running",
        }).to_list()
        for r in running:
            active_by_pid.setdefault(r.project_id, r)
    return [await project_out(p, active=active_by_pid.get(p.id)) for p in projects]


@router.get(
    "/{project_id}",
    summary="获取项目详情",
    response_description="项目详情",
    response_model=ProjectOut,
)
async def get_project(
    project_id: str = PathParam(description="项目 ID"),
    user: User = Depends(get_current_user),
):
    proj = await get_owned_project(project_id, user)
    return await project_out(proj)


@router.delete(
    "/{project_id}",
    summary="删除项目",
    response_description="删除结果",
)
async def delete_project(
    project_id: str = PathParam(description="项目 ID"),
    user: User = Depends(get_current_user),
):
    """Hard-delete a project: its runs, its local storage tree, and the document.

    Blocked while a run is active so we never yank storage out from under a
    running pipeline. Local storage for a project is fully contained under
    `<root>/projects/<id>/` (inputs + results), so one rmtree cleans everything;
    OSS objects are left untouched (no bulk-delete wired) — the DB record and
    local files are the parts that accumulate on the workbench.
    """
    proj = await get_owned_project(project_id, user)
    if await active_run(project_id):
        raise HTTPException(400, "分析正在运行中，请等待完成或终止后再删除项目")

    if settings.local_storage_root:
        sr = Path(settings.local_storage_root).resolve()
        target = (sr / "projects" / project_id).resolve()
        # Path-safety: never rmtree outside the storage root (mirrors the
        # figure/table serving guards elsewhere in this module).
        if target.is_relative_to(sr) and target != sr and target.exists():
            await asyncio.to_thread(shutil.rmtree, str(target), ignore_errors=True)

    await PipelineRun.find(PipelineRun.project_id == PydanticObjectId(project_id)).delete()
    await proj.delete()
    return {"status": "deleted", "id": project_id}


@router.patch(
    "/{project_id}/grouping",
    summary="更新样本分组配置",
    response_description="更新后的分组配置",
    response_model=GroupingOut,
)
async def update_grouping(
    project_id: str = PathParam(description="项目 ID"),
    body: GroupingConfigIn = Body(description="样本分组配置"),
    user: User = Depends(get_current_user),
):
    proj = await get_owned_project(project_id, user)
    active = await active_run(project_id)
    if active:
        raise HTTPException(400, "分析正在运行中，请等待完成后再修改分组配置")

    # Reject empty samples list when there are already-uploaded samples on the
    # project — caller almost certainly sent a wrong-shape payload (e.g.
    # `{"grouping": {...}}` instead of the inner object), and silently wiping
    # the metadata while leaving the files in place caused B-04 corruption.
    if (proj.grouping and proj.grouping.samples) and not body.samples:
        raise HTTPException(
            422,
            "Refusing to clear all samples — pass the full samples array to "
            "intentionally wipe (or DELETE individual samples first).",
        )

    # Preserve oss_prefix — frontend doesn't carry it
    existing_prefix: dict[str, str] = {}
    if proj.grouping and proj.grouping.samples:
        for s in proj.grouping.samples:
            if s.oss_prefix:
                existing_prefix[s.sample_id] = s.oss_prefix

    proj.grouping = GroupingConfig(
        groups=[GroupDef(**g.model_dump()) for g in body.groups],
        samples=[SampleMeta(**s.model_dump()) for s in body.samples],
        control_group=body.control_group,
        disease_group=body.disease_group,
    )
    for s in proj.grouping.samples:
        if not s.oss_prefix and s.sample_id in existing_prefix:
            s.oss_prefix = existing_prefix[s.sample_id]

    proj.updated_at = datetime.now(timezone.utc)
    await proj.save()
    return {"id": str(proj.id), "grouping": proj.grouping}


# ── Sample management ─────────────────────────────────────────────────────────

@router.delete(
    "/{project_id}/samples/{sample_id}",
    summary="删除样本及其上传文件",
    response_description="删除结果",
    response_model=SampleDeleteOut,
)
async def delete_sample(
    project_id: str = PathParam(description="项目 ID"),
    sample_id: str = PathParam(description="样本 ID"),
    reset_steps: bool = Query(default=False, description="删除后是否重置所有步骤状态"),
    user: User = Depends(get_current_user),
):
    proj = await get_owned_project(project_id, user)
    active = await active_run(project_id)
    if active:
        raise HTTPException(400, "分析正在运行中，请等待完成后再删除样本")
    if not proj.grouping:
        raise HTTPException(404, "Sample not found")

    sample = next((s for s in proj.grouping.samples if s.sample_id == sample_id), None)
    if not sample:
        raise HTTPException(404, "Sample not found")

    if settings.local_storage_root and sample.oss_prefix:
        sr = Path(settings.local_storage_root).resolve()
        p = (sr / sample.oss_prefix.rstrip('/')).resolve()
        if p.is_relative_to(sr) and p != sr and p.exists():
            await asyncio.to_thread(shutil.rmtree, str(p), ignore_errors=True)

    collection = Project.get_motor_collection()
    await collection.update_one(
        {"_id": PydanticObjectId(project_id)},
        {"$pull": {"grouping.samples": {"sample_id": sample_id}}},
    )

    if reset_steps:
        proj_after = await Project.get(PydanticObjectId(project_id))
        if proj_after:
            proj_after.init_step_cache()
            proj_after.current_run_id = None
            proj_after.updated_at = datetime.now(timezone.utc)
            await proj_after.save()

    return {"status": "deleted", "sample_id": sample_id}
