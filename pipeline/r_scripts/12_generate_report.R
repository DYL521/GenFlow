source("utils/params.R"); source("utils/progress.R"); source("utils/oss_io.R")
suppressPackageStartupMessages(library(jsonlite))
STEP <- 12; STEP_NAME <- "报告生成"

tryCatch({
  args   <- parse_args()
  pid    <- args$project_id
  params <- load_params(args$params)

  log_step(STEP, STEP_NAME, 10, "Resolving output paths...")

  local_root    <- Sys.getenv("LOCAL_STORAGE_ROOT", unset = "/data/analysis")
  figures_dir   <- file.path(local_root, "projects", pid, "figures")
  tables_dir    <- file.path(local_root, "projects", pid, "tables")
  results_dir   <- file.path(local_root, "projects", pid, "results")
  output_dir    <- file.path(local_root, "projects", pid, "report")

  # render.py と report.qmd は quarto_report/ にある
  r_scripts_dir <- Sys.getenv("R_SCRIPTS_DIR", unset = getwd())
  render_py     <- file.path(dirname(r_scripts_dir), "quarto_report", "render.py")
  if (!file.exists(render_py)) render_py <- "/app/quarto_report/render.py"

  grouping       <- params$grouping
  disease_group  <- if (!is.null(grouping$disease_group)) grouping$disease_group else "Disease"
  control_group  <- if (!is.null(grouping$control_group)) grouping$control_group else "Control"
  # Multi-group support: pass the full group list to the renderer so the report
  # header can display all conditions even though the legacy two-group sections
  # still focus on the primary disease vs control comparison.
  if (!is.null(grouping$groups) && length(grouping$groups) > 0) {
    all_groups <- vapply(grouping$groups, function(g) g$name %||% g$label %||% "", character(1))
  } else {
    all_groups <- c(control_group, disease_group)
  }
  groups_str     <- paste(all_groups, collapse = ",")
  project_name   <- if (!is.null(params$title))           params$title           else pid
  organism       <- if (!is.null(params$organism))        params$organism        else "human"

  log_step(STEP, STEP_NAME, 30, "Calling Quarto report renderer...")

  # Report formats. HTML is the primary deliverable and what the UI links to;
  # the typst/PDF pass is a full second render of the qmd and roughly doubles
  # this step's wall-clock, so it is opt-in. Enable with params$report_formats
  # (e.g. "html,typst") or GENFLOW_REPORT_FORMATS; defaults to html-only.
  report_formats <- params$report_formats %||%
    Sys.getenv("GENFLOW_REPORT_FORMATS", unset = "html")

  cmd <- sprintf(
    paste(
      "python3 %s",
      "--project_id %s",
      "--project_name '%s'",
      "--disease_group %s",
      "--control_group %s",
      "--groups '%s'",
      "--figures_dir %s",
      "--tables_dir %s",
      "--results_dir %s",
      "--output_dir %s",
      "--organism %s",
      "--formats %s"
    ),
    render_py, pid,
    gsub("'", "\\'", project_name),   # 转义单引号
    disease_group, control_group, groups_str,
    figures_dir, tables_dir, results_dir,
    output_dir, organism, report_formats
  )

  ret <- system(cmd, intern = FALSE)
  if (ret != 0) stop("Quarto render.py 调用失败，请检查日志")

  # Report only the formats that actually landed — PDF (typst) can fail while
  # HTML succeeds, so don't claim "+ report.pdf" unconditionally.
  made <- character(0)
  if (file.exists(file.path(output_dir, "index.html"))) made <- c(made, "index.html")
  if (file.exists(file.path(output_dir, "report.pdf")))  made <- c(made, "report.pdf")
  if (length(made) == 0) stop("报告渲染未产出任何文件")
  log_done(STEP, STEP_NAME,
    sprintf("报告已生成: projects/%s/report/%s", pid, paste(made, collapse = " + ")))

}, error = function(e) { log_error(STEP, STEP_NAME, conditionMessage(e)); quit(status = 1) })
