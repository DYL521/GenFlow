# backend/api/runs.py
"""
Runs API — one PipelineRun document per execution.

POST   /api/projects/{id}/runs          → create run (full or step)
GET    /api/projects/{id}/runs          → list runs for project
GET    /api/projects/{id}/runs/current  → latest active run
DELETE /api/projects/{id}/runs/{run_id} → cancel
POST   /api/projects/{id}/runs/{run_id}/reset → force-clear zombie
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import List

from beanie import PydanticObjectId
from fastapi import APIRouter, Body, Depends, HTTPException, Path, Query

from api.project_common import active_run as _active_run
from api.project_common import get_owned_project as _get_proj
from config import settings
from models.project import STEP_DEFINITIONS, Project
from models.run import PipelineRun, StepState
from models.user import User
from schemas.runs import (
    CurrentRunOut,
    RunCancelOut,
    RunIn,
    RunListOut,
    RunOut,
    RunResetOut,
)
from services.jwt_service import get_current_user

router = APIRouter()

ZOMBIE_HEARTBEAT_THRESHOLD_S = 120


# ── Helpers ──────────────────────────────────────────────────────────────────


def _aware(dt):
    """Mongo round-trips datetimes as tz-naive UTC; re-attach tzinfo so the
    frontend doesn't misread them as local time (causing an 8h elapsed skew)."""
    if dt is not None and dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def _run_out(run: PipelineRun) -> dict:
    now = datetime.now(timezone.utc)
    hb = _aware(run.heartbeat_at)
    started = _aware(run.started_at)
    ended = _aware(run.ended_at)
    age_s = (now - hb).total_seconds()
    return {
        "id": str(run.id),
        "run_number": run.run_number,
        "run_type": run.run_type,
        "triggered_step": run.triggered_step,
        "force": run.force,
        "status": run.status,
        "started_at": started.isoformat(),
        "ended_at": ended.isoformat() if ended else None,
        "heartbeat_at": hb.isoformat(),
        "is_zombie": run.status == "running" and age_s > ZOMBIE_HEARTBEAT_THRESHOLD_S,
        "failed_at_step": run.failed_at_step,
        "error_summary": run.error_summary,
        "step_states": [
            {
                "step": ss.step,
                "name": ss.name,
                "status": ss.status,
                "skipped_reason": ss.skipped_reason,
                "started_at": _aware(ss.started_at).isoformat() if ss.started_at else None,
                "finished_at": _aware(ss.finished_at).isoformat() if ss.finished_at else None,
                "duration_seconds": ss.duration_seconds,
                "error_message": ss.error_message,
                "outputs": [o.model_dump() if hasattr(o, "model_dump") else o for o in ss.outputs],
            }
            for ss in run.step_states
        ],
    }


def _default_step_states(proj: Project) -> List[StepState]:
    """Build initial StepState list from project step_cache names."""
    cache_map = {c.step: c.name for c in proj.step_cache}
    return [
        StepState(
            step=num,
            name=cache_map.get(num, name),
            status="pending",
            params_snapshot=proj.get_step_params(num),
        )
        for num, name, _ in STEP_DEFINITIONS
    ]


def get_downstream_steps(step_num: int) -> list[int]:
    """Return steps that depend on ``step_num``.

    Steps 1–6 form a linear backbone; once Step 6 annotation is complete,
    Steps 7 (CellChat), 8 (DEG/enrichment), and 9–11 (subtypes) are mutually
    independent and only feed into Step 12 (report generation).
    """
    if step_num <= 6:
        return list(range(step_num + 1, 13))
    if step_num in (7, 8, 9, 10, 11):
        return [12]
    return []


# ── POST /runs — create a run ────────────────────────────────────────────────

