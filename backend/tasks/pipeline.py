# backend/tasks/pipeline.py
"""
Celery tasks:
  pipeline_run(project_id, run_id)  — full sequential pipeline
  step_run(project_id, run_id, step_num)  — single step
"""
import json
import os
import asyncio
import time
import threading
from datetime import datetime, timezone
from pathlib import Path
from celery import Task
from motor.motor_asyncio import AsyncIOMotorClient
from beanie import init_beanie, PydanticObjectId
from redis import Redis
from config import settings
from models.project import Project, StepCache, FileRef, STEP_DEFINITIONS, STEP_DEFAULT_PARAMS
from models.run import PipelineRun, StepState
from models import ALL_MODELS
from tasks.celery_app import celery_app

import subprocess

LOG_FLUSH_INTERVAL_S = 0.1
LOG_FLUSH_LINE_LIMIT = 50
LOG_FRAME_VERSION    = 1

R_SCRIPTS_DIR = Path(os.environ.get("R_SCRIPTS_DIR", "")) or \
                Path(__file__).parent.parent.parent / "r_scripts"

HEARTBEAT_INTERVAL_S = 30


# ── Redis pub ────────────────────────────────────────────────────────────────

def _pub(redis: Redis, project_id: str, step: int, step_name: str,
         status: str, pct: int, msg: str):
    redis.publish(f"progress:{project_id}", json.dumps({
        "project_id": project_id, "step": step, "step_name": step_name,
        "status": status, "progress_pct": pct, "message": msg,
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }))


# ── MongoDB helpers (each needs its own event loop in Celery) ────────────────

async def _open_beanie() -> AsyncIOMotorClient:
    client = AsyncIOMotorClient(settings.mongo_uri)
    await init_beanie(database=client[settings.mongo_db], document_models=ALL_MODELS)
    return client


async def _get_proj_and_run(project_id: str, run_id: str):
    proj = await Project.get(PydanticObjectId(project_id))
    run  = await PipelineRun.get(PydanticObjectId(run_id))
    return proj, run


async def _update_heartbeat(run_id: str):
    col = PipelineRun.get_motor_collection()
    await col.update_one(
        {"_id": PydanticObjectId(run_id)},
        {"$set": {"heartbeat_at": datetime.now(timezone.utc)}},
    )


async def _update_step_state(run_id: str, step_num: int, **kwargs):
    set_doc = {f"step_states.$[elem].{k}": v for k, v in kwargs.items()}
    col = PipelineRun.get_motor_collection()
    await col.update_one(
        {"_id": PydanticObjectId(run_id)},
        {"$set": set_doc},
        array_filters=[{"elem.step": step_num}],
    )


async def _update_step_cache(project_id: str, step_num: int, **kwargs):
    set_doc = {f"step_cache.$[elem].{k}": v for k, v in kwargs.items()}
    col = Project.get_motor_collection()
    await col.update_one(
        {"_id": PydanticObjectId(project_id)},
        {"$set": set_doc},
        array_filters=[{"elem.step": step_num}],
    )


async def _finish_run(run_id: str, status: str,
                      failed_at_step: int | None = None,
                      error_summary: str = ""):
    col = PipelineRun.get_motor_collection()
    update = {"status": status, "ended_at": datetime.now(timezone.utc)}
    if failed_at_step is not None:
        update["failed_at_step"] = failed_at_step
    if error_summary:
        update["error_summary"] = error_summary
    await col.update_one({"_id": PydanticObjectId(run_id)}, {"$set": update})


async def _set_project_result(project_id: str):
    result_url = f"projects/{project_id}/report/index.html"
    col = Project.get_motor_collection()
    await col.update_one(
        {"_id": PydanticObjectId(project_id)},
        {"$set": {"result_url": result_url, "updated_at": datetime.now(timezone.utc)}},
    )


