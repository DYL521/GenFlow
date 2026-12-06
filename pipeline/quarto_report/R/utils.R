suppressPackageStartupMessages({
  library(knitr)
  library(DT)
  if (!requireNamespace("kableExtra", quietly = TRUE)) {
    install.packages("kableExtra", repos = "https://cran.r-project.org", quiet = TRUE)
  }
  library(jsonlite)
  library(glue)

})

`%||%` <- function(x, y) if (!is.null(x)) x else y

# ── Group helpers (multi-group aware) ─────────────────────────────────────────
# `params$groups` is a comma-separated list of every analysis group. The report
# used to assume exactly two (disease vs control); these helpers let sections
# render for an arbitrary number of groups and enumerate the control-vs-each
# comparisons the pipeline actually produced.
get_groups <- function() {
  g <- params$groups %||% ""
  g <- trimws(unlist(strsplit(g, ",")))
  g[nzchar(g)]
}
get_control_group <- function() {
  cg <- params$control_group %||% ""
  if (nzchar(cg)) return(cg)
  gs <- get_groups(); if (length(gs)) gs[1] else "Control"
}
get_disease_groups <- function() {
  ds <- setdiff(get_groups(), get_control_group())
  if (length(ds)) ds else c(params$disease_group %||% "Disease")
}

# ── Run summary (rendered at the top of the report) ──────────────────────────
# Aggregates parse_stats + audit JSONs into the "执行摘要" first-screen panel.
render_run_summary <- function() {
  results_dir <- params$results_dir
  if (is.null(results_dir) || !dir.exists(results_dir)) return(invisible(NULL))

  parse_stats <- tryCatch(fromJSON(file.path(results_dir, "parse_stats.json")),
                          error = function(e) NULL)
  total_cells   <- if (!is.null(parse_stats$total_cells))   format(as.integer(parse_stats$total_cells),   big.mark=",") else "—"
  n_samples     <- parse_stats$n_samples %||% "—"

  qc_audit  <- tryCatch(fromJSON(file.path(results_dir, "step_02_audit.json")), error = function(e) NULL)
  ann_audit <- tryCatch(fromJSON(file.path(results_dir, "step_06_audit.json")), error = function(e) NULL)
  clu_audit <- tryCatch(fromJSON(file.path(results_dir, "step_05_audit.json")), error = function(e) NULL)

  cells_after  <- if (!is.null(qc_audit$stats$cells_after))  format(as.integer(qc_audit$stats$cells_after), big.mark=",") else total_cells
  retention    <- qc_audit$stats$retention_pct %||% "—"
  n_clusters   <- clu_audit$stats$n_clusters %||% "—"
  n_cell_types <- ann_audit$stats$n_cell_types %||% "—"

  # Wall-clock sum across all step audits we can find
  duration_sec <- 0
  step_durations <- list()
  for (n in 1:12) {
    a <- tryCatch(fromJSON(file.path(results_dir, sprintf("step_%02d_audit.json", n))),
                  error = function(e) NULL)
    if (!is.null(a$duration_sec)) {
      duration_sec <- duration_sec + a$duration_sec
      step_durations[[as.character(n)]] <- list(
        name = a$step_name %||% sprintf("Step %d", n),
        duration_sec = round(a$duration_sec, 1),
        finished_at = a$finished_at
      )
    }
  }
  # duration_sec from audit JSONs comes in as numeric (R fromJSON). Coerce to
  # integer before %d so sprintf doesn't complain about float→int format.
  ds <- as.integer(round(as.numeric(duration_sec)))
  human_dur <- if (ds >= 3600) {
    sprintf("%dh %dmin", ds %/% 3600L, (ds %% 3600L) %/% 60L)
  } else if (ds >= 60) {
    sprintf("%dmin %ds", ds %/% 60L, ds %% 60L)
  } else if (ds > 0) {
    sprintf("%ds", ds)
  } else "—"

  # Latest finish date
  finish_dates <- sapply(step_durations, function(s) s$finished_at %||% "")
  finish_dates <- finish_dates[nchar(finish_dates) > 0]
  finish_date  <- if (length(finish_dates) > 0) substr(max(finish_dates), 1, 10) else as.character(Sys.Date())

  # Step timing rows for the timeline table
  step_rows <- if (length(step_durations) > 0) {
    paste(sapply(seq_along(step_durations), function(i) {
      s <- step_durations[[i]]
      sprintf('<tr><td class="step-num">%02d</td><td>%s</td><td class="step-dur">%ss</td></tr>',
              as.integer(names(step_durations)[i]), s$name, s$duration_sec)
    }), collapse = "")
  } else ""

  cat(sprintf(
'::: {#sec-run-summary}

## 执行摘要 {#sec-run-summary-h}

<div class="run-summary-grid">
<div class="run-summary-card primary">
<div class="rs-label">项目</div>
<div class="rs-value">%s</div>
<div class="rs-sub">%s</div>
</div>
<div class="run-summary-card">
<div class="rs-label">完成日期</div>
<div class="rs-value">%s</div>
<div class="rs-sub">总耗时 %s</div>
</div>
<div class="run-summary-card">
<div class="rs-label">样本数据</div>
<div class="rs-value">%s 个样本</div>
<div class="rs-sub">输入 %s 细胞 · QC 后 %s (保留 %s%%)</div>
</div>
<div class="run-summary-card">
<div class="rs-label">分析规模</div>
<div class="rs-value">%s cell types · %s clusters</div>
<div class="rs-sub">12 步流水线 · CellChat / Harmony / clusterProfiler</div>
</div>
</div>

<details class="run-timing" open>
<summary>⏱ 各步骤耗时明细</summary>
<table class="run-timing-tbl">
<thead><tr><th>步骤</th><th>名称</th><th>耗时</th></tr></thead>
<tbody>%s</tbody>
</table>
</details>

:::

',
    params$project_name %||% "GenFlow 分析",
    { gs <- get_groups(); if (length(gs)) paste(gs, collapse = " · ") else
        sprintf("%s vs %s", params$control_group %||% "Control", params$disease_group %||% "Disease") },
    finish_date, human_dur,
    n_samples, total_cells, cells_after, as.character(retention),
    as.character(n_cell_types), as.character(n_clusters),
    step_rows
  ))
}

