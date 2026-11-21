#!/usr/bin/env bash
# pre-commit entry for frontend checks. Needs `npm ci` in frontend/ once.
#   frontend.sh eslint <files...>   lint only the staged files (paths from repo root)
#   frontend.sh tsc                 type-check the whole project (types cross files)
set -euo pipefail
cd "$(git rev-parse --show-toplevel)/frontend"

if [ ! -x node_modules/.bin/next ]; then
  echo "frontend/node_modules missing — run: (cd frontend && npm ci)" >&2
  exit 1
fi

case "${1:-}" in
  eslint)
    shift
    args=()
    for f in "$@"; do args+=(--file "${f#frontend/}"); done
    [ ${#args[@]} -gt 0 ] || exit 0
    exec node_modules/.bin/next lint --max-warnings=0 "${args[@]}"
    ;;
  tsc)
    exec node_modules/.bin/tsc --noEmit
    ;;
  *)
    echo "usage: $0 eslint <files...> | tsc" >&2
    exit 2
    ;;
esac