async def _get_merged_params(project_id: str, run_id: str, step_num: int) -> dict:
    proj, run = await _get_proj_and_run(project_id, run_id)
    defaults = proj.get_step_params(step_num)
    if proj.grouping:
        g = proj.grouping.model_dump()
        all_s = g.get("samples", [])
        g["samples"] = [s for s in all_s if s.get("group")]
        g["excluded_samples"] = [s for s in all_s if not s.get("group")]
        defaults["grouping"] = g
    if step_num == 12 and not defaults.get("title"):
        defaults["title"] = proj.name
    return defaults


async def _get_run_count(project_id: str, step_num: int) -> int:
    proj = await Project.get(PydanticObjectId(project_id))
    c = next((c for c in (proj.step_cache or []) if c.step == step_num), None)
    return c.run_count if c else 0


# ── Log + output helpers (sync) ──────────────────────────────────────────────

def _step_log_dir(project_id: str, step_num: int) -> Path:
    return Path(settings.local_storage_root) / "projects" / project_id / "logs" / f"step{step_num:02d}"


def _run_r_streaming(
    script_name: str,
    project_id: str,
    step_num: int,
    params: dict,
    run_count: int,
    redis: Redis,
) -> tuple[bool, str, str]:
    script_path = R_SCRIPTS_DIR / script_name
    if not script_path.exists():
        return False, f"Script not found: {script_path}", ""
    if not settings.local_storage_root:
        return False, "local_storage_root not configured", ""

    log_dir = _step_log_dir(project_id, step_num)
    log_dir.mkdir(parents=True, exist_ok=True)
    run_log = log_dir / f"run_{run_count:03d}.log"
    latest_symlink = log_dir / "latest.log"

    try:
        if latest_symlink.is_symlink() or latest_symlink.exists():
            latest_symlink.unlink()
        latest_symlink.symlink_to(run_log.name)
    except OSError:
        pass

    started_at = datetime.now(timezone.utc).isoformat()
    log_fh = open(run_log, "w", encoding="utf-8", buffering=1)
    log_fh.write(f"=== Run #{run_count} started at {started_at} ===\n")
    log_fh.write(f"=== Script: {script_name} ===\n")

    cmd = ["stdbuf", "-oL", "-eL", "Rscript", str(script_path),
           "--project_id", project_id, "--params", json.dumps(params)]
    env = {**os.environ, "R_SCRIPTS_DIR": str(R_SCRIPTS_DIR)}

    try:
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                text=True, bufsize=1, cwd=str(R_SCRIPTS_DIR), env=env)
    except FileNotFoundError as e:
        log_fh.write(f"=== FAILED to spawn: {e} ===\n")
        log_fh.close()
        return False, f"Failed to spawn R: {e}", str(run_log.relative_to(Path(settings.local_storage_root)))

    batch_lock = threading.Lock()
    batch: list[dict] = []
    channel = f"logs:{project_id}:{step_num}"

    def reader(pipe, stream_name: str):
        try:
            for raw_line in pipe:
                line = raw_line.rstrip("\r\n")
                ts = time.time()
                tag = "E" if stream_name == "stderr" else "O"
                log_fh.write(f"{datetime.fromtimestamp(ts, timezone.utc).isoformat()} [{tag}] {line}\n")
                with batch_lock:
                    batch.append({"ts": ts, "stream": stream_name, "text": line})
        except Exception as e:
            log_fh.write(f"=== reader({stream_name}) crashed: {e} ===\n")

    t_out = threading.Thread(target=reader, args=(proc.stdout, "stdout"), daemon=True)
    t_err = threading.Thread(target=reader, args=(proc.stderr, "stderr"), daemon=True)
    t_out.start(); t_err.start()

    def flush():
        with batch_lock:
            if not batch:
                return
            to_send = batch[:]
            batch.clear()
        try:
            redis.publish(channel, json.dumps({
                "type": "log", "v": LOG_FRAME_VERSION,
                "project_id": project_id, "step": step_num, "lines": to_send,
            }))
        except Exception:
            pass

    while proc.poll() is None:
        time.sleep(LOG_FLUSH_INTERVAL_S)
        flush()

    t_out.join(timeout=2); t_err.join(timeout=2)
    flush()

    rc = proc.returncode if proc.returncode is not None else -1
    log_fh.write(f"=== Run #{run_count} finished at {datetime.now(timezone.utc).isoformat()} (rc={rc}) ===\n")
    log_fh.close()

    log_path_rel = str(run_log.relative_to(Path(settings.local_storage_root)))
    if rc != 0:
        try:
            tail = run_log.read_text(encoding="utf-8")[-3000:]
        except Exception:
            tail = f"(failed to read log: rc={rc})"
        return False, tail, log_path_rel

    return True, "", log_path_rel


