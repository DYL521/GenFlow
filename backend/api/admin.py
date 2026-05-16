from fastapi import APIRouter
from config import settings

router = APIRouter()

@router.get("/config")
async def get_system_config():
    return {
        "max_file_size_gb": settings.max_file_size_gb,
        "max_samples_per_project": settings.max_samples_per_project,
        "max_files_per_upload": settings.max_files_per_upload,
    }
