"""
Create or update the Prefect work pool with a custom base job template.

For Kubernetes pools running in LocalStorage mode, patches the template to
mount the shared `analysis-data` PVC into every Job at /data/analysis.
Without this, Job pods can't see user uploads written by the backend nor
produce outputs visible to the backend, and R steps fail with cryptic
"unsupported format" errors (the input directory looks empty).

For OSS mode this patch is skipped — Jobs reach object storage over the
network and don't need a shared filesystem.

Env (all read at runtime, set via the work-pool-init Job's envFrom):
    PREFECT_WORK_POOL        pool name (required)
    PREFECT_WORK_POOL_TYPE   "kubernetes" | "process" (default: kubernetes)
    ANALYSIS_PVC             PVC name to mount (when local storage)
    STORAGE_BACKEND          "local" | "oss"
    LOCAL_STORAGE_ROOT       mount path inside Job (default /data/analysis)
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

POOL_NAME = os.environ["PREFECT_WORK_POOL"]
POOL_TYPE = os.environ.get("PREFECT_WORK_POOL_TYPE", "kubernetes")
PVC_NAME = os.environ.get("ANALYSIS_PVC", "")
STORAGE_BACKEND = (os.environ.get("STORAGE_BACKEND") or "local").lower()
MOUNT_PATH = os.environ.get("LOCAL_STORAGE_ROOT") or "/data/analysis"


def _get_default_template() -> dict:
    out = subprocess.check_output(
        ["prefect", "work-pool", "get-default-base-job-template", "--type", POOL_TYPE],
        text=True,
    )
    return json.loads(out)


def _patch_for_local_storage(template: dict) -> dict:
    pod_spec = template["job_configuration"]["job_manifest"]["spec"]["template"]["spec"]
    container = pod_spec["containers"][0]

    mounts = container.setdefault("volumeMounts", [])
    if not any(v.get("name") == "analysis-data" for v in mounts):
        mounts.append({"name": "analysis-data", "mountPath": MOUNT_PATH})

    volumes = pod_spec.setdefault("volumes", [])
    if not any(v.get("name") == "analysis-data" for v in volumes):
        volumes.append({
            "name": "analysis-data",
            "persistentVolumeClaim": {"claimName": PVC_NAME},
        })
    return template


def main() -> int:
    template = _get_default_template()

    if POOL_TYPE == "kubernetes" and STORAGE_BACKEND == "local" and PVC_NAME:
        template = _patch_for_local_storage(template)
        print(f"[init_pool] Patched template: PVC '{PVC_NAME}' → {MOUNT_PATH}", flush=True)
    else:
        print(
            f"[init_pool] Default template "
            f"(pool_type={POOL_TYPE}, backend={STORAGE_BACKEND}, pvc={PVC_NAME!r})",
            flush=True,
        )

    template_path = Path("/tmp/pool-template.json")
    template_path.write_text(json.dumps(template))

    subprocess.check_call([
        "prefect", "work-pool", "create",
        POOL_NAME,
        "--type", POOL_TYPE,
        "--base-job-template", str(template_path),
        "--overwrite",
    ])
    print(f"[init_pool] Work pool '{POOL_NAME}' ({POOL_TYPE}) ready", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
