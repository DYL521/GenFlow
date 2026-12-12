# Million-cell on-disk sparse matrix helpers via BPCells (v2.0.0).
# Soft-degrades transparently when BPCells is absent or cohort size is below threshold.

maybe_convert_to_bpcells <- function(seurat, pid, mode = "auto", threshold_cells = 100000L) {
  mode_clean <- tolower(as.character(mode %||% "auto"))
  if (identical(mode_clean, "off")) {
    return(list(obj = seurat, bpcells_used = FALSE, reason = "disabled"))
  }
  should_use <- identical(mode_clean, "on") ||
    (identical(mode_clean, "auto") && ncol(seurat) >= as.integer(threshold_cells))
  if (!should_use) {
    return(list(obj = seurat, bpcells_used = FALSE, reason = "below_threshold"))
  }
  if (!requireNamespace("BPCells", quietly = TRUE)) {
    message("BPCells not installed — continuing with in-memory sparse matrix.")
    return(list(obj = seurat, bpcells_used = FALSE, reason = "package_missing"))
  }
  tryCatch({
    root <- Sys.getenv("LOCAL_STORAGE_ROOT", "/data/analysis")
    bp_dir <- file.path(root, "projects", pid, "results", "bpcells_counts")
    if (dir.exists(bp_dir)) unlink(bp_dir, recursive = TRUE)
    dir.create(dirname(bp_dir), recursive = TRUE, showWarnings = FALSE)
    counts <- GetAssayData(seurat, assay = "RNA", layer = "counts")
    BPCells::write_matrix_dir(mat = counts, dir = bp_dir)
    bp_mat <- BPCells::open_matrix_dir(dir = bp_dir)
    seurat[["RNA"]] <- Seurat::CreateAssay5Object(counts = bp_mat)
    list(obj = seurat, bpcells_used = TRUE, dir = bp_dir)
  }, error = function(e) {
    message("BPCells conversion skipped: ", conditionMessage(e))
    list(obj = seurat, bpcells_used = FALSE, reason = paste0("error: ", conditionMessage(e)))
  })
}

maybe_sketch_for_pca <- function(seurat, ncells = 50000L) {
  if (ncol(seurat) <= as.integer(ncells)) {
    return(list(obj = seurat, sketched = FALSE))
  }
  tryCatch({
    seurat <- Seurat::SketchData(
      object = seurat,
      ncells = as.integer(ncells),
      method = "LeverageScore",
      sketched.assay = "sketch"
    )
    list(obj = seurat, sketched = TRUE)
  }, error = function(e) {
    message("SketchData skipped: ", conditionMessage(e))
    list(obj = seurat, sketched = FALSE)
  })
}
