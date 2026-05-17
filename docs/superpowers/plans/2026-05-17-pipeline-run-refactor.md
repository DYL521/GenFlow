# Pipeline Run Refactor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the single flat `Project` document (with embedded `steps[]` and `status`) with a clean three-layer schema: `Project` (config only) + `PipelineRun` (one doc per execution) + `StepState` (embedded in PipelineRun), so run history is preserved, zombie detection is reliable, and pipeline-run vs single-step-run are unambiguous.

**Architecture:** `Project` becomes pure config + a `step_cache[]` snapshot for fast UI reads. Every execution (full pipeline or single step) creates a `PipelineRun` document with 12 embedded `StepState` records. Zombie detection queries `PipelineRun.heartbeat_at` instead of `Project.status`. A migration script converts existing data in-place.

**Tech Stack:** Python 3.11, FastAPI, Beanie (MongoDB ODM), Motor, Celery, Redis pub/sub, Next.js 14 (TypeScript), Ant Design.

---

## File Map

### Backend — new / replaced

| File | Action | Responsibility |
|------|--------|----------------|
| `backend/models/run.py` | **Create** | `PipelineRun` + `StepState` Beanie documents |
| `backend/models/project.py` | **Rewrite** | `Project` config-only model + `StepCache` |
| `backend/models/__init__.py` | **Update** | Export new models |
| `backend/api/runs.py` | **Create** | `POST /runs`, `DELETE /runs/{id}`, `POST /runs/{id}/reset`, `GET /runs` |
| `backend/api/projects.py` | **Update** | Remove step-state logic; add `can_run` derived fields |
| `backend/api/steps.py` | **Update** | Params CRUD + log/file serving only (no run logic) |
| `backend/tasks/pipeline.py` | **Rewrite** | `pipeline_run(pid, run_id)` + `step_run(pid, run_id, step_num)` |
| `backend/services/zombie_sweep.py` | **Rewrite** | Query `PipelineRun` instead of `Project.status` |
| `backend/main.py` | **Update** | Register runs router |
| `backend/scripts/migrate_v2.py` | **Create** | One-time migration: Project → new schema + synthesise PipelineRun history |

### Frontend — updated

| File | Action |
|------|--------|
| `frontend/lib/api.ts` | New types (`PipelineRun`, `StepState`, updated `Project`) + new API calls |
| `frontend/app/projects/[id]/progress/page.tsx` | Use new `pipeline_status`, show run history, cancel / reset buttons |
| `frontend/app/dashboard/page.tsx` | Derive status from `step_cache` not `project.status` |

---

## Task 1 — New backend models

**Files:**
- Create: `backend/models/run.py`
- Rewrite: `backend/models/project.py`
- Update: `backend/models/__init__.py`

- [ ] **Step 1: Create `backend/models/run.py`**

```python
# backend/models/run.py
from __future__ import annotations
from datetime import datetime, timezone
from typing import Optional, List
from beanie import Document, PydanticObjectId
from pydantic import BaseModel, Field
from models.project import FileRef   # reuse existing FileRef


class StepState(BaseModel):
    """One entry per pipeline step, embedded in PipelineRun."""
    step: int
    name: str
    status: str = "pending"          # pending|skipped|running|done|failed
    params_snapshot: dict = {}       # step params as used at run time
    inputs: List[FileRef] = []
    outputs: List[FileRef] = []
    started_at: Optional[datetime] = None
    finished_at: Optional[datetime] = None
    error_message: str = ""
    log_key: str = ""                # relative path to log file on disk
    skipped_reason: str = ""        # "already_done" | "user_skipped" | ""
    celery_task_id: str = ""
    worker_hostname: str = ""

    @property
    def duration_seconds(self) -> Optional[float]:
        if self.started_at and self.finished_at:
            return (self.finished_at - self.started_at).total_seconds()
        return None


class PipelineRun(Document):
    """One document per execution (full pipeline or single step)."""
    project_id: PydanticObjectId
    run_number: int                  # 1-based, per-project counter
    run_type: str                    # "full" | "step"
    triggered_step: Optional[int] = None   # for step runs
    force: bool = False

    status: str = "running"          # running|completed|failed|cancelled
    celery_task_id: str = ""
    worker_hostname: str = ""

    started_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    ended_at: Optional[datetime] = None
    heartbeat_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))

    triggered_by: PydanticObjectId
    failed_at_step: Optional[int] = None
    error_summary: str = ""

    step_states: List[StepState] = []

    class Settings:
        name = "pipeline_runs"
        indexes = [
            "project_id",
            [("project_id", 1), ("status", 1)],
            [("project_id", 1), ("run_number", -1)],
            "heartbeat_at",
        ]
```

- [ ] **Step 2: Rewrite `backend/models/project.py`**

Replace the entire file with the following. `STEP_DEFINITIONS`, `STEP_DEFAULT_PARAMS`, `STEP_PARAM_SCHEMA` and `FileRef` stay unchanged. `PipelineStep` is removed. `Project` loses `status`, `steps`, `error_message`, `completed_at`, `global_params` and gains `step_params`, `step_cache`, `current_run_id`, `updated_at`.

