from pydantic_settings import BaseSettings

class Settings(BaseSettings):
    mongo_uri: str = "mongodb://localhost:27017"
    mongo_db: str = "genflow"
    redis_url: str = "redis://localhost:6379/0"
    jwt_secret: str = "dev-secret"
    jwt_algorithm: str = "HS256"
    jwt_expire_minutes: int = 10080
    oss_access_key_id: str = ""
    oss_access_key_secret: str = ""
    oss_bucket: str = "genflow-data"
    oss_endpoint: str = "https://oss-cn-hangzhou.aliyuncs.com"
    oss_region: str = "cn-hangzhou"
    # 阿里云短信（留空则走 Mock 模式，OTP 打印到日志）
    sms_access_key_id: str = ""
    sms_access_key_secret: str = ""
    sms_sign_name: str = "GenFlow"
    sms_template_code: str = "SMS_000000"  # 在阿里云控制台申请后填入
    local_storage_root: str = ""

    class Config:
        env_file = ".env"

settings = Settings()