@router.post(
    "/{project_id}/runs",
    summary="创建流水线运行",
    response_description="运行已排队",
    response_model=RunOut,
)
async def create_run(
    project_id: str = Path(description="项目 ID"),
    body: RunIn = Body(description="运行配置"),
    user: User = Depends(get_current_user),
):
    proj = await _get_proj(project_id, user)

    # Guard: no active run
    active = await _active_run(project_id)
    if active:
        raise HTTPException(400, "流水线正在运行中，请等待完成或取消后再试")

    # Guard: per-user concurrent active runs cap
    max_concurrent = int(getattr(settings, "max_concurrent_runs_per_user", 0) or 0)
    if max_concurrent > 0:
        user_projects = await Project.find(Project.user_id == user.id).to_list()
        user_pids = [p.id for p in user_projects]
        if user_pids:
            active_user_runs = await PipelineRun.find(
                {"project_id": {"$in": user_pids}, "status": {"$in": ["queued", "running"]}}
            ).count()
            if active_user_runs >= max_concurrent:
                raise HTTPException(
                    429,
                    f"当前已有 {active_user_runs} 个分析任务运行中（单账号并发上限 {max_concurrent}），请等待完成后再启动新任务",
                )

    # Guard: no step currently running (step_cache check)
    if any(c.status == "running" for c in proj.step_cache):
        raise HTTPException(400, "有步骤正在单独运行，请等待完成")

    # Guard: grouping + files
    if not proj.grouping or not proj.grouping.samples:
        raise HTTPException(400, "请先完成样本分组配置")
    active_samples = [s for s in proj.grouping.samples if s.group]
    if not active_samples:
        raise HTTPException(400, "至少需要一个已分配分组的样本")
    missing = [s.name for s in active_samples if not s.oss_prefix]
    if missing:
        raise HTTPException(400, f"以下样本缺少数据文件，请重新上传：{', '.join(missing)}")

    # Guard: step-run specific
    if body.run_type == "step":
        if not body.step:
            raise HTTPException(400, "单步运行需要指定 step 字段")
        cache = next((c for c in proj.step_cache if c.step == body.step), None)
        if not cache:
            raise HTTPException(404, f"步骤 {body.step} 不存在")
        runnable = (
            cache.stale
            or cache.status in ("ready", "failed", "done")
            or (body.step == 1 and cache.status in ("pending", "ready"))
        )
        if not runnable and not body.force:
            raise HTTPException(400, f"步骤 {body.step} 当前状态 ({cache.status}) 不可运行")

    # Smart stale propagation (before run starts): only mark true downstream steps
    if body.run_type == "step" and body.step:
        downstream = set(get_downstream_steps(body.step))
        stale_changed = False
        for c in proj.step_cache:
            if c.step in downstream and c.status in ("done", "stale"):
                c.status = "stale"
                c.stale = True
                stale_changed = True
        if stale_changed:
            proj.updated_at = datetime.now(timezone.utc)
            await proj.save()

    # Run number
    run_count = await PipelineRun.find({"project_id": proj.id}).count()
    now = datetime.now(timezone.utc)

    # Create PipelineRun
    run = PipelineRun(
        project_id=proj.id,
        run_number=run_count + 1,
        run_type=body.run_type,
        triggered_step=body.step,
        force=body.force,
        status="running",
        started_at=now,
        heartbeat_at=now,
        triggered_by=user.id,
        step_states=_default_step_states(proj),
    )
    await run.insert()

    proj.current_run_id = run.id
    proj.updated_at = now
    await proj.save()

    # Dispatch Prefect flow run
    from prefect.client.orchestration import get_client as _get_prefect_client

    deployment_name = (
        "pipeline-flow/pipeline-run" if body.run_type == "full"
        else "step-flow/step-run"
    )
    parameters = {"project_id": project_id, "run_id": str(run.id)}
    if body.run_type == "step":
        parameters["step_num"] = body.step

    try:
        async with _get_prefect_client() as prefect_client:
            deployment = await prefect_client.read_deployment_by_name(deployment_name)
            flow_run = await prefect_client.create_flow_run_from_deployment(
                deployment.id,
                parameters=parameters,
            )
        prefect_flow_run_id = str(flow_run.id)
    except Exception as exc:
        # Roll back the PipelineRun if Prefect is unreachable
        await run.delete()
        proj.current_run_id = None
        await proj.save()
        raise HTTPException(503, f"Prefect unavailable — could not queue run: {exc}") from exc

    col = PipelineRun.get_motor_collection()
    await col.update_one(
        {"_id": run.id},
        {"$set": {"prefect_flow_run_id": prefect_flow_run_id}},
    )

    return _run_out(run)


# ── GET /runs — list runs ─────────────────────────────────────────────────────

