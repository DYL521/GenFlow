# 生信分析平台设计方案（第一期）

> 设计日期：2026-05-16  
> 参考报告：M202506240211（单细胞RNA-seq 肝硬化分析）  
> 部署目标：阿里云 ECS

---

## Context

构建一个面向科研用户的生信分析 Web 平台，接收测序数据、自动执行分析流程、输出与 M202506240211 报告同等质量的 HTML 分析报告。第一期聚焦单细胞 RNA-seq（scRNA-seq）核心功能，以拖拽式"傻瓜化"操作为核心设计原则。

---

## 整体架构

```
用户浏览器
  │ HTTPS
  ▼
Nginx（阿里云 ECS）
  ├── /          → Next.js 前端（SSR）
  └── /api       → FastAPI 后端
        ├── REST API（任务/用户/项目管理）
        └── WebSocket（实时进度推送）
              │
              ▼
         Celery Worker（异步分析执行）
              │ 调用 R 脚本
              ▼
         R 分析引擎（Seurat / CellChat / clusterProfiler）
              │ 写入结果
              ▼
         阿里云 OSS（原始数据 / 分析结果 / 图表 / 报告）

辅助服务：
  - Redis：Celery 消息队列 + 进度状态 pub/sub
  - MongoDB：用户 / 项目 / 任务元数据
```

### 关键设计原则

1. **R 脚本独立维护** — 分析逻辑与 Web 层完全解耦，可独立测试和版本控制
2. **OSS 中心化存储** — 所有文件经由 OSS 流转，不依赖本地磁盘，天然支持多 Worker 扩展
3. **WebSocket 实时推送** — 每个步骤完成后立即推送进度，用户无需刷新页面
4. **参数版本化** — 每次分析的所有参数存入 MongoDB，支持回溯和重现

---

## 技术栈

| 层级 | 技术 | 说明 |
|------|------|------|
| 前端 | Next.js 14 + Ant Design 5 | 内置路由，企业级 UI，拖拽上传组件 |
| 后端 API | FastAPI（Python 3.11） | 高性能异步 API，自动生成接口文档 |
| 任务队列 | Celery 5 + Redis | 异步执行分析任务，支持重试 |
| 分析引擎 | R 4.3（Seurat 5 / CellChat 2 / clusterProfiler） | 与示例报告技术栈完全一致 |
| 数据库 | MongoDB | 灵活文档模型，适合存储结构各异的分析结果 |
| 文件存储 | 阿里云 OSS | 原始数据、图表、报告持久化存储 |
| 容器化 | Docker Compose（开发）/ Docker + Nginx（生产） | 一键部署 |

---

## 核心模块

### 模块 1：用户认证（Auth）

简单注册/登录，JWT Token，每用户独立项目空间。

**MongoDB 用户模型：**
```json
{
  "_id": "ObjectId",
  "email": "user@example.com",
  "password_hash": "bcrypt",
  "name": "张三",
  "created_at": "ISODate",
  "quota_gb": 10
}
```

**API 端点：**
- `POST /api/auth/register`
- `POST /api/auth/login` → 返回 JWT
- `GET /api/auth/me`

---

### 模块 2：项目管理（Project）

用户创建分析项目，每个项目对应一次分析任务，支持历史记录查看。

**MongoDB 项目模型：**
```json
{
  "_id": "ObjectId",
  "user_id": "ObjectId",
  "name": "肝硬化 scRNA 分析",
  "status": "pending | running | completed | failed",
  "created_at": "ISODate",
  "completed_at": "ISODate",
  "parameters": { ... },
  "result_url": "oss://bucket/projects/{id}/report.html",
  "error_message": null
}
```

---

### 模块 3：数据上传（Upload）

**支持格式：**
- 10x Genomics 三文件（matrix.mtx.gz / barcodes.tsv.gz / features.tsv.gz）
- 单文件（.h5 / .h5ad / .rds）
- 多样本批量上传，系统自动检测批次

**OSS 路径规范：**
```
oss://bucket/projects/{project_id}/input/{sample_name}/
oss://bucket/projects/{project_id}/results/
oss://bucket/projects/{project_id}/report/
```

