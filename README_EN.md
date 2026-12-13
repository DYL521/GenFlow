<div align="center">

# GenFlow

**End-to-End, Reproducible Single-Cell Transcriptomics (scRNA-seq) Analysis Platform**

*From raw 10x count matrices to peer-review-resilient statistics, human-in-the-loop annotation review, and interactive publication reports*

[![CI](https://github.com/DYL521/GenFlow/actions/workflows/ci.yml/badge.svg)](https://github.com/DYL521/GenFlow/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-0f766e.svg)](LICENSE)
[![Next.js 16](https://img.shields.io/badge/Frontend-Next.js%2016%20%2B%20React%2019-111827.svg)](frontend/package.json)
[![FastAPI](https://img.shields.io/badge/Backend-FastAPI%20%2B%20Prefect-059669.svg)](backend/pyproject.toml)
[![R Pipeline](https://img.shields.io/badge/Pipeline-R%20%2F%20Seurat%20%2F%20edgeR%20%2F%20CellChat-2563eb.svg)](docker/r-base.Dockerfile)
[![Kubernetes](https://img.shields.io/badge/Deploy-Docker%20Compose%20%26%20Helm-326ce5.svg)](deploy/helm/genflow)

[🇨🇳 中文](README.md) · [🇺🇸 English](README_EN.md) · [🗺️ Roadmap](docs/roadmap/README.md) · [🚀 Quick Start](#-quick-start-docker-compose) · [📦 Kubernetes](#-kubernetes-deployment)

[Read-only demo · GSE136103-mini human liver report and downloads](https://dyl521.github.io/GenFlow/)

</div>

---

## Interface Preview

| Interactive Report (Light Mode · 86,251-Cell Cohort) | Dark Mode · Online `GeneExplorer` |
|:---:|:---:|
| ![GenFlow Report Light](docs/images/report-light.png) | ![GenFlow GeneExplorer Dark](docs/images/gene-explorer-dark.png) |

<details>
<summary>More screenshots: 13-Lineage Marker Gene Library (JSON / GMT Import & Export)</summary>

![GenFlow Marker Library](docs/images/markers-light.png)

</details>

---

## Why GenFlow?

Most scRNA-seq web tools stop at basic clustering and static plots, leaving multi-sample clinical cohorts vulnerable to common peer-review pitfalls. **GenFlow** is engineered around **statistical rigor, human curation, and full analytical provenance**:

- **Automated Scientific & Methodological Guardrails**:
  - **Cross-version Ensembl ID Gene Harmonization** (Step 01): Harmonizes gene symbols via Ensembl IDs when merging samples processed with different Cell Ranger / GTF releases, eliminating alias-driven false-positive DEGs (e.g., `FYB`/`FYB1`, `CECR1`/`ADA2`).
  - **Graded Quality & Confounding Alerts** (Steps 02 / 06 / 08): Automatically flags degraded QC outlier samples, suspected `snRNA-seq` vs `scRNA-seq` cross-modality confounding, and per-cell Wilcoxon fallbacks when biological replicates are `< 2` per group.
  - **Donor-Aware & Covariate-Adjusted Modeling** (Steps 06 / 08): First-class `donor_id` (prevents pseudoreplication across technical replicates) and optional `batch` covariate fields; `speckle::propeller` proportion testing and `edgeR::glmQLFit` pseudobulk DE (automatically fitting `~ batch + group` when full-rank) operate at the biological donor unit.
- **Human-in-the-Loop Annotation Review Gate**: Intentionally pauses after Step 06 with confidence-banded clusters, real marker DotPlots, cluster rename/merge/drop overrides, and cloud-synced drafts before triggering downstream communication, DEG, and subtype steps.
- **Publication-Grade Interactive Reports & Reproducible Archives**:
  - Unified report UI with Light/Dark themes and mobile responsiveness, multi-group (`3+` groups) DEG & CellChat comparison switchers, PNG ↔ interactive ECharts toggling, and 1-click **Export SVG**, **Download CSV**, and **Copy Caption**.
  - Built-in **`GeneExplorer`** for on-demand gene & lineage-panel lookup with CSV export, plus an **auto-generated bilingual (ZH/EN) *Materials & Methods*** draft assembled strictly from recorded audit parameters.
  - Offline `result.zip` bundles include a self-contained `result-report.html`, bilingual `materials-and-methods.md`, and `manifest.json` (v2) with per-file **SHA-256 checksums**.
- **Cloud-Native Storage & Multi-Tenant Governance**: Unified `StorageBackend` abstraction supporting full **Local filesystem** and **Aliyun OSS** read/write/streaming workflows (with `STORAGE_BACKEND=s3` cleanly reserved for future S3/MinIO adapters), per-user disk quota checks, concurrent run caps, and bounded OpenBLAS/OMP threads in R workers.

---

## Architecture

```mermaid
flowchart TB
  User["Researcher Browser (Desktop / Mobile · Light / Dark)"] --> Nginx["Nginx Reverse Proxy"]
  Nginx --> Web["Next.js 16 + React 19 Frontend\nApp Router · SWR · ECharts"]
  Nginx --> API["FastAPI Async Backend\nBeanie / MongoDB · Redis · WebSocket"]
  API --> Storage["Unified StorageBackend\nLocalStorage | Aliyun OssStorage | (S3 reserved)"]
  API --> Prefect["Prefect Workflow Orchestration"]
  Prefect --> Worker["R / Python Analysis Worker (Docker / K8s)\nSeurat · scDblFinder · decontX · Harmony · edgeR · clusterProfiler · CellChat · Quarto"]
  Worker --> Storage
```

---

## 12-Step Analysis Pipeline

| Step | Module | Key Methods & Artifacts |
|:---:|--------|-------------------------|
| **01** | Data Parsing & Harmonization | `Read10X` / `Read10X_h5` / `.h5ad` / `.rds`; Ensembl ID gene harmonization, `donor_id` & `batch` metadata, `01_gene_harmonization.json` |
| **02** | Quality Control & Decontamination | `nFeature_RNA` / `percent.mt` / `percent.hb` filters, `scDblFinder` doublet removal, `decontX` ambient RNA correction, outlier warnings |
| **03** | Normalization & HVGs | `LogNormalize` / `SCTransform (v2 + glmGamPoi)`, cell-cycle scoring, highly variable feature selection |
| **04** | Batch Integration | `Harmony` multi-sample integration with pre/post mixing diagnostics |
| **05** | Reduction & Clustering | PCA scree diagnostics, UMAP embedding, `Louvain` / `Leiden` graph clustering, optional `clustree` |
| **06** | Annotation & Human Review | Tissue-preset marker scoring (`.json` / `.gmt` import/export) + **human review gate** + `speckle::propeller` (with `06_proportion_pairwise.csv` for 3+ groups) + gene expression index |
| **07** | Cell-Cell Communication | `CellChat` multi-group comparisons, differential networks, per-group `07_cellchat_pathway_summary.csv`, ligand-receptor bubble plots |
| **08** | DEG & Pathway Enrichment | Donor-level `edgeR` pseudobulk (`~ batch + group` when full-rank; guarded Wilcoxon fallback with audit warning), customizable target cell types, `clusterProfiler` GO-BP / readable KEGG / GSEA |
| **09** | EC Subtyping | Hepatic endothelial sub-lineages (PV / CV / Ly EC; auto-skipped for non-liver presets) |
| **10** | LSEC Subtyping | Sinusoidal endothelial zonation (Zone 1 / Zone 2–3; auto-skipped for non-liver presets) |
| **11** | Macrophage Subtyping | Kupffer vs monocyte-derived macrophage subtyping & M1/M2 polarization scoring (auto-skipped for non-liver presets) |
| **12** | Report & Archive Generation | Self-contained Quarto HTML / PDF + unified interactive Web report + SHA-256 reproducible `result.zip` |

> **Tissue Presets**: Choose **Liver (13 canonical lineages incl. `Cholangiocyte`, `Plasma_cell`, `Neutrophil`, `pDC`, `Platelet`)**, **Blood (PBMC)**, or **Other tissue** at project creation; every parameter and marker panel stays customizable per project.

---

## Quick Start (Docker Compose)

### 1. Configure & Launch

```bash
# 1. Clone the repository
git clone https://github.com/DYL521/GenFlow.git && cd GenFlow

# 2. Generate strong secrets (JWT_SECRET & UPLOAD_SIGNATURE_KEY must be >= 32 chars)
cp backend/.env.example backend/.env
python3 -c "import secrets; print('JWT_SECRET=' + secrets.token_urlsafe(48)); print('UPLOAD_SIGNATURE_KEY=' + secrets.token_urlsafe(48))" >> backend/.env

# 3. Build the R analysis base image (first build compiles R/Bioconductor packages)
(docker image inspect genflow-r-base:4.6.2 >/dev/null 2>&1 || \
  docker build --progress=plain -f docker/r-base.Dockerfile -t genflow-r-base:4.6.2 .) &&

# 4. Launch the full stack
docker compose up -d --build
```

For low-memory builders, add `--build-arg R_BUILD_JOBS=1` to the clean build command below to install R packages serially.

If Docker has fewer than 14 CPUs, set `GENFLOW_WORKER_CPUS=2` in the root `.env` or choose a value within the available CPU count.

For a clean rebuild, run the following from the repository root. If the pull fails with EOF, check the Docker engine’s registry connection and proxy settings before changing CRAN or Bioconductor mirrors.

```bash
docker pull rocker/r-ver:4.6.2 &&
docker build --pull --no-cache --progress=plain -f docker/r-base.Dockerfile -t genflow-r-base:4.6.2 .
```

The ARM64 clean build used Bioconductor 3.24, which did not provide the optional `decoupleR` package. PROGENy and CollecTRI activity analyses are skipped without it. For private deployments, publish `r-base:4.6.2` for the target architecture before building the worker.

Open in your browser:
- **Web Platform**: `http://localhost` (override port with `GENFLOW_HTTP_PORT=18080`)
- **Prefect UI**: `http://127.0.0.1:4200` (localhost-only, unauthenticated — never expose publicly)

<details>
<summary>Deterministic R Image Pinning & Regional Mirrors</summary>

For reproducible CRAN builds, pass a dated Posit Package Manager snapshot and GitHub commit refs:

```bash
docker build -f docker/r-base.Dockerfile \
  --build-arg CRAN_MIRROR=https://packagemanager.posit.co/cran/2026-01-15 \
  --build-arg CELLCHAT_REF=<commit-sha> \
  --build-arg PRESTO_REF=<commit-sha> \
  --build-arg DOUBLETFINDER_REF=<commit-sha> \
  -t genflow-r-base:4.6.2 .
```

</details>

### 2. Run End-to-End with Public Demo Data (~5–10 min)

Downloads and deterministically downsamples [GSE136103](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE136103) (Ramachandran et al., *Nature* 2019; 4 human liver samples × 1,000 cells, ~32 MB):

```bash
# Fetch demo data -> demo-data/GSE136103-mini/
python3 scripts/demo/fetch_demo_data.py

# Create project & launch pipeline (add --auto-confirm to skip the Step 06 human review pause)
python3 scripts/demo/create_demo_project.py --email demo@example.com --password 'choose-a-strong-password' --register
```

> Intended for biomedical research, not clinical diagnosis. All report, figure, table, and download endpoints enforce JWT authentication and project-ownership checks.

---

## Kubernetes Deployment

One-command local K8s deployment (OrbStack / Docker Desktop / kind / minikube) and production Helm charts:

```bash
BUILD_R_BASE=1 deploy/scripts/k8s-local.sh up   # build R base -> generate secrets -> helm install
deploy/scripts/k8s-local.sh status              # inspect Pods / Services / Jobs
deploy/scripts/k8s-local.sh down                # uninstall (add --purge to remove persistent data)
```

For production clusters, Aliyun OSS integration, and operations runbooks, see [deploy/README.md](deploy/README.md) and [deploy/sop/README.md](deploy/sop/README.md).

---

## Project Structure & Quality Gates

<details>
<summary>View repository layout</summary>

```text
.
├── backend/                 # FastAPI API (auth, projects, uploads, unified StorageBackend, WebSocket)
│   ├── api/ models/ schemas/ services/
│   ├── flows/               # Prefect 12-step orchestration & worker BLAS thread governance
│   ├── scripts/             # Single-source step catalog exporter (export_step_catalog.py) & user ops
│   └── tests/               # Pytest unit & integration tests
├── frontend/                # Next.js 16 + React 19 frontend (App Router, i18n, ECharts)
│   ├── app/                 # /bench, /new, /progress, /annotation, /markers, /result
│   ├── components/          # primitives / business (GeneExplorer, ReportChart, PipelineTrack)
│   └── tests/               # Product interaction tests (node --test)
├── pipeline/                # 12-step R analysis scripts + Quarto report templates
├── docker/                  # Consolidated container files (r-base/worker/backend/frontend Dockerfiles, nginx, compose.local)
├── deploy/                  # Helm chart, local K8s helper, and production SOPs
├── scripts/                 # release-check.sh, secret hygiene, pre-commit hooks, and demo/ scripts
├── Makefile                 # Unified shortcuts (make up / build-r-base / check / demo-data / k8s-up)
└── docs/                    # Architecture docs, release checklist, and evolution roadmaps
```

</details>

Run all pre-release automated checks (secret hygiene, step-catalog sync, Ruff + Pytest, ESLint + TypeScript + interaction tests + Next.js build, R syntax parse, Helm lint):

```bash
bash scripts/release-check.sh
```

---

## Documentation & Community

- **Optimization Roadmap (P0–P3)**: [docs/roadmap/README.md](docs/roadmap/README.md)
- **Project Creation & Pipeline Flow**: [docs/project-creation-flow.md](docs/project-creation-flow.md)
- **Release Checklist & Smoke Test**: [docs/release-checklist.md](docs/release-checklist.md) · [docs/smoke-test-multisample.md](docs/smoke-test-multisample.md)
- **Security & Contributing**: [SECURITY.md](SECURITY.md) · [CONTRIBUTING.md](CONTRIBUTING.md) · [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) · [CHANGELOG.md](CHANGELOG.md)

## Citation

If you use GenFlow in your research, please cite it using the metadata in [CITATION.cff](CITATION.cff).

## License

Released under the [MIT License](LICENSE). Third-party R/Bioconductor packages bundled in the worker image (Seurat, edgeR, clusterProfiler, CellChat, etc.) remain subject to their respective upstream licenses.
