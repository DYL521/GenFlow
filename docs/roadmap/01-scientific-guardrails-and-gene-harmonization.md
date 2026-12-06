# P0 设计文档：科研防呆、跨队列基因名对齐与数据质量护栏

> **优先级**：P0（最高，直接决定分析结果的学术可发表性）
> **背景**：在 `PSVD 对照 vs 肝硬化` 10 样本真实复现中，定位到 3 类足以导致论文被拒的混杂与技术假阳性：
> 1. 不同 Cell Ranger / GTF 版本基因名不统一导致 `edgeR` 算出 `FYB`（`log2FC=+14.59`）、`CECR1`（`+12.50`）等纯技术假阳性 DEG；
> 2. 对照组（snRNA-seq）与疾病组（scRNA-seq）混跑造成免疫/肝细胞比例极度偏倚；
> 3. 重度离群样本（`C70_TST` 留存率 31.4%、中位基因 259）与同供体技术重复（`C41_CST/NST/TST`）未经预警直接进入统计检验。

---

## 1. 跨队列 Ensembl ID 基因对齐与漂移检测（Step 01）

### 1.1 问题根因
10x `features.tsv.gz` 同时包含第 1 列 **Ensembl ID**（如 `ENSG00000082074`）和第 2 列 **HGNC Symbol**（旧版 `FYB` / 新版 `FYB1`）。`Read10X()` 默认按第 2 列合并矩阵，导致跨队列合并时同一基因分裂成两行、在各自缺失的组里全为 `0`，进而在下游差异表达中产生 `|log2FC| > 10` 的假阳性。

### 1.2 技术方案
- **涉及文件**：`pipeline/r_scripts/01_parse_data.R`、`backend/models/project.py`
- **新增 Step 1 参数**：`gene_id_harmonize: bool = True`（默认开启）。
- **合并流程**：
  1. 读取每个 10x 样本的 `features.tsv.gz`（第 1 列去版本号 `sub("\\.\\d+$", "", ensembl_id)` + 第 2 列 Symbol）。
  2. 以 **Ensembl ID** 为主键构建跨样本统一基因表；若某 Ensembl ID 在不同样本中对应多个 Symbol，优先采用最新/出现频次最高或 `org.Hs.eg.db` / `org.Mm.eg.db` 的官方 Symbol 作为标准名。
  3. 仅保留**所有参与样本（或每组均存在）的共有基因交集**，或对单组独有基因打标签并记录到审计报告。
  4. 输出 `results/01_gene_harmonization.json`：
     ```json
     {
       "harmonized": true,
       "n_genes_union": 36230,
       "n_genes_common": 28412,
       "n_symbols_remapped": 412,
       "group_exclusive_genes_pct": 14.2,
       "examples": [{"ensembl": "ENSG00000082074", "from": ["FYB", "FYB1"], "to": "FYB1"}]
     }
     ```
  5. 当 `group_exclusive_genes_pct > 5%` 或某样本基因交集率 `< 70%` 时，写出 `results/01_parse_warnings.json`（`severity: "high"`）。

### 1.3 验收标准
- 使用同一批 `control` + `disease` 10 样本重跑 Step 01–08：`FYB` / `CECR1` / `KIAA1033` / `FAM46A` 等旧版符号假阳性 DEG 全部消失。
- 单元测试覆盖“同 Ensembl ID 不同 Symbol 自动合并”与“非 10x（`.h5ad`/`.rds`）无 Ensembl ID 时优雅降级并检测单组全零基因”。

---

## 2. 样本级质控离群自动预警（Step 02）

### 2.1 触发规则（`pipeline/r_scripts/02_qc_filter.R`）
在生成 `02_qc_summary.csv` 后自动运行离群样本自检，写入 `results/02_qc_warnings.json`：
- **低基因数预警（`high`）**：`median_nFeature_post < 400`（如 `C70_TST` 的 `259`）；
- **极低留存率预警（`high`）**：`pct_retained < 40%`（基于 `n_initial` 真实分母）；
- **高线粒体残留预警（`medium`）**：`median_pct_mt_post > 10%`；
- **样本细胞数严重失衡预警（`medium`）**：单一样本占全队列细胞数 `> 40%`（提示可能主导聚类与 Harmony 空间）。

### 2.2 前端联动
- 报告页执行摘要上方渲染“数据质量与方法学提示”卡片，列出具体离群样本及一键跳转至项目分组页将其设为 `exclude` 的引导。

---

## 3. 测序模态混杂检测与供体伪重复建模（Step 01 / Step 06 / Grouping）

### 3.1 snRNA-seq vs scRNA-seq 跨组混杂自检（`06_annotation.R`）
- 结合 Step 02 各组 `median_pct_mt` 与 Step 06 各组核心细胞比例（肝组织预设下：实质细胞 `Hepatocyte` vs 淋巴免疫细胞 `T_cell + NK_cell + B_cell`）：
  - 若一组满足 `Hepatocyte > 65% && 淋巴细胞 < 2% && median_pct_mt < 2%`，而另一组满足 `Hepatocyte < 35% && 淋巴细胞 > 15%`，立即写入 `06_annotation_warnings.json`（`code: "platform_modality_mismatch"`, `severity: "high"`）：
    > “检测到组间实质细胞与免疫细胞比例及线粒体含量存在极端系统性差异，疑似 snRNA-seq（单核）与 scRNA-seq（全细胞）跨模态混跑。当前组间比例检验与差异表达结果可能主要由建库技术偏倚驱动，建议核查样本来源。”

### 3.2 供体字段 `donor_id` 防伪重复
- **数据模型**：`backend/models/project.py` 的 `SampleMeta` 增加可选字段 `donor_id: Optional[str] = None`（默认回退为 `sample_id`）。
- **分组 UI（`/new`）**：允许研究者为同供体的多份技术重复填写相同 `donor_id`（例如 `C41_CST/NST/TST` 均填 `C41`）。
- **统计生效**：
  - `08_enrichment_comp.R` 的 `pseudobulk_de()` 按 `donor_id`（而非 `sample`）聚合 counts，确保 `edgeR` 自由度对应真实独立生物学供体；
  - `06_annotation.R` 的 `propeller()` 按 `donor_id` 聚合比例检验；
  - 若检测到样本名高度相似（如共用前缀 `C41_*`）但未填写 `donor_id`，在启动确认页给出温和提醒。

---

## 4. 统一预警聚合与报告警示横幅

- **后端**：`backend/api/results.py` 的 `GET /api/projects/{id}/summary` 新增 `warnings: List[AnalysisWarning]`，统一汇总 `01_parse_warnings.json`、`02_qc_warnings.json`、`06_annotation_warnings.json`。
- **前端**：`frontend/app/(app)/projects/[id]/result/page.tsx` 在执行摘要上方渲染分级预警面板（`high` 红色科研警告 / `medium` 琥珀色提示），并在离线 HTML 与 PDF 报告中完整保留，践行科研透明原则。