```python
# backend/models/project.py
from __future__ import annotations
from datetime import datetime, timezone
from typing import Optional, List
from beanie import Document, PydanticObjectId
from pydantic import BaseModel, Field


# ── Shared sub-models ────────────────────────────────────────────────────────

class GroupDef(BaseModel):
    name: str
    color: str

class SampleMeta(BaseModel):
    sample_id: str
    name: str
    group: str
    oss_prefix: Optional[str] = None

class GroupingConfig(BaseModel):
    groups: List[GroupDef] = []
    samples: List[SampleMeta] = []
    control_group: Optional[str] = None
    disease_group: Optional[str] = None

class FileRef(BaseModel):
    key: str
    filename: str
    size_bytes: int = 0
    file_type: str   # rds | png | pdf | csv | html | log


# ── Step cache (denormalised snapshot for fast UI reads) ─────────────────────

class StepCache(BaseModel):
    """Mirrors the last-known state of each step; updated after every step transition."""
    step: int
    name: str
    status: str = "pending"   # pending|ready|running|done|failed|stale
    stale: bool = False
    run_count: int = 0        # total executions across all runs
    outputs: List[FileRef] = []
    last_started_at: Optional[datetime] = None
    last_finished_at: Optional[datetime] = None
    last_run_id: Optional[str] = None   # str(ObjectId)
    error_message: str = ""
    log_key: str = ""

    @property
    def duration_seconds(self) -> Optional[float]:
        if self.last_started_at and self.last_finished_at:
            return (self.last_finished_at - self.last_started_at).total_seconds()
        return None


# ── Project (config + cache, no runtime state) ───────────────────────────────

class Project(Document):
    user_id: PydanticObjectId
    name: str
    description: str = ""
    grouping: Optional[GroupingConfig] = None

    # Per-step user-configured params: {"1": {...}, "2": {...}, ...}
    step_params: dict = {}

    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))

    # Denormalised step state for fast UI rendering
    step_cache: List[StepCache] = []

    # Points to the most recent PipelineRun (any status)
    current_run_id: Optional[PydanticObjectId] = None

    result_url: Optional[str] = None

    def init_step_cache(self):
        """Populate step_cache with all 12 steps in pending/ready state."""
        self.step_cache = [
            StepCache(step=num, name=name,
                      status="ready" if num == 1 else "pending")
            for num, name, _ in STEP_DEFINITIONS
        ]

    def get_step_params(self, step_num: int) -> dict:
        defaults = dict(STEP_DEFAULT_PARAMS.get(step_num, {}))
        defaults.update(self.step_params.get(str(step_num), {}))
        return defaults

    class Settings:
        name = "projects"


# ── Pipeline step catalogue (unchanged) ─────────────────────────────────────

STEP_DEFAULT_PARAMS: dict = {
    1:  {"min_cells": 3, "min_features": 200, "genome": "GRCh38"},
    2:  {"min_genes": 200, "max_genes": 6000, "max_mt_pct": 20},
    3:  {"method": "LogNormalize", "n_variable_features": 2000},
    4:  {"enable_harmony": True, "batch_key": "sample"},
    5:  {"n_pcs": 30, "resolution": 0.5, "n_neighbors": 20},
    6:  {"marker_source": "builtin", "min_pct": 0.25},
    7:  {"database": "human", "min_cells": 10},
    8:  {"organism": "human", "pvalue_cutoff": 0.05, "qvalue_cutoff": 0.2},
    9:  {"subtype_resolution": 0.3},
    10: {"subtype_resolution": 0.3},
    11: {"subtype_resolution": 0.3},
    12: {"title": ""},
}

STEP_PARAM_SCHEMA: dict = {
    1: [
        {"key": "min_cells",    "label": "最少细胞数",      "type": "int",    "desc": "基因至少在几个细胞中表达"},
        {"key": "min_features", "label": "最少基因数",      "type": "int",    "desc": "细胞至少检测到几个基因"},
        {"key": "genome",       "label": "参考基因组",      "type": "select", "options": ["GRCh38", "GRCm38"], "desc": "物种参考基因组版本"},
    ],
    2: [
        {"key": "min_genes",    "label": "最少基因数",           "type": "int",   "desc": "过滤低质量细胞"},
        {"key": "max_genes",    "label": "最多基因数",           "type": "int",   "desc": "过滤双联体"},
        {"key": "max_mt_pct",   "label": "线粒体比例上限 (%)",   "type": "float", "desc": "过滤死亡细胞"},
    ],
    3: [
        {"key": "method",               "label": "标准化方法", "type": "select", "options": ["LogNormalize", "SCTransform"], "desc": "SCTransform 适合多样本"},
        {"key": "n_variable_features",  "label": "高变基因数", "type": "int",    "desc": "用于降维的特征基因数"},
    ],
    4: [
        {"key": "enable_harmony", "label": "启用 Harmony", "type": "bool", "desc": "多样本时建议开启"},
        {"key": "batch_key",      "label": "批次字段",     "type": "str",  "desc": "样本元数据中表示批次的列名"},
    ],
    5: [
        {"key": "n_pcs",       "label": "PCA 主成分数", "type": "int",   "desc": "建议 20-50"},
        {"key": "resolution",  "label": "聚类分辨率",   "type": "float", "desc": "越大聚类数越多 (0.1-2.0)"},
        {"key": "n_neighbors", "label": "近邻数",       "type": "int",   "desc": "UMAP 近邻数 (10-30)"},
    ],
    6: [
        {"key": "marker_source", "label": "标记基因库",     "type": "select", "options": ["builtin", "custom"], "desc": "builtin 为内置肝脏细胞库"},
        {"key": "min_pct",       "label": "最低表达比例",   "type": "float",  "desc": "marker 基因最低表达细胞比例"},
    ],
    7: [
        {"key": "database",  "label": "CellChat 数据库", "type": "select", "options": ["human", "mouse"], "desc": "对应物种的配受体数据库"},
        {"key": "min_cells", "label": "最少细胞数",      "type": "int",    "desc": "细胞类型至少需要的细胞数"},
    ],
    8: [
        {"key": "organism",       "label": "物种",       "type": "select", "options": ["human", "mouse"], "desc": "GO/KEGG 注释物种"},
        {"key": "pvalue_cutoff",  "label": "P 值阈值",   "type": "float",  "desc": "富集显著性阈值"},
        {"key": "qvalue_cutoff",  "label": "Q 值阈值",   "type": "float",  "desc": "FDR 校正后阈值"},
    ],
    9:  [{"key": "subtype_resolution", "label": "亚群分辨率", "type": "float", "desc": "EC 亚群聚类分辨率"}],
    10: [{"key": "subtype_resolution", "label": "亚群分辨率", "type": "float", "desc": "LSEC 亚群聚类分辨率"}],
    11: [{"key": "subtype_resolution", "label": "亚群分辨率", "type": "float", "desc": "Mac 亚群聚类分辨率"}],
    12: [{"key": "title", "label": "报告标题", "type": "str", "desc": "留空则使用项目名称"}],
}

STEP_DEFINITIONS = [
    (1,  "数据解析",           "01_parse_data.R"),
    (2,  "质量控制",           "02_qc_filter.R"),
    (3,  "标准化",             "03_normalize.R"),
    (4,  "批次矫正 (Harmony)", "04_batch_correct.R"),
    (5,  "降维 & 聚类",        "05_clustering.R"),
    (6,  "细胞类型注释",       "06_annotation.R"),
    (7,  "细胞通讯分析",       "07_cellchat.R"),
    (8,  "EC-Mac 富集分析",    "08_enrichment_comp.R"),
    (9,  "EC 亚群分析",        "09_ec_subtype.R"),
    (10, "LSEC 亚群分析",      "10_lsec_subtype.R"),
    (11, "Mac 亚群分析",       "11_mac_subtype.R"),
    (12, "报告生成",           "12_generate_report.R"),
]
```

- [ ] **Step 3: Update `backend/models/__init__.py`**

```python
# backend/models/__init__.py
from .user import User
from .project import Project
from .run import PipelineRun

ALL_MODELS = [User, Project, PipelineRun]
```

- [ ] **Step 4: Commit**

```bash
git add backend/models/run.py backend/models/project.py backend/models/__init__.py
git commit -m "feat: new Project/PipelineRun/StepState three-layer models"
```

---

## Task 2 — Migration script

**Files:**
- Create: `backend/scripts/migrate_v2.py`

- [ ] **Step 1: Create the migration script**

```python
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

        # Sort by step number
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
            # Use a dummy user_id (the project owner)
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
            # Back-fill log_key in step_cache from synthesised run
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
        print(f"    ✓ migrated (synthesised run: {run_id})")

    print("Migration complete.")
    client.close()


if __name__ == "__main__":
    asyncio.run(main())
```

- [ ] **Step 2: Commit**

```bash
git add backend/scripts/migrate_v2.py
git commit -m "feat: v2 migration script (Project → three-layer schema)"
```

---

## Task 3 — New runs API

**Files:**
- Create: `backend/api/runs.py`

- [ ] **Step 1: Create `backend/api/runs.py`**

