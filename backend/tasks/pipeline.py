"""
Celery 任务：
  pipeline_run  — 全流程串行执行（从第一个非 done 步开始）
  step_run      — 单步执行（支持单独重跑）
"""
import json
import os
import asyncio
from datetime import datetime, timezone
from pathlib import Path
from celery import Task
from motor.motor_asyncio import AsyncIOMotorClient
from beanie import init_beanie, PydanticObjectId
from redis import Redis
from config import settings
from models.project import (
    Project, PipelineStep, FileRef,
    STEP_DEFINITIONS, STEP_DEFAULT_PARAMS,
)
from models import ALL_MODELS
from tasks.celery_app import celery_app

import subprocess

R_SCRIPTS_DIR = Path(os.environ.get("R_SCRIPTS_DIR", "")) or \
                Path(__file__).parent.parent.parent / "r_scripts"

# ── Redis 进度发布 ────────────────────────────────────────────────────────────

def _pub(redis: Redis, project_id: str, step: int, step_name: str,
         status: str, pct: int, message: str):
    redis.publish(f"progress:{project_id}", json.dumps({
        "project_id": project_id,
        "step": step, "step_name": step_name,
        "status": status, "progress_pct": pct,
        "message": message,
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }))

# ── MongoDB 帮助函数 ──────────────────────────────────────────────────────────

async def _get_proj(project_id: str) -> tuple[AsyncIOMotorClient, Project]:
    mongo = AsyncIOMotorClient(settings.mongo_uri)
    await init_beanie(database=mongo[settings.mongo_db], document_models=ALL_MODELS)
    proj = await Project.get(PydanticObjectId(project_id))
    return mongo, proj

async def _save_and_close(mongo, proj):
    await proj.save()
    mongo.close()

# ── 扫描输出文件，构建 FileRef 列表 ──────────────────────────────────────────

def _scan_outputs(project_id: str, step_num: int) -> list[FileRef]:
    """扫描该步骤产出目录，返回 FileRef 列表。"""
    refs: list[FileRef] = []
    if not settings.local_storage_root:
        return refs

    storage_root = Path(settings.local_storage_root)
    step_prefix = f"step{step_num:02d}_"

    for sub in ("results", "figures", "tables"):
        dir_path = storage_root / "projects" / project_id / sub
        if not dir_path.exists():
            continue
        for f in dir_path.iterdir():
            if not f.is_file():
                continue
            # 属于本步的文件：文件名以 stepNN_ 开头，或在 results/ 下的 .rds
            is_step_file = f.name.startswith(step_prefix)
            is_rds = sub == "results" and f.suffix.lower() == ".rds" and \
                     (f"step{step_num:02d}" in f.name or f"0{step_num}_" in f.name or f"_{step_num}." in f.name)
            if is_step_file or is_rds:
                ext = f.suffix.lower().lstrip(".")
                ftype = {"rds": "rds", "png": "png", "pdf": "pdf",
                         "csv": "csv", "tsv": "csv", "html": "html"}.get(ext, "other")
                refs.append(FileRef(
                    key=str(f.relative_to(storage_root)),
                    filename=f.name,
                    size_bytes=f.stat().st_size,
                    file_type=ftype,
                ))

    # 总是尝试捞 stepN_seurat.rds（通用命名）
    for name_candidate in [f"step{step_num:02d}_seurat.rds", f"step{step_num}_seurat.rds"]:
        p = storage_root / "projects" / project_id / "results" / name_candidate
        if p.exists() and not any(r.filename == name_candidate for r in refs):
            refs.append(FileRef(
                key=str(p.relative_to(storage_root)),
                filename=name_candidate,
                size_bytes=p.stat().st_size,
                file_type="rds",
            ))
    return refs

def _prev_rds(project_id: str, step_num: int) -> list[FileRef]:
    """找上一步产出的 RDS 文件，作为本步 inputs。"""
    if not settings.local_storage_root or step_num <= 1:
        return []
    storage_root = Path(settings.local_storage_root)
    results_dir = storage_root / "projects" / project_id / "results"
    candidates = []
    for n in range(step_num - 1, 0, -1):
        prefix = f"step{n:02d}_"
        if results_dir.exists():
            for f in results_dir.glob(f"{prefix}*.rds"):
                candidates.append(FileRef(
                    key=str(f.relative_to(storage_root)),
                    filename=f.name,
                    size_bytes=f.stat().st_size,
                    file_type="rds",
                ))
        if candidates:
            break
    return candidates

