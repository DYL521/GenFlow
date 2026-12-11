"""
Storage abstraction for analysis artifacts.

Two backends:
  - LocalStorage: bare filesystem (docker compose / process-pool worker)
  - OSSStorage:   Aliyun OSS (K8s ephemeral Job — needs sync at step boundaries)

The R scripts always read/write a concrete local path. The storage layer
syncs that local path with the backing store before and after each step.

Backend selection: `STORAGE_BACKEND` env var, defaulting to "local" when
unset, or "oss" when `oss_access_key_id` is configured.
"""
from __future__ import annotations

import os
import shutil
from pathlib import Path
from typing import Protocol, runtime_checkable

from config import settings

# ── Protocol ──────────────────────────────────────────────────────────────────

@runtime_checkable
class Storage(Protocol):
    """Anything backing analysis data: local FS, OSS, future S3/MinIO, ..."""

    @property
    def local_root(self) -> Path:
        """Local working directory R scripts read from / write to."""
        ...

    def project_dir(self, project_id: str) -> Path:
        """Per-project local subdir; created on access."""
        ...

    def sync_step_inputs(self, project_id: str, step_num: int) -> None:
        """Ensure all inputs for ``step_num`` are present under ``project_dir``."""
        ...

    def sync_step_outputs(self, project_id: str, step_num: int) -> None:
        """Persist any outputs of ``step_num`` from ``project_dir`` to backing store."""
        ...

    def signed_url(self, key: str, expires_s: int = 3600) -> str:
        """URL the frontend can download `key` with."""
        ...


# ── LocalStorage ──────────────────────────────────────────────────────────────

class LocalStorage:
    """Direct filesystem. sync_* are no-ops: R already wrote where the API reads."""

    def __init__(self, root: str):
        if not root:
            raise ValueError("LocalStorage requires non-empty root")
        self._root = Path(root)
        self._root.mkdir(parents=True, exist_ok=True)

    @property
    def local_root(self) -> Path:
        return self._root

    def project_dir(self, project_id: str) -> Path:
        d = self._root / "projects" / project_id
        d.mkdir(parents=True, exist_ok=True)
        return d

    def sync_step_inputs(self, project_id: str, step_num: int) -> None:
        return  # already local

    def sync_step_outputs(self, project_id: str, step_num: int) -> None:
        return  # already local

    def signed_url(self, key: str, expires_s: int = 3600) -> str:
        # Frontend hits the backend's static file endpoints directly.
        return f"/files/{key}"


# ── OSSStorage ────────────────────────────────────────────────────────────────
#
# Object layout in OSS (mirrors the local layout one-to-one):
#
#   projects/<project_id>/input/<sample>/...          ← user uploads
#   projects/<project_id>/results/stepXX_*
#   projects/<project_id>/figures/stepXX_*
#   projects/<project_id>/tables/stepXX_*
#   projects/<project_id>/logs/stepXX/run_NNN.log
#   projects/<project_id>/report/index.html
#
# Sync strategy:
#   sync_step_inputs:  pull the *entire* project prefix down before each step.
#                      This is wasteful for large projects but correct — many
#                      steps depend on outputs from arbitrary earlier steps.
#                      Optimize later by reading STEP_DEFINITIONS dependency graph.
#   sync_step_outputs: push only files matching the step prefix (and per-step logs).

