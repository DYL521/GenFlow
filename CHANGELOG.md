# Changelog

All notable changes to GenFlow are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [3.0.0-rc.2] - 2026-12-13

### Changed
- Refresh workspace navigation, project filters, account panels and mobile layouts. Put sample and cell counts on the report cover.
- Include the read-only report assistant from RC1 and check request evidence against the selected run.
- Allow configurable worker CPU limits on smaller Compose hosts. Add an isolated candidate image smoke test.

### Release notes
- Integrate #88–96, including Node 26 and Python 3.13 container bases, the QEMU setup action, and updated frontend and backend dependencies.
- Fix offline report generation to avoid live requests for ZIP-relative figures. Show unavailable comparison figures explicitly instead of guessing filenames.
- Research use only. Human review remains necessary. This candidate does not promote production images.

## [2.0.0] - 2026-12-12

### Added
- **Interactive UMAP Explorer & Lasso Selection**: Exported stratified compact `06_umap_coords.csv` in Step 06/`06b`, added columnar `/api/projects/{id}/umap-coords` & `/umap-lasso-summary` APIs, and built the HTML5 Canvas `UmapExplorer` component with zoom/pan, Cell Type / Group / Sample coloring, polygon Lasso selection breakdown, and 1-click CSV export.
- **Publication Figure Studio**: Extended report palettes with **Nature (NPG)**, **Science (AAAS)**, **Lancet**, **JCO Oncology**, and **Okabe-Ito** colorblind-safe palettes alongside 300/600 DPI journal export presets.
- **Million-Cell Scale & Elastic Compute (`BPCells` + K8s Work Pool)**: Added optional `BPCells` on-disk sparse matrix & `SketchData` helpers (`pipeline/r_scripts/utils/bpcells_helpers.R`), `bpcells_mode` parameter in Step 1, and optional Prefect Kubernetes Work Pool RBAC/Job template in `deploy/helm/genflow/templates/worker-job-pool.yaml`.
- **Multi-Algorithm Communication Consensus (`liana`) & Step Plugin SDK**: Added optional `liana` consensus verification (`pipeline/r_scripts/utils/liana_helpers.R`) and standard declarative **Step Plugin Contract** (`backend/plugins/sdk.py`, `registry.py`, `GET /api/admin/plugins`, plus example `copykat-cnv` manifest).
- **Audit-Grounded Copilot & GenFlow MCP Server**:
  - Added evidence-backed Step 6 annotation Copilot (`GET /api/projects/{id}/annotation/suggestions`) and strictly audit-grounded bilingual *Results* drafter (`GET /api/projects/{id}/grounded-summary`).
  - Built standard JSON-RPC 2.0 over stdio **GenFlow MCP Server** (`backend/mcp_server/server.py`) exposing 6 read-only research tools for external AI agents.

## [1.3.0] - 2026-12-12

### Added
- **Prefect DAG Parallel Thread Budgeting**: Dynamically divides `OMP_NUM_THREADS` / `OPENBLAS_NUM_THREADS` / `MKL_NUM_THREADS` across concurrent post-annotation branch steps (Steps 7–11) based on `PIPELINE_BRANCH_CONCURRENCY`, preventing BLAS/OpenMP oversubscription while cutting end-to-end runtime.
- **Standardized `.h5ad` (AnnData) Export**: Added Bioconductor `zellkonverter` (with `anndataR` fallback) via `pipeline/r_scripts/utils/h5ad_export.R` in Step 06 & `06b_apply_overrides.R` (`export_h5ad = True`), exporting raw counts, logcounts, UMAP/Harmony/PCA embeddings, and reviewed `cell_type`/donor metadata; exposed streaming download at `GET /api/projects/{id}/export/h5ad` and `/result` UI button.
- **S3 / MinIO / R2 Object Storage Backend**: Implemented `S3Storage` via `boto3` for both the FastAPI API (`backend/services/storage.py`) and Prefect Worker (`backend/flows/storage.py`), sharing the unified `StorageBackend` contract with `LocalStorage` and Aliyun `OssStorage`.
- **Shareable Read-Only Review Links (`/share/{token}`)**: Added `ShareLink` (SHA-256 hashed tokens, expiration, revocation, access counters), owner management endpoints (`/api/projects/{id}/shares`), public read-only reviewer endpoints (`/api/share/{token}/*`), `/result` share modal, and login-free `/share/[token]` review report page.
- **Zero-Friction Open-Source Adoption**:
  - Added `AUTH_MODE=local_single_user` for single-workstation login-free access (`POST /api/auth/local-session` + `AuthGuard` auto-session).
  - Upgraded `.github/workflows/publish-ghcr.yml` with QEMU + multi-arch (`linux/amd64,linux/arm64`) builds for `backend` and `frontend` GHCR images.

