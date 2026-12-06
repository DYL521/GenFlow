#!/usr/bin/env python
"""
Serve GenFlow Prefect flows. Blocks forever — intended as the container entrypoint.

`serve()` registers both deployments with Prefect Server on startup, then polls
for scheduled runs and executes them as subprocesses in this same container.
No separate `prefect worker start` or work-pool configuration required.
"""
import os
import sys

# Ensure /app is on the path when run as `python flows/serve.py`
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from prefect import serve

from flows.pipeline import pipeline_flow, step_flow

if __name__ == "__main__":
    serve(
        pipeline_flow.to_deployment("pipeline-run"),
        step_flow.to_deployment("step-run"),
    )
