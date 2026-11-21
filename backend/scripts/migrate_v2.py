#!/usr/bin/env python3
"""
Migrate existing projects to the v2 schema.

For each Project with the old layout (project.status, project.steps[]):
  1. Build the new step_params and step_cache fields.
  2. If the project has any done/failed steps, synthesise a historical
     PipelineRun so history is not lost.
  3. Remove old fields (status, steps, error_message, completed_at,
     global_params) from the raw document.

Run once inside the backend container:
  python scripts/migrate_v2.py

Safe to re-run: already-migrated projects (missing old 'steps' field) are
skipped.
"""
import asyncio
import os
import sys
from datetime import datetime, timezone

from motor.motor_asyncio import AsyncIOMotorClient
from beanie import init_beanie, PydanticObjectId

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from config import settings
from models import ALL_MODELS
from models.project import Project, StepCache, FileRef, STEP_DEFINITIONS, STEP_DEFAULT_PARAMS
from models.run import PipelineRun, StepState


async def main():
    client = AsyncIOMotorClient(settings.mongo_uri)
    await init_beanie(database=client[settings.mongo_db], document_models=ALL_MODELS)

    col = Project.get_motor_collection()
    # Find projects still carrying the old 'steps' array
    old_docs = await col.find({"steps": {"$exists": True}}).to_list(None)
    print(f"Found {len(old_docs)} project(s) to migrate.")

    step_name_map = {num: name for num, name, _ in STEP_DEFINITIONS}

    for doc in old_docs:
        pid = doc["_id"]
        old_steps = doc.get("steps", [])
        old_status = doc.get("status", "pending")
        print(f"  Migrating project {pid} ({doc.get('name', '?')}) status={old_status} steps={len(old_steps)}")

        # ── Build step_params ──────────────────────────────────────────────
        step_params: dict[str, dict] = {}
        for s in old_steps:
            n = s.get("step")
            p = s.get("params") or {}
            if p:
                step_params[str(n)] = p

        # ── Build step_cache ───────────────────────────────────────────────
        step_cache_docs = []
        for s in old_steps:
            n = s.get("step", 0)
            status = s.get("status", "pending")
            stale = s.get("stale", False)
            if stale and status == "done":
                status = "stale"
            outputs_raw = s.get("outputs") or []
            outputs = [FileRef(**o) for o in outputs_raw]
            started = s.get("started_at")
            finished = s.get("finished_at")
            step_cache_docs.append(StepCache(
                step=n,
                name=s.get("name") or step_name_map.get(n, f"Step {n}"),
                status=status,
                stale=stale,
                run_count=s.get("run_count", 0),
                outputs=outputs,
                last_started_at=started,
                last_finished_at=finished,
                error_message=s.get("error_message", ""),
                log_key=s.get("error_log_key", ""),
            ))

        step_cache_docs.sort(key=lambda c: c.step)

        # ── Synthesise a PipelineRun if project was ever executed ──────────
        run_id = None
        any_run = any(s.get("run_count", 0) > 0 for s in old_steps)
        if any_run:
            started_at = min(
                (s["started_at"] for s in old_steps if s.get("started_at")),
                default=doc.get("created_at", datetime.now(timezone.utc)),
            )
            ended_at = doc.get("completed_at") or max(
                (s["finished_at"] for s in old_steps if s.get("finished_at")),
                default=None,
            )
            final_status = {
                "completed": "completed",
                "failed": "failed",
            }.get(old_status, "completed" if all(
                s.get("status") in ("done", "skipped") for s in old_steps
            ) else "failed")

            ss_list = []
            for s in old_steps:
                n = s.get("step", 0)
                outs = [FileRef(**o) for o in (s.get("outputs") or [])]
                ss_list.append(StepState(
                    step=n,
                    name=s.get("name") or step_name_map.get(n, f"Step {n}"),
                    status=s.get("status", "pending"),
                    params_snapshot=s.get("params") or {},
                    outputs=outs,
                    started_at=s.get("started_at"),
                    finished_at=s.get("finished_at"),
                    error_message=s.get("error_message", ""),
                    log_key=s.get("error_log_key", ""),
                    celery_task_id=s.get("celery_task_id", ""),
                    worker_hostname=s.get("worker_hostname", ""),
                ))

            failed_step = next(
                (s.get("step") for s in old_steps if s.get("status") == "failed"),
                None,
            )
            owner_id = doc.get("user_id", PydanticObjectId())
            run = PipelineRun(
                project_id=pid,
                run_number=1,
                run_type="full",
                status=final_status,
                started_at=started_at,
                ended_at=ended_at,
                heartbeat_at=ended_at or started_at,
                triggered_by=owner_id,
                failed_at_step=failed_step,
                step_states=ss_list,
            )
            await run.insert()
            run_id = run.id
            for sc in step_cache_docs:
                matching = next((ss for ss in ss_list if ss.step == sc.step), None)
                if matching and matching.log_key:
                    sc.log_key = matching.log_key
                if run_id:
                    sc.last_run_id = str(run_id)

        # ── Write new fields + unset old fields ───────────────────────────
        cache_dicts = [sc.model_dump() for sc in step_cache_docs]
        update: dict = {
            "$set": {
                "step_params": step_params,
                "step_cache": cache_dicts,
                "updated_at": datetime.now(timezone.utc),
            },
            "$unset": {
                "status": "",
                "steps": "",
                "error_message": "",
                "completed_at": "",
                "global_params": "",
            },
        }
        if run_id is not None:
            update["$set"]["current_run_id"] = run_id

        await col.update_one({"_id": pid}, update)
        print(f"    migrated (synthesised run: {run_id})")

    print("Migration complete.")
    client.close()


if __name__ == "__main__":
    asyncio.run(main())
