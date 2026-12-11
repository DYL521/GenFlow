suppressPackageStartupMessages({
  library(Seurat); library(ggplot2); library(patchwork)
})
source("utils/params.R"); source("utils/progress.R"); source("utils/oss_io.R")
source("utils/audit.R")
STEP <- 2; STEP_NAME <- "质量控制"
STEP_START <- Sys.time()

# Optional QC enhancements — soft-degrade if the package isn't in the image so a
# worker built without them still completes QC.
has_scdbl   <- requireNamespace("scDblFinder", quietly = TRUE) &&
               requireNamespace("SingleCellExperiment", quietly = TRUE)
has_decontx <- requireNamespace("celda", quietly = TRUE)
has_scater  <- requireNamespace("scater", quietly = TRUE) &&
               requireNamespace("SingleCellExperiment", quietly = TRUE)

tryCatch({
  args <- parse_args(); pid <- args$project_id; params <- load_params(args$params)

  log_step(STEP, STEP_NAME, 10, "Loading parsed object...")
  seurat <- load_seurat(pid, "01_parsed.rds")
  # Unify per-sample count layers so the SCE-based tools below see one matrix.
  seurat <- tryCatch(JoinLayers(seurat), error = function(e) seurat)
  n_initial <- ncol(seurat)

  # ── Doublet removal (scDblFinder) ───────────────────────────────────────────
  # Detect and drop droplets that captured two cells. Run per-sample via
  # `samples=` (fast, no pK sweep) on raw counts before decontamination/QC.
  doublet_enable <- isTRUE(params$doublet_enable %||% TRUE)
  doublet_stats <- list(enabled = doublet_enable && has_scdbl)
  if (doublet_enable && has_scdbl) {
    tryCatch({
      log_step(STEP, STEP_NAME, 14, "Detecting doublets (scDblFinder)...")
      sce <- SingleCellExperiment::SingleCellExperiment(
        list(counts = GetAssayData(seurat, assay = "RNA", layer = "counts")))
      set.seed(42)
      sce <- scDblFinder::scDblFinder(sce, samples = seurat$sample)
      seurat$scDblFinder_class <- as.character(sce$scDblFinder.class)
      seurat$scDblFinder_score <- sce$scDblFinder.score
      n_before_db <- ncol(seurat)
      per_sample <- as.data.frame.matrix(table(seurat$sample, seurat$scDblFinder_class))
      seurat <- seurat[, seurat$scDblFinder_class == "singlet"]
      doublet_stats <- list(enabled = TRUE,
        n_doublets = n_before_db - ncol(seurat),
        doublet_pct = round(100 * (n_before_db - ncol(seurat)) / n_before_db, 2))
      per_sample$doublet_pct <- round(100 * (per_sample$doublet %||% 0) /
                                        rowSums(per_sample), 2)
      per_sample$sample <- rownames(per_sample)
      save_csv(per_sample, pid, "02_doublet_rate.csv")
      log_step(STEP, STEP_NAME, 22, sprintf("Removed %d doublets (%.1f%%).",
               doublet_stats$n_doublets, doublet_stats$doublet_pct))
    }, error = function(e) message("scDblFinder skipped: ", conditionMessage(e)))
  }

  # ── Ambient RNA decontamination (decontX) ───────────────────────────────────
  # Liver hepatocyte transcripts (ALB, etc.) leak into every droplet as ambient
  # RNA, inflating hepatocyte scores everywhere and pushing real EC/immune
  # clusters to "Unknown". decontX estimates and removes that contamination from
  # the (filtered) count matrix — SoupX is not usable here as we lack raw droplets.
  decontx_enable <- isTRUE(params$decontx_enable %||% TRUE)
  contam_stats <- list(enabled = decontx_enable && has_decontx)
  if (decontx_enable && has_decontx) {
    tryCatch({
      log_step(STEP, STEP_NAME, 26, "Estimating ambient RNA (decontX)...")
      set.seed(42)
      dx <- celda::decontX(GetAssayData(seurat, assay = "RNA", layer = "counts"),
                           batch = seurat$sample)
      seurat$decontX_contamination <- dx$contamination
      dec_counts <- round(dx$decontXcounts)
      seurat <- SetAssayData(seurat, assay = "RNA", layer = "counts",
                             new.data = as(dec_counts, "CsparseMatrix"))
      contam_stats <- list(enabled = TRUE,
        mean_contamination = round(mean(dx$contamination, na.rm = TRUE), 3))
      p_contam <- VlnPlot(seurat, features = "decontX_contamination",
                          group.by = "sample", pt.size = 0) +
        theme(axis.text.x = element_text(angle = 45, hjust = 1), legend.position = "none") +
        ggtitle("Ambient RNA contamination (decontX)")
      save_plot(p_contam, pid, "02_decontx_contamination", width = 12, height = 5)
      log_step(STEP, STEP_NAME, 34, sprintf("decontX mean contamination %.1f%%.",
               100 * contam_stats$mean_contamination))
    }, error = function(e) message("decontX skipped: ", conditionMessage(e)))
  }

  log_step(STEP, STEP_NAME, 40, "Computing QC metrics...")
  # Recompute nCount_RNA / nFeature_RNA from the actual count matrix after
  # decontX/doublet filtering. The metadata columns can become out of sync
  # with the matrix (e.g. decontX may zero out all counts for a droplet), and
  # downstream normalization checks the matrix, not the metadata.
  seurat[["nCount_RNA"]]   <- as.numeric(colSums(GetAssayData(seurat, assay = "RNA", layer = "counts")))
  seurat[["nFeature_RNA"]] <- as.numeric(colSums(GetAssayData(seurat, assay = "RNA", layer = "counts") > 0))
  # Mito/hemoglobin gene symbols differ by species: human is upper-case
  # (MT-/HBA/HBB), mouse is title-case (mt-/Hba/Hbb). Using the human pattern on
  # mouse data returns 0% and silently disables mito filtering.
  org <- params$organism %||% params$species %||% "human"
  mt_pattern <- if (org == "mouse") "^mt-" else "^MT-"
  hb_pattern <- if (org == "mouse") "^Hb[ab]" else "^HB[AB]"
  seurat[["percent.mt"]]   <- PercentageFeatureSet(seurat, pattern = mt_pattern)
  seurat[["percent.hb"]]   <- PercentageFeatureSet(seurat, pattern = hb_pattern)

  # ── Dissociation stress gene score (v1.2.0) ─────────────────────────────────
  # Enzymatic tissue dissociation induces immediate-early (FOS/JUN/ATF3/EGR1)
  # and heat-shock (HSPA1A/HSP90AA1) stress transcripts. Quantifying this per
  # cell flags over-digested samples without silently dropping cells.
  dissoc_enable <- isTRUE(params$dissociation_score %||% TRUE)
  dissoc_genes_human <- c(
    "FOS", "FOSB", "JUN", "JUNB", "JUND", "ATF3", "EGR1",
    "HSPA1A", "HSPA1B", "HSP90AA1", "HSP90AB1", "DUSP1",
    "IER2", "ZFP36", "BTG2", "NR4A1"
  )
  to_title <- function(x) paste0(toupper(substring(x, 1L, 1L)), tolower(substring(x, 2L)))
  dissoc_candidates <- if (org == "mouse") to_title(dissoc_genes_human) else dissoc_genes_human
  dissoc_genes <- intersect(dissoc_candidates, rownames(seurat))
  dissoc_computed <- FALSE
  if (dissoc_enable && length(dissoc_genes) >= 3L) {
    seurat[["percent.stress"]] <- PercentageFeatureSet(seurat, features = dissoc_genes)
    dissoc_computed <- TRUE
  }

  # Pre-filter violin plots
  p_pre <- VlnPlot(seurat, features = c("nFeature_RNA","nCount_RNA","percent.mt"),
                   group.by = "sample", ncol = 3, pt.size = 0) &
    theme(axis.text.x = element_text(angle = 45, hjust = 1))
  save_plot(p_pre, pid, "02_qc_prefilter", width = 14, height = 5)

  # Backend sends max_mt_pct; tolerate the legacy mt_pct key as a fallback.
  mt_thr <- params$max_mt_pct %||% params$mt_pct %||% 25
  # Hemoglobin% upper bound; default 100 = off (filter only when user lowers it).
  hb_thr <- params$max_percent_hb %||% 100
  qc_method <- tolower(params$qc_method %||% "fixed")
  nmads     <- params$qc_nmads %||% 3
  n_before <- ncol(seurat)
  # Snapshot pre-filter per-cell QC metrics so the summary table below can
  # report before/after medians per sample (backs the 02_qc_* figures).
  qc_pre_md <- seurat@meta.data[, c("sample", "nFeature_RNA", "nCount_RNA", "percent.mt")]

  # Per-sample MAD outlier flag (OSCA-style isOutlier): median ± nmads*MAD within
  # each sample, so batch depth differences don't dominate. Counts/features use a
  # log scale; percent.mt is upper-tail only. Degenerate (MAD=0) samples keep all.
  mad_out <- function(x, type, use_log) {
    v <- if (use_log) log1p(x) else x
    med <- median(v, na.rm = TRUE); m <- mad(v, center = med, na.rm = TRUE)
    if (!is.finite(m) || m == 0) return(rep(FALSE, length(v)))
    lo <- med - nmads * m; hi <- med + nmads * m
    (type != "higher" & v < lo) | (type != "lower" & v > hi)
  }
  per_sample_out <- function(metric, type, use_log) {
    md <- seurat@meta.data; flag <- logical(nrow(md))
    for (idx in split(seq_len(nrow(md)), md$sample)) flag[idx] <- mad_out(md[[metric]][idx], type, use_log)
    flag
  }

  scater_used <- FALSE
  if (qc_method == "scater_mad") {
    if (has_scater) {
      log_step(
        STEP, STEP_NAME, 60,
        sprintf("Multivariate MAD QC via scater::isOutlier (nmads=%.1f); hb_pct=%.1f%%...", nmads, hb_thr)
      )
      bad <- tryCatch({
        batch_vec <- as.character(seurat$sample)
        low_feat_out <- as.logical(scater::isOutlier(
          seurat$nFeature_RNA, nmads = nmads, type = "lower", log = TRUE, batch = batch_vec
        ))
        low_cnt_out  <- as.logical(scater::isOutlier(
          seurat$nCount_RNA, nmads = nmads, type = "lower", log = TRUE, batch = batch_vec
        ))
        high_mt_out  <- as.logical(scater::isOutlier(
          seurat$percent.mt, nmads = nmads, type = "higher", log = FALSE, batch = batch_vec
        ))
        scater_used <<- TRUE
        low_feat_out | low_cnt_out | high_mt_out | (seurat$nCount_RNA <= 0) | (seurat$percent.hb > hb_thr)
      }, error = function(e) {
        message("scater::isOutlier failed (", conditionMessage(e), ") — falling back to built-in per-sample MAD.")
        per_sample_out("nFeature_RNA", "lower",  TRUE) |
          per_sample_out("nCount_RNA",   "lower",  TRUE) |
          per_sample_out("percent.mt",   "higher", FALSE) |
          (seurat$nCount_RNA <= 0) |
          (seurat$percent.hb  > hb_thr)
      })
      seurat <- seurat[, !bad]
    } else {
      log_step(
        STEP, STEP_NAME, 60,
        sprintf("scater not installed — falling back to per-sample MAD (nmads=%.1f)...", nmads)
      )
      bad <- per_sample_out("nFeature_RNA", "lower",  TRUE) |
             per_sample_out("nCount_RNA",   "lower",  TRUE) |
             per_sample_out("percent.mt",   "higher", FALSE) |
             (seurat$nCount_RNA <= 0) |
             (seurat$percent.hb  > hb_thr)
      seurat <- seurat[, !bad]
    }
  } else if (qc_method == "adaptive") {
    log_step(STEP, STEP_NAME, 60, sprintf("Adaptive QC (per-sample MAD, nmads=%.1f); hb_pct=%.1f%%...", nmads, hb_thr))
    bad <- per_sample_out("nFeature_RNA", "lower",  TRUE) |
           per_sample_out("nCount_RNA",   "lower",  TRUE) |
           per_sample_out("percent.mt",   "higher", FALSE) |
           (seurat$nCount_RNA <= 0) |
           (seurat$percent.hb  > hb_thr)
    seurat <- seurat[, !bad]
  } else {
    log_step(STEP, STEP_NAME, 60, sprintf("Filtering: min_genes=%d max_genes=%d mt_pct=%.1f%% hb_pct=%.1f%%...",
             params$min_genes, params$max_genes, mt_thr, hb_thr))
    seurat <- subset(seurat,
      subset = nFeature_RNA >= params$min_genes &
               nFeature_RNA <= params$max_genes &
               nCount_RNA   >  0 &
               percent.mt   <= mt_thr &
               percent.hb   <= hb_thr)
  }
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
  # Final guard: drop any cells whose count matrix sums to zero. decontX can
  # remove all counts from a droplet while leaving it in the object; this breaks
  # SCTransform / LogNormalize downstream with log(0) = -Inf errors.
  final_counts <- GetAssayData(seurat, assay = "RNA", layer = "counts")
  zero_umi_cells <- as.numeric(colSums(final_counts)) <= 0
  if (any(zero_umi_cells)) {
    n_zero <- sum(zero_umi_cells)
    message(sprintf("Warning: %d cells with zero total UMI removed before saving filtered object", n_zero))
    seurat <- seurat[, !zero_umi_cells]
    n_after <- ncol(seurat)
  }
  # ── Per-sample QC summary table (backs 02_qc_prefilter/postfilter/scatter) ──
  qc_post_md  <- seurat@meta.data
  samples_all <- sort(unique(as.character(qc_pre_md$sample)))
  med <- function(md, col, s) round(median(md[[col]][md$sample == s]), 2)
  cnt <- function(md, s) sum(md$sample == s)
  qc_summary <- data.frame(
    sample               = samples_all,
    n_prefilter          = vapply(samples_all, function(s) cnt(qc_pre_md, s), integer(1)),
    n_postfilter         = vapply(samples_all, function(s) cnt(qc_post_md, s), integer(1)),
    median_nFeature_pre  = vapply(samples_all, function(s) med(qc_pre_md, "nFeature_RNA", s), numeric(1)),
    median_nFeature_post = vapply(samples_all, function(s) med(qc_post_md, "nFeature_RNA", s), numeric(1)),
    median_pct_mt_pre    = vapply(samples_all, function(s) med(qc_pre_md, "percent.mt", s), numeric(1)),
    median_pct_mt_post   = vapply(samples_all, function(s) med(qc_post_md, "percent.mt", s), numeric(1)),
    stringsAsFactors = FALSE
  )
  qc_summary$pct_retained <- round(100 * qc_summary$n_postfilter / qc_summary$n_prefilter, 1)
  if (dissoc_computed && "percent.stress" %in% colnames(qc_post_md)) {
    qc_summary$median_pct_stress_post <- vapply(
      samples_all, function(s) med(qc_post_md, "percent.stress", s), numeric(1)
    )
  }
  save_csv(qc_summary, pid, "02_qc_summary.csv")

  dissoc_summary <- NULL
  if (dissoc_computed && "percent.stress" %in% colnames(seurat@meta.data) && ncol(seurat) > 0) {
    tryCatch({
      p_stress <- VlnPlot(seurat, features = "percent.stress", group.by = "sample", pt.size = 0) +
        geom_hline(yintercept = 5, linetype = "dashed", color = "#DC2626", linewidth = 0.5) +
        theme(axis.text.x = element_text(angle = 45, hjust = 1), legend.position = "none") +
        ggtitle("Dissociation Stress Transcripts (FOS/JUN/HSP %)")
      save_plot(p_stress, pid, "02_dissociation_stress", width = 12, height = 5)

      dissoc_summary <- data.frame(
        sample             = samples_all,
        n_cells            = vapply(samples_all, function(s) cnt(qc_post_md, s), integer(1)),
        median_pct_stress  = vapply(samples_all, function(s) med(qc_post_md, "percent.stress", s), numeric(1)),
        mean_pct_stress    = vapply(samples_all, function(s) {
          round(mean(qc_post_md$percent.stress[qc_post_md$sample == s], na.rm = TRUE), 2)
        }, numeric(1)),
        high_stress_pct    = vapply(samples_all, function(s) {
          v <- qc_post_md$percent.stress[qc_post_md$sample == s]
          if (length(v) == 0) return(0)
          round(100 * mean(v > 5, na.rm = TRUE), 1)
        }, numeric(1)),
        stringsAsFactors = FALSE
      )
      save_csv(dissoc_summary, pid, "02_dissociation_summary.csv")
    }, error = function(e) message("Dissociation stress summary skipped: ", conditionMessage(e)))
  }

  # Automated per-sample QC outlier guardrails (P0).
  qc_warnings <- list()
  low_feat <- qc_summary$sample[!is.na(qc_summary$median_nFeature_post) & qc_summary$median_nFeature_post < 400]
  if (length(low_feat) > 0) {
    qc_warnings[["low_gene_complexity"]] <- list(
      severity = "high",
      title    = "检测到低基因复杂度离群样本",
      samples  = as.list(low_feat),
      message  = sprintf(
        "样本 %s 质控后中位检测基因数低于 400，提示可能存在 RNA 降解、空液滴或重度环境污染，建议在分组配置中排除后重跑。",
        paste(low_feat, collapse = "、")
      )
    )
  }
  low_ret <- qc_summary$sample[!is.na(qc_summary$pct_retained) & qc_summary$pct_retained < 40]
  if (length(low_ret) > 0) {
    qc_warnings[["low_qc_retention"]] <- list(
      severity = "high",
      title    = "检测到极低质控留存率样本",
      samples  = as.list(low_ret),
      message  = sprintf(
        "样本 %s 质控留存率低于 40%%，可能引入批次偏倚，建议核查原始测序质量或排除该样本。",
        paste(low_ret, collapse = "、")
      )
    )
  }
  high_mt <- qc_summary$sample[!is.na(qc_summary$median_pct_mt_post) & qc_summary$median_pct_mt_post > 10]
  if (length(high_mt) > 0) {
    qc_warnings[["high_mito_residual"]] <- list(
      severity = "medium",
      title    = "部分样本线粒体比例偏高",
      samples  = as.list(high_mt),
      message  = sprintf(
        "样本 %s 质控后中位线粒体比例仍高于 10%%，建议留意是否存在解离应激或细胞凋亡偏倚。",
        paste(high_mt, collapse = "、")
      )
    )
  }
  if (nrow(qc_summary) >= 3 && sum(qc_summary$n_postfilter) > 0) {
    shares <- qc_summary$n_postfilter / sum(qc_summary$n_postfilter)
    dominant <- qc_summary$sample[shares > 0.4]
    if (length(dominant) > 0) {
      qc_warnings[["sample_cell_imbalance"]] <- list(
        severity = "medium",
        title    = "单样本细胞数占比过高",
        samples  = as.list(dominant),
        message  = sprintf(
          "样本 %s 占质控后全队列细胞数超过 40%%，可能主导聚类与降维结构，建议结合每样本比例图评估稳健性。",
          paste(dominant, collapse = "、")
        )
      )
    }
  }
  if (!is.null(dissoc_summary)) {
    high_stress <- dissoc_summary$sample[!is.na(dissoc_summary$high_stress_pct) & dissoc_summary$high_stress_pct > 20]
    if (length(high_stress) > 0) {
      qc_warnings[["dissociation_stress"]] <- list(
        severity = "medium",
        title    = "检测到较高解离应激信号样本",
        samples  = as.list(high_stress),
        message  = sprintf(
          "样本 %s 中超过 20%% 细胞的解离应激基因（FOS/JUN/HSP 等）占比 >5%%，提示酶解消化时间偏长，解读差异表达时请留意应激基因伪信号。",
          paste(high_stress, collapse = "、")
        )
      )
    }
  }
  if (length(qc_warnings) > 0) {
    qw_tmp <- file.path(tempdir(), "02_qc_warnings.json")
    writeLines(jsonlite::toJSON(qc_warnings, auto_unbox = TRUE, pretty = TRUE), qw_tmp)
    oss_upload(qw_tmp, sprintf("projects/%s/results/02_qc_warnings.json", pid))
    file.remove(qw_tmp)
  }

  save_seurat(seurat, pid, "02_filtered.rds")

  write_audit(pid, STEP, STEP_NAME,
    params_used = list(
      qc_method          = qc_method,
      qc_nmads           = nmads,
      min_genes          = params$min_genes,
      max_genes          = params$max_genes,
      mt_pct             = mt_thr,
      hb_pct             = hb_thr,
      doublet_enable     = doublet_enable,
      decontx_enable     = decontx_enable,
      dissociation_score = dissoc_enable
    ),
    stats = list(
      cells_before         = n_initial,
      cells_after_doublets = n_before,
      cells_after          = n_after,
      retention_pct        = round(n_after / n_initial * 100, 1),
      doublets             = doublet_stats,
      decontx              = contam_stats,
      scater_used          = scater_used,
      dissociation_genes_n = length(dissoc_genes),
      dissociation_scored  = dissoc_computed
    ),
    started_at = STEP_START,
    extra_pkgs = c(if (scater_used) "scater")
  )
  log_done(STEP, STEP_NAME, sprintf("Filtered: %d → %d cells (removed %d, %.1f%% retained).",
           n_initial, n_after, n_initial - n_after, n_after / n_initial * 100))
}, error = function(e) { log_error(STEP, STEP_NAME, conditionMessage(e)); quit(status = 1) })
