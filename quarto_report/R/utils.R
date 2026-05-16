suppressPackageStartupMessages({
  library(knitr)
  library(DT)
  if (!requireNamespace("kableExtra", quietly = TRUE)) {
    install.packages("kableExtra", repos = "https://cran.r-project.org", quiet = TRUE)
  }
  library(jsonlite)
  library(glue)

})

# ── 路径工具 ─────────────────────────────────────────────────────────────────

fig_path  <- function(name) file.path(params$figures_dir, paste0(name, ".png"))
tbl_path  <- function(name) file.path(params$tables_dir,  paste0(name, ".csv"))

# ── 判断输出格式 ──────────────────────────────────────────────────────────────

is_pdf_output <- function() {
  # knitr::pandoc_to() returns the pandoc output format when knitting
  fmt <- tryCatch(knitr::pandoc_to(), error = function(e) NULL)
  if (is.null(fmt)) fmt <- knitr::opts_knit$get("rmarkdown.pandoc.to")
  if (is.null(fmt)) fmt <- Sys.getenv("QUARTO_DOCUMENT_OUTPUT_FORMAT", "")
  !is.null(fmt) && nchar(fmt) > 0 && fmt %in% c("typst", "latex", "pdf", "beamer", "context")
}

# ── 图片（内嵌 base64，embed-resources 自动处理） ────────────────────────────

fig <- function(name, caption = NULL, width = "100%", height = NULL) {
  p <- fig_path(name)
  if (!file.exists(p)) {
    if (is_pdf_output()) {
      cat(sprintf("\n> **图表未生成**: %s（数据不足或对应步骤未运行）\n\n", name))
    } else {
      cat(sprintf(
        '<div class="fig-missing">📊 %s 未生成（数据不足或对应步骤未运行）</div>\n', name
      ))
    }
    return(invisible(NULL))
  }
  opts <- list(out.width = width)
  if (!is.null(height)) opts$out.height <- height
  if (!is.null(caption)) opts$fig.cap <- caption
  old <- knitr::opts_chunk$get(names(opts))
  knitr::opts_chunk$set(opts)
  on.exit(knitr::opts_chunk$set(old))
  knitr::include_graphics(p)
}

# ── 并排两图（col-md-6 布局） ────────────────────────────────────────────────

fig2 <- function(left_name, right_name, left_cap = NULL, right_cap = NULL) {
  cat('::: {layout-ncol=2}\n')
  fig(left_name,  caption = left_cap,  width = "100%")
  fig(right_name, caption = right_cap, width = "100%")
  cat(':::\n')
}

# ── CSV 表格（HTML: DT 交互；PDF: kable 静态） ───────────────────────────────

tbl <- function(name, caption = NULL, page_len = 15, max_rows_pdf = 50, ...) {
  p <- tbl_path(name)
  if (!file.exists(p)) {
    if (is_pdf_output()) {
      cat(sprintf("\n> **表格未生成**: %s\n\n", name))
    } else {
      cat(sprintf('<div class="fig-missing">📋 %s 未生成</div>\n', name))
    }
    return(invisible(NULL))
  }
  df <- tryCatch(read.csv(p, check.names = FALSE), error = function(e) NULL)
  if (is.null(df) || nrow(df) == 0) {
    if (is_pdf_output()) cat("\n> **表格为空**\n\n") else cat('<div class="fig-missing">📋 表格为空</div>\n')
    return(invisible(NULL))
  }
  if (is_pdf_output()) {
    df_show <- head(df, max_rows_pdf)
    knitr::kable(df_show, caption = caption, format = "pipe", digits = 4)
  } else {
    DT::datatable(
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
  }
}

# ── 加载 stats JSON（由 Step1 输出）─────────────────────────────────────────

load_stats <- function() {
  p <- file.path(params$results_dir, "parse_stats.json")
  if (!file.exists(p)) return(list(total_cells = "N/A", n_samples = "N/A", samples = list()))
  jsonlite::fromJSON(p)
}

# ── 输出格式检测 ──────────────────────────────────────────────────────────────

is_pdf_output <- function() {
  fmt <- tryCatch(knitr::pandoc_to(), error = function(e) NULL)
  if (is.null(fmt)) fmt <- knitr::opts_knit$get("rmarkdown.pandoc.to")
  if (is.null(fmt)) fmt <- Sys.getenv("QUARTO_DOCUMENT_OUTPUT_FORMAT", "")
  !is.null(fmt) && nchar(fmt) > 0 && fmt %in% c("typst", "latex", "pdf", "beamer", "context")
}

# ── Audit JSON 读取 ───────────────────────────────────────────────────────────

read_audit <- function(step_n) {
  path <- file.path(params$results_dir,
                    sprintf("step_%02d_audit.json", step_n))
  if (!file.exists(path)) return(NULL)
  tryCatch(jsonlite::fromJSON(path, simplifyVector = FALSE),
           error = function(e) NULL)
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
  if (!is.null(param_labels) && length(p) > 0) {
    keys <- intersect(names(param_labels), names(p))
    param_df <- data.frame(
      `参数`    = param_labels[keys],
      `R变量名` = keys,
      `设定值`  = sapply(keys, function(k) as.character(p[[k]])),
      `默认值`  = if (!is.null(default_vals)) sapply(keys, function(k) {
                    d <- default_vals[[k]]; if (is.null(d)) "—" else as.character(d)
                  }) else rep("—", length(keys)),
      check.names      = FALSE,
      stringsAsFactors = FALSE
    )
  } else {
    param_df <- NULL
  }

  # ── 软件版本行 ───────────────────────────────────────────────────────────
  sw_text <- paste(sapply(names(sw), function(k) sprintf("**%s** %s", k, sw[[k]])),
                   collapse = " · ")
  if (!is.null(audit$duration_sec))
    sw_text <- paste0(sw_text, sprintf(" · 运行时间 %ds", round(audit$duration_sec)))
  if (!is.null(audit$finished_at))
    sw_text <- paste0(sw_text, " · ", substr(audit$finished_at, 1, 10))

  # ── 统计卡 ───────────────────────────────────────────────────────────────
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
