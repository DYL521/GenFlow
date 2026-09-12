suppressPackageStartupMessages({
  library(Seurat); library(harmony); library(ggplot2); library(patchwork)
})
source("utils/params.R"); source("utils/progress.R"); source("utils/oss_io.R")
source("utils/audit.R")
STEP <- 4; STEP_NAME <- "批次矫正 (Harmony)"
STEP_START <- Sys.time()

tryCatch({
  args <- parse_args(); pid <- args$project_id; params <- load_params(args$params)

  log_step(STEP, STEP_NAME, 10, "Loading normalized object...")
  seurat <- load_seurat(pid, "03_normalized.rds")

  log_step(STEP, STEP_NAME, 25, "Running PCA...")
  seurat <- RunPCA(seurat, verbose = FALSE, npcs = params$n_pcs)

  # Backend sends enable_harmony; tolerate legacy harmony_enable.
  enable_harmony <- params$enable_harmony %||% params$harmony_enable %||% TRUE
  harmony_theta  <- params$theta %||% 2
  harmony_iter   <- params$max_iter %||% 20
  n_samples <- length(unique(seurat@meta.data[[params$batch_key]]))

  if (isTRUE(enable_harmony) && n_samples > 1) {
    log_step(STEP, STEP_NAME, 50, sprintf("Running Harmony on batch_key='%s' (%d batches, theta=%.1f)...",
             params$batch_key, n_samples, harmony_theta))
    seurat <- RunHarmony(seurat, group.by.vars = params$batch_key,
                         reduction.use = "pca", theta = harmony_theta,
                         max_iter = harmony_iter, verbose = FALSE)
    reduction_use <- "harmony"
  } else {
    log_step(STEP, STEP_NAME, 50, "Single sample — skipping Harmony.")
    reduction_use <- "pca"
  }

  log_step(STEP, STEP_NAME, 75, "Running UMAP for QC visualization...")
  seurat <- RunUMAP(seurat, reduction = reduction_use, dims = 1:params$n_pcs, verbose = FALSE)

  p_before <- DimPlot(seurat, reduction = "umap", group.by = "sample") +
    ggtitle("Before/After Batch Correction (by sample)")
  p_group  <- DimPlot(seurat, reduction = "umap", group.by = "group") +
    ggtitle("By Group")
  save_plot(p_before | p_group, pid, "04_batch_umap", width = 14, height = 6)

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
      harmony_enable = enable_harmony,
      batch_key      = params$batch_key,
      n_pcs          = params$n_pcs,
      theta          = harmony_theta,
      max_iter       = harmony_iter
    ),
    stats = list(
      method     = reduction_use,
      n_pcs_used = params$n_pcs,
      n_batches  = length(unique(seurat@meta.data[[params$batch_key]]))
    ),
    started_at = STEP_START,
    extra_pkgs = "harmony"
  )
  log_done(STEP, STEP_NAME, sprintf("Reduction: %s. UMAP computed.", reduction_use))
}, error = function(e) { log_error(STEP, STEP_NAME, conditionMessage(e)); quit(status = 1) })
