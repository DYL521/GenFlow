"""
步骤级流水线管理 API
- 列出/查看步骤
- 更新单步参数
- 运行单步 / 运行全流程
- 下载输出文件 / 错误日志
"""
import os
from pathlib import Path
from typing import List, Optional
from fastapi import APIRouter, HTTPException, Depends
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel
from beanie import PydanticObjectId

from models.project import Project, PipelineStep, STEP_PARAM_SCHEMA, STEP_DEFAULT_PARAMS
from models.user import User
from services.jwt_service import get_current_user
from config import settings

router = APIRouter()

# ── 响应结构 ────────────────────────────────────────────────────────────────

class StepOut(BaseModel):
    step: int
    name: str
    status: str
    params: dict
    inputs: list
    outputs: list
    error_message: str
    error_log_key: str
    started_at: Optional[str]
    finished_at: Optional[str]
    run_count: int
    stale: bool
    param_schema: list      # 前端渲染用
    duration_seconds: Optional[float]

def _step_out(s: PipelineStep) -> dict:
    duration = None
    if s.started_at and s.finished_at:
        duration = (s.finished_at - s.started_at).total_seconds()
    return {
        "step": s.step,
        "name": s.name,
        "status": s.status,
        "params": s.params,
        "inputs": [f.model_dump() for f in s.inputs],
        "outputs": [f.model_dump() for f in s.outputs],
        "error_message": s.error_message,
        "error_log_key": s.error_log_key,
        "started_at": s.started_at.isoformat() if s.started_at else None,
        "finished_at": s.finished_at.isoformat() if s.finished_at else None,
        "run_count": s.run_count,
        "stale": s.stale,
        "param_schema": STEP_PARAM_SCHEMA.get(s.step, []),
        "duration_seconds": duration,
    }

async def _get_proj(project_id: str, user: User) -> Project:
    proj = await Project.get(PydanticObjectId(project_id))
    if not proj or proj.user_id != user.id:
        raise HTTPException(404, "Project not found")
    return proj

# ── 初始化步骤 ───────────────────────────────────────────────────────────────

@router.post("/{project_id}/steps/init")
async def init_steps(project_id: str, user: User = Depends(get_current_user)):
    """(重新)初始化所有步骤为 pending，保留已有参数。"""
    proj = await _get_proj(project_id, user)
    existing_params = {s.step: s.params for s in proj.steps}
    proj.init_steps()
    for s in proj.steps:
        if s.step in existing_params:
            s.params = existing_params[s.step]
    await proj.save()
    return {"steps": [_step_out(s) for s in proj.steps]}

# ── 列出 & 查看步骤 ──────────────────────────────────────────────────────────

@router.get("/{project_id}/steps")
async def list_steps(project_id: str, user: User = Depends(get_current_user)):
    proj = await _get_proj(project_id, user)
    if not proj.steps:
        proj.init_steps()
        await proj.save()
    return {"steps": [_step_out(s) for s in proj.steps]}

@router.get("/{project_id}/steps/{step_num}")
async def get_step(project_id: str, step_num: int, user: User = Depends(get_current_user)):
    proj = await _get_proj(project_id, user)
    step = next((s for s in proj.steps if s.step == step_num), None)
    if not step:
        raise HTTPException(404, "Step not found")
    return _step_out(step)

# ── 更新步骤参数 ─────────────────────────────────────────────────────────────

class ParamsIn(BaseModel):
    params: dict

@router.patch("/{project_id}/steps/{step_num}/params")
async def update_step_params(
    project_id: str, step_num: int,
    body: ParamsIn,
    user: User = Depends(get_current_user)
):
    """Update params for a single step.

    Uses MongoDB array filters so that concurrent PATCHes against
    different steps don't clobber each other. The previous read-modify-
    write path saved the whole Project document, so 10 parallel requests
    (one per step, as 启动分析 fires) would each restore the other
    steps' params from their own stale snapshots — losing nine of every
    ten edits.
    """
    proj = await _get_proj(project_id, user)
    # Self-heal: legacy projects created before init_steps moved into
    # create_project may have an empty steps array. Initialise here so
    # the user's "启动分析" round-trip doesn't 404.
    if not proj.steps:
        proj.init_steps()
        await proj.save()
        proj = await _get_proj(project_id, user)
    step = next((s for s in proj.steps if s.step == step_num), None)
    if not step:
        raise HTTPException(404, "Step not found")
    if step.status == "running":
        raise HTTPException(400, "Cannot update params while step is running")

    # Atomic: set each provided key under the matching step's params dict.
    set_doc = {f"steps.$[elem].params.{k}": v for k, v in body.params.items()}
    if set_doc:
        collection = Project.get_motor_collection()
        await collection.update_one(
            {"_id": PydanticObjectId(project_id)},
            {"$set": set_doc},
            array_filters=[{"elem.step": step_num}],
        )

    # Re-read so the response reflects the merged state, not the stale snapshot.
    proj = await _get_proj(project_id, user)
    step = next((s for s in proj.steps if s.step == step_num), None)
    return _step_out(step)

# ── 重置步骤参数为默认值 ─────────────────────────────────────────────────────

@router.post("/{project_id}/steps/{step_num}/reset-params")
async def reset_step_params(
    project_id: str, step_num: int,
    user: User = Depends(get_current_user)
):
    proj = await _get_proj(project_id, user)
    step = next((s for s in proj.steps if s.step == step_num), None)
    if not step:
        raise HTTPException(404, "Step not found")
    step.params = dict(STEP_DEFAULT_PARAMS.get(step_num, {}))
    await proj.save()
    return _step_out(step)

