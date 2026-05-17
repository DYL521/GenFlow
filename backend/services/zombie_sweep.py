# backend/services/zombie_sweep.py
"""
Zombie sweep — queries PipelineRun instead of Project.status.

A run is a zombie when:
  status == 'running'  AND  heartbeat_at is older than THRESHOLD  AND
  the owning worker is no longer alive (or Celery is unreachable).

reconcile_via_ping()        — called at backend startup; pings Celery.
reconcile_for_hostname(h)   — called from celery worker_ready signal.
"""
from __future__ import annotations

import logging
from datetime import datetime, timezone, timedelta
from typing import Optional

from motor.motor_asyncio import AsyncIOMotorClient
from beanie import init_beanie, PydanticObjectId

from config import settings
from models import ALL_MODELS
from models.project import Project
from models.run import PipelineRun

log = logging.getLogger(__name__)

ZOMBIE_HEARTBEAT_THRESHOLD_S = 120
ZOMBIE_ERROR = "服务在执行过程中重启，任务被中断，请点击重试。"


async def _kill_run(run: PipelineRun) -> None:
    """Mark run as failed; update step_cache for the affected project."""
    now = datetime.now(timezone.utc)
    run.status = "failed"
    run.ended_at = now
    if not run.error_summary:
        run.error_summary = ZOMBIE_ERROR
    await run.save()

    proj = await Project.get(run.project_id)
    if not proj:
        return
    changed = False
    for c in proj.step_cache:
        if c.status == "running":
            c.status = "failed"
            c.error_message = ZOMBIE_ERROR
            c.last_finished_at = now
            changed = True
    if changed:
        proj.updated_at = now
        await proj.save()


async def _sweep(should_kill, reason: str) -> dict:
    threshold = datetime.now(timezone.utc) - timedelta(seconds=ZOMBIE_HEARTBEAT_THRESHOLD_S)
    zombies = await PipelineRun.find({
        "status": "running",
        "heartbeat_at": {"$lt": threshold},
    }).to_list()

    killed = 0
    for run in zombies:
        if should_kill(run):
            log.warning("zombie_sweep: killing run %s (project %s) reason=%s",
                        run.id, run.project_id, reason)
            await _kill_run(run)
            killed += 1

    log.info("zombie_sweep(%s): %d runs killed", reason, killed)
    return {"runs_killed": killed, "reason": reason}


async def _sweep_standalone(should_kill, reason: str) -> dict:
    client = AsyncIOMotorClient(settings.mongo_uri)
    try:
        await init_beanie(database=client[settings.mongo_db], document_models=ALL_MODELS)
        return await _sweep(should_kill, reason)
    finally:
        client.close()


def _alive_hostnames(timeout: float) -> Optional[set[str]]:
    try:
        from tasks.celery_app import celery_app
        replies = celery_app.control.ping(timeout=timeout)
    except Exception as e:
        log.warning("celery ping raised: %s", e)
        return None
    if not replies:
        return None
    alive: set[str] = set()
    for entry in (replies or []):
        for hostname in entry.keys():
            alive.add(hostname)
    return alive


async def reconcile_via_ping(timeout: float = 2.0) -> dict:
    """REQUIRES: beanie already initialised (FastAPI lifespan)."""
    alive = _alive_hostnames(timeout=timeout)
    if not alive:
        return await _sweep(lambda r: True, reason="cluster_unreachable")

    def should_kill(run: PipelineRun) -> bool:
        if not run.worker_hostname:
            return False
        return run.worker_hostname not in alive

    return await _sweep(should_kill, reason=f"alive={len(alive)}")


async def reconcile_for_hostname(hostname: str) -> dict:
    """Opens its own client — called from celery worker_ready."""
    if not hostname:
        return {"runs_killed": 0, "reason": "no_hostname"}
    return await _sweep_standalone(
        lambda r: r.worker_hostname == hostname,
        reason=f"worker_ready:{hostname}",
    )