@router.get(
    "/{project_id}/runs",
    summary="列出项目运行记录",
    response_description="运行记录列表",
    response_model=RunListOut,
)
async def list_runs(
    project_id: str = Path(description="项目 ID"),
    limit: int = Query(default=20, description="返回条数上限"),
    user: User = Depends(get_current_user),
):
    await _get_proj(project_id, user)
    runs = await PipelineRun.find(
        {"project_id": PydanticObjectId(project_id)}
    ).sort(-PipelineRun.run_number).limit(limit).to_list()
    return {"runs": [_run_out(r) for r in runs]}


# ── GET /runs/current — latest active run ────────────────────────────────────

@router.get(
    "/{project_id}/runs/current",
    summary="获取当前运行",
    response_description="当前运行记录，可能为空",
    response_model=CurrentRunOut,
)
async def get_current_run(
    project_id: str = Path(description="项目 ID"),
    user: User = Depends(get_current_user),
):
    proj = await _get_proj(project_id, user)
    if not proj.current_run_id:
        return {"run": None}
    run = await PipelineRun.get(proj.current_run_id)
    if not run:
        return {"run": None}
    return {"run": _run_out(run)}


# ── DELETE /runs/{run_id} — cancel ───────────────────────────────────────────

@router.delete(
    "/{project_id}/runs/{run_id}",
    summary="取消运行中的任务",
    response_description="取消结果",
    response_model=RunCancelOut,
)
async def cancel_run(
    project_id: str = Path(description="项目 ID"),
    run_id: str = Path(description="运行 ID"),
    user: User = Depends(get_current_user),
):
    proj = await _get_proj(project_id, user)
    run = await PipelineRun.get(PydanticObjectId(run_id))
    if not run or run.project_id != proj.id:
        raise HTTPException(404, "Run not found")
    if run.status != "running":
        raise HTTPException(400, "只能取消正在运行的任务")

    if run.prefect_flow_run_id:
        try:
            import uuid as _uuid

            from prefect.client.orchestration import get_client as _get_prefect_client
            async with _get_prefect_client() as prefect_client:
                await prefect_client.cancel_flow_run(
                    flow_run_id=_uuid.UUID(run.prefect_flow_run_id)
                )
        except Exception:
            pass  # best-effort; state hook will clean up if worker is dead

    now = datetime.now(timezone.utc)
    run.status = "cancelled"
    run.ended_at = now
    await run.save()

    changed = False
    for c in proj.step_cache:
        if c.status == "running":
            c.status = "failed"
            c.error_message = "已取消"
            c.last_finished_at = now
            changed = True
    if changed:
        proj.updated_at = now
        await proj.save()

    return {"status": "cancelled", "run_id": run_id}


# ── POST /runs/{run_id}/reset — zombie reset ──────────────────────────────────

@router.post(
    "/{project_id}/runs/{run_id}/reset",
    summary="强制重置僵尸任务",
    response_description="重置结果",
    response_model=RunResetOut,
)
async def reset_zombie_run(
    project_id: str = Path(description="项目 ID"),
    run_id: str = Path(description="运行 ID"),
    user: User = Depends(get_current_user),
):
    proj = await _get_proj(project_id, user)
    run = await PipelineRun.get(PydanticObjectId(run_id))
    if not run or run.project_id != proj.id:
        raise HTTPException(404, "Run not found")
    if run.status != "running":
        raise HTTPException(400, "只能重置运行中的任务")

    age_s = (datetime.now(timezone.utc) - _aware(run.heartbeat_at)).total_seconds()
    if age_s < ZOMBIE_HEARTBEAT_THRESHOLD_S:
        raise HTTPException(400, f"任务心跳正常（{int(age_s)}s 前），不满足僵尸条件（需 >{ZOMBIE_HEARTBEAT_THRESHOLD_S}s）")

    now = datetime.now(timezone.utc)
    run.status = "failed"
    run.ended_at = now
    run.error_summary = "强制重置（任务心跳超时）"
    await run.save()

    for c in proj.step_cache:
        if c.status == "running":
            c.status = "failed"
            c.error_message = "任务心跳超时，已强制重置"
            c.last_finished_at = now
    proj.updated_at = now
    await proj.save()

    return {"status": "reset", "run_id": run_id}
