# GenFlow · Single-Cell Transcriptomics Analysis Platform

<p align="center">
  <a href="README.md">🇨🇳 中文</a> | <a href="README_EN.md">🇺🇸 English</a>
</p>

---

**GenFlow** is an interactive single-cell RNA sequencing (scRNA-seq) analysis platform designed for biomedical researchers. It wraps complex bioinformatics pipelines into a clickable web interface, enabling researchers without programming backgrounds to complete full workflows from raw data to publication-ready figures.

## Key Features

| Feature | Description |
|---------|-------------|
| 🧬 **All-in-One Pipeline** | Covers 12 standard steps: data parsing, QC, normalization, batch correction, clustering, cell annotation, differential expression, pathway enrichment, CellChat communication, and subtype analysis |
| 🖱️ **Zero-Code UI** | Next.js with custom React components; drag-and-drop upload, visual grouping, progressive parameter disclosure |
| 📊 **Automated Reporting** | Self-contained HTML / PDF reports rendered via Quarto, including all figures, statistics, and interactive tables |
| ⚡ **Real-Time Progress** | WebSocket streaming logs; per-step retry, cancellation, and state recovery |
| 🔧 **Extensible Architecture** | Prefect workflow orchestration; R scripts decoupled from Python services; horizontally scalable workers |
| ☁️ **Storage** | Full result viewing and export with local storage; OSS upload integration exists, while result retrieval and export remain incomplete |

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                      Nginx (Reverse Proxy)                   │
├─────────────────────────┬───────────────────────────────────┤
│   Next.js Frontend      │      FastAPI Backend              │
│   (App Router / SWR)    │      (Beanie + Motor + MongoDB)   │
├─────────────────────────┴───────────────────────────────────┤
│              Prefect Server (Workflow Orchestration)         │
├─────────────────────────────────────────────────────────────┤
│  Worker Pool (Docker / K8s)                                 │
│  ├── R 4.x + Seurat / CellChat / ggplot2 / patchwork        │
│  └── Python 3.11 + Quarto CLI + Jinja2 Report Rendering      │
└─────────────────────────────────────────────────────────────┘
```

## Analysis Pipeline (12 Steps)

| Step | Name | Key Tools |
|:---:|------|---------|
| 1 | Data Parsing | Seurat `Read10X` / `Read10X_h5` |
| 2 | Quality Control | `nFeature_RNA`, `percent.mt` filtering |
| 3 | Normalization | LogNormalize / SCTransform |
| 4 | Batch Correction | Harmony (multi-sample) |
| 5 | Clustering & Reduction | PCA + UMAP / t-SNE |
| 6 | Cell Annotation | Marker genes + automated annotation |
| 7 | Cell Communication | CellChat (ligand-receptor inference) |
| 8 | DEG & Enrichment | FindAllMarkers + clusterProfiler |
| 9 | EC Subtype Analysis | Endothelial cell subtyping |
| 10 | LSEC Subtype Analysis | Liver sinusoidal endothelial subtyping |
| 11 | Macrophage Subtype Analysis | Macrophage subtyping |
| 12 | Report Generation | Quarto HTML / PDF |

> **Tissue presets**: pick Liver / Blood (PBMC) / Other tissue when creating a project. The preset sets step 6's default marker library, the cell types step 8 analyses, and whether the liver-specific steps 9–11 run. Every setting stays adjustable per step, and the marker library can be customised per project.

## Quick Start (Docker Compose)

```bash
# 1. Clone the repository
git clone <repo-url> && cd genflow

# 2. Configure environment (required). JWT_SECRET / UPLOAD_SIGNATURE_KEY must be random strings of
#    at least 32 characters, otherwise the backend refuses to start
cp backend/.env.example backend/.env
python3 -c "import secrets; print('JWT_SECRET=' + secrets.token_urlsafe(48)); print('UPLOAD_SIGNATURE_KEY=' + secrets.token_urlsafe(48))" >> backend/.env

# 3. Build the R analysis base image (R + Seurat / CellChat / Quarto; the first build takes a while)
docker build -f docker/r-base.Dockerfile -t genflow-r-base:4.5.2 .
#    (or skip this with a prebuilt image: export R_BASE_IMAGE=ghcr.io/<owner>/genflow-r-base:4.5.2)

# 4. Start the full stack
docker compose up -d --build

# 5. Open
# Frontend:   http://localhost
# Prefect UI: http://localhost:4200 (localhost only, no auth)
```

> If port 80 is taken: `GENFLOW_HTTP_PORT=8080 docker compose up -d` (and pass `--api http://localhost:8080` to the scripts below).

### Try it with demo data (~3 min download, ~3–10 min analysis)

The demo dataset comes from the public [GSE136103](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE136103) study (Ramachandran et al., *Nature* 2019, human liver cirrhosis scRNA-seq): the CD45⁺ / CD45⁻ fractions of healthy1 and cirrhotic1 (4 samples), each randomly downsampled to 1,000 cells with a fixed seed.

```bash
# Download + downsample (Python standard library only, ~32 MB) -> demo-data/GSE136103-mini/
python3 scripts/fetch_demo_data.py

# Option A: web upload — on the New Project page select all 12 files in that folder;
#           healthy* / cirrhotic* are assigned to Control / Disease automatically.

# Option B: one command creates the project and starts the pipeline
#           (--register creates the account if it does not exist)
python3 scripts/create_demo_project.py --email demo@example.com --password 'choose-a-password' --register
```