# ── 核心：执行单个 R 脚本 ─────────────────────────────────────────────────────

def _run_r(script_name: str, project_id: str, params: dict) -> tuple[bool, str, str]:
    """
    返回 (ok, stdout+stderr 组合, error_log_path)
    出错时将完整日志写入 error log 文件。
    """
    script_path = R_SCRIPTS_DIR / script_name
    if not script_path.exists():
        return False, f"Script not found: {script_path}", ""

    cmd = ["Rscript", str(script_path),
           "--project_id", project_id,
           "--params", json.dumps(params)]
    env = {**os.environ, "R_SCRIPTS_DIR": str(R_SCRIPTS_DIR)}

    result = subprocess.run(
        cmd, capture_output=True, text=True, timeout=7200,
        cwd=str(R_SCRIPTS_DIR), env=env,
    )
    combined = (result.stdout + "\n" + result.stderr).strip()

    if result.returncode != 0:
        # 写完整日志到文件
        log_path = ""
        if settings.local_storage_root:
            log_dir = Path(settings.local_storage_root) / "projects" / project_id / "logs"
            log_dir.mkdir(parents=True, exist_ok=True)
            log_file = log_dir / f"{script_name}.log"
            log_file.write_text(combined, encoding="utf-8")
            log_path = str(log_file.relative_to(Path(settings.local_storage_root)))
        return False, combined[-3000:], log_path

    return True, combined, ""

# ── 更新单步 DB 状态 ──────────────────────────────────────────────────────────

async def _update_step(project_id: str, step_num: int, **kwargs):
    """原子更新步骤字段，避免 Beanie 全量覆写冲突。"""
    mongo, proj = await _get_proj(project_id)
    step = next((s for s in proj.steps if s.step == step_num), None)
    if step:
        for k, v in kwargs.items():
            setattr(step, k, v)
    await _save_and_close(mongo, proj)

# ── 单步 Celery 任务 ──────────────────────────────────────────────────────────

@celery_app.task(bind=True, name="tasks.pipeline.step_run", max_retries=0)
def step_run(self: Task, project_id: str, step_num: int):
    redis = Redis.from_url(settings.redis_url)
    loop = asyncio.new_event_loop()

    # 找到步骤定义
    step_def = next((s for s in STEP_DEFINITIONS if s[0] == step_num), None)
    if not step_def:
        loop.close(); redis.close()
        return
    _, step_name, script = step_def

    try:
        # 标记为 running，并记录 task ownership 以便多 pod 下精准清扫僵尸状态
        now = datetime.now(timezone.utc)
        loop.run_until_complete(_update_step(
            project_id, step_num,
            status="running", started_at=now, stale=False,
            run_count=_get_run_count(loop, project_id, step_num) + 1,
            celery_task_id=self.request.id or "",
            worker_hostname=self.request.hostname or "",
        ))
        _pub(redis, project_id, step_num, step_name, "running", 0, f"Starting {step_name}...")

        # 合并参数
        params = loop.run_until_complete(_get_merged_params(project_id, step_num))
        prev_inputs = _prev_rds(project_id, step_num)

        ok, output, log_path = _run_r(script, project_id, params)

        if ok:
            outputs = _scan_outputs(project_id, step_num)
            loop.run_until_complete(_update_step(
                project_id, step_num,
                status="done",
                finished_at=datetime.now(timezone.utc),
                outputs=outputs,
                inputs=prev_inputs,
                error_message="",
                error_log_key="",
            ))
            _pub(redis, project_id, step_num, step_name, "done", 100, f"{step_name} 完成")
            # 下一步设为 ready
            loop.run_until_complete(_set_next_ready(project_id, step_num))
        else:
            loop.run_until_complete(_update_step(
                project_id, step_num,
                status="failed",
                finished_at=datetime.now(timezone.utc),
                inputs=prev_inputs,
                error_message=output[-500:],
                error_log_key=log_path,
            ))
            _pub(redis, project_id, step_num, step_name, "failed", 0, output[-200:])
            loop.run_until_complete(_mark_project_status(project_id, "failed", output[:1000]))

    finally:
        loop.close()
        redis.close()

def _get_run_count(loop, project_id: str, step_num: int) -> int:
    async def _inner():
        mongo, proj = await _get_proj(project_id)
        step = next((s for s in proj.steps if s.step == step_num), None)
        cnt = step.run_count if step else 0
        mongo.close()
        return cnt
    return loop.run_until_complete(_inner())

