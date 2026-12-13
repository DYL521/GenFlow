"""Helpers shared by the /api/projects/* routers (projects, drafts, annotation, results)."""
from datetime import timezone
from typing import Optional

from beanie import PydanticObjectId
from fastapi import HTTPException

from models.project import (
    Project,
)
from models.run import PipelineRun
from models.user import User

# ── Helpers ──────────────────────────────────────────────────────────────────

def aware_iso(dt) -> Optional[str]:
    """ISO string with an explicit UTC offset. Mongo round-trips datetimes as
    tz-naive UTC; without re-attaching tzinfo the bare ISO (e.g.
    `2026-06-03T12:38:00`) gets parsed by the browser as *local* time, which on
    a UTC+8 machine inflates "elapsed since start" by 8h. Mirrors runs.py._aware."""
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.isoformat()


async def get_owned_project(project_id: str, user: User) -> Project:
    proj = await Project.get(PydanticObjectId(project_id))
    if not proj or proj.user_id != user.id:
        raise HTTPException(404, "Project not found")
    return proj


async def active_run(project_id: str) -> Optional[PipelineRun]:
    return await PipelineRun.find_one({
        "project_id": PydanticObjectId(project_id),
        "status": "running",
    })


_UNSET = object()


async def project_out(proj: Project, active=_UNSET) -> dict:
    # `active` may be supplied by the caller (batched lookup) to avoid an
    # N+1 query when serializing a list; otherwise fetch it per-project.
    if active is _UNSET:
        active = await active_run(str(proj.id))
    cache = proj.step_cache or []
    any_step_running = any(c.status == "running" for c in cache)

    pipeline_status = "running" if active else "idle"

    # Annotation gate: step 6 done + user hasn't confirmed → paused state.
    # Surfaced separately so the UI can show a "Review annotations" CTA
    # instead of an ambiguous "partial".
    step6 = next((c for c in cache if c.step == 6), None)
    awaiting_review = (
        proj.require_annotation_review
        and step6 is not None
        and step6.status == "done"
        and not proj.annotation_confirmed
        and not any_step_running
        and pipeline_status == "idle"
        and not all(c.status in ("done", "skipped") for c in cache)
    )

    if pipeline_status == "running" or any_step_running:
        display = "running"
    elif awaiting_review:
        display = "awaiting_review"
    elif all(c.status in ("done", "skipped") for c in cache) and cache:
        display = "completed"
    elif any(c.status == "failed" for c in cache):
        display = "failed"
    elif any(c.status == "stale" for c in cache):
        display = "stale"
    elif any(c.status == "done" for c in cache):
        display = "partial"
    else:
        display = "idle"

    return {
        "id": str(proj.id),
        "name": proj.name,
        "description": proj.description,
        "tissue_preset": proj.tissue_preset,
        "grouping": proj.grouping,
        "created_at": aware_iso(proj.created_at),
        "updated_at": aware_iso(proj.updated_at),
        "result_url": proj.result_url,
        "pipeline_status": pipeline_status,
        "display_status": display,
        "can_run": pipeline_status == "idle" and not any_step_running,
        "current_run_id": str(proj.current_run_id) if proj.current_run_id else None,
        "steps_done": sum(1 for c in cache if c.status == "done"),
        "steps_total": len(cache),
        "step_cache": [
            {
                **c.model_dump(),
                # Per-step resolved params (defaults + user overrides). Without
                # this the /new page can't restore a saved config on a device
                # that has no localStorage draft — fromBackendStepParams reads
                # step_cache[*].params, which the frontend type already expects.
                "params": proj.get_step_params(c.step),
                "last_started_at": aware_iso(c.last_started_at),
                "last_finished_at": aware_iso(c.last_finished_at),
            }
            for c in cache
        ],
        "annotation_confirmed": proj.annotation_confirmed,
        "annotation_confirmed_at": aware_iso(getattr(proj, "annotation_confirmed_at", None))
        if proj.annotation_confirmed else None,
        "awaiting_annotation_review": awaiting_review,
        # Wall-clock start of the currently active run (None when idle) so
        # the Progress page can show "elapsed since pipeline started"
        # instead of "elapsed since page mount" — fixes the timer reset
        # on every reload bug.
        "current_run_started_at": aware_iso(active.started_at) if active else None,
    }
