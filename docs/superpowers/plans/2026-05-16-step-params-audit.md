# Step Params & Audit Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 为每个流水线步骤提供独立的参数配置面板（手风琴+双滑块），并在每步运行后写入 audit JSON，供 Quarto 报告渲染"方法 & 参数"信息盒。

**Architecture:** 三层联动——① 前端 `StepParamAccordion` 读写各步 `step.params`（DB 中已有 per-step 字段）；② 每个 R 脚本运行后调用 `write_audit()` 写 `step_NN_audit.json` 到 results 目录；③ Quarto `method_box()` 函数读取 audit JSON，在每章节开头渲染参数表 + 统计卡 + 版本信息。

**Tech Stack:** Next.js 14 / TypeScript / Ant Design 5 (Collapse + Slider)；R 4.5+ / jsonlite；Quarto 1.6 / glue / knitr

---

## 文件清单

### 新建
| 文件 | 职责 |
|------|------|
| `frontend/components/StepParamAccordion.tsx` | 手风琴容器，驱动各步 Panel |
| `frontend/components/StepParamAccordion.module.css` | 徽章、色带样式 |
| `r_scripts/utils/audit.R` | `write_audit()` 工具函数 |

### 修改
| 文件 | 改动 |
|------|------|
| `frontend/app/projects/new/page.tsx` | Step 2 换用 `StepParamAccordion`，提交前调用 `updateStepParams` |
| `r_scripts/02_qc_filter.R` | 末尾调用 `write_audit()` |
| `r_scripts/03_normalize.R` | 同上 |
| `r_scripts/04_batch_correct.R` | 同上 |
| `r_scripts/05_clustering.R` | 同上 |
| `r_scripts/06_annotation.R` | 同上 |
| `r_scripts/07_cellchat.R` | 同上 |
| `r_scripts/08_enrichment_comp.R` | 同上 |
| `r_scripts/09_ec_subtype.R` | 同上 |
| `r_scripts/10_lsec_subtype.R` | 同上 |
| `r_scripts/11_mac_subtype.R` | 同上 |
| `quarto_report/R/utils.R` | 新增 `read_audit()` / `method_box()` |
| `quarto_report/genflow.scss` | method-box 样式 |
| `quarto_report/sections/02_qc.qmd` | 节首调用 `method_box(2, ...)` |
| `quarto_report/sections/03_annotation.qmd` | 同上（step 6） |
| `quarto_report/sections/04_deg.qmd` | 同上（step 8） |
| `quarto_report/sections/05_enrichment.qmd` | 同上（step 8） |
| `quarto_report/sections/06_cellchat.qmd` | 同上（step 7） |
| `quarto_report/sections/07_ec_subtype.qmd` | 同上（step 9） |
| `quarto_report/sections/08_lsec_subtype.qmd` | 同上（step 10） |
| `quarto_report/sections/09_mac_subtype.qmd` | 同上（step 11） |

---

## Task 1：新建分支

**Files:** (git only)

- [ ] **Step 1: 从 main 新建分支**

```bash
cd /Users/dyl/my/生信分析
git checkout main
git pull origin main
git checkout -b feature/step-params-audit
```

- [ ] **Step 2: 确认分支**

```bash
git branch
```

Expected: `* feature/step-params-audit`

---

## Task 2：R audit 工具函数

**Files:**
- Create: `r_scripts/utils/audit.R`

- [ ] **Step 1: 创建 audit.R**

```r
# r_scripts/utils/audit.R
# write_audit() — 在每个 R 步骤末尾调用，记录实际参数、统计数、软件版本

suppressPackageStartupMessages(library(jsonlite))

write_audit <- function(pid, step, step_name, params_used, stats,
                        started_at = NULL, extra_pkgs = character(0)) {
  finished_at <- Sys.time()
  if (is.null(started_at)) started_at <- finished_at

  sw <- list(
    R       = paste(R.version$major, R.version$minor, sep = "."),
    Seurat  = tryCatch(as.character(packageVersion("Seurat")),  error = function(e) NA_character_),
    harmony = tryCatch(as.character(packageVersion("harmony")), error = function(e) NA_character_)
  )
  for (pkg in extra_pkgs) {
    sw[[pkg]] <- tryCatch(as.character(packageVersion(pkg)), error = function(e) NA_character_)
  }
  sw <- sw[!is.na(sw)]   # drop packages that aren't installed

  audit <- list(
    step         = step,
    step_name    = step_name,
    started_at   = format(started_at,  "%Y-%m-%dT%H:%M:%SZ", tz = "UTC"),
    finished_at  = format(finished_at, "%Y-%m-%dT%H:%M:%SZ", tz = "UTC"),
    duration_sec = round(as.numeric(difftime(finished_at, started_at, units = "secs")), 1),
    params_used  = params_used,
    stats        = stats,
    software     = sw
  )

  local_root <- Sys.getenv("LOCAL_STORAGE_ROOT", unset = "/data/analysis")
  out_dir    <- file.path(local_root, "projects", pid, "results")
  dir.create(out_dir, showWarnings = FALSE, recursive = TRUE)
  out_path   <- file.path(out_dir, sprintf("step_%02d_audit.json", step))

  write(toJSON(audit, auto_unbox = TRUE, pretty = TRUE, na = "null"), out_path)
  invisible(out_path)
}
```

- [ ] **Step 2: 验证语法**

```bash
cd /Users/dyl/my/生信分析
Rscript -e "source('r_scripts/utils/audit.R'); cat('audit.R OK\n')"
```

Expected: `audit.R OK`

- [ ] **Step 3: Commit**

```bash
git add r_scripts/utils/audit.R
git commit -m "feat: add write_audit() utility for per-step audit JSON"
```

---

## Task 3：R 脚本写入 audit（Step 2 示范，3–11 同模式）

