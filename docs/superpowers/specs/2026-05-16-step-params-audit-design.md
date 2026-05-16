# 设计文档：分步参数配置 & 报告审计信息盒

**日期**：2026-05-16  
**分支**：feature/step-params-audit  
**状态**：已批准，待实现

---

## 背景

现有流程存在两个问题：
1. 新建项目的参数配置是一张平铺表，12 个步骤的参数混在一起，不易定位，且无跨字段校验（如 min_genes 可设为大于 max_genes）
2. 分析报告只有图表，没有记录运行时实际使用的参数、过滤统计数、软件版本，排查问题时无法溯源

---

## 目标

1. **前端**：手风琴式逐步参数配置，每步独立折叠，带双滑块验证和 header 徽章
2. **后端/R**：每步运行后写 `step_N_audit.json`，记录实际参数、关键统计、软件版本
3. **报告**：每章节开头渲染方法信息盒（描述文字 + 参数表 + 统计卡 + 版本）

---

## 一、前端：手风琴参数面板

### 1.1 整体结构

替换 `components/ParameterForm.tsx` 中的平铺布局，改为 `StepParamAccordion` 组件。

每个手风琴 Panel 对应一个流水线步骤（Step 1–12），默认全部折叠，点击展开。

**Header 状态徽章：**

| 状态 | 样式 | 条件 |
|------|------|------|
| ✓ 正常 | 绿色小点 | 所有参数在有效范围内 |
| ⚠ N 个警告 | 黄色徽章 | 参数偏离推荐值但可运行 |
| ✗ N 个错误 | 红色徽章 | 跨字段冲突或超出硬限制，阻止运行 |

**提交栏：**  
底部固定，汇总全部步骤的错误/警告数。有错误时"开始分析"按钮 disabled；有警告时可运行，显示提示文字。

### 1.2 控件类型

| 参数类型 | 控件 | 示例 |
|---------|------|------|
| 成对上下限 | Ant Design Slider range 模式（双滑块） | min_genes / max_genes |
| 单值有界参数 | 色带滑块（绿→黄→红） + InputNumber | mt_pct, resolution |
| 布尔开关 | Switch | harmony_enable, doubletfinder |
| 枚举选项 | Select | norm_method, species |
| 多选列表 | Select multiple | subtype_targets |

**色带区间定义（示例）：**

```
mt_pct:    安全 5–25%（绿）、警告 25–35%（黄）、危险 35–50%（红）
resolution: 安全 0.2–1.0（绿）、警告 1.0–1.5（黄）、危险 1.5–2.0（红）
```

### 1.3 校验规则

**单字段：** Slider 的 min/max 属性物理限制输入，InputNumber 同步约束。

**跨字段（同步校验，onChange 触发）：**

| 规则 | 等级 |
|------|------|
| min_genes < max_genes | ERROR |
| n_hvg ≤ max_genes | WARNING |
| n_pcs < n_hvg | WARNING |
| mt_pct > 30% | WARNING |
| resolution > 1.2 | WARNING |

**跨步骤联动：**  
Step 5（降维聚类）n_pcs 的推荐值显示依赖 Step 3（标准化）的 n_hvg 值，两者联动更新推荐提示。

### 1.4 参数 JSON 结构变化

**现有（平铺）：**
```json
{
  "min_genes": 200,
  "max_genes": 6000,
  "resolution": 0.5
}
```

**新结构（按步骤嵌套）：**
```json
{
  "step2": { "min_genes": 200, "max_genes": 6000, "mt_pct": 25, "doubletfinder": false },
  "step3": { "norm_method": "LogNormalize", "n_hvg": 2000 },
  "step4": { "harmony_enable": true, "batch_key": "sample", "n_pcs": 30 },
  "step5": { "n_pcs": 30, "resolution": 0.5 },
  "step7": { "cellchat_enable": true },
  "step9": { "subtype_targets": ["EC", "LSEC", "Macrophage"] }
}
```

R 脚本 `utils/params.R` 的 `load_params()` 向下兼容：如果收到旧的平铺结构，按现有逻辑处理；新结构则按步骤键读取对应字段，合并 defaults。

---

## 二、R 脚本：运行时审计日志

每个 R 步骤运行完后，在 `$LOCAL_STORAGE_ROOT/projects/{pid}/results/` 写入：

```
step_02_audit.json
step_03_audit.json
...
step_11_audit.json
```

### audit.json 结构

```json
{
  "step": 2,
  "step_name": "质量控制",
  "started_at": "2026-05-16T14:22:01Z",
  "finished_at": "2026-05-16T14:22:44Z",
  "duration_sec": 43,
  "params_used": {
    "min_genes": 200,
    "max_genes": 6000,
    "mt_pct": 25,
    "doubletfinder": false
  },
  "stats": {
    "cells_before": 15230,
    "cells_after": 12847,
    "retention_pct": 84.4
  },
  "software": {
    "R": "4.5.2",
    "Seurat": "5.1.0",
    "BiocManager": "1.30.23"
  }
}
```

各步骤 stats 字段因步骤不同而异（见下表）：

| 步骤 | 关键 stats |
|------|-----------|
| Step 2 QC | cells_before, cells_after, retention_pct |
| Step 3 标准化 | n_hvg_selected, norm_method |
| Step 4 批次矫正 | method（harmony/none）, n_pcs |
| Step 5 聚类 | n_clusters, resolution_used |
| Step 6 注释 | n_cell_types, top_types |
| Step 7 CellChat | n_interactions, n_pathways |
| Step 8 富集 | n_go_terms, n_kegg_terms（per cell type）|
| Step 9–11 亚群 | n_subtypes, subtype_names |