The pipeline **pauses on purpose** after step 6 (cell annotation) so a human can review the labels; the script prints the review link. Add `--auto-confirm` to accept the automatic annotation and run straight through to the report.

> Without Aliyun SMS credentials, OTP runs in mock mode and codes are printed to the backend log (`docker compose logs backend`).
> Mongo / Redis publish no host ports and the Prefect UI binds to `127.0.0.1` only (none have auth) — do not expose them publicly.

## Current Status & Boundaries

GenFlow is experimental research software. Validate your local deployment with the public demo dataset first; it is not intended for clinical diagnosis. Result pages, figures, and download endpoints require authentication and project ownership checks — do not bypass them via public buckets or reverse-proxy static directories.

- Full workflows currently target local filesystem storage. With OSS configured, several result, table, report, and file download endpoints still return `501`, so OSS is not yet recommended for complete deployments.
- Some dependencies in the R base image are still installed from CRAN and GitHub default branches rather than fully pinned. For formal studies, archive the image digest, input checksums, sample design, audit records, and parameters; rebuilding at a later time may yield a different environment.
- The demo `healthy1` / `cirrhotic1` samples each consist of two sorted cell fractions and must not be treated as independent donor replicates. Differential expression falls back to cell-level Wilcoxon testing when replicates are insufficient or pseudobulk is unavailable; treat such results as exploratory and review the statistical design.
- Resource requirements for large cohorts depend on cell counts, gene counts, and enabled steps; demo runtimes do not reflect real-cohort performance. A clean-room end-to-end reproduction was not completed in this pass.

See [SECURITY.md](SECURITY.md) for vulnerability reporting and deployment boundaries, and the [Release Checklist](docs/release-checklist.md) for pre-release verification.

## Kubernetes Deployment

Local clusters (OrbStack / Docker Desktop / kind / minikube), one command:

```bash
deploy/scripts/k8s-local.sh up        # build images -> generate secrets (git-ignored) -> helm deploy
deploy/scripts/k8s-local.sh status    # pods / services / analysis Jobs
deploy/scripts/k8s-local.sh down      # uninstall (keeps data; --purge deletes it too)
```

Uses the `orbstack` context by default (override with `KUBE_CONTEXT=...`) and refuses contexts whose API server is not local. Then open http://localhost:8090.
First run needs the R base image: `BUILD_R_BASE=1 deploy/scripts/k8s-local.sh up`.

For production clusters see [deploy/README.md](deploy/README.md) and the [operations SOP](deploy/sop/README.md).

## Project Structure

```
.
├── backend/                 # FastAPI service: auth, projects, upload, WebSocket
│   ├── api/ models/ schemas/ services/
│   ├── flows/               # Prefect flows orchestrating the 12-step R pipeline
│   ├── scripts/             # ops scripts (create_user.py)
│   └── tests/
├── frontend/                # Next.js 14 frontend (App Router)
│   ├── app/                 # routes
│   ├── components/          # primitives / business / nav / brand
│   └── lib/                 # API client, pipeline step catalog, i18n, helpers
├── pipeline/                # analysis code (runs inside the worker image)
│   ├── r_scripts/           # 12 R step scripts + utils/
│   └── quarto_report/       # Quarto report templates and render.py
├── docker/                  # images and container config
│   ├── r-base.Dockerfile    # R + Seurat / CellChat / Quarto base image
│   ├── worker.Dockerfile    # analysis worker (Python + R pipeline)
│   ├── worker-entrypoint.sh
│   └── nginx.conf           # reverse proxy for docker compose
├── deploy/
│   ├── helm/genflow/        # Helm chart (values-local / -test / -prod)
│   ├── scripts/k8s-local.sh # one-command local K8s deploy (OrbStack / Docker Desktop / kind / minikube)
│   └── sop/                 # production operations SOP
├── scripts/                 # dev tools: demo data download, one-command demo project
├── docs/                    # design docs
├── docker-compose.yml       # single-host full stack
└── docker-compose.local.yml # optional override for host port clashes
```

## Requirements

- **Docker** & **Docker Compose** (local development)
- **Kubernetes** >= 1.27 (production deployment)
- **R** >= 4.2 (pre-installed in worker image)
- **Quarto** >= 1.4 (pre-installed in worker image)

## Documentation

- [Optimization & Architecture Roadmap (P0–P3)](docs/roadmap/README.md)
- [Project Creation & Analysis Flow Architecture](docs/project-creation-flow.md)
- [Pre-Release Checklist](docs/release-checklist.md) (automated via `bash scripts/release-check.sh`)
- [Multi-Sample R Pipeline Smoke Test](docs/smoke-test-multisample.md)

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, code style (Python / TypeScript / R) and the pre-commit hooks, [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) for community standards, and [CHANGELOG.md](CHANGELOG.md) for release history.

## Citation

If you use GenFlow in your research, please cite it using the metadata in [CITATION.cff](CITATION.cff).

## License

Released under the [MIT License](LICENSE). Third-party R packages bundled in the worker image (e.g. Seurat, CellChat) remain under their own licenses.

---

<p align="center">Made with ❤️ for single-cell research.</p>
