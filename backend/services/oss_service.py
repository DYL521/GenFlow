"""
OSS client wrapper. Lazy-instantiated so the backend can boot in environments
where OSS isn't configured (local dev / Docker Desktop K8s with LocalStorage).
"""
from __future__ import annotations

from typing import Optional

import oss2

from config import settings


class OSSClient:
    def __init__(self):
        if not (settings.oss_access_key_id and settings.oss_endpoint and settings.oss_bucket):
            raise RuntimeError(
                "OSSClient requires oss_access_key_id, oss_endpoint, and oss_bucket — "
                "set them in env / .env, or avoid calling OSS endpoints in local mode."
            )
        self._auth = oss2.Auth(
            settings.oss_access_key_id,
            settings.oss_access_key_secret,
        )
        self._bucket = oss2.Bucket(
            self._auth,
            settings.oss_endpoint,
            settings.oss_bucket,
        )

    def presign_put(self, key: str, expires: int = 3600) -> str:
        return self._bucket.sign_url("PUT", key, expires, slash_safe=True)

    def presign_get(self, key: str, expires: int = 3600) -> str:
        return self._bucket.sign_url("GET", key, expires, slash_safe=True)

    def object_exists(self, key: str) -> bool:
        try:
            self._bucket.head_object(key)
            return True
        except oss2.exceptions.NoSuchKey:
            return False


_client: Optional[OSSClient] = None


def get_oss_client() -> OSSClient:
    """Lazy accessor. Raises if OSS isn't configured."""
    global _client
    if _client is None:
        _client = OSSClient()
    return _client
