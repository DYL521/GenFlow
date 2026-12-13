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

from beanie import PydanticObjectId, init_beanie
from motor.motor_asyncio import AsyncIOMotorClient
from prefect import flow, get_run_logger, task
from prefect.context import get_run_context

from config import settings
from flows.storage import get_storage
from models import ALL_MODELS
from models.project import STEP_DEFINITIONS, FileRef, Project
from models.run import PipelineRun

# ── Constants ─────────────────────────────────────────────────────────────────

LOG_FLUSH_INTERVAL_S = 0.1
LOG_FRAME_VERSION    = 1

# Path("") is truthy ("."), so test the env var itself rather than the Path.
R_SCRIPTS_DIR = (Path(os.environ["R_SCRIPTS_DIR"]) if os.environ.get("R_SCRIPTS_DIR")
                 else Path(__file__).parent.parent.parent / "pipeline" / "r_scripts")


# ── Beanie bootstrap (each flow subprocess needs its own connection) ──────────

async def _open_beanie() -> AsyncIOMotorClient:
    client = AsyncIOMotorClient(settings.mongo_uri)
    await init_beanie(database=client[settings.mongo_db], document_models=ALL_MODELS)
    return client


# ── Redis pub helpers ─────────────────────────────────────────────────────────

def _pub_progress(redis, project_id: str, step: int, step_name: str,
                  status: str, pct: int, msg: str):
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
    # Single project-level organism (chosen on step 1) propagated to every step,
    # so species-dependent logic stays consistent: QC mito/hb patterns (step 2),
    # cell-cycle genes (step 3), CellChat DB (step 7), GO/KEGG orgdb (step 8/12).
    organism = (proj.get_step_params(1).get("organism") or "human")
    defaults["organism"] = organism
    defaults["species"] = organism
    if step_num == 7:
        defaults["database"] = organism
    if proj.grouping:
        g = proj.grouping.model_dump()
        all_s = g.get("samples", [])
        g["samples"] = [s for s in all_s if s.get("group")]
        g["excluded_samples"] = [s for s in all_s if not s.get("group")]
        defaults["grouping"] = g
    if step_num == 12 and not defaults.get("title"):
        defaults["title"] = proj.name
    # Step 6 (annotation): resolve the effective marker library — user-edited
    # set if present, else the builtin default — and pass it to 06_annotation.R
    # as `custom_markers`. Keeps R free of a hardcoded default and makes the
    # frontend-editable library authoritative.
    if step_num == 6:
        defaults["custom_markers"] = proj.get_celltype_markers()
        defaults["marker_source"] = "custom" if proj.has_custom_markers() else "builtin"
    # Steps 9-11 (subtype analysis): inject authoritative subtype marker panels,
    # target cell types, custom slot label, and functional module panels from SOT.
    if step_num in (9, 10, 11):
        sub_cfg = proj.get_subtype_config(step_num)
        defaults["subtype_markers"] = sub_cfg["markers"]
        defaults["target_cell_types"] = sub_cfg["target_cell_types"]
        defaults["subtype_marker_source"] = "custom" if sub_cfg["is_custom"] else "builtin"
        if sub_cfg.get("slot_label"):
            defaults["slot_label"] = sub_cfg["slot_label"]
        elif isinstance(sub_cfg.get("label"), dict):
            defaults["slot_label"] = sub_cfg["label"].get("zh") or sub_cfg["label"].get("en")
        if sub_cfg.get("module_markers"):
            defaults["module_markers"] = sub_cfg["module_markers"]
        if step_num == 11 and sub_cfg.get("polarization_markers"):
            defaults["polarization_markers"] = sub_cfg["polarization_markers"]
    # The virtual override step (step_num == 0, 06b_apply_overrides.R) reads
    # the override list straight off the project doc — plus Step 6's miloR settings
    # so post-override re-renders match Step 6.
    if step_num == 0:
        step6_p = proj.get_step_params(6)
        for k in ("top_markers_per_cluster", "milo_enable", "milo_k", "milo_prop", "milo_fdr", "export_h5ad"):
            if k in step6_p:
                defaults[k] = step6_p[k]
        defaults["custom_markers"] = proj.get_celltype_markers()
        defaults["annotation_overrides"] = list(proj.annotation_overrides or [])
    return defaults