**Files:**
- Modify: `r_scripts/02_qc_filter.R`
- Modify: `r_scripts/03_normalize.R`
- Modify: `r_scripts/04_batch_correct.R`
- Modify: `r_scripts/05_clustering.R`
- Modify: `r_scripts/06_annotation.R`
- Modify: `r_scripts/07_cellchat.R`
- Modify: `r_scripts/08_enrichment_comp.R`
- Modify: `r_scripts/09_ec_subtype.R`
- Modify: `r_scripts/10_lsec_subtype.R`
- Modify: `r_scripts/11_mac_subtype.R`

### 02_qc_filter.R

- [ ] **Step 1: 在 source 行末尾增加 audit.R 引用，并记录开始时间**

在文件顶部 `source("utils/oss_io.R")` 后插入：

```r
source("utils/audit.R")
STEP_START <- Sys.time()
```

- [ ] **Step 2: 在 log_done() 之前写 audit**

找到 `log_done(STEP, STEP_NAME, ...)` 这行，在它**之前**插入：

```r
  write_audit(pid, STEP, STEP_NAME,
    params_used = list(
      min_genes     = params$min_genes,
      max_genes     = params$max_genes,
      mt_pct        = params$mt_pct,
      doubletfinder = isTRUE(params$doubletfinder)
    ),
    stats = list(
      cells_before   = n_before,
      cells_after    = n_after,
      retention_pct  = round(n_after / n_before * 100, 1)
    ),
    started_at = STEP_START
  )
```

### 03_normalize.R

顶部加 `source("utils/audit.R"); STEP_START <- Sys.time()`

在 `log_done()` 前插入：

```r
  write_audit(pid, STEP, STEP_NAME,
    params_used = list(
      norm_method = params$norm_method,
      n_hvg       = params$n_hvg
    ),
    stats = list(
      n_hvg_selected = length(VariableFeatures(seurat)),
      norm_method    = params$norm_method
    ),
    started_at = STEP_START
  )
```

### 04_batch_correct.R

顶部加 `source("utils/audit.R"); STEP_START <- Sys.time()`

在 `log_done()` 前插入：

```r
  write_audit(pid, STEP, STEP_NAME,
    params_used = list(
      harmony_enable = params$harmony_enable,
      batch_key      = params$batch_key,
      n_pcs          = params$n_pcs
    ),
    stats = list(
      method      = if (params$harmony_enable) "harmony" else "pca",
      n_pcs_used  = params$n_pcs,
      n_batches   = length(unique(seurat@meta.data[[params$batch_key]]))
    ),
    started_at = STEP_START,
    extra_pkgs = "harmony"
  )
```

### 05_clustering.R

顶部加 `source("utils/audit.R"); STEP_START <- Sys.time()`

在 `log_done()` 前插入（`n_clusters` 和 `best_res` 在脚本中已有）：

```r
  write_audit(pid, STEP, STEP_NAME,
    params_used = list(
      n_pcs      = params$n_pcs,
      resolution = best_res
    ),
    stats = list(
      n_clusters       = nlevels(Idents(seurat)),
      resolution_used  = best_res
    ),
    started_at = STEP_START
  )
```

### 06_annotation.R

顶部加 `source("utils/audit.R"); STEP_START <- Sys.time()`

在 `log_done()` 前插入：

```r
  write_audit(pid, STEP, STEP_NAME,
    params_used = list(
      marker_source = params$marker_source %||% "builtin",
      min_pct       = params$min_pct %||% 0.25
    ),
    stats = list(
      n_cell_types = length(unique(seurat$cell_type)),
      top_types    = head(sort(table(seurat$cell_type), decreasing = TRUE), 5)
    ),
    started_at = STEP_START
  )
```

### 07_cellchat.R

顶部加 `source("utils/audit.R"); STEP_START <- Sys.time()`

在 `log_done()` 前插入（`n_interactions` 需从 CellChat 对象读取）：

```r
  n_ints <- tryCatch(
    sum(cellchat_obj@net$count > 0),
    error = function(e) NA_integer_
  )
  write_audit(pid, STEP, STEP_NAME,
    params_used = list(
      database    = params$species %||% "human",
      min_cells   = params$cellchat_min_cells %||% 10
    ),
    stats = list(
      n_interactions = n_ints,
      n_cell_groups  = length(levels(cellchat_obj@idents))
    ),
    started_at = STEP_START,
    extra_pkgs = "CellChat"
  )
```

### 08_enrichment_comp.R

顶部加 `source("utils/audit.R"); STEP_START <- Sys.time()`

在 `log_done()` 前插入：

```r
  write_audit(pid, STEP, STEP_NAME,
    params_used = list(
      organism       = params$organism %||% "human",
      pvalue_cutoff  = params$pvalue_cutoff %||% 0.05,
      qvalue_cutoff  = params$qvalue_cutoff %||% 0.2
    ),
    stats = list(
      cell_types_analysed = params$subtype_targets %||% c("EC", "Macrophage")
    ),
    started_at = STEP_START,
    extra_pkgs = c("clusterProfiler", "org.Hs.eg.db")
  )
```

### 09_ec_subtype.R / 10_lsec_subtype.R / 11_mac_subtype.R

顶部加 `source("utils/audit.R"); STEP_START <- Sys.time()`

在各脚本 `log_done()` 前插入（以 09 为例，cell_type 变量名按脚本实际定义替换）：

```r
  write_audit(pid, STEP, STEP_NAME,
    params_used = list(
      subtype_resolution = params$subtype_resolution %||% 0.3
    ),
    stats = list(
      n_subtypes    = nlevels(Idents(seurat_sub)),
      subtype_names = levels(Idents(seurat_sub))
    ),
    started_at = STEP_START
  )
```

- [ ] **Step 3: 验证 02 脚本语法**

```bash
cd /Users/dyl/my/生信分析/r_scripts
Rscript --vanilla -e "source('utils/audit.R'); source('utils/params.R'); source('utils/progress.R'); source('utils/oss_io.R'); cat('02 deps OK\n')"
```

Expected: `02 deps OK`

- [ ] **Step 4: Commit**

```bash
cd /Users/dyl/my/生信分析
git add r_scripts/
git commit -m "feat: write step_NN_audit.json after each R pipeline step"
```

