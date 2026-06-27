suppressPackageStartupMessages({
  library(Seurat); library(clustree); library(ggplot2); library(patchwork)
})
source("utils/params.R"); source("utils/progress.R"); source("utils/oss_io.R")
source("utils/audit.R")
STEP <- 5; STEP_NAME <- "降维 & 聚类"
STEP_START <- Sys.time()

tryCatch({
  args <- parse_args(); pid <- args$project_id; params <- load_params(args$params)

  log_step(STEP, STEP_NAME, 10, "Loading corrected object...")
  seurat <- load_seurat(pid, "04_corrected.rds")
  reduction_use <- seurat@misc$reduction_use %||% "pca"

  log_step(STEP, STEP_NAME, 25, "Finding neighbors...")
  seurat <- FindNeighbors(seurat, reduction = reduction_use,
                          dims = 1:params$n_pcs, verbose = FALSE)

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

  log_step(STEP, STEP_NAME, 40, sprintf("Running clustree (%s) to select optimal resolution...", cluster_algo))
  resolutions <- seq(0.1, 1.2, by = 0.1)
  for (res in resolutions) {
    seurat <- FindClusters(seurat, resolution = res, algorithm = algo_code, verbose = FALSE)
  }
  # FindClusters names its columns after the active assay's SNN graph
  # (`<assay>_snn_res.<r>`). With SCTransform the assay is "SCT", not "RNA", so
  # a hardcoded "RNA_snn_res." prefix matched nothing and clustree aborted with
  # "Less than two column names matched the prefix". Derive it from the assay.
  snn_prefix <- paste0(DefaultAssay(seurat), "_snn_res.")
  p_tree <- clustree(seurat, prefix = snn_prefix)
  save_plot(p_tree, pid, "05_clustree", width = 10, height = 12)

  # Use user-specified or default resolution
  best_res  <- params$resolution
  res_col   <- sprintf("%s%.1f", snn_prefix, best_res)
  if (!res_col %in% colnames(seurat@meta.data)) res_col <- paste0(snn_prefix, "0.5")
  Idents(seurat) <- seurat@meta.data[[res_col]]
  seurat$seurat_clusters <- Idents(seurat)

  log_step(STEP, STEP_NAME, 70, sprintf("Resolution %.1f → %d clusters.", best_res, nlevels(Idents(seurat))))

  p_umap <- DimPlot(seurat, reduction = "umap", label = TRUE, label.size = 4) +
    ggtitle(sprintf("UMAP Clusters (res=%.1f)", best_res)) +
    theme(legend.position = "none")
  p_group <- DimPlot(seurat, reduction = "umap", group.by = "group") +
    ggtitle("By Group")
  save_plot(p_umap | p_group, pid, "05_umap_clusters", width = 14, height = 6)

  save_seurat(seurat, pid, "05_clustered.rds")

  write_audit(pid, STEP, STEP_NAME,
    params_used = list(
      n_pcs        = params$n_pcs,
      resolution   = best_res,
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
