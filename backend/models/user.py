from datetime import datetime, timezone
from typing import Optional

from beanie import Document
from pydantic import EmailStr, model_validator
from pymongo import ASCENDING, IndexModel


class User(Document):
    email: Optional[EmailStr] = None
    phone: Optional[str] = None       # 手机号，如 13800138000
    password_hash: Optional[str] = None
    name: str
    phone_verified: bool = False
    created_at: datetime = None
    quota_gb: int = 10

    @model_validator(mode="after")
    def require_identifier(self):
        if not self.email and not self.phone:
            raise ValueError("email or phone is required")
        return self

    def model_post_init(self, __context):
        if self.created_at is None:
            self.created_at = datetime.now(timezone.utc)

    class Settings:
        name = "users"
        indexes = [
            IndexModel([("email", ASCENDING)], sparse=True),
            IndexModel([("phone", ASCENDING)], sparse=True),
        ]
