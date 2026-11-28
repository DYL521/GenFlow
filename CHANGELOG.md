# Changelog

All notable changes to GenFlow are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added
- **Single-source step parameter catalog** (`backend/models/project.py` → `backend/scripts/export_step_catalog.py`) generating both `frontend/lib/generated/step-catalog.json` and `pipeline/quarto_report/step-defaults.json`, verified for drift in CI.
- **Versioned parameter defaults** (`param_defaults_version`) so existing projects preserve legacy v1 defaults while new projects use v2 defaults.
- **Audit-only report parameter provenance** (`backend/services/report_params.py` & `StepParams`), displaying only recorded `step_XX_audit.json` values instead of backfilling mutable editor defaults.
- **Step 1 audit & parameter enforcement** (`pipeline/r_scripts/01_parse_data.R`) writing `step_01_audit.json` and applying `min_cells` / `min_features` from step parameters.
- **Authenticated protected asset fetching & caching** (`frontend/lib/protected-assets.ts`, `ResultImage`, `AssetDownload`), including print-time figure preloading and token-scoped Blob caching.
- **Open-source governance & security hygiene**: `SECURITY.md`, `CODE_OF_CONDUCT.md`, `CITATION.cff`, `docs/release-checklist.md`, GitHub Issue/PR/Dependabot templates, and full-history `gitleaks` CI scanning.

### Security
- Enforced JWT authentication and project ownership checks on report HTML/PDF/ZIP, figures, tables, assets, step file downloads, and WebSocket progress streams (`/ws/projects/{project_id}/progress`).
- Added `Cache-Control: private, no-store` across all private project result and log endpoints and upgraded filesystem path containment checks to `Path.is_relative_to()`.
- Added baseline Nginx security headers (`server_tokens off`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`).

### Fixed
- Quarto report `method_box()` now reads defaults from `step-defaults.json` instead of drifted hardcoded values in chapter `.qmd` files.
- Dark theme contrast for figure loading/error placeholders and `<button>`-based artifact download rows on the report page.
- Offline HTML report export now preserves the downloadable artifact inventory list.
- Migrated `backend/config.py` to Pydantic v2 `SettingsConfigDict`.
