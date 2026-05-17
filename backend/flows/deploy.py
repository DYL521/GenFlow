# backend/flows/deploy.py
"""
Register Prefect deployments for GenFlow.

Run once after prefect-server is healthy:
    docker compose exec worker python flows/deploy.py

Or during initial container startup (see docker-compose CMD).
Idempotent — safe to run on every worker restart.
"""
import asyncio
import sys
import os

# Ensure /app is importable (worker CWD is /app)
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from flows.pipeline import pipeline_flow, step_flow


async def main():
    await pipeline_flow.deploy(
        name="pipeline-run",
        work_pool_name="analysis",
    )
    await step_flow.deploy(
        name="step-run",
        work_pool_name="analysis",
    )
    print("Deployments registered:")
    print("  pipeline-flow/pipeline-run")
    print("  step-flow/step-run")


if __name__ == "__main__":
    asyncio.run(main())
