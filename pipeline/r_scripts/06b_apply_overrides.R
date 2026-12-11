# Apply user-edited annotation overrides on top of the auto-annotated Seurat
# object, then rewrite the downstream-facing files so step 7+ see the
# human-curated cell types. Invoked by pipeline.py before step 7 runs when
# `project.annotation_overrides` is non-empty.
#
# Idempotent: if a cluster has already been remapped, applying the same
# override again is a no-op.
#
# Override shapes (matches Project.annotation_overrides):
#   { cluster_id: "5",  action: "rename", new_label: "Plasma" }
#   { cluster_id: "14", action: "merge",  merge_into: "10" }
#   { cluster_id: "17", action: "drop" }

suppressPackageStartupMessages({
  library(Seurat); library(jsonlite); library(dplyr); library(ggplot2); library(patchwork)
})
source("utils/params.R"); source("utils/progress.R"); source("utils/oss_io.R")
source("utils/audit.R"); source("utils/seurat_compat.R"); source("utils/palette.R")
source("utils/milo_helpers.R"); source("utils/h5ad_export.R"); source("utils/annotation_render.R")
# Use STEP=0 so the audit writes to `step_00_audit.json` and does NOT
# overwrite step 6's real audit. Matches the pipeline.py call which also
# passes step_num=0 to mark this as a "virtual" pre-step-7 phase.
STEP <- 0; STEP_NAME <- "注释覆盖应用"
STEP_START <- Sys.time()