def _scan_outputs(project_id: str, step_num: int) -> list[FileRef]:
    refs: list[FileRef] = []
    if not settings.local_storage_root:
        return refs
    sr = Path(settings.local_storage_root)
    prefix = f"step{step_num:02d}_"
    for sub in ("results", "figures", "tables"):
        d = sr / "projects" / project_id / sub
        if not d.exists():
            continue
        for f in d.iterdir():
            if not f.is_file():
                continue
            is_step = f.name.startswith(prefix)
            is_rds = sub == "results" and f.suffix.lower() == ".rds" and (
                f"step{step_num:02d}" in f.name or f"0{step_num}_" in f.name
            )
            if is_step or is_rds:
                ext = f.suffix.lower().lstrip(".")
                ftype = {"rds": "rds", "png": "png", "pdf": "pdf",
                         "csv": "csv", "tsv": "csv", "html": "html"}.get(ext, "other")
                refs.append(FileRef(key=str(f.relative_to(sr)),
                                    filename=f.name, size_bytes=f.stat().st_size,
                                    file_type=ftype))
    return refs


# ── Core: run one step (shared by both tasks) ─────────────────────────────────

def _execute_step(
    loop, redis, project_id: str, run_id: str,
    step_num: int, step_name: str, script: str,
    celery_task_id: str, worker_hostname: str,
) -> bool:
    """Run one R step, update PipelineRun + step_cache. Returns True on success."""
    now = datetime.now(timezone.utc)
    run_count = loop.run_until_complete(_get_run_count(project_id, step_num)) + 1

    loop.run_until_complete(_update_step_state(run_id, step_num,
        status="running", started_at=now,
        celery_task_id=celery_task_id, worker_hostname=worker_hostname))
    loop.run_until_complete(_update_step_cache(project_id, step_num,
        status="running", last_started_at=now, run_count=run_count))
    _pub(redis, project_id, step_num, step_name, "running", 0, f"Starting {step_name}...")

    params = loop.run_until_complete(_get_merged_params(project_id, run_id, step_num))
    ok, output, log_key = _run_r_streaming(script, project_id, step_num, params, run_count, redis)
    finished = datetime.now(timezone.utc)

    if ok:
        outputs = _scan_outputs(project_id, step_num)
        loop.run_until_complete(_update_step_state(run_id, step_num,
            status="done", finished_at=finished,
            outputs=[o.model_dump() for o in outputs], log_key=log_key))
        loop.run_until_complete(_update_step_cache(project_id, step_num,
            status="done", stale=False, outputs=[o.model_dump() for o in outputs],
            last_finished_at=finished, last_run_id=run_id,
            error_message="", log_key=log_key))
        _pub(redis, project_id, step_num, step_name, "done", 100, f"{step_name} 完成")
    else:
        loop.run_until_complete(_update_step_state(run_id, step_num,
            status="failed", finished_at=finished,
            error_message=output[-500:], log_key=log_key))
        loop.run_until_complete(_update_step_cache(project_id, step_num,
            status="failed", last_finished_at=finished,
            error_message=output[-500:], log_key=log_key))
        _pub(redis, project_id, step_num, step_name, "failed", 0, output[-200:])

    return ok


# ── Heartbeat helper ─────────────────────────────────────────────────────────

