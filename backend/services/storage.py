"""Unified storage abstraction for GenFlow (LocalStorage + Aliyun OssStorage).

Defines a clean ``StorageBackend`` protocol so future object stores (such as
S3 / MinIO) can be plugged in without modifying API handlers.
"""
from __future__ import annotations

import asyncio
import mimetypes
import shutil
from dataclasses import dataclass
from pathlib import Path
from typing import Any, List, Optional, Protocol, runtime_checkable

from fastapi import HTTPException
from fastapi.responses import FileResponse, Response

from config import settings


class StorageNotConfiguredError(RuntimeError):
    """Raised when neither local storage nor OSS is configured."""


@dataclass(frozen=True)
class StorageObject:
    key: str
    size_bytes: int


@runtime_checkable
class StorageBackend(Protocol):
    """Standard storage contract (Local, Aliyun OSS, and reserved S3 slot)."""

    kind: str

    def exists(self, key: str) -> bool: ...
    def read_bytes(self, key: str) -> bytes: ...
    def read_text(self, key: str, encoding: str = "utf-8") -> str: ...
    def put_bytes(self, key: str, data: bytes, content_type: Optional[str] = None) -> None: ...
    def list_objects(self, prefix: str) -> List[StorageObject]: ...
    def prefix_size_bytes(self, prefix: str) -> int: ...
    def presign_put(self, key: str, expires: int = 3600) -> str: ...
    def presign_get(self, key: str, expires: int = 60) -> str: ...
    def resolve_local_path(self, key: str) -> Optional[Path]: ...
    def delete_prefix(self, prefix: str) -> int: ...


def _norm_key(key: str) -> str:
    clean = (key or "").lstrip("/")
    if not clean or ".." in Path(clean).parts:
        raise PermissionError("Invalid storage key")
    return clean


class LocalStorage:
    """Filesystem-backed storage with strict root-confinement checks."""

    kind = "local"

    def __init__(self, root: str | Path):
        if not root:
            raise StorageNotConfiguredError("local_storage_root is empty")
        self._root = Path(root).resolve()

    @property
    def root(self) -> Path:
        return self._root

    def resolve_local_path(self, key: str) -> Path:
        clean = _norm_key(key)
        dest = (self._root / clean).resolve()
        if not dest.is_relative_to(self._root) or dest == self._root:
            raise PermissionError("Path escapes storage root")
        return dest

    def exists(self, key: str) -> bool:
        try:
            return self.resolve_local_path(key).exists()
        except PermissionError:
            return False

    def read_bytes(self, key: str) -> bytes:
        fp = self.resolve_local_path(key)
        if not fp.exists() or not fp.is_file():
            raise FileNotFoundError(key)
        return fp.read_bytes()

    def read_text(self, key: str, encoding: str = "utf-8") -> str:
        return self.read_bytes(key).decode(encoding, errors="replace")

    def put_bytes(self, key: str, data: bytes, content_type: Optional[str] = None) -> None:
        fp = self.resolve_local_path(key)
        fp.parent.mkdir(parents=True, exist_ok=True)
        fp.write_bytes(data)

    def list_objects(self, prefix: str) -> List[StorageObject]:
        clean = (prefix or "").strip("/")
        if ".." in Path(clean).parts:
            raise PermissionError("Invalid storage prefix")
        target = (self._root / clean).resolve() if clean else self._root
        if not target.is_relative_to(self._root):
            raise PermissionError("Prefix escapes storage root")
        if not target.exists():
            return []
        if target.is_file():
            rel = target.relative_to(self._root).as_posix()
            return [StorageObject(key=rel, size_bytes=target.stat().st_size)]
        out: List[StorageObject] = []
        for fp in target.rglob("*"):
            if fp.is_file() and not fp.is_symlink():
                try:
                    resolved = fp.resolve()
                    if not resolved.is_relative_to(self._root):
                        continue
                    out.append(StorageObject(
                        key=fp.relative_to(self._root).as_posix(),
                        size_bytes=fp.stat().st_size,
                    ))
                except OSError:
                    continue
        out.sort(key=lambda o: o.key)
        return out

    def prefix_size_bytes(self, prefix: str) -> int:
        return sum(obj.size_bytes for obj in self.list_objects(prefix))

    def presign_put(self, key: str, expires: int = 3600) -> str:
        raise NotImplementedError("Local upload URLs are signed by upload API")

    def presign_get(self, key: str, expires: int = 60) -> str:
        raise NotImplementedError("Local downloads are served via FileResponse")

    def delete_prefix(self, prefix: str) -> int:
        clean = (prefix or "").strip("/")
        if not clean or ".." in Path(clean).parts:
            raise PermissionError("Invalid delete prefix")
        target = (self._root / clean).resolve()
        if not target.is_relative_to(self._root) or target == self._root:
            raise PermissionError("Delete prefix escapes storage root")
        if not target.exists():
            return 0
        if target.is_file():
            target.unlink()
            return 1
        count = sum(1 for f in target.rglob("*") if f.is_file())
        shutil.rmtree(target)
        return count


