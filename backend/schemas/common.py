"""Shared API DTOs used by multiple routers."""
from datetime import datetime
from typing import Optional, List
from pydantic import BaseModel, Field


class FileRefOut(BaseModel):
    key: str = Field(description="文件在存储中的 key")
    filename: str = Field(description="原始文件名")
    size_bytes: int = Field(default=0, description="文件大小，单位字节")
    file_type: str = Field(description="文件类型：rds、png、pdf、csv、html、log")


class StepCacheOut(BaseModel):
    step: int = Field(description="步骤编号 1-12")
    name: str = Field(description="步骤中文名称")
    status: str = Field(description="步骤状态：pending|ready|running|done|failed|stale")
    stale: bool = Field(description="是否为 stale 状态")
    run_count: int = Field(description="累计运行次数")
    outputs: List[FileRefOut] = Field(default=[], description="输出文件列表")
    last_started_at: Optional[str] = Field(default=None, description="最近一次开始时间（ISO 8601）")
    last_finished_at: Optional[str] = Field(default=None, description="最近一次结束时间（ISO 8601）")
    last_run_id: Optional[str] = Field(default=None, description="最近一次运行 ID")
    error_message: str = Field(description="失败时的错误信息")
    log_key: str = Field(description="日志文件 key")
    duration_seconds: Optional[float] = Field(default=None, description="最近一次运行耗时（秒）")
    param_schema: List[dict] = Field(default=[], description="步骤参数 schema（UI 渲染用）")
    params: dict = Field(default={}, description="当前生效的步骤参数")


class StepStateOut(BaseModel):
    step: int = Field(description="步骤编号 1-12")
    name: str = Field(description="步骤中文名称")
    status: str = Field(description="步骤状态：pending|running|done|failed|skipped")
    skipped_reason: str = Field(description="被跳过原因")
    started_at: Optional[str] = Field(default=None, description="开始时间（ISO 8601）")
    finished_at: Optional[str] = Field(default=None, description="结束时间（ISO 8601）")
    duration_seconds: Optional[float] = Field(default=None, description="耗时（秒）")
    error_message: str = Field(description="失败时的错误信息")
    outputs: List[dict] = Field(default=[], description="输出文件列表")


class TokenOut(BaseModel):
    access_token: str = Field(description="JWT access token")
    token_type: str = Field(default="bearer", description="Token 类型")
