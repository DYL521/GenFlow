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

  # Clustering algorithm: 1 = Louvain (default), 4 = Leiden. Prefer native
  # igraph Leiden (no Python dependency), fall back to reticulate/leidenalg,
  # then Louvain if neither is available.
  cluster_algo <- params$cluster_algo %||% "Louvain"
  algo_code <- 1L
  leiden_method <- NULL
  if (identical(cluster_algo, "Leiden")) {
    if (requireNamespace("igraph", quietly = TRUE) &&
        exists("cluster_leiden", envir = asNamespace("igraph"), inherits = FALSE)) {
      algo_code <- 4L
      leiden_method <- "igraph"
    } else if (requireNamespace("reticulate", quietly = TRUE) &&
               reticulate::py_module_available("leidenalg")) {
      algo_code <- 4L
      leiden_method <- "matrix"
    } else {
      log_step(STEP, STEP_NAME, 38, "Leiden requested but igraph/leidenalg unavailable — using Louvain.")
      cluster_algo <- "Louvain"
    }
  }

  # Use user-specified or default resolution
  best_res  <- params$resolution %||% 0.5

  log_step(STEP, STEP_NAME, 40, sprintf("Clustering at resolution %.1f (%s)...", best_res, cluster_algo))
  # Only compute the user-selected resolution. Computing a full clustree
  # resolution sweep (0.1-1.2) on 200k+ cells is pathologically slow and not
  # required for downstream analysis now that clustree is optional.
  find_clusters_compat <- function(obj, res) {
    if (algo_code == 4L && !is.null(leiden_method)) {
      tryCatch(
        FindClusters(obj, resolution = res, algorithm = 4L, method = leiden_method, verbose = FALSE),
        error = function(e) {
          log_step(STEP, STEP_NAME, 42, sprintf("Leiden (%s) failed (%s) — falling back to Louvain.",
                                                leiden_method, conditionMessage(e)))
          algo_code <<- 1L
          cluster_algo <<- "Louvain"
          FindClusters(obj, resolution = res, algorithm = 1L, verbose = FALSE)
        }
      )
    } else {
      FindClusters(obj, resolution = res, algorithm = algo_code, verbose = FALSE)
    }
  }
  seurat <- find_clusters_compat(seurat, best_res)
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
  cl_warnings <- list()
  if (n_samp >= 2L) {
    dom_cl <- comp[comp$n_cells >= 20L & comp$dominant_sample_pct > 85, , drop = FALSE]
    if (nrow(dom_cl) > 0L) {
      dom_labels <- sprintf("Cluster %s (%.1f%%, n=%d)", dom_cl$cluster, dom_cl$dominant_sample_pct, dom_cl$n_cells)
      cl_warnings[["single_sample_clusters"]] <- list(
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
    }
  }

  # ── Cluster quality metrics (bluster: approximate silhouette & neighbor purity) ──
  bluster_used <- FALSE
  median_sil <- NA_real_
  if (requireNamespace("bluster", quietly = TRUE) && nlevels(Idents(seurat)) >= 2L) {
    tryCatch({
      log_step(STEP, STEP_NAME, 78, "Computing cluster silhouette & purity (bluster)...")
      emb <- Embeddings(seurat, reduction = reduction_use)
      n_dims_use <- min(as.integer(params$n_pcs %||% 30L), ncol(emb))
      emb <- emb[, seq_len(n_dims_use), drop = FALSE]
      max_q_cells <- min(30000L, nrow(emb))
      q_idx <- if (nrow(emb) > max_q_cells) sort(sample.int(nrow(emb), max_q_cells)) else seq_len(nrow(emb))
      emb_sub <- emb[q_idx, , drop = FALSE]
      cl_sub  <- factor(clusters_chr[q_idx])
      sil_df  <- as.data.frame(bluster::approxSilhouette(emb_sub, clusters = cl_sub))
      pur_df  <- as.data.frame(bluster::neighborPurity(emb_sub, clusters = cl_sub))
      q_tbl <- do.call(rbind, lapply(levels(cl_sub), function(cl_id) {
        idx <- which(as.character(cl_sub) == cl_id)
        data.frame(
          cluster           = cl_id,
          n_cells_sampled   = length(idx),
          median_silhouette = round(stats::median(sil_df$width[idx], na.rm = TRUE), 4),
          mean_silhouette   = round(mean(sil_df$width[idx], na.rm = TRUE), 4),
          median_purity     = round(stats::median(pur_df$purity[idx], na.rm = TRUE), 4),
          stringsAsFactors  = FALSE
        )
      }))
      ord_q <- suppressWarnings(order(as.integer(q_tbl$cluster)))
      if (!anyNA(ord_q)) q_tbl <- q_tbl[ord_q, , drop = FALSE]
      save_csv(q_tbl, pid, "05_cluster_quality.csv")
      bluster_used <- TRUE
      median_sil <- round(stats::median(sil_df$width, na.rm = TRUE), 4)

      q_tbl$cluster_f <- factor(q_tbl$cluster, levels = rev(q_tbl$cluster))
      p_sil <- ggplot(q_tbl, aes(x = cluster_f, y = median_silhouette, fill = median_silhouette)) +
        geom_col(width = 0.72) +
        geom_hline(yintercept = 0.1, linetype = "dashed", color = "#dc2626") +
        coord_flip() +
        scale_fill_gradient2(low = "#dc2626", mid = "#f59e0b", high = "#0f766e", midpoint = 0.25,
                             name = "Silhouette") +
        labs(
          x = "Cluster",
          y = "Median approximate silhouette width",
          title = sprintf("Cluster Separation Quality (median = %.2f)", median_sil)
        ) +
        theme_bw()
      save_plot(p_sil, pid, "05_cluster_silhouette", width = 8, height = max(5, nrow(q_tbl) * 0.3 + 2))

      low_sil_frac <- mean(q_tbl$median_silhouette < 0.1, na.rm = TRUE)
      if (is.finite(low_sil_frac) && low_sil_frac > 0.3) {
        cl_warnings[["low_cluster_silhouette"]] <- list(
          severity = "info",
          title    = "部分聚类簇分离度偏低（建议复核聚类分辨率）",
          message  = sprintf(
            "%.0f%% 的聚类簇中位轮廓系数（Silhouette）低于 0.1（全局中位数 %.2f）。若非预期细分，可考虑调低 Step 05 resolution 参数。",
            low_sil_frac * 100, median_sil
          )
        )
      }
    }, error = function(e) message("bluster quality metrics skipped: ", conditionMessage(e)))
  }

  if (length(cl_warnings) > 0L) {
    w_tmp <- file.path(tempdir(), "05_clustering_warnings.json")
    writeLines(jsonlite::toJSON(cl_warnings, auto_unbox = TRUE, pretty = TRUE), w_tmp)
    oss_upload(w_tmp, sprintf("projects/%s/results/05_clustering_warnings.json", pid))
    file.remove(w_tmp)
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
      n_clusters        = nlevels(Idents(seurat)),
      resolution_used   = best_res,
      bluster_used      = bluster_used,
      median_silhouette = if (is.na(median_sil)) NULL else median_sil
    ),
    started_at = STEP_START,
    extra_pkgs = c(if (bluster_used) "bluster")
  )
  log_done(STEP, STEP_NAME, sprintf("%d clusters identified (res=%.1f).", nlevels(Idents(seurat)), best_res))
}, error = function(e) { log_error(STEP, STEP_NAME, conditionMessage(e)); quit(status = 1) })