上传完成后自动触发**数据解析预检**，读取基本统计用于参数推荐。

---

### 模块 4：参数配置（Parameter）

数据上传完成后，系统自动分析数据分布并推荐参数，用户可接受或手动调整。

| 组别 | 参数 | 推荐逻辑 |
|------|------|---------|
| 质量控制 | min_genes, max_genes, mt_pct_threshold | 基于数据分布分位数（P5/P95）自动计算 |
| 标准化 | method（LogNormalize/SCTransform） | 样本数 >3 时默认 SCTransform |
| 批次矫正 | harmony_enable, batch_key | 多样本时自动启用 Harmony |
| 聚类 | resolution, n_pcs | clustree 预跑推荐最优分辨率 |
| 注释 | marker_genes | 内置肝脏细胞标记基因库 + 用户自定义 |
| 富集分析 | species（human/mouse）, pvalue_cutoff | 根据物种自动选 GO/KEGG 库 |
| 细胞通讯 | cellchat_enable, db | 默认启用 CellChatDB.human |

每个参数旁显示「系统建议：XXX」，用户点击可一键采用推荐值。

---

### 模块 5：分析流水线（Pipeline）

Celery Worker 调用 R 脚本，每步完成后通过 Redis 发布进度事件。

```
Step 1:  数据解析         01_parse_data.R
         读取 10x/h5/h5ad，统一转 Seurat 对象，输出数据基本统计

Step 2:  质量控制         02_qc_filter.R
         nFeature/nCount/MT% 过滤，输出 QC 前后小提琴图（PDF+PNG）

Step 3:  标准化           03_normalize.R
         LogNormalize 或 SCTransform，FindVariableFeatures

Step 4:  批次矫正         04_batch_correct.R
         单样本跳过；多样本 Harmony 校正，输出批次前后 UMAP 对比图

Step 5:  降维 & 聚类      05_clustering.R
         RunPCA → RunUMAP → clustree 自动选 resolution → FindClusters
         输出 UMAP 聚类图、clustree 图（PDF+PNG）

Step 6:  细胞类型注释     06_annotation.R
         FindAllMarkers（Wilcoxon），内置/自定义标记基因库
         输出注释 UMAP、Dot Plot、markers CSV

Step 7:  差异表达分析     07_deg.R
         按组（疾病 vs 对照）差异分析，对标 all_markers_wilcox.csv
         输出差异基因 CSV、火山图

Step 8:  通路富集分析     08_enrichment.R
         clusterProfiler GO/KEGG，输出气泡图/条形图（PDF+PNG）、富集结果 CSV

Step 9:  细胞通讯分析     09_cellchat.R
         CellChat 计算通讯概率，输出网络图、热图、通路对比（PDF+PNG）、CSV

Step 10: 报告生成         10_generate_report.R + report_builder.py
         整合所有图表和 CSV，渲染 HTML 模板，上传至 OSS
```

**进度事件格式（Redis Pub/Sub）：**
```json
{
  "project_id": "xxx",
  "step": 3,
  "step_name": "标准化",
  "status": "running",
  "progress_pct": 45,
  "message": "Running LogNormalize...",
  "timestamp": "2026-05-16T10:23:45Z"
}
```

---

### 模块 6：进度监控（Progress）

**WebSocket 端点：** `ws://api/ws/projects/{project_id}/progress`

前端展示：
- 步骤列表（✅完成 / 🔄运行中 + 百分比 / ⏳等待中 / ❌失败）
- 预计剩余时间（基于历史平均步骤耗时）
- 可展开的实时日志面板

---

### 模块 7：结果查看 & 下载（Result）

- HTML 报告内嵌于平台（独立页面展示）
- 下载选项：完整 ZIP 包 / 单独图表 / 单独数据文件

---

## 报告输出格式

对标 M202506240211 报告的 9 章节结构：

