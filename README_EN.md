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

# 2. Configure environment variables (optional, local storage by default)
cp backend/.env.example backend/.env  # Edit as needed

# 3. Start all services
docker-compose up -d

# 4. Access
# Frontend: http://localhost
# Prefect UI: http://localhost:4200
```

## Kubernetes Deployment

```bash
kubectl apply -f k8s/00-namespace.yaml
kubectl apply -f k8s/01-secrets.yaml -n genflow   # Edit secrets first
kubectl apply -f k8s/02-configmap.yaml -n genflow
kubectl apply -f k8s/infra/ -n genflow
kubectl apply -f k8s/backend/ -n genflow
kubectl apply -f k8s/frontend/ -n genflow
kubectl apply -f k8s/ingress/ -n genflow
```

See [k8s/README.md](k8s/README.md) for details.

## Project Structure

```
.
├── backend/           # FastAPI service (auth, projects, upload, WebSocket)
├── frontend/          # Next.js 14 frontend (App Router)
├── r_scripts/         # 12-step R analysis scripts + utils
├── quarto_report/     # Quarto report templates and rendering config
├── report_template/   # Jinja2 HTML report builder
├── k8s/               # Kubernetes deployment manifests
├── ui/                # Static HTML prototype pages (fallback)
└── docs/              # Design docs and handoff materials
```

## Requirements

- **Docker** & **Docker Compose** (local development)
- **Kubernetes** >= 1.27 (production deployment)
- **R** >= 4.2 (pre-installed in worker image)
- **Quarto** >= 1.4 (pre-installed in worker image)

## Documentation

- [Project Creation Flow Design](docs/project-creation-flow.md)
- [K8s Deployment Guide](k8s/README.md)
- [Streaming Logs & Runtime Controls](docs/handoff/streaming-logs-and-controls.md)

---

<p align="center">Made with ❤️ for single-cell research.</p>
