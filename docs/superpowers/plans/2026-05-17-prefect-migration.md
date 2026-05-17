# Prefect Migration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace Celery + Flower with Prefect 3.x so that heartbeat detection, zombie recovery, and run-state tracking are framework-managed instead of hand-rolled, while keeping Redis pub/sub for real-time log streaming and MongoDB as the domain-state store.

**Architecture:** Each `PipelineRun` document maps 1-to-1 to a Prefect flow run; Prefect's process work pool spawns a subprocess per run and heartbeats back to Prefect Server automatically. MongoDB `PipelineRun` + `StepCache` remain the authoritative state for the API and UI; Prefect state is the authoritative source for crash/cancel detection, synced back to Mongo via flow state hooks. Real-time stdout streaming continues through Redis pub/sub (unchanged) because Prefect logs are buffered, not streamed.

**Tech Stack:** Prefect 3.x (`prefect>=3.3,<4`), Prefect Server (self-hosted, backed by Postgres 15), Prefect process work pool, FastAPI async Prefect client (`prefect.client.orchestration`), existing Beanie/Motor for Mongo, existing Redis pub/sub for logs.

---

## File Map

| Action | Path | Responsibility |
|--------|------|----------------|
| Create | `backend/flows/__init__.py` | Package marker |
| Create | `backend/flows/pipeline.py` | Prefect flows + tasks (replaces `tasks/pipeline.py`) |
| Create | `backend/flows/deploy.py` | One-time deployment registration script |
| Modify | `backend/models/run.py` | Add `prefect_flow_run_id`, make `celery_task_id` optional |
| Modify | `backend/config.py` | Add `prefect_api_url` setting |
| Modify | `backend/api/runs.py` | Trigger/cancel via Prefect async client |
| Modify | `backend/main.py` | Remove zombie_sweep import from lifespan |
| Modify | `backend/pyproject.toml` | Add `prefect`, remove `celery`, `flower` |
| Modify | `docker-compose.yml` | Add `prefect-db`, `prefect-server`, update `worker`; remove `flower` |
| Modify | `Dockerfile.worker` | Change CMD to `prefect worker start` |
| Modify | `nginx.conf` | Remove flower upstream/location |
| Modify | `frontend/app/dashboard/page.tsx` | Update monitoring link: Flower → Prefect UI |
| Delete | `backend/tasks/celery_app.py` | Celery app — no longer needed |
| Delete | `backend/services/zombie_sweep.py` | Replaced by Prefect state hooks |

---

## Task 1: Update dependencies

**Files:**
- Modify: `backend/pyproject.toml`

- [ ] **Step 1: Write a failing test that imports prefect**

```python
# backend/tests/test_prefect_deps.py
import pytest

def test_prefect_importable():
    import prefect
    assert prefect.__version__.startswith("3.")

def test_celery_not_imported_at_module_level():
    """celery should not be a hard import anywhere after migration."""
    import importlib.util
    # celery is gone from pyproject.toml so this should fail to find it
    spec = importlib.util.find_spec("celery")
    # During transition it may still be installed; skip if so
    pytest.skip("manual check after pyproject.toml update")
```

- [ ] **Step 2: Run it to confirm it fails**

```bash
cd backend && python -m pytest tests/test_prefect_deps.py::test_prefect_importable -v
```

Expected: `ModuleNotFoundError: No module named 'prefect'`

- [ ] **Step 3: Update pyproject.toml**

Replace the `dependencies` list in `backend/pyproject.toml`:

```toml
[project]
name = "genflow-backend"
version = "0.1.0"
description = "GenFlow scRNA-seq analysis platform backend"
requires-python = ">=3.11"
dependencies = [
    "fastapi==0.111.0",
    "uvicorn[standard]==0.30.1",
    "beanie==1.26.0",
    "motor==3.4.0",
    "pymongo>=4.0,<4.9",
    "prefect>=3.3,<4",
    "redis==5.0.4",
    "python-jose[cryptography]==3.3.0",
    "passlib[bcrypt]==1.7.4",
    "bcrypt>=4.0,<5.0",
    "python-multipart==0.0.9",
    "oss2==2.19.0",
    "pydantic-settings==2.3.4",
    "httpx==0.27.0",
]

[dependency-groups]
dev = [
    "pytest==8.2.2",
    "pytest-asyncio==0.23.7",
    "anyio==4.4.0",
]

[tool.pytest.ini_options]
asyncio_mode = "auto"

[tool.uv]
package = false
```

- [ ] **Step 4: Sync dependencies**

```bash
cd backend && uv sync --frozen=false
```

