# Contributing to GenFlow

Thanks for helping! This page covers local setup and the checks every change
must pass. Code and comments are in English; UI text is bilingual (zh / en,
see `frontend/lib/i18n-strings.ts`).

## Setup

```bash
# Backend (Python 3.11, uv)
cd backend && uv sync && cd ..

# Frontend (Node 20)
cd frontend && npm ci && cd ..

# R lint (R >= 4.2; the analysis itself runs in the worker image)
Rscript -e 'install.packages("lintr")'

# Git hooks
pip install pre-commit        # or: brew install pre-commit / uv tool install pre-commit
pre-commit install
```

Run the full stack with `docker compose up -d` (see README) or on a local
Kubernetes cluster with `deploy/scripts/k8s-local.sh up`.

## Checks

`pre-commit` runs on every commit; CI runs the same checks on every PR.

| Area | Tool | Config | Run by hand |
|------|------|--------|-------------|
| All files | whitespace, EOF, YAML/JSON/TOML, large files, private keys | `.pre-commit-config.yaml` | `pre-commit run --all-files` |
| Secrets | `scripts/check-secrets.sh` — no `.env`, secrets values files, kubeconfigs, keys | `.gitignore` | `scripts/check-secrets.sh` |
| Backend (Python) | ruff | `backend/pyproject.toml` `[tool.ruff]` | `cd backend && uv run ruff check .` |
| Step catalog | `export_step_catalog.py --check` | `backend/models/project.py` | `cd backend && uv run python scripts/export_step_catalog.py --check` |
| Backend tests | pytest (needs MongoDB) | `backend/pyproject.toml` | `cd backend && uv run pytest -q` |
| Frontend | ESLint (0 warnings), `tsc --noEmit` | `frontend/.eslintrc.json`, `tsconfig.json` | `cd frontend && npm run lint && npx tsc --noEmit` |
| Frontend tests | node:test | `frontend/tests/` | `cd frontend && npm run test:interactions` |
| R (`pipeline/`) | parse check + lintr on changed lines | `.lintr.R` | `Rscript scripts/pre-commit/r-lint.R --all pipeline/r_scripts/*.R` |
| Shell | shellcheck | — | `shellcheck deploy/scripts/*.sh` |
| Helm | `helm lint` + render every values file | `deploy/helm/genflow/` | `scripts/pre-commit/helm-lint.sh` |
| Dockerfiles | hadolint (errors) | — | `pre-commit run hadolint-docker --all-files` |

### R style

R code follows the tidyverse style guide as configured in `.lintr.R` (120-char
lines; `STEP_NAME`-style constants and Seurat/CellChat camelCase names allowed;
compound `a; b` lines allowed). The existing scripts predate the linter, so it
is enforced **only on lines you add or change** — clean up nearby code when you
touch it, but avoid bulk reformatting of analysis scripts in the same PR as a
logic change. Every R file must always parse. Use `# nolint` with a reason
for deliberate exceptions.

### Pipeline changes

A change to `pipeline/` or `backend/flows/` should be checked end to end on the
demo dataset:

```bash
python3 scripts/fetch_demo_data.py
python3 scripts/create_demo_project.py --email you@example.com --password '…' --register --auto-confirm
```

## Pull requests

- Branch from `main`; keep PRs focused (one feature / fix).
- Describe what changed and how you verified it (tests, demo run, screenshots for UI).
- Never commit secrets — `.env` files and `values-secrets*.yaml` are git-ignored and blocked by the hooks and CI.
