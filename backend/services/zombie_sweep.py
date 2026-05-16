"""Zombie task sweeper.

When the backend or the celery worker is killed mid-pipeline, the DB still
shows steps with status="running". On the next restart these become
"zombies" — the UI shows them as running forever and no retry button is
available.

This module provides two entry points:

  • sweep_all_running()   — unconditionally fails every "running" step.
        Used by the worker on startup: a freshly-started worker cannot
        possibly own any in-flight task, so anything marked running is
        guaranteed to be a leftover.

  • sweep_if_no_workers() — pings celery; only sweeps when no worker
        responds. Used by the backend on startup: if a worker is healthy
        and actively processing, we must not falsely fail its live tasks.

Both produce identical DB writes once they decide to sweep: each running
step is set to status="failed" with a clear error_message so the user can
hit the existing "运行此步" retry button.
"""
from __future__ import annotations

import logging
from datetime import datetime, timezone

from motor.motor_asyncio import AsyncIOMotorClient
from beanie import init_beanie

from config import settings
from models import ALL_MODELS
from models.project import Project

log = logging.getLogger(__name__)

ZOMBIE_ERROR = "服务在执行过程中重启，任务被中断，请点击重试。"


async def _ensure_beanie(client: AsyncIOMotorClient) -> None:
    """Idempotent beanie init (safe to call when already initialised)."""
    await init_beanie(database=client[settings.mongo_db], document_models=ALL_MODELS)


async def _do_sweep(reason: str) -> dict:
    """Perform the actual DB sweep. Returns a summary dict for logging/tests."""
    client = AsyncIOMotorClient(settings.mongo_uri)
    try:
        await _ensure_beanie(client)
        now = datetime.now(timezone.utc)
        projects_touched = 0
        steps_failed = 0

        # find every project that has at least one running step OR is itself
        # marked running — both states need cleanup
        running_projects = await Project.find(
            {"$or": [{"status": "running"}, {"steps.status": "running"}]}
        ).to_list()

        for proj in running_projects:
            changed = False
            for step in proj.steps:
                if step.status == "running":
                    step.status = "failed"
                    step.finished_at = now
                    step.error_message = ZOMBIE_ERROR
                    steps_failed += 1
                    changed = True
            # If the project was marked running, downgrade it so the UI does
            # not block other actions (delete, re-run, etc.).
            if proj.status == "running":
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
    finally:
        client.close()


async def sweep_all_running(reason: str = "worker_restart") -> dict:
    """Unconditionally fail every 'running' step. Safe at worker startup."""
    return await _do_sweep(reason)


async def sweep_if_no_workers(timeout: float = 2.0) -> dict:
    """Sweep only when no celery worker responds to a ping.

    Used by the backend on startup. If workers are alive we assume their
    in-flight tasks are real and leave them alone.
    """
    from tasks.celery_app import celery_app  # local import: avoid cycle

    try:
        # ping returns None on timeout, [] when no workers, or [{worker: pong}]
        replies = celery_app.control.ping(timeout=timeout)
    except Exception as e:  # broker down, etc.
        log.warning("zombie_sweep: celery ping failed (%s), sweeping anyway", e)
        replies = None

    alive = bool(replies)
    if alive:
        log.info("zombie_sweep: %d worker(s) alive, skipping sweep", len(replies or []))
        return {"projects": 0, "steps": 0, "reason": "workers_alive"}

    return await _do_sweep("no_workers_on_backend_start")
