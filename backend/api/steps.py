# backend/api/steps.py
"""
Step-level API — params, logs, files, recommendations.
Run creation is in api/runs.py.
"""
import asyncio
import json
from pathlib import Path

from fastapi import APIRouter, Body, Depends, HTTPException, Query, Response
from fastapi import Path as PathParam
from fastapi.responses import FileResponse

from api.project_common import get_owned_project as _get_proj
from config import settings
from models.project import STEP_PARAM_SCHEMA, Project
from models.run import PipelineRun
from models.user import User
from schemas.steps import (
    ParamsIn,
    StepListOut,
    StepLogOut,
    StepOut,
    StepParamRecommendOut,
)
from services.jwt_service import get_current_user
from services.storage import StorageNotConfiguredError, get_storage, serve_storage_file

router = APIRouter()


def _cache_out(c) -> dict:
    duration = None
    if c.last_started_at and c.last_finished_at:
        duration = (c.last_finished_at - c.last_started_at).total_seconds()
    return {
        "step": c.step,
        "name": c.name,
        "status": c.status,
        "stale": c.stale,
        "run_count": c.run_count,
        "outputs": [o.model_dump() if hasattr(o, "model_dump") else o for o in c.outputs],
        "last_started_at": c.last_started_at.isoformat() if c.last_started_at else None,
        "last_finished_at": c.last_finished_at.isoformat() if c.last_finished_at else None,
        "last_run_id": c.last_run_id,
        "error_message": c.error_message,
        "log_key": c.log_key,
        "duration_seconds": duration,
        "param_schema": STEP_PARAM_SCHEMA.get(c.step, []),
        "params": {},   # filled below
    }


# ── List / get steps (from step_cache + step_params) ─────────────────────────

@router.get(
    "/{project_id}/steps",
    summary="列出所有步骤状态",
    response_description="12 个步骤的状态与参数",
    response_model=StepListOut,
)
async def list_steps(
    project_id: str = PathParam(description="项目 ID"),
    user: User = Depends(get_current_user),
):
    proj = await _get_proj(project_id, user)
    if not proj.step_cache:
        proj.init_step_cache()
        await proj.save()
    result = []
    for c in proj.step_cache:
        out = _cache_out(c)
        out["params"] = proj.get_step_params(c.step)
        result.append(out)
    return {"steps": result}


@router.get(
    "/{project_id}/steps/{step_num}",
    summary="获取单个步骤状态",
    response_description="指定步骤的状态与参数",
    response_model=StepOut,
)
async def get_step(
    project_id: str = PathParam(description="项目 ID"),
    step_num: int = PathParam(description="步骤编号 1-12"),
    user: User = Depends(get_current_user),
):
    proj = await _get_proj(project_id, user)
    c = next((c for c in proj.step_cache if c.step == step_num), None)
    if not c:
        raise HTTPException(404, "Step not found")
    out = _cache_out(c)
    out["params"] = proj.get_step_params(step_num)
    return out


# ── Params CRUD ───────────────────────────────────────────────────────────────

@router.patch(
    "/{project_id}/steps/{step_num}/params",
    summary="更新步骤参数",
    response_description="更新后的步骤状态与参数",
    response_model=StepOut,
)
async def update_step_params(
    project_id: str = PathParam(description="项目 ID"),
    step_num: int = PathParam(description="步骤编号 1-12"),
    body: ParamsIn = Body(description="要更新的步骤参数键值对"),
    user: User = Depends(get_current_user),
):
    proj = await _get_proj(project_id, user)
    c = next((c for c in proj.step_cache if c.step == step_num), None)
    if not c:
        raise HTTPException(404, "Step not found")
    if c.status == "running":
        raise HTTPException(400, "Cannot update params while step is running")

    set_doc = {f"step_params.{step_num}.{k}": v for k, v in body.params.items()}
    if set_doc:
        col = Project.get_motor_collection()
        await col.update_one({"_id": proj.id}, {"$set": set_doc})

    proj = await _get_proj(project_id, user)
    out = _cache_out(next(c for c in proj.step_cache if c.step == step_num))
    out["params"] = proj.get_step_params(step_num)
    return out