```python
# backend/api/runs.py
"""
Runs API — one PipelineRun document per execution.

POST   /api/projects/{id}/runs          → create run (full or step)
GET    /api/projects/{id}/runs          → list runs for project
GET    /api/projects/{id}/runs/current  → latest active run
DELETE /api/projects/{id}/runs/{run_id} → cancel
POST   /api/projects/{id}/runs/{run_id}/reset → force-clear zombie
"""
from __future__ import annotations

import asyncio
from datetime import datetime, timezone, timedelta
from typing import Optional, List
from fastapi import APIRouter, HTTPException, Depends
from beanie import PydanticObjectId
from pydantic import BaseModel

from models.project import Project, StepCache, STEP_DEFINITIONS, STEP_DEFAULT_PARAMS
from models.run import PipelineRun, StepState
from models.user import User
from services.jwt_service import get_current_user
from config import settings

router = APIRouter()

ZOMBIE_HEARTBEAT_THRESHOLD_S = 120   # 2 min without heartbeat → zombie


# ── Helpers ──────────────────────────────────────────────────────────────────

async def _get_proj(project_id: str, user: User) -> Project:
    proj = await Project.get(PydanticObjectId(project_id))
    if not proj or proj.user_id != user.id:
        raise HTTPException(404, "Project not found")
    return proj


async def _active_run(project_id: str) -> Optional[PipelineRun]:
    return await PipelineRun.find_one({
        "project_id": PydanticObjectId(project_id),
        "status": "running",
    })


def _run_out(run: PipelineRun) -> dict:
    now = datetime.now(timezone.utc)
    age_s = (now - run.heartbeat_at).total_seconds()
    return {
        "id": str(run.id),
        "run_number": run.run_number,
        "run_type": run.run_type,
        "triggered_step": run.triggered_step,
        "force": run.force,
        "status": run.status,
        "started_at": run.started_at.isoformat(),
        "ended_at": run.ended_at.isoformat() if run.ended_at else None,
        "heartbeat_at": run.heartbeat_at.isoformat(),
        "is_zombie": run.status == "running" and age_s > ZOMBIE_HEARTBEAT_THRESHOLD_S,
        "failed_at_step": run.failed_at_step,
        "error_summary": run.error_summary,
        "step_states": [
            {
                "step": ss.step,
                "name": ss.name,
                "status": ss.status,
                "skipped_reason": ss.skipped_reason,
                "started_at": ss.started_at.isoformat() if ss.started_at else None,
                "finished_at": ss.finished_at.isoformat() if ss.finished_at else None,
                "duration_seconds": ss.duration_seconds,
                "error_message": ss.error_message,
                "outputs": [o.model_dump() for o in ss.outputs],
            }
            for ss in run.step_states
        ],
    }


def _default_step_states(proj: Project) -> List[StepState]:
    """Build initial StepState list from project step_cache names."""
    cache_map = {c.step: c.name for c in proj.step_cache}
    return [
        StepState(
            step=num,
            name=cache_map.get(num, name),
            status="pending",
            params_snapshot=proj.get_step_params(num),
        )
        for num, name, _ in STEP_DEFINITIONS
    ]


# ── POST /runs — create a run ────────────────────────────────────────────────

class RunIn(BaseModel):
    run_type: str = "full"           # "full" | "step"
    step: Optional[int] = None       # required when run_type == "step"
    force: bool = False              # force re-run even if done; propagate stale


@router.post("/{project_id}/runs")
async def create_run(
    project_id: str,
    body: RunIn,
    user: User = Depends(get_current_user),
):
    proj = await _get_proj(project_id, user)

    # ── Guard: no active run ──────────────────────────────────────────────
    active = await _active_run(project_id)
    if active:
        raise HTTPException(400, "流水线正在运行中，请等待完成或取消后再试")

    # ── Guard: no step currently running (step_cache check) ──────────────
    if any(c.status == "running" for c in proj.step_cache):
        raise HTTPException(400, "有步骤正在单独运行，请等待完成")

    # ── Guard: grouping + files ───────────────────────────────────────────
    if not proj.grouping or not proj.grouping.samples:
        raise HTTPException(400, "请先完成样本分组配置")
    active_samples = [s for s in proj.grouping.samples if s.group]
    if not active_samples:
        raise HTTPException(400, "至少需要一个已分配分组的样本")
    missing = [s.name for s in active_samples if not s.oss_prefix]
    if missing:
        raise HTTPException(400, f"以下样本缺少数据文件，请重新上传：{', '.join(missing)}")

    # ── Guard: step-run specific ──────────────────────────────────────────
    if body.run_type == "step":
        if not body.step:
            raise HTTPException(400, "单步运行需要指定 step 字段")
        cache = next((c for c in proj.step_cache if c.step == body.step), None)
        if not cache:
            raise HTTPException(404, f"步骤 {body.step} 不存在")
        runnable = (
            cache.stale
            or cache.status in ("ready", "failed", "done")
            or (body.step == 1 and cache.status in ("pending", "ready"))
        )
        if not runnable and not body.force:
            raise HTTPException(400, f"步骤 {body.step} 当前状态 ({cache.status}) 不可运行")

    # ── Stale propagation (before run starts) ─────────────────────────────
    if body.run_type == "step" and body.step:
        stale_changed = False
        for c in proj.step_cache:
            if c.step > body.step and c.status in ("done", "stale"):
                c.status = "stale"
                c.stale = True
                stale_changed = True
        if stale_changed:
            proj.updated_at = datetime.now(timezone.utc)
            await proj.save()

    # ── Run number ────────────────────────────────────────────────────────
    run_count = await PipelineRun.find({"project_id": proj.id}).count()
    now = datetime.now(timezone.utc)

    # ── Create PipelineRun ────────────────────────────────────────────────
    run = PipelineRun(
        project_id=proj.id,
        run_number=run_count + 1,
        run_type=body.run_type,
        triggered_step=body.step,
        force=body.force,
        status="running",
        started_at=now,
        heartbeat_at=now,
        triggered_by=user.id,
        step_states=_default_step_states(proj),
    )
    await run.insert()

    proj.current_run_id = run.id
    proj.updated_at = now
    await proj.save()

    # ── Dispatch Celery task ──────────────────────────────────────────────
    if body.run_type == "full":
        from tasks.pipeline import pipeline_run as celery_pipeline_run
        task = celery_pipeline_run.apply_async(
            args=[project_id, str(run.id)], queue="analysis"
        )
    else:
        from tasks.pipeline import step_run as celery_step_run
        task = celery_step_run.apply_async(
            args=[project_id, str(run.id), body.step], queue="analysis"
        )

    # Record task id
    col = PipelineRun.get_motor_collection()
    await col.update_one(
        {"_id": run.id},
        {"$set": {"celery_task_id": task.id}},
    )

    return {"run_id": str(run.id), "run_number": run.run_number, "status": "queued"}


# ── GET /runs — list runs ─────────────────────────────────────────────────────

@router.get("/{project_id}/runs")
async def list_runs(
    project_id: str,
    limit: int = 20,
    user: User = Depends(get_current_user),
):
    await _get_proj(project_id, user)
    runs = await PipelineRun.find(
        {"project_id": PydanticObjectId(project_id)}
    ).sort(-PipelineRun.run_number).limit(limit).to_list()
    return {"runs": [_run_out(r) for r in runs]}


# ── GET /runs/current — latest active run ────────────────────────────────────

@router.get("/{project_id}/runs/current")
async def get_current_run(
    project_id: str,
    user: User = Depends(get_current_user),
):
    proj = await _get_proj(project_id, user)
    if not proj.current_run_id:
        return {"run": None}
    run = await PipelineRun.get(proj.current_run_id)
    if not run:
        return {"run": None}
    return {"run": _run_out(run)}


# ── DELETE /runs/{run_id} — cancel ───────────────────────────────────────────

@router.delete("/{project_id}/runs/{run_id}")
async def cancel_run(
    project_id: str,
    run_id: str,
    user: User = Depends(get_current_user),
):
    proj = await _get_proj(project_id, user)
    run = await PipelineRun.get(PydanticObjectId(run_id))
    if not run or run.project_id != proj.id:
        raise HTTPException(404, "Run not found")
    if run.status != "running":
        raise HTTPException(400, "只能取消正在运行的任务")

    # Revoke Celery task
    if run.celery_task_id:
        try:
            from tasks.celery_app import celery_app
            celery_app.control.revoke(run.celery_task_id, terminate=True)
        except Exception:
            pass  # best-effort

    now = datetime.now(timezone.utc)
    run.status = "cancelled"
    run.ended_at = now
    await run.save()

    # Update step_cache: any step still showing 'running' → failed (cancelled)
    changed = False
    for c in proj.step_cache:
        if c.status == "running":
            c.status = "failed"
            c.error_message = "已取消"
            c.last_finished_at = now
            changed = True
    if changed:
        proj.updated_at = now
        await proj.save()

    return {"status": "cancelled", "run_id": run_id}


# ── POST /runs/{run_id}/reset — zombie reset ──────────────────────────────────

@router.post("/{project_id}/runs/{run_id}/reset")
async def reset_zombie_run(
    project_id: str,
    run_id: str,
    user: User = Depends(get_current_user),
):
    proj = await _get_proj(project_id, user)
    run = await PipelineRun.get(PydanticObjectId(run_id))
    if not run or run.project_id != proj.id:
        raise HTTPException(404, "Run not found")
    if run.status != "running":
        raise HTTPException(400, "只能重置运行中的任务")

    age_s = (datetime.now(timezone.utc) - run.heartbeat_at).total_seconds()
    if age_s < ZOMBIE_HEARTBEAT_THRESHOLD_S:
        raise HTTPException(400, f"任务心跳正常（{int(age_s)}s 前），不满足僵尸条件（需 >{ZOMBIE_HEARTBEAT_THRESHOLD_S}s）")

    now = datetime.now(timezone.utc)
    run.status = "failed"
    run.ended_at = now
    run.error_summary = "强制重置（任务心跳超时）"
    await run.save()

    for c in proj.step_cache:
        if c.status == "running":
            c.status = "failed"
            c.error_message = "任务心跳超时，已强制重置"
            c.last_finished_at = now
    proj.updated_at = now
    await proj.save()

    return {"status": "reset", "run_id": run_id}
```

