from fastapi import APIRouter
from config import settings
from schemas.admin import SystemConfigOut

router = APIRouter()

@router.get(
    "/config",
    summary="获取系统配置限制",
    response_description="文件大小、样本数等系统限制",
    response_model=SystemConfigOut,
)
async def get_system_config():
    return {
        "max_file_size_gb": settings.max_file_size_gb,
        "max_samples_per_project": settings.max_samples_per_project,
        "max_files_per_upload": settings.max_files_per_upload,
    }
