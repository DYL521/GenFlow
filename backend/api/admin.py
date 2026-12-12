from fastapi import APIRouter

from config import settings
from models.project import TISSUE_PRESETS
from plugins.registry import list_step_plugins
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
        "registration_enabled": settings.allow_registration,
        "sms_login_enabled": settings.sms_enabled(),
        "auth_mode": (settings.auth_mode or "multi_user").strip().lower(),
        "tissue_presets": [
            {"id": k, "label": v["label"], "description": v.get("description") or {},
             "subtype_steps": v["subtype_steps"], "deg_cell_types": v["deg_cell_types"]}
            for k, v in TISSUE_PRESETS.items()
        ],
    }


@router.get(
    "/plugins",
    summary="列出已注册的 Step 插件清单",
    response_description="符合 GenFlow Step Plugin SDK 契约的插件列表",
)
async def get_step_plugins():
    return {"plugins": list_step_plugins()}