| 章节 | 内容 | 对应步骤 |
|------|------|---------|
| Section 1: 数据概述 | 样本信息、细胞数统计 | Step 1 |
| Section 2: 数据处理 | QC 前后对比、批次矫正效果 | Step 2–4 |
| Section 3: 细胞注释 | UMAP 聚类图、细胞类型分布 | Step 5–6 |
| Section 4: 差异表达 | 差异基因热图、火山图 | Step 7 |
| Section 5: 通路富集 | GO/KEGG 富集图表 | Step 8 |
| Section 6: 细胞通讯 | CellChat 网络图、通路热图 | Step 9 |
| Section 7: 讨论 | *Phase 2 预留：AI 自动生成解读文字* | — |

报告技术栈（与示例报告一致）：Bootstrap 5 + DataTables + FancyBox

---

## 三期规划

### 第一期（当前范围）
- 用户注册/登录（JWT）
- 拖拽上传（10x / h5 / h5ad）
- scRNA-seq 完整 10 步流水线（含 CellChat）
- 智能参数推荐
- 实时进度监控（WebSocket）
- HTML 报告生成与下载

### 第二期
- AI 自动解读分析结果（Claude API，填充 Discussion）
- 宏基因组 RNA-seq 分析支持
- 智能细胞类型注释（CellTypist/scType）
- 任务失败后单步重跑
- 参数模板保存 & 复用

### 第三期
- 多用户管理 & 配额控制
- ATAC-seq / 多组学支持
- SaaS 计费系统
- 分析结果跨项目对比

---

## 项目目录结构

```
生信分析/
├── docs/
│   └── superpowers/specs/
│       └── 2026-05-16-bioinfo-platform-design.md   ← 本文件
├── frontend/                    # Next.js 14
│   ├── app/
│   │   ├── auth/                # 登录/注册页
│   │   ├── dashboard/           # 项目列表
│   │   └── projects/
│   │       ├── new/             # 新建项目（上传+配置）
│   │       └── [id]/            # 进度监控 & 结果
│   ├── components/
│   │   ├── FileUpload/          # 拖拽上传
│   │   ├── ParameterForm/       # 参数配置（含推荐值）
│   │   ├── ProgressPanel/       # 实时进度
│   │   └── ReportViewer/        # 报告展示
│   └── lib/                     # API 客户端、WebSocket hook
├── backend/                     # FastAPI
│   ├── api/
│   │   ├── auth.py
│   │   ├── projects.py
│   │   ├── upload.py
│   │   └── ws.py                # WebSocket 端点
│   ├── tasks/
│   │   └── pipeline.py          # Celery 任务
│   ├── models/                  # MongoDB 数据模型（Beanie ODM）
│   └── services/
│       ├── oss.py               # 阿里云 OSS
│       └── params.py            # 智能参数推荐逻辑
├── r_scripts/                   # R 分析脚本
│   ├── 01_parse_data.R
│   ├── 02_qc_filter.R
│   ├── 03_normalize.R
│   ├── 04_batch_correct.R
│   ├── 05_clustering.R
│   ├── 06_annotation.R
│   ├── 07_deg.R
│   ├── 08_enrichment.R
│   ├── 09_cellchat.R
│   └── 10_generate_report.R
├── report_template/             # HTML 报告模板
│   ├── index.html.j2            # Jinja2 主模板
│   ├── sections/                # 各章节子模板
│   └── library/                 # Bootstrap/JS 资源
├── docker-compose.yml
├── Dockerfile.backend
├── Dockerfile.worker
└── nginx.conf
```

---

## 验证方案

1. **端到端测试**：使用 GSE136103 数据集，对比生成报告与 M202506240211 报告
   - 细胞类型数量（预期 10 类）
   - 差异基因重叠率（Jaccard index）
   - HTML 报告章节完整性

2. **模块验证**：
   - Auth：注册 → 登录 → JWT 有效期验证
   - Upload：100 MB 测试文件分片上传 → OSS 写入确认
   - 参数推荐：上传后 3 秒内返回推荐值，QC 阈值误差 <10%
   - 进度监控：10 步骤全部推送，WebSocket 前端实时刷新
   - 报告下载：ZIP 包完整性（HTML + PDF + CSV 全部存在）