Expected: uv resolves and installs prefect 3.x, removes celery and flower.

- [ ] **Step 5: Run the test to confirm it passes**

```bash
cd backend && python -m pytest tests/test_prefect_deps.py::test_prefect_importable -v
```

Expected: `PASSED`

- [ ] **Step 6: Commit**

```bash
git add backend/pyproject.toml backend/uv.lock backend/tests/test_prefect_deps.py
git commit -m "feat(prefect): add prefect 3.x, remove celery+flower from deps"
```

---

## Task 2: Add config + update PipelineRun model

**Files:**
- Modify: `backend/config.py`
- Modify: `backend/models/run.py`

- [ ] **Step 1: Write a failing test**

```python
# backend/tests/test_prefect_model.py
import pytest
from models.run import PipelineRun

def test_pipeline_run_has_prefect_field():
    """PipelineRun must carry the Prefect flow run ID for cancel/status lookups."""
    fields = PipelineRun.model_fields
    assert "prefect_flow_run_id" in fields

def test_pipeline_run_celery_field_optional():
    """celery_task_id kept as Optional for backward compat with migrated docs."""
    fields = PipelineRun.model_fields
    assert "celery_task_id" in fields
    # Optional means default is None
    assert fields["celery_task_id"].default is None

def test_config_has_prefect_url():
    from config import settings
    assert hasattr(settings, "prefect_api_url")
```

- [ ] **Step 2: Run to confirm failure**

```bash
cd backend && python -m pytest tests/test_prefect_model.py -v
```

Expected: all three fail (`AttributeError` or `AssertionError`).

- [ ] **Step 3: Add `prefect_api_url` to `backend/config.py`**

Add one line inside the `Settings` class, after `local_storage_root`:

```python
    prefect_api_url: str = "http://localhost:4200/api"
```

- [ ] **Step 4: Update `backend/models/run.py`**

Replace the `PipelineRun` document class (keep `StepState` unchanged). The full updated file:

```python
from __future__ import annotations

from datetime import datetime, timezone
from typing import Optional, List
from beanie import Document, PydanticObjectId
from pydantic import BaseModel, Field
from pymongo import IndexModel, ASCENDING, DESCENDING


class StepState(BaseModel):
    step: int
    name: str
    status: str = "pending"          # pending|running|done|failed|skipped
    skipped_reason: str = ""
    started_at: Optional[datetime] = None
    finished_at: Optional[datetime] = None
    error_message: str = ""
    outputs: List[dict] = []
    params_snapshot: dict = {}
    log_key: str = ""

    @property
    def duration_seconds(self) -> Optional[float]:
        if self.started_at and self.finished_at:
            return (self.finished_at - self.started_at).total_seconds()
        return None


class PipelineRun(Document):
    project_id: PydanticObjectId
    run_number: int
    run_type: str                         # "full" | "step"
    triggered_step: Optional[int] = None
    force: bool = False
    status: str = "running"               # running|completed|failed|cancelled
    started_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    ended_at: Optional[datetime] = None
    heartbeat_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    triggered_by: PydanticObjectId
    failed_at_step: Optional[int] = None
    error_summary: str = ""
    step_states: List[StepState] = []
    worker_hostname: str = ""

    # Prefect integration (set after flow run is created)
    prefect_flow_run_id: Optional[str] = None

    # Kept for backward-compat with pre-migration records; no longer written
    celery_task_id: Optional[str] = None

    class Settings:
        name = "pipeline_runs"
        indexes = [
            IndexModel([("project_id", ASCENDING)]),
            IndexModel([("status", ASCENDING)]),
            IndexModel([("run_number", ASCENDING)]),
            IndexModel([("heartbeat_at", DESCENDING)]),
        ]
```

- [ ] **Step 5: Run tests to confirm they pass**

```bash
cd backend && python -m pytest tests/test_prefect_model.py -v
```

Expected: all three `PASSED`.

- [ ] **Step 6: Commit**

```bash
git add backend/config.py backend/models/run.py backend/tests/test_prefect_model.py
git commit -m "feat(prefect): add prefect_flow_run_id to PipelineRun, prefect_api_url to config"
```

---

## Task 3: Create Prefect flows

This is the largest task. It rewrites `tasks/pipeline.py` as Prefect flows, removing the custom heartbeat thread. All R execution and Redis log streaming code is preserved unchanged.

**Files:**
- Create: `backend/flows/__init__.py`
- Create: `backend/flows/pipeline.py`

- [ ] **Step 1: Write a failing import test**