async def _get_run_count(project_id: str, step_num: int) -> int:
    proj = await Project.get(PydanticObjectId(project_id))
    c = next((c for c in (proj.step_cache or []) if c.step == step_num), None)
    return c.run_count if c else 0


# ── Log + output helpers (sync, unchanged from Celery version) ────────────────

def _step_log_dir(project_id: str, step_num: int) -> Path:
    return get_storage().project_dir(project_id) / "logs" / f"step{step_num:02d}"


def _compute_r_threads(active_concurrency: int = 1, total_threads: Optional[int] = None) -> int:
    """Divide available R BLAS/OpenMP threads across concurrent branch steps to prevent oversubscription."""
    if total_threads is None:
        raw = os.environ.get("GENFLOW_R_THREADS", "").strip()
        if raw.isdigit() and int(raw) > 0:
            total = int(raw)
        else:
            total = min(4, max(1, os.cpu_count() or 2))
    else:
        total = max(1, int(total_threads))
    return max(1, total // max(1, int(active_concurrency)))


def _run_r_streaming(
    script_name: str,
    project_id: str,
    step_num: int,
    params: dict,
    run_count: int,
    redis,
    thread_budget: Optional[int] = None,
) -> tuple[bool, str, str]:
    script_path = R_SCRIPTS_DIR / script_name
    if not script_path.exists():
        return False, f"Script not found: {script_path}", ""

    storage = get_storage()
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
    threads_str = str(max(1, thread_budget)) if thread_budget is not None else str(_compute_r_threads(1))
    env = {**os.environ, "R_SCRIPTS_DIR": str(R_SCRIPTS_DIR)}
    for var in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "VECLIB_MAXIMUM_THREADS"):
        if thread_budget is not None:
            env[var] = threads_str
        else:
            env.setdefault(var, threads_str)
    log_fh.write(f"=== BLAS/OMP threads: {threads_str} ===\n")

    try:
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                text=True, bufsize=1, cwd=str(R_SCRIPTS_DIR), env=env)
    except FileNotFoundError as e:
        log_fh.write(f"=== FAILED to spawn: {e} ===\n")
        log_fh.close()
        return False, f"Failed to spawn R: {e}", str(run_log.relative_to(storage.local_root))

    batch_lock = threading.Lock()
    batch: list[dict] = []
    channel = f"logs:{project_id}:{step_num}"
    progress_channel = f"progress:{project_id}"

    # R's utils/progress.R emits `__PROGRESS__ {json}` for fine-grained step
    # progress. We catch those and publish to the `progress:` channel so the
    # UI's StepEvent.message / .progress_pct update live — and we keep them
    # out of the log stream so users don't see raw JSON. The original line
    # still goes to the on-disk log file for postmortem download.
    PROGRESS_PREFIX = "__PROGRESS__ "
    # Captures the message from any `__PROGRESS__ {"status":"failed",...}` frame
    # so we can surface the real R error to the UI instead of a JSON-laden log
    # tail. List-of-one so the reader thread can mutate it from inside.
    last_error_msg: list[str] = []

    def reader(pipe, stream_name: str):
        try:
            for raw_line in pipe:
                line = raw_line.rstrip("\r\n")
                ts = time.time()
                tag = "E" if stream_name == "stderr" else "O"
                log_fh.write(f"{datetime.fromtimestamp(ts, timezone.utc).isoformat()} [{tag}] {line}\n")

                if stream_name == "stdout" and line.startswith(PROGRESS_PREFIX):
                    try:
                        payload = json.loads(line[len(PROGRESS_PREFIX):])
                    except json.JSONDecodeError:
                        payload = None
                    if isinstance(payload, dict) and "step" in payload and "progress_pct" in payload:
                        payload["project_id"] = project_id
                        payload.setdefault("timestamp",
                            datetime.fromtimestamp(ts, timezone.utc).isoformat())
                        if payload.get("status") == "failed":
                            msg = payload.get("message") or ""
                            if msg:
                                last_error_msg.append(msg)
                        try:
                            redis.publish(progress_channel, json.dumps(payload))
                        except Exception:
                            pass
                        continue   # don't add to log stream — UI shows it in step header

                with batch_lock:
                    batch.append({"ts": ts, "stream": stream_name, "text": line})
        except Exception as e:
            log_fh.write(f"=== reader({stream_name}) crashed: {e} ===\n")

    t_out = threading.Thread(target=reader, args=(proc.stdout, "stdout"), daemon=True)
    t_err = threading.Thread(target=reader, args=(proc.stderr, "stderr"), daemon=True)
    t_out.start()
    t_err.start()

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

    t_out.join(timeout=2)
    t_err.join(timeout=2)
    flush()

    rc = proc.returncode if proc.returncode is not None else -1
    log_fh.write(f"=== Run #{run_count} finished at {datetime.now(timezone.utc).isoformat()} (rc={rc}) ===\n")
    log_fh.close()

    log_path_rel = str(run_log.relative_to(storage.local_root))
    if rc != 0:
        # Prefer the structured error captured from `__PROGRESS__ failed` —
        # it's the R-side conditionMessage(e), much more actionable than a
        # log tail full of JSON progress lines.
        if last_error_msg:
            err = last_error_msg[-1]
        else:
            try:
                # Filter out __PROGRESS__ noise from the tail when falling back.
                lines = run_log.read_text(encoding="utf-8").splitlines()
                lines = [ln for ln in lines if "__PROGRESS__" not in ln]
                err = "\n".join(lines)[-2000:]
            except Exception:
                err = f"(failed to read log: rc={rc})"
            if not err.strip():
                err = f"R script exited with code {rc} but produced no error message"
        return False, err, log_path_rel

    return True, "", log_path_rel


