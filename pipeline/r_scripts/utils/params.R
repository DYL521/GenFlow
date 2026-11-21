suppressPackageStartupMessages(library(jsonlite))

`%||%` <- function(x, y) if (!is.null(x)) x else y

parse_args <- function() {
  args <- commandArgs(trailingOnly = TRUE)
  result <- list()
  i <- 1
  while (i <= length(args)) {
    if (args[i] == "--project_id") {
      result$project_id <- args[i + 1]; i <- i + 2
    } else if (args[i] == "--params") {
      result$params <- fromJSON(args[i + 1]); i <- i + 2
    } else {
      i <- i + 1
    }
  }
  if (is.null(result$project_id)) stop("--project_id required")
  if (is.null(result$params))     result$params <- list()
  result
}

# Merge user params with defaults
default_params <- function() {
  list(
    min_genes      = 200,
    max_genes      = 6000,
    mt_pct         = 25,
    norm_method    = "LogNormalize",
    n_hvg          = 2000,
    harmony_enable = TRUE,
    batch_key      = "sample",
    n_pcs          = 30,
    resolution     = 0.5,
    species        = "human",
    cellchat_enable= TRUE,
    subtype_targets= c("EC", "LSEC", "Macrophage"),
    doubletfinder  = FALSE
  )
}

load_params <- function(raw) {
  defaults <- default_params()
  for (nm in names(raw)) defaults[[nm]] <- raw[[nm]]
  # fromJSON converts JSON arrays of objects to data.frame; normalize back to
  # list-of-lists. `drop = FALSE` is essential: a single-column frame (e.g. a
  # groups array carrying only "name") would otherwise collapse `df[i, ]` to a
  # bare vector, losing the column names — so `g$name` becomes NULL and every
  # group label ends up empty, silently breaking CellChat/DEG/report grouping.
  if (!is.null(defaults$grouping)) {
    if (!is.null(defaults$grouping$groups) && is.data.frame(defaults$grouping$groups)) {
      g_df <- defaults$grouping$groups
      defaults$grouping$groups <- lapply(seq_len(nrow(g_df)), function(i) as.list(g_df[i, , drop = FALSE]))
    }
    if (!is.null(defaults$grouping$samples) && is.data.frame(defaults$grouping$samples)) {
      s_df <- defaults$grouping$samples
      defaults$grouping$samples <- lapply(seq_len(nrow(s_df)), function(i) as.list(s_df[i, , drop = FALSE]))
    }
  }
  # Same fix for annotation_overrides (consumed by 06b_apply_overrides.R).
  if (!is.null(defaults$annotation_overrides) &&
      is.data.frame(defaults$annotation_overrides)) {
    o_df <- defaults$annotation_overrides
    defaults$annotation_overrides <- lapply(seq_len(nrow(o_df)), function(i) as.list(o_df[i, , drop = FALSE]))
  }
  defaults
}