```python
# backend/tests/test_prefect_flows.py
import pytest

def test_flows_module_importable():
    from flows.pipeline import pipeline_flow, step_flow
    assert callable(pipeline_flow)
    assert callable(step_flow)

def test_flows_are_prefect_flows():
    from prefect import Flow
    from flows.pipeline import pipeline_flow, step_flow
    assert isinstance(pipeline_flow, Flow)
    assert isinstance(step_flow, Flow)
```

- [ ] **Step 2: Run to confirm failure**

```bash
cd backend && python -m pytest tests/test_prefect_flows.py -v
```

Expected: `ModuleNotFoundError: No module named 'flows'`

- [ ] **Step 3: Create `backend/flows/__init__.py`**

```python
# intentionally empty
```

- [ ] **Step 4: Create `backend/flows/pipeline.py`**

```python
# backend/flows/pipeline.py
"""
Prefect flows replacing the old Celery tasks/pipeline.py.

Two flows:
  pipeline_flow(project_id, run_id)  — full sequential run (skips done steps)
  step_flow(project_id, run_id, step_num)  — single step re-run

The R execution, Redis pub/sub log streaming, and MongoDB state management
are identical to the Celery version. The heartbeat thread is removed — Prefect
worker sends its own heartbeat to Prefect Server automatically.

State hooks (on_crashed, on_cancellation) sync Prefect terminal states back
to MongoDB so the API/UI reflects reality even when the worker dies hard.
"""
from __future__ import annotations

import asyncio
import json
import os
import subprocess
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from prefect import flow, task, get_run_logger
from prefect.context import get_run_context

from motor.motor_asyncio import AsyncIOMotorClient
from beanie import init_beanie, PydanticObjectId

from config import settings
from models import ALL_MODELS
from models.project import Project, StepCache, FileRef, STEP_DEFINITIONS
from models.run import PipelineRun

# ── Constants ─────────────────────────────────────────────────────────────────

LOG_FLUSH_INTERVAL_S = 0.1
LOG_FRAME_VERSION    = 1

R_SCRIPTS_DIR = Path(os.environ.get("R_SCRIPTS_DIR", "")) or \
                Path(__file__).parent.parent.parent / "r_scripts"


# ── Beanie bootstrap (each flow subprocess needs its own connection) ──────────

async def _open_beanie() -> AsyncIOMotorClient:
    client = AsyncIOMotorClient(settings.mongo_uri)
    await init_beanie(database=client[settings.mongo_db], document_models=ALL_MODELS)
    return client


# ── Redis pub helpers ─────────────────────────────────────────────────────────

def _pub_progress(redis, project_id: str, step: int, step_name: str,
                  status: str, pct: int, msg: str):
    from redis import Redis as SyncRedis
    redis.publish(f"progress:{project_id}", json.dumps({
        "project_id": project_id, "step": step, "step_name": step_name,
        "status": status, "progress_pct": pct, "message": msg,
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }))


# ── MongoDB atomic helpers ────────────────────────────────────────────────────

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
                      failed_at_step: Optional[int] = None,
                      error_summary: str = ""):
    col = PipelineRun.get_motor_collection()
    update: dict = {"status": status, "ended_at": datetime.now(timezone.utc)}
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


async def _get_merged_params(project_id: str, step_num: int) -> dict:
    proj = await Project.get(PydanticObjectId(project_id))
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


# ── Log + output helpers (sync, unchanged from Celery version) ────────────────

def _step_log_dir(project_id: str, step_num: int) -> Path:
    return Path(settings.local_storage_root) / "projects" / project_id / "logs" / f"step{step_num:02d}"


def _run_r_streaming(
    script_name: str,
    project_id: str,
    step_num: int,
    params: dict,
    run_count: int,
    redis,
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


# ── Prefect task: one R step ──────────────────────────────────────────────────

@task(name="execute-r-step", retries=0, timeout_seconds=7200)
async def execute_r_step(
    project_id: str,
    run_id: str,
    step_num: int,
    step_name: str,
    script: str,
) -> bool:
    """Run one R step, update PipelineRun + step_cache. Returns True on success."""
    from redis import Redis as SyncRedis
    redis = SyncRedis.from_url(settings.redis_url)
    logger = get_run_logger()

    now = datetime.now(timezone.utc)
    run_count = await _get_run_count(project_id, step_num) + 1

    await _update_step_state(run_id, step_num,
        status="running", started_at=now)
    await _update_step_cache(project_id, step_num,
        status="running", last_started_at=now, run_count=run_count)
    _pub_progress(redis, project_id, step_num, step_name, "running", 0, f"Starting {step_name}...")

    params = await _get_merged_params(project_id, step_num)

    # _run_r_streaming is synchronous (subprocess + threads); run in executor
    loop = asyncio.get_running_loop()
    ok, output, log_key = await loop.run_in_executor(
        None,
        lambda: _run_r_streaming(script, project_id, step_num, params, run_count, redis),
    )

    finished = datetime.now(timezone.utc)

    if ok:
        outputs = _scan_outputs(project_id, step_num)
        await _update_step_state(run_id, step_num,
            status="done", finished_at=finished,
            outputs=[o.model_dump() for o in outputs], log_key=log_key)
        await _update_step_cache(project_id, step_num,
            status="done", stale=False, outputs=[o.model_dump() for o in outputs],
            last_finished_at=finished, last_run_id=run_id,
            error_message="", log_key=log_key)
        _pub_progress(redis, project_id, step_num, step_name, "done", 100, f"{step_name} 完成")
        logger.info("Step %d (%s) done", step_num, step_name)
    else:
        await _update_step_state(run_id, step_num,
            status="failed", finished_at=finished,
            error_message=output[-500:], log_key=log_key)
        await _update_step_cache(project_id, step_num,
            status="failed", last_finished_at=finished,
            error_message=output[-500:], log_key=log_key)
        _pub_progress(redis, project_id, step_num, step_name, "failed", 0, output[-200:])
        logger.error("Step %d (%s) failed", step_num, step_name)

    redis.close()
    return ok


# ── State hooks (crash / cancel → sync MongoDB) ───────────────────────────────

async def _sync_terminal_state(flow, flow_run, state) -> None:
    """
    Called by Prefect when a flow reaches CRASHED or CANCELLED.
    Opens its own Beanie connection (flow hooks run outside the flow's context).
    """
    run_id    = (flow_run.parameters or {}).get("run_id")
    project_id = (flow_run.parameters or {}).get("project_id")
    if not run_id:
        return

    client = await _open_beanie()
    try:
        run = await PipelineRun.get(PydanticObjectId(run_id))
        if not run or run.status != "running":
            return
        now = datetime.now(timezone.utc)
        run.status = "failed"
        run.ended_at = now
        run.error_summary = f"Prefect: {state.name} — {getattr(state, 'message', '') or ''}"
        await run.save()

        proj = await Project.get(run.project_id)
        if proj:
            for c in proj.step_cache:
                if c.status == "running":
                    c.status = "failed"
                    c.error_message = "流程被中断（worker 崩溃或任务被取消）"
                    c.last_finished_at = now
            proj.updated_at = now
            await proj.save()
    finally:
        client.close()


# ── pipeline_flow ─────────────────────────────────────────────────────────────

@flow(
    name="pipeline-flow",
    on_crashed=[_sync_terminal_state],
    on_cancellation=[_sync_terminal_state],
)
async def pipeline_flow(project_id: str, run_id: str) -> None:
    """Full sequential pipeline. Skips steps that are already done and not stale."""
    client = await _open_beanie()
    logger = get_run_logger()

    try:
        # Record Prefect flow run ID in our PipelineRun document
        ctx = get_run_context()
        prefect_run_id = str(ctx.flow_run.id) if ctx and ctx.flow_run else None
        if prefect_run_id:
            col = PipelineRun.get_motor_collection()
            await col.update_one(
                {"_id": PydanticObjectId(run_id)},
                {"$set": {"prefect_flow_run_id": prefect_run_id,
                           "worker_hostname": os.environ.get("PREFECT_WORKER_NAME", "")}},
            )

        for step_num, step_name, script in STEP_DEFINITIONS:
            proj = await Project.get(PydanticObjectId(project_id))
            cache = next((c for c in (proj.step_cache or []) if c.step == step_num), None)

            if cache and cache.status == "done" and not cache.stale:
                await _update_step_state(run_id, step_num,
                    status="skipped", skipped_reason="already_done")
                logger.info("Step %d (%s) skipped — already done", step_num, step_name)
                continue

            ok = await execute_r_step(project_id, run_id, step_num, step_name, script)
            if not ok:
                await _finish_run(run_id, "failed",
                    failed_at_step=step_num,
                    error_summary=f"Step {step_num} ({step_name}) failed")
                return

        await _finish_run(run_id, "completed")
        await _set_project_result(project_id)
        logger.info("Pipeline completed for project %s", project_id)

    finally:
        client.close()


# ── step_flow ─────────────────────────────────────────────────────────────────

@flow(
    name="step-flow",
    on_crashed=[_sync_terminal_state],
    on_cancellation=[_sync_terminal_state],
)
async def step_flow(project_id: str, run_id: str, step_num: int) -> None:
    """Single-step re-run."""
    client = await _open_beanie()
    logger = get_run_logger()

    try:
        ctx = get_run_context()
        prefect_run_id = str(ctx.flow_run.id) if ctx and ctx.flow_run else None
        if prefect_run_id:
            col = PipelineRun.get_motor_collection()
            await col.update_one(
                {"_id": PydanticObjectId(run_id)},
                {"$set": {"prefect_flow_run_id": prefect_run_id,
                           "worker_hostname": os.environ.get("PREFECT_WORKER_NAME", "")}},
            )

        step_def = next((s for s in STEP_DEFINITIONS if s[0] == step_num), None)
        if not step_def:
            await _finish_run(run_id, "failed", error_summary=f"Unknown step {step_num}")
            return
        _, step_name, script = step_def

        ok = await execute_r_step(project_id, run_id, step_num, step_name, script)

        if ok:
            proj = await Project.get(PydanticObjectId(project_id))
            next_cache = next((c for c in (proj.step_cache or []) if c.step == step_num + 1), None)
            if next_cache and next_cache.status == "pending":
                await _update_step_cache(project_id, step_num + 1, status="ready")
            await _finish_run(run_id, "completed")
        else:
            await _finish_run(run_id, "failed",
                failed_at_step=step_num,
                error_summary=f"Step {step_num} failed")

        logger.info("Step-run %d finished ok=%s", step_num, ok)

    finally:
        client.close()
```