## [1.2.0] - 2026-12-12

### Added
- **Step 02 & Step 04 QC & Integration Hardening (`scater` + Dissociation Stress + `iLISI`/`cLISI` + `fastMNN`)**:
  - Added per-sample enzymatic dissociation stress scoring (`FOS`/`JUN`/`HSP`, `02_dissociation_stress.png`, `02_dissociation_summary.csv`) with automated over-digestion warning in `02_qc_warnings.json`, plus `scater::isOutlier` multivariate MAD QC mode (`qc_method = "scater_mad"`).
  - Added optional `batchelor::fastMNN` batch integration (`integration_method = "fastmnn"`) with automatic Harmony fallback, plus before/after **iLISI / cLISI** batch mixing & biological preservation metrics (`04_batch_metrics.csv`, `04_lisi_comparison.png`).
- **Step 06 / `06b` Cluster-Free Neighborhood Differential Abundance (`miloR`)**:
  - Added `pipeline/r_scripts/utils/milo_helpers.R` executing donor-level kNN neighborhood DA testing (`~ batch + group` when non-collinear) complementary to `speckle::propeller`, outputting `06_milo_da_results.csv`, `06_milo_beeswarm.png`, and `06_milo_nhood_graph.png`, and refreshing automatically after `06b_apply_overrides.R` human review edits.
- **Declarative Community Tissue Preset Registry & Generalized Subtype Slots**:
  - Extracted `TISSUE_PRESETS` into standalone JSON definitions under `backend/config/tissue_presets/` (`liver`, `pbmc`, `tme`, `lung`, `brain`, `kidney`, `generic`) loaded by `backend/models/tissue_registry.py`.
  - Generalized Steps 09–11 into configurable subtype slots (`utils/subtype_runner.R`) supporting arbitrary Step 06 `target_cell_types`, custom `slot_label`, and per-slot `module_markers` while preserving liver defaults and legacy output filenames.
- **Subtype Robust Module Scoring & Pseudotime Trajectories (`UCell` + `slingshot`)**:
  - Upgraded subtype and functional/polarization module scoring to dataset-independent rank-based **`UCell`** (`module_score_method = "ucell"`, with automatic `AddModuleScore` fallback).
  - Added built-in **`slingshot`** pseudotime trajectory inference (`trajectory_enable`, `trajectory_start_cluster`, optional `CytoTRACE2` root inference with transcriptional-complexity fallback), generating trajectory UMAP, group density, dynamic-gene heatmap, and `*_trajectory_genes.csv` / `*_pseudotime_summary.csv`.
- **Report, Bilingual *Materials & Methods*, BibTeX & Quarto Sync**: Surfaced all `v1.2.0` figures/tables conditionally in `/result`, extended `/markers` for interactive target cell-type selection and custom slot naming, and added audit-backed citations for `scater`, `fastMNN`, `miloR`, `UCell`, and `slingshot`.

## [1.1.0] - 2026-12-07