@router.post(
    "/{project_id}/steps/{step_num}/reset-params",
    summary="重置步骤参数为默认值",
    response_description="重置后的步骤状态与参数",
    response_model=StepOut,
)
async def reset_step_params(
    project_id: str = PathParam(description="项目 ID"),
    step_num: int = PathParam(description="步骤编号 1-12"),
    user: User = Depends(get_current_user),
):
    proj = await _get_proj(project_id, user)
    # Drop the stored overrides instead of writing the raw default table: the
    # resolved defaults also depend on the tissue preset and the project's
    # defaults version. Step 6 keeps its custom marker library (edited on the
    # marker page, reset there separately).
    stored = dict(proj.step_params.get(str(step_num), {}))
    kept: dict = {}
    if step_num == 6 and "custom_markers" in stored:
        kept["custom_markers"] = stored["custom_markers"]
    elif step_num in (9, 10, 11):
        for k in ("subtype_markers", "target_cell_types", "slot_label", "module_markers", "polarization_markers"):
            if k in stored:
                kept[k] = stored[k]
    col = Project.get_motor_collection()
    if kept:
        await col.update_one({"_id": proj.id}, {"$set": {f"step_params.{step_num}": kept}})
    else:
        await col.update_one({"_id": proj.id}, {"$unset": {f"step_params.{step_num}": ""}})
    proj = await _get_proj(project_id, user)
    c = next((c for c in proj.step_cache if c.step == step_num), None)
    out = _cache_out(c)
    out["params"] = proj.get_step_params(step_num)
    return out


# ── Log serving ───────────────────────────────────────────────────────────────

_MAX_LOG_CHUNK_BYTES = 2 * 1024 * 1024  # 2 MiB per JSON poll; use download=true for full logs


def _read_log_chunk(target: Path, from_offset: int, tail: int) -> dict:
    size = target.stat().st_size
    if tail and tail > 0 and from_offset == 0:
        from_offset = max(0, size - min(tail, _MAX_LOG_CHUNK_BYTES))
    if from_offset >= size:
        return {"offset": size, "size": size, "text": ""}
    read_len = min(size - from_offset, _MAX_LOG_CHUNK_BYTES)
    with open(target, "rb") as fh:
        fh.seek(from_offset)
        chunk = fh.read(read_len)
    return {"offset": from_offset + len(chunk), "size": size, "text": chunk.decode("utf-8", errors="replace")}


@router.get(
    "/{project_id}/steps/{step_num}/log",
    summary="获取步骤日志",
    response_description="日志文本及偏移量信息",
    response_model=StepLogOut,
)
async def get_step_log(
    response: Response,
    project_id: str = PathParam(description="项目 ID"),
    step_num: int = PathParam(description="步骤编号 1-12"),
    from_offset: int = Query(default=0, description="从该字节偏移量开始读取"),
    tail: int = Query(default=0, description="只返回最后 N 字节；大于 0 时忽略 from_offset"),
    download: bool = Query(default=False, description="是否作为文件下载"),
    user: User = Depends(get_current_user),
):
    await _get_proj(project_id, user)
    response.headers["Cache-Control"] = "private, no-store"
    try:
        storage = get_storage()
    except (StorageNotConfiguredError, NotImplementedError) as exc:
        raise HTTPException(503, str(exc)) from None

    prefix = f"projects/{project_id}/logs/step{step_num:02d}"
    local_dir = storage.resolve_local_path(prefix)
    if local_dir is not None:
        latest = local_dir / "latest.log"
        target: Path | None = None
        if latest.exists() or latest.is_symlink():
            target = latest.resolve()
        elif local_dir.exists():
            runs = sorted(local_dir.glob("run_*.log"))
            target = runs[-1] if runs else None

        if target is None or not target.exists():
            return {"offset": 0, "size": 0, "text": ""}

        storage_root = Path(settings.local_storage_root).resolve()
        try:
            target.resolve().relative_to(storage_root)
        except ValueError:
            raise HTTPException(403, "Access denied") from None

        if download:
            return FileResponse(
                str(target),
                filename=f"step{step_num:02d}_{target.name}",
                headers={"Cache-Control": "private, no-store"},
            )

        return await asyncio.to_thread(_read_log_chunk, target, from_offset, tail)

    # Remote object storage (e.g. Aliyun OSS)
    def _read_remote_log() -> tuple[str, bytes]:
        latest_key = f"{prefix}/latest.log"
        if storage.exists(latest_key):
            return latest_key, storage.read_bytes(latest_key)
        objs = [o for o in storage.list_objects(f"{prefix}/") if o.key.endswith(".log")]
        if not objs:
            return "", b""
        chosen = objs[-1].key
        return chosen, storage.read_bytes(chosen)

    key, raw = await asyncio.to_thread(_read_remote_log)
    if not key:
        return {"offset": 0, "size": 0, "text": ""}
    if download:
        return Response(
            content=raw,
            media_type="text/plain; charset=utf-8",
            headers={
                "Content-Disposition": f'attachment; filename="step{step_num:02d}_{Path(key).name}"',
                "Cache-Control": "private, no-store",
            },
        )
    size = len(raw)
    if tail > 0:
        start = max(0, size - min(tail, _MAX_LOG_CHUNK_BYTES))
    else:
        start = max(0, min(from_offset, size))
    chunk = raw[start : start + _MAX_LOG_CHUNK_BYTES]
    return {"offset": start + len(chunk), "size": size, "text": chunk.decode("utf-8", errors="replace")}


