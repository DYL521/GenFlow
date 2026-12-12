# Cluster-free kNN neighborhood differential abundance testing via miloR (v1.2.0).
# Complements speckle::propeller by testing local kNN neighborhoods across donors
# (supporting ~ batch + group covariates) without dependence on clustering resolution.

run_milo_da <- function(seurat, pid, params) {
  milo_enable <- isTRUE(params$milo_enable %||% TRUE)
  if (!milo_enable) {
    return(list(used = FALSE, skip_reason = "disabled"))
  }
  if (!requireNamespace("miloR", quietly = TRUE) ||
      !requireNamespace("SingleCellExperiment", quietly = TRUE)) {
    message("miloR not installed — skipping neighborhood DA testing.")
    return(list(used = FALSE, skip_reason = "package_missing"))
  }

  meta <- seurat@meta.data
  if (!all(c("group", "cell_type") %in% colnames(meta))) {
    return(list(used = FALSE, skip_reason = "missing_metadata"))
  }
  donor_col <- if ("donor_id" %in% colnames(meta) && any(nzchar(as.character(meta$donor_id)))) {
    "donor_id"
  } else if ("sample" %in% colnames(meta)) {
    "sample"
  } else {
    NULL
  }
  if (is.null(donor_col)) {
    return(list(used = FALSE, skip_reason = "missing_donor_column"))
  }

  groups <- as.character(meta$group)
  donors <- as.character(meta[[donor_col]])
  uniq_groups <- unique(groups[!is.na(groups) & nzchar(groups)])
  if (length(uniq_groups) < 2L) {
    return(list(used = FALSE, skip_reason = "fewer_than_two_groups"))
  }
  d_per_g <- tapply(donors, groups, function(x) length(unique(x[!is.na(x) & nzchar(x)])))
  if (any(is.na(d_per_g)) || any(d_per_g < 2L)) {
    message("miloR skipped: requires at least 2 donors per group.")
    return(list(used = FALSE, skip_reason = "insufficient_replicates"))
  }
  if (ncol(seurat) < 150L) {
    return(list(used = FALSE, skip_reason = "too_few_cells"))
  }

  milo_k    <- max(10L, min(as.integer(params$milo_k %||% 30L), floor(ncol(seurat) / 5L)))
  milo_prop <- as.numeric(params$milo_prop %||% 0.1)
  if (!is.finite(milo_prop) || milo_prop <= 0 || milo_prop > 0.5) milo_prop <- 0.1
  milo_fdr  <- as.numeric(params$milo_fdr %||% 0.1)
  if (!is.finite(milo_fdr) || milo_fdr <= 0 || milo_fdr >= 1) milo_fdr <- 0.1

  # Pick the integrated reduction used for clustering when present, else PCA.
  red_candidates <- c(seurat@misc$reduction_use, "harmony", "mnn", "integrated.cca", "integrated.rpca", "pca")
  red_candidates <- unique(as.character(Filter(function(x) !is.null(x) && nzchar(x), red_candidates)))
  red_use <- NULL
  for (rc in red_candidates) {
    if (rc %in% Reductions(seurat)) {
      red_use <- rc
      break
    }
  }
  if (is.null(red_use) || !"umap" %in% Reductions(seurat)) {
    return(list(used = FALSE, skip_reason = "missing_reduction"))
  }

  tryCatch({
    emb <- Embeddings(seurat, red_use)
    n_dims <- min(30L, ncol(emb))
    emb_use <- emb[, seq_len(n_dims), drop = FALSE]
    umap_emb <- Embeddings(seurat, "umap")

    # Build a lightweight SCE carrying only the embeddings & metadata needed by
    # miloR (avoids duplicating full dense/sparse expression matrices in RAM).
    dummy_counts <- Matrix::Matrix(0, nrow = 2L, ncol = ncol(seurat), sparse = TRUE)
    rownames(dummy_counts) <- c("G1", "G2")
    colnames(dummy_counts) <- colnames(seurat)
    sce <- SingleCellExperiment::SingleCellExperiment(
      assays  = list(counts = dummy_counts),
      colData = meta
    )
    SingleCellExperiment::reducedDim(sce, "EMBED") <- emb_use
    SingleCellExperiment::reducedDim(sce, "UMAP")  <- umap_emb

    milo <- miloR::Milo(sce)
    milo <- miloR::buildGraph(milo, k = milo_k, d = n_dims, reduced.dim = "EMBED")
    milo <- miloR::makeNhoods(milo, prop = milo_prop, k = milo_k, d = n_dims,
                              refined = TRUE, reduced_dims = "EMBED")
    milo <- miloR::countCells(milo, meta.data = as.data.frame(SingleCellExperiment::colData(milo)),
                              samples = donor_col)
    milo <- miloR::calcNhoodDistance(milo, d = n_dims, reduced.dim = "EMBED")

    # Build donor-level design matrix (~ batch + group if batch is non-collinear).
    design_cols <- c(donor_col, "group")
    has_batch <- "batch" %in% colnames(meta) && length(unique(na.omit(as.character(meta$batch)))) >= 2L
    if (has_batch) design_cols <- c(design_cols, "batch")
    design_df <- unique(meta[, design_cols, drop = FALSE])
    design_df <- design_df[!duplicated(design_df[[donor_col]]), , drop = FALSE]
    rownames(design_df) <- as.character(design_df[[donor_col]])

    # Pin reference level to configured control_group when available.
    ctrl <- params$grouping$control_group %||% NULL
    if (!is.null(ctrl) && ctrl %in% design_df$group) {
      design_df$group <- stats::relevel(factor(design_df$group), ref = ctrl)
    } else {
      design_df$group <- factor(design_df$group)
    }

    design_formula <- ~ group
    if (has_batch) {
      design_df$batch <- factor(design_df$batch)
      mm <- tryCatch(stats::model.matrix(~ batch + group, data = design_df), error = function(e) NULL)
      if (!is.null(mm) && qr(mm)$rank == ncol(mm) && nrow(design_df) > ncol(mm)) {
        design_formula <- ~ batch + group
      }
    }

    da_res <- miloR::testNhoods(milo, design = design_formula, design.df = design_df)
    da_res <- miloR::annotateNhoods(milo, da_res, coldata_col = "cell_type")
    if ("cell_type_fraction" %in% colnames(da_res)) {
      da_res$cell_type <- ifelse(da_res$cell_type_fraction < 0.7, "Mixed", as.character(da_res$cell_type))
    }

    # Order by SpatialFDR for tabular readability.
    da_out <- da_res[order(da_res$SpatialFDR, -abs(da_res$logFC)), , drop = FALSE]
    save_csv(da_out, pid, "06_milo_da_results.csv")

    # Beeswarm plot grouped by cell_type.
    tryCatch({
      p_bee <- miloR::plotDAbeeswarm(da_res, group.by = "cell_type", alpha = milo_fdr) +
        ggtitle(sprintf("miloR Differential Abundance (SpatialFDR < %.2f)", milo_fdr)) +
        theme_bw(base_size = 11)
      n_ct <- length(unique(da_res$cell_type))
      save_plot(p_bee, pid, "06_milo_beeswarm", width = 9.5, height = max(5.5, n_ct * 0.45 + 2))
    }, error = function(e) message("miloR beeswarm plot skipped: ", conditionMessage(e)))

    # Neighborhood graph overlaid on UMAP.
    tryCatch({
      milo <- miloR::buildNhoodGraph(milo)
      p_nh <- miloR::plotNhoodGraphDA(milo, da_res, layout = "UMAP", alpha = milo_fdr) +
        ggtitle("miloR Neighborhood Graph (logFC)")
      save_plot(p_nh, pid, "06_milo_nhood_graph", width = 9.5, height = 7)
    }, error = function(e) message("miloR nhood graph skipped: ", conditionMessage(e)))

    n_sig <- sum(da_res$SpatialFDR < milo_fdr, na.rm = TRUE)
    list(
      used           = TRUE,
      donor_col      = donor_col,
      reduction_use  = red_use,
      design_formula = paste(deparse(design_formula), collapse = " "),
      n_nhoods       = nrow(da_res),
      n_sig_nhoods   = as.integer(n_sig),
      fdr_threshold  = milo_fdr
    )
  }, error = function(e) {
    message("miloR differential abundance skipped: ", conditionMessage(e))
    list(used = FALSE, skip_reason = paste0("error: ", conditionMessage(e)))
  })
}
