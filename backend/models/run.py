from __future__ import annotations

from datetime import datetime, timezone
from typing import List, Optional

from beanie import Document, PydanticObjectId
from pydantic import BaseModel, Field
from pymongo import ASCENDING, DESCENDING, IndexModel


class StepState(BaseModel):
    step: int = Field(description="步骤编号 1-12")
    name: str = Field(description="步骤中文名称")
    status: str = Field(default="pending", description="步骤状态：pending|running|done|failed|skipped")
    skipped_reason: str = Field(default="", description="步骤被跳过的原因")
    started_at: Optional[datetime] = Field(default=None, description="步骤开始时间")
    finished_at: Optional[datetime] = Field(default=None, description="步骤结束时间")
    error_message: str = Field(default="", description="失败时的错误信息")
    outputs: List[dict] = Field(default=[], description="步骤输出文件列表")
    params_snapshot: dict = Field(default={}, description="运行该步骤时的参数快照")
    log_key: str = Field(default="", description="日志文件在存储中的 key")

    @property
    def duration_seconds(self) -> Optional[float]:
        if self.started_at and self.finished_at:
            return (self.finished_at - self.started_at).total_seconds()
        return None


class PipelineRun(Document):
    project_id: PydanticObjectId = Field(description="所属项目 ID")
    run_number: int = Field(description="该项目下的运行序号，从 1 开始递增")
    run_type: str = Field(description="运行类型：full（完整流水线）或 step（单步）")
    triggered_step: Optional[int] = Field(default=None, description="单步运行时的目标步骤编号")
    force: bool = Field(default=False, description="是否强制运行，跳过部分状态检查")
    status: str = Field(default="running", description="运行状态：running|completed|failed|cancelled|awaiting_review")
    started_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc), description="运行开始时间")
    ended_at: Optional[datetime] = Field(default=None, description="运行结束时间")
    heartbeat_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc), description="最近一次 worker 心跳时间")
    triggered_by: PydanticObjectId = Field(description="触发该运行的用户 ID")
    failed_at_step: Optional[int] = Field(default=None, description="失败时所在的步骤编号")
    error_summary: str = Field(default="", description="运行失败时的错误摘要")
    step_states: List[StepState] = Field(default=[], description="每个步骤的运行状态列表")
    worker_hostname: str = Field(default="", description="执行该运行的 worker 主机名")

    # Prefect integration (set after flow run is created)
    prefect_flow_run_id: Optional[str] = Field(default=None, description="Prefect flow run ID")

    # Kept for backward-compat with pre-migration records; no longer written
    celery_task_id: Optional[str] = Field(default=None, description="兼容旧数据的 Celery task ID（已不再写入）")

    class Settings:
        name = "pipeline_runs"
        indexes = [
            IndexModel([("project_id", ASCENDING)]),
            IndexModel([("status", ASCENDING)]),
            IndexModel([("run_number", ASCENDING)]),
            IndexModel([("heartbeat_at", DESCENDING)]),
            IndexModel([("project_id", ASCENDING), ("status", ASCENDING)]),
            IndexModel([("project_id", ASCENDING), ("run_number", DESCENDING)]),
        ]