class OSSStorage:
    def __init__(
        self,
        *,
        endpoint: str,
        bucket: str,
        access_key: str,
        secret_key: str,
        work_dir: str,
    ):
        import oss2  # local import: keeps LocalStorage path free of the dep

        if not (endpoint and bucket and access_key and secret_key):
            raise ValueError("OSSStorage requires endpoint, bucket, access_key, secret_key")

        self._oss2 = oss2
        self._auth = oss2.Auth(access_key, secret_key)
        self._bucket = oss2.Bucket(self._auth, endpoint, bucket)
        self._bucket_name = bucket
        self._work_dir = Path(work_dir)
        self._work_dir.mkdir(parents=True, exist_ok=True)

    @property
    def local_root(self) -> Path:
        return self._work_dir

    def project_dir(self, project_id: str) -> Path:
        d = self._work_dir / "projects" / project_id
        d.mkdir(parents=True, exist_ok=True)
        return d

    # ── helpers ───────────────────────────────────────────────────────────────

    def _project_prefix(self, project_id: str) -> str:
        return f"projects/{project_id}/"

    def _download_prefix(self, prefix: str, dest: Path) -> int:
        count = 0
        for obj in self._oss2.ObjectIterator(self._bucket, prefix=prefix):
            if obj.key.endswith("/"):
                continue
            rel = obj.key[len(prefix):]
            local_path = dest / rel
            local_path.parent.mkdir(parents=True, exist_ok=True)
            self._bucket.get_object_to_file(obj.key, str(local_path))
            count += 1
        return count

    def _upload_file(self, local_path: Path, key: str) -> None:
        self._bucket.put_object_from_file(key, str(local_path))

    # ── sync hooks ────────────────────────────────────────────────────────────

    def sync_step_inputs(self, project_id: str, step_num: int) -> None:
        dest = self.project_dir(project_id)
        self._download_prefix(self._project_prefix(project_id), dest)

    def sync_step_outputs(self, project_id: str, step_num: int) -> None:
        project_local = self.project_dir(project_id)
        step_tag = f"step{step_num:02d}"
        prefix = self._project_prefix(project_id)

        for sub in ("results", "figures", "tables"):
            d = project_local / sub
            if not d.exists():
                continue
            for f in d.iterdir():
                if not f.is_file():
                    continue
                # match either explicit stepXX_ prefix, or .rds files referencing the step
                is_step = f.name.startswith(f"{step_tag}_")
                is_rds = sub == "results" and f.suffix.lower() == ".rds" and (
                    step_tag in f.name or f"0{step_num}_" in f.name
                )
                if not (is_step or is_rds):
                    continue
                self._upload_file(f, f"{prefix}{sub}/{f.name}")

        log_dir = project_local / "logs" / step_tag
        if log_dir.exists():
            for f in log_dir.iterdir():
                if f.is_file() and not f.is_symlink():
                    self._upload_file(f, f"{prefix}logs/{step_tag}/{f.name}")

        # Last step (12 = report): push the rendered report tree.
        if step_num == 12:
            report_dir = project_local / "report"
            if report_dir.exists():
                for f in report_dir.rglob("*"):
                    if f.is_file():
                        rel = f.relative_to(report_dir)
                        self._upload_file(f, f"{prefix}report/{rel}")

    def signed_url(self, key: str, expires_s: int = 3600) -> str:
        return self._bucket.sign_url("GET", key, expires_s, slash_safe=True)

    def cleanup_project_workspace(self, project_id: str) -> None:
        """Drop local copy after upload. Useful in ephemeral K8s Jobs."""
        d = self._work_dir / "projects" / project_id
        if d.exists():
            shutil.rmtree(d, ignore_errors=True)


