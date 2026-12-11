# Standardized AnnData (.h5ad) export for interoperability with Scanpy,
# CZ CELLxGENE, and scvi-tools (v1.3.0).
# Prefers Bioconductor zellkonverter (or anndataR) over deprecated SeuratDisk,
# with soft-degradation when neither package is installed.

export_annotated_h5ad <- function(seurat, pid, params) {
  if (!isTRUE(params$export_h5ad %||% TRUE)) {
    return(list(exported = FALSE, reason = "disabled"))
  }
  has_zk <- requireNamespace("zellkonverter", quietly = TRUE) &&
            requireNamespace("SingleCellExperiment", quietly = TRUE)
  has_ar <- requireNamespace("anndataR", quietly = TRUE) &&
            requireNamespace("SingleCellExperiment", quietly = TRUE)
  if (!has_zk && !has_ar) {
    message("Neither zellkonverter nor anndataR installed — skipping .h5ad export.")
    return(list(exported = FALSE, reason = "package_missing"))
  }

  tryCatch({
    assay_use <- if ("RNA" %in% Assays(seurat)) "RNA" else DefaultAssay(seurat)
    if (assay_use == "RNA" && inherits(seurat[["RNA"]], "Assay5")) {
      seurat <- JoinLayers(seurat)
    }
    counts_mat <- GetAssayData(seurat, assay = assay_use, layer = "counts")
    data_mat <- tryCatch(
      GetAssayData(seurat, assay = assay_use, layer = "data"),
      error = function(e) NULL
    )
    assays_list <- list(counts = counts_mat)
    if (!is.null(data_mat) && identical(dim(data_mat), dim(counts_mat))) {
      assays_list$logcounts <- data_mat
    }

    # Keep clean character/numeric metadata columns for AnnData obs.
    meta <- seurat@meta.data
    keep_cols <- intersect(
      c("sample", "group", "donor_id", "batch", "cell_type", "seurat_clusters",
        "nCount_RNA", "nFeature_RNA", "percent.mt", "percent.hb", "percent.stress",
        "Phase", "S.Score", "G2M.Score"),
      colnames(meta)
    )
    obs_df <- meta[, keep_cols, drop = FALSE]
    for (cn in colnames(obs_df)) {
      if (is.factor(obs_df[[cn]])) {
        obs_df[[cn]] <- as.character(obs_df[[cn]])
      }
    }

    sce <- SingleCellExperiment::SingleCellExperiment(
      assays = assays_list,
      colData = obs_df
    )
    for (red in intersect(c("umap", "harmony", "mnn", "pca"), Reductions(seurat))) {
      emb <- Embeddings(seurat, red)
      if (!is.null(emb) && nrow(emb) == ncol(sce)) {
        SingleCellExperiment::reducedDim(sce, paste0("X_", red)) <- emb
      }
    }

    tmp_h5ad <- file.path(tempdir(), "06_annotated.h5ad")
    unlink(tmp_h5ad)
    backend_used <- NULL
    if (has_zk) {
      x_name <- if ("logcounts" %in% names(assays_list)) "logcounts" else "counts"
      zellkonverter::writeH5AD(sce, file = tmp_h5ad, X_name = x_name)
      backend_used <- "zellkonverter"
    } else if (has_ar) {
      anndataR::write_h5ad(sce, path = tmp_h5ad)
      backend_used <- "anndataR"
    }

    if (file.exists(tmp_h5ad) && file.info(tmp_h5ad)$size > 0) {
      oss_upload(tmp_h5ad, sprintf("projects/%s/results/06_annotated.h5ad", pid))
      size_bytes <- file.info(tmp_h5ad)$size
      unlink(tmp_h5ad)
      return(list(exported = TRUE, backend = backend_used, size_bytes = as.numeric(size_bytes)))
    }
    list(exported = FALSE, reason = "empty_output")
  }, error = function(e) {
    message("AnnData .h5ad export skipped: ", conditionMessage(e))
    list(exported = FALSE, reason = paste0("error: ", conditionMessage(e)))
  })
}