def _start_heartbeat(run_id: str) -> threading.Event:
    """Start a background thread that updates heartbeat_at every 30s."""
    stop = threading.Event()

    def _hb():
        while not stop.wait(HEARTBEAT_INTERVAL_S):
            loop2 = asyncio.new_event_loop()
            try:
                client = AsyncIOMotorClient(settings.mongo_uri)
                loop2.run_until_complete(init_beanie(
                    database=client[settings.mongo_db], document_models=ALL_MODELS))
                loop2.run_until_complete(_update_heartbeat(run_id))
                client.close()
            except Exception:
                pass
            finally:
                loop2.close()

    t = threading.Thread(target=_hb, daemon=True, name=f"hb-{run_id[:8]}")
    t.start()
    return stop


# ── pipeline_run Celery task ──────────────────────────────────────────────────

@celery_app.task(bind=True, name="tasks.pipeline.pipeline_run", max_retries=0)
def pipeline_run(self: Task, project_id: str, run_id: str):
    redis = Redis.from_url(settings.redis_url)
    loop  = asyncio.new_event_loop()
    hb_stop = _start_heartbeat(run_id)

    try:
        client = loop.run_until_complete(_open_beanie())

        col = PipelineRun.get_motor_collection()
        loop.run_until_complete(col.update_one(
            {"_id": PydanticObjectId(run_id)},
            {"$set": {"worker_hostname": self.request.hostname or "",
                      "celery_task_id": self.request.id or ""}},
        ))

        for step_num, step_name, script in STEP_DEFINITIONS:
            proj = loop.run_until_complete(Project.get(PydanticObjectId(project_id)))
            cache = next((c for c in (proj.step_cache or []) if c.step == step_num), None)

            if cache and cache.status == "done" and not cache.stale:
                loop.run_until_complete(_update_step_state(run_id, step_num,
                    status="skipped", skipped_reason="already_done"))
                _pub(redis, project_id, step_num, step_name, "done", 100, f"{step_name} 已完成，跳过")
                continue

            ok = _execute_step(
                loop, redis, project_id, run_id,
                step_num, step_name, script,
                self.request.id or "", self.request.hostname or "",
            )
            if not ok:
                loop.run_until_complete(_finish_run(run_id, "failed",
                    failed_at_step=step_num, error_summary=f"Step {step_num} failed"))
                return

        loop.run_until_complete(_finish_run(run_id, "completed"))
        loop.run_until_complete(_set_project_result(project_id))

    finally:
        hb_stop.set()
        loop.close()
        redis.close()


# ── step_run Celery task ─────────────────────────────────────────────────────

@celery_app.task(bind=True, name="tasks.pipeline.step_run", max_retries=0)
def step_run(self: Task, project_id: str, run_id: str, step_num: int):
    redis  = Redis.from_url(settings.redis_url)
    loop   = asyncio.new_event_loop()
    hb_stop = _start_heartbeat(run_id)

    try:
        loop.run_until_complete(_open_beanie())

        step_def = next((s for s in STEP_DEFINITIONS if s[0] == step_num), None)
        if not step_def:
            loop.run_until_complete(_finish_run(run_id, "failed",
                error_summary=f"Unknown step {step_num}"))
            return
        _, step_name, script = step_def

        col = PipelineRun.get_motor_collection()
        loop.run_until_complete(col.update_one(
            {"_id": PydanticObjectId(run_id)},
            {"$set": {"worker_hostname": self.request.hostname or "",
                      "celery_task_id": self.request.id or ""}},
        ))

        ok = _execute_step(
            loop, redis, project_id, run_id,
            step_num, step_name, script,
            self.request.id or "", self.request.hostname or "",
        )
        if ok:
            proj = loop.run_until_complete(Project.get(PydanticObjectId(project_id)))
            next_cache = next((c for c in (proj.step_cache or []) if c.step == step_num + 1), None)
            if next_cache and next_cache.status == "pending":
                loop.run_until_complete(_update_step_cache(project_id, step_num + 1, status="ready"))
            loop.run_until_complete(_finish_run(run_id, "completed"))
        else:
            loop.run_until_complete(_finish_run(run_id, "failed",
                failed_at_step=step_num, error_summary=f"Step {step_num} failed"))

    finally:
        hb_stop.set()
        loop.close()
        redis.close()