---

## Task 4：Quarto method_box() 函数 + 样式

**Files:**
- Modify: `quarto_report/R/utils.R`
- Modify: `quarto_report/genflow.scss`

- [ ] **Step 1: 在 utils.R 末尾追加 read_audit() 和 method_box()**

在 `quarto_report/R/utils.R` 文件末尾追加：

```r
# ── Audit JSON 读取 ───────────────────────────────────────────────────────────

read_audit <- function(step_n) {
  path <- file.path(params$results_dir,
                    sprintf("step_%02d_audit.json", step_n))
  if (!file.exists(path)) return(NULL)
  tryCatch(jsonlite::fromJSON(path, simplifyVector = FALSE),
           error = function(e) NULL)
}

# ── 方法信息盒（每章节开头调用） ──────────────────────────────────────────────
#
# step_n     : 步骤编号（整数）
# description: 方法描述文字（glue 字符串，可引用 audit$params_used 中的变量）
# param_labels: 命名向量，将参数键名映射为中文展示名，如
#               c(min_genes="最小基因数", max_genes="最大基因数")
# default_vals: 命名向量，参数默认值，用于高亮"偏离默认"的设定值

method_box <- function(step_n, description = NULL,
                       param_labels = NULL, default_vals = NULL) {
  audit <- read_audit(step_n)
  if (is.null(audit)) {
    if (is_pdf_output()) {
      cat(sprintf("\n> **方法信息不可用**（step_%02d_audit.json 未找到）\n\n", step_n))
    } else {
      cat(sprintf('<div class="method-box-missing">方法信息不可用（Step %d audit 文件未生成）</div>\n', step_n))
    }
    return(invisible(NULL))
  }

  p   <- audit$params_used
  st  <- audit$stats
  sw  <- audit$software

  # ── 方法描述文字 ─────────────────────────────────────────────────────────
  desc_text <- if (!is.null(description)) {
    tryCatch(glue::glue(description, .envir = list2env(c(p, st, sw))),
             error = function(e) description)
  } else ""

  # ── 参数表 ───────────────────────────────────────────────────────────────
  if (!is.null(param_labels) && length(p) > 0) {
    keys <- intersect(names(param_labels), names(p))
    param_df <- data.frame(
      `参数`     = param_labels[keys],
      `R变量名`  = keys,
      `设定值`   = sapply(keys, function(k) as.character(p[[k]])),
      `默认值`   = if (!is.null(default_vals)) sapply(keys, function(k) {
                     d <- default_vals[[k]]; if (is.null(d)) "—" else as.character(d)
                   }) else rep("—", length(keys)),
      check.names = FALSE,
      stringsAsFactors = FALSE
    )
  } else {
    param_df <- NULL
  }

  # ── 软件版本行 ───────────────────────────────────────────────────────────
  sw_text <- paste(sapply(names(sw), function(k) sprintf("**%s** %s", k, sw[[k]])),
                   collapse = " · ")
  if (!is.null(audit$duration_sec)) {
    sw_text <- paste0(sw_text,
                      sprintf(" · 运行时间 %ds", round(audit$duration_sec)))
  }
  if (!is.null(audit$finished_at)) {
    sw_text <- paste0(sw_text, " · ", substr(audit$finished_at, 1, 10))
  }

  # ── 统计卡 ───────────────────────────────────────────────────────────────
  stat_cards <- ""
  if (!is.null(st$cells_before) && !is.null(st$cells_after)) {
    fmt <- function(n) format(as.integer(n), big.mark = ",")
    stat_cards <- sprintf(
      '<div class="method-stat-cards">
        <div class="method-stat"><div class="val">%s</div><div class="lbl">过滤前细胞数</div></div>
        <div class="method-stat"><div class="val">%s</div><div class="lbl">过滤后细胞数</div></div>
        <div class="method-stat"><div class="val">%s%%</div><div class="lbl">保留率</div></div>
      </div>',
      fmt(st$cells_before), fmt(st$cells_after),
      round(as.numeric(st$retention_pct), 1)
    )
  } else if (!is.null(st$n_clusters)) {
    stat_cards <- sprintf(
      '<div class="method-stat-cards">
        <div class="method-stat"><div class="val">%d</div><div class="lbl">聚类数</div></div>
        <div class="method-stat"><div class="val">%s</div><div class="lbl">分辨率</div></div>
      </div>',
      as.integer(st$n_clusters), as.character(p$resolution)
    )
  }

  # ── 渲染 ─────────────────────────────────────────────────────────────────
  if (is_pdf_output()) {
    # PDF/Typst: 纯 Markdown
    cat(sprintf("\n::: {{.callout-note collapse=\"false\" title=\"🔬 Step %d 分析方法\"}}\n", step_n))
    if (nchar(desc_text) > 0) cat(desc_text, "\n\n")
    if (!is.null(param_df)) print(knitr::kable(param_df, format = "pipe"))
    cat(sprintf("\n*%s*\n:::\n\n", sw_text))
  } else {
    # HTML: details/summary 可折叠
    tbl_html <- if (!is.null(param_df)) {
      rows <- apply(param_df, 1, function(r) {
        changed <- !is.null(default_vals) &&
                   !identical(as.character(r["设定值"]), as.character(r["默认值"]))
        cls <- if (changed) ' class="param-changed"' else ""
        sprintf('<tr%s><td>%s</td><td><code>%s</code></td><td>%s</td><td>%s</td></tr>',
                cls, r["参数"], r["R变量名"], r["设定值"], r["默认值"])
      })
      sprintf('<table class="param-table"><thead><tr>
        <th>参数</th><th>R变量名</th><th>设定值</th><th>默认值</th>
      </tr></thead><tbody>%s</tbody></table>', paste(rows, collapse = ""))
    } else ""

    cat(sprintf(
      '<details class="method-box">
        <summary>🔬 Step %d 分析方法 & 参数</summary>
        <div class="method-box-body">
          %s
          %s
          %s
          <div class="method-sw">%s</div>
        </div>
      </details>\n',
      step_n,
      if (nchar(desc_text) > 0) sprintf('<p class="method-desc">%s</p>', desc_text) else "",
      tbl_html,
      stat_cards,
      sw_text
    ))
  }
}
```

