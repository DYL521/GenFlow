"""Check the default R image references without contacting a registry."""
import re
from pathlib import Path

root = Path(__file__).resolve().parents[1]
source = (root / "docker/r-base.Dockerfile").read_text()
match = re.search(r"^FROM rocker/r-ver:(\d+\.\d+\.\d+)$", source, re.MULTILINE)
if not match:
    raise SystemExit("Expected a pinned rocker/r-ver version in docker/r-base.Dockerfile")

version = match[1]
checks = {
    "docker/worker.Dockerfile": "ARG R_BASE_IMAGE=genflow-r-base:",
    "docker-compose.yml": "R_BASE_IMAGE:-genflow-r-base:",
    "Makefile": "R_BASE_IMAGE ?= genflow-r-base:",
    "deploy/scripts/k8s-local.sh": "R_BASE_IMAGE:-genflow-r-base:",
    ".github/workflows/deploy-test.yml": "/r-base:",
    ".github/workflows/deploy-prod.yml": "/r-base:",
    ".github/workflows/publish-ghcr.yml": 'R_BASE_TAG: "',
    ".github/workflows/ci.yml": 'r-version: "',
    "README.md": "genflow-r-base:",
    "README_EN.md": "genflow-r-base:",
}
errors = []
for path, prefix in checks.items():
    tags = re.findall(re.escape(prefix) + r"([\w.-]+)", (root / path).read_text())
    if not tags or any(tag.split("-")[0] != version for tag in tags):
        errors.append(f"{path}: expected {prefix}{version}, found {tags}")
if errors:
    raise SystemExit("\n".join(errors))
print(f"R {version} defaults verified")
