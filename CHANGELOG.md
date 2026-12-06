# Changelog

All notable changes to GenFlow are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added
- **P0 Scientific Guardrails & Gene Harmonization**:
  - Cross-sample **Ensembl ID gene harmonization** in `01_parse_data.R` (`01_gene_harmonization.json`) eliminating alias-driven false-positive DEGs across Cell Ranger / GTF versions.
  - Automated graded warnings (`high` / `medium` / `info`) surfaced at the top of `/result` for QC outlier samples (`02_qc_warnings.json`), suspected `snRNA-seq` vs `scRNA-seq` cross-modality confounding (`06_annotation_warnings.json`), and Step 08 per-cell Wilcoxon fallbacks (`08_deg_warnings.json`).
  - Donor-level (`donor_id`) and optional batch covariate (`batch`) metadata end-to-end across `/new` wizard, backend models, `speckle::propeller`, and `edgeR::glmQLFit` (`~ batch + group` when full-rank).
- **P1 Multi-Group Clinical Cohorts & Enrichment**:
  - Multi-group (`3+` groups) comparison switchers in both `DegEnrichmentSection` and `CellChatSection`, post-hoc pairwise Wilcoxon proportion testing (`06_proportion_pairwise.csv`), and per-group CellChat pathway summaries (`07_cellchat_pathway_summary.csv`).
  - Readable KEGG gene symbols via `clusterProfiler::setReadable()`, customizable Step 08 `deg_cell_types`, expanded 13-lineage liver marker library (including `Cholangiocyte`, `Plasma_cell`, `Neutrophil`, `pDC`, `Platelet`), and `.json` / `.gmt` import & export on `/markers`.
- **P2 Interactive Exploration & Publication Exports**:
  - Interactive online **`GeneExplorer`** (`GET /api/projects/{id}/genes/query` + Step 06 expression index + lineage panel presets + signed `log2FC` bars + 1-click CSV export).
  - Auto-generated bilingual (ZH/EN) ***Materials & Methods*** draft, 1-click **Copy BibTeX**, figure modal **Copy Caption**, 1-click vector **Export SVG** / raw **Download CSV**, file-type filter & search in `#step10-downloads`, and `result.zip` v2 manifests with per-file **SHA-256 checksums** and `materials-and-methods.md`.
- **P3 Cloud-Native Storage & Multi-Tenant Governance**:
  - Unified `backend/services/storage.py` (`StorageBackend` Protocol with `LocalStorage`, Aliyun `OssStorage`, and reserved `STORAGE_BACKEND=s3` slot), eliminating all 10 `501 Not Implemented` OSS stubs across `results.py`, `steps.py`, and `annotation.py`.
  - Per-user disk quota pre-flight guard (`413`), per-user concurrent active run cap (`429`, `MAX_CONCURRENT_RUNS_PER_USER=2`), bounded R OpenBLAS/OMP worker threads, and build-arg pinning in `docker/r-base.Dockerfile`.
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
