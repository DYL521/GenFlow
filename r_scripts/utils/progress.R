suppressPackageStartupMessages(library(jsonlite))

# Emit a progress event the Python reader will catch and reroute to the
# `progress:<project_id>` pubsub channel. The leading marker lets the reader
# distinguish progress frames from ordinary R stdout (which may also be JSON
# from other libs) — see `_run_r_streaming` in backend/flows/pipeline.py.
log_progress <- function(step, step_name, status, pct, message) {
  payload <- toJSON(list(
    step         = step,
    step_name    = step_name,
    status       = status,
    progress_pct = pct,
    message      = message
  ), auto_unbox = TRUE)
  cat("__PROGRESS__ ", payload, "\n", sep = "")
  flush.console()
}

log_step  <- function(step, name, pct, msg) log_progress(step, name, "running", pct, msg)
log_done  <- function(step, name, msg = "")  log_progress(step, name, "done",   100, msg)
log_error <- function(step, name, msg)       log_progress(step, name, "failed",   0, msg)
