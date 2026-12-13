<div align="center">

# GenFlow

**面向单细胞转录组（scRNA-seq）科研团队的端到端可复现分析平台**

*从原始 10x 计数矩阵到同行评审级统计建模、人工注释审核与交互式论文报告*

[![CI](https://github.com/DYL521/GenFlow/actions/workflows/ci.yml/badge.svg)](https://github.com/DYL521/GenFlow/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-0f766e.svg)](LICENSE)
[![Next.js 16](https://img.shields.io/badge/Frontend-Next.js%2016%20%2B%20React%2019-111827.svg)](frontend/package.json)
[![FastAPI](https://img.shields.io/badge/Backend-FastAPI%20%2B%20Prefect-059669.svg)](backend/pyproject.toml)
[![R Pipeline](https://img.shields.io/badge/Pipeline-R%20%2F%20Seurat%20%2F%20edgeR%20%2F%20CellChat-2563eb.svg)](docker/r-base.Dockerfile)
[![Kubernetes](https://img.shields.io/badge/Deploy-Docker%20Compose%20%26%20Helm-326ce5.svg)](deploy/helm/genflow)

[🇨🇳 中文](README.md) · [🇺🇸 English](README_EN.md) · [🗺️ 演进路线图](docs/roadmap/README.md) · [🚀 快速开始](#-快速开始docker-compose) · [📦 Kubernetes 部署](#-kubernetes-部署)

[公开只读演示 · GSE136103-mini 人肝报告与示例下载](https://dyl521.github.io/GenFlow/)

</div>

---

## 界面预览

| 交互式分析报告（日间模式 · 86,251 细胞真实队列） | 暗色模式 · 在线基因查询（`GeneExplorer`） |
|:---:|:---:|
| ![GenFlow Report Light](docs/images/report-light.png) | ![GenFlow GeneExplorer Dark](docs/images/gene-explorer-dark.png) |

<details>
<summary>查看更多界面：13 类 Marker 基因库编辑器（支持 JSON / GMT 导入导出）</summary>

![GenFlow Marker Library](docs/images/markers-light.png)

</details>

---

## 为什么选择 GenFlow？

多数单细胞 Web 工具停留在“跑通基础聚类并出几张静态图”，却在真实多样本临床队列中频频踩中同行评审（*Nature* / *Cell* / *Hepatology*）的统计红线。**GenFlow** 围绕**统计严谨性、人工审核闭环与分析溯源**构建：

- **科研质量与方法学自动防呆**：
  - **跨版本 Ensembl ID 基因对齐**（Step 01）：合并不同 Cell Ranger / GTF 版本样本时自动按 Ensembl ID 统一官方基因符号，从源头消除历史别名（如 `FYB`/`FYB1`、`CECR1`/`ADA2`）制造的假阳性 DEG。
  - **自动异常样本与跨模态预警**（Step 02 / 06 / 08）：对低基因数、高线粒体、低留存率离群样本、疑似 `snRNA-seq` 与 `scRNA-seq` 跨模态混跑，以及因生物学重复不足触发的 Wilcoxon 降级，在报告顶部自动分级预警。
  - **供体级与协变量统计建模**（Step 06 / 08）：支持在样本表中配置 `donor_id`（防同供体技术重复伪重复）与 `batch` 批次协变量；`speckle::propeller` 比例检验与 `edgeR::glmQLFit` pseudobulk（满秩时自动构建 `~ batch + group`）严格以生物学供体为单位。
- **Human-in-the-Loop 注释审核门禁**：流水线在 Step 06 自动注释后有意暂停，提供置信度分级、真实 Marker 点图、簇重命名/合并/剔除与云端草稿续编，审核确认后再驱动下游通讯、差异与亚群分析。
- **论文投稿级交互报告与溯源归档**：
  - 统一报告页支持日间/深色主题与移动端自适应、多组临床队列（3 组及以上）DEG 与 CellChat 比较组切换器、图表 PNG/交互式 ECharts 切换与一键 `导出 SVG` / `下载 CSV` / `复制图注`。
  - 内置 **`GeneExplorer` 交互式在线基因查询**（支持快捷谱系基因集检索与 CSV 导出）与**中/英双语 *Materials & Methods* 自动生成器**（严格基于真实审计参数拼装，不编造默认值）。
  - `result.zip` 离线归档包内置自包含 `result-report.html`、双语 `materials-and-methods.md` 以及含每文件 **SHA-256 校验和**的 `manifest.json`（v2）。
- **云原生存储与多租户治理**：统一 `StorageBackend` 抽象层原生支持**本地存储**与**阿里云 OSS** 全链路读写/流式鉴权下载（并预留 `STORAGE_BACKEND=s3` 扩展接口）；支持单账号磁盘配额校验、并发任务上限控制与 Worker OpenBLAS 线程上限治理。

---

## 系统架构

```mermaid
flowchart TB
  User["科研用户浏览器（Desktop / Mobile · Light / Dark）"] --> Nginx["Nginx 反向代理"]
  Nginx --> Web["Next.js 16 + React 19 前端\nApp Router · SWR · ECharts"]
  Nginx --> API["FastAPI 异步后端\nBeanie / MongoDB · Redis · WebSocket"]
  API --> Storage["统一 StorageBackend\nLocalStorage | Aliyun OssStorage | (S3 预留)"]
  API --> Prefect["Prefect 工作流编排"]
  Prefect --> Worker["R / Python 分析 Worker（Docker / K8s）\nSeurat · scDblFinder · decontX · Harmony · edgeR · clusterProfiler · CellChat · Quarto"]
  Worker --> Storage
```

---

## 12 步标准分析流水线

| 步骤 | 分析模块 | 核心算法与关键产物 |
|:---:|---------|-------------------|
| **01** | 数据解析与基因对齐 | `Read10X` / `Read10X_h5` / `.h5ad` / `.rds`；跨样本 Ensembl ID 统一映射、`donor_id` & `batch` 注入、`01_gene_harmonization.json` |
| **02** | 质量控制与去污染 | `nFeature_RNA` / `percent.mt` / `percent.hb` 过滤、`scDblFinder` 去双细胞、`decontX` 环境 RNA 校正、离群样本自动预警 |
| **03** | 标准化与高变基因 | `LogNormalize` / `SCTransform (v2 + glmGamPoi)`、细胞周期评分、高变基因筛选 |
| **04** | 批次整合 | `Harmony` 多样本批次校正、整合前后 UMAP 与混合度评估 |
| **05** | 降维与图聚类 | PCA 碎石图、UMAP 嵌入、`Louvain` / `Leiden` 多分辨率聚类与 `clustree` 演进树 |
| **06** | 细胞注释与人工审核 | 组织预设 Marker 打分（支持 `.json` / `.gmt` 导入导出）+ **人工审核门禁** + `speckle::propeller`（3+ 组自动附带两两 Wilcoxon 表）+ 在线基因表达索引 |
| **07** | 细胞间通讯 | `CellChat`（多组对比、差异网络、通路强度汇总表 `07_cellchat_pathway_summary.csv`、配体-受体气泡图） |
| **08** | 差异表达与通路富集 | 供体级 `edgeR` pseudobulk（支持 `~ batch + group`，不足自动回退 Wilcoxon 并预警）、自定义目标细胞群、`clusterProfiler` GO-BP / 可读化 KEGG / GSEA |
| **09** | EC 亚群分析 | 肝脏血管内皮（PV / CV / Ly EC）精细分群（非肝预设自动跳过） |
| **10** | LSEC 亚群分析 | 肝窦内皮分带（Zone 1 / Zone 2–3）分析（非肝预设自动跳过） |
| **11** | 巨噬细胞亚群分析 | Kupffer / 单核来源巨噬细胞细分与 M1/M2 极化评分（非肝预设自动跳过） |
| **12** | 报告渲染与归档 | Quarto 自包含 HTML / PDF 报告 + 交互式 Web 报告页 + SHA-256 复现归档包 |

> **多组织预设**：新建项目时可选择 **肝脏（13 类经典谱系含 `Cholangiocyte` / `Plasma_cell` / `Neutrophil` / `pDC` / `Platelet`）**、**外周血（PBMC）** 或 **通用组织**；全部参数与 Marker 库均可在项目内自定义。

---

## 快速开始（Docker Compose）

### 1. 环境准备与启动

```bash
# 1. 克隆仓库
git clone https://github.com/DYL521/GenFlow.git && cd GenFlow

# 2. 生成强随机密钥（JWT_SECRET / UPLOAD_SIGNATURE_KEY 须 ≥ 32 字符）
cp backend/.env.example backend/.env
python3 -c "import secrets; print('JWT_SECRET=' + secrets.token_urlsafe(48)); print('UPLOAD_SIGNATURE_KEY=' + secrets.token_urlsafe(48))" >> backend/.env

# 3. 首次构建耗时较长。已有对应版本的可信镜像时直接复用
(docker image inspect genflow-r-base:4.6.2 >/dev/null 2>&1 || \
  docker build --progress=plain -f docker/r-base.Dockerfile -t genflow-r-base:4.6.2 .) &&

# 4. 启动全栈服务
docker compose up -d --build
```

R 包安装默认最多并行处理 4 个包。若内存不足，可在下方无缓存构建命令中添加 `--build-arg R_BUILD_JOBS=1`。

Docker 可用 CPU 少于 14 核时，在根目录 `.env` 中设置 `GENFLOW_WORKER_CPUS=2`，或填入不超过 Docker 可用核数的值。

启动完成后访问：
- **Web 平台**：`http://localhost`（端口占用可通过 `GENFLOW_HTTP_PORT=18080` 自定义）
- **Prefect UI**：`http://127.0.0.1:4200`（仅绑定本机回环地址，请勿暴露公网）

### R 基础镜像检查与排错

`genflow-r-base:4.6.2` 是 Compose 和 Worker 默认引用的本地镜像名与标签。[R 基础镜像定义](docker/r-base.Dockerfile) 从 `rocker/r-ver:4.6.2` 构建。`-t` 只指定输出名称，修改它不会更换上游镜像。上面的快捷命令只检查标签是否存在。若 Dockerfile 或依赖已更新，请显式重新构建。使用自定义标签时，在根目录 `.env` 设置对应的 `R_BASE_IMAGE`。

**检查已有镜像**。以下命令无需联网，不启动 Worker。它会打印实际 R 版本并检查关键依赖，不能代替完整分析验证。

```bash
docker run --rm --pull=never --network none genflow-r-base:4.6.2 \
  Rscript -e 'print(R.version.string); stopifnot(getRversion() == "4.6.2", all(vapply(c("Seurat","edgeR","CellChat","BiocManager","fs","NMF","qs2","clusterProfiler","org.Hs.eg.db","org.Mm.eg.db","DoubletFinder","presto"), requireNamespace, logical(1), quietly=TRUE)))'
```

本地 ARM64 无缓存构建验证中，Bioconductor 3.24 未提供可选包 `decoupleR`。缺少该包时会跳过 PROGENy 和 CollecTRI 活性分析。以上检查不覆盖这些功能。若使用私有仓库部署，请先将对应架构的 `r-base:4.6.2` 发布到目标仓库，再构建 Worker。

**如果在 `load metadata for docker.io/rocker/r-ver:4.6.2` 时报 `EOF` 或 TLS 超时**，先在运行构建的机器上检查 Docker Hub 连接。

```bash
docker buildx imagetools inspect rocker/r-ver:4.6.2
curl -I --max-time 10 https://registry-1.docker.io/v2/
```

- 匿名请求返回 HTTP 401 表示已连到 Registry 的认证入口。若主机连接也失败，先检查网络、DNS、代理和防火墙。若仅 Docker 失败，检查 Docker Desktop、OrbStack 或构建节点的代理、证书信任和镜像源设置。
- 此阶段尚未执行 APT、CRAN 或 Bioconductor 安装，修改下方软件包镜像不会解决 Registry 连接错误。若已进入 `RUN R ...`，从构建输出中查找最早的下载或编译错误。
- 网络恢复后，在仓库根目录运行以下命令验证上游拉取并禁用构建层缓存。Docker 仍会复用校验通过的基础镜像内容。构建成功后再执行第 4 步。

```bash
docker pull rocker/r-ver:4.6.2 &&
docker build --pull --no-cache --progress=plain -f docker/r-base.Dockerfile -t genflow-r-base:4.6.2 .
```

<details>
<summary>国内镜像构建加速配置（点击展开）</summary>

在仓库根目录创建 `.env`（已被 `.gitignore` 忽略）：

```dotenv
APT_MIRROR=mirrors.tuna.tsinghua.edu.cn
UV_INDEX_URL=https://pypi.tuna.tsinghua.edu.cn/simple
NPM_REGISTRY=https://registry.npmmirror.com
```

构建 R 基础镜像时可追加：

```bash
docker build -f docker/r-base.Dockerfile \
  --build-arg APT_MIRROR=mirrors.tuna.tsinghua.edu.cn \
  --build-arg CRAN_MIRROR=https://mirrors.tuna.tsinghua.edu.cn/CRAN \
  --build-arg BIOC_MIRROR=https://mirrors.tuna.tsinghua.edu.cn/bioconductor \
  -t genflow-r-base:4.6.2 .
```

如需确定性复现构建，可通过 `--build-arg CRAN_MIRROR=https://packagemanager.posit.co/cran/YYYY-MM-DD` 与 `CELLCHAT_REF` / `PRESTO_REF` / `DOUBLETFINDER_REF` 锁定具体提交哈希。

</details>

### 2. 使用公开示例数据端到端跑通（约 5–10 分钟）

内置脚本自动拉取公开人肝单细胞数据集 [GSE136103](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE136103)（Ramachandran et al., *Nature* 2019）并按固定随机种子下采样为 4 样本 × 1,000 细胞（约 32 MB）：

```bash
# 下载并生成示例数据 → demo-data/GSE136103-mini/
python3 scripts/demo/fetch_demo_data.py

# 一键创建项目并启动分析（加 --auto-confirm 可跳过 Step 06 人工注释暂停）
python3 scripts/demo/create_demo_project.py --email demo@example.com --password 'choose-a-strong-password' --register
```

> 仅用于科研探索与数据分析，不用于临床诊断。所有结果页、图件与表格接口均强制 JWT 鉴权与项目归属校验。

---

## Kubernetes 部署

支持 OrbStack / Docker Desktop / kind / minikube 一键本地集群部署，以及 Helm 生产集群部署：

```bash
BUILD_R_BASE=1 deploy/scripts/k8s-local.sh up   # 首次构建 R 镜像 + 生成密钥 + Helm 部署
deploy/scripts/k8s-local.sh status              # 查看 Pod / Service / Job 状态
deploy/scripts/k8s-local.sh down                # 卸载（加 --purge 连同持久化数据清理）
```

生产环境配置、阿里云 OSS 接入与运维 SOP 见 [deploy/README.md](deploy/README.md) 与 [deploy/sop/README.md](deploy/sop/README.md)。

---

## 项目结构与研发质量门禁

<details>
<summary>查看完整目录结构</summary>

```text
.
├── backend/                 # FastAPI 服务（认证、项目、上传、统一 StorageBackend、WebSocket）
│   ├── api/ models/ schemas/ services/
│   ├── flows/               # Prefect 12 步流水线编排与 Worker 线程治理
│   ├── scripts/             # 单一事实源参数目录导出（export_step_catalog.py）与账号管理
│   └── tests/               # Pytest 单元与集成测试
├── frontend/                # Next.js 16 + React 19 前端（App Router、i18n、ECharts）
│   ├── app/                 # /bench、/new、/progress、/annotation、/markers、/result
│   ├── components/          # primitives / business（GeneExplorer、ReportChart、PipelineTrack）
│   └── tests/               # 前端产品交互测试（node --test）
├── pipeline/                # R 4.x 生信脚本（01–12）与 Quarto 报告模板
├── docker/                  # 全栈容器集中管理（r-base/worker/backend/frontend Dockerfile、nginx、compose.local）
├── deploy/                  # Helm Chart、本地 K8s 脚本与生产 SOP
├── scripts/                 # 发布门禁（release-check.sh）、密钥扫描、pre-commit 与 demo/ 示例数据脚本
├── Makefile                 # 统一快捷命令入口（make up / build-r-base / check / demo-data / k8s-up）
└── docs/                    # 架构文档、发布检查表与演进路线图
```

</details>

一键运行全部本地发布检查（密钥扫描、参数目录一致性、Ruff + Pytest、ESLint + TypeScript + 交互测试 + Next.js 构建、R 语法解析、Helm lint）：

```bash
bash scripts/release-check.sh
```

---

## 相关文档与社区

- **设计路线图（P0–P3）**：[docs/roadmap/README.md](docs/roadmap/README.md)
- **项目创建与分析架构**：[docs/project-creation-flow.md](docs/project-creation-flow.md)
- **发布检查表 & 冒烟测试**：[docs/release-checklist.md](docs/release-checklist.md) · [docs/smoke-test-multisample.md](docs/smoke-test-multisample.md)
- **安全与贡献指南**：[SECURITY.md](SECURITY.md) · [CONTRIBUTING.md](CONTRIBUTING.md) · [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) · [CHANGELOG.md](CHANGELOG.md)

## 学术引用

如果在科研论文或项目中使用了 GenFlow，请参考 [CITATION.cff](CITATION.cff) 引用本软件。

## 许可证

本项目基于 [MIT License](LICENSE) 开源。Worker 镜像中预装的第三方 R/Bioconductor 包（Seurat、edgeR、clusterProfiler、CellChat 等）各自遵循其上游开源协议。
