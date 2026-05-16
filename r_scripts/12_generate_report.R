source("utils/params.R"); source("utils/progress.R"); source("utils/oss_io.R")
suppressPackageStartupMessages(library(jsonlite))
STEP <- 12; STEP_NAME <- "报告生成"

tryCatch({
  args <- parse_args(); pid <- args$project_id; params <- load_params(args$params)

  log_step(STEP, STEP_NAME, 10, "Collecting analysis outputs from OSS...")

  # Collect stats
  stats_tmp <- file.path(tempdir(), "parse_stats.json")
  oss_download(sprintf("projects/%s/results/parse_stats.json", pid), stats_tmp)
  stats <- fromJSON(stats_tmp)

  manifest <- list(
    project_id    = pid,
    params        = params,
    stats         = stats,
    figures_base  = sprintf("projects/%s/figures", pid),
    tables_base   = sprintf("projects/%s/tables", pid),
    oss_endpoint  = Sys.getenv("OSS_ENDPOINT"),
    oss_bucket    = Sys.getenv("OSS_BUCKET")
  )

  manifest_tmp <- file.path(tempdir(), "manifest.json")
  writeLines(toJSON(manifest, auto_unbox = TRUE, pretty = TRUE), manifest_tmp)

  log_step(STEP, STEP_NAME, 50, "Calling Python report builder...")
  # R_SCRIPTS_DIR env: /path/to/r_scripts → builder.py is ../report_template/builder.py
  r_scripts_dir <- Sys.getenv("R_SCRIPTS_DIR", unset = getwd())
  builder_path <- file.path(dirname(r_scripts_dir), "report_template", "builder.py")
  if (!file.exists(builder_path)) {
    builder_path <- "/app/report_template/builder.py"
  }

  cmd <- sprintf("python3 %s --manifest %s --project_id %s",
                 builder_path, manifest_tmp, pid)
  ret <- system(cmd, intern = FALSE)
  if (ret != 0) stop("Report builder failed")

  file.remove(manifest_tmp)
  log_done(STEP, STEP_NAME, sprintf("Report generated: projects/%s/report/index.html", pid))
}, error = function(e) { log_error(STEP, STEP_NAME, conditionMessage(e)); quit(status = 1) })
