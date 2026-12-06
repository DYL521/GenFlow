# P1 设计文档：统计建模深化、多组队列与多组织扩展

> **优先级**：P1（支撑 `Control vs LC vs PSVD` 等 3 组及以上临床队列与非肝组织通用研究）

---

## 1. 三组及以上临床队列全链路支持（如 `Control vs LC vs PSVD`）

### 1.1 现状与缺口
- `08_enrichment_comp.R` 已支持 `combn(all_groups, 2)` 生成全部成对比较 CSV/PNG，但前端报告页与 `06_annotation.R`、`07_cellchat.R` 仍有若干两两比较假设：
  - `06_annotation.R` 的 `propeller` 在 3+ 组时执行 ANOVA F-test，但 `06_proportion_test.csv` 列名与两组的 `PropRatio/Tstatistic` 不同，需前端自适应展示；
  - `07_cellchat.R` 多组对比图需支持按任意两两组合切换展示；
  - `DegEnrichmentSection.tsx` 需提供清晰的**比较组 Tab 切换器**（如 `LC vs Control` / `PSVD vs Control` / `PSVD vs LC`），而非把所有比较平铺成超长列表。

### 1.2 实施方案
- **R 侧**：
  - `06_annotation.R`：统一 `06_proportion_test.csv` 输出列，3+ 组时同时写出全局 ANOVA 表与每对组两两 Wilcoxon/t-test 补充表。
  - `07_cellchat.R`：为每个组输出独立通路强度摘要表 `07_cellchat_pathway_summary.csv`，支持多组热图与配受体气泡图对比。
- **前端侧**：
  - `DegEnrichmentSection.tsx` 增加比较组选择器，并在切换比较组时同步切换对应的火山图、DEG 表、GO/KEGG/GSEA 图表。

---

## 2. 差异表达与通路富集深化（Step 08）

### 2.1 协变量校正与敏感性透明
- `backend/models/project.py` 与 `08_enrichment_comp.R`：
  - 支持在样本元数据中配置可选协变量（如 `batch` / `sex` / `donor_id`），在 `edgeR::glmQLFit` 中自动构建 `~ batch + group` 设计矩阵。
  - 当样本数 `< 2/组` 触发 Wilcoxon 降级时，在 `step_08_audit.json` 与报告方法框中显式标注“已降级为单细胞 Wilcoxon（p 值可能偏乐观）”。

### 2.2 富集数据库与可读性升级
- **KEGG 基因名可读化**：当前 `08_kegg_*.csv` 的 `geneID` 列是 Entrez 数字 ID（如 `3117/3115/7124`），在 `08_enrichment_comp.R` 中调用 `clusterProfiler::setReadable(ekegg, OrgDb = orgdb, keyType = "ENTREZID")` 转为可读基因符号（`HLA-DQA1/HLA-DPB1/TNF`），大幅提升表格与导出 CSV 的直接可用性。
- **MSigDB Hallmark / Reactome 离线基因集**：在 Docker 镜像/本地缓存目录预置 `msigdbr` Hallmark（50 条经典通路）与 Reactome，作为 GO/KEGG 的强力补充（尤其适合 GSEA）。
- **自定义 DEG 目标细胞类型**：在 `/new` 与 `/progress` 的 Step 8 参数编辑器中，允许用户自由勾选任意已注释细胞类型（如 `Cholangiocyte`、`LSEC`、`T_cell`、`Fibroblast`），不再局限于 `EC` + `Macrophage`。

---

## 3. 多组织 Marker 生态与亚群插件化

- **内置组织预设完善**：
  - `liver`：已扩展至 12 类经典细胞群（含 `Cholangiocyte`, `Plasma_cell`, `Neutrophil`, `pDC`）；后续可进一步补齐 `Platelet/Megakaryocyte`（`PPBP`, `PF4`, `GP9`, `CMTM5`）避免血小板污染误归为巨噬细胞。
  - `pbmc` / `tumor` / `general`：提供经过验证的默认 Marker 库，且对非肝组织自动关闭肝专属亚群步骤（Step 9–11）或在步骤轨道中明确标记“非肝脏预设已跳过”。
- **Marker 库导入/导出**：在 `/markers` 页面支持一键导出/导入 `.json` 或标准 `.gmt` 基因集文件，方便课题组复用自有注释标准。
