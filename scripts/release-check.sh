#!/usr/bin/env bash
# GenFlow pre-release verification script — executable companion to docs/release-checklist.md
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "==> [1/6] Secret & repo hygiene"
bash scripts/check-secrets.sh
if command -v gitleaks >/dev/null 2>&1; then
  gitleaks git . --log-opts=--all --redact --no-banner
else
  echo "  (gitleaks not installed locally; enforced in GitHub Actions CI)"
fi

echo "==> [2/6] Step catalog single-source check"
BACKEND_PY="$ROOT/backend/.venv/bin/python"
if [ -x "$BACKEND_PY" ]; then
  (cd "$ROOT/backend" && "$BACKEND_PY" scripts/export_step_catalog.py --check)
else
  (cd "$ROOT/backend" && uv run python scripts/export_step_catalog.py --check)
fi

echo "==> [3/6] Backend lint & unit tests"
if [ -x "$BACKEND_PY" ]; then
  (cd "$ROOT/backend" && "$BACKEND_PY" -m ruff check . && "$BACKEND_PY" -m pytest -q \
    tests/test_password.py \
    tests/test_profile_api.py \
    tests/test_ws.py \
    tests/test_step_catalog.py \
    tests/test_report_params.py \
    tests/test_result_access.py \
    tests/test_report_summary_schema.py \
    tests/test_report_snapshot.py \
    tests/test_storage_backend.py \
    tests/test_subtype_markers.py \
    tests/test_tissue_registry.py \
    tests/test_v13_features.py \
    tests/test_report_assistant.py \
    tests/test_v20_features.py)
else
  (cd "$ROOT/backend" && uv run ruff check . && uv run pytest -q)
fi

echo "==> [4/6] Frontend lint, typecheck, interaction tests & build"
(cd "$ROOT/frontend" && npm run lint -- --max-warnings=0 && npx tsc --noEmit && npm run test:interactions && npm run build)

echo "==> [5/6] R pipeline syntax parse"
if command -v Rscript >/dev/null 2>&1; then
  Rscript -e 'for (f in commandArgs(TRUE)) invisible(parse(f)); cat("R syntax OK\n")' pipeline/r_scripts/*.R pipeline/r_scripts/utils/*.R
elif command -v docker >/dev/null 2>&1 && docker compose ps --status running --services 2>/dev/null | grep -qx worker; then
  docker compose exec -T worker Rscript -e 'for (f in c(list.files("/r_scripts", pattern="\\.R$", full.names=TRUE), list.files("/r_scripts/utils", pattern="\\.R$", full.names=TRUE))) invisible(parse(f)); cat("R syntax OK (worker)\n")'
else
  echo "  (no local Rscript or running worker container; skipped)"
fi

echo "==> [6/6] Helm chart lint & required-secret guard"
if command -v helm >/dev/null 2>&1; then
  helm lint deploy/helm/genflow
  if helm template test deploy/helm/genflow --set secrets.jwtSecret="" >/dev/null 2>&1; then
    echo "ERROR: helm template succeeded with empty jwtSecret!" >&2
    exit 1
  fi
  echo "  Helm empty-jwtSecret guard OK"
else
  echo "  (helm not installed locally; enforced in GitHub Actions CI)"
fi

echo ""
echo "All automated release checks PASSED."