- [ ] **Step 2: Commit**

```bash
git add backend/api/runs.py
git commit -m "feat: runs API — create/list/cancel/reset PipelineRun"
```

---

## Task 4 — Update projects API

**Files:**
- Modify: `backend/api/projects.py`

- [ ] **Step 1: Rewrite `backend/api/projects.py`**

Key changes: remove `status`, `steps`, `error_message` from `ProjectOut`; add `pipeline_status` (derived), `step_cache`, `can_run`; keep grouping and report endpoints.

```python
# backend/api/projects.py
import re
from datetime import datetime, timezone
from pathlib import Path
from fastapi import APIRouter, HTTPException, Depends
from fastapi.responses import HTMLResponse, FileResponse
from pydantic import BaseModel
from typing import List, Optional
from beanie import PydanticObjectId

from models.project import Project, GroupingConfig, StepCache, STEP_DEFINITIONS
from models.run import PipelineRun
from models.user import User
from services.jwt_service import get_current_user
from config import settings

_SAFE_FILENAME = re.compile(r'^[\w\-]+(\.[\w]+)?$')
router = APIRouter()


# ── Helpers ──────────────────────────────────────────────────────────────────

async def _get_proj(project_id: str, user: User) -> Project:
    proj = await Project.get(PydanticObjectId(project_id))
    if not proj or proj.user_id != user.id:
        raise HTTPException(404, "Project not found")
    return proj


async def _active_run(project_id: str) -> Optional[PipelineRun]:
    return await PipelineRun.find_one({
        "project_id": PydanticObjectId(project_id),
        "status": "running",
    })


async def _proj_out(proj: Project) -> dict:
    active = await _active_run(str(proj.id))
    cache = proj.step_cache or []
    any_step_running = any(c.status == "running" for c in cache)

    # pipeline_status: is there an active PipelineRun?
    pipeline_status = "running" if active else "idle"

    # Display status for UI badge
    if pipeline_status == "running" or any_step_running:
        display = "running"
    elif all(c.status in ("done", "skipped") for c in cache) and cache:
        display = "completed"
    elif any(c.status == "failed" for c in cache):
        display = "failed"
    elif any(c.status == "stale" for c in cache):
        display = "stale"
    elif any(c.status in ("done",) for c in cache):
        display = "partial"
    else:
        display = "idle"

    return {
        "id": str(proj.id),
        "name": proj.name,
        "description": proj.description,
        "grouping": proj.grouping,
        "created_at": proj.created_at.isoformat(),
        "updated_at": proj.updated_at.isoformat(),
        "result_url": proj.result_url,
        # Runtime derived
        "pipeline_status": pipeline_status,
        "display_status": display,
        "can_run": pipeline_status == "idle" and not any_step_running,
        "current_run_id": str(proj.current_run_id) if proj.current_run_id else None,
        # Step overview
        "steps_done": sum(1 for c in cache if c.status == "done"),
        "steps_total": len(cache),
        "step_cache": [c.model_dump() for c in cache],
    }


# ── CRUD ─────────────────────────────────────────────────────────────────────

class ProjectIn(BaseModel):
    name: str
    description: str = ""


@router.post("")
async def create_project(body: ProjectIn, user: User = Depends(get_current_user)):
    now = datetime.now(timezone.utc)
    proj = Project(
        user_id=user.id,
        name=body.name,
        description=body.description,
        created_at=now,
        updated_at=now,
    )
    proj.init_step_cache()
    await proj.insert()
    return await _proj_out(proj)


@router.get("")
async def list_projects(user: User = Depends(get_current_user)):
    projects = await Project.find(Project.user_id == user.id).to_list()
    return [await _proj_out(p) for p in projects]


@router.get("/{project_id}")
async def get_project(project_id: str, user: User = Depends(get_current_user)):
    proj = await _get_proj(project_id, user)
    return await _proj_out(proj)


@router.patch("/{project_id}/grouping")
async def update_grouping(
    project_id: str,
    body: GroupingConfig,
    user: User = Depends(get_current_user),
):
    proj = await _get_proj(project_id, user)
    active = await _active_run(project_id)
    if active:
        raise HTTPException(400, "分析正在运行中，请等待完成后再修改分组配置")

    # Preserve oss_prefix — frontend doesn't carry it
    existing_prefix: dict[str, str] = {}
    if proj.grouping and proj.grouping.samples:
        for s in proj.grouping.samples:
            if s.oss_prefix:
                existing_prefix[s.sample_id] = s.oss_prefix

    proj.grouping = body
    for s in proj.grouping.samples:
        if not s.oss_prefix and s.sample_id in existing_prefix:
            s.oss_prefix = existing_prefix[s.sample_id]

    proj.updated_at = datetime.now(timezone.utc)
    await proj.save()
    return {"id": str(proj.id), "grouping": proj.grouping}


# ── Sample management ─────────────────────────────────────────────────────────

@router.delete("/{project_id}/samples/{sample_id}")
async def delete_sample(
    project_id: str,
    sample_id: str,
    reset_steps: bool = False,
    user: User = Depends(get_current_user),
):
    import shutil
    proj = await _get_proj(project_id, user)
    active = await _active_run(project_id)
    if active:
        raise HTTPException(400, "分析正在运行中，请等待完成后再删除样本")
    if not proj.grouping:
        raise HTTPException(404, "Sample not found")

    sample = next((s for s in proj.grouping.samples if s.sample_id == sample_id), None)
    if not sample:
        raise HTTPException(404, "Sample not found")

    if settings.local_storage_root and sample.oss_prefix:
        p = Path(settings.local_storage_root) / sample.oss_prefix.rstrip('/')
        if p.exists():
            shutil.rmtree(str(p), ignore_errors=True)

    collection = Project.get_motor_collection()
    await collection.update_one(
        {"_id": PydanticObjectId(project_id)},
        {"$pull": {"grouping.samples": {"sample_id": sample_id}}},
    )

    if reset_steps:
        proj_after = await Project.get(PydanticObjectId(project_id))
        if proj_after:
            proj_after.init_step_cache()
            proj_after.current_run_id = None
            proj_after.updated_at = datetime.now(timezone.utc)
            await proj_after.save()

    return {"status": "deleted", "sample_id": sample_id}


# ── Report endpoints ─────────────────────────────────────────────────────────

@router.get("/{project_id}/report", response_class=HTMLResponse)
async def get_report(project_id: str):
    proj = await Project.get(PydanticObjectId(project_id))
    if not proj:
        raise HTTPException(404, "Project not found")
    if not proj.result_url:
        raise HTTPException(400, "Report not ready")
    if settings.local_storage_root and not settings.oss_access_key_id:
        report_path = (
            Path(settings.local_storage_root) / "projects" / project_id / "report" / "index.html"
        )
        if not report_path.exists():
            raise HTTPException(404, "Report file not found")
        return HTMLResponse(content=report_path.read_text(encoding="utf-8"))
    raise HTTPException(501, "OSS report serving not implemented")


@router.get("/{project_id}/report.pdf")
async def get_report_pdf(project_id: str):
    proj = await Project.get(PydanticObjectId(project_id))
    if not proj:
        raise HTTPException(404, "Project not found")
    if not proj.result_url:
        raise HTTPException(400, "Report not ready")
    if settings.local_storage_root and not settings.oss_access_key_id:
        pdf = Path(settings.local_storage_root) / "projects" / project_id / "report" / "report.pdf"
        if not pdf.exists():
            raise HTTPException(404, "PDF not found")
        fname = f"GenFlow_report_{project_id[:8]}.pdf"
        return FileResponse(str(pdf), media_type="application/pdf", filename=fname)
    raise HTTPException(501, "OSS PDF serving not implemented")


@router.get("/{project_id}/figures/{filename}")
async def get_figure(project_id: str, filename: str):
    if not _SAFE_FILENAME.match(filename):
        raise HTTPException(400, "Invalid filename")
    proj = await Project.get(PydanticObjectId(project_id))
    if not proj:
        raise HTTPException(404, "Project not found")
    if settings.local_storage_root and not settings.oss_access_key_id:
        sr = Path(settings.local_storage_root).resolve()
        fig = (sr / "projects" / project_id / "figures" / filename).resolve()
        if not str(fig).startswith(str(sr)):
            raise HTTPException(403, "Access denied")
        if not fig.exists():
            raise HTTPException(404, "Figure not found")
        return FileResponse(str(fig))
    raise HTTPException(501, "OSS figure serving not implemented")
```

