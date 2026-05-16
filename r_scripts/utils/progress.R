suppressPackageStartupMessages(library(jsonlite))

log_progress <- function(step, step_name, status, pct, message) {
  cat(toJSON(list(
    step       = step,
    step_name  = step_name,
    status     = status,
    progress_pct = pct,
    message    = message,
    timestamp  = format(Sys.time(), "%Y-%m-%dT%H:%M:%SZ", tz = "UTC")
  ), auto_unbox = TRUE), "\n", sep = "")
  flush.console()
}

log_step  <- function(step, name, pct, msg) log_progress(step, name, "running", pct, msg)
log_done  <- function(step, name, msg = "")  log_progress(step, name, "done",   100, msg)
log_error <- function(step, name, msg)       log_progress(step, name, "failed",   0, msg)
