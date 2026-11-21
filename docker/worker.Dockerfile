# ─── Prefect Worker (R + Python) ──────────────────────────────────────────────
# Requires r-base image to be built first:
#   docker build -f docker/r-base.Dockerfile -t genflow-r-base:4.5.2 .
# In CI, pass --build-arg R_BASE_IMAGE=<registry>/<ns>/r-base:<tag> to use
# the version stored in ACR instead of a local tag.
ARG R_BASE_IMAGE=genflow-r-base:4.5.2
FROM ${R_BASE_IMAGE}

# Install CJK fonts so Typst-rendered PDFs display Chinese characters correctly.
RUN apt-get update && apt-get install -y --no-install-recommends \
    fonts-noto-cjk \
    && rm -rf /var/lib/apt/lists/*

# Install uv for fast Python dep management
COPY --from=ghcr.io/astral-sh/uv:latest /uv /usr/local/bin/uv

WORKDIR /app

ENV UV_PROJECT_ENVIRONMENT=/venv
ENV UV_LINK_MODE=copy
ENV PATH="/venv/bin:$PATH"

# Python deps (cached layer)
COPY backend/pyproject.toml backend/uv.lock* ./
RUN uv sync --frozen --no-dev --no-install-project

# Worker-only extras: prefect-kubernetes adds the kubernetes work-pool type
# (needed by `prefect worker start --type kubernetes` and `work-pool create --type kubernetes`).
# Harmless on process-pool workers — module loaded only when --type kubernetes.
RUN uv pip install --no-cache "prefect-kubernetes>=0.5,<1"

# Application code
COPY backend/ .

# Stash pyproject.toml + uv.lock outside /app so Prefect 3.7's
# `_workspace_starter._uv_run_command` doesn't see them and try to
# `uv run --project /app -m prefect.flow_engine ...` — which rebuilds
# /venv with a different Python and breaks all imports inside the Job pod.
# venv is already populated; runtime doesn't need the manifest.
RUN mv /app/pyproject.toml /opt/genflow-build-manifest.toml 2>/dev/null || true \
 && rm -f /app/uv.lock

# R scripts and Quarto report baked in (override via volume in dev)
COPY pipeline/r_scripts/ /r_scripts/
COPY pipeline/quarto_report/ /quarto_report/

# Worker entrypoint (pool init + deploy + worker start)
COPY docker/worker-entrypoint.sh /usr/local/bin/worker-entrypoint.sh
RUN chmod +x /usr/local/bin/worker-entrypoint.sh

# R_SCRIPTS_DIR is read by pipeline.py and 12_generate_report.R
ENV R_SCRIPTS_DIR=/r_scripts

CMD ["/usr/local/bin/worker-entrypoint.sh"]
