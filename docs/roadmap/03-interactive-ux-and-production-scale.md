# P2–P3 设计文档：专业交互探索、投稿级导出与生产云原生能力

> **优先级**：P2（科研交互与投稿效率） → P3（大规模云原生生产部署）

---

## 1. 交互式单细胞基因表达在线查询（P2）

### 1.1 痛点
目前研究者想查某个未出现在内置 DotPlot 中的感兴趣基因（如 `TGFB1`、`PLVAP`、`MARCO`、`CXCL10`），必须下载 `.rds` 回本地 RStudio 画图。

### 1.2 轻量化架构方案
- **Step 06 产物补充**：在 `06_annotation.R`（及 `06b_apply_overrides.R`）末尾额外导出一个极轻量的索引目录 `results/expr_index/`：
  - `umap_meta.parquet`（每细胞的 `umap_1`, `umap_2`, `cell_type`, `group`, `sample`，8 万细胞仅约 2 MB）；
  - `gene_stats.parquet`（每基因 × 每细胞类型 × 每组的平均表达量与表达比例，支持毫秒级 DotPlot/小提琴统计）；
  - 或通过后端 `GET /api/projects/{id}/genes/query?genes=PECAM1,VWF` 按需切片读取稀疏矩阵。
- **前端体验**：在 `/result` 新增“基因表达探索”交互卡片，输入任意 1–10 个基因，秒级渲染 FeaturePlot / 分组 DotPlot 并支持一键 `导出 SVG`。

---

## 2. 投稿级导出与自动论文 Methods 生成（P2）

### 2.1 一键生成中/英双语论文 Methods 段落
- 基于 `step_01_audit.json`–`step_12_audit.json` 中记录的真实软件版本（R、Seurat、scDblFinder、decontX、Harmony、CellChat、clusterProfiler、edgeR）与实际运行参数（阈值、随机种子、供体数、细胞留存率），自动拼装可直接粘贴到论文 *Materials & Methods* 的规范文本，支持一键复制与随离线包导出。

### 2.2 投稿级矢量图与完整复现归档包
- **图件批量导出**：R 脚本在 `save_plot()` 中增加可选 `export_pdf: true`（或按需由报告页触发打包），为关键主图同步输出矢量 `.pdf` / 高分 300 DPI `.png`。
- **可复现归档清单（`manifest.json` 增强）**：在 `result.zip` 中记录输入文件 SHA-256 校验和、Worker 镜像 Digest、全套 `step_XX_audit.json`、注释覆盖记录与预警摘要，满足 *Nature* / *Cell* / *Hepatology* 等期刊的数据与代码可复现审稿要求。

---

## 3. 生产云原生闭环（P3）

### 3.1 对象存储（OSS / S3）全链路闭环
- 当前 `backend/api/results.py`、`steps.py`、`annotation.py` 在配置 OSS 时有 9 处返回 `501 Not Implemented`。
- 统一抽象 `backend/services/storage.py`（`LocalStorage` / `OssStorage` 双后端实现）：
  - 图件、日志、报告、CSV 表格通过后端鉴权后签发短时效（60s）预签名 URL 或流式代理读取，彻底移除所有 `501` 存根，使 Kubernetes + OSS 多副本无状态部署完整可用。

### 3.2 R 基础镜像可复现锁版本与构建加速
- 在 `docker/r-base.Dockerfile` 中：
  - 使用 Posit Public Package Manager（或清华镜像日期快照）锁定 CRAN/Bioconductor 包版本；
  - 将 GitHub 安装的 `CellChat` 等包锁定到具体 Commit SHA（避免上游 main 变动破坏构建）。

### 3.3 多用户配额与任务调度治理
- 在 `/api/upload/presign` 与 `/api/projects/{id}/runs` 前置校验用户磁盘配额（`user.quota_gb` vs 实际占用 `used_bytes`）与单用户并发任务数上限，防止单一大队列耗尽集群磁盘或内存。
- 为 Prefect Worker 增加按队列大小自动分档（中小队列 `<50k` 细胞 vs 超大队列 `>150k` 细胞）的内存/线程调度策略，避免多任务并行时 OpenBLAS 线程过载。