- [ ] **Step 2: Commit**

```bash
git add backend/api/projects.py
git commit -m "refactor: projects API uses PipelineRun for status; no embedded steps"
```

---

## Task 5 — Update steps API

**Files:**
- Modify: `backend/api/steps.py`

The steps API now only handles: (a) params CRUD on `project.step_params`, (b) log file serving, (c) output file serving, (d) param recommendations. Run creation is removed (moved to `api/runs.py`).

- [ ] **Step 1: Rewrite `backend/api/steps.py`**

```python
# backend/api/steps.py
"""
Step-level API — params, logs, files, recommendations.
Run creation is in api/runs.py.
"""
import os
from pathlib import Path
from typing import Optional
from fastapi import APIRouter, HTTPException, Depends
from fastapi.responses import FileResponse
from pydantic import BaseModel
from beanie import PydanticObjectId

from models.project import Project, STEP_PARAM_SCHEMA, STEP_DEFAULT_PARAMS, FileRef
from models.run import PipelineRun
from models.user import User
from services.jwt_service import get_current_user
from config import settings

router = APIRouter()


async def _get_proj(project_id: str, user: User) -> Project:
    proj = await Project.get(PydanticObjectId(project_id))
    if not proj or proj.user_id != user.id:
        raise HTTPException(404, "Project not found")
    return proj


def _cache_out(c) -> dict:
    duration = None
    if c.last_started_at and c.last_finished_at:
        duration = (c.last_finished_at - c.last_started_at).total_seconds()
    return {
        "step": c.step,
        "name": c.name,
        "status": c.status,
        "stale": c.stale,
        "run_count": c.run_count,
        "outputs": [o.model_dump() if hasattr(o, "model_dump") else o for o in c.outputs],
        "last_started_at": c.last_started_at.isoformat() if c.last_started_at else None,
        "last_finished_at": c.last_finished_at.isoformat() if c.last_finished_at else None,
        "last_run_id": c.last_run_id,
        "error_message": c.error_message,
        "log_key": c.log_key,
        "duration_seconds": duration,
        "param_schema": STEP_PARAM_SCHEMA.get(c.step, []),
        "params": {},   # filled below
    }


# ── List / get steps (from step_cache + step_params) ─────────────────────────

@router.get("/{project_id}/steps")
async def list_steps(project_id: str, user: User = Depends(get_current_user)):
    proj = await _get_proj(project_id, user)
    if not proj.step_cache:
        proj.init_step_cache()
        await proj.save()
    result = []
    for c in proj.step_cache:
        out = _cache_out(c)
        out["params"] = proj.get_step_params(c.step)
        result.append(out)
    return {"steps": result}


@router.get("/{project_id}/steps/{step_num}")
async def get_step(project_id: str, step_num: int, user: User = Depends(get_current_user)):
    proj = await _get_proj(project_id, user)
    c = next((c for c in proj.step_cache if c.step == step_num), None)
    if not c:
        raise HTTPException(404, "Step not found")
    out = _cache_out(c)
    out["params"] = proj.get_step_params(step_num)
    return out


# ── Params CRUD ───────────────────────────────────────────────────────────────

class ParamsIn(BaseModel):
    params: dict


@router.patch("/{project_id}/steps/{step_num}/params")
async def update_step_params(
    project_id: str, step_num: int,
    body: ParamsIn,
    user: User = Depends(get_current_user),
):
    proj = await _get_proj(project_id, user)
    c = next((c for c in proj.step_cache if c.step == step_num), None)
    if not c:
        raise HTTPException(404, "Step not found")
    if c.status == "running":
        raise HTTPException(400, "Cannot update params while step is running")

    # Atomic update on the step_params sub-document key
    set_doc = {f"step_params.{step_num}.{k}": v for k, v in body.params.items()}
    if set_doc:
        col = Project.get_motor_collection()
        await col.update_one({"_id": proj.id}, {"$set": set_doc})

    proj = await _get_proj(project_id, user)
    out = _cache_out(next(c for c in proj.step_cache if c.step == step_num))
    out["params"] = proj.get_step_params(step_num)
    return out


@router.post("/{project_id}/steps/{step_num}/reset-params")
async def reset_step_params(
    project_id: str, step_num: int,
    user: User = Depends(get_current_user),
):
    proj = await _get_proj(project_id, user)
    defaults = dict(STEP_DEFAULT_PARAMS.get(step_num, {}))
    col = Project.get_motor_collection()
    await col.update_one(
        {"_id": proj.id},
        {"$set": {f"step_params.{step_num}": defaults}},
    )
    proj = await _get_proj(project_id, user)
    c = next((c for c in proj.step_cache if c.step == step_num), None)
    out = _cache_out(c)
    out["params"] = proj.get_step_params(step_num)
    return out


# ── Log serving ───────────────────────────────────────────────────────────────

@router.get("/{project_id}/steps/{step_num}/log")
async def get_step_log(
    project_id: str, step_num: int,
    from_offset: int = 0,
    tail: int = 0,
    download: bool = False,
    user: User = Depends(get_current_user),
):
    await _get_proj(project_id, user)
    if not settings.local_storage_root:
        raise HTTPException(501, "Log storage not configured")

    storage_root = Path(settings.local_storage_root).resolve()
    log_dir = storage_root / "projects" / project_id / "logs" / f"step{step_num:02d}"
    latest = log_dir / "latest.log"

    target: Path | None = None
    if latest.exists() or latest.is_symlink():
        target = latest.resolve()
    elif log_dir.exists():
        runs = sorted(log_dir.glob("run_*.log"))
        target = runs[-1] if runs else None

    if target is None or not target.exists():
        return {"offset": 0, "size": 0, "text": ""}

    try:
        target.resolve().relative_to(storage_root)
    except ValueError:
        raise HTTPException(403, "Access denied")

    if download:
        return FileResponse(str(target), filename=f"step{step_num:02d}_{target.name}")

    size = target.stat().st_size
    if tail and tail > 0 and from_offset == 0:
        from_offset = max(0, size - tail)
    if from_offset >= size:
        return {"offset": size, "size": size, "text": ""}

    with open(target, "rb") as fh:
        fh.seek(from_offset)
        chunk = fh.read(size - from_offset)
    return {"offset": size, "size": size, "text": chunk.decode("utf-8", errors="replace")}


# ── File serving ──────────────────────────────────────────────────────────────

@router.get("/{project_id}/steps/{step_num}/files/{file_key:path}")
async def download_step_file(
    project_id: str, step_num: int, file_key: str,
    user: User = Depends(get_current_user),
):
    proj = await _get_proj(project_id, user)

    # Collect known keys from step_cache outputs + error log keys
    c = next((c for c in proj.step_cache if c.step == step_num), None)
    if not c:
        raise HTTPException(404, "Step not found")
    known_keys = {f.key for f in c.outputs}
    if c.log_key:
        known_keys.add(c.log_key)

    # Also check current run's step_states for this step
    if proj.current_run_id:
        run = await PipelineRun.get(proj.current_run_id)
        if run:
            ss = next((s for s in run.step_states if s.step == step_num), None)
            if ss:
                known_keys.update(f.key for f in ss.outputs)
                if ss.log_key:
                    known_keys.add(ss.log_key)

    if file_key not in known_keys:
        raise HTTPException(403, "File not associated with this step")

    if settings.local_storage_root:
        sr = Path(settings.local_storage_root).resolve()
        fp = (sr / file_key).resolve()
        if not str(fp).startswith(str(sr)):
            raise HTTPException(403, "Access denied")
        if not fp.exists():
            raise HTTPException(404, "File not found")
        return FileResponse(str(fp), filename=fp.name)

    raise HTTPException(501, "OSS file download not implemented")


# ── Param recommendations ─────────────────────────────────────────────────────

@router.get("/{project_id}/steps/{step_num}/recommend")
async def recommend_params(
    project_id: str, step_num: int,
    user: User = Depends(get_current_user),
):
    import json as _json
    await _get_proj(project_id, user)

    if step_num != 2 or not settings.local_storage_root:
        return {"recommendations": {}, "source": "none"}

    p = Path(settings.local_storage_root) / "projects" / project_id / "results" / "parse_stats.json"
    if not p.exists():
        return {"recommendations": {}, "source": "none"}

    try:
        stats = _json.loads(p.read_text())
        recs: dict = {}
        if "nFeature_median" in stats:
            med = stats["nFeature_median"]
            mad = stats.get("nFeature_mad", med * 0.3)
            recs["min_genes"] = max(200, int(med - 3 * mad))
            recs["max_genes"] = int(med + 5 * mad)
        if "pct_mt_q95" in stats:
            recs["max_mt_pct"] = round(min(stats["pct_mt_q95"] * 1.2, 50), 1)
        return {"recommendations": recs, "source": p.name}
    except Exception:
        return {"recommendations": {}, "source": "error"}
```

