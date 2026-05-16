import hmac
import hashlib
import base64
from pathlib import Path
from urllib.parse import quote

from fastapi import APIRouter, HTTPException, Depends, Request
from pydantic import BaseModel
from beanie import PydanticObjectId
from models.project import Project, SampleMeta
from models.user import User
from services.jwt_service import get_current_user
from services.oss_service import oss_client
from config import settings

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


def _sign_key(key: str) -> str:
    sig = hmac.new(settings.get_upload_key().encode(), key.encode(), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(sig).decode()


@router.post("/presign")
async def presign(body: PresignIn, user: User = Depends(get_current_user)):
    proj = await Project.get(PydanticObjectId(body.project_id))
    if not proj or proj.user_id != user.id:
        raise HTTPException(404, "Project not found")
    key = f"projects/{body.project_id}/input/{body.sample_name}/{body.filename}"

    if settings.local_storage_root and not settings.oss_access_key_id:
        sig = _sign_key(key)
        encoded_key = quote(key, safe='/')
        return {"upload_url": f"/api/upload/local?key={encoded_key}&sig={sig}", "oss_key": key}

    url = oss_client.presign_put(key)
    return {"upload_url": url, "oss_key": key}


@router.put("/local")
async def local_upload(request: Request, key: str, sig: str):
    expected = _sign_key(key)
    if sig != expected:
        raise HTTPException(403, "Invalid signature")
    body = await request.body()
    dest = Path(settings.local_storage_root) / key
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(body)
    return {"status": "ok", "size": len(body)}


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