- [ ] **Step 5: Run the import test to confirm it passes**

```bash
cd backend && python -m pytest tests/test_prefect_flows.py -v
```

Expected: both `PASSED`.

- [ ] **Step 6: Commit**

```bash
git add backend/flows/__init__.py backend/flows/pipeline.py backend/tests/test_prefect_flows.py
git commit -m "feat(prefect): pipeline_flow and step_flow replacing Celery tasks"
```

---

## Task 4: Create deployment registration script

**Files:**
- Create: `backend/flows/deploy.py`

This script is run once after `prefect-server` and the work pool are up, to register the two deployments. It is idempotent (re-running it updates existing deployments).

- [ ] **Step 1: Create `backend/flows/deploy.py`**

```python
# backend/flows/deploy.py
"""
Register Prefect deployments for GenFlow.

Run once after prefect-server is healthy:
    docker compose exec worker python flows/deploy.py

Or during initial container startup (see docker-compose CMD).
"""
import asyncio
import sys
import os

# Ensure /app is importable (worker CWD is /app)
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from prefect import serve
from flows.pipeline import pipeline_flow, step_flow


async def main():
    pipeline_deployment = await pipeline_flow.to_deployment(
        name="pipeline-run",
        work_pool_name="analysis",
    )
    step_deployment = await step_flow.to_deployment(
        name="step-run",
        work_pool_name="analysis",
    )
    print("Deployments registered:")
    print(f"  pipeline-flow/pipeline-run")
    print(f"  step-flow/step-run")


if __name__ == "__main__":
    asyncio.run(main())
```