tryCatch({
  args   <- parse_args()
  pid    <- args$project_id
  params <- load_params(args$params)
  overrides <- params$annotation_overrides
  if (is.null(overrides) || length(overrides) == 0) {
    log_done(STEP, STEP_NAME, "No overrides — skipping.")
    quit(status = 0)
  }

  log_step(STEP, STEP_NAME, 10, sprintf("Applying %d annotation override(s)...", length(overrides)))
  seurat <- load_seurat(pid, "06_annotated.rds")

  # Normalize cluster_id to character matching the levels(Idents) format.
  # The frontend sends cluster_id without the 'c' prefix (e.g. "5") matching
  # what step 6 wrote into cluster_summary.json. Idents() uses the same.
  cluster_col <- if ("seurat_clusters" %in% colnames(seurat@meta.data)) {
    "seurat_clusters"
  } else {
    NULL
  }
  if (is.null(cluster_col)) {
    # Fall back to current active Idents — Seurat's default after FindClusters.
    seurat$seurat_clusters <- as.character(Idents(seurat))
    cluster_col <- "seurat_clusters"
  }
  ct <- as.character(seurat$cell_type)

  applied <- list()
  drop_cells <- logical(ncol(seurat))   # cells flagged for removal

  for (i in seq_along(overrides)) {
    o <- overrides[[i]]
    cid    <- as.character(o$cluster_id)
    action <- o$action
    mask   <- as.character(seurat@meta.data[[cluster_col]]) == cid
    n_cells <- sum(mask)

    if (n_cells == 0) {
      applied[[length(applied) + 1]] <- list(cluster_id = cid, action = action,
        result = "skipped_no_cells")
      next
    }
    if (action == "rename") {
      new_label <- o$new_label
      if (is.null(new_label) || !nzchar(new_label)) next
      ct[mask] <- new_label
      applied[[length(applied) + 1]] <- list(cluster_id = cid, action = "rename",
        n_cells = n_cells, new_label = new_label)
    } else if (action == "merge") {
      target <- as.character(o$merge_into)
      if (is.null(target) || !nzchar(target)) next
      # Adopt the target cluster's cell_type label.
      target_mask <- as.character(seurat@meta.data[[cluster_col]]) == target
      target_label <- if (any(target_mask)) ct[target_mask][1] else NA_character_
      if (is.na(target_label)) next
      ct[mask] <- target_label
      # Also reassign cluster id so downstream Idents() collapses them.
      seurat@meta.data[[cluster_col]][mask] <- target
      applied[[length(applied) + 1]] <- list(cluster_id = cid, action = "merge",
        n_cells = n_cells, merge_into = target, target_label = target_label)
    } else if (action == "drop") {
      drop_cells <- drop_cells | mask
      applied[[length(applied) + 1]] <- list(cluster_id = cid, action = "drop",
        n_cells = n_cells)
    } else {
      applied[[length(applied) + 1]] <- list(cluster_id = cid, action = action,
        result = "unknown_action")
    }
  }

  seurat$cell_type <- ct

  if (any(drop_cells)) {
    keep <- !drop_cells
    log_step(STEP, STEP_NAME, 60,
      sprintf("Dropping %d cells across %d cluster(s)...", sum(drop_cells), sum(sapply(applied, function(a) identical(a$action, "drop")))))
    seurat <- subset(seurat, cells = colnames(seurat)[keep])
  }

  # Refresh Idents so step 7+ FindMarkers etc. use cell_type as identity by
  # default — matches what step 6's downstream callers expect.
  Idents(seurat) <- factor(seurat$cell_type)

  log_step(STEP, STEP_NAME, 80, "Saving updated Seurat object...")
  save_seurat(seurat, pid, "06_annotated.rds")
  export_annotated_h5ad(seurat, pid, params)

  # Re-render the FULL set of Step-6 figures + tables from the override-applied
  # object. Previously only the RDS and per-group proportion CSV were rewritten,
  # so the UMAP, proportion plots and per-sample / proportion-test tables kept
  # the pre-override labels — a cluster the user dropped in review (e.g.
  # "Unknown") still appeared in the report. Routing through the shared renderer
  # keeps every Step-6 output consistent with the final cell types.
  markers_path <- file.path(Sys.getenv("LOCAL_STORAGE_ROOT", "/data/analysis"),
                            sprintf("projects/%s/tables/06_all_markers_wilcox.csv", pid))
  all_markers <- tryCatch(read.csv(markers_path, stringsAsFactors = FALSE),
                          error = function(e) NULL)
  if (is.null(all_markers) || !all(c("cluster", "gene", "avg_log2FC") %in% colnames(all_markers))) {
    all_markers <- data.frame(cluster = character(0), gene = character(0), avg_log2FC = numeric(0))
  }
  log_step(STEP, STEP_NAME, 90, "Re-rendering annotation figures + tables...")
  render_annotation_outputs(seurat, all_markers, pid, params,
                            top_n_markers = params$top_markers_per_cluster %||% 10,
                            has_speckle = requireNamespace("speckle", quietly = TRUE),
                            step = STEP, step_name = STEP_NAME)

  ct_counts <- table(seurat$cell_type)

  # Update cluster_summary.json so the AnnotationReview page reflects the
  # post-override state after the user revisits.
  summary_tmp <- file.path(tempdir(), "06_cluster_summary.json")
  summary_path <- sprintf("projects/%s/results/06_cluster_summary.json", pid)
  prev_summary <- tryCatch(
    fromJSON(file.path(Sys.getenv("LOCAL_STORAGE_ROOT", "/data/analysis"), summary_path),
             simplifyVector = FALSE),
    error = function(e) list()
  )
  active_cluster_ids <- as.character(unique(seurat@meta.data[[cluster_col]]))
  new_summary <- lapply(prev_summary, function(s) {
    if (!is.list(s) || is.null(s$cluster_id)) return(NULL)
    if (!s$cluster_id %in% active_cluster_ids) return(NULL)  # dropped or merged-away
    mask <- as.character(seurat@meta.data[[cluster_col]]) == s$cluster_id
    if (!any(mask)) return(NULL)
    s$cell_count <- sum(mask)
    s$suggested_type <- as.character(seurat$cell_type[mask][1])
    s$status <- "confirmed"
    s
  })
  new_summary <- Filter(Negate(is.null), new_summary)
  writeLines(toJSON(new_summary, auto_unbox = TRUE, pretty = TRUE), summary_tmp)
  oss_upload(summary_tmp, summary_path)
  file.remove(summary_tmp)

  # Audit log + report
  write_audit(pid, STEP, "注释覆盖应用",
    params_used = list(n_overrides = length(overrides)),
    stats = list(
      n_applied   = length(applied),
      n_cells_now = ncol(seurat),
      n_cell_types = length(ct_counts),
      cell_types  = names(ct_counts),
      applied     = applied
    ),
    started_at = STEP_START
  )

  log_done(STEP, STEP_NAME, sprintf(
    "Applied %d override(s) → %d cells, %d cell types.",
    length(applied), ncol(seurat), length(ct_counts)))

}, error = function(e) {
  log_error(STEP, STEP_NAME, conditionMessage(e))
  quit(status = 1)
})
