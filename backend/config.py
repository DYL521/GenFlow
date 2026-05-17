from typing import List
from pydantic_settings import BaseSettings

class Settings(BaseSettings):
    mongo_uri: str = "mongodb://localhost:27017"
    mongo_db: str = "genflow"
    redis_url: str = "redis://localhost:6379/0"

    jwt_secret: str = "dev-secret"
    jwt_algorithm: str = "HS256"
    jwt_expire_minutes: int = 10080

    # 独立的上传签名密钥，不与 JWT 共用
    upload_signature_key: str = ""

    # CORS 白名单，逗号分隔；留空则仅允许 localhost:3000
    cors_origins: str = "http://localhost:3000"

    oss_access_key_id: str = ""
    oss_access_key_secret: str = ""
    oss_bucket: str = "genflow-data"
    oss_endpoint: str = "https://oss-cn-hangzhou.aliyuncs.com"
    oss_region: str = "cn-hangzhou"

    sms_access_key_id: str = ""
    sms_access_key_secret: str = ""
    sms_sign_name: str = "GenFlow"
    sms_template_code: str = "SMS_000000"

    local_storage_root: str = ""
    prefect_api_url: str = "http://localhost:4200/api"

    # Upload limits
    max_file_size_gb: int = 5
    max_samples_per_project: int = 50
    max_files_per_upload: int = 300

    def get_cors_origins(self) -> List[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    def get_upload_key(self) -> str:
        """上传签名密钥，回退到 jwt_secret 保持向下兼容（开发环境）。"""
        return self.upload_signature_key or self.jwt_secret

    class Config:
        env_file = ".env"

settings = Settings()
