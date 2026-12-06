suppressPackageStartupMessages({
  library(Seurat); library(ggplot2); library(patchwork)
})
# clustree is useful for picking resolution but not installed in the current
# worker image. Load it conditionally and skip the tree plot when absent.
clustree_ok <- requireNamespace("clustree", quietly = TRUE)
if (clustree_ok) library(clustree)
source("utils/params.R"); source("utils/progress.R"); source("utils/oss_io.R")
source("utils/audit.R")
STEP <- 5; STEP_NAME <- "降维 & 聚类"
STEP_START <- Sys.time()

tryCatch({
  set.seed(42)
  args <- parse_args(); pid <- args$project_id; params <- load_params(args$params)

  log_step(STEP, STEP_NAME, 10, "Loading corrected object...")
  seurat <- load_seurat(pid, "04_corrected.rds")
  reduction_use <- seurat@misc$reduction_use %||% "pca"

  n_neighbors <- as.integer(params$n_neighbors %||% 30L)
  log_step(STEP, STEP_NAME, 25, sprintf("Finding neighbors (k=%d)...", n_neighbors))
  seurat <- FindNeighbors(seurat, reduction = reduction_use,
                          dims = 1:params$n_pcs, k.param = n_neighbors, verbose = FALSE)

  # Clustering algorithm: 1 = Louvain (default), 4 = Leiden. Leiden needs the
  # python leidenalg module via reticulate; fall back to Louvain if unavailable.
  cluster_algo <- params$cluster_algo %||% "Louvain"
  algo_code <- 1L
  if (identical(cluster_algo, "Leiden")) {
    leiden_ok <- requireNamespace("reticulate", quietly = TRUE) &&
                 reticulate::py_module_available("leidenalg")
    if (leiden_ok) {
      algo_code <- 4L
    } else {
      log_step(STEP, STEP_NAME, 38, "Leiden requested but leidenalg unavailable — using Louvain.")
      cluster_algo <- "Louvain"
    }
  }

  # Use user-specified or default resolution
  best_res  <- params$resolution %||% 0.5

  log_step(STEP, STEP_NAME, 40, sprintf("Clustering at resolution %.1f (%s)...", best_res, cluster_algo))
  # Only compute the user-selected resolution. Computing a full clustree
  # resolution sweep (0.1-1.2) on 200k+ cells is pathologically slow and not
  # required for downstream analysis now that clustree is optional.
  seurat <- FindClusters(seurat, resolution = best_res, algorithm = algo_code, verbose = FALSE)
  snn_prefix <- paste0(DefaultAssay(seurat), "_snn_res.")

  # Optional clustree resolution-tree plot. Sweeping resolutions 0.1-1.2 is 12×
  # FindClusters — on 200k+ cells that dominates this step's runtime (and the
  # worker image ships clustree, so it was firing in production). Only the
  # selected resolution feeds downstream steps, so the sweep is now opt-in
  # (params$clustree_sweep, default off) AND runs on a downsample to bound cost.
  do_sweep <- isTRUE(params$clustree_sweep %||% FALSE) && clustree_ok
  if (do_sweep) {
    log_step(STEP, STEP_NAME, 50, "Building clustree resolution sweep (downsampled)...")
    sweep_cells <- min(30000, ncol(seurat))
    sweep_obj   <- seurat[, sort(sample.int(ncol(seurat), sweep_cells))]
    for (res in seq(0.1, 1.2, by = 0.1)) {
      sweep_obj <- FindClusters(sweep_obj, resolution = res, algorithm = algo_code, verbose = FALSE)
    }
    p_tree <- clustree(sweep_obj, prefix = snn_prefix)
    save_plot(p_tree, pid, "05_clustree", width = 10, height = 12)
    rm(sweep_obj)
  } else if (clustree_ok) {
    log_step(STEP, STEP_NAME, 55, "clustree sweep disabled (params$clustree_sweep=false) — skipping tree plot.")
  } else {
    log_step(STEP, STEP_NAME, 55, "clustree package not available — skipping resolution tree plot.")
  }

  # Match Seurat's exact clustering column even for 2-decimal resolutions (e.g. 0.25).
  cand_cols <- unique(c(
    paste0(snn_prefix, as.character(best_res)),
    sprintf("%s%.1f", snn_prefix, best_res),
    sprintf("%s%.2f", snn_prefix, best_res)
  ))
  matched_col <- cand_cols[cand_cols %in% colnames(seurat@meta.data)]
  if (length(matched_col) > 0L) {
    res_col <- matched_col[1L]
  } else {
    snn_cols <- grep(paste0("^", snn_prefix), colnames(seurat@meta.data), value = TRUE)
    res_col  <- if (length(snn_cols) > 0L) tail(snn_cols, 1L) else "seurat_clusters"
  }
  Idents(seurat) <- seurat@meta.data[[res_col]]
  seurat$seurat_clusters <- Idents(seurat)

  log_step(STEP, STEP_NAME, 70, sprintf("Resolution %.1f → %d clusters.", best_res, nlevels(Idents(seurat))))

  # ── Cluster membership tables ───────────────────────────────────────────────
  # Step 5 previously exported only the UMAP figure and had no data table behind
  # it. Emit two CSVs into tables/ so "which cells are in each cluster" is
  # answerable from the report and the downloaded bundle:
  #   05_cluster_composition.csv     — one row per cluster: total cells plus a
  #                                     per-sample and per-group breakdown.
  #   05_cell_cluster_assignment.csv — one row per cell: barcode → cluster (+
  #                                     sample/group), searchable/filterable.
  md <- seurat@meta.data
  clusters_chr <- as.character(seurat$seurat_clusters)

  comp_mat <- as.data.frame.matrix(table(cluster = clusters_chr, sample = md$sample))
  grp      <- as.data.frame.matrix(table(cluster = clusters_chr, group = md$group))
  colnames(grp) <- paste0("group_", colnames(grp))
  n_tot    <- rowSums(comp_mat)
  n_samp   <- ncol(comp_mat)
  # Normalized sample-mixing entropy (0..1) and dominant-sample share (%) per cluster.
  sample_entropy <- apply(comp_mat, 1L, function(cnt) {
    if (n_samp <= 1L || sum(cnt) == 0) return(NA_real_)
    p <- cnt / sum(cnt)
    p <- p[p > 0]
    round(-sum(p * log(p)) / log(n_samp), 4)
  })
  dominant_sample_pct <- apply(comp_mat, 1L, function(cnt) {
    if (sum(cnt) == 0) return(0)
    round(100 * max(cnt) / sum(cnt), 1)
  })
  comp <- cbind(
    cluster             = rownames(comp_mat),
    n_cells             = n_tot,
    sample_entropy      = unname(sample_entropy),
    dominant_sample_pct = unname(dominant_sample_pct),
    comp_mat,
    grp
  )
  ord  <- suppressWarnings(order(as.integer(comp$cluster)))
  if (!anyNA(ord)) comp <- comp[ord, , drop = FALSE]
  save_csv(comp, pid, "05_cluster_composition.csv")

  # Warn when multi-sample cohorts contain clusters heavily dominated (>85%) by a single sample.
  if (n_samp >= 2L) {
    dom_cl <- comp[comp$n_cells >= 20L & comp$dominant_sample_pct > 85, , drop = FALSE]
    if (nrow(dom_cl) > 0L) {
      dom_labels <- sprintf("Cluster %s (%.1f%%, n=%d)", dom_cl$cluster, dom_cl$dominant_sample_pct, dom_cl$n_cells)
      cl_warnings <- list(
        single_sample_clusters = list(
          severity = "medium",
          title    = "检测到单样本高度主导的聚类簇",
          message  = sprintf(
            paste0(
              "以下聚类簇中单一来源样本占比超过 85%%：%s。",
              "请结合批次混合度与生物学背景核查是否为样本特异性状态或残余批次效应。"
            ),
            paste(dom_labels, collapse = "、")
          )
        )
      )
      w_tmp <- file.path(tempdir(), "05_clustering_warnings.json")
      writeLines(jsonlite::toJSON(cl_warnings, auto_unbox = TRUE, pretty = TRUE), w_tmp)
      oss_upload(w_tmp, sprintf("projects/%s/results/05_clustering_warnings.json", pid))
      file.remove(w_tmp)
    }
  }

  save_csv(
    data.frame(
      cell_barcode = rownames(md),
      sample       = md$sample,
      group        = md$group,
      cluster      = clusters_chr,
      stringsAsFactors = FALSE
    ),
    pid, "05_cell_cluster_assignment.csv"
  )

  # Plotting 200k+ cells takes minutes and triggers rasterization. Downsample
  # to a max of 50k cells for the QC UMAPs — sufficient to see cluster/group
  # structure while keeping rendering fast.
  plot_cells <- min(50000, ncol(seurat))
  plot_idx   <- sort(sample.int(ncol(seurat), plot_cells))
  plot_obj   <- seurat[, plot_idx]

  p_umap <- DimPlot(plot_obj, reduction = "umap", label = TRUE, label.size = 4) +
    ggtitle(sprintf("UMAP Clusters (res=%.1f)", best_res)) +
    theme(legend.position = "none")
  p_group <- DimPlot(plot_obj, reduction = "umap", group.by = "group") +
    ggtitle("By Group")
  save_plot(p_umap | p_group, pid, "05_umap_clusters", width = 14, height = 6)

  # Drop the dense scale.data slot before saving — for 200k+ cells it bloats
  # the RDS and is not needed by downstream steps (they use the data layer
  # and can rescale HVGs if required).
  assay <- DefaultAssay(seurat)
  if ("scale.data" %in% names(slotNames(seurat[[assay]]))) {
    seurat[[assay]]$scale.data <- new("matrix")
  }

  save_seurat(seurat, pid, "05_clustered.rds")

  write_audit(pid, STEP, STEP_NAME,
    params_used = list(
      n_pcs        = params$n_pcs,
      resolution   = best_res,
      n_neighbors  = params$n_neighbors %||% 30,
      cluster_algo = cluster_algo
    ),
    stats = list(
      n_clusters      = nlevels(Idents(seurat)),
      resolution_used = best_res
    ),
    started_at = STEP_START
  )
  log_done(STEP, STEP_NAME, sprintf("%d clusters identified (res=%.1f).", nlevels(Idents(seurat)), best_res))
}, error = function(e) { log_error(STEP, STEP_NAME, conditionMessage(e)); quit(status = 1) })