class OssStorage:
    """Aliyun OSS backend implementing ``StorageBackend`` via ``oss2``."""

    kind = "oss"

    def __init__(self, bucket: Any = None):
        if bucket is None:
            from services.oss_service import get_oss_client
            bucket = get_oss_client()._bucket
        self._bucket = bucket

    def resolve_local_path(self, key: str) -> Optional[Path]:
        return None

    def exists(self, key: str) -> bool:
        import oss2
        clean = _norm_key(key)
        try:
            self._bucket.head_object(clean)
            return True
        except oss2.exceptions.NoSuchKey:
            return False

    def read_bytes(self, key: str) -> bytes:
        import oss2
        clean = _norm_key(key)
        try:
            obj = self._bucket.get_object(clean)
            return obj.read()
        except oss2.exceptions.NoSuchKey as exc:
            raise FileNotFoundError(clean) from exc

    def read_text(self, key: str, encoding: str = "utf-8") -> str:
        return self.read_bytes(key).decode(encoding, errors="replace")

    def put_bytes(self, key: str, data: bytes, content_type: Optional[str] = None) -> None:
        clean = _norm_key(key)
        headers = {"Content-Type": content_type} if content_type else None
        self._bucket.put_object(clean, data, headers=headers)

    def list_objects(self, prefix: str) -> List[StorageObject]:
        import oss2
        clean = (prefix or "").lstrip("/")
        if ".." in Path(clean).parts:
            raise PermissionError("Invalid storage prefix")
        out: List[StorageObject] = []
        for info in oss2.ObjectIterator(self._bucket, prefix=clean):
            if info.key.endswith("/"):
                continue
            out.append(StorageObject(key=info.key, size_bytes=int(getattr(info, "size", 0) or 0)))
        out.sort(key=lambda o: o.key)
        return out

    def prefix_size_bytes(self, prefix: str) -> int:
        return sum(obj.size_bytes for obj in self.list_objects(prefix))

    def presign_put(self, key: str, expires: int = 3600) -> str:
        clean = _norm_key(key)
        return self._bucket.sign_url("PUT", clean, expires, slash_safe=True)

    def presign_get(self, key: str, expires: int = 60) -> str:
        clean = _norm_key(key)
        return self._bucket.sign_url("GET", clean, expires, slash_safe=True)

    def delete_prefix(self, prefix: str) -> int:
        clean = (prefix or "").strip("/")
        if not clean or ".." in Path(clean).parts:
            raise PermissionError("Invalid delete prefix")
        keys = [obj.key for obj in self.list_objects(f"{clean}/")]
        deleted = 0
        for i in range(0, len(keys), 1000):
            batch = keys[i : i + 1000]
            self._bucket.batch_delete_objects(batch)
            deleted += len(batch)
        return deleted


