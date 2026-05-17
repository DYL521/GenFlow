# GenFlow · 单细胞转录组分析平台

<p align="center">
  <a href="README.md">🇨🇳 中文</a> | <a href="README_EN.md">🇺🇸 English</a>
</p>

---

**GenFlow** 是一个面向生物医学研究人员的单细胞 RNA 测序（scRNA-seq）交互式分析平台。它通过 Web 界面将复杂的生信分析流程封装为可点击的流水线，让没有编程背景的研究者也能独立完成从原始数据到发表级图表的全流程分析。

## 核心特性

| 特性 | 说明 |
|------|------|
| 🧬 **一站式分析流水线** | 覆盖数据解析、质控、标准化、批次校正、聚类、细胞注释、差异表达、通路富集、细胞通讯（CellChat）及亚群分析等 12 个标准步骤 |
| 🖱️ **零代码交互界面** | 基于 Next.js + Ant Design 的现代化 Web UI，拖拽上传、可视化分组配置、渐进式参数披露 |
| 📊 **自动报告生成** | 基于 Quarto 渲染生成自包含 HTML / PDF 报告，包含全部图表、统计结果与交互式表格 |
| ⚡ **实时进度追踪** | WebSocket 流式推送分析日志，支持步骤级重试、取消与状态回溯 |
| 🔧 **可扩展架构** | Prefect 工作流编排，R 分析脚本与 Python 服务解耦，支持水平扩展 Worker 节点 |
| ☁️ **多云存储适配** | 兼容阿里云 OSS 与本地文件系统，支持大文件分片上传 |

## 技术架构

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
│  └── Python 3.11 + Quarto CLI + Jinja2 报告渲染              │
└─────────────────────────────────────────────────────────────┘
```

## 分析流水线（12 步）

| 步骤 | 名称 | 关键工具 |
|:---:|------|---------|
| 1 | 数据解析 | Seurat `Read10X` / `Read10X_h5` |
| 2 | 质量控制 | `nFeature_RNA`、`percent.mt` 过滤 |
| 3 | 标准化 | LogNormalize / SCTransform |
| 4 | 批次校正 | Harmony（多样本场景） |
| 5 | 聚类降维 | PCA + UMAP / t-SNE |
| 6 | 细胞注释 | 标记基因 + 自动注释 |
| 7 | 细胞通讯 | CellChat（配体-受体推断） |
| 8 | 差异表达与富集 | FindAllMarkers + clusterProfiler |
| 9 | EC 亚群分析 | 内皮细胞细分亚型 |
| 10 | LSEC 亚群分析 | 肝窦内皮细胞细分 |
| 11 | 巨噬细胞亚群分析 | Macrophage 细分 |
| 12 | 报告生成 | Quarto HTML / PDF + Jinja2 模板 |

## 快速开始（Docker Compose）

```bash
# 1. 克隆仓库
git clone <repo-url> && cd genflow

# 2. 配置环境变量（可选，默认本地存储）
cp backend/.env.example backend/.env  # 按需编辑

# 3. 启动全栈服务
docker-compose up -d

# 4. 访问
# 前端: http://localhost
# Prefect UI: http://localhost:4200
```

## Kubernetes 部署

```bash
kubectl apply -f k8s/00-namespace.yaml
kubectl apply -f k8s/01-secrets.yaml -n genflow   # 先编辑密钥
kubectl apply -f k8s/02-configmap.yaml -n genflow
kubectl apply -f k8s/infra/ -n genflow
kubectl apply -f k8s/backend/ -n genflow
kubectl apply -f k8s/frontend/ -n genflow
kubectl apply -f k8s/ingress/ -n genflow
```

详见 [k8s/README.md](k8s/README.md)。

## 项目结构

```
.
├── backend/           # FastAPI 服务（认证、项目管理、上传、WebSocket）
├── frontend/          # Next.js 14 前端（App Router）
├── r_scripts/         # 12 步 R 分析脚本 + utils
├── quarto_report/     # Quarto 报告模板与渲染配置
├── report_template/   # Jinja2 HTML 报告构建器
├── k8s/               # Kubernetes 部署清单
├── ui/                # 静态 HTML 原型页面（备用）
└── docs/              # 设计文档与交接材料
```

## 环境要求

- **Docker** & **Docker Compose**（本地开发）
- **Kubernetes** >= 1.27（生产部署）
- **R** >= 4.2（Worker 镜像已内置）
- **Quarto** >= 1.4（Worker 镜像已内置）

## 相关文档

- [项目创建流程设计](docs/project-creation-flow.md)
- [K8s 部署指南](k8s/README.md)
- [流式日志与运行控制](docs/handoff/streaming-logs-and-controls.md)

---

<p align="center">Made with ❤️ for single-cell research.</p>