### Added
- **Step 05 Native `igraph` Leiden & `bluster` Cluster Quality Metrics**:
  - Upgraded `05_clustering.R` to prefer native `igraph` Leiden (`FindClusters(..., algorithm = 4, method = "igraph")`) without requiring Python `leidenalg`, with automatic fallback.
  - Added Bioconductor `bluster` approximate silhouette width & neighbor purity (`05_cluster_quality.csv`, `05_cluster_silhouette.png`), low-silhouette over-clustering warning (`05_clustering_warnings.json`), and report page display.
- **Step 06 Dual-Engine Reference Cross-Check (`SingleR + celldex`)**:
  - Added cluster-level `SingleR` cross-check (`singler_enable`, `singler_ref`) with offline `/opt/genflow/ref_cache/celldex` support (`hpca`, `blueprint_encode`, `mouse_rnaseq`, `immgen`), generating `06_singler_scores.csv` and `agree` / `conflict` consensus status.
  - Surfaced SingleR predictions, consensus badges, and 1-click "Use SingleR label" adoption in `/annotation`, plus cross-check table on `/result` and audit-backed citations in *Materials & Methods* / BibTeX.
- **Step 08 Pathway & Transcription Factor Activity (`decoupleR`)**:
  - Added `decoupleR` inference (`decoupler_enable`, `decoupler_top_tfs`) for **PROGENy** signaling pathway activity (MLM) and **CollecTRI** upstream TF activity (ULM) from full DEG statistics, with offline `/opt/genflow/ref_cache/decoupler` caching.
  - Rendered PROGENy & CollecTRI plots and tables in `DegEnrichmentSection` (synced with the multi-group comparison switcher) and Quarto report (`05_enrichment.qmd`), with audit-backed BibTeX citation.
- **R Base Image & Offline Reference Cache**: Added `bluster`, `SingleR`, `celldex`, `decoupleR`, `OmnipathR`, and build-time `PREFETCH_REF_CACHE` layer to `docker/r-base.Dockerfile`.

## [1.0.1] - 2026-12-06

### Added
- **Interactive SVG DotPlot & Tissue-Aware Presets in `GeneExplorer`**: Automatically adapts quick-lookup genes and lineage panels to the project's `tissue_preset` (`liver` / `pbmc` / `generic`) and `organism` (human/mouse casing), and renders a theme-aware ECharts SVG DotPlot with group filtering and 1-click SVG export when the full expression matrix index is available.
- **CSV / TSV Batch Sample Metadata Import on `/new`**: Supports uploading `.csv`/`.tsv` files or pasting Excel tables to bulk-fill `group`, `donor_id`, and `batch` with preview matching and template download (`frontend/lib/sample-table-import.ts`).
- **Friendly Step Failure Diagnosis**: Recognizes common R/bioinformatics failures (OOM / exit 137, too few cells remaining, insufficient groups/replicates, malformed 10x/h5ad inputs, missing R packages) and surfaces bilingual root-cause hints and parameter suggestions in `FailureCard`.
- **Bilingual Step Parameter Schema**: Added backward-compatible `label_en` and `desc_en` fields across Steps 1–12 in `STEP_PARAM_SCHEMA`.
- **Open-Source Evolution Roadmap**: Added `docs/roadmap/04-v1.1-annotation-and-regulatory-depth.md` and `docs/roadmap/05-v1.x-to-v2.0-open-source-evolution.md`.

### Changed
- **Smart Step Stale Propagation**: Re-running mutually independent post-annotation steps (Steps 7–11) now marks only Step 12 (`report`) as `stale` instead of invalidating sibling branches.
- **Report Summary & Archive Caching**: Added bounded LRU caching for `GET /{project_id}/summary` and atomic `.cache/result_<sig>.zip` reuse for local `GET /{project_id}/result.zip`, automatically invalidated on project or artifact changes.
- **De-Hardcoded Non-Liver Copy**: Generalized Step 08 R step name/completion log, Step 06 `marker_source` description, and Quarto annotation/glossary sections for non-liver tissue presets.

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
