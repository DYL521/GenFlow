# ─── Prefect Worker (R + Python) ──────────────────────────────────────────────
# Requires r-base image to be built first:
#   docker build -f docker/r-base.Dockerfile -t genflow-r-base:4.5.2 .
# In CI, pass --build-arg R_BASE_IMAGE=<registry>/<ns>/r-base:<tag> to use
# the version stored in ACR instead of a local tag.
ARG R_BASE_IMAGE=genflow-r-base:4.5.2
FROM ${R_BASE_IMAGE}

ARG APT_MIRROR=""
ARG UV_INDEX_URL=""

# Install CJK fonts so Typst-rendered PDFs display Chinese characters correctly,
# plus uv for fast Python dep management (avoids ghcr.io pull bottlenecks).
RUN if [ -n "$APT_MIRROR" ]; then \
      sed -i "s|deb.debian.org|${APT_MIRROR}|g; s|archive.ubuntu.com|${APT_MIRROR}|g" \
        /etc/apt/sources.list /etc/apt/sources.list.d/*.sources 2>/dev/null || true; \
    fi \
 && apt-get update && apt-get install -y --no-install-recommends \
    fonts-noto-cjk \
 && rm -rf /var/lib/apt/lists/* \
 && pip3 install --break-system-packages --no-cache-dir ${UV_INDEX_URL:+-i "$UV_INDEX_URL"} "uv>=0.9,<1"

WORKDIR /app

ENV UV_PROJECT_ENVIRONMENT=/venv
ENV UV_LINK_MODE=copy
ENV UV_HTTP_TIMEOUT=120
ENV PATH="/venv/bin:$PATH"

# Python deps (cached layer)
COPY backend/pyproject.toml backend/uv.lock* ./
RUN --mount=type=cache,target=/root/.cache/uv \
    if [ -n "$UV_INDEX_URL" ]; then \
      uv venv "$UV_PROJECT_ENVIRONMENT" \
      && uv export --frozen --no-dev --no-emit-project --no-hashes -o /tmp/req.txt \
      && uv pip install --python "$UV_PROJECT_ENVIRONMENT/bin/python" --index-url "$UV_INDEX_URL" -r /tmp/req.txt \
      && rm -f /tmp/req.txt; \
    else \
      uv sync --frozen --no-dev --no-install-project; \
    fi

# Worker-only extras: prefect-kubernetes adds the kubernetes work-pool type
# (needed by `prefect worker start --type kubernetes` and `work-pool create --type kubernetes`).
# Harmless on process-pool workers — module loaded only when --type kubernetes.
RUN --mount=type=cache,target=/root/.cache/uv \
    uv pip install --python "$UV_PROJECT_ENVIRONMENT/bin/python" ${UV_INDEX_URL:+--index-url "$UV_INDEX_URL"} "prefect-kubernetes>=0.5,<1"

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
