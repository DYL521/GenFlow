# 项目创建与分析流程架构

> 对应当前主分支实现（`/new` → `/new/review` → `/projects/[id]/progress` → `/projects/[id]/annotation` → `/projects/[id]/result`）

## 1. 全流程总览

```mermaid
flowchart LR
  A["/new\n单画布 4 段配置"] --> B["/new/review\n启动前核验与确认"]
  B --> C["/projects/:id/progress\nStep 1–6 实时进度与日志"]
  C --> D["/projects/:id/annotation\n人工注释审核门禁"]
  D --> E["/projects/:id/progress\nStep 7–12 下游分析与报告"]
  E --> F["/projects/:id/result\n交互式报告、CSV/SVG 与离线导出"]
```

## 2. 新建项目与数据上传（`/new`）

页面采用单画布 4 段式结构，右侧配有固定“运行预览”与预计耗时估算，同时支持“教学模式”展开参数说明：

1. **01 项目**：填写项目名称、研究描述并选择组织预设（`liver` / `pbmc` / `general`，决定内置 Marker 与亚群分支）。
2. **02 样本**：
   - 支持标准 **10x Genomics 三件套**（`barcodes.tsv.gz`、`features.tsv.gz`、`matrix.mtx.gz`，含目录分组与前缀识别）及单文件矩阵（`.h5` / `.h5ad` / `.rds`）。
   - 前端上传前校验（Preflight）会拒绝缺失、重复或混合类型的异常三件套；上传走受签名保护的三段式链路：`POST /api/upload/presign` → `PUT /api/upload/local`（或 OSS 预签名直传）→ `POST /api/upload/complete`（MongoDB 原子 upsert，支持多样本并发上传）。
   - 上传中断与未完成配置按当前账号与项目隔离保存在 `localStorage`，刷新后可断点恢复。
3. **03 分组**：为每个样本指定实验分组（对照组 / 疾病组 / 多组或 `exclude` 排除），排除样本不参与分析且与启动确认统计一致。
4. **04 参数**：12 步参数目录由后端单一事实源 `backend/models/project.py` 自动导出至 `frontend/lib/generated/step-catalog.json` 与 `pipeline/quarto_report/step-defaults.json`，启动前校验数值范围及质控上下限关系。

## 3. 运行监控与实时日志（`/projects/[id]/progress`）

- 触发 `POST /api/projects/{id}/runs` 后，Prefect Worker 按步骤调度 `pipeline/r_scripts/01`–`12`。
- 通过带 JWT + 所有权校验的 WebSocket（`/ws/projects/{id}/progress`）实时推送步骤进度百分比与 R 脚本 stdout/stderr 日志流，断线重连后自动通过 `GET /api/projects/{id}/steps/{n}/log?from_offset=` 补帧（单次轮询限 `2 MiB`，完整下载走流式 `FileResponse`）。
- 支持安全终止当前运行、从任意步骤修改参数后重跑并自动将下游标记为 `stale`；运行期间工作台删除与 `/markers` 编辑均自动锁定。

## 4. 注释审核门禁（`/projects/[id]/annotation`）

- Step 6 完成后流水线自动暂停于 `awaiting_review`，防止在低置信度自动注释上盲跑下游分析。
- 研究者可结合 UMAP、可缩放的 Marker DotPlot 弹窗、每簇置信度与 Top Markers，对任意簇执行重命名（含高频快捷 chip）、合并或剔除；草稿同步至云端 `PUT /api/projects/{id}/drafts/annotation`。
- 点击确认后提交 `POST /api/projects/{id}/annotation/confirm` 并启动 `06b_apply_overrides.R` → Step 7–12；页面状态随项目实时切换为“下游分析运行中”或“注释已确认”，防止重复提交。

## 5. 交互式科研报告（`/projects/[id]/result`）

- 所有指标直接聚合自运行审计文件（`step_00_audit.json`–`step_12_audit.json`）与真实结果表，无演示回退数据。
- 支持受保护图件的 Token 隔离缓存、大图缩放弹窗（适应窗口 / 原始尺寸 / 下载原图）、数据表防抖检索与一键 `下载 CSV`、交互式 ECharts 图表编辑与一键 `导出 SVG`，以及打印 PDF 预加载和离线 HTML + 完整表格 ZIP 打包导出。
