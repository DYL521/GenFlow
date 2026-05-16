import re
from pathlib import Path
from fastapi import APIRouter, HTTPException, Depends
from fastapi.responses import HTMLResponse, FileResponse
from pydantic import BaseModel
from typing import List, Optional
from beanie import PydanticObjectId
from models.project import Project, GroupingConfig
from models.user import User
from services.jwt_service import get_current_user
from config import settings

_SAFE_FILENAME = re.compile(r'^[\w\-]+(\.[\w]+)?$')

router = APIRouter()

class ProjectIn(BaseModel):
    name: str
    description: str = ""

class StepSummary(BaseModel):
    step: int
    status: str

class ProjectOut(BaseModel):
    id: str
    name: str
    description: str
    status: str
    grouping: Optional[GroupingConfig] = None
    created_at: str
    steps_done: int = 0
    steps_total: int = 0
    steps: List[StepSummary] = []
    result_url: Optional[str] = None
    error_message: Optional[str] = None

def _out(p: Project) -> ProjectOut:
    steps_summary = [StepSummary(step=s.step, status=s.status) for s in p.steps]
    return ProjectOut(
        id=str(p.id),
        name=p.name,
        description=p.description,
        status=p.status,
        grouping=p.grouping,
        created_at=p.created_at.isoformat(),
        steps_done=sum(1 for s in p.steps if s.status == "done"),
        steps_total=len(p.steps),
        steps=steps_summary,
        result_url=p.result_url,
        error_message=p.error_message,
    )

@router.post("", response_model=ProjectOut)
async def create_project(body: ProjectIn, user: User = Depends(get_current_user)):
    proj = Project(user_id=user.id, name=body.name, description=body.description)
    # Pre-populate the 12-step pipeline. Without this, the frontend's
    # PATCH /steps/N/params calls during 启动分析 all 404 because
    # proj.steps is empty — the steps were lazily created later only by
    # runProject/listSteps, which run AFTER the param updates.
    proj.init_steps()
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
    if proj.status == "running":
        raise HTTPException(400, "分析正在运行中，请等待完成后再修改分组配置")
    proj.grouping = body
    await proj.save()
    return {"id": str(proj.id), "grouping": proj.grouping}

@router.get("/{project_id}/report", response_class=HTMLResponse)
async def get_report(project_id: str):
    proj = await Project.get(PydanticObjectId(project_id))
    if not proj:
        raise HTTPException(404, "Project not found")
    if proj.status != "completed":
        raise HTTPException(400, "Report not ready")
    if settings.local_storage_root and not settings.oss_access_key_id:
        report_path = Path(settings.local_storage_root) / "projects" / project_id / "report" / "index.html"
        if not report_path.exists():
            raise HTTPException(404, "Report file not found")
        return HTMLResponse(content=report_path.read_text(encoding="utf-8"))
    raise HTTPException(501, "OSS report serving not implemented here — use result_url")

@router.get("/{project_id}/report.pdf")
async def get_report_pdf(project_id: str):
    proj = await Project.get(PydanticObjectId(project_id))
    if not proj:
        raise HTTPException(404, "Project not found")
    if proj.status != "completed":
        raise HTTPException(400, "Report not ready")
    if settings.local_storage_root and not settings.oss_access_key_id:
        pdf_path = Path(settings.local_storage_root) / "projects" / project_id / "report" / "report.pdf"
        if not pdf_path.exists():
            raise HTTPException(404, "PDF report not found — re-run Step 12 with Quarto enabled")
        fname = f"GenFlow_report_{project_id[:8]}.pdf"
        return FileResponse(
            str(pdf_path),
            media_type="application/pdf",
            filename=fname,
            headers={"Content-Disposition": f'attachment; filename="{fname}"'},
        )
    raise HTTPException(501, "OSS PDF serving not implemented here")

@router.delete("/{project_id}/samples/{sample_id}")
async def delete_sample(
    project_id: str, sample_id: str,
    reset_steps: bool = False,
    user: User = Depends(get_current_user)
):
    """Delete a sample from a project.

    Uses MongoDB's atomic `$pull` to remove the sample from
    `grouping.samples`. The previous read-modify-write implementation
    raced badly under parallel batch-delete requests: each handler loaded
    its own snapshot of `proj.grouping.samples`, removed one entry, and
    saved the whole list back. Whichever save landed last would resurrect
    every sample its snapshot still contained — so deleting N samples in
    parallel ended up only removing one of them.
    """
    import shutil
    proj = await Project.get(PydanticObjectId(project_id))
    if not proj or proj.user_id != user.id:
        raise HTTPException(404, "Project not found")
    if not proj.grouping:
        raise HTTPException(404, "Sample not found")
    sample = next((s for s in proj.grouping.samples if s.sample_id == sample_id), None)
    if not sample:
        raise HTTPException(404, "Sample not found")
    if proj.status == "running":
        raise HTTPException(400, "分析正在运行中，请等待完成后再删除样本")

    # Best-effort file cleanup before the atomic DB update.
    if settings.local_storage_root and sample.oss_prefix:
        sample_dir = Path(settings.local_storage_root) / sample.oss_prefix.rstrip('/')
        if sample_dir.exists():
            shutil.rmtree(str(sample_dir), ignore_errors=True)

    # Atomic: pull this one sample, don't touch the rest. Safe under any
    # number of concurrent batch-delete requests.
    collection = Project.get_motor_collection()
    await collection.update_one(
        {"_id": PydanticObjectId(project_id)},
        {"$pull": {"grouping.samples": {"sample_id": sample_id}}},
    )

    if reset_steps and proj.steps:
        # Step reset still uses the document-level save; not racy because
        # there's only one path that mutates step status this way.
        proj_after = await Project.get(PydanticObjectId(project_id))
        if proj_after:
            for s in proj_after.steps:
                if s.status in ("done", "failed", "stale"):
                    s.status = "pending"
                    s.stale = False
                    s.run_count = 0
                    s.started_at = None
                    s.finished_at = None
                    s.error_message = ""
                    s.error_log_key = ""
                    s.outputs = []
            proj_after.status = "idle"
            await proj_after.save()

    return {"status": "deleted", "sample_id": sample_id}

@router.get("/{project_id}/figures/{filename}")
async def get_figure(project_id: str, filename: str):
    if not _SAFE_FILENAME.match(filename):
        raise HTTPException(400, "Invalid filename")
    proj = await Project.get(PydanticObjectId(project_id))
    if not proj:
        raise HTTPException(404, "Project not found")
    if settings.local_storage_root and not settings.oss_access_key_id:
        storage_root = Path(settings.local_storage_root).resolve()
        fig_path = (storage_root / "projects" / project_id / "figures" / filename).resolve()
        if not str(fig_path).startswith(str(storage_root)):
            raise HTTPException(403, "Access denied")
        if not fig_path.exists():
            raise HTTPException(404, "Figure not found")
        return FileResponse(str(fig_path))
    raise HTTPException(501, "OSS figure serving not implemented")