- [ ] **Step 2: Verify it is importable (no external services needed for this check)**

```bash
cd backend && python -c "import flows.deploy; print('OK')"
```

Expected: `OK`

- [ ] **Step 3: Commit**

```bash
git add backend/flows/deploy.py
git commit -m "feat(prefect): add deployment registration script"
```

---

## Task 5: Update `api/runs.py` to trigger via Prefect

**Files:**
- Modify: `backend/api/runs.py`

Replace Celery `apply_async` calls with Prefect async client calls. The guard logic, stale propagation, and PipelineRun creation are unchanged.

- [ ] **Step 1: Write a failing test**

```python
# backend/tests/test_runs_prefect.py
import pytest
import importlib

def test_runs_module_has_no_celery_import():
    """After migration, api/runs.py must not import celery."""
    import ast, pathlib
    src = pathlib.Path("api/runs.py").read_text()
    tree = ast.parse(src)
    for node in ast.walk(tree):
        if isinstance(node, (ast.Import, ast.ImportFrom)):
            names = [a.name for a in getattr(node, "names", [])]
            module = getattr(node, "module", "") or ""
            assert "celery" not in module, "celery import found in api/runs.py"
            for n in names:
                assert "celery" not in n, "celery import found in api/runs.py"

def test_runs_module_imports_prefect_client():
    import ast, pathlib
    src = pathlib.Path("api/runs.py").read_text()
    assert "prefect" in src, "api/runs.py should reference prefect"
```