- [ ] **Step 2: Commit**

```bash
git add backend/api/steps.py
git commit -m "refactor: steps API — params/log/files only; runs moved to api/runs.py"
```

---

## Task 6 — Rewrite Celery tasks

**Files:**
- Rewrite: `backend/tasks/pipeline.py`

- [ ] **Step 1: Rewrite `backend/tasks/pipeline.py`**

```python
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


def _prev_rds(project_id: str, step_num: int) -> list[FileRef]:
    if not settings.local_storage_root or step_num <= 1:
        return []
    sr = Path(settings.local_storage_root)
    results_dir = sr / "projects" / project_id / "results"
    for n in range(step_num - 1, 0, -1):
        prefix = f"step{n:02d}_"
        if results_dir.exists():
            found = list(results_dir.glob(f"{prefix}*.rds"))
            if found:
                f = found[0]
                return [FileRef(key=str(f.relative_to(sr)), filename=f.name,
                                size_bytes=f.stat().st_size, file_type="rds")]
    return []


# ── Core: run one step (shared by both tasks) ─────────────────────────────────

def _execute_step(
    loop, redis, project_id: str, run_id: str,
    step_num: int, step_name: str, script: str,
    celery_task_id: str, worker_hostname: str,
) -> bool:
    """Run one R step, update PipelineRun + step_cache. Returns True on success."""
    now = datetime.now(timezone.utc)
    run_count = loop.run_until_complete(_get_run_count(project_id, step_num)) + 1

    # Mark running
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

        # Record worker info on the run
        col = PipelineRun.get_motor_collection()
        loop.run_until_complete(col.update_one(
            {"_id": PydanticObjectId(run_id)},
            {"$set": {"worker_hostname": self.request.hostname or "",
                      "celery_task_id": self.request.id or ""}},
        ))

        for step_num, step_name, script in STEP_DEFINITIONS:
            # Check step_cache: skip if done and not stale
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

        # Record worker info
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
            # Advance next step to ready if it was pending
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
```

- [ ] **Step 2: Commit**

```bash
git add backend/tasks/pipeline.py
git commit -m "refactor: Celery tasks use PipelineRun; heartbeat every 30s"
```

---

## Task 7 — Rewrite zombie sweep

**Files:**
- Rewrite: `backend/services/zombie_sweep.py`

- [ ] **Step 1: Rewrite `backend/services/zombie_sweep.py`**

```python
# backend/services/zombie_sweep.py
"""
Zombie sweep — queries PipelineRun instead of Project.status.

A run is a zombie when:
  status == 'running'  AND  heartbeat_at is older than THRESHOLD  AND
  the owning worker is no longer alive (or Celery is unreachable).

reconcile_via_ping()        — called at backend startup; pings Celery.
reconcile_for_hostname(h)   — called from worker_ready signal.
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

    # Fix any step_cache entry still showing 'running'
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

    log.warning("zombie_sweep(%s): %d runs killed", reason, killed)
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
```

- [ ] **Step 2: Commit**

```bash
git add backend/services/zombie_sweep.py
git commit -m "refactor: zombie_sweep queries PipelineRun.heartbeat_at"
```

---

## Task 8 — Wire up routers in main.py

**Files:**
- Modify: `backend/main.py`

- [ ] **Step 1: Update `backend/main.py`**

