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

  # I/O time spent (de)serializing objects this step, if oss_io.R is sourced.
  # Surfaced separately from duration_sec so the qs2 / local-direct-I/O wins are
  # measurable against a pre-optimization baseline.
  io_sec <- if (exists("get_io_seconds", mode = "function")) get_io_seconds() else NA_real_

  audit <- list(
    step         = step,
    step_name    = step_name,
    started_at   = format(started_at,  "%Y-%m-%dT%H:%M:%SZ", tz = "UTC"),
    finished_at  = format(finished_at, "%Y-%m-%dT%H:%M:%SZ", tz = "UTC"),
    duration_sec = round(as.numeric(difftime(finished_at, started_at, units = "secs")), 1),
    io_sec       = io_sec,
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