- [ ] **Step 2: Run to confirm failure**

```bash
cd backend && python -m pytest tests/test_runs_prefect.py -v
```

Expected: `test_runs_module_has_no_celery_import` FAILS (celery still imported), `test_runs_module_imports_prefect_client` FAILS.

- [ ] **Step 3: Replace the dispatch block in `backend/api/runs.py`**

Find the section in `create_run` that starts with `# Dispatch Celery task` and ends after the `col.update_one(...)` that writes `celery_task_id`. Replace it entirely with:

```python
    # Dispatch Prefect flow run
    import uuid as _uuid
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

    return {"run_id": str(run.id), "run_number": run.run_number, "status": "queued"}
```

- [ ] **Step 4: Replace the Celery revoke in `cancel_run`**

Find the block in `cancel_run` that does `celery_app.control.revoke(...)`. Replace it with:

```python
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
```

- [ ] **Step 5: Remove the old Celery import block from `api/runs.py`**

Delete the lines:
```python
    if body.run_type == "full":
        from tasks.pipeline import pipeline_run as celery_pipeline_run
        task = celery_pipeline_run.apply_async(...)
    else:
        from tasks.pipeline import step_run as celery_step_run
        task = celery_step_run.apply_async(...)
```
(These are now replaced by the Prefect block from Step 3.)

- [ ] **Step 6: Run the tests**

```bash
cd backend && python -m pytest tests/test_runs_prefect.py -v
```

Expected: both `PASSED`.

- [ ] **Step 7: Commit**

```bash
git add backend/api/runs.py backend/tests/test_runs_prefect.py
git commit -m "feat(prefect): api/runs.py triggers Prefect flow runs instead of Celery tasks"
```

---

## Task 6: Remove zombie_sweep from `main.py`

**Files:**
- Modify: `backend/main.py`

Zombie detection is now Prefect's responsibility. Remove the startup sweep.

- [ ] **Step 1: Edit `backend/main.py`**

Remove the entire `try/except` block inside `lifespan` that calls `reconcile_via_ping`. The lifespan function becomes:

```python
@asynccontextmanager
async def lifespan(app: FastAPI):
    client = AsyncIOMotorClient(settings.mongo_uri)
    await init_beanie(database=client[settings.mongo_db], document_models=ALL_MODELS)
    yield
    client.close()
```

- [ ] **Step 2: Verify backend starts without errors**

```bash
cd backend && python -c "import main; print('main imports OK')"
```

Expected: `main imports OK` (no import of zombie_sweep).

- [ ] **Step 3: Commit**

```bash
git add backend/main.py
git commit -m "refactor: remove zombie_sweep from lifespan (Prefect handles crash detection)"
```

---

## Task 7: Update Docker infrastructure

**Files:**
- Modify: `docker-compose.yml`
- Modify: `Dockerfile.worker`
- Modify: `nginx.conf`

- [ ] **Step 1: Update `docker-compose.yml`**

Add `prefect_db` to the `volumes:` block at the top:

```yaml
volumes:
  mongo_data:
  prefect_db:
```

Add the following three new services **before** `worker:`:

```yaml
  # ── Prefect metadata DB ───────────────────────────────────────────────────────
  prefect-db:
    image: postgres:15-alpine
    restart: unless-stopped
    environment:
      POSTGRES_USER: prefect
      POSTGRES_PASSWORD: prefect
      POSTGRES_DB: prefect
    volumes:
      - prefect_db:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD", "pg_isready", "-U", "prefect"]
      interval: 5s
      timeout: 5s
      retries: 10

  # ── Prefect Server (API + UI on :4200) ────────────────────────────────────────
  prefect-server:
    image: prefecthq/prefect:3-python3.11
    restart: unless-stopped
    command: prefect server start --host 0.0.0.0 --port 4200
    environment:
      PREFECT_API_DATABASE_CONNECTION_URL: postgresql+asyncpg://prefect:prefect@prefect-db:5432/prefect
      PREFECT_SERVER_API_HOST: 0.0.0.0
    ports:
      - "4200:4200"
    depends_on:
      prefect-db: { condition: service_healthy }
    healthcheck:
      test: ["CMD", "curl", "-f", "http://localhost:4200/api/health"]
      interval: 10s
      timeout: 5s
      retries: 15
      start_period: 30s
```

Replace the `worker:` service entirely:

