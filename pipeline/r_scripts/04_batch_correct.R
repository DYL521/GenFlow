suppressPackageStartupMessages({
  library(Seurat); library(harmony); library(ggplot2); library(patchwork)
})
source("utils/params.R"); source("utils/progress.R"); source("utils/oss_io.R")
source("utils/audit.R")
STEP <- 4; STEP_NAME <- "批次矫正 (Harmony)"
STEP_START <- Sys.time()

tryCatch({
  set.seed(42)
  args <- parse_args(); pid <- args$project_id; params <- load_params(args$params)

  log_step(STEP, STEP_NAME, 10, "Loading normalized object...")
  seurat <- load_seurat(pid, "03_normalized.rds")

  log_step(STEP, STEP_NAME, 25, "Running PCA...")
  seurat <- RunPCA(seurat, verbose = FALSE, npcs = params$n_pcs)

  # Backend sends integration_method (harmony|cca|rpca|none); tolerate the legacy
  # enable_harmony/harmony_enable booleans.
  method <- tolower(params$integration_method %||%
              (if (isTRUE(params$enable_harmony %||% params$harmony_enable %||% TRUE)) "harmony" else "none"))
  harmony_theta <- params$theta %||% 2
  harmony_iter  <- params$max_iter %||% 20
  batch_key <- params$batch_key %||% "sample"
  n_samples <- length(unique(seurat@meta.data[[batch_key]]))
  reduction_use <- "pca"

  run_harmony <- function(obj) {
    RunHarmony(obj, group.by.vars = batch_key, reduction.use = "pca",
               theta = harmony_theta, max_iter = harmony_iter, verbose = FALSE)
  }

  # Seurat v5 anchor integration (CCA/RPCA): split layers by batch, re-process,
  # IntegrateLayers, then re-join. LogNormalize path only; any failure (missing
  # support, SCT assay, etc.) falls back to Harmony so a run never breaks.
  run_anchor_integration <- function(obj, kind) {
    if ("SCT" %in% Assays(obj))
      stop("SCT normalization not supported for anchor integration")
    DefaultAssay(obj) <- "RNA"
    obj[["RNA"]] <- split(obj[["RNA"]], f = obj@meta.data[[batch_key]])
    obj <- NormalizeData(obj, verbose = FALSE)
    obj <- FindVariableFeatures(obj, verbose = FALSE)
    obj <- ScaleData(obj, verbose = FALSE)
    obj <- RunPCA(obj, npcs = params$n_pcs, verbose = FALSE)
    new_red <- paste0("integrated.", kind)
    obj <- IntegrateLayers(object = obj,
      method = if (kind == "cca") CCAIntegration else RPCAIntegration,
      orig.reduction = "pca", new.reduction = new_red, verbose = FALSE)
    obj[["RNA"]] <- JoinLayers(obj[["RNA"]])
    list(obj = obj, reduction = new_red)
  }

  if (n_samples <= 1) {
    log_step(STEP, STEP_NAME, 50, "Single sample — skipping integration.")
  } else if (method %in% c("cca", "rpca")) {
    log_step(STEP, STEP_NAME, 45, sprintf("Running %s integration on '%s' (%d batches)...",
             toupper(method), batch_key, n_samples))
    res <- tryCatch(run_anchor_integration(seurat, method), error = function(e) {
      log_step(STEP, STEP_NAME, 48, sprintf("%s integration failed (%s) — falling back to Harmony.",
               toupper(method), conditionMessage(e)))
      NULL
    })
    if (!is.null(res)) { seurat <- res$obj; reduction_use <- res$reduction }
    else { seurat <- run_harmony(seurat); reduction_use <- "harmony"; method <- "harmony" }
  } else if (method == "harmony") {
    log_step(STEP, STEP_NAME, 50, sprintf("Running Harmony on batch_key='%s' (%d batches, theta=%.1f)...",
             batch_key, n_samples, harmony_theta))
    seurat <- tryCatch({ s <- run_harmony(seurat); reduction_use <- "harmony"; s },
      error = function(e) {
        log_step(STEP, STEP_NAME, 50, sprintf("Harmony failed (%s) — using PCA.", conditionMessage(e)))
        seurat
      })
  } else {
    log_step(STEP, STEP_NAME, 50, "Integration disabled — using PCA.")
  }

  log_step(STEP, STEP_NAME, 72, "Running UMAP and quantitative batch mixing QC...")
  seurat <- RunUMAP(seurat, reduction = reduction_use, dims = 1:params$n_pcs, verbose = FALSE)

  # Downsample for visual comparison & kNN mixing metrics so large cohorts stay fast.
  plot_cells <- min(30000L, ncol(seurat))
  plot_idx   <- if (ncol(seurat) > plot_cells) sort(sample.int(ncol(seurat), plot_cells)) else seq_len(ncol(seurat))
  plot_obj   <- seurat[, plot_idx]

  # Quantitative kNN batch mixing entropy (0..1, higher = better sample mixing)
  # and local group purity (0..1) before vs after integration.
  compute_knn_mixing <- function(emb, sample_vec, group_vec, k = 30L) {
    n <- nrow(emb)
    k_use <- min(as.integer(k), n - 1L)
    if (k_use < 5L) return(NULL)
    nn <- BiocNeighbors::findKNN(emb, k = k_use)$index
    n_samp <- length(unique(sample_vec))
    max_ent <- if (n_samp > 1L) log(n_samp) else 1
    s_int <- as.integer(factor(sample_vec))
    g_int <- as.integer(factor(group_vec))
    ent <- apply(nn, 1L, function(idx) {
      p <- tabulate(s_int[idx], nbins = n_samp) / k_use
      p <- p[p > 0]
      -sum(p * log(p)) / max_ent
    })
    grp_pur <- vapply(seq_len(n), function(i) {
      mean(g_int[nn[i, ]] == g_int[i])
    }, numeric(1))
    list(
      median_batch_entropy = round(stats::median(ent), 4),
      mean_batch_entropy   = round(mean(ent), 4),
      median_group_purity  = round(stats::median(grp_pur), 4)
    )
  }

  batch_mixing_stats <- list()
  if (n_samples > 1L && requireNamespace("BiocNeighbors", quietly = TRUE)) {
    tryCatch({
      m_cells <- min(15000L, ncol(seurat))
      m_idx   <- if (ncol(seurat) > m_cells) sort(sample.int(ncol(seurat), m_cells)) else seq_len(ncol(seurat))
      s_vec   <- as.character(seurat@meta.data[[batch_key]][m_idx])
      g_vec   <- as.character(seurat@meta.data$group[m_idx])
      dims_use <- seq_len(min(params$n_pcs, ncol(Embeddings(seurat, "pca"))))
      pca_m   <- compute_knn_mixing(Embeddings(seurat, "pca")[m_idx, dims_use, drop = FALSE], s_vec, g_vec)
      rows    <- list()
      if (!is.null(pca_m)) {
        batch_mixing_stats$before_pca <- pca_m
        rows[[1L]] <- data.frame(
          space                = "Before (PCA)",
          median_batch_entropy = pca_m$median_batch_entropy,
          mean_batch_entropy   = pca_m$mean_batch_entropy,
          median_group_purity  = pca_m$median_group_purity,
          stringsAsFactors     = FALSE
        )
      }
      if (reduction_use != "pca" && reduction_use %in% Reductions(seurat)) {
        int_dims <- seq_len(min(params$n_pcs, ncol(Embeddings(seurat, reduction_use))))
        int_m    <- compute_knn_mixing(
          Embeddings(seurat, reduction_use)[m_idx, int_dims, drop = FALSE], s_vec, g_vec
        )
        if (!is.null(int_m)) {
          batch_mixing_stats$after_integrated <- int_m
          rows[[length(rows) + 1L]] <- data.frame(
            space                = sprintf("After (%s)", toupper(method)),
            median_batch_entropy = int_m$median_batch_entropy,
            mean_batch_entropy   = int_m$mean_batch_entropy,
            median_group_purity  = int_m$median_group_purity,
            stringsAsFactors     = FALSE
          )
        }
      }
      if (length(rows) > 0L) {
        save_csv(do.call(rbind, rows), pid, "04_batch_metrics.csv")
      }
    }, error = function(e) message("batch mixing metrics skipped: ", conditionMessage(e)))
  }

  # Before-vs-after UMAP comparison when integration actually ran.
  p_after <- DimPlot(plot_obj, reduction = "umap", group.by = "sample") +
    ggtitle(sprintf("After (%s) by Sample", toupper(reduction_use)))
  p_group <- DimPlot(plot_obj, reduction = "umap", group.by = "group") +
    ggtitle("After by Group")
  if (n_samples > 1L && reduction_use != "pca") {
    p_combined <- tryCatch({
      plot_obj <- RunUMAP(plot_obj, reduction = "pca", dims = 1:params$n_pcs,
                          reduction.name = "umap_unintegrated", verbose = FALSE)
      p_before <- DimPlot(plot_obj, reduction = "umap_unintegrated", group.by = "sample") +
        ggtitle("Before (PCA) by Sample")
      p_before | p_after | p_group
    }, error = function(e) {
      message("Before-correction UMAP skipped: ", conditionMessage(e))
      p_after | p_group
    })
    save_plot(p_combined, pid, "04_batch_umap", width = 18, height = 6)
  } else {
    save_plot(p_after | p_group, pid, "04_batch_umap", width = 14, height = 6)
  }

  # Elbow plot
  p_elbow <- ElbowPlot(seurat, ndims = params$n_pcs)
  save_plot(p_elbow, pid, "04_elbow_plot", width = 8, height = 5)

  # Per-PC variance table backing the elbow plot (how much each PC explains).
  pca_sd <- tryCatch(Seurat::Stdev(seurat, reduction = "pca"), error = function(e) numeric(0))
  if (length(pca_sd) > 0) {
    pctvar <- pca_sd^2 / sum(pca_sd^2) * 100
    save_csv(
      data.frame(
        PC             = seq_along(pca_sd),
        stdev          = round(pca_sd, 4),
        pct_variance   = round(pctvar, 3),
        cumulative_pct = round(cumsum(pctvar), 3)
      ),
      pid, "04_pca_variance.csv"
    )
  }

  seurat@misc$reduction_use <- reduction_use
  save_seurat(seurat, pid, "04_corrected.rds")

  write_audit(pid, STEP, STEP_NAME,
    params_used = list(
      integration_method = method,
      batch_key      = batch_key,
      n_pcs          = params$n_pcs,
      theta          = harmony_theta,
      max_iter       = harmony_iter
    ),
    stats = list(
      method       = reduction_use,
      n_pcs_used   = params$n_pcs,
      n_batches    = length(unique(seurat@meta.data[[batch_key]])),
      batch_mixing = batch_mixing_stats
    ),
    started_at = STEP_START,
    extra_pkgs = "harmony"
  )
  log_done(STEP, STEP_NAME, sprintf("Reduction: %s. UMAP computed.", reduction_use))
}, error = function(e) { log_error(STEP, STEP_NAME, conditionMessage(e)); quit(status = 1) })