- [ ] **Step 2: 在 genflow.scss 末尾追加 method-box 样式**

```scss
/* ── Method Box ─────────────────────────────────────────────── */
details.method-box {
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  margin-bottom: 1.5rem;
  overflow: hidden;

  summary {
    background: #f0fdf9;
    padding: .6rem 1rem;
    font-weight: 600;
    color: #065f46;
    cursor: pointer;
    user-select: none;
    &:hover { background: #dcfce7; }
  }
}

.method-box-body {
  padding: 1rem;
  background: #fff;
}

.method-desc {
  font-size: .9rem;
  line-height: 1.7;
  color: #374151;
  margin-bottom: .75rem;
}

table.param-table {
  width: 100%;
  border-collapse: collapse;
  font-size: .82rem;
  margin-bottom: .75rem;

  th {
    background: #f8fafc;
    color: #64748b;
    font-weight: 600;
    padding: .35rem .75rem;
    border-bottom: 1px solid #e2e8f0;
    text-align: left;
  }
  td {
    padding: .35rem .75rem;
    border-bottom: 1px solid #f1f5f9;
    color: #374151;
    code { color: #6366f1; background: #eef2ff; padding: 1px 5px; border-radius: 3px; }
  }
  tr.param-changed td:nth-child(3) { color: #d97706; font-weight: 600; }
}

.method-stat-cards {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(100px, 1fr));
  gap: .5rem;
  margin-bottom: .75rem;

  .method-stat {
    background: #f0fdf9;
    border-radius: 6px;
    padding: .5rem;
    text-align: center;
    .val { font-size: 1.1rem; font-weight: 700; color: #065f46; }
    .lbl { font-size: .72rem; color: #9ca3af; margin-top: 2px; }
  }
}

.method-sw {
  font-size: .75rem;
  color: #6b7280;
  background: #f8fafc;
  border-radius: 4px;
  padding: .4rem .7rem;
}

.method-box-missing {
  color: #9ca3af;
  font-size: .82rem;
  font-style: italic;
  margin-bottom: 1rem;
}
```

- [ ] **Step 3: Commit**

```bash
cd /Users/dyl/my/生信分析
git add quarto_report/R/utils.R quarto_report/genflow.scss
git commit -m "feat: add method_box() and read_audit() to Quarto utils"
```

---

## Task 5：各报告章节添加 method_box 调用

**Files:**
- Modify: `quarto_report/sections/02_qc.qmd`
- Modify: `quarto_report/sections/03_annotation.qmd`
- Modify: `quarto_report/sections/04_deg.qmd`
- Modify: `quarto_report/sections/05_enrichment.qmd`
- Modify: `quarto_report/sections/06_cellchat.qmd`
- Modify: `quarto_report/sections/07_ec_subtype.qmd`
- Modify: `quarto_report/sections/08_lsec_subtype.qmd`
- Modify: `quarto_report/sections/09_mac_subtype.qmd`

在每个 `.qmd` 文件第一个代码块（章节标题之后、第一张图之前）插入 `method_box()` 调用。

- [ ] **Step 1: 02_qc.qmd — QC 方法盒**

在 `## 质量控制` 标题后、第一个 `fig()` 调用前插入：

```r
method_box(2,
  description = "使用 Seurat {sw$Seurat} 进行质量控制。基于每个细胞的检测基因数（nFeature_RNA）
和线粒体基因比例（percent.mt）进行过滤，以去除低质量细胞和可能的空液滴。
保留 nFeature_RNA ∈ [{p$min_genes}, {p$max_genes}]、线粒体比例 ≤ {p$mt_pct}% 的细胞。
过滤后保留 {format(as.integer(st$cells_after), big.mark=',')} 个细胞
（共 {format(as.integer(st$cells_before), big.mark=',')}，保留率 {st$retention_pct}%）。",
  param_labels = c(
    min_genes     = "最小基因数",
    max_genes     = "最大基因数",
    mt_pct        = "线粒体比例上限 (%)",
    doubletfinder = "双细胞检测"
  ),
  default_vals = c(min_genes = "200", max_genes = "6000",
                   mt_pct = "25", doubletfinder = "FALSE")
)
```

- [ ] **Step 2: 03_annotation.qmd — 注释方法盒（Step 6）**

```r
method_box(6,
  description = "使用 Seurat 基于标记基因进行细胞类型注释。
共识别出 {st$n_cell_types} 种细胞类型。",
  param_labels = c(
    marker_source = "标记基因来源",
    min_pct       = "最低表达比例"
  ),
  default_vals = c(marker_source = "builtin", min_pct = "0.25")
)
```

- [ ] **Step 3: 04_deg.qmd — DEG 使用注释步骤的 audit（Step 6），无单独 audit**

```r
method_box(6,
  description = "差异基因（DEG）分析基于细胞类型注释结果，比较 {params$disease_group} vs {params$control_group}。",
  param_labels = c(marker_source = "标记基因来源"),
  default_vals = c(marker_source = "builtin")
)
```

- [ ] **Step 4: 05_enrichment.qmd — 富集分析（Step 8）**

```r
method_box(8,
  description = "使用 clusterProfiler 对差异基因进行 GO 和 KEGG 通路富集分析。
物种：{p$organism}，p 值阈值：{p$pvalue_cutoff}，q 值阈值：{p$qvalue_cutoff}。",
  param_labels = c(
    organism      = "物种",
    pvalue_cutoff = "p 值阈值",
    qvalue_cutoff = "q 值阈值"
  ),
  default_vals = c(organism = "human", pvalue_cutoff = "0.05", qvalue_cutoff = "0.2")
)
```

- [ ] **Step 5: 06_cellchat.qmd — CellChat（Step 7）**

