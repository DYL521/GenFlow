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
