"""Zombie task sweeper — multi-pod aware.

When a backend or celery worker pod is killed mid-pipeline, DB rows with
status="running" become permanent zombies — the UI shows them running
forever and no retry button is offered.

Key design constraint: in a multi-pod / multi-replica deployment, a single
pod restart MUST NOT fail tasks owned by sibling pods. We track ownership
by recording on each running step:

    step.celery_task_id   — the Celery task id currently executing it
    step.worker_hostname  — e.g. "celery@analysis-worker-7d4f-abc"

Two entry points:

  reconcile_via_ping()    Called at backend startup (and could be periodic).
        Pings the celery cluster, learns the set of alive worker hostnames,
        and fails only steps whose owner worker is NOT in that set.
        If celery is completely unreachable (no replies), assumes the whole
        cluster is down and fails everything.

  reconcile_for_hostname(hostname)
        Called from the worker_ready signal with that worker's own
        hostname. A freshly started worker cannot own any in-flight task,
        so every running step attributed to it is by definition a zombie.
        Sibling workers' tasks are untouched.

Both leave step.status="failed" with a clear error_message so the existing
"运行此步" retry button on the progress page handles the rest — no
frontend changes needed.
"""
from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Iterable, Optional

from motor.motor_asyncio import AsyncIOMotorClient
from beanie import init_beanie

from config import settings
from models import ALL_MODELS
from models.project import Project

log = logging.getLogger(__name__)

ZOMBIE_ERROR = "服务在执行过程中重启，任务被中断，请点击重试。"


async def _sweep_with_beanie_ready(should_fail_step, reason: str) -> dict:
    """Iterate projects and write — caller MUST have beanie initialised.

    Used directly by callers that already own a live motor/beanie binding
    (e.g. the backend FastAPI lifespan). Creating a second client here and
    re-initialising beanie against it would silently rebind beanie's
    global state, and closing that second client in a `finally` would
    leave the entire app talking to a closed MongoClient — every
    subsequent request would crash with
    `pymongo.errors.InvalidOperation: Cannot use MongoClient after close`.
    """
    now = datetime.now(timezone.utc)
    projects_touched = 0
    steps_failed = 0

    running_projects = await Project.find(
        {"$or": [{"status": "running"}, {"steps.status": "running"}]}
    ).to_list()

    for proj in running_projects:
        changed = False
        had_running = False
        still_running = False
        for step in proj.steps:
            if step.status != "running":
                continue
            had_running = True
            if should_fail_step(step):
                step.status = "failed"
                step.finished_at = now
                step.error_message = ZOMBIE_ERROR
                steps_failed += 1
                changed = True
            else:
                still_running = True

        # Demote project to "failed" only if it had running steps AND
        # none of them survived. Otherwise leave project status alone —
        # a sibling pod may still be progressing it.
        if proj.status == "running" and had_running and not still_running:
            proj.status = "failed"
            if not proj.error_message:
                proj.error_message = ZOMBIE_ERROR
            changed = True

        if changed:
            await proj.save()
            projects_touched += 1

    log.warning(
        "zombie_sweep(%s): %d projects touched, %d steps failed",
        reason, projects_touched, steps_failed,
    )
    return {"projects": projects_touched, "steps": steps_failed, "reason": reason}


async def _sweep_standalone(should_fail_step, reason: str) -> dict:
    """Same as _sweep_with_beanie_ready but owns its own client + beanie
    binding. For callers (celery worker_ready signal) where beanie was
    never initialised in this process.
    """
    client = AsyncIOMotorClient(settings.mongo_uri)
    try:
        await init_beanie(database=client[settings.mongo_db], document_models=ALL_MODELS)
        return await _sweep_with_beanie_ready(should_fail_step, reason)
    finally:
        client.close()


def _alive_hostnames(timeout: float) -> Optional[set[str]]:
    """Return set of alive worker hostnames, or None if broker/ping fails."""
    try:
        from tasks.celery_app import celery_app
        replies = celery_app.control.ping(timeout=timeout)
    except Exception as e:
        log.warning("celery ping raised: %s", e)
        return None
    if replies is None:
        return None
    alive: set[str] = set()
    for entry in replies:
        # entry shape: {"celery@host": {"ok": "pong"}}
        for hostname in entry.keys():
            alive.add(hostname)
    return alive


async def reconcile_via_ping(timeout: float = 2.0) -> dict:
    """Sweep based on which workers are currently alive in the cluster.

    REQUIRES: beanie already initialised by the caller (FastAPI lifespan).
    """
    alive = _alive_hostnames(timeout=timeout)

    if not alive:
        return await _sweep_with_beanie_ready(lambda s: True, reason="cluster_unreachable")

    def should_fail(step) -> bool:
        # Empty worker_hostname = legacy row or just-dispatched not yet
        # picked up; leave alone when at least one worker is alive.
        if not step.worker_hostname:
            return False
        return step.worker_hostname not in alive

    return await _sweep_with_beanie_ready(should_fail, reason=f"alive={len(alive)}")


async def reconcile_for_hostname(hostname: str) -> dict:
    """Sweep every running step owned by `hostname`. Opens its own client
    (called from celery worker_ready where beanie is not yet bound).
    """
    if not hostname:
        log.warning("reconcile_for_hostname called with empty hostname; skipping")
        return {"projects": 0, "steps": 0, "reason": "no_hostname"}
    return await _sweep_standalone(
        lambda s: s.worker_hostname == hostname,
        reason=f"worker_ready:{hostname}",
    )
