from typing import List

from pydantic_settings import BaseSettings, SettingsConfigDict

_PLACEHOLDER_SECRETS = {"", "dev-secret", "change-me-in-production", "secret", "changeme"}

class Settings(BaseSettings):
    copilot_enabled: bool = False
    copilot_model: str = "gpt-6.3-astra"
    openai_api_key: str = ""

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

    # S3 / MinIO / Cloudflare R2 / Ceph 兼容对象存储（v1.3.0）
    s3_endpoint_url: str = ""
    s3_bucket: str = ""
    s3_access_key_id: str = ""
    s3_secret_access_key: str = ""
    s3_region: str = "us-east-1"
    s3_force_path_style: bool = True

    # 鉴权模式：multi_user（默认多用户 JWT）| local_single_user（单机工作站免登录）
    auth_mode: str = "multi_user"

    sms_access_key_id: str = ""
    sms_access_key_secret: str = ""
    sms_sign_name: str = "GenFlow"
    sms_template_code: str = "SMS_000000"

    # 自托管开关
    # 是否开放自助注册（含验证码登录自动建号）。关闭后用 scripts/create_user.py 创建账号。
    allow_registration: bool = True
    # 未配置短信 AccessKey 时，是否启用 Mock 短信（验证码只打印到后端日志，仅限本地开发）。
    sms_mock: bool = False

    local_storage_root: str = ""
    # 存储后端：auto（有 OSS/S3 凭据优先对象存储，否则本地）| local | oss | s3
    storage_backend: str = "auto"
    prefect_api_url: str = "http://localhost:4200/api"

    # Upload & concurrency limits
    max_file_size_gb: int = 5
    max_samples_per_project: int = 50
    max_files_per_upload: int = 300
    max_concurrent_runs_per_user: int = 2

    # 仅限本地开发：允许使用默认/弱密钥启动。生产环境必须保持 false。
    allow_insecure_secrets: bool = False

    def insecure_secrets(self) -> List[str]:
        """返回仍为默认值、占位符或过短（<32 字符）的密钥名称。"""
        weak: List[str] = []
        for name, value in (
            ("JWT_SECRET", self.jwt_secret),
            ("UPLOAD_SIGNATURE_KEY", self.get_upload_key()),
        ):
            v = (value or "").strip()
            if len(v) < 32 or v in _PLACEHOLDER_SECRETS or "change-me" in v:
                weak.append(name)
        return weak

    def sms_enabled(self) -> bool:
        """验证码登录是否可用：配置了阿里云短信，或显式开启 Mock。"""
        return bool(self.sms_access_key_id) or self.sms_mock

    def get_cors_origins(self) -> List[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    def get_upload_key(self) -> str:
        """上传签名密钥，回退到 jwt_secret 保持向下兼容（开发环境）。"""
        return self.upload_signature_key or self.jwt_secret

    model_config = SettingsConfigDict(env_file=".env")

settings = Settings()