```python
# backend/main.py
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from beanie import init_beanie
from motor.motor_asyncio import AsyncIOMotorClient
from config import settings
from models import ALL_MODELS


@asynccontextmanager
async def lifespan(app: FastAPI):
    client = AsyncIOMotorClient(settings.mongo_uri)
    await init_beanie(database=client[settings.mongo_db], document_models=ALL_MODELS)
    try:
        from services.zombie_sweep import reconcile_via_ping
        await reconcile_via_ping()
    except Exception as e:
        import logging
        logging.getLogger(__name__).warning("zombie_sweep on backend start failed: %s", e)
    yield
    client.close()


app = FastAPI(title="GenFlow API", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.get_cors_origins(),
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
    allow_credentials=True,
)


@app.get("/health")
async def health():
    return {"status": "ok"}


from api.auth import router as auth_router
from api.projects import router as projects_router
from api.upload import router as upload_router
from api.ws import router as ws_router
from api.steps import router as steps_router
from api.runs import router as runs_router
from api.admin import router as admin_router

app.include_router(auth_router,     prefix="/api/auth",     tags=["auth"])
app.include_router(projects_router, prefix="/api/projects", tags=["projects"])
app.include_router(steps_router,    prefix="/api/projects", tags=["steps"])
app.include_router(runs_router,     prefix="/api/projects", tags=["runs"])
app.include_router(upload_router,   prefix="/api/upload",   tags=["upload"])
app.include_router(ws_router,                               tags=["ws"])
app.include_router(admin_router,    prefix="/api/admin",    tags=["admin"])
```

- [ ] **Step 2: Commit**

```bash
git add backend/main.py
git commit -m "feat: register runs router in main.py"
```

---

## Task 9 — Frontend API types and calls

**Files:**
- Rewrite: `frontend/lib/api.ts`

- [ ] **Step 1: Update `frontend/lib/api.ts`**

```typescript
// frontend/lib/api.ts
import axios from 'axios'

const BASE = process.env.NEXT_PUBLIC_API_URL ?? ''
export const api = axios.create({ baseURL: BASE })

api.interceptors.request.use(config => {
  const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})

// ── Auth ─────────────────────────────────────────────────────────────────────
export const authRegister = (p: { name: string; phone?: string; email?: string; password: string }) =>
  api.post('/api/auth/register', p).then(r => r.data)
export const authLogin = (identifier: string, password: string) =>
  api.post('/api/auth/login', { identifier, password }).then(r => {
    localStorage.setItem('token', r.data.access_token); return r.data
  })
export const authSendOtp = (phone: string) => api.post('/api/auth/send-otp', { phone }).then(r => r.data)
export const authLoginOtp = (phone: string, otp: string, name?: string) =>
  api.post('/api/auth/login-otp', { phone, otp, name }).then(r => {
    localStorage.setItem('token', r.data.access_token); return r.data
  })
export const authMe = () => api.get('/api/auth/me').then(r => r.data)
export const authLogout = () => { localStorage.removeItem('token'); window.location.href = '/login' }

// ── Shared types ──────────────────────────────────────────────────────────────
export type GroupDef   = { name: string; color: string }
export type SampleMeta = { sample_id: string; name: string; group: string; oss_prefix?: string }
export type Grouping   = {
  groups: GroupDef[]; samples: SampleMeta[]
  control_group: string | null; disease_group: string | null
}
export type FileRef    = { key: string; filename: string; size_bytes: number; file_type: string }
export type ParamSchema = {
  key: string; label: string; type: 'int' | 'float' | 'bool' | 'str' | 'select'
  desc: string; options?: string[]
}

// ── Step cache (replaces PipelineStep for most UI purposes) ──────────────────
export type StepCache = {
  step: number; name: string
  status: 'pending' | 'ready' | 'running' | 'done' | 'failed' | 'stale' | 'skipped'
  stale: boolean; run_count: number
  outputs: FileRef[]
  last_started_at?: string; last_finished_at?: string
  last_run_id?: string
  error_message: string; log_key: string
  duration_seconds?: number
  param_schema: ParamSchema[]
  params: Record<string, unknown>
}

// ── Project ───────────────────────────────────────────────────────────────────
export type Project = {
  id: string; name: string; description: string
  grouping: Grouping | null
  created_at: string; updated_at: string
  result_url?: string
  // Runtime derived
  pipeline_status: 'idle' | 'running'
  display_status: 'idle' | 'running' | 'completed' | 'failed' | 'stale' | 'partial'
  can_run: boolean
  current_run_id?: string
  steps_done: number; steps_total: number
  step_cache: StepCache[]
}

// ── PipelineRun ───────────────────────────────────────────────────────────────
export type StepStateOut = {
  step: number; name: string
  status: 'pending' | 'skipped' | 'running' | 'done' | 'failed'
  skipped_reason: string
  started_at?: string; finished_at?: string; duration_seconds?: number
  error_message: string; outputs: FileRef[]
}
export type PipelineRun = {
  id: string; run_number: number
  run_type: 'full' | 'step'; triggered_step?: number; force: boolean
  status: 'running' | 'completed' | 'failed' | 'cancelled'
  started_at: string; ended_at?: string; heartbeat_at: string
  is_zombie: boolean; failed_at_step?: number; error_summary: string
  step_states: StepStateOut[]
}

// ── Project API ───────────────────────────────────────────────────────────────
export const listProjects  = () => api.get<Project[]>('/api/projects').then(r => r.data)
export const getProject    = (id: string) => api.get<Project>(`/api/projects/${id}`).then(r => r.data)
export const createProject = (name: string, description = '') =>
  api.post<Project>('/api/projects', { name, description }).then(r => r.data)
export const updateGrouping = (id: string, grouping: Grouping) =>
  api.patch(`/api/projects/${id}/grouping`, grouping).then(r => r.data)
export const deleteSample  = (projectId: string, sampleId: string, resetSteps = false) =>
  api.delete(`/api/projects/${projectId}/samples/${sampleId}`, { params: { reset_steps: resetSteps } }).then(r => r.data)

// ── Runs API ──────────────────────────────────────────────────────────────────
export const createRun = (id: string, body: { run_type?: 'full' | 'step'; step?: number; force?: boolean }) =>
  api.post(`/api/projects/${id}/runs`, body).then(r => r.data)
export const listRuns  = (id: string) =>
  api.get<{ runs: PipelineRun[] }>(`/api/projects/${id}/runs`).then(r => r.data.runs)
export const getCurrentRun = (id: string) =>
  api.get<{ run: PipelineRun | null }>(`/api/projects/${id}/runs/current`).then(r => r.data.run)
export const cancelRun = (id: string, runId: string) =>
  api.delete(`/api/projects/${id}/runs/${runId}`).then(r => r.data)
export const resetRun  = (id: string, runId: string) =>
  api.post(`/api/projects/${id}/runs/${runId}/reset`).then(r => r.data)

// Convenience wrappers used by existing UI (maps to new runs API)
export const runProject = (id: string) => createRun(id, { run_type: 'full' })
export const runStep    = (id: string, step: number, force = false) =>
  createRun(id, { run_type: 'step', step, force })

// ── Steps API (params + log + files) ─────────────────────────────────────────
export const listSteps = (id: string) =>
  api.get<{ steps: StepCache[] }>(`/api/projects/${id}/steps`).then(r => r.data.steps)
export const getStep = (id: string, step: number) =>
  api.get<StepCache>(`/api/projects/${id}/steps/${step}`).then(r => r.data)
export const updateStepParams = (id: string, step: number, params: Record<string, unknown>) =>
  api.patch(`/api/projects/${id}/steps/${step}/params`, { params }).then(r => r.data)
export const resetStepParams  = (id: string, step: number) =>
  api.post(`/api/projects/${id}/steps/${step}/reset-params`).then(r => r.data)
export const stepFileUrl = (id: string, step: number, key: string) =>
  `/api/projects/${id}/steps/${step}/files/${key}`
export const recommendParams = (id: string, step: number) =>
  api.get<{ recommendations: Record<string, unknown>; source: string }>(
    `/api/projects/${id}/steps/${step}/recommend`
  ).then(r => r.data)

// ── Upload API ────────────────────────────────────────────────────────────────
export const presignUpload = (project_id: string, sample_name: string, filename: string) =>
  api.post<{ upload_url: string; oss_key: string }>('/api/upload/presign', {
    project_id, sample_name, filename, content_type: 'application/octet-stream'
  }).then(r => r.data)
export const uploadComplete = (project_id: string, sample_name: string, sample_id: string, oss_key: string) =>
  api.post('/api/upload/complete', { project_id, sample_name, sample_id, oss_key, file_type: 'auto' }).then(r => r.data)

// ── Admin ─────────────────────────────────────────────────────────────────────
export type SystemConfig = { max_file_size_gb: number; max_samples_per_project: number; max_files_per_upload: number }
export const getSystemConfig = () => api.get<SystemConfig>('/api/admin/config').then(r => r.data)
```

