# Changelog

All notable changes to GenFlow are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [1.0.0] - 2026-12-06

### Added
- **Peer-Review-Resilient scRNA-seq Analysis Engine (Steps 01–12)**:
  - Cross-sample **Ensembl ID gene harmonization** (`01_parse_data.R`), automated QC outlier detection (`02_qc_filter.R`), pre-scaling `CellCycleScoring` + `CC.Difference` regression & cohort-size adaptive `vst`/`dispersion` HVG selection (`03_normalize.R`).
  - **Before vs. After Batch Correction QC** (`04_batch_correct.R`): 3-panel Before (PCA) vs. After (Harmony/CCA/RPCA) UMAP and quantitative kNN normalized batch mixing entropy + local group purity (`04_batch_metrics.csv`).
  - **Clustering Fidelity & Purity Guards** (`05_clustering.R`): exact `k.param = n_neighbors`, multi-decimal resolution matching, per-cluster `sample_entropy` & `dominant_sample_pct`, and single-sample cluster warnings (`05_clustering_warnings.json`).
  - **Donor-Level Statistics & Multi-Group Cohorts**: `donor_id` + `batch` covariate support end-to-end across `/new`, `speckle::propeller` (with 3+ group pairwise Wilcoxon post-hoc), and `edgeR::glmQLFit` (`~ batch + group`) with transparent Wilcoxon fallback warnings (`08_deg_warnings.json`).
  - **Deep Pathway & Cell-Cell Communication Analysis**: GO-BP ORA, offline-cached readable KEGG ORA, **ReactomePA** pathway enrichment, readable GSEA GO-BP leading-edge symbols with configurable `log2fc`/`signed_stat` ranking, and CellChat multi-group comparison with auto-selected maximum-shift focus cell type.
  - **De-Hardcoded Subtype & Marker Architecture**: Unified backend single source of truth (`DEFAULT_SUBTYPE_CONFIGS` + `TISSUE_PRESETS`), multi-tab `/markers` editor (Step 6 main cell types, Steps 9–11 EC/LSEC/Macrophage subtypes, and customizable polarization/functional modules) with `.json`/`.gmt` import/export, plus sub-cluster Harmony, mouse ortholog casing, column z-score scoring, canonical marker DotPlots, and donor-level subtype `propeller` tests.
- **Interactive Publication Report & Cloud-Native Scale**:
  - Interactive **`GeneExplorer`**, auto-generated bilingual (ZH/EN) ***Materials & Methods*** draft, 1-click **Copy BibTeX**, figure modal **Copy Caption**, vector **Export SVG**, `#step10-downloads` search/filter, and `result.zip` v2 manifests with per-file **SHA-256 checksums**.
  - Unified `StorageBackend` (`LocalStorage` + Aliyun `OssStorage` + reserved `s3` slot), per-user disk quota (`413`) & concurrent run cap (`429`), bounded worker OpenBLAS/OMP threads, and single-source step parameter catalog verified in CI.
  - Full Light / Dark / Mobile responsive UI with JWT-protected assets, Nginx security headers, Helm chart, and 6-job GitHub Actions CI.

### Security
- Enforced JWT authentication and project ownership checks on report HTML/PDF/ZIP, figures, tables, assets, step file downloads, and WebSocket progress streams (`/ws/projects/{project_id}/progress`).
- Added `Cache-Control: private, no-store` across all private project result and log endpoints and upgraded filesystem path containment checks to `Path.is_relative_to()`.
- Added baseline Nginx security headers (`server_tokens off`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`).

### Fixed
- Quarto report `method_box()` now reads defaults from `step-defaults.json` instead of drifted hardcoded values in chapter `.qmd` files.
- Dark theme contrast for figure loading/error placeholders and `<button>`-based artifact download rows on the report page.
- Offline HTML report export now preserves the downloadable artifact inventory list.
- Migrated `backend/config.py` to Pydantic v2 `SettingsConfigDict`.