class S3Storage:
    """S3-compatible object storage (AWS S3, MinIO, Cloudflare R2, Ceph) via ``boto3``."""

    kind = "s3"

    def __init__(
        self,
        *,
        bucket: Optional[str] = None,
        client: Any = None,
        endpoint_url: Optional[str] = None,
        access_key_id: Optional[str] = None,
        secret_access_key: Optional[str] = None,
        region: Optional[str] = None,
        force_path_style: Optional[bool] = None,
    ):
        self._bucket = (bucket if bucket is not None else settings.s3_bucket) or ""
        if not self._bucket:
            raise StorageNotConfiguredError("S3_BUCKET is required when STORAGE_BACKEND=s3")
        if client is not None:
            self._client = client
            return
        import boto3
        from botocore.config import Config as BotoConfig

        ep = endpoint_url if endpoint_url is not None else settings.s3_endpoint_url
        ak = access_key_id if access_key_id is not None else settings.s3_access_key_id
        sk = secret_access_key if secret_access_key is not None else settings.s3_secret_access_key
        reg = (region if region is not None else settings.s3_region) or "us-east-1"
        path_style = settings.s3_force_path_style if force_path_style is None else force_path_style

        cfg = BotoConfig(
            signature_version="s3v4",
            s3={"addressing_style": "path" if path_style else "virtual"},
        )
        kwargs: dict[str, Any] = {"region_name": reg, "config": cfg}
        if ep:
            kwargs["endpoint_url"] = ep
        if ak and sk:
            kwargs["aws_access_key_id"] = ak
            kwargs["aws_secret_access_key"] = sk
        self._client = boto3.client("s3", **kwargs)

    @staticmethod
    def _is_not_found(exc: Exception) -> bool:
        resp = getattr(exc, "response", None) or {}
        code = str((resp.get("Error") or {}).get("Code", ""))
        status = int((resp.get("ResponseMetadata") or {}).get("HTTPStatusCode", 0) or 0)
        return status == 404 or code in ("404", "NoSuchKey", "NotFound")

    def resolve_local_path(self, key: str) -> Optional[Path]:
        return None

    def exists(self, key: str) -> bool:
        clean = _norm_key(key)
        try:
            self._client.head_object(Bucket=self._bucket, Key=clean)
            return True
        except Exception as exc:
            if self._is_not_found(exc):
                return False
            raise

    def read_bytes(self, key: str) -> bytes:
        clean = _norm_key(key)
        try:
            resp = self._client.get_object(Bucket=self._bucket, Key=clean)
            body = resp["Body"]
            return body.read() if hasattr(body, "read") else bytes(body)
        except Exception as exc:
            if self._is_not_found(exc):
                raise FileNotFoundError(clean) from exc
            raise

    def read_text(self, key: str, encoding: str = "utf-8") -> str:
        return self.read_bytes(key).decode(encoding, errors="replace")

    def put_bytes(self, key: str, data: bytes, content_type: Optional[str] = None) -> None:
        clean = _norm_key(key)
        kwargs: dict[str, Any] = {"Bucket": self._bucket, "Key": clean, "Body": data}
        if content_type:
            kwargs["ContentType"] = content_type
        self._client.put_object(**kwargs)

    def list_objects(self, prefix: str) -> List[StorageObject]:
        clean = (prefix or "").lstrip("/")
        if ".." in Path(clean).parts:
            raise PermissionError("Invalid storage prefix")
        out: List[StorageObject] = []
        token: Optional[str] = None
        while True:
            kwargs: dict[str, Any] = {"Bucket": self._bucket, "Prefix": clean}
            if token:
                kwargs["ContinuationToken"] = token
            resp = self._client.list_objects_v2(**kwargs)
            for info in resp.get("Contents") or []:
                k = str(info.get("Key") or "")
                if not k or k.endswith("/"):
                    continue
                out.append(StorageObject(key=k, size_bytes=int(info.get("Size", 0) or 0)))
            if not resp.get("IsTruncated"):
                break
            token = resp.get("NextContinuationToken")
            if not token:
                break
        out.sort(key=lambda o: o.key)
        return out

    def prefix_size_bytes(self, prefix: str) -> int:
        return sum(obj.size_bytes for obj in self.list_objects(prefix))

    def presign_put(self, key: str, expires: int = 3600) -> str:
        clean = _norm_key(key)
        return self._client.generate_presigned_url(
            "put_object",
            Params={"Bucket": self._bucket, "Key": clean},
            ExpiresIn=expires,
        )

    def presign_get(self, key: str, expires: int = 60) -> str:
        clean = _norm_key(key)
        return self._client.generate_presigned_url(
            "get_object",
            Params={"Bucket": self._bucket, "Key": clean},
            ExpiresIn=expires,
        )

    def delete_prefix(self, prefix: str) -> int:
        clean = (prefix or "").strip("/")
        if not clean or ".." in Path(clean).parts:
            raise PermissionError("Invalid delete prefix")
        keys = [obj.key for obj in self.list_objects(f"{clean}/")]
        deleted = 0
        for i in range(0, len(keys), 1000):
            batch = [{"Key": k} for k in keys[i : i + 1000]]
            self._client.delete_objects(Bucket=self._bucket, Delete={"Objects": batch})
            deleted += len(batch)
        return deleted