async def _get_merged_params(project_id: str, step_num: int) -> dict:
    mongo, proj = await _get_proj(project_id)
    defaults = dict(STEP_DEFAULT_PARAMS.get(step_num, {}))
    defaults.update(proj.global_params)
    step = next((s for s in proj.steps if s.step == step_num), None)
    if step:
        defaults.update(step.params)
    if proj.grouping:
        g = proj.grouping.model_dump()
        all_samples = g.get("samples", [])
        g["samples"] = [s for s in all_samples if s.get("group")]
        g["excluded_samples"] = [s for s in all_samples if not s.get("group")]
        defaults["grouping"] = g
    if step_num == 12 and not defaults.get("title"):
        defaults["title"] = proj.name
    mongo.close()
    return defaults

async def _set_next_ready(project_id: str, done_step: int):
    mongo, proj = await _get_proj(project_id)
    next_step = next((s for s in proj.steps if s.step == done_step + 1), None)
    if next_step and next_step.status in ("pending",):
        next_step.status = "ready"
    await _save_and_close(mongo, proj)

async def _mark_project_status(project_id: str, status: str, error: str = ""):
    mongo, proj = await _get_proj(project_id)
    proj.status = status
    if error:
        proj.error_message = error
    if status == "completed":
        proj.completed_at = datetime.now(timezone.utc)
        proj.result_url = f"projects/{project_id}/report/index.html"
    await _save_and_close(mongo, proj)

# ── 全流程 Celery 任务 ────────────────────────────────────────────────────────

@celery_app.task(bind=True, name="tasks.pipeline.pipeline_run", max_retries=0)
def pipeline_run(self: Task, project_id: str):
    redis = Redis.from_url(settings.redis_url)
    loop = asyncio.new_event_loop()

    try:
        # 确保步骤已初始化
        loop.run_until_complete(_ensure_steps_init(project_id))

        for step_num, step_name, script in STEP_DEFINITIONS:
            # 跳过已完成且非 stale 的步骤
            status, stale = loop.run_until_complete(_get_step_status(project_id, step_num))
            if status == "done" and not stale:
                _pub(redis, project_id, step_num, step_name, "done", 100, f"{step_name} 已完成，跳过")
                continue
            if status == "skipped":
                continue

            # 标记 running，并记录 task ownership 以便多 pod 下精准清扫
            now = datetime.now(timezone.utc)
            rc = _get_run_count(loop, project_id, step_num)
            loop.run_until_complete(_update_step(
                project_id, step_num,
                status="running", started_at=now, stale=False, run_count=rc + 1,
                celery_task_id=self.request.id or "",
                worker_hostname=self.request.hostname or "",
            ))
            _pub(redis, project_id, step_num, step_name, "running", 0, f"Starting {step_name}...")

            params = loop.run_until_complete(_get_merged_params(project_id, step_num))
            prev_inputs = _prev_rds(project_id, step_num)
            ok, output, log_path = _run_r(script, project_id, params)

            if ok:
                outputs = _scan_outputs(project_id, step_num)
                loop.run_until_complete(_update_step(
                    project_id, step_num,
                    status="done",
                    finished_at=datetime.now(timezone.utc),
                    outputs=outputs, inputs=prev_inputs,
                    error_message="", error_log_key="",
                ))
                _pub(redis, project_id, step_num, step_name, "done", 100, f"{step_name} 完成")
            else:
                loop.run_until_complete(_update_step(
                    project_id, step_num,
                    status="failed",
                    finished_at=datetime.now(timezone.utc),
                    inputs=prev_inputs,
                    error_message=output[-500:],
                    error_log_key=log_path,
                ))
                _pub(redis, project_id, step_num, step_name, "failed", 0, output[-200:])
                loop.run_until_complete(_mark_project_status(project_id, "failed", output[:1000]))
                return

        loop.run_until_complete(_mark_project_status(project_id, "completed"))

    finally:
        loop.close()
        redis.close()

async def _ensure_steps_init(project_id: str):
    mongo, proj = await _get_proj(project_id)
    if not proj.steps:
        proj.init_steps()
    proj.status = "running"
    await _save_and_close(mongo, proj)

async def _get_step_status(project_id: str, step_num: int) -> tuple[str, bool]:
    mongo, proj = await _get_proj(project_id)
    step = next((s for s in proj.steps if s.step == step_num), None)
    result = (step.status if step else "pending", step.stale if step else False)
    mongo.close()
    return result