class S3Storage:
    """Worker-side S3 / MinIO / R2 storage syncing local project dirs at step boundaries."""

    def __init__(
        self,
        *,
        bucket: str,
        work_dir: str,
        endpoint_url: str = "",
        access_key: str = "",
        secret_key: str = "",
        region: str = "us-east-1",
        force_path_style: bool = True,
    ):
        import boto3
        from botocore.config import Config as BotoConfig

        if not bucket:
            raise ValueError("S3Storage requires bucket")
        cfg = BotoConfig(
            signature_version="s3v4",
            s3={"addressing_style": "path" if force_path_style else "virtual"},
        )
        kwargs: dict = {"region_name": region or "us-east-1", "config": cfg}
        if endpoint_url:
            kwargs["endpoint_url"] = endpoint_url
        if access_key and secret_key:
            kwargs["aws_access_key_id"] = access_key
            kwargs["aws_secret_access_key"] = secret_key
        self._client = boto3.client("s3", **kwargs)
        self._bucket = bucket
        self._work_dir = Path(work_dir)
        self._work_dir.mkdir(parents=True, exist_ok=True)

    @property
    def local_root(self) -> Path:
        return self._work_dir

    def project_dir(self, project_id: str) -> Path:
        d = self._work_dir / "projects" / project_id
        d.mkdir(parents=True, exist_ok=True)
        return d

    def _project_prefix(self, project_id: str) -> str:
        return f"projects/{project_id}/"

    def sync_step_inputs(self, project_id: str, step_num: int) -> None:
        dest = self.project_dir(project_id)
        prefix = self._project_prefix(project_id)
        token = None
        while True:
            kwargs: dict = {"Bucket": self._bucket, "Prefix": prefix}
            if token:
                kwargs["ContinuationToken"] = token
            resp = self._client.list_objects_v2(**kwargs)
            for obj in resp.get("Contents") or []:
                key = obj["Key"]
                if key.endswith("/"):
                    continue
                rel = key[len(prefix):]
                local_path = dest / rel
                local_path.parent.mkdir(parents=True, exist_ok=True)
                self._client.download_file(self._bucket, key, str(local_path))
            if not resp.get("IsTruncated"):
                break
            token = resp.get("NextContinuationToken")
            if not token:
                break

    def sync_step_outputs(self, project_id: str, step_num: int) -> None:
        project_local = self.project_dir(project_id)
        step_tag = f"step{step_num:02d}"
        nn_prefix = f"{step_num:02d}_"
        prefix = self._project_prefix(project_id)
        for sub in ("results", "figures", "tables"):
            d = project_local / sub
            if not d.exists():
                continue
            for f in d.iterdir():
                if not f.is_file():
                    continue
                if f.name.startswith(nn_prefix) or f.name.startswith(f"{step_tag}_"):
                    self._client.upload_file(str(f), self._bucket, f"{prefix}{sub}/{f.name}")
        log_dir = project_local / "logs" / step_tag
        if log_dir.exists():
            for f in log_dir.iterdir():
                if f.is_file() and not f.is_symlink():
                    self._client.upload_file(str(f), self._bucket, f"{prefix}logs/{step_tag}/{f.name}")
        if step_num == 12:
            report_dir = project_local / "report"
            if report_dir.exists():
                for f in report_dir.rglob("*"):
                    if f.is_file():
                        rel = f.relative_to(report_dir).as_posix()
                        self._client.upload_file(str(f), self._bucket, f"{prefix}report/{rel}")

    def signed_url(self, key: str, expires_s: int = 3600) -> str:
        return self._client.generate_presigned_url(
            "get_object", Params={"Bucket": self._bucket, "Key": key}, ExpiresIn=expires_s
        )

    def cleanup_project_workspace(self, project_id: str) -> None:
        d = self._work_dir / "projects" / project_id
        if d.exists():
            shutil.rmtree(d, ignore_errors=True)


# ── Factory ───────────────────────────────────────────────────────────────────

_singleton: Storage | None = None


def get_storage() -> Storage:
    global _singleton
    if _singleton is not None:
        return _singleton

    backend = (os.environ.get("STORAGE_BACKEND") or settings.storage_backend or "").strip().lower()
    if not backend or backend == "auto":
        if settings.oss_access_key_id:
            backend = "oss"
        elif settings.s3_bucket and (settings.s3_access_key_id or settings.s3_endpoint_url):
            backend = "s3"
        else:
            backend = "local"

    if backend == "local":
        _singleton = LocalStorage(settings.local_storage_root)
    elif backend == "oss":
        work_dir = os.environ.get("STORAGE_WORK_DIR") or settings.local_storage_root \
                   or "/tmp/genflow-work"
        _singleton = OSSStorage(
            endpoint=settings.oss_endpoint,
            bucket=settings.oss_bucket,
            access_key=settings.oss_access_key_id,
            secret_key=settings.oss_access_key_secret,
            work_dir=work_dir,
        )
    elif backend == "s3":
        work_dir = os.environ.get("STORAGE_WORK_DIR") or settings.local_storage_root \
                   or "/tmp/genflow-work"
        _singleton = S3Storage(
            bucket=settings.s3_bucket,
            endpoint_url=settings.s3_endpoint_url,
            access_key=settings.s3_access_key_id,
            secret_key=settings.s3_secret_access_key,
            region=settings.s3_region,
            force_path_style=settings.s3_force_path_style,
            work_dir=work_dir,
        )
    else:
        raise ValueError(f"Unknown STORAGE_BACKEND: {backend!r} (expected 'local', 'oss', or 's3')")

    return _singleton


def reset_storage_singleton() -> None:
    """Test helper — drop the cached instance so the next get_storage() rebuilds."""
    global _singleton
    _singleton = None
