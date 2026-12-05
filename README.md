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
| 🖱️ **零代码交互界面** | 基于 Next.js + React 自定义组件的 Web UI，拖拽上传、可视化分组配置、渐进式参数披露 |
| 📊 **自动报告生成** | 基于 Quarto 渲染生成自包含 HTML / PDF 报告，包含全部图表、统计结果与交互式表格 |
| ⚡ **实时进度追踪** | WebSocket 流式推送分析日志，支持步骤级重试、取消与状态回溯 |
| 🔧 **可扩展架构** | Prefect 工作流编排，R 分析脚本与 Python 服务解耦，支持水平扩展 Worker 节点 |
| ☁️ **存储** | 本地文件系统支持完整结果查看与导出；OSS 上传集成已有实现，结果读取与导出仍待补齐 |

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
| 12 | 报告生成 | Quarto HTML / PDF |

> **组织预设**：新建项目时选择「肝脏 / 外周血 (PBMC) / 通用组织」。预设决定第 6 步的默认 marker 库、第 8 步分析的细胞类型，以及是否运行肝脏专属的第 9–11 步；所有设置均可在各步骤中单独调整，marker 库也可按项目自定义。

## 快速开始（Docker Compose）

```bash
# 1. 克隆仓库
git clone <repo-url> && cd genflow

# 2. 配置环境变量（必需）。JWT_SECRET / UPLOAD_SIGNATURE_KEY 须为 ≥32 字符随机串，否则后端拒绝启动
cp backend/.env.example backend/.env
python3 -c "import secrets; print('JWT_SECRET=' + secrets.token_urlsafe(48)); print('UPLOAD_SIGNATURE_KEY=' + secrets.token_urlsafe(48))" >> backend/.env

# 3. 构建 R 分析基础镜像（R + Seurat / CellChat / Quarto，首次构建耗时较长）
docker build -f docker/r-base.Dockerfile -t genflow-r-base:4.5.2 .
#    （若已发布预构建镜像，可跳过本步：export R_BASE_IMAGE=ghcr.io/<owner>/genflow-r-base:4.5.2）

# 4. 启动全栈服务
docker compose up -d --build

# 5. 访问
# 前端: http://localhost
# Prefect UI: http://localhost:4200（仅本机可访问，无认证）
```

> 端口 80 已被占用时：`GENFLOW_HTTP_PORT=8080 docker compose up -d`（下文脚本相应加 `--api http://localhost:8080`）。
> 国内构建加速：在仓库根目录 `.env`（已被 Git 忽略）中设置 `APT_MIRROR=mirrors.tuna.tsinghua.edu.cn`、`UV_INDEX_URL=https://pypi.tuna.tsinghua.edu.cn/simple`、`NPM_REGISTRY=https://registry.npmmirror.com`；构建 R 基础镜像时可追加 `--build-arg CRAN_MIRROR=https://mirrors.tuna.tsinghua.edu.cn/CRAN --build-arg BIOC_MIRROR=https://mirrors.tuna.tsinghua.edu.cn/bioconductor`。

### 用示例数据跑通一次（下载约 3 分钟，分析约 3–10 分钟）

示例数据取自公开数据集 [GSE136103](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE136103)（Ramachandran et al., *Nature* 2019，人肝硬化 scRNA-seq）：healthy1 与 cirrhotic1 的 CD45⁺ / CD45⁻ 组分共 4 个样本，每个样本随机下采样至 1,000 个细胞（固定种子，可复现）。

```bash
# 下载并下采样（仅依赖 Python 标准库，约 32 MB）→ demo-data/GSE136103-mini/
python3 scripts/fetch_demo_data.py

# 方式 A：网页上传 —— 在「新建项目」页选中该目录下全部 12 个文件，
#         healthy* / cirrhotic* 会自动归入对照组 / 疾病组。

# 方式 B：一条命令创建项目并启动流水线（--register 会在账号不存在时自动注册）
python3 scripts/create_demo_project.py --email demo@example.com --password 'choose-a-password' --register
```

流水线在第 6 步（细胞注释）后会**有意暂停**，等待人工审核注释结果；脚本会打印审核页链接。加 `--auto-confirm` 可直接接受自动注释并一路跑到报告。

> 未配置阿里云短信时，短信验证码为 Mock 模式，验证码打印在 backend 日志中（`docker compose logs backend`）。
> Mongo / Redis 不映射宿主机端口，Prefect UI 仅绑定 `127.0.0.1`（均无认证），请勿暴露到公网。

## 当前状态与使用边界

当前为实验性科研软件，建议先用公开示例数据验证本地部署，不用于临床诊断。结果页、图件和下载接口需要登录并校验项目归属；不要通过公开存储桶或反向代理静态目录绕过这些检查。

