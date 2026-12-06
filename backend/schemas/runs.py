"""Pipeline run API schemas."""
from typing import List, Optional

from pydantic import BaseModel, Field

from .common import StepStateOut


class RunIn(BaseModel):
    run_type: str = Field(default="full", description="运行类型：full（完整流水线）或 step（单步）", examples=["full", "step"])
    step: Optional[int] = Field(default=None, description="单步运行时必填，目标步骤编号 1-12", examples=[6])
    force: bool = Field(default=False, description="是否强制运行")


class RunOut(BaseModel):
    id: str = Field(description="运行 ID")
    run_number: int = Field(description="运行序号")
    run_type: str = Field(description="运行类型：full 或 step")
    triggered_step: Optional[int] = Field(default=None, description="单步运行的目标步骤编号")
    force: bool = Field(description="是否强制运行")
    status: str = Field(description="运行状态：running|completed|failed|cancelled|awaiting_review")
    started_at: Optional[str] = Field(default=None, description="开始时间（ISO 8601）")
    ended_at: Optional[str] = Field(default=None, description="结束时间（ISO 8601）")
    heartbeat_at: Optional[str] = Field(default=None, description="最近一次心跳时间（ISO 8601）")
    is_zombie: bool = Field(description="是否超过心跳阈值，疑似僵尸任务")
    failed_at_step: Optional[int] = Field(default=None, description="失败时所在的步骤编号")
    error_summary: str = Field(description="错误摘要")
    step_states: List[StepStateOut] = Field(default=[], description="每步运行状态")


class RunListOut(BaseModel):
    runs: List[RunOut] = Field(description="运行记录列表")


class CurrentRunOut(BaseModel):
    run: Optional[RunOut] = Field(default=None, description="当前运行记录，不存在时为 null")


class RunCancelOut(BaseModel):
    status: str = Field(description="操作状态")
    run_id: str = Field(description="被取消的运行 ID")


class RunResetOut(BaseModel):
    status: str = Field(description="操作状态")
    run_id: str = Field(description="被重置的运行 ID")
