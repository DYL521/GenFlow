suppressPackageStartupMessages({
  library(Seurat); library(ggplot2); library(patchwork)
})
source("utils/params.R"); source("utils/progress.R"); source("utils/oss_io.R")
source("utils/audit.R")
STEP <- 2; STEP_NAME <- "质量控制"
STEP_START <- Sys.time()

tryCatch({
  args <- parse_args(); pid <- args$project_id; params <- load_params(args$params)

  log_step(STEP, STEP_NAME, 10, "Loading parsed object...")
  seurat <- load_seurat(pid, "01_parsed.rds")

  log_step(STEP, STEP_NAME, 20, "Computing QC metrics...")
  seurat[["percent.mt"]] <- PercentageFeatureSet(seurat, pattern = "^MT-")
  seurat[["percent.hb"]] <- PercentageFeatureSet(seurat, pattern = "^HB[AB]")

  # Pre-filter violin plots
  p_pre <- VlnPlot(seurat, features = c("nFeature_RNA","nCount_RNA","percent.mt"),
                   group.by = "sample", ncol = 3, pt.size = 0) &
    theme(axis.text.x = element_text(angle = 45, hjust = 1))
  save_plot(p_pre, pid, "02_qc_prefilter", width = 14, height = 5)

  # Backend sends max_mt_pct; tolerate the legacy mt_pct key as a fallback.
  mt_thr <- params$max_mt_pct %||% params$mt_pct %||% 25
  # Hemoglobin% upper bound; default 100 = off (filter only when user lowers it).
  hb_thr <- params$max_percent_hb %||% 100
  log_step(STEP, STEP_NAME, 60, sprintf("Filtering: min_genes=%d max_genes=%d mt_pct=%.1f%% hb_pct=%.1f%%...",
           params$min_genes, params$max_genes, mt_thr, hb_thr))
  n_before <- ncol(seurat)
  seurat <- subset(seurat,
    subset = nFeature_RNA >= params$min_genes &
             nFeature_RNA <= params$max_genes &
             percent.mt   <= mt_thr &
             percent.hb   <= hb_thr)
  n_after <- ncol(seurat)

  p_post <- VlnPlot(seurat, features = c("nFeature_RNA","nCount_RNA","percent.mt"),
                    group.by = "sample", ncol = 3, pt.size = 0) &
    theme(axis.text.x = element_text(angle = 45, hjust = 1))
  save_plot(p_post, pid, "02_qc_postfilter", width = 14, height = 5)

  # Scatter: nCount vs nFeature colored by percent.mt
  p_scatter <- FeatureScatter(seurat, feature1 = "nCount_RNA", feature2 = "nFeature_RNA",
                               group.by = "sample") +
    theme(legend.position = "right")
  save_plot(p_scatter, pid, "02_qc_scatter", width = 10, height = 6)

  log_step(STEP, STEP_NAME, 90, "Saving filtered object...")
  save_seurat(seurat, pid, "02_filtered.rds")

  write_audit(pid, STEP, STEP_NAME,
    params_used = list(
      min_genes     = params$min_genes,
      max_genes     = params$max_genes,
      mt_pct        = mt_thr,
      hb_pct        = hb_thr,
      doubletfinder = isTRUE(params$doubletfinder)
    ),
    stats = list(
      cells_before  = n_before,
      cells_after   = n_after,
      retention_pct = round(n_after / n_before * 100, 1)
    ),
    started_at = STEP_START
  )
  log_done(STEP, STEP_NAME, sprintf("Filtered: %d → %d cells (removed %d).", n_before, n_after, n_before - n_after))
}, error = function(e) { log_error(STEP, STEP_NAME, conditionMessage(e)); quit(status = 1) })