def _scan_outputs(project_id: str, step_num: int) -> list[FileRef]:
    refs: list[FileRef] = []
    storage = get_storage()
    sr = storage.local_root
    project_local = storage.project_dir(project_id)
    # R scripts write outputs with a `{NN}_*` prefix (e.g. `06_dotplot_markers.png`,
    # `01_sample_info.csv`, `04_corrected.rds`). The earlier `step{NN}_` pattern
    # never matched any real output, so PNG/CSV results never showed up in the UI.
    nn_prefix = f"{step_num:02d}_"
    step_prefix = f"step{step_num:02d}_"   # accept both naming styles
    for sub in ("results", "figures", "tables"):
        d = project_local / sub
        if not d.exists():
            continue
        for f in d.iterdir():
            if not f.is_file():
                continue
            if f.name.startswith(nn_prefix) or f.name.startswith(step_prefix):
                ext = f.suffix.lower().lstrip(".")
                ftype = {"rds": "rds", "h5ad": "h5ad", "png": "png", "pdf": "pdf",
                         "csv": "csv", "tsv": "csv", "html": "html",
                         "json": "json"}.get(ext, "other")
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
    thread_budget: Optional[int] = None,
) -> bool:
    """Run one R step, update PipelineRun + step_cache. Returns True on success."""
    from redis import Redis as SyncRedis
    redis = SyncRedis.from_url(settings.redis_url)
    logger = get_run_logger()
    storage = get_storage()

    now = datetime.now(timezone.utc)
    run_count = await _get_run_count(project_id, step_num) + 1

    await _update_step_state(run_id, step_num,
        status="running", started_at=now)
    await _update_step_cache(project_id, step_num,
        status="running", last_started_at=now, run_count=run_count)
    _pub_progress(redis, project_id, step_num, step_name, "running", 0, f"Starting {step_name}...")

    params = await _get_merged_params(project_id, step_num)

    # Storage sync: pull any inputs this step depends on into local_root.
    # LocalStorage = no-op. OSSStorage = download project prefix from OSS.
    loop = asyncio.get_running_loop()
    await loop.run_in_executor(None, storage.sync_step_inputs, project_id, step_num)

    # _run_r_streaming is synchronous (subprocess + threads); run in executor
    ok, output, log_key = await loop.run_in_executor(
        None,
        lambda: _run_r_streaming(
            script, project_id, step_num, params, run_count, redis, thread_budget=thread_budget
        ),
    )

    finished = datetime.now(timezone.utc)

    if ok:
        # Storage sync: push step outputs back to backing store before scanning.
        # LocalStorage = no-op. OSSStorage = upload stepXX_* + logs (+ report on step 12).
        await loop.run_in_executor(None, storage.sync_step_outputs, project_id, step_num)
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


