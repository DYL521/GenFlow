from datetime import datetime, timedelta, timezone
from typing import Optional

from beanie import PydanticObjectId
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jose import JWTError, jwt

from config import settings
from models.user import User

bearer = HTTPBearer(auto_error=False)
LOCAL_SINGLE_USER_EMAIL = "local@genflow.local"


def is_local_single_user_mode() -> bool:
    return (getattr(settings, "auth_mode", "multi_user") or "multi_user").strip().lower() == "local_single_user"


async def get_or_create_local_user() -> User:
    """Idempotently ensure the workstation user exists for AUTH_MODE=local_single_user."""
    user = await User.find_one(User.email == LOCAL_SINGLE_USER_EMAIL)
    if user is None:
        user = User(email=LOCAL_SINGLE_USER_EMAIL, name="Local Researcher")
        await user.insert()
    return user


def decode_token(token: str) -> dict:
    """解码并验证 JWT，失败时抛出 JWTError。供 WebSocket 等非 HTTP 场景使用。"""
    return jwt.decode(token, settings.jwt_secret, algorithms=[settings.jwt_algorithm])


def create_token(user_id: str) -> str:
    expire = datetime.now(timezone.utc) + timedelta(minutes=settings.jwt_expire_minutes)
    return jwt.encode(
        {"sub": user_id, "exp": expire},
        settings.jwt_secret,
        algorithm=settings.jwt_algorithm,
    )


async def get_current_user(
    creds: Optional[HTTPAuthorizationCredentials] = Depends(bearer),
) -> User:
    if creds is None or not creds.credentials:
        if is_local_single_user_mode():
            return await get_or_create_local_user()
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not authenticated")

    try:
        payload = jwt.decode(
            creds.credentials,
            settings.jwt_secret,
            algorithms=[settings.jwt_algorithm],
        )
        user_id: str = payload.get("sub")
    except JWTError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token") from None

    user = await User.get(PydanticObjectId(user_id))
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found")
    return user
