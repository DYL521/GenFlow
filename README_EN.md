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
| 🖱️ **Zero-Code UI** | Modern web UI built with Next.js + Ant Design; drag-and-drop upload, visual grouping, progressive parameter disclosure |
| 📊 **Automated Reporting** | Self-contained HTML / PDF reports rendered via Quarto, including all figures, statistics, and interactive tables |
| ⚡ **Real-Time Progress** | WebSocket streaming logs; per-step retry, cancellation, and state recovery |
| 🔧 **Extensible Architecture** | Prefect workflow orchestration; R scripts decoupled from Python services; horizontally scalable workers |
| ☁️ **Multi-Cloud Storage** | Compatible with Alibaba Cloud OSS and local filesystem; supports large-file multipart upload |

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
| 12 | Report Generation | Quarto HTML / PDF + Jinja2 templates |

## Quick Start (Docker Compose)

```bash
# 1. Clone the repository
git clone <repo-url> && cd genflow

# 2. Configure environment (required). JWT_SECRET / UPLOAD_SIGNATURE_KEY must be random strings of
#    at least 32 characters, otherwise the backend refuses to start
cp backend/.env.example backend/.env
python3 -c "import secrets; print('JWT_SECRET=' + secrets.token_urlsafe(48)); print('UPLOAD_SIGNATURE_KEY=' + secrets.token_urlsafe(48))" >> backend/.env

# 3. Build the R analysis base image (R + Seurat / CellChat / Quarto; the first build takes a while)
docker build -f Dockerfile.r-base -t genflow-r-base:4.5.2 .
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

## Kubernetes Deployment

Use the Helm chart:

```bash
helm install genflow ./deploy/helm/genflow -f ./deploy/helm/genflow/values-local.yaml
```

See [deploy/README.md](deploy/README.md) and the [operations SOP](deploy/sop/README.md).

## Project Structure

```
.
├── backend/           # FastAPI service (auth, projects, upload, WebSocket, Prefect flows)
├── frontend/          # Next.js 14 frontend (App Router)
├── r_scripts/         # 12-step R analysis scripts + utils
├── quarto_report/     # Quarto report templates and render config
├── deploy/            # Helm chart and operations SOP
└── docs/              # Design docs
```

## Requirements

- **Docker** & **Docker Compose** (local development)
- **Kubernetes** >= 1.27 (production deployment)
- **R** >= 4.2 (pre-installed in worker image)
- **Quarto** >= 1.4 (pre-installed in worker image)

## Documentation

- [Project Creation Flow Design](docs/project-creation-flow.md)

## License

Released under the [MIT License](LICENSE). Third-party R packages bundled in the worker image (e.g. Seurat, CellChat) remain under their own licenses.

---

<p align="center">Made with ❤️ for single-cell research.</p>