# ── Step runner with skip logic (shared by sequential + parallel paths) ───────

# Steps 7-11 each depend only on 06_annotated.rds and write disjoint outputs, so
# they can run concurrently. Cap how many R subprocesses run at once: each loads
# a ~1.9 GB object, and the worker has a 24 GB limit. Override with
# PIPELINE_BRANCH_CONCURRENCY.
BRANCH_STEPS = (7, 8, 9, 10, 11)


async def _run_step_with_skip(
    project_id: str,
    run_id: str,
    step_num: int,
    step_name: str,
    script: str,
    logger,
    sem: Optional[asyncio.Semaphore] = None,
    thread_budget: Optional[int] = None,
) -> bool:
    """Run one step, honoring the done/not-stale skip. Returns True on success
    OR skip (both are non-failures for the flow)."""
    proj = await Project.get(PydanticObjectId(project_id))
    cache = next((c for c in (proj.step_cache or []) if c.step == step_num), None)
    if cache and cache.status == "done" and not cache.stale:
        await _update_step_state(run_id, step_num,
            status="skipped", skipped_reason="already_done")
        logger.info("Step %d (%s) skipped — already done", step_num, step_name)
        return True

    if sem is not None:
        async with sem:
            return await execute_r_step(
                project_id, run_id, step_num, step_name, script, thread_budget=thread_budget
            )
    return await execute_r_step(
        project_id, run_id, step_num, step_name, script, thread_budget=thread_budget
    )


# ── State hooks (crash / cancel → sync MongoDB) ───────────────────────────────

