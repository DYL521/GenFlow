suppressPackageStartupMessages({
  library(knitr)
  library(DT)
})

# ── 路径工具 ─────────────────────────────────────────────────────────────────

fig_path  <- function(name) file.path(params$figures_dir, paste0(name, ".png"))
tbl_path  <- function(name) file.path(params$tables_dir,  paste0(name, ".csv"))

# ── 图片（内嵌 base64，embed-resources 自动处理） ────────────────────────────

fig <- function(name, caption = NULL, width = "100%", height = NULL) {
  p <- fig_path(name)
  if (!file.exists(p)) {
    cat(sprintf(
      '<div class="fig-missing">📊 %s 未生成（数据不足或对应步骤未运行）</div>\n', name
    ))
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

# ── CSV 表格（DT 交互） ──────────────────────────────────────────────────────

tbl <- function(name, caption = NULL, page_len = 15, ...) {
  p <- tbl_path(name)
  if (!file.exists(p)) {
    cat(sprintf(
      '<div class="fig-missing">📋 %s 未生成</div>\n', name
    ))
    return(invisible(NULL))
  }
  df <- tryCatch(read.csv(p, check.names = FALSE), error = function(e) NULL)
  if (is.null(df) || nrow(df) == 0) {
    cat('<div class="fig-missing">📋 表格为空</div>\n')
    return(invisible(NULL))
  }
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

# ── 加载 stats JSON（由 Step1 输出）─────────────────────────────────────────

load_stats <- function() {
  p <- file.path(params$results_dir, "parse_stats.json")
  if (!file.exists(p)) return(list(total_cells = "N/A", n_samples = "N/A", samples = list()))
  jsonlite::fromJSON(p)
}
