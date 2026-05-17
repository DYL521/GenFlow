#!/bin/sh
# Entrypoint for the Prefect worker container.
# Steps:
#   1. Ensure the work pool exists (idempotent).
#   2. Register/refresh deployments from baked-in source.
#   3. Hand off to `prefect worker start` (exec → signals propagate cleanly).
set -e

POOL="${PREFECT_WORK_POOL:-analysis}"
WORKER_NAME="${PREFECT_WORKER_NAME:-genflow-worker}"

echo "[entrypoint] Ensuring work pool '$POOL' (type=process)"
prefect work-pool create "$POOL" --type process --overwrite >/dev/null 2>&1 || true

echo "[entrypoint] Registering deployments"
python flows/deploy.py

echo "[entrypoint] Starting worker '$WORKER_NAME' on pool '$POOL'"
exec prefect worker start --pool "$POOL" --name "$WORKER_NAME"
