"""Admin API schemas."""
from pydantic import BaseModel, Field


class SystemConfigOut(BaseModel):
    max_file_size_gb: int = Field(description="单个文件最大大小限制（GB）")
    max_samples_per_project: int = Field(description="每个项目最大样本数")
    max_files_per_upload: int = Field(description="单次上传最大文件数")