def get_storage() -> StorageBackend:
    """Resolve the active ``StorageBackend`` from settings.

    Supports ``local``, ``oss``, ``s3`` (AWS S3 / MinIO / R2 / Ceph), and
    ``auto`` (prefers OSS → S3 → Local based on configured credentials).
    """
    mode = (getattr(settings, "storage_backend", "auto") or "auto").strip().lower()
    if mode == "s3":
        return S3Storage()
    if mode == "oss" or (mode == "auto" and settings.oss_access_key_id):
        return OssStorage()
    if mode == "auto" and settings.s3_bucket and (settings.s3_access_key_id or settings.s3_endpoint_url):
        return S3Storage()
    if mode in ("local", "auto") and settings.local_storage_root:
        return LocalStorage(settings.local_storage_root)
    raise StorageNotConfiguredError("Neither OSS, S3, nor LOCAL_STORAGE_ROOT is configured")


def try_get_storage() -> Optional[StorageBackend]:
    try:
        return get_storage()
    except (StorageNotConfiguredError, NotImplementedError, RuntimeError):
        return None


async def serve_storage_file(
    storage: StorageBackend,
    key: str,
    *,
    filename: Optional[str] = None,
    media_type: Optional[str] = None,
    inline: bool = False,
) -> Response:
    """Return a FastAPI response for a storage object (zero-copy locally, proxied on OSS)."""
    local_fp = storage.resolve_local_path(key)
    if local_fp is not None:
        if not local_fp.exists() or not local_fp.is_file():
            raise HTTPException(404, "File not found")
        if inline:
            return FileResponse(
                str(local_fp),
                media_type=media_type,
                headers={"Cache-Control": "private, no-store"},
            )
        return FileResponse(
            str(local_fp),
            media_type=media_type,
            filename=filename or local_fp.name,
            headers={"Cache-Control": "private, no-store"},
        )

    try:
        data = await asyncio.to_thread(storage.read_bytes, key)
    except FileNotFoundError:
        raise HTTPException(404, "File not found") from None
    except PermissionError:
        raise HTTPException(403, "Access denied") from None

    guessed_type = media_type or mimetypes.guess_type(filename or key)[0] or "application/octet-stream"
    headers = {"Cache-Control": "private, no-store"}
    if not inline and (filename or key):
        dl_name = filename or Path(key).name
        headers["Content-Disposition"] = f'attachment; filename="{dl_name}"'
    return Response(content=data, media_type=guessed_type, headers=headers)
