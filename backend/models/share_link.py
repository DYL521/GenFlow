"""Shareable read-only reviewer link model (v1.3.0).

Stores only SHA-256(token) in MongoDB so plaintext tokens are never recoverable
from the database; supports expiration, one-click revocation, and access tracking.
"""
from __future__ import annotations

import hashlib
import secrets
from datetime import datetime, timezone
from typing import Optional

from beanie import Document, Indexed, PydanticObjectId
from pydantic import Field


def hash_share_token(token: str) -> str:
    return hashlib.sha256((token or "").encode("utf-8")).hexdigest()


def generate_share_token() -> tuple[str, str, str]:
    """Return ``(plaintext_token, token_hash, token_prefix)``."""
    token = secrets.token_urlsafe(32)
    return token, hash_share_token(token), token[:8]


class ShareLink(Document):
    project_id: Indexed(PydanticObjectId)  # type: ignore[valid-type]
    created_by: PydanticObjectId
    token_hash: Indexed(str, unique=True)  # type: ignore[valid-type]
    token_prefix: str = Field(default="")
    label: str = Field(default="Reviewer link")
    expires_at: datetime
    revoked: bool = Field(default=False)
    access_count: int = Field(default=0)
    last_accessed_at: Optional[datetime] = Field(default=None)
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))

    def is_active(self, now: Optional[datetime] = None) -> bool:
        if self.revoked:
            return False
        cur = now or datetime.now(timezone.utc)
        exp = self.expires_at
        if exp.tzinfo is None:
            exp = exp.replace(tzinfo=timezone.utc)
        return exp > cur

    class Settings:
        name = "share_links"
