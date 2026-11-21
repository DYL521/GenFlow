#!/usr/bin/env bash
# Fail if env files, secret values files, kubeconfigs or private keys are tracked
# (or staged, with --staged). Templates (*.env.example, values-secrets.example.yaml)
# are allowed. Used by CI and by the optional pre-commit hook:
#   git config core.hooksPath .githooks
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

if [ "${1:-}" = "--staged" ]; then
  files="$(git diff --cached --name-only --diff-filter=ACMR)"
else
  files="$(git ls-files)"
fi

bad="$(printf '%s\n' "$files" \
  | grep -E '(^|/)\.env($|\.)|(^|/)values-secrets[^/]*\.ya?ml$|-secrets\.ya?ml$|(^|/)kubeconfig|\.kubeconfig$|\.(pem|key|p12|pfx)$' \
  | grep -vE '\.env\.example$|(^|/)values-secrets\.example\.yaml$' || true)"

if [ -n "$bad" ]; then
  echo "Refusing: secret-like files are tracked/staged:" >&2
  printf '  %s\n' $bad >&2
  echo "Remove them from git (git rm --cached <file>) — they are already in .gitignore." >&2
  exit 1
fi
echo "check-secrets: ok"
