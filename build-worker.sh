#!/usr/bin/env bash
# Build the worker image using the legacy Docker builder (avoids BuildKit
# trying to pull local-only base images from Docker Hub).
set -e

cd "$(dirname "$0")"

if ! docker image inspect genflow-r-base:4.5.2 > /dev/null 2>&1; then
  echo "ERROR: genflow-r-base:4.5.2 not found. Build it first:"
  echo "  docker build -f Dockerfile.r-base -t genflow-r-base:4.5.2 ."
  exit 1
fi

DOCKER_BUILDKIT=0 docker compose build worker
docker compose up -d worker
echo "Worker started."