- 完整流程目前以本地存储模式为基准。配置 OSS 后，部分结果、表格、报告及文件下载接口仍返回 `501`，暂不推荐将 OSS 作为完整部署方案。
- R 基础镜像的部分依赖仍从 CRAN 和 GitHub 默认分支安装，尚未完整锁定。正式分析应保存镜像摘要、输入校验和、样本设计、审计记录和参数；不同时间重新构建可能产生不同环境。
- 示例的 healthy1 / cirrhotic1 各包含两个细胞分选组分，不能将其视为独立供体重复。差异分析在缺少样本重复或 pseudobulk 不可用时会回退到逐细胞检验，结果用于探索，需审核实际方法及统计设计。
- 大样本分析资源需求取决于细胞数、基因数和启用的步骤；示例运行耗时不代表真实队列性能。本轮未完成独立干净环境中的全流程复现验证。

漏洞报告与部署注意事项见 [SECURITY.md](SECURITY.md)，发布前检查见 [发布检查表](docs/release-checklist.md)。

## Kubernetes 部署

本地集群（OrbStack / Docker Desktop / kind / minikube）一条命令：

```bash
deploy/scripts/k8s-local.sh up        # 构建镜像 → 生成密钥（git 忽略）→ helm 部署
deploy/scripts/k8s-local.sh status    # 查看 Pod / Service / 分析 Job
deploy/scripts/k8s-local.sh down      # 卸载（保留数据；--purge 连同数据删除）
```

默认使用 `orbstack` 上下文（`KUBE_CONTEXT=...` 可改），脚本拒绝指向非本地 API Server 的上下文。部署完成后访问 http://localhost:8090 。
首次需先构建 R 基础镜像：`BUILD_R_BASE=1 deploy/scripts/k8s-local.sh up`。

生产集群见 [deploy/README.md](deploy/README.md) 与 [运维手册](deploy/sop/README.md)。

## 项目结构

```
.
├── backend/                 # FastAPI 服务：认证、项目、上传、WebSocket
│   ├── api/ models/ schemas/ services/
│   ├── flows/               # Prefect 流程：编排 12 步 R 流水线
│   ├── scripts/             # 运维脚本（create_user.py 创建账号）
│   └── tests/
├── frontend/                # Next.js 14 前端（App Router）
│   ├── app/                 # 页面路由
│   ├── components/          # primitives / business / nav / brand
│   └── lib/                 # API 客户端、流水线步骤定义、i18n、工具函数
├── pipeline/                # 分析代码（运行在 worker 镜像内）
│   ├── r_scripts/           # 12 步 R 分析脚本 + utils/
│   └── quarto_report/       # Quarto 报告模板与 render.py
├── docker/                  # 镜像与容器配置
│   ├── r-base.Dockerfile    # R + Seurat / CellChat / Quarto 基础镜像
│   ├── worker.Dockerfile    # 分析 worker（Python + R 流水线）
│   ├── worker-entrypoint.sh
│   └── nginx.conf           # docker compose 的反向代理
├── deploy/
│   ├── helm/genflow/        # Helm Chart（values-local / -test / -prod）
│   ├── scripts/k8s-local.sh # 本地 K8s 一键部署（OrbStack / Docker Desktop / kind / minikube）
│   └── sop/                 # 生产运维手册
├── scripts/                 # 开发工具：示例数据下载、一键创建示例项目
├── docs/                    # 设计文档
├── docker-compose.yml       # 单机全栈
└── docker-compose.local.yml # 本机端口冲突时的覆盖配置（可选）
```

## 环境要求

- **Docker** & **Docker Compose**（本地开发）
- **Kubernetes** >= 1.27（生产部署）
- **R** >= 4.2（Worker 镜像已内置）
- **Quarto** >= 1.4（Worker 镜像已内置）

## 相关文档

- [演进与优化设计路线图（P0–P3）](docs/roadmap/README.md)
- [项目创建与分析流程架构](docs/project-creation-flow.md)
- [发布前检查表](docs/release-checklist.md)（支持一键执行 `bash scripts/release-check.sh`）
- [多样本 R 流水线冒烟测试指南](docs/smoke-test-multisample.md)

## 参与贡献

开发环境、代码规范（Python / TypeScript / R）与 pre-commit 钩子见 [CONTRIBUTING.md](CONTRIBUTING.md)，社区行为准则见 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)，版本变更记录见 [CHANGELOG.md](CHANGELOG.md)。

## 学术引用

如果在科研工作中使用了 GenFlow，请参考 [CITATION.cff](CITATION.cff) 引用本软件。

## 许可证

本项目基于 [MIT License](LICENSE) 开源。Worker 镜像中包含的第三方 R 包（如 Seurat、CellChat 等）遵循其各自的许可证。

---

<p align="center">Made with ❤️ for single-cell research.</p>
