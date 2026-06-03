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
    status: str = "running"               # running|completed|failed|cancelled|awaiting_review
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