# ── Parameter appendix ───────────────────────────────────────────────────────
# Renders the full per-step parameter table cached during method_box calls.
# Show changed values in green; defaults in muted.
render_params_appendix <- function() {
  cache <- .GlobalEnv$.GENFLOW_PARAMS_CACHE %||% list()
  if (length(cache) == 0) {
    cat("尚无可用参数信息 (流水线未运行或 audit 文件缺失).\n")
    return(invisible(NULL))
  }
  cat('## 附录 B · 参数配置 {#sec-params}\n\n')
  cat('本附录汇总流水线 12 步运行时**实际使用的参数**, 含默认值对照. 修改过的参数用绿色高亮.\n\n')
  for (key in names(cache)) {
    info <- cache[[key]]
    step_n <- info$step
    cat(sprintf("### Step %02d · %s {#sec-params-step-%02d}\n\n",
                step_n, info$step_name, step_n))
    if (is.null(info$param_df) || nrow(info$param_df) == 0) {
      cat('_本步骤无可调参数._\n\n')
    } else {
      rows <- apply(info$param_df, 1, function(r) {
        changed <- !is.null(info$defaults) &&
                   !identical(as.character(r["默认值"]), "—") &&
                   !identical(as.character(r["设定值"]), as.character(r["默认值"]))
        cls <- if (changed) ' class="param-changed"' else ""
        sprintf('<tr%s><td>%s</td><td><code>%s</code></td><td>%s</td><td>%s</td></tr>',
                cls, r["参数"], r["R变量名"], r["设定值"], r["默认值"])
      })
      cat(sprintf(
'<table class="param-table">
<thead><tr><th>参数</th><th>R 变量名</th><th>本次设定</th><th>默认值</th></tr></thead>
<tbody>%s</tbody>
</table>

', paste(rows, collapse = "\n")))
    }
    if (!is.null(info$duration_sec)) {
      cat(sprintf('<div class="method-sw">运行时间 %ds · %s</div>\n\n',
                  round(info$duration_sec), substr(info$finished_at %||% "", 1, 10)))
    }
  }
}

# ── 路径工具 ─────────────────────────────────────────────────────────────────

fig_path  <- function(name) {
  # render.py copies figures into <render-cwd>/figures, and Quarto/knitr render
  # with cwd = the document dir. Prefer that relative path so embed-resources
  # base64-inlines the image (an absolute /tmp/... path is left as a dead link
  # and dropped after the temp dir is cleaned up). Fall back to the absolute
  # figures_dir for direct renders that don't stage into a temp dir.
  rel <- file.path("figures", paste0(name, ".png"))
  if (file.exists(rel)) return(rel)
  file.path(params$figures_dir, paste0(name, ".png"))
}
tbl_path  <- function(name) file.path(params$tables_dir,  paste0(name, ".csv"))

# ── 判断输出格式 ──────────────────────────────────────────────────────────────

is_pdf_output <- function() {
  # knitr::pandoc_to() returns the pandoc output format when knitting
  fmt <- tryCatch(knitr::pandoc_to(), error = function(e) NULL)
  if (is.null(fmt)) fmt <- knitr::opts_knit$get("rmarkdown.pandoc.to")
  if (is.null(fmt)) fmt <- Sys.getenv("QUARTO_DOCUMENT_OUTPUT_FORMAT", "")
  !is.null(fmt) && nchar(fmt) > 0 && fmt %in% c("typst", "latex", "pdf", "beamer", "context")
}

# R steps write `<name>_skipped.json` to results/ when they intentionally
# skip an output. Read the `reason` field to surface the actual cause in
# the rendered report instead of a generic "未生成".
read_skip_reason <- function(name) {
  if (is.null(params$results_dir)) return(NULL)
  skip_p <- file.path(params$results_dir, paste0(name, "_skipped.json"))
  if (!file.exists(skip_p)) return(NULL)
  data <- tryCatch(fromJSON(skip_p), error = function(e) NULL)
  if (is.null(data) || is.null(data$reason)) return(NULL)
  data$reason
}

# ── 图片（内嵌 base64，embed-resources 自动处理） ────────────────────────────

fig <- function(name, caption = NULL, width = "100%", height = NULL,
                id = NULL, stats = NULL) {
  p <- fig_path(name)
  if (!file.exists(p)) {
    # Look for a sibling `<name>_skipped.json` in results/ — the R steps
    # write one when they intentionally skip a figure (e.g. KEGG returned
    # 0 significant terms, or LSEC pool too small). Surfacing the actual
    # reason in the report makes "未生成" mean something.
    reason <- read_skip_reason(name)
    msg <- if (!is.null(reason)) reason else "数据不足或对应步骤未运行"
    # Return asis_output rather than cat(): the fig() chunks don't set
    # `#| output: asis`, so a bare cat() is captured as stdout and shown as
    # literal text. asis_output() emits as-is regardless of the chunk option.
    if (is_pdf_output()) {
      return(knitr::asis_output(sprintf("\n> **图表未生成**: %s — %s\n\n", name, msg)))
    }
    return(knitr::asis_output(sprintf('<div class="fig-missing">📊 %s — %s</div>\n', name, msg)))
  }

  # Append stats note (e.g. "n=720 cells · Wilcoxon · BH p<0.05") to caption.
  # Publication convention: this goes in italics at the end of the caption.
  if (!is.null(caption) && !is.null(stats) && nzchar(stats)) {
    caption <- sprintf("%s _(%s)_", caption, stats)
  }

  # Quarto cross-reference: emit `![cap](path){#fig-id width=...}` so the
  # report auto-numbers ("Figure 3") and other text can do `@fig-id`.
  # If no explicit id passed, derive from name (e.g. 06_umap → fig-06-umap).
  fig_id <- if (!is.null(id)) id else paste0("fig-", gsub("[^a-zA-Z0-9]+", "-", name))
  if (!is_pdf_output()) {
    cap_str <- if (is.null(caption)) "" else caption
    # asis_output (not cat): the calling fig() chunks lack `#| output: asis`,
    # so cat() output is captured as literal stdout and rendered inside a
    # <pre><code> block instead of as an <img>. Returning asis_output makes
    # Quarto interpret the `![](path)` markdown and (with embed-resources)
    # base64-inline the figure, so the HTML is genuinely self-contained.
    fig_md <- sprintf('![%s](%s){#%s width=%s}', cap_str, p, fig_id, width)
    if (grepl("px$", width)) {
      return(knitr::asis_output(sprintf('\n::: {.wide-figure}\n%s\n:::\n\n', fig_md)))
    }
    return(knitr::asis_output(sprintf('\n%s\n\n', fig_md)))
  } else {
    # PDF/Typst path — knitr::include_graphics is more reliable.
    opts <- list(out.width = width)
    if (!is.null(height)) opts$out.height <- height
    if (!is.null(caption)) opts$fig.cap <- caption
    old <- knitr::opts_chunk$get(names(opts))
    knitr::opts_chunk$set(opts)
    on.exit(knitr::opts_chunk$set(old))
    knitr::include_graphics(p)
  }
}

# ── 并排两图（col-md-6 布局） ────────────────────────────────────────────────

fig2 <- function(left_name, right_name, left_cap = NULL, right_cap = NULL) {
  cat('::: {layout-ncol=2}\n')
  fig(left_name,  caption = left_cap,  width = "100%")
  fig(right_name, caption = right_cap, width = "100%")
  cat(':::\n')
}

# ── CSV 表格（HTML: DT 交互；PDF: kable 静态） ───────────────────────────────

tbl <- function(name, caption = NULL, page_len = 15, max_rows_pdf = 50,
                id = NULL, stats = NULL, ...) {
  p <- tbl_path(name)
  if (!file.exists(p)) {
    reason <- read_skip_reason(name)
    msg <- if (!is.null(reason)) reason else "对应步骤未运行"
    # asis_output, not cat(): these tbl() chunks don't set `#| output: asis`, so
    # a bare cat() of HTML is captured as literal stdout and Quarto escapes it —
    # the tag then shows as visible text instead of rendering.
    if (is_pdf_output()) {
      return(knitr::asis_output(sprintf("\n> **表格未生成**: %s — %s\n\n", name, msg)))
    }
    return(knitr::asis_output(sprintf('<div class="fig-missing">📋 %s — %s</div>\n', name, msg)))
  }
  df <- tryCatch(read.csv(p, check.names = FALSE), error = function(e) NULL)
  if (is.null(df) || nrow(df) == 0) {
    reason <- read_skip_reason(name)
    msg <- if (!is.null(reason)) reason else "无标志基因通过显著性阈值"
    if (is_pdf_output()) return(knitr::asis_output(sprintf("\n> **表格为空**: %s\n\n", msg)))
    return(knitr::asis_output(sprintf('<div class="fig-missing">📋 表格为空 — %s</div>\n', msg)))
  }
  # Stats footnote on caption (same convention as fig()).
  if (!is.null(caption) && !is.null(stats) && nzchar(stats)) {
    caption <- sprintf("%s _(%s)_", caption, stats)
  }
  # Cross-ref id (Quarto: tbl- prefix required for `@tbl-xxx` to resolve).
  tbl_id <- if (!is.null(id)) id else paste0("tbl-", gsub("[^a-zA-Z0-9]+", "-", name))
  if (is_pdf_output()) {
    df_show <- head(df, max_rows_pdf)
    # Keep PDF tables readable: drop verbose intermediate columns and wrap long
    # description/gene lists so Typst tables don't overflow the page.
    pdf_cols <- intersect(
      c("ID", "Description", "GeneRatio", "p.adjust", "geneID", "Count"),
      names(df_show)
    )
    if (length(pdf_cols) >= 3) {
      df_show <- df_show[, pdf_cols, drop = FALSE]
    }
    names(df_show) <- sapply(names(df_show), function(n) switch(n,
      "p.adjust" = "p_adj",
      "GeneRatio" = "GR",
      "geneID" = "genes",
      n
    ))
    # Shorten long geneID strings for the PDF page width.
    if ("genes" %in% names(df_show) && is.character(df_show$genes)) {
      df_show$genes <- sapply(df_show$genes, function(x) {
        if (nchar(x) <= 28) x else paste0(substr(x, 1, 25), "...")
      })
    }
    if (knitr::pandoc_to() == "typst") {
      if (!is.null(caption) && nzchar(caption)) {
        cat(sprintf("\n%s\n\n", caption))
      }
      knitr::kable(df_show, digits = 4, longtable = FALSE)
    } else {
      knitr::kable(df_show, caption = caption, format = "pipe", digits = 4)
    }
  } else {
    widget <- DT::datatable(
      df,
      caption    = caption,
      rownames   = FALSE,
      filter     = "top",
      extensions = "Buttons",
      options = list(
        dom        = "Bfrtip",
        buttons    = list("csv", "excel"),
        pageLength = page_len,
        scrollX    = TRUE,
        autoWidth  = FALSE
      ),
      ...
    )
    # Cross-ref target: an invisible id anchor next to the widget, combined via
    # tagList so htmlwidgets renders both (a bare cat() here leaked the raw
    # `<p ...>` as escaped text). The caption itself is shown by DT above, so the
    # anchor carries only the id — no duplicated text.
    if (!is.null(caption) && nzchar(caption)) {
      htmltools::tagList(
        htmltools::HTML(sprintf('<span class="tbl-anchor" id="%s"></span>', tbl_id)),
        widget
      )
    } else {
      widget
    }
  }
}

# ── 加载 stats JSON（由 Step1 输出）─────────────────────────────────────────

load_stats <- function() {
  p <- file.path(params$results_dir, "parse_stats.json")
  if (!file.exists(p)) return(list(total_cells = "N/A", n_samples = "N/A", samples = list()))
  jsonlite::fromJSON(p)
}

# ── Step catalog defaults (generated from backend/models/project.py) ──────────

load_step_defaults <- function(step_n) {
  catalog <- .GlobalEnv$.GENFLOW_STEP_DEFAULTS
  if (is.null(catalog)) {
    candidates <- c("step-defaults.json", file.path("..", "step-defaults.json"))
    found <- candidates[file.exists(candidates)]
    catalog <- if (length(found) > 0) {
      tryCatch(jsonlite::fromJSON(found[1], simplifyVector = FALSE), error = function(e) list())
    } else {
      list()
    }
    .GlobalEnv$.GENFLOW_STEP_DEFAULTS <- catalog
  }
  defs <- catalog$defaults[[as.character(step_n)]] %||% list()
  # Map R audit parameter names that differ from public backend keys, and
  # inherit project-level organism (step 1) for database / organism columns.
  step1_org <- catalog$defaults[["1"]]$organism
  if (step_n == 2) {
    if (!is.null(defs$max_mt_pct) && is.null(defs$mt_pct)) defs$mt_pct <- defs$max_mt_pct
    if (!is.null(defs$max_percent_hb) && is.null(defs$hb_pct)) defs$hb_pct <- defs$max_percent_hb
  } else if (step_n == 3) {
    if (!is.null(defs$method) && is.null(defs$norm_method)) defs$norm_method <- defs$method
    if (!is.null(defs$n_variable_features) && is.null(defs$n_hvg)) defs$n_hvg <- defs$n_variable_features
  } else if (step_n == 7 && is.null(defs$database) && !is.null(step1_org)) {
    defs$database <- step1_org
  } else if (step_n == 8 && is.null(defs$organism) && !is.null(step1_org)) {
    defs$organism <- step1_org
  }
  defs
}

format_param_value <- function(v) {
  if (is.null(v)) return("—")
  if (is.list(v)) v <- unlist(v, use.names = FALSE)
  if (length(v) == 0) return("—")
  if (length(v) > 1) return(paste(as.character(v), collapse = ", "))
  as.character(v)
}

# ── Audit JSON 读取 ───────────────────────────────────────────────────────────

read_audit <- function(step_n) {
  path <- file.path(params$results_dir,
                    sprintf("step_%02d_audit.json", step_n))
  if (!file.exists(path)) return(NULL)
  tryCatch(jsonlite::fromJSON(path, simplifyVector = FALSE),
           error = function(e) NULL)
}

# Cell types step 8 actually analysed (tissue preset / user setting). Older
# projects predate the audit field and always ran EC + Macrophage.
get_deg_cell_types <- function() {
  cts <- read_audit(8)$stats$cell_types_analysed
  if (is.null(cts)) return(c("EC", "Macrophage"))
  as.character(unlist(cts))
}

# ── 方法信息盒（每章节开头调用） ──────────────────────────────────────────────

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

  p  <- audit$params_used
  st <- audit$stats
  sw <- audit$software

  # ── 方法描述文字 ─────────────────────────────────────────────────────────
  desc_text <- if (!is.null(description)) {
    tryCatch(glue::glue(description, .envir = list2env(c(p, st, sw))),
             error = function(e) description)
  } else ""

  # ── 参数表 ───────────────────────────────────────────────────────────────
  resolved_defaults <- load_step_defaults(step_n)
  if (!is.null(default_vals)) {
    for (k in names(default_vals)) resolved_defaults[[k]] <- default_vals[[k]]
  }
  if (!is.null(param_labels) && length(p) > 0) {
    keys <- intersect(names(param_labels), names(p))
    param_df <- data.frame(
      `参数`    = param_labels[keys],
      `R变量名` = keys,
      `设定值`  = sapply(keys, function(k) format_param_value(p[[k]])),
      `默认值`  = sapply(keys, function(k) format_param_value(resolved_defaults[[k]])),
      check.names      = FALSE,
      stringsAsFactors = FALSE
    )
  } else {
    param_df <- NULL
  }

  # ── 软件版本行 ───────────────────────────────────────────────────────────
  # We emit this inside a raw HTML <div>, so pandoc won't process markdown.
  # Use <strong> directly for HTML output; the PDF branch keeps markdown.
  sw_text_html <- paste(sapply(names(sw), function(k) sprintf("<strong>%s</strong> %s", k, sw[[k]])),
                        collapse = " · ")
  sw_text_md   <- paste(sapply(names(sw), function(k) sprintf("**%s** %s", k, sw[[k]])),
                        collapse = " · ")
  if (!is.null(audit$duration_sec)) {
    sw_text_html <- paste0(sw_text_html, sprintf(" · 运行时间 %ds", round(audit$duration_sec)))
    sw_text_md   <- paste0(sw_text_md,   sprintf(" · 运行时间 %ds", round(audit$duration_sec)))
  }
  if (!is.null(audit$finished_at)) {
    sw_text_html <- paste0(sw_text_html, " · ", substr(audit$finished_at, 1, 10))
    sw_text_md   <- paste0(sw_text_md,   " · ", substr(audit$finished_at, 1, 10))
  }
  # Legacy alias used by the PDF branch below.
  sw_text <- sw_text_md

  # ── 统计卡 ───────────────────────────────────────────────────────────────
  # Same no-indent rule applies here — these strings get spliced into
  # method_box's outer sprintf and any 4-space indent will be parsed as a
  # markdown code block.
  stat_cards <- ""
  if (!is.null(st$cells_before) && !is.null(st$cells_after)) {
    fmt_n <- function(n) format(as.integer(n), big.mark = ",")
    stat_cards <- sprintf(
'<div class="method-stat-cards">
<div class="method-stat"><div class="val">%s</div><div class="lbl">过滤前细胞数</div></div>
<div class="method-stat"><div class="val">%s</div><div class="lbl">过滤后细胞数</div></div>
<div class="method-stat"><div class="val">%s%%</div><div class="lbl">保留率</div></div>
</div>',
      fmt_n(st$cells_before), fmt_n(st$cells_after),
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
  } else if (!is.null(st$n_subtypes)) {
    stat_cards <- sprintf(
'<div class="method-stat-cards">
<div class="method-stat"><div class="val">%d</div><div class="lbl">亚群数</div></div>
</div>',
      as.integer(st$n_subtypes)
    )
  }

  # ── 渲染 ─────────────────────────────────────────────────────────────────
  if (is_pdf_output()) {
    cat(sprintf("\n::: {.callout-note collapse=\"false\" title=\"🔬 Step %d 分析方法\"}\n", step_n))
    if (nchar(desc_text) > 0) cat(desc_text, "\n\n")
    if (!is.null(param_df)) print(knitr::kable(param_df, format = "pipe"))
    cat(sprintf("\n*%s*\n:::\n\n", sw_text))
  } else {
    tbl_html <- if (!is.null(param_df)) {
      rows <- apply(param_df, 1, function(r) {
        changed <- length(resolved_defaults) > 0 &&
                   !identical(as.character(r["默认值"]), "—") &&
                   !identical(as.character(r["设定值"]), as.character(r["默认值"]))
        cls <- if (changed) ' class="param-changed"' else ""
        sprintf('<tr%s><td>%s</td><td><code>%s</code></td><td>%s</td><td>%s</td></tr>',
                cls, r["参数"], r["R变量名"], r["设定值"], r["默认值"])
      })
      sprintf(
'<table class="param-table"><thead><tr>
<th>参数</th><th>R变量名</th><th>设定值</th><th>默认值</th>
</tr></thead><tbody>%s</tbody></table>', paste(rows, collapse = ""))
    } else ""

    # Critical: keep ALL leading whitespace at 0 columns. Pandoc treats any
    # line indented by ≥4 spaces as a code block, which is what was wrapping
    # the entire method_box in <pre><code> and breaking Quarto's section
    # parser (TOC then stopped at the first section containing one).
    #
    # method_box now shows only: description (1-2 lines) + key stat cards +
    # software/timing footer. The full parameter table moved to the dedicated
    # appendix (`100_parameters.qmd`) so per-step boxes stay scannable and
    # users can compare all params side-by-side when audit-tracing.
    param_link <- sprintf(
      '<a class="method-params-link" href="#sec-params-step-%02d">查看本步骤完整参数 →</a>',
      step_n
    )
    cat(sprintf(
'<details class="method-box" open>
<summary>🔬 Step %d 分析方法</summary>
<div class="method-box-body">
%s
%s
<div class="method-sw">%s · %s</div>
</div>
</details>

',
      step_n,
      if (nchar(desc_text) > 0) sprintf('<p class="method-desc">%s</p>', desc_text) else "",
      stat_cards,
      sw_text_html,
      param_link
    ))
    # Cache the full param table for the appendix to render later.
    # Keyed by step_n so multiple method_box() calls for the same step
    # (e.g. step 8 referenced from both DEG and enrichment chapters)
    # collapse to a single appendix entry instead of producing a
    # duplicate-anchor warning.
    cache_key <- sprintf("step%02d", step_n)
    cache <- .GlobalEnv$.GENFLOW_PARAMS_CACHE %||% list()
    cache[[cache_key]] <- list(
      step = step_n,
      step_name = audit$step_name %||% sprintf("Step %d", step_n),
      param_df = param_df,
      defaults = if (length(resolved_defaults) > 0) resolved_defaults else NULL,
      software = sw,
      duration_sec = audit$duration_sec,
      finished_at = audit$finished_at
    )
    .GlobalEnv$.GENFLOW_PARAMS_CACHE <- cache
  }
}
