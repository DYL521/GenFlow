"""Auth API schemas."""
from typing import Optional

from pydantic import BaseModel, EmailStr, Field


class SendOtpIn(BaseModel):
    phone: str = Field(description="11 位手机号", examples=["13800138000"])


class SendOtpOut(BaseModel):
    status: str = Field(description="发送状态")
    phone: Optional[str] = Field(default=None, description="接收验证码的手机号")


class RegisterIn(BaseModel):
    name: str = Field(description="用户昵称", examples=["张三"])
    phone: Optional[str] = Field(default=None, description="11 位手机号", examples=["13800138000"])
    email: Optional[EmailStr] = Field(default=None, description="邮箱地址", examples=["zhangsan@example.com"])
    password: str = Field(description="密码，至少 6 位", examples=["SecurePass123"])


class LoginPasswordIn(BaseModel):
    identifier: str = Field(description="手机号或邮箱", examples=["13800138000"])
    password: str = Field(description="登录密码", examples=["SecurePass123"])


class LoginOtpIn(BaseModel):
    phone: str = Field(description="11 位手机号", examples=["13800138000"])
    otp: str = Field(description="短信验证码", examples=["123456"])
    name: Optional[str] = Field(default=None, description="首次验证码登录时传入，用于自动注册", examples=["张三"])


class UserOut(BaseModel):
    id: str = Field(description="用户 ID")
    name: str = Field(description="用户昵称")
    email: Optional[str] = Field(default=None, description="邮箱地址")
    phone: Optional[str] = Field(default=None, description="手机号")
    has_password: bool = Field(default=False, description="账号是否已设置登录密码")


class ChangePasswordIn(BaseModel):
    current_password: Optional[str] = Field(default=None, description="当前密码；已设置密码的账号必填")
    new_password: str = Field(description="新密码，至少 6 位", examples=["NewSecurePass123"])


class ChangePasswordOut(BaseModel):
    status: str = Field(description="修改状态")
