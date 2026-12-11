import asyncio
import os
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import EmailStr, TypeAdapter, ValidationError

from config import settings
from models.project import Project
from models.user import User
from schemas.auth import (
    ChangePasswordIn,
    ChangePasswordOut,
    LoginOtpIn,
    LoginPasswordIn,
    RegisterIn,
    SendOtpIn,
    SendOtpOut,
    UpdateProfileIn,
    UserOut,
)
from schemas.common import TokenOut
from services import rate_limit
from services.jwt_service import (
    create_token,
    get_current_user,
    get_or_create_local_user,
    is_local_single_user_mode,
)
from services.password import hash_password, verify_password
from services.sms_service import send_otp, verify_otp
from services.storage import try_get_storage

router = APIRouter()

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
        password_hash=hash_password(body.password),
    )
    await user.insert()
    return UserOut(id=str(user.id), name=user.name, email=user.email, phone=user.phone, has_password=True)


@router.post(
    "/login",
    summary="账号密码登录",
    response_description="JWT access token",
    response_model=TokenOut,
)
async def login_password(body: LoginPasswordIn, response: Response):
    """账号密码登录（手机号或邮箱 + 密码）。"""
    response.headers["Cache-Control"] = "private, no-store"
    identifier = body.identifier.strip()
    key = f"login_fail:{identifier.lower()}"
    if await rate_limit.too_many(key, LOGIN_MAX_FAILS):
        raise HTTPException(status_code=429, detail="尝试次数过多，请稍后再试")
    user = await _find_by_identifier(identifier)
    if not user or not user.password_hash or not verify_password(body.password, user.password_hash):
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
async def login_otp(body: LoginOtpIn, response: Response):
    """手机验证码登录；若手机号未注册则自动创建账号（需传 name）。"""
    response.headers["Cache-Control"] = "private, no-store"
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


def _dir_size_bytes(root: Path) -> int:
    total = 0
    stack = [root]
    while stack:
        current = stack.pop()
        try:
            with os.scandir(current) as entries:
                for entry in entries:
                    try:
                        if entry.is_symlink():
                            continue
                        if entry.is_dir(follow_symlinks=False):
                            stack.append(Path(entry.path))
                        elif entry.is_file(follow_symlinks=False):
                            total += entry.stat(follow_symlinks=False).st_size
                    except OSError:
                        continue
        except OSError:
            continue
    return total


def _sum_project_dirs(sr: Path, project_ids: list[str]) -> int:
    total = 0
    for pid in project_ids:
        pdir = (sr / "projects" / pid).resolve()
        if pdir.is_relative_to(sr) and pdir.exists():
            total += _dir_size_bytes(pdir)
    return total


async def _compute_user_storage_bytes(user: User) -> Optional[int]:
    """Sum storage usage across all projects owned by `user` (Local or OSS)."""
    storage = try_get_storage()
    if storage is None:
        return None
    try:
        projects = await Project.find(Project.user_id == user.id).to_list()
    except Exception:
        return None
    pids = [str(p.id) for p in projects]
    return await asyncio.to_thread(
        lambda: sum(storage.prefix_size_bytes(f"projects/{pid}") for pid in pids)
    )


def _user_out(user: User, used_bytes: Optional[int] = None) -> UserOut:
    created = user.created_at.isoformat() if getattr(user, "created_at", None) else None
    return UserOut(
        id=str(user.id),
        name=user.name,
        email=user.email,
        phone=user.phone,
        has_password=bool(user.password_hash),
        phone_verified=bool(getattr(user, "phone_verified", False)),
        quota_gb=int(getattr(user, "quota_gb", 10) or 10),
        used_bytes=used_bytes,
        created_at=created,
    )


@router.get(
    "/me",
    summary="获取当前用户信息",
    response_description="当前登录用户信息",
    response_model=UserOut,
)
async def me(response: Response, user: User = Depends(get_current_user)):
    response.headers["Cache-Control"] = "private, no-store"
    return _user_out(user, used_bytes=await _compute_user_storage_bytes(user))


@router.patch(
    "/me",
    summary="更新当前用户资料",
    response_description="更新后的用户信息",
    response_model=UserOut,
)
async def update_me(
    body: UpdateProfileIn,
    response: Response,
    user: User = Depends(get_current_user),
):
    """Update display name, email, or phone while preserving at least one login identifier."""
    response.headers["Cache-Control"] = "private, no-store"
    fields = body.model_fields_set

    new_name = user.name
    if "name" in fields:
        cleaned_name = (body.name or "").strip()
        if not cleaned_name or len(cleaned_name) > 60:
            raise HTTPException(status_code=400, detail="姓名不能为空且不超过 60 个字符")
        new_name = cleaned_name

    new_email = user.email
    if "email" in fields:
        raw_email = (body.email or "").strip()
        if raw_email:
            try:
                new_email = str(TypeAdapter(EmailStr).validate_python(raw_email))
            except ValidationError:
                raise HTTPException(status_code=400, detail="邮箱格式不正确") from None
        else:
            new_email = None

    new_phone = user.phone
    if "phone" in fields:
        raw_phone = (body.phone or "").strip()
        if raw_phone:
            if not raw_phone.isdigit() or len(raw_phone) != 11:
                raise HTTPException(status_code=400, detail="手机号格式不正确，请输入 11 位数字")
            new_phone = raw_phone
        else:
            new_phone = None

    if not new_email and not new_phone:
        raise HTTPException(status_code=400, detail="手机号与邮箱至少保留一项，无法全部解绑")

    if new_email and new_email != user.email:
        existing = await User.find_one(User.email == new_email)
        if existing and existing.id != user.id:
            raise HTTPException(status_code=400, detail="该邮箱已被其他账号使用")

    if new_phone and new_phone != user.phone:
        existing = await User.find_one(User.phone == new_phone)
        if existing and existing.id != user.id:
            raise HTTPException(status_code=400, detail="该手机号已被其他账号使用")
        user.phone_verified = False

    user.name = new_name
    user.email = new_email
    user.phone = new_phone
    await user.save()
    return _user_out(user, used_bytes=await _compute_user_storage_bytes(user))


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
        if not body.current_password or not verify_password(body.current_password, user.password_hash):
            raise HTTPException(status_code=401, detail="当前密码错误")
    user.password_hash = hash_password(body.new_password)
    await user.save()
    return ChangePasswordOut(status="ok")


@router.post(
    "/local-session",
    summary="单机工作站免登录会话",
    response_description="仅当 AUTH_MODE=local_single_user 时签发本地工作站 JWT",
    response_model=TokenOut,
)
async def local_single_user_session():
    if not is_local_single_user_mode():
        raise HTTPException(status_code=404, detail="Single-user local mode is not enabled")
    user = await get_or_create_local_user()
    return _token_resp(user)