- [ ] **Step 2: Commit**

```bash
git add frontend/lib/api.ts
git commit -m "feat: frontend API types for PipelineRun + StepCache"
```

---

## Task 10 — Update progress page

**Files:**
- Modify: `frontend/app/projects/[id]/progress/page.tsx`

- [ ] **Step 1: Update progress page to use new types and APIs**

Key changes:
1. Replace `PipelineStep` with `StepCache` everywhere
2. Replace `project.status` with `project.pipeline_status` + `project.can_run`
3. Add "取消" button (calls `cancelRun`)
4. Add "重置" button when `current_run.is_zombie`
5. `isRunning` = `project.pipeline_status === 'running' || anyStepRunning`
6. `canRunStep(step)` = `project.can_run && step.status in ['ready','failed','stale'] || (step.step===1 && step.status==='pending')`

Replace the relevant state derivation block in `ProgressPage`:

```typescript
// In ProgressPage export default function:
const { steps: liveEvents, logsByStep, ensureLogLoaded } = useProgress(id)
// Replace: const isRunning = project?.status === 'running'
const isRunning = (project?.pipeline_status === 'running') || steps.some(s => s.status === 'running')
const canRunPipeline = project?.can_run ?? false

// Cancel handler
const handleCancel = async () => {
  if (!project?.current_run_id) return
  try {
    await cancelRun(id, project.current_run_id)
    message.success('已发送取消指令')
    await refresh()
  } catch { message.error('取消失败') }
}

// Reset zombie handler
const handleReset = async () => {
  if (!project?.current_run_id) return
  try {
    await resetRun(id, project.current_run_id)
    message.success('已重置僵尸任务')
    await refresh()
  } catch (e: unknown) {
    message.error((e as { response?: { data?: { detail?: string } } })?.response?.data?.detail || '重置失败')
  }
}
```

Replace `StepSummary` type usage with `StepCache`. Update the step sidebar to use `step.stale` from `StepCache`. Replace `step.stale` badge with `step.status === 'stale'`.

In `StepDetail`:
- `step.error_log_key` → `step.log_key`
- `step.finished_at` → `step.last_finished_at`
- `step.started_at` → `step.last_started_at`
- `step.status` unchanged

Add cancel + reset buttons in the top action bar:

```tsx
{isRunning && project?.current_run_id && (
  <Popconfirm title="确认取消当前运行？" onConfirm={handleCancel}>
    <Button danger icon={<StopOutlined />}>取消运行</Button>
  </Popconfirm>
)}
{currentRun?.is_zombie && (
  <Popconfirm title="任务心跳超时，强制重置？" onConfirm={handleReset}>
    <Button danger ghost>强制重置</Button>
  </Popconfirm>
)}
```

- [ ] **Step 2: Update dashboard page**

In `frontend/app/dashboard/page.tsx`, replace `project.status` badge logic with `project.display_status`:

```typescript
const STATUS_COLOR: Record<string, string> = {
  running: 'blue', completed: 'green', failed: 'red',
  stale: 'orange', partial: 'cyan', idle: 'default',
}
const STATUS_LABEL: Record<string, string> = {
  running: '运行中', completed: '已完成', failed: '失败',
  stale: '需重跑', partial: '进行中', idle: '未开始',
}
// Use: project.display_status instead of project.status
```

- [ ] **Step 3: Commit**

```bash
git add frontend/app/projects/\[id\]/progress/page.tsx frontend/app/dashboard/page.tsx
git commit -m "feat: progress page + dashboard use PipelineRun-based state"
```

---

## Task 11 — Build, migrate, redeploy

- [ ] **Step 1: Build frontend and verify no lint errors**

```bash
cd /Users/dyl/my/生信分析/frontend && npm run build 2>&1 | tail -20
```

Expected: `✓ Compiled successfully` with no lint errors.

- [ ] **Step 2: Build all Docker images**

```bash
cd /Users/dyl/my/生信分析 && docker compose build 2>&1 | tail -10
```

- [ ] **Step 3: Run migration inside backend container**

```bash
# Start all services first (backend needs DB access)
docker compose up -d

# Run migration
docker compose exec backend python scripts/migrate_v2.py
```

Expected output: `Found N project(s) to migrate. ... Migration complete.`

- [ ] **Step 4: Restart all services**

```bash
cd /Users/dyl/my/生信分析 && docker compose up -d
```

- [ ] **Step 5: Smoke test**

```bash
# Verify health
curl http://localhost/health

# Verify projects API returns new shape
curl -H "Authorization: Bearer <token>" http://localhost/api/projects | python3 -m json.tool | grep -E "pipeline_status|display_status|can_run"

# Verify runs endpoint exists
curl -H "Authorization: Bearer <token>" http://localhost/api/projects/<id>/runs
```

Expected: `pipeline_status`, `display_status`, `can_run` present in project response. Runs list returns array.

- [ ] **Step 6: Final commit**

```bash
git add -A
git commit -m "feat: complete pipeline-run refactor — three-layer schema deployed"
```

---

## Self-Review

**Spec coverage:**
- ✅ `Project` config-only (no `status`, no embedded `steps[]`)
- ✅ `PipelineRun` per execution with `heartbeat_at`
- ✅ `StepState` embedded in run
- ✅ `step_cache` on project for fast UI reads
- ✅ pipeline_run and step_run are unambiguous (different tasks, both create PipelineRun)
- ✅ Zombie detection via `heartbeat_at` threshold + Celery ping
- ✅ Cancel via `DELETE /runs/{id}` + Celery revoke
- ✅ Force reset via `POST /runs/{id}/reset`
- ✅ Stale propagation happens at run-creation time (before task dispatches)
- ✅ Run history via `GET /runs`
- ✅ Migration script preserves existing data
- ✅ Frontend updated: `StepCache` instead of `PipelineStep`, `display_status`, cancel/reset buttons

**Type consistency check:**
- `StepCache.log_key` used in `_cache_out()` ✅
- `StepCache.last_run_id: str` (not ObjectId) — matches `last_run_id=run_id` (str) in pipeline.py ✅
- `_update_step_cache` uses `$[elem]` array filter on `step_cache` array ✅
- `PipelineRun.step_states` updated via `$[elem]` array filter on `step_states` ✅
- `proj.get_step_params(step_num)` defined on `Project` model ✅