```r
method_box(7,
  description = "使用 CellChat 分析细胞间通讯网络。
数据库：{p$database}，共检测到 {st$n_interactions} 对显著相互作用，
涉及 {st$n_cell_groups} 种细胞群体。",
  param_labels = c(
    database  = "配体-受体数据库",
    min_cells = "最小细胞数"
  ),
  default_vals = c(database = "human", min_cells = "10")
)
```

- [ ] **Step 6: 07_ec_subtype.qmd（Step 9）、08_lsec_subtype.qmd（Step 10）、09_mac_subtype.qmd（Step 11）**

各文件插入对应步骤的 method_box（step_n 分别为 9、10、11）：

```r
# 07_ec_subtype.qmd
method_box(9,
  description = "对内皮细胞（EC）进行亚群分析，分辨率 {p$subtype_resolution}，
共识别 {st$n_subtypes} 个亚群：{paste(st$subtype_names, collapse='、')}。",
  param_labels = c(subtype_resolution = "聚类分辨率"),
  default_vals = c(subtype_resolution = "0.3")
)

# 08_lsec_subtype.qmd
method_box(10,
  description = "对肝窦内皮细胞（LSEC）进行亚群分析，分辨率 {p$subtype_resolution}，
共识别 {st$n_subtypes} 个亚群：{paste(st$subtype_names, collapse='、')}。",
  param_labels = c(subtype_resolution = "聚类分辨率"),
  default_vals = c(subtype_resolution = "0.3")
)

# 09_mac_subtype.qmd
method_box(11,
  description = "对巨噬细胞（Macrophage）进行亚群分析，分辨率 {p$subtype_resolution}，
共识别 {st$n_subtypes} 个亚群：{paste(st$subtype_names, collapse='、')}。",
  param_labels = c(subtype_resolution = "聚类分辨率"),
  default_vals = c(subtype_resolution = "0.3")
)
```

- [ ] **Step 7: Commit**

```bash
cd /Users/dyl/my/生信分析
git add quarto_report/sections/
git commit -m "feat: add method_box() calls to all report sections"
```

---

## Task 6：前端 StepParamAccordion 组件

**Files:**
- Create: `frontend/components/StepParamAccordion.tsx`
- Create: `frontend/components/StepParamAccordion.module.css`

- [ ] **Step 1: 创建 CSS module**

```css
/* StepParamAccordion.module.css */
.badge {
  font-size: 11px;
  padding: 2px 10px;
  border-radius: 10px;
  font-weight: 500;
}
.badgeOk     { background: rgba(0,207,170,0.12); color: #00cfaa; }
.badgeWarn   { background: rgba(245,166,35,0.15); color: #f5a623; }
.badgeError  { background: rgba(255,79,109,0.15); color: #ff4f6d; }

.warnMsg {
  font-size: 11px;
  padding: 5px 10px;
  border-radius: 4px;
  margin-top: 4px;
}
.warnMsgWarn  { background: rgba(245,166,35,0.1); color: #f5a623; border: 1px solid rgba(245,166,35,0.3); }
.warnMsgError { background: rgba(255,79,109,0.1); color: #ff4f6d; border: 1px solid rgba(255,79,109,0.3); }

.rec { font-size: 10px; color: var(--accent); background: rgba(0,207,170,0.1);
       padding: 1px 7px; border-radius: 8px; margin-left: 6px; }

.paramLabel { font-size: 12px; color: var(--text-dim); margin-bottom: 6px; display: flex; align-items: center; }
.paramValue { font-size: 12px; color: var(--accent); font-weight: 600; margin-left: auto; }

.sliderTrack {
  position: relative; height: 6px; border-radius: 3px; margin: 14px 4px 4px;
}
.sliderFill { position: absolute; height: 100%; border-radius: 3px; background: var(--accent); }

.submitBar {
  margin-top: 20px;
  padding-top: 16px;
  border-top: 1px solid var(--border);
  display: flex;
  justify-content: space-between;
  align-items: center;
}
```

- [ ] **Step 2: 创建 StepParamAccordion.tsx**

