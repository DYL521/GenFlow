#!/usr/bin/env bash
# pre-commit entry: lint + render the chart with every values file. The chart
# refuses to render without a strong jwtSecret, so pass a throwaway one.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
command -v helm >/dev/null || { echo "helm not installed — skipping chart lint" >&2; exit 0; }
secret="precommit-$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')"
helm lint deploy/helm/genflow --set secrets.jwtSecret="$secret" >/dev/null
for f in deploy/helm/genflow/values-*.yaml; do
  helm template genflow deploy/helm/genflow -f "$f" --set secrets.jwtSecret="$secret" >/dev/null \
    || { echo "helm template failed with $f" >&2; exit 1; }
done
