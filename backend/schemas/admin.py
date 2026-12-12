"""Admin API schemas."""
from typing import Dict, List

from pydantic import BaseModel, Field


class TissuePresetOut(BaseModel):
    id: str = Field(description="预设 ID")
    label: Dict[str, str] = Field(description="显示名称 {zh, en}")
    description: Dict[str, str] = Field(default_factory=dict, description="预设简介 {zh, en}")
    subtype_steps: List[int] = Field(description="默认启用的亚群分析步骤（9-11）")
    deg_cell_types: List[str] = Field(description="步骤 8 默认分析的细胞类型；空表示自动选取数量最多的类型")


class SystemConfigOut(BaseModel):
    max_file_size_gb: int = Field(description="单个文件最大大小限制（GB）")
    max_samples_per_project: int = Field(description="每个项目最大样本数")
    max_files_per_upload: int = Field(description="单次上传最大文件数")
    registration_enabled: bool = Field(default=True, description="是否开放自助注册")
    sms_login_enabled: bool = Field(default=False, description="是否启用短信验证码登录")
    auth_mode: str = Field(default="multi_user", description="鉴权模式：multi_user | local_single_user")
    tissue_presets: List[TissuePresetOut] = Field(default=[], description="可选的组织预设")