```tsx
'use client'
import { Collapse, Slider, Switch, Select, InputNumber, Form } from 'antd'
import type { CollapseProps } from 'antd'
import styles from './StepParamAccordion.module.css'

// ── 类型 ─────────────────────────────────────────────────────────────────────

export interface StepParams {
  step2: { min_genes: number; max_genes: number; mt_pct: number; doubletfinder: boolean }
  step3: { norm_method: string; n_hvg: number }
  step4: { harmony_enable: boolean; batch_key: string; n_pcs: number }
  step5: { n_pcs: number; resolution: number }
  step6: { min_pct: number }
  step7: { cellchat_enable: boolean }
  step8: { pvalue_cutoff: number; qvalue_cutoff: number }
  step9: { subtype_resolution: number }
  step10: { subtype_resolution: number }
  step11: { subtype_resolution: number }
}

export const DEFAULT_STEP_PARAMS: StepParams = {
  step2:  { min_genes: 200, max_genes: 6000, mt_pct: 25, doubletfinder: false },
  step3:  { norm_method: 'LogNormalize', n_hvg: 2000 },
  step4:  { harmony_enable: true, batch_key: 'sample', n_pcs: 30 },
  step5:  { n_pcs: 30, resolution: 0.5 },
  step6:  { min_pct: 0.25 },
  step7:  { cellchat_enable: true },
  step8:  { pvalue_cutoff: 0.05, qvalue_cutoff: 0.2 },
  step9:  { subtype_resolution: 0.3 },
  step10: { subtype_resolution: 0.3 },
  step11: { subtype_resolution: 0.3 },
}

// ── 校验 ─────────────────────────────────────────────────────────────────────

interface Issue { msg: string; level: 'warn' | 'error' }

function validateParams(p: StepParams): Record<string, Issue[]> {
  const issues: Record<string, Issue[]> = {}
  const add = (step: string, msg: string, level: 'warn' | 'error') => {
    if (!issues[step]) issues[step] = []
    issues[step].push({ msg, level })
  }
  if (p.step2.min_genes >= p.step2.max_genes)
    add('step2', `最小基因数 (${p.step2.min_genes}) 必须小于最大基因数 (${p.step2.max_genes})`, 'error')
  if (p.step2.mt_pct > 30)
    add('step2', `线粒体上限 ${p.step2.mt_pct}% 偏高，建议 ≤ 30%`, 'warn')
  if (p.step3.n_hvg > p.step2.max_genes)
    add('step3', `高变基因数 (${p.step3.n_hvg}) 超过最大基因数 (${p.step2.max_genes})`, 'warn')
  if (p.step5.n_pcs >= p.step3.n_hvg)
    add('step5', `n_pcs (${p.step5.n_pcs}) 接近或超过 n_hvg (${p.step3.n_hvg})，建议 n_pcs < n_hvg`, 'warn')
  if (p.step5.resolution > 1.2)
    add('step5', `分辨率 ${p.step5.resolution} 偏高，可能产生过多细小聚类`, 'warn')
  return issues
}

// ── 子组件：色带 label ────────────────────────────────────────────────────────

function RangeLabel({ label, min, max }: { label: string; min: number; max: number }) {
  return (
    <div className={styles.paramLabel}>
      {label}
      <span className={styles.paramValue}>{min} – {max}</span>
    </div>
  )
}

// ── 主组件 ───────────────────────────────────────────────────────────────────

interface Props {
  value: StepParams
  onChange: (p: StepParams) => void
}

export default function StepParamAccordion({ value, onChange }: Props) {
  const set = <K extends keyof StepParams>(k: K, v: StepParams[K]) =>
    onChange({ ...value, [k]: v })

  const issues = validateParams(value)
  const hasError = Object.values(issues).some(arr => arr.some(i => i.level === 'error'))
  const totalWarn = Object.values(issues).reduce((n, arr) => n + arr.filter(i => i.level === 'warn').length, 0)
  const totalError = Object.values(issues).reduce((n, arr) => n + arr.filter(i => i.level === 'error').length, 0)

  function Badge({ step }: { step: string }) {
    const arr = issues[step] ?? []
    const errs = arr.filter(i => i.level === 'error').length
    const warns = arr.filter(i => i.level === 'warn').length
    if (errs > 0) return <span className={`${styles.badge} ${styles.badgeError}`}>✗ {errs} 个错误</span>
    if (warns > 0) return <span className={`${styles.badge} ${styles.badgeWarn}`}>⚠ {warns} 个警告</span>
    return <span className={`${styles.badge} ${styles.badgeOk}`}>✓</span>
  }

  function IssueList({ step }: { step: string }) {
    return <>{(issues[step] ?? []).map((iss, i) => (
      <div key={i} className={`${styles.warnMsg} ${iss.level === 'error' ? styles.warnMsgError : styles.warnMsgWarn}`}>
        {iss.level === 'error' ? '✗' : '⚠'} {iss.msg}
      </div>
    ))}</>
  }

  const inputStyle = { width: '100%' }
  const gridStyle = { display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 16 } as const

  const items: CollapseProps['items'] = [
    // Step 1 — 无用户参数
    {
      key: 'step1',
      label: <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%' }}>
        <span>📥 Step 1 · 数据解析</span>
        <span className={`${styles.badge} ${styles.badgeOk}`}>✓ 无需配置</span>
      </div>,
      children: <p style={{ color: 'var(--text-dim)', fontSize: 13 }}>此步骤自动检测文件格式，无需额外参数。</p>,
    },

    // Step 2 — QC
    {
      key: 'step2',
      label: <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%' }}>
        <span>🔬 Step 2 · 质量控制</span><Badge step="step2" />
      </div>,
      children: (
        <Form layout="vertical">
          <Form.Item label={<RangeLabel label="基因数范围（nFeature_RNA）" min={value.step2.min_genes} max={value.step2.max_genes} />}>
            <Slider
              range
              min={100} max={20000} step={100}
              value={[value.step2.min_genes, value.step2.max_genes]}
              onChange={([mn, mx]) => set('step2', { ...value.step2, min_genes: mn, max_genes: mx })}
              tooltip={{ formatter: v => `${v} 基因` }}
            />
          </Form.Item>
          <Form.Item label={
            <div className={styles.paramLabel}>
              线粒体比例上限（mt_pct）<span className={styles.rec}>推荐 ≤ 25%</span>
              <span className={styles.paramValue}>{value.step2.mt_pct}%</span>
            </div>
          }>
            <Slider
              min={5} max={50} step={1}
              value={value.step2.mt_pct}
              onChange={v => set('step2', { ...value.step2, mt_pct: v })}
              tooltip={{ formatter: v => `${v}%` }}
              styles={{ track: { background: value.step2.mt_pct > 35 ? '#ff4f6d' : value.step2.mt_pct > 25 ? '#f5a623' : 'var(--accent)' } }}
            />
          </Form.Item>
          <Form.Item label="双细胞检测（DoubletFinder，耗时较长）">
            <Switch
              checked={value.step2.doubletfinder}
              onChange={v => set('step2', { ...value.step2, doubletfinder: v })}
              style={{ background: value.step2.doubletfinder ? 'var(--accent)' : undefined }}
            />
          </Form.Item>
          <IssueList step="step2" />
        </Form>
      ),
    },

    // Step 3 — 标准化
    {
      key: 'step3',
      label: <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%' }}>
        <span>⚖️ Step 3 · 标准化</span><Badge step="step3" />
      </div>,
      children: (
        <Form layout="vertical">
          <div style={gridStyle}>
            <Form.Item label="标准化方法">
              <Select value={value.step3.norm_method} style={inputStyle}
                onChange={v => set('step3', { ...value.step3, norm_method: v })}>
                <Select.Option value="LogNormalize">LogNormalize（推荐）</Select.Option>
                <Select.Option value="SCTransform">SCTransform</Select.Option>
              </Select>
            </Form.Item>
            <Form.Item label={<>高变基因数（n_hvg）<span className={styles.rec}>推荐 2000</span></>}>
              <InputNumber min={500} max={5000} step={500} style={inputStyle}
                value={value.step3.n_hvg}
                onChange={v => set('step3', { ...value.step3, n_hvg: v ?? 2000 })} />
            </Form.Item>
          </div>
          <IssueList step="step3" />
        </Form>
      ),
    },

    // Step 4 — 批次矫正
    {
      key: 'step4',
      label: <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%' }}>
        <span>🔄 Step 4 · 批次矫正</span><Badge step="step4" />
      </div>,
      children: (
        <Form layout="vertical">
          <Form.Item label="启用 Harmony 批次矫正">
            <Switch checked={value.step4.harmony_enable}
              onChange={v => set('step4', { ...value.step4, harmony_enable: v })}
              style={{ background: value.step4.harmony_enable ? 'var(--accent)' : undefined }} />
          </Form.Item>
          <Form.Item label={<>PCA 维数（n_pcs）<span className={styles.rec}>推荐 30</span></>}>
            <Slider min={10} max={50} step={5} value={value.step4.n_pcs}
              onChange={v => set('step4', { ...value.step4, n_pcs: v })}
              tooltip={{ formatter: v => `${v} PCs` }} />
          </Form.Item>
          <IssueList step="step4" />
        </Form>
      ),
    },

    // Step 5 — 聚类
    {
      key: 'step5',
      label: <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%' }}>
        <span>🔵 Step 5 · 降维 & 聚类</span><Badge step="step5" />
      </div>,
      children: (
        <Form layout="vertical">
          <Form.Item label={
            <div className={styles.paramLabel}>
              聚类分辨率<span className={styles.rec}>推荐 0.5</span>
              <span className={styles.paramValue}>{value.step5.resolution}</span>
            </div>
          }>
            <Slider min={0.1} max={2.0} step={0.1} value={value.step5.resolution}
              onChange={v => set('step5', { ...value.step5, resolution: v })}
              tooltip={{ formatter: v => `res=${v}` }}
              styles={{ track: { background: value.step5.resolution > 1.5 ? '#ff4f6d' : value.step5.resolution > 1.0 ? '#f5a623' : 'var(--accent)' } }} />
          </Form.Item>
          <IssueList step="step5" />
        </Form>
      ),
    },

    // Step 6 — 注释（简单）
    {
      key: 'step6',
      label: <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%' }}>
        <span>🏷️ Step 6 · 细胞类型注释</span><Badge step="step6" />
      </div>,
      children: (
        <Form layout="vertical">
          <Form.Item label={<>最低表达比例（min_pct）<span className={styles.rec}>推荐 0.25</span></>}>
            <InputNumber min={0.1} max={0.8} step={0.05} style={inputStyle}
              value={value.step6.min_pct}
              onChange={v => set('step6', { ...value.step6, min_pct: v ?? 0.25 })} />
          </Form.Item>
        </Form>
      ),
    },

    // Step 7 — CellChat
    {
      key: 'step7',
      label: <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%' }}>
        <span>📡 Step 7 · 细胞通讯分析</span><Badge step="step7" />
      </div>,
      children: (
        <Form layout="vertical">
          <Form.Item label="启用 CellChat（耗时较长）">
            <Switch checked={value.step7.cellchat_enable}
              onChange={v => set('step7', { ...value.step7, cellchat_enable: v })}
              style={{ background: value.step7.cellchat_enable ? 'var(--accent)' : undefined }} />
          </Form.Item>
        </Form>
      ),
    },

    // Step 8 — 富集
    {
      key: 'step8',
      label: <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%' }}>
        <span>🧬 Step 8 · 富集分析</span><Badge step="step8" />
      </div>,
      children: (
        <Form layout="vertical">
          <div style={gridStyle}>
            <Form.Item label={<>p 值阈值<span className={styles.rec}>推荐 0.05</span></>}>
              <InputNumber min={0.01} max={0.2} step={0.01} style={inputStyle}
                value={value.step8.pvalue_cutoff}
                onChange={v => set('step8', { ...value.step8, pvalue_cutoff: v ?? 0.05 })} />
            </Form.Item>
            <Form.Item label={<>q 值阈值<span className={styles.rec}>推荐 0.2</span></>}>
              <InputNumber min={0.01} max={0.5} step={0.05} style={inputStyle}
                value={value.step8.qvalue_cutoff}
                onChange={v => set('step8', { ...value.step8, qvalue_cutoff: v ?? 0.2 })} />
            </Form.Item>
          </div>
        </Form>
      ),
    },

    // Steps 9-11 — 亚群（共用分辨率参数）
    ...([9, 10, 11] as const).map(n => {
      const k = `step${n}` as 'step9' | 'step10' | 'step11'
      const label = n === 9 ? 'EC 亚群分析' : n === 10 ? 'LSEC 亚群分析' : 'Mac 亚群分析'
      return {
        key: k,
        label: <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%' }}>
          <span>🔬 Step {n} · {label}</span><Badge step={k} />
        </div>,
        children: (
          <Form layout="vertical">
            <Form.Item label={<>亚群聚类分辨率<span className={styles.rec}>推荐 0.3</span></>}>
              <Slider min={0.1} max={1.0} step={0.1} value={value[k].subtype_resolution}
                onChange={v => set(k, { subtype_resolution: v })}
                tooltip={{ formatter: v => `res=${v}` }} />
            </Form.Item>
          </Form>
        ),
      }
    }),

    // Step 12 — 报告，无参数
    {
      key: 'step12',
      label: <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%' }}>
        <span>📄 Step 12 · 报告生成</span>
        <span className={`${styles.badge} ${styles.badgeOk}`}>✓ 自动</span>
      </div>,
      children: <p style={{ color: 'var(--text-dim)', fontSize: 13 }}>根据以上各步骤结果自动生成 HTML + PDF 报告，无需额外配置。</p>,
    },
  ]

  return (
    <div>
      <Collapse items={items} accordion={false} defaultActiveKey={[]} />
      <div className={styles.submitBar}>
        <span style={{ fontSize: 12, color: totalError > 0 ? '#ff4f6d' : totalWarn > 0 ? '#f5a623' : 'var(--text-dim)' }}>
          {totalError > 0
            ? `✗ ${totalError} 个错误需修正后才能运行`
            : totalWarn > 0
            ? `⚠ ${totalWarn} 个警告（可以运行）`
            : '✓ 所有参数正常'}
        </span>
      </div>
    </div>
  )
}
```