# ── File serving ──────────────────────────────────────────────────────────────

@router.get(
    "/{project_id}/steps/{step_num}/files/{file_key:path}",
    summary="下载步骤输出文件",
    response_description="步骤关联的文件内容",
    response_class=FileResponse,
)
async def download_step_file(
    project_id: str = PathParam(description="项目 ID"),
    step_num: int = PathParam(description="步骤编号 1-12"),
    file_key: str = PathParam(description="文件在存储中的 key"),
    user: User = Depends(get_current_user),
):
    proj = await _get_proj(project_id, user)

    c = next((c for c in proj.step_cache if c.step == step_num), None)
    if not c:
        raise HTTPException(404, "Step not found")
    known_keys = {f.key for f in c.outputs}
    if c.log_key:
        known_keys.add(c.log_key)

    if proj.current_run_id:
        run = await PipelineRun.get(proj.current_run_id)
        if run:
            ss = next((s for s in run.step_states if s.step == step_num), None)
            if ss:
                known_keys.update(f.key for f in ss.outputs)
                if ss.log_key:
                    known_keys.add(ss.log_key)

    if file_key not in known_keys:
        raise HTTPException(403, "File not associated with this step")

    try:
        storage = get_storage()
    except (StorageNotConfiguredError, NotImplementedError) as exc:
        raise HTTPException(503, str(exc)) from None
    try:
        return await serve_storage_file(storage, file_key, filename=Path(file_key).name)
    except PermissionError:
        raise HTTPException(403, "Access denied") from None


# ── Param recommendations ─────────────────────────────────────────────────────

@router.get(
    "/{project_id}/steps/{step_num}/recommend",
    summary="获取步骤参数推荐值",
    response_description="基于解析统计的推荐参数",
    response_model=StepParamRecommendOut,
)
async def recommend_params(
    project_id: str = PathParam(description="项目 ID"),
    step_num: int = PathParam(description="步骤编号 1-12"),
    user: User = Depends(get_current_user),
):
    await _get_proj(project_id, user)

    if step_num != 2 or not settings.local_storage_root:
        return {"recommendations": {}, "source": "none"}

    sr = Path(settings.local_storage_root).resolve()
    p = (sr / "projects" / project_id / "results" / "parse_stats.json").resolve()
    if not p.is_relative_to(sr) or not p.exists():
        return {"recommendations": {}, "source": "none"}

    try:
        stats = json.loads(p.read_text(encoding="utf-8"))
        recs: dict = {}
        if "nFeature_median" in stats:
            med = stats["nFeature_median"]
            mad = stats.get("nFeature_mad", med * 0.3)
            recs["min_genes"] = max(200, int(med - 3 * mad))
            recs["max_genes"] = int(med + 5 * mad)
        if "pct_mt_q95" in stats:
            recs["max_mt_pct"] = round(min(stats["pct_mt_q95"] * 1.2, 50), 1)
        return {"recommendations": recs, "source": p.name}
    except Exception:
        return {"recommendations": {}, "source": "error"}
