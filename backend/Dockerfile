FROM python:3.11-slim

COPY --from=ghcr.io/astral-sh/uv:latest /uv /usr/local/bin/uv

# Install system deps needed by some packages (e.g. oss2, bcrypt)
RUN apt-get update && apt-get install -y --no-install-recommends curl && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install into /venv so host volume mount of /app doesn't overwrite the venv
ENV UV_PROJECT_ENVIRONMENT=/venv
ENV UV_LINK_MODE=copy
ENV PATH="/venv/bin:$PATH"

# Copy dependency files first for layer caching
COPY pyproject.toml uv.lock* ./

RUN uv sync --frozen --no-dev --no-install-project

# Copy source
COPY . .