# ── 运行单步 ─────────────────────────────────────────────────────────────────

class RunStepIn(BaseModel):
    force: bool = False  # True = 即使 done 也重跑（并标记下游 stale）

@router.post("/{project_id}/steps/{step_num}/run")
async def run_step(
    project_id: str, step_num: int,
    body: RunStepIn = RunStepIn(),
    user: User = Depends(get_current_user)
):
    from tasks.pipeline import step_run
    proj = await _get_proj(project_id, user)
    step = next((s for s in proj.steps if s.step == step_num), None)
    if not step:
        raise HTTPException(404, "Step not found")
    if step.status == "running":
        raise HTTPException(400, "Step is already running")
    if step.status not in ("ready", "failed", "done", "stale", "pending") and not body.force:
        raise HTTPException(400, f"Step is not runnable (status: {step.status})")
    # Block if another step is already running
    other_running = next((s for s in proj.steps if s.step != step_num and s.status == "running"), None)
    if other_running and not body.force:
        raise HTTPException(400, f"Step {other_running.step}（{other_running.name}）正在运行中，请等待完成后再启动新步骤")
    # Validate grouping exists before running any step
    if not proj.grouping or not proj.grouping.samples:
        raise HTTPException(400, "请先上传样本数据并完成分组配置后再运行此步骤")
    # Validate prerequisite step is done
    if step_num > 1 and not body.force:
        prev = next((s for s in proj.steps if s.step == step_num - 1), None)
        if prev and prev.status not in ("done", "skipped"):
            raise HTTPException(400, f"请先完成 Step {step_num - 1}（{prev.name}）再运行此步骤")

    # 将下游步骤标记为 stale
    if step.status == "done" or body.force:
        for s in proj.steps:
            if s.step > step_num and s.status == "done":
                s.stale = True

    proj.status = "running"
    await proj.save()
    step_run.apply_async(args=[project_id, step_num], queue="analysis")
    return {"status": "queued", "project_id": project_id, "step": step_num}

# ── 运行全流程（从第一个非 done 步开始）────────────────────────────────────

@router.post("/{project_id}/run")
async def run_pipeline(project_id: str, user: User = Depends(get_current_user)):
    from tasks.pipeline import pipeline_run
    proj = await _get_proj(project_id, user)
    if proj.status == "running":
        raise HTTPException(400, "Pipeline already running")
    if not proj.grouping or not proj.grouping.samples:
        raise HTTPException(400, "请先上传样本数据并完成分组配置后再运行分析")
    missing = [s.name for s in proj.grouping.samples if not s.oss_prefix]
    if missing:
        raise HTTPException(400, f"以下样本缺少数据文件，请重新上传：{', '.join(missing)}")
    if not proj.steps:
        proj.init_steps()
    proj.status = "running"
    await proj.save()
    pipeline_run.apply_async(args=[project_id], queue="analysis")
    return {"status": "queued", "project_id": project_id}

# ── 下载输出文件 / 错误日志 ──────────────────────────────────────────────────

@router.get("/{project_id}/steps/{step_num}/files/{file_key:path}")
async def download_step_file(
    project_id: str, step_num: int, file_key: str,
    user: User = Depends(get_current_user)
):
    proj = await _get_proj(project_id, user)
    step = next((s for s in proj.steps if s.step == step_num), None)
    if not step:
        raise HTTPException(404, "Step not found")

    # 验证 file_key 确实属于该步骤的已知文件
    known_keys = {f.key for f in step.outputs + step.inputs}
    if step.error_log_key:
        known_keys.add(step.error_log_key)
    if file_key not in known_keys:
        raise HTTPException(403, "File not associated with this step")

    if settings.local_storage_root:
        storage_root = Path(settings.local_storage_root).resolve()
        file_path = (storage_root / file_key).resolve()
        if not str(file_path).startswith(str(storage_root)):
            raise HTTPException(403, "Access denied")
        if not file_path.exists():
            raise HTTPException(404, "File not found")
        return FileResponse(str(file_path), filename=file_path.name)

    raise HTTPException(501, "OSS file download not implemented here")

# ── 参数推荐（基于 Step 1 parse_stats.json）──────────────────────────────────

@router.get("/{project_id}/steps/{step_num}/recommend")
async def recommend_params(
    project_id: str, step_num: int,
    user: User = Depends(get_current_user)
):
    """
    读取 Step 1 输出的 parse_stats.json，为指定步骤返回建议参数。
    当前支持 Step 2 (QC)。
    """
    import json as _json
    await _get_proj(project_id, user)  # auth check

    if step_num != 2:
        return {"recommendations": {}, "source": "none"}

    if not settings.local_storage_root:
        return {"recommendations": {}, "source": "none"}

    stats_path = Path(settings.local_storage_root) / "projects" / project_id / "results" / "parse_stats.json"
    if not stats_path.exists():
        return {"recommendations": {}, "source": "none"}

    try:
        stats = _json.loads(stats_path.read_text())
        recs: dict = {}

        # 基于分布的简单推荐逻辑
        if "nFeature_median" in stats:
            med = stats["nFeature_median"]
            mad = stats.get("nFeature_mad", med * 0.3)
            recs["min_genes"] = max(200, int(med - 3 * mad))
            recs["max_genes"] = int(med + 5 * mad)

        if "pct_mt_q95" in stats:
            recs["max_mt_pct"] = round(min(stats["pct_mt_q95"] * 1.2, 50), 1)

        return {"recommendations": recs, "source": str(stats_path.name)}
    except Exception:
        return {"recommendations": {}, "source": "error"}
