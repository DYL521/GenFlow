# GenFlow 长期演进与优化设计路线图

> **目标**：将 GenFlow 从“功能完整的 scRNA-seq 分析网站”，系统性升级为**经得起高水平期刊同行评审（Peer-Review-Resilient）的专业单细胞科研平台**。

本路线图基于 10 样本真实人肝单细胞队列（`PSVD 对照 vs 肝硬化`）从原始 10x 数据到最终报告的全链路复现与生信审稿级排查整理而成，按优先级拆分为 3 份专项设计文档，便于后续分阶段实施与验收。

---

## 路线图总览

```mermaid
flowchart LR
  P0["P0 · 科研防呆与基因对齐\n(01-scientific-guardrails)"] --> P1["P1 · 统计深度与多组扩展\n(02-analytical-depth)"]
  P1 --> P2["P2 · 交互探索与投稿导出\n(03-ux-and-production)"]
  P2 --> P3["P3 · 云原生存储与规模化\n(03-ux-and-production)"]
```

| 阶段 | 专项文档 | 核心要解决的痛点 | 当前状态 |
|---|---|---|---|
| **P0（最高优先）** | [01-scientific-guardrails-and-gene-harmonization.md](./01-scientific-guardrails-and-gene-harmonization.md) | 跨 Cell Ranger/GTF 版本基因名不统一导致假阳性 DEG（`FYB` vs `FYB1`）、snRNA vs scRNA 模态混杂、离群低质量样本（`C70_TST`）与同供体伪重复（`C41`×3） | **已合入 `main`**（PR #51） |
| **P1（核心分析）** | [02-analytical-depth-and-statistics.md](./02-analytical-depth-and-statistics.md) | 三组及以上队列 DEG 比较组切换、供体级 `donor_id` UI + `propeller` 聚合、KEGG 基因符号可读化、`Platelet` 内置标记与 Marker 库 JSON/GMT 导入导出、自定义 DEG 目标细胞群 | **主干已合入 `main`**（PR #51 / #53） |
| **P2–P3（体验与生产）** | [03-interactive-ux-and-production-scale.md](./03-interactive-ux-and-production-scale.md) | 交互式在线基因查询（`GeneExplorer` + Step 6 表达索引）、双语论文 *Materials & Methods* 自动生成、`result.zip` SHA-256 复现清单、统一 `StorageBackend`（Local + 阿里云 OSS 全链路去 501，预留 S3 接口）、单账号配额与并发治理 | **主干已合入 `main`**（PR #51 / #52 / #53） |

---

## 实施原则

1. **科研真实性第一**：任何新增自动化能力必须输出可审计的 JSON 证据（`step_XX_audit.json` / `*_warnings.json`），绝不静默丢弃数据或伪造统计值。
2. **单一事实源**：新增参数统一在 `backend/models/project.py` 定义，通过 `scripts/export_step_catalog.py` 同步至前端与 Quarto 报告。
3. **小步闭环验证**：每完成一个子模块，执行 `bash scripts/release-check.sh` 并在固定回归项目与真实队列上完成日间/深色/移动端三态验证。