- [ ] **Step 3: Commit**

```bash
cd /Users/dyl/my/生信分析
git add frontend/components/StepParamAccordion.tsx frontend/components/StepParamAccordion.module.css
git commit -m "feat: add StepParamAccordion with double-slider validation"
```

---

## Task 7：接入新项目页面

**Files:**
- Modify: `frontend/app/projects/new/page.tsx`

- [ ] **Step 1: 替换 import**

把

```tsx
import ParameterForm, { type Params } from '@/components/ParameterForm'
```

改为

```tsx
import StepParamAccordion, { DEFAULT_STEP_PARAMS, type StepParams } from '@/components/StepParamAccordion'
import { updateStepParams } from '@/lib/api'
```

- [ ] **Step 2: 替换 params state**

```tsx
// 删除：const [params, setParams] = useState<Params>(DEFAULT_PARAMS)
const [stepParams, setStepParams] = useState<StepParams>(DEFAULT_STEP_PARAMS)
```

- [ ] **Step 3: 替换 Step 2 的参数表单渲染**

把

```tsx
{step === 2 && (
  <div>
    <ParameterForm value={params} onChange={setParams} />
    ...
  </div>
)}
```

改为

```tsx
{step === 2 && (
  <div>
    <StepParamAccordion value={stepParams} onChange={setStepParams} />
    <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 40 }}>
      <Button onClick={() => setStep(1)} style={{ color: 'var(--text-dim)' }}>上一步</Button>
      <Button type="primary"
        style={{ background: 'var(--accent)', border: 'none', color: '#030d0a', fontWeight: 600 }}
        onClick={() => setStep(3)}>
        下一步
      </Button>
    </div>
  </div>
)}
```

