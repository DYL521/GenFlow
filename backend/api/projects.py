import re
from datetime import datetime, timezone
from pathlib import Path
from fastapi import APIRouter, HTTPException, Depends
from fastapi.responses import HTMLResponse, FileResponse
from pydantic import BaseModel
from typing import List, Optional
from beanie import PydanticObjectId

from models.project import Project, GroupingConfig, StepCache, STEP_DEFINITIONS
from models.run import PipelineRun
from models.user import User
from services.jwt_service import get_current_user
from config import settings

_SAFE_FILENAME = re.compile(r'^[\w\-]+(\.[\w]+)?$')
router = APIRouter()


# ── Helpers ──────────────────────────────────────────────────────────────────

async def _get_proj(project_id: str, user: User) -> Project:
    proj = await Project.get(PydanticObjectId(project_id))
    if not proj or proj.user_id != user.id:
        raise HTTPException(404, "Project not found")
    return proj


async def _active_run(project_id: str) -> Optional[PipelineRun]:
    return await PipelineRun.find_one({
        "project_id": PydanticObjectId(project_id),
        "status": "running",
    })


async def _proj_out(proj: Project) -> dict:
    active = await _active_run(str(proj.id))
    cache = proj.step_cache or []
    any_step_running = any(c.status == "running" for c in cache)

    pipeline_status = "running" if active else "idle"

    if pipeline_status == "running" or any_step_running:
        display = "running"
    elif all(c.status in ("done", "skipped") for c in cache) and cache:
        display = "completed"
    elif any(c.status == "failed" for c in cache):
        display = "failed"
    elif any(c.status == "stale" for c in cache):
        display = "stale"
    elif any(c.status == "done" for c in cache):
        display = "partial"
    else:
        display = "idle"

    return {
        "id": str(proj.id),
        "name": proj.name,
        "description": proj.description,
        "grouping": proj.grouping,
        "created_at": proj.created_at.isoformat(),
        "updated_at": proj.updated_at.isoformat(),
        "result_url": proj.result_url,
        "pipeline_status": pipeline_status,
        "display_status": display,
        "can_run": pipeline_status == "idle" and not any_step_running,
        "current_run_id": str(proj.current_run_id) if proj.current_run_id else None,
        "steps_done": sum(1 for c in cache if c.status == "done"),
        "steps_total": len(cache),
        "step_cache": [c.model_dump() for c in cache],
    }


# ── CRUD ─────────────────────────────────────────────────────────────────────

class ProjectIn(BaseModel):
    name: str
    description: str = ""


@router.post("")
async def create_project(body: ProjectIn, user: User = Depends(get_current_user)):
    now = datetime.now(timezone.utc)
    proj = Project(
        user_id=user.id,
        name=body.name,
        description=body.description,
        created_at=now,
        updated_at=now,
    )
    proj.init_step_cache()
    await proj.insert()
    return await _proj_out(proj)


@router.get("")
async def list_projects(user: User = Depends(get_current_user)):
    projects = await Project.find(Project.user_id == user.id).to_list()
    return [await _proj_out(p) for p in projects]


@router.get("/{project_id}")
async def get_project(project_id: str, user: User = Depends(get_current_user)):
    proj = await _get_proj(project_id, user)
    return await _proj_out(proj)


@router.patch("/{project_id}/grouping")
async def update_grouping(
    project_id: str,
    body: GroupingConfig,
    user: User = Depends(get_current_user),
):
    proj = await _get_proj(project_id, user)
    active = await _active_run(project_id)
    if active:
        raise HTTPException(400, "分析正在运行中，请等待完成后再修改分组配置")

    # Preserve oss_prefix — frontend doesn't carry it
    existing_prefix: dict[str, str] = {}
    if proj.grouping and proj.grouping.samples:
        for s in proj.grouping.samples:
            if s.oss_prefix:
                existing_prefix[s.sample_id] = s.oss_prefix

    proj.grouping = body
    for s in proj.grouping.samples:
        if not s.oss_prefix and s.sample_id in existing_prefix:
            s.oss_prefix = existing_prefix[s.sample_id]

    proj.updated_at = datetime.now(timezone.utc)
    await proj.save()
    return {"id": str(proj.id), "grouping": proj.grouping}


# ── Sample management ─────────────────────────────────────────────────────────

@router.delete("/{project_id}/samples/{sample_id}")
async def delete_sample(
    project_id: str,
    sample_id: str,
    reset_steps: bool = False,
    user: User = Depends(get_current_user),
):
    import shutil
    proj = await _get_proj(project_id, user)
    active = await _active_run(project_id)
    if active:
        raise HTTPException(400, "分析正在运行中，请等待完成后再删除样本")
    if not proj.grouping:
        raise HTTPException(404, "Sample not found")

    sample = next((s for s in proj.grouping.samples if s.sample_id == sample_id), None)
    if not sample:
        raise HTTPException(404, "Sample not found")

    if settings.local_storage_root and sample.oss_prefix:
        p = Path(settings.local_storage_root) / sample.oss_prefix.rstrip('/')
        if p.exists():
            shutil.rmtree(str(p), ignore_errors=True)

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


# ── Report endpoints ─────────────────────────────────────────────────────────

@router.get("/{project_id}/report", response_class=HTMLResponse)
async def get_report(project_id: str):
    proj = await Project.get(PydanticObjectId(project_id))
    if not proj:
        raise HTTPException(404, "Project not found")
    if not proj.result_url:
        raise HTTPException(400, "Report not ready")
    if settings.local_storage_root and not settings.oss_access_key_id:
        report_path = (
            Path(settings.local_storage_root) / "projects" / project_id / "report" / "index.html"
        )
        if not report_path.exists():
            raise HTTPException(404, "Report file not found")
        return HTMLResponse(content=report_path.read_text(encoding="utf-8"))
    raise HTTPException(501, "OSS report serving not implemented")


@router.get("/{project_id}/report.pdf")
async def get_report_pdf(project_id: str):
    proj = await Project.get(PydanticObjectId(project_id))
    if not proj:
        raise HTTPException(404, "Project not found")
    if not proj.result_url:
        raise HTTPException(400, "Report not ready")
    if settings.local_storage_root and not settings.oss_access_key_id:
        pdf = Path(settings.local_storage_root) / "projects" / project_id / "report" / "report.pdf"
        if not pdf.exists():
            raise HTTPException(404, "PDF not found")
        fname = f"GenFlow_report_{project_id[:8]}.pdf"
        return FileResponse(str(pdf), media_type="application/pdf", filename=fname)
    raise HTTPException(501, "OSS PDF serving not implemented")


@router.get("/{project_id}/figures/{filename}")
async def get_figure(project_id: str, filename: str):
    if not _SAFE_FILENAME.match(filename):
        raise HTTPException(400, "Invalid filename")
    proj = await Project.get(PydanticObjectId(project_id))
    if not proj:
        raise HTTPException(404, "Project not found")
    if settings.local_storage_root and not settings.oss_access_key_id:
        sr = Path(settings.local_storage_root).resolve()
        fig = (sr / "projects" / project_id / "figures" / filename).resolve()
        if not str(fig).startswith(str(sr)):
            raise HTTPException(403, "Access denied")
        if not fig.exists():
            raise HTTPException(404, "Figure not found")
        return FileResponse(str(fig))
    raise HTTPException(501, "OSS figure serving not implemented")