async def _sync_terminal_state(flow, flow_run, state) -> None:
    """
    Called by Prefect when a flow reaches CRASHED or CANCELLED.
    Opens its own Beanie connection (flow hooks run outside the flow's context).
    """
    run_id = (flow_run.parameters or {}).get("run_id")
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

            # Annotation review checkpoint: stop before step 7 if step 6 produced
            # auto-annotations the user hasn't confirmed. Downstream subtype/DEG
            # analysis on bad labels is worse than no analysis — better to make
            # the user click through AnnotationReview first.
            if (step_num >= 7
                and proj.require_annotation_review
                and not proj.annotation_confirmed):
                await _finish_run(run_id, "awaiting_review",
                    error_summary=("Step 6 注释已完成, 请在 AnnotationReview 页面确认/修正"
                                   " cluster 标签后再继续 (调用 POST /annotation/confirm 或点 \"确认并继续\")"))
                logger.info("Pipeline paused for annotation review at project %s", project_id)
                return

            # Apply user's annotation overrides (rename / merge / drop) on top
            # of 06_annotated.rds before the first downstream step that depends
            # on cell_type labels. Without this the user's edits in the UI are
            # ignored by Step 7-11 — they all load the raw auto-annotated RDS.
            # Run once per pipeline run (gated on step_num == 7).
            if step_num == 7 and proj.annotation_overrides:
                logger.info("Applying %d annotation override(s) before step 7",
                            len(proj.annotation_overrides))
                ok = await execute_r_step(project_id, run_id, 0,
                    "注释覆盖应用", "06b_apply_overrides.R")
                if not ok:
                    await _finish_run(run_id, "failed",
                        error_summary="Failed to apply annotation overrides before step 7")
                    return
                # Clear overrides so a subsequent rerun doesn't double-apply.
                await Project.get_motor_collection().update_one(
                    {"_id": PydanticObjectId(project_id)},
                    {"$set": {"annotation_overrides": []}},
                )

            # Reaching step 7 means annotation is confirmed and overrides applied.
            # Steps 7-11 only read 06_annotated.rds and write disjoint outputs, so
            # run them concurrently (memory-bounded by a semaphore), then step 12
            # (report) once they all succeed. This replaces iterating 7→12 here.
            if step_num == 7:
                concurrency = max(1, int(os.environ.get("PIPELINE_BRANCH_CONCURRENCY", "2")))
                branch_threads = _compute_r_threads(concurrency)
                sem = asyncio.Semaphore(concurrency)
                branch_defs = [s for s in STEP_DEFINITIONS if s[0] in BRANCH_STEPS]
                logger.info(
                    "Running branch steps %s with concurrency=%d (threads/step=%d)",
                    [s[0] for s in branch_defs], concurrency, branch_threads,
                )
                results = await asyncio.gather(*[
                    _run_step_with_skip(
                        project_id, run_id, n, nm, sc, logger, sem, thread_budget=branch_threads
                    )
                    for n, nm, sc in branch_defs
                ], return_exceptions=True)

                failed_steps: list[int] = []
                for (n, nm, _sc), res in zip(branch_defs, results, strict=True):
                    if isinstance(res, BaseException):
                        logger.error("Branch step %d (%s) raised: %r", n, nm, res)
                        failed_steps.append(n)
                    elif res is not True:
                        failed_steps.append(n)
                if failed_steps:
                    first = min(failed_steps)
                    await _finish_run(run_id, "failed",
                        failed_at_step=first,
                        error_summary=f"Branch step(s) {failed_steps} failed")
                    return

                # Step 12 (report) depends on all branch outputs — run last.
                step12 = next((s for s in STEP_DEFINITIONS if s[0] == 12), None)
                if step12 is not None:
                    ok = await _run_step_with_skip(
                        project_id, run_id, step12[0], step12[1], step12[2], logger)
                    if not ok:
                        await _finish_run(run_id, "failed",
                            failed_at_step=12,
                            error_summary="Step 12 (报告生成) failed")
                        return

                await _finish_run(run_id, "completed")
                await _set_project_result(project_id)
                logger.info("Pipeline completed for project %s", project_id)
                return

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

            # Step 6 just produced fresh auto-annotations → invalidate prior
            # confirmation so the user has to re-review with the new labels.
            if step_num == 6:
                await Project.get_motor_collection().update_one(
                    {"_id": PydanticObjectId(project_id)},
                    {"$set": {"annotation_confirmed": False, "annotation_confirmed_at": None}},
                )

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
            # Step 6 rerun → invalidate prior annotation confirmation, same as
            # pipeline_flow does. Without this, a single-step re-annotate keeps
            # stale annotation_confirmed=True and the user never sees the new
            # auto labels in AnnotationReview.
            if step_num == 6:
                await Project.get_motor_collection().update_one(
                    {"_id": PydanticObjectId(project_id)},
                    {"$set": {"annotation_confirmed": False, "annotation_confirmed_at": None, "annotation_overrides": []}},
                )
            await _finish_run(run_id, "completed")
        else:
            await _finish_run(run_id, "failed",
                failed_at_step=step_num,
                error_summary=f"Step {step_num} failed")

        logger.info("Step-run %d finished ok=%s", step_num, ok)

    finally:
        client.close()