- [ ] **Step 4: 在运行前把每步参数写入 DB**

找到提交 handler（`handleRun` 或 onClick 里调用 `runProject` 的地方），在 `runProject(projectId)` 前插入：

```tsx
// 把 stepParams 写入各步骤
const STEP_KEY_MAP: Record<string, number> = {
  step2: 2, step3: 3, step4: 4, step5: 5,
  step6: 6, step7: 7, step8: 8, step9: 9, step10: 10, step11: 11,
}
await Promise.all(
  Object.entries(STEP_KEY_MAP).map(([k, n]) =>
    updateStepParams(projectId, n, stepParams[k as keyof StepParams] as Record<string, unknown>)
  )
)
```

- [ ] **Step 5: 验证 TypeScript 编译**

```bash
cd /Users/dyl/my/生信分析/frontend
npx tsc --noEmit
```

Expected: 无报错

- [ ] **Step 6: Commit**

```bash
cd /Users/dyl/my/生信分析
git add 'frontend/app/projects/new/page.tsx'
git commit -m "feat: wire StepParamAccordion into new project wizard"
```

---

## Task 8：Docker 构建验证 & 集成测试

**Files:** (no code changes)

- [ ] **Step 1: 重建前端**

```bash
cd /Users/dyl/my/生信分析
docker compose build --no-cache frontend
docker compose up -d --force-recreate frontend
```

- [ ] **Step 2: 检查前端健康**

```bash
sleep 10 && curl -s -o /dev/null -w "%{http_code}" http://localhost/
```

Expected: `200`

- [ ] **Step 3: 访问新建项目页面确认参数面板显示正常**

浏览器打开 `http://localhost/projects/new`，走到"参数配置"步骤，确认：
- 手风琴 12 个步骤显示
- Step 2 的基因数可拖双滑块
- mt_pct 拖到 35% 时颜色变黄、出现警告文字
- Step 5 resolution 拖到 1.5 时颜色变红

- [ ] **Step 4: 验证 audit JSON（需要已有完整运行的项目）**

```bash
ls /Users/dyl/my/生信分析/data/projects/6a0811020f550e69eeb069dc/results/step_*_audit.json 2>/dev/null \
  && echo "audit files found" || echo "no audit files yet (run pipeline first)"
```

- [ ] **Step 5: 重新生成 HTML 报告验证 method_box**

```bash
PID=6a0811020f550e69eeb069dc
BASE=/Users/dyl/my/生信分析/data/projects/$PID
python3 /Users/dyl/my/生信分析/quarto_report/render.py \
  --project_id $PID --project_name "GSE136103" \
  --disease_group Disease --control_group Control \
  --figures_dir $BASE/figures --tables_dir $BASE/tables \
  --results_dir $BASE/results --output_dir $BASE/report \
  --organism human --formats html 2>&1
```

Expected: `[render.py] html 生成成功`

如果 audit JSON 存在，报告对应章节开头会有绿色的"🔬 分析方法 & 参数"折叠框；如果不存在，显示灰色"方法信息不可用"占位文字（不影响渲染）。

- [ ] **Step 6: 最终 commit & push**

```bash
cd /Users/dyl/my/生信分析
git push origin feature/step-params-audit
```

---

## 验收标准

1. 新建项目"参数配置"步骤显示 12 步手风琴
2. 基因数用双滑块，无法拖出 min > max 的状态
3. mt_pct 超 25% 变黄，超 35% 变红，header 显示警告徽章
4. 有校验错误时"下一步"仍可点（跳转到确认页），但"开始分析"前 `updateStepParams` 已保存最终值
5. 流水线运行后 `results/step_NN_audit.json` 文件存在
6. Quarto HTML 报告每章节开头有方法信息折叠框，包含参数表 + 统计卡 + 版本
7. PDF 报告同样包含方法信息（callout 格式）
