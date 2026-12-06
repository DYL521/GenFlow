# Build context: repository root (.)
#   docker build -f docker/backend.Dockerfile -t genflow-backend:latest .
FROM python:3.11-slim

ARG APT_MIRROR=""
ARG UV_INDEX_URL=""

# Install system deps needed by some packages (e.g. oss2, bcrypt)
RUN if [ -n "$APT_MIRROR" ]; then \
      sed -i "s|deb.debian.org|${APT_MIRROR}|g" /etc/apt/sources.list.d/debian.sources; \
    fi \
 && apt-get update && apt-get install -y --no-install-recommends curl \
 && rm -rf /var/lib/apt/lists/* \
 && pip install --no-cache-dir ${UV_INDEX_URL:+-i "$UV_INDEX_URL"} "uv>=0.9,<1"

WORKDIR /app

# Install into /venv so host volume mount of /app doesn't overwrite the venv
ENV UV_PROJECT_ENVIRONMENT=/venv
ENV UV_LINK_MODE=copy
ENV UV_HTTP_TIMEOUT=120
ENV PATH="/venv/bin:$PATH"

# Copy dependency files first for layer caching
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

# Copy backend source
COPY backend/ .
