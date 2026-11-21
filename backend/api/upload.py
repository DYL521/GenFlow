import os
import re
import hmac
import hashlib
import base64
from pathlib import Path
from urllib.parse import quote

from fastapi import APIRouter, HTTPException, Depends, Request, Query
from beanie import PydanticObjectId
from models.project import Project, SampleMeta
from models.user import User
from schemas.upload import PresignIn, PresignOut, CompleteIn, CompleteOut, LocalUploadOut
from services.jwt_service import get_current_user
from services.oss_service import get_oss_client
from config import settings

router = APIRouter()

# 10x triplets (.mtx/.tsv, gzipped or not) plus single-file matrices.
_ALLOWED_EXT = (".gz", ".tsv", ".mtx", ".h5", ".h5ad", ".rds")
# One path segment: no separators, no traversal, no leading dot.
_SEG_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*$")


def _safe_segment(s: str) -> bool:
    return bool(s) and ".." not in s and _SEG_RE.match(s) is not None


def _sign_key(key: str) -> str:
    sig = hmac.new(settings.get_upload_key().encode(), key.encode(), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(sig).decode()


@router.post(
    "/presign",
    summary="获取上传预签名地址",
    response_description="上传 URL 与最终 object key",
    response_model=PresignOut,
)
async def presign(
    body: PresignIn,
    user: User = Depends(get_current_user),
):
    proj = await Project.get(PydanticObjectId(body.project_id))
    if not proj or proj.user_id != user.id:
        raise HTTPException(404, "Project not found")
    # Sanitize the client-supplied path segments — they are interpolated into
    # the storage key and (on the local path) into a filesystem path, so a
    # traversal sequence here would let a signed URL write outside the root.
    if not _safe_segment(body.sample_name):
        raise HTTPException(400, "样本名包含非法字符")
    if not _safe_segment(body.filename) or not body.filename.lower().endswith(_ALLOWED_EXT):
        raise HTTPException(400, "文件名非法或类型不受支持（仅支持 .mtx/.tsv/.h5/.h5ad/.rds，可 gzip）")
    key = f"projects/{body.project_id}/input/{body.sample_name}/{body.filename}"

    if settings.local_storage_root and not settings.oss_access_key_id:
        sig = _sign_key(key)
        encoded_key = quote(key, safe='/')
        return {"upload_url": f"/api/upload/local?key={encoded_key}&sig={sig}", "oss_key": key}

    url = get_oss_client().presign_put(key)
    return {"upload_url": url, "oss_key": key}


@router.put(
    "/local",
    summary="本地存储直传接口",
    response_description="上传结果",
    response_model=LocalUploadOut,
)
async def local_upload(
    request: Request,
    key: str = Query(description="上传文件的目标 object key"),
    sig: str = Query(description="key 的 HMAC 签名"),
):
    expected = _sign_key(key)
    if sig != expected:
        raise HTTPException(403, "Invalid signature")

    max_bytes = settings.max_file_size_gb * 1024 ** 3
    # Fast reject before reading the body when the client declares its size.
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > max_bytes:
        raise HTTPException(413, f"文件超过大小上限（{settings.max_file_size_gb} GB）")

    # Defense in depth: even though presign sanitizes segments, confirm the
    # resolved destination stays under the storage root before writing.
    root = Path(settings.local_storage_root).resolve()
    dest = (root / key).resolve()
    if not (dest == root or str(dest).startswith(str(root) + os.sep)):
        raise HTTPException(403, "Invalid path")

    dest.parent.mkdir(parents=True, exist_ok=True)
    size = 0
    try:
        # Stream to disk so a large (or lying) upload can't exhaust memory and
        # is capped mid-flight rather than after buffering the whole body.
        with dest.open("wb") as f:
            async for chunk in request.stream():
                size += len(chunk)
                if size > max_bytes:
                    raise HTTPException(413, f"文件超过大小上限（{settings.max_file_size_gb} GB）")
                f.write(chunk)
    except BaseException:
        dest.unlink(missing_ok=True)  # never leave a partial/oversized file
        raise
    return {"status": "ok", "size": size}


@router.post(
    "/complete",
    summary="完成上传并注册样本",
    response_description="注册结果",
    response_model=CompleteOut,
)
async def upload_complete(
    body: CompleteIn,
    user: User = Depends(get_current_user),
):
    """Register a freshly-uploaded sample on the project.

    Uses a server-side aggregation pipeline update so that N concurrent
    completes (which happen routinely during multi-sample uploads) all
    land atomically. The previous read-modify-write path lost samples:
    each handler loaded its own snapshot of grouping.samples, appended
    its own entry, and saved the whole document back — last writer won,
    so out of N parallel completes only 1 entry survived.
    """
    proj = await Project.get(PydanticObjectId(body.project_id))
    if not proj or proj.user_id != user.id:
        raise HTTPException(404, "Project not found")

    oss_prefix = f"projects/{body.project_id}/input/{body.sample_name}/"
    new_sample = {
        "sample_id": body.sample_id,
        "name": body.sample_name,
        "group": "",
        "oss_prefix": oss_prefix,
    }

    collection = Project.get_motor_collection()
    pipeline = [
        # 1) ensure grouping object exists
        {"$set": {
            "grouping": {
                "$ifNull": [
                    "$grouping",
                    {"groups": [], "samples": [], "control_group": None, "disease_group": None},
                ]
            }
        }},
        # 2) ensure grouping.samples is an array
        {"$set": {
            "grouping.samples": {"$ifNull": ["$grouping.samples", []]},
        }},
        # 3) upsert the sample by sample_id
        {"$set": {
            "grouping.samples": {
                "$cond": {
                    "if": {"$in": [body.sample_id, "$grouping.samples.sample_id"]},
                    # exists: merge new oss_prefix into matching entry
                    "then": {
                        "$map": {
                            "input": "$grouping.samples",
                            "as": "s",
                            "in": {
                                "$cond": [
                                    {"$eq": ["$$s.sample_id", body.sample_id]},
                                    {"$mergeObjects": ["$$s", {"oss_prefix": oss_prefix}]},
                                    "$$s",
                                ]
                            },
                        }
                    },
                    # missing: append
                    "else": {"$concatArrays": ["$grouping.samples", [new_sample]]},
                }
            }
        }},
    ]
    await collection.update_one(
        {"_id": PydanticObjectId(body.project_id)},
        pipeline,
    )
    return {"status": "ok", "oss_key": body.oss_key}
