"""
Register Prefect deployments for GenFlow.

Run once after prefect-server is healthy:
    docker compose exec worker python flows/deploy.py

Idempotent — safe to re-run on every worker restart.

Code is baked into the worker image at /app, so we use `from_source(/app)`
rather than packing into a Docker image or pulling from git. The same call
works for process pool (worker reads /app directly) and Kubernetes pool
(spawned Job uses the same image so /app exists).

Env vars:
    PREFECT_WORK_POOL    pool to deploy to (default: "analysis")
    PREFECT_JOB_IMAGE    image for K8s Jobs (only used on kubernetes pool)
    PREFECT_JOB_CPU      cpu request for standard tier (default: "4")
    PREFECT_JOB_MEMORY   memory request for standard tier (default: "16Gi")
    PREFECT_JOB_CPU_HEAVY     cpu for heavy tier (default: "8")
    PREFECT_JOB_MEMORY_HEAVY  memory for heavy tier (default: "64Gi")
    REGISTER_HEAVY_TIER  "1" to also register step-heavy deployment
"""
import asyncio
import os
import sys
from pathlib import Path

# Ensure /app is importable (worker CWD is /app)
APP_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(APP_ROOT))

from flows.pipeline import pipeline_flow, step_flow  # noqa: E402

POOL_NAME = os.getenv("PREFECT_WORK_POOL", "analysis")
JOB_IMAGE = os.getenv("PREFECT_JOB_IMAGE", "")

# Env vars the K8s Job pod needs to talk to mongo / redis / OSS.
# Read at deploy-time from the init Job's environment (populated via envFrom
# configMap + secret in work-pool-init-job.yaml), then frozen into each
# deployment's job_variables. prefect-kubernetes appends these to the Job's
# container env spec alongside the Prefect-internal vars.
_JOB_ENV_PASSTHROUGH = (
    "MONGO_URI", "MONGO_DB",
    "REDIS_URL",
    "STORAGE_BACKEND", "STORAGE_WORK_DIR", "LOCAL_STORAGE_ROOT",
    "OSS_ACCESS_KEY_ID", "OSS_ACCESS_KEY_SECRET",
    "OSS_BUCKET", "OSS_ENDPOINT", "OSS_REGION",
    "JWT_SECRET", "UPLOAD_SIGNATURE_KEY",
    "PREFECT_API_URL",          # so flow code talking to Prefect uses same URL
)


def _passthrough_env() -> dict:
    return {k: os.environ[k] for k in _JOB_ENV_PASSTHROUGH if os.environ.get(k)}


def _job_vars(cpu: str = "", memory: str = "") -> dict:
    """K8s job_variables. Empty dict for process pool (ignored).

    Keys must match the prefect-kubernetes base job template variables
    (cpu_request / memory_request / memory_limit …); unknown keys are silently
    ignored, which is how the old "cpu"/"memory" keys never took effect.
    """
    if not JOB_IMAGE:
        return {}
    vars_: dict = {"image": JOB_IMAGE, "env": _passthrough_env()}
    # Jobs must run in the release namespace: the analysis PVC and the
    # worker's RBAC Role are namespaced. The template default is "default".
    if os.getenv("PREFECT_JOB_NAMESPACE"):
        vars_["namespace"] = os.environ["PREFECT_JOB_NAMESPACE"]
    if os.getenv("PREFECT_JOB_IMAGE_PULL_POLICY"):
        vars_["image_pull_policy"] = os.environ["PREFECT_JOB_IMAGE_PULL_POLICY"]
    if cpu:
        vars_["cpu_request"] = cpu
    if memory:
        vars_["memory_request"] = memory
        vars_["memory_limit"] = memory
    vars_["finished_job_ttl"] = int(os.getenv("PREFECT_JOB_TTL_SECONDS", "3600"))
    return vars_


async def main() -> None:
    source = str(APP_ROOT)

    pipeline_source = await pipeline_flow.from_source(
        source=source, entrypoint="flows/pipeline.py:pipeline_flow"
    )
    await pipeline_source.deploy(
        name="pipeline-run",
        work_pool_name=POOL_NAME,
        # pipeline_flow runs every R step as a subprocess of this pod, so it
        # needs the same resources as a standalone step, not a poller's 1Gi.
        job_variables=_job_vars(
            cpu=os.getenv("PREFECT_JOB_CPU", "4"),
            memory=os.getenv("PREFECT_JOB_MEMORY", "16Gi"),
        ),
    )

    step_source = await step_flow.from_source(
        source=source, entrypoint="flows/pipeline.py:step_flow"
    )
    await step_source.deploy(
        name="step-run",
        work_pool_name=POOL_NAME,
        job_variables=_job_vars(
            cpu=os.getenv("PREFECT_JOB_CPU", "4"),
            memory=os.getenv("PREFECT_JOB_MEMORY", "16Gi"),
        ),
    )

    print(f"Deployments registered on pool '{POOL_NAME}':")
    print("  pipeline-flow/pipeline-run")
    print("  step-flow/step-run")

    if os.getenv("REGISTER_HEAVY_TIER") == "1":
        heavy_source = await step_flow.from_source(
            source=source, entrypoint="flows/pipeline.py:step_flow"
        )
        await heavy_source.deploy(
            name="step-heavy",
            work_pool_name=POOL_NAME,
            job_variables=_job_vars(
                cpu=os.getenv("PREFECT_JOB_CPU_HEAVY", "8"),
                memory=os.getenv("PREFECT_JOB_MEMORY_HEAVY", "64Gi"),
            ),
        )
        print("  step-flow/step-heavy")


if __name__ == "__main__":
    asyncio.run(main())
