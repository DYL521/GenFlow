import subprocess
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
from models.project import Project, StepProgress
from models import ALL_MODELS
from tasks.celery_app import celery_app

STEPS = [
    (1,  "数据解析",         "01_parse_data.R"),
    (2,  "质量控制",         "02_qc_filter.R"),
    (3,  "标准化",           "03_normalize.R"),
    (4,  "批次矫正 (Harmony)","04_batch_correct.R"),
    (5,  "降维 & 聚类",      "05_clustering.R"),
    (6,  "细胞类型注释",     "06_annotation.R"),
    (7,  "细胞通讯分析",     "07_cellchat.R"),
    (8,  "EC-Mac 富集分析",  "08_enrichment_comp.R"),
    (9,  "EC 亚群分析",      "09_ec_subtype.R"),
    (10, "LSEC 亚群分析",    "10_lsec_subtype.R"),
    (11, "Mac 亚群分析",     "11_mac_subtype.R"),
    (12, "报告生成",         "12_generate_report.R"),
]

R_SCRIPTS_DIR = Path(os.environ.get("R_SCRIPTS_DIR", "")) or Path(__file__).parent.parent.parent / "r_scripts"

def _publish_progress(redis: Redis, project_id: str, step: int, step_name: str,
                       status: str, pct: int, message: str):
    event = json.dumps({
        "project_id": project_id,
        "step": step,
        "step_name": step_name,
        "status": status,
        "progress_pct": pct,
        "message": message,
        "timestamp": datetime.now(timezone.utc).isoformat()
    })
    redis.publish(f"progress:{project_id}", event)

def _run_r_script(script_name: str, project_id: str, params: dict) -> tuple[bool, str]:
    script_path = R_SCRIPTS_DIR / script_name
    if not script_path.exists():
        return False, f"Script not found: {script_path}"
    cmd = [
        "Rscript", str(script_path),
        "--project_id", project_id,
        "--params", json.dumps(params)
    ]
    env = {**os.environ, "R_SCRIPTS_DIR": str(R_SCRIPTS_DIR)}
    result = subprocess.run(cmd, capture_output=True, text=True, timeout=7200,
                            cwd=str(R_SCRIPTS_DIR), env=env)
    if result.returncode != 0:
        combined = (result.stdout + "\n" + result.stderr).strip()[-3000:]
        return False, combined or f"Script exited with code {result.returncode}"
    return True, result.stdout

async def _update_step_db(project_id: str, step_num: int, status: str,
                           pct: int, message: str):
    mongo = AsyncIOMotorClient(settings.mongo_uri)
    await init_beanie(database=mongo[settings.mongo_db], document_models=ALL_MODELS)
    proj = await Project.get(PydanticObjectId(project_id))
    if not proj:
        mongo.close()
        return
    existing = next((s for s in proj.steps if s.step == step_num), None)
    now = datetime.now(timezone.utc)
    if existing:
        existing.status = status
        existing.progress_pct = pct
        existing.message = message
        if status == "running" and not existing.started_at:
            existing.started_at = now
        if status in ("done", "failed"):
            existing.finished_at = now
    else:
        step_info = next((s for s in STEPS if s[0] == step_num), None)
        name = step_info[1] if step_info else f"Step {step_num}"
        proj.steps.append(StepProgress(
            step=step_num, name=name, status=status,
            progress_pct=pct, message=message,
            started_at=now if status == "running" else None,
            finished_at=now if status in ("done", "failed") else None
        ))
    await proj.save()
    mongo.close()

@celery_app.task(bind=True, name="tasks.pipeline.pipeline_run", max_retries=0)
def pipeline_run(self: Task, project_id: str):
    redis = Redis.from_url(settings.redis_url)
    loop = asyncio.new_event_loop()

    try:
        loop.run_until_complete(_init_project(project_id))

        for step_num, step_name, script in STEPS:
            _publish_progress(redis, project_id, step_num, step_name, "running", 0,
                              f"Starting {step_name}...")
            loop.run_until_complete(
                _update_step_db(project_id, step_num, "running", 0, f"Starting {step_name}...")
            )

            params = loop.run_until_complete(_get_project_params(project_id))
            ok, output = _run_r_script(script, project_id, params)

            if ok:
                _publish_progress(redis, project_id, step_num, step_name, "done", 100,
                                  f"{step_name} completed.")
                loop.run_until_complete(
                    _update_step_db(project_id, step_num, "done", 100, f"{step_name} completed.")
                )
            else:
                _publish_progress(redis, project_id, step_num, step_name, "failed", 0, output)
                loop.run_until_complete(
                    _update_step_db(project_id, step_num, "failed", 0, output)
                )
                loop.run_until_complete(_mark_project_failed(project_id, output))
                return

        loop.run_until_complete(_mark_project_completed(project_id))

    finally:
        loop.close()
        redis.close()

async def _init_project(project_id: str):
    mongo = AsyncIOMotorClient(settings.mongo_uri)
    await init_beanie(database=mongo[settings.mongo_db], document_models=ALL_MODELS)
    proj = await Project.get(PydanticObjectId(project_id))
    if proj:
        proj.status = "running"
        proj.steps = []
        await proj.save()
    mongo.close()

async def _get_project_params(project_id: str) -> dict:
    mongo = AsyncIOMotorClient(settings.mongo_uri)
    await init_beanie(database=mongo[settings.mongo_db], document_models=ALL_MODELS)
    proj = await Project.get(PydanticObjectId(project_id))
    params = proj.parameters if proj else {}
    if proj and proj.grouping:
        params["grouping"] = proj.grouping.model_dump()
    mongo.close()
    return params

async def _mark_project_failed(project_id: str, error: str):
    mongo = AsyncIOMotorClient(settings.mongo_uri)
    await init_beanie(database=mongo[settings.mongo_db], document_models=ALL_MODELS)
    proj = await Project.get(PydanticObjectId(project_id))
    if proj:
        proj.status = "failed"
        proj.error_message = error[:1000]
        await proj.save()
    mongo.close()

async def _mark_project_completed(project_id: str):
    mongo = AsyncIOMotorClient(settings.mongo_uri)
    await init_beanie(database=mongo[settings.mongo_db], document_models=ALL_MODELS)
    proj = await Project.get(PydanticObjectId(project_id))
    if proj:
        proj.status = "completed"
        proj.completed_at = datetime.now(timezone.utc)
        proj.result_url = f"projects/{project_id}/report/index.html"
        await proj.save()
    mongo.close()