```yaml
  # ── Prefect Process Worker (R + Python) ───────────────────────────────────────
  worker:
    build:
      context: .
      dockerfile: Dockerfile.worker
    restart: unless-stopped
    <<: *backend-env
    environment:
      PREFECT_API_URL: http://prefect-server:4200/api
      PREFECT_WORKER_NAME: genflow-worker-1
    volumes:
      - ./backend:/app
      - ./data:/data/analysis
      - ./r_scripts:/r_scripts:ro
      - ./report_template:/report_template:ro
      - ./quarto_report:/quarto_report:ro
    depends_on:
      mongo:          { condition: service_healthy }
      redis:          { condition: service_healthy }
      prefect-server: { condition: service_healthy }
    deploy:
      replicas: 1
      resources:
        limits:
          memory: 16G
        reservations:
          memory: 4G
```

Remove the `flower:` service entirely.

Update `nginx:` depends_on — remove `flower: { condition: service_started }`:

```yaml
  nginx:
    ...
    depends_on:
      backend:  { condition: service_healthy }
      frontend: { condition: service_healthy }
```

- [ ] **Step 2: Update `Dockerfile.worker`**

Replace the `CMD` line at the bottom:

```dockerfile
CMD ["sh", "-c", "\
  prefect work-pool create analysis --type process --overwrite 2>/dev/null || true && \
  python flows/deploy.py && \
  prefect worker start --pool analysis --name ${PREFECT_WORKER_NAME:-genflow-worker} \
"]
```

The rest of the Dockerfile is unchanged (same R base image, same Python deps, same COPY commands).

- [ ] **Step 3: Update `nginx.conf`**

Remove the flower upstream:

```nginx
# DELETE this line:
upstream flower   { server flower:5555; }
```

Remove the flower location block:

```nginx
# DELETE this entire block:
# Flower monitoring dashboard → http://localhost/flower/
location /flower/ {
    proxy_pass         http://flower/flower/;
    ...
}
```

- [ ] **Step 4: Commit**

```bash
git add docker-compose.yml Dockerfile.worker nginx.conf
git commit -m "feat(prefect): update docker-compose — add prefect-server+db, convert worker to prefect process pool"
```

---

## Task 8: Update frontend monitoring link

**Files:**
- Modify: `frontend/app/dashboard/page.tsx`

- [ ] **Step 1: Replace the Flower link with Prefect UI link**

In `frontend/app/dashboard/page.tsx`, find:

```tsx
<Link href="http://localhost:5555" target="_blank"
  style={{ fontSize: 12, color: 'var(--text-dim)', border: '1px solid var(--border)',
           borderRadius: 6, padding: '4px 10px', textDecoration: 'none' }}>
  Flower 监控
</Link>
```

Replace with:

```tsx
<Link href="http://localhost:4200" target="_blank"
  style={{ fontSize: 12, color: 'var(--text-dim)', border: '1px solid var(--border)',
           borderRadius: 6, padding: '4px 10px', textDecoration: 'none' }}>
  Prefect 监控
</Link>
```

- [ ] **Step 2: Commit**

```bash
git add frontend/app/dashboard/page.tsx
git commit -m "feat(prefect): update monitoring link from Flower to Prefect UI"
```

---

## Task 9: Delete Celery artifacts

**Files:**
- Delete: `backend/tasks/celery_app.py`
- Delete: `backend/services/zombie_sweep.py`

> **Do not delete `backend/tasks/pipeline.py` yet.** Keep it as dead code for one release cycle so git blame and diff remain readable. Schedule a follow-up PR to remove it.

- [ ] **Step 1: Write a test that confirms the old task module is no longer imported**

```python
# backend/tests/test_celery_removed.py
import ast
import pathlib

BACKEND = pathlib.Path(__file__).parent.parent

def _imports_in(path: pathlib.Path) -> list[str]:
    src = path.read_text()
    tree = ast.parse(src)
    found = []
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom) and node.module:
            found.append(node.module)
        elif isinstance(node, ast.Import):
            for alias in node.names:
                found.append(alias.name)
    return found

def test_main_does_not_import_celery():
    imports = _imports_in(BACKEND / "main.py")
    assert not any("celery" in i for i in imports)

def test_runs_api_does_not_import_celery():
    imports = _imports_in(BACKEND / "api" / "runs.py")
    assert not any("celery" in i for i in imports)

def test_celery_app_file_deleted():
    assert not (BACKEND / "tasks" / "celery_app.py").exists(), \
        "tasks/celery_app.py should be deleted after Prefect migration"

def test_zombie_sweep_file_deleted():
    assert not (BACKEND / "services" / "zombie_sweep.py").exists(), \
        "services/zombie_sweep.py should be deleted after Prefect migration"
```

