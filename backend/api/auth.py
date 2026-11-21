from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from passlib.context import CryptContext

from config import settings
from models.user import User
from schemas.auth import (
    ChangePasswordIn,
    ChangePasswordOut,
    LoginOtpIn,
    LoginPasswordIn,
    RegisterIn,
    SendOtpIn,
    SendOtpOut,
    UserOut,
)
from schemas.common import TokenOut
from services import rate_limit
from services.jwt_service import create_token, get_current_user
from services.sms_service import send_otp, verify_otp

router = APIRouter()
pwd = CryptContext(schemes=["bcrypt"], deprecated="auto")

# Brute-force guards (per identifier / phone). Fail-open when Redis is down.
LOGIN_MAX_FAILS = 10
LOGIN_WINDOW = 900        # 15 min
OTP_MAX_FAILS = 5
OTP_WINDOW = 300          # matches OTP TTL


# ── Helpers ────────────────────────────────────────────────────

def _token_resp(user: User) -> TokenOut:
    return TokenOut(access_token=create_token(str(user.id)), token_type="bearer")


def _require_sms() -> None:
    if not settings.sms_enabled():
        raise HTTPException(status_code=503, detail="短信验证码登录未启用，请使用账号密码登录")


def _require_registration() -> None:
    if not settings.allow_registration:
        raise HTTPException(status_code=403, detail="本站未开放注册，请联系管理员创建账号")


async def _find_by_identifier(identifier: str) -> Optional[User]:
    """按手机号或邮箱查找用户。"""
    if "@" in identifier:
        return await User.find_one(User.email == identifier)
    return await User.find_one(User.phone == identifier)


# ── Endpoints ──────────────────────────────────────────────────

@router.post(
    "/send-otp",
    summary="发送短信验证码",
    response_description="验证码发送结果",
    response_model=SendOtpOut,
)
async def send_otp_endpoint(body: SendOtpIn):
    """发送验证码到手机号。"""
    _require_sms()
    phone = body.phone.strip()
    if not phone.isdigit() or len(phone) != 11:
        raise HTTPException(status_code=400, detail="手机号格式不正确")
    try:
        result = await send_otp(phone)
    except ValueError as e:
        raise HTTPException(status_code=429, detail=str(e)) from e
    return SendOtpOut(status=result.get("status", "ok"), phone=phone)


@router.post(
    "/register",
    summary="账号密码注册",
    response_description="新创建的用户信息",
    response_model=UserOut,
)
async def register(body: RegisterIn):
    """账号密码注册（手机号或邮箱均可）。"""
    _require_registration()
    if not body.phone and not body.email:
        raise HTTPException(status_code=400, detail="手机号或邮箱至少填一项")
    if len(body.password) < 6:
        raise HTTPException(status_code=400, detail="密码至少 6 位")

    if body.phone:
        if await User.find_one(User.phone == body.phone):
            raise HTTPException(status_code=400, detail="该手机号已注册")
    if body.email:
        if await User.find_one(User.email == body.email):
            raise HTTPException(status_code=400, detail="该邮箱已注册")

    user = User(
        name=body.name,
        phone=body.phone or None,
        email=body.email or None,
        password_hash=pwd.hash(body.password),
    )
    await user.insert()
    return UserOut(id=str(user.id), name=user.name, email=user.email, phone=user.phone, has_password=True)


@router.post(
    "/login",
    summary="账号密码登录",
    response_description="JWT access token",
    response_model=TokenOut,
)
async def login_password(body: LoginPasswordIn):
    """账号密码登录（手机号或邮箱 + 密码）。"""
    identifier = body.identifier.strip()
    key = f"login_fail:{identifier.lower()}"
    if await rate_limit.too_many(key, LOGIN_MAX_FAILS):
        raise HTTPException(status_code=429, detail="尝试次数过多，请稍后再试")
    user = await _find_by_identifier(identifier)
    if not user or not user.password_hash or not pwd.verify(body.password, user.password_hash):
        await rate_limit.record_failure(key, LOGIN_WINDOW)
        raise HTTPException(status_code=401, detail="账号或密码错误")
    await rate_limit.clear(key)
    return _token_resp(user)


@router.post(
    "/login-otp",
    summary="手机验证码登录",
    response_description="JWT access token；未注册手机号会自动建号",
    response_model=TokenOut,
)
async def login_otp(body: LoginOtpIn):
    """手机验证码登录；若手机号未注册则自动创建账号（需传 name）。"""
    _require_sms()
    phone = body.phone.strip()
    key = f"otp_fail:{phone}"
    if await rate_limit.too_many(key, OTP_MAX_FAILS):
        raise HTTPException(status_code=429, detail="尝试次数过多，请稍后再试")
    ok = await verify_otp(phone, body.otp.strip())
    if not ok:
        await rate_limit.record_failure(key, OTP_WINDOW)
        raise HTTPException(status_code=401, detail="验证码错误或已过期")
    await rate_limit.clear(key)

    user = await User.find_one(User.phone == phone)
    if not user:
        _require_registration()
        name = (body.name or "").strip() or phone
        user = User(name=name, phone=phone, phone_verified=True)
        await user.insert()
    else:
        user.phone_verified = True
        await user.save()

    return _token_resp(user)


@router.get(
    "/me",
    summary="获取当前用户信息",
    response_description="当前登录用户信息",
    response_model=UserOut,
)
async def me(user: User = Depends(get_current_user)):
    return UserOut(id=str(user.id), name=user.name, email=user.email, phone=user.phone,
                   has_password=bool(user.password_hash))


@router.post(
    "/change-password",
    summary="修改或设置登录密码",
    response_description="修改结果",
    response_model=ChangePasswordOut,
)
async def change_password(body: ChangePasswordIn, user: User = Depends(get_current_user)):
    """Change the password (or set one for an OTP-only account).

    Requires the current password when the account already has one; an account
    created via OTP login has no password yet and may set one without it.
    """
    if len(body.new_password) < 6:
        raise HTTPException(status_code=400, detail="密码至少 6 位")
    if user.password_hash:
        if not body.current_password or not pwd.verify(body.current_password, user.password_hash):
            raise HTTPException(status_code=401, detail="当前密码错误")
    user.password_hash = pwd.hash(body.new_password)
    await user.save()
    return ChangePasswordOut(status="ok")