写入工具函数统一放到 `r_scripts/utils/audit.R`：

```r
write_audit <- function(step, step_name, params_used, stats, started_at) {
  # 采集软件版本
  # 写 step_XX_audit.json
}
```

---

## 三、报告：方法信息盒

### 3.1 位置

每个 Quarto 章节 `.qmd` 文件的图表之前，调用 `method_box()` 函数渲染方法盒。

### 3.2 utils.R 新增函数

```r
method_box <- function(step_n, description) {
  # 读取 step_N_audit.json
  # 生成 HTML（HTML 格式）或 Markdown 表格（PDF/Typst 格式）
  # description: 手写的方法描述模板字符串，插值参数值
}
```

### 3.3 方法盒内容（以 QC 为例）

```
┌─ 🔬 分析方法 & 参数 ─────────────────────────────────┐
│                                                      │
│ 使用 Seurat 5.1.0 进行质量控制。基于每个细胞的检测    │
│ 基因数（nFeature_RNA）和线粒体基因比例（percent.mt）  │
│ 进行过滤，以去除低质量细胞和可能的空液滴。            │
│                                                      │
│ 参数表：                                             │
│  参数        R变量名      设定值   默认值             │
│  最小基因数  min_genes    200      200                │
│  最大基因数  max_genes    6000     6000               │
│  线粒体上限  mt_pct       25%      25%                │
│  双细胞检测  doubletfinder 关闭    关闭               │
│                                                      │
│ [过滤前 15,230] [过滤后 12,847] [保留率 84.4%]        │
│                                                      │
│ 🔧 R 4.5.2 · Seurat 5.1.0 · 运行 43s · 2026-05-16   │
└──────────────────────────────────────────────────────┘
```

HTML 格式默认折叠（`<details>`），PDF/Typst 格式静态展开。

### 3.4 各章节描述模板

每个步骤有一段固定的方法描述文字，关键数值通过 glue 插值替换：

```r
# Step 2
desc <- glue("使用 Seurat {audit$software$Seurat} 进行质量控制。
过滤标准：nFeature_RNA ∈ [{p$min_genes}, {p$max_genes}]，
线粒体比例 ≤ {p$mt_pct}%。
过滤后保留 {audit$stats$cells_after} 个细胞
（共 {audit$stats$cells_before}，保留率 {audit$stats$retention_pct}%）。")
```

---

## 四、新增/修改文件清单

### 前端
| 文件 | 操作 |
|------|------|
| `components/StepParamAccordion.tsx` | 新增：主手风琴容器 |
| `components/step-params/QcParams.tsx` | 新增：Step 2 参数面板 |
| `components/step-params/NormParams.tsx` | 新增：Step 3 |
| `components/step-params/BatchParams.tsx` | 新增：Step 4 |
| `components/step-params/ClusterParams.tsx` | 新增：Step 5 |
| `components/step-params/AnalysisParams.tsx` | 新增：Step 6–11 |
| `components/ParameterForm.tsx` | 保留旧组件（兼容），新流程使用 StepParamAccordion |
| `app/projects/new/page.tsx` | 修改：Step 3 使用新组件 |
| `lib/api.ts` | 修改：params 结构适配嵌套 JSON |

### R 脚本
| 文件 | 操作 |
|------|------|
| `r_scripts/utils/audit.R` | 新增：write_audit() 工具函数 |
| `r_scripts/02_qc_filter.R` | 修改：调用 write_audit() |
| `r_scripts/03_normalize.R` | 修改：调用 write_audit() |
| `r_scripts/04_batch_correct.R` | 修改：调用 write_audit() |
| `r_scripts/05_clustering.R` | 修改：调用 write_audit() |
| `r_scripts/06_annotation.R` | 修改：调用 write_audit() |
| `r_scripts/07_cellchat.R` | 修改：调用 write_audit() |
| `r_scripts/08_enrichment_comp.R` | 修改：调用 write_audit() |
| `r_scripts/09_ec_subtype.R` | 修改：调用 write_audit() |
| `r_scripts/10_lsec_subtype.R` | 修改：调用 write_audit() |
| `r_scripts/11_mac_subtype.R` | 修改：调用 write_audit() |
| `r_scripts/utils/params.R` | 修改：load_params() 兼容嵌套结构 |

### Quarto 报告
| 文件 | 操作 |
|------|------|
| `quarto_report/R/utils.R` | 修改：新增 method_box()、read_audit() |
| `quarto_report/sections/02_qc.qmd` | 修改：节首调用 method_box(2, desc) |
| `quarto_report/sections/03_annotation.qmd` | 修改：同上 |
| `quarto_report/sections/04_deg.qmd` | 修改：同上 |
| `quarto_report/sections/05_enrichment.qmd` | 修改：同上 |
| `quarto_report/sections/06_cellchat.qmd` | 修改：同上 |
| `quarto_report/sections/07_ec_subtype.qmd` | 修改：同上 |
| `quarto_report/sections/08_lsec_subtype.qmd` | 修改：同上 |
| `quarto_report/sections/09_mac_subtype.qmd` | 修改：同上 |
| `quarto_report/genflow.scss` | 修改：method_box 样式 |

---

## 五、不在本期范围

- 参数预设（Preset）保存/加载功能
- 步骤级别的单独重跑（re-run single step）
- 参数变更历史对比