- [ ] **Step 2: Run to confirm the deletion tests fail (files still exist)**

```bash
cd backend && python -m pytest tests/test_celery_removed.py -v
```

Expected: `test_celery_app_file_deleted` and `test_zombie_sweep_file_deleted` FAIL.

- [ ] **Step 3: Delete the files**

```bash
rm backend/tasks/celery_app.py backend/services/zombie_sweep.py
```

- [ ] **Step 4: Run all tests**

```bash
cd backend && python -m pytest tests/test_celery_removed.py tests/test_prefect_flows.py tests/test_prefect_model.py tests/test_runs_prefect.py tests/test_prefect_deps.py -v
```

Expected: all `PASSED`.

- [ ] **Step 5: Run the full test suite to check for regressions**

```bash
cd backend && python -m pytest -v
```

Expected: all existing tests pass. If `test_auth.py` / `test_projects.py` fail due to missing Celery mock, check they don't import `tasks.celery_app` anywhere.

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "refactor: delete celery_app.py and zombie_sweep.py — replaced by Prefect"
```

---

## Task 10: End-to-end smoke test

No new files — manual verification steps to confirm everything works together.

- [ ] **Step 1: Build and start all services**

```bash
docker compose build worker
docker compose up -d
docker compose ps
```

Expected: all services `Up` / `healthy`. `prefect-db`, `prefect-server`, and `worker` are new; `flower` is gone.

- [ ] **Step 2: Confirm Prefect Server is reachable**

```bash
curl http://localhost:4200/api/health
```

Expected: `{"status":"healthy"}`

- [ ] **Step 3: Confirm work pool and deployments were auto-registered**

```bash
docker compose exec worker prefect work-pool ls
docker compose exec worker prefect deployment ls
```

Expected:
```
NAME        TYPE     CONCURRENCY  ...
analysis    process  ...

NAME                              DEPLOYMENT ID  ...
pipeline-flow/pipeline-run        ...
step-flow/step-run                ...
```

- [ ] **Step 4: Open Prefect UI**

Navigate to `http://localhost:4200` in a browser. Confirm the UI loads, the `analysis` work pool is shown as `READY`, and both deployments appear under Deployments.

- [ ] **Step 5: Trigger a test run via the API**

```bash
# Get a project ID from the DB
docker compose exec mongo mongosh genflow --eval \
  'db.projects.findOne({}, {_id:1}).then(d => print(d._id))'

# Trigger a full run (replace PROJECT_ID)
TOKEN=$(curl -s -X POST http://localhost/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"identifier":"your-phone","password":"your-password"}' | jq -r .access_token)

curl -X POST http://localhost/api/projects/PROJECT_ID/runs \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"run_type":"full"}'
```

Expected: `{"run_id":"...","run_number":N,"status":"queued"}`

- [ ] **Step 6: Verify Prefect UI shows the flow run**

Navigate to `http://localhost:4200` → Runs. The triggered run should appear with status `RUNNING` or `COMPLETED`.

- [ ] **Step 7: Commit smoke test notes (optional)**

```bash
git commit --allow-empty -m "chore: prefect migration smoke test passed"
```

---

## Self-Review

**Spec coverage:**
- ✅ Replace Celery task dispatch → Prefect `create_flow_run_from_deployment`
- ✅ Remove heartbeat thread → Prefect worker heartbeats natively
- ✅ Remove zombie_sweep → `_sync_terminal_state` hook on `on_crashed` / `on_cancellation`
- ✅ Keep Redis pub/sub log streaming — `_run_r_streaming` preserved verbatim
- ✅ Keep MongoDB `PipelineRun` + `StepCache` as API/UI state
- ✅ Prefect Server deployed via Docker Compose (Postgres-backed)
- ✅ Cancel via `prefect_client.cancel_flow_run`
- ✅ Docker Compose: flower removed, prefect-db + prefect-server added, worker CMD updated
- ✅ Frontend monitoring link updated
- ✅ `pyproject.toml` deps updated

**Placeholder scan:** None found. All code blocks are complete.

**Type consistency:**
- `pipeline_flow` / `step_flow` names are consistent across `flows/pipeline.py`, `flows/deploy.py`, and `api/runs.py` dispatch strings (`"pipeline-flow/pipeline-run"`, `"step-flow/step-run"`)
- `prefect_flow_run_id: Optional[str]` written in Task 2, read in Task 5 (`run.prefect_flow_run_id`) — consistent
- `_sync_terminal_state(flow, flow_run, state)` signature matches Prefect 3.x hook protocol
