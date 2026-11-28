## Summary

<!-- Briefly describe what changed and why. -->

## Type of change

- [ ] Bug fix
- [ ] New feature / enhancement
- [ ] Pipeline / scientific method change
- [ ] Documentation / chore

## Verification

- [ ] Backend checks pass (`cd backend && uv run ruff check . && uv run python scripts/export_step_catalog.py --check && uv run pytest -q`)
- [ ] Frontend checks pass (`cd frontend && npm run test:interactions && npm run lint && npx tsc --noEmit && npm run build`)
- [ ] No secrets or private data committed (`scripts/check-secrets.sh`)
- [ ] For report/UI changes: verified light theme, dark theme, and mobile viewport (attach screenshots if applicable)
- [ ] For pipeline changes: verified end-to-end on the demo dataset
