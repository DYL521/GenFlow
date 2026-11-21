"""Pipeline step API schemas."""
from typing import List, Optional

from pydantic import BaseModel, Field


class ParamsIn(BaseModel):
    params: dict = Field(description="要更新的步骤参数键值对")


class StepOut(BaseModel):
    step: int = Field(description="步骤编号 1-12")
    name: str = Field(description="步骤中文名称")
    status: str = Field(description="步骤状态：pending|ready|running|done|failed|stale")
    stale: bool = Field(description="是否为 stale 状态")
    run_count: int = Field(description="累计运行次数")
    outputs: List[dict] = Field(default=[], description="输出文件列表")
    last_started_at: Optional[str] = Field(default=None, description="最近一次开始时间（ISO 8601）")
    last_finished_at: Optional[str] = Field(default=None, description="最近一次结束时间（ISO 8601）")
    last_run_id: Optional[str] = Field(default=None, description="最近一次运行 ID")
    error_message: str = Field(description="失败时的错误信息")
    log_key: str = Field(description="日志文件 key")
    duration_seconds: Optional[float] = Field(default=None, description="最近一次运行耗时（秒）")
    param_schema: List[dict] = Field(default=[], description="步骤参数 schema（UI 渲染用）")
    params: dict = Field(default={}, description="当前生效的步骤参数")


class StepListOut(BaseModel):
    steps: List[StepOut] = Field(description="步骤状态列表")


class StepLogOut(BaseModel):
    offset: int = Field(description="当前读取到的字节偏移量")
    size: int = Field(description="日志文件总大小（字节）")
    text: str = Field(description="日志文本内容")


class StepParamRecommendOut(BaseModel):
    recommendations: dict = Field(description="推荐参数键值对")
    source: str = Field(description="推荐数据来源文件名或 none/error")
