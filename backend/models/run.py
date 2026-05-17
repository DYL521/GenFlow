from __future__ import annotations
from datetime import datetime, timezone
from typing import Optional, List
from beanie import Document, PydanticObjectId
from pydantic import BaseModel, Field
from models.project import FileRef


class StepState(BaseModel):
    """One entry per pipeline step, embedded in PipelineRun."""
    step: int
    name: str
    status: str = "pending"          # pending|skipped|running|done|failed
    params_snapshot: dict = {}
    inputs: List[FileRef] = []
    outputs: List[FileRef] = []
    started_at: Optional[datetime] = None
    finished_at: Optional[datetime] = None
    error_message: str = ""
    log_key: str = ""
    skipped_reason: str = ""         # "already_done" | "user_skipped" | ""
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
    triggered_step: Optional[int] = None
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
