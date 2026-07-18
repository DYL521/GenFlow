suppressPackageStartupMessages({
  library(Seurat); library(ggplot2); library(patchwork); library(dplyr); library(jsonlite)
})
source("utils/params.R"); source("utils/progress.R"); source("utils/oss_io.R")
source("utils/audit.R"); source("utils/seurat_compat.R"); source("utils/palette.R")
has_speckle <- requireNamespace("speckle", quietly = TRUE)
STEP <- 6; STEP_NAME <- "细胞类型注释"
STEP_START <- Sys.time()

# Resolve the marker library used for annotation. The backend is the single
# source of truth: flows.pipeline._get_merged_params always injects the
# effective, frontend-editable library (the user's set, or the default
# DEFAULT_CELLTYPE_MARKERS) as `params$custom_markers` — a named list of gene
# vectors. There is intentionally no hardcoded default here; a missing library
# means the script was invoked outside the pipeline, which is a caller error.
resolve_markers <- function(params) {
  cm <- params$custom_markers
  # jsonlite decodes a JSON object of arrays to a named list of character
  # vectors; coerce defensively and drop empty gene sets.
  markers <- if (is.null(cm)) list()
             else lapply(cm, function(g) as.character(unlist(g, use.names = FALSE)))
  markers <- markers[vapply(markers, function(g) length(g) > 0, logical(1))]
  if (length(markers) == 0) {
    stop("No marker library provided. The pipeline injects params$custom_markers; ",
         "pass --params '{\"custom_markers\": {...}}' for standalone runs.")
  }
  markers
}

tryCatch({
  args <- parse_args(); pid <- args$project_id; params <- load_params(args$params)

  log_step(STEP, STEP_NAME, 10, "Loading clustered object...")
  seurat <- load_seurat(pid, "05_clustered.rds")
  set.seed(42)  # deterministic downsampling for markers/plots below

  CELLTYPE_MARKERS <- resolve_markers(params)
  log_step(STEP, STEP_NAME, 12, sprintf("Using %d cell-type marker sets (%s).",
           length(CELLTYPE_MARKERS), params$marker_source %||% "builtin"))

  log_step(STEP, STEP_NAME, 20, "Preparing assay for marker detection...")
  seurat <- prep_markers(seurat)

  marker_min_pct <- params$min_pct %||% 0.25
  marker_min_lfc <- params$min_logfc %||% 0.25
  top_n_markers  <- params$top_markers_per_cluster %||% 10
  log_step(STEP, STEP_NAME, 25, "Finding cluster marker genes (Wilcoxon)...")
  # FindAllMarkers on 200k+ cells with default settings is a memory bomb because
  # every cluster is compared against all others over all genes. Cap the cells
  # used per cluster to keep peak RAM < ~20 GiB while still yielding reliable
  # positive markers.
  max_cells_per_cluster <- params$max_cells_per_cluster %||% 5000
  downsample_obj <- seurat
  if (max_cells_per_cluster > 0) {
    cluster_sizes <- table(Idents(seurat))
    large_clusters <- names(cluster_sizes[cluster_sizes > max_cells_per_cluster])
    if (length(large_clusters) > 0) {
      cells_to_keep <- unlist(lapply(levels(Idents(seurat)), function(cl) {
        cl_cells <- WhichCells(seurat, idents = cl)
        if (length(cl_cells) > max_cells_per_cluster) {
          sample(cl_cells, max_cells_per_cluster)
        } else {
          cl_cells
        }
      }))
      downsample_obj <- seurat[, cells_to_keep]
    }
  }
  all_markers <- FindAllMarkers(downsample_obj, only.pos = TRUE, min.pct = marker_min_pct,
                                logfc.threshold = marker_min_lfc, test.use = "wilcox", verbose = FALSE)
  save_csv(all_markers, pid, "06_all_markers_wilcox.csv")

  log_step(STEP, STEP_NAME, 60, "Scoring cell types with marker gene sets...")
  # AddModuleScore on the full 200k+ cell object builds a dense binary feature
  # matrix that can exhaust worker RAM. Compute scores on the same per-cluster
  # downsampled object used for markers, then assign the winning label to every
  # cell in each cluster. This keeps peak memory bounded while preserving
  # cluster-level annotation quality.
  score_obj <- downsample_obj
  scored_types <- character(0)
  for (ct in names(CELLTYPE_MARKERS)) {
    genes <- intersect(CELLTYPE_MARKERS[[ct]], rownames(score_obj))
    if (length(genes) > 0) {
      score_obj <- AddModuleScore(score_obj, features = list(genes), name = ct)
      scored_types <- c(scored_types, ct)
    }
  }

  # Assign cell type to each cluster by highest module score. Only types whose
  # markers intersected the object were scored, so key off `scored_types`
  # (a custom library may reference genes absent from this dataset).
  score_cols <- paste0(scored_types, "1")
  score_cols <- score_cols[score_cols %in% colnames(score_obj@meta.data)]

  # Confidence below this threshold → "Unknown" instead of forcing a label.
  # Real-world auto-annotation often has 15-25% of clusters that match no
  # canonical type (cycling cells, doublets, novel populations) — forcing a
  # which.max label on those produces the kind of mislabels that wreck
  # downstream subtype analysis. Surfacing them as "Unknown" routes them
  # through AnnotationReview for the user to triage.
  confidence_min <- params$confidence_min %||% 0.3

  cluster_ids <- levels(Idents(seurat))
  cell_type_map <- character(length(cluster_ids))
  names(cell_type_map) <- cluster_ids
  cluster_confidence <- numeric(length(cluster_ids))
  names(cluster_confidence) <- cluster_ids

  # Mean module score per (cluster, cell type).
  score_mat <- t(vapply(cluster_ids, function(cl) {
    cells_in_cl <- WhichCells(score_obj, idents = cl)
    colMeans(score_obj@meta.data[cells_in_cl, score_cols, drop = FALSE])
  }, numeric(length(score_cols))))
  rownames(score_mat) <- cluster_ids
  colnames(score_mat) <- score_cols

  # z-score each cell type ACROSS clusters before assigning. Raw AddModuleScore
  # values aren't comparable between types: liver ambient ALB makes the
  # Hepatocyte score high almost everywhere (over-calling hepatocytes), while a
  # small marker set (e.g. NK) scores low even in its own cluster (collapsing to
  # Unknown). Standardizing each type's column puts them on equal footing, so a
  # cluster gets the type it is *relatively* most enriched for. Needs ≥3 clusters
  # and ≥2 types for a meaningful z; otherwise fall back to raw scores.
  use_z <- nrow(score_mat) >= 3 && ncol(score_mat) >= 2
  z_mat <- if (use_z) scale(score_mat) else score_mat
  z_mat[!is.finite(z_mat)] <- 0

  # Minimum winner enrichment (z units) to accept a label. Assign each cluster
  # the type it is most enriched for; call "Unknown" only when even the winner
  # isn't clearly enriched — NOT when the runner-up is close. Closely related
  # lineages (T/NK, EC/LSEC) legitimately score high together, and a margin rule
  # cancels both into Unknown (observed: a 16k-cell EC cluster and a 12k-cell
  # T/NK cluster were both lost that way). The param is reinterpreted as this z
  # threshold; 0.25 keeps clearly-enriched clusters while sending genuinely
  # ambiguous ones (below-average for every type) to AnnotationReview.
  z_min <- params$confidence_min %||% 0.25
  for (cl in cluster_ids) {
    zs   <- sort(z_mat[cl, ], decreasing = TRUE)
    best <- names(zs)[1]
    top1 <- zs[1]
    # Confidence from the winner's enrichment (z ≈ 2 → ~1), for the review-UI
    # bands (high ≥ 0.7 / medium ≥ 0.3 / low).
    conf <- max(0, min(1, top1 / 2))
    cluster_confidence[cl] <- conf
    is_unknown <- if (use_z) top1 < z_min else top1 <= 0
    cell_type_map[cl] <- if (is_unknown) "Unknown" else sub("1$", "", best)
  }

  seurat$cell_type <- unname(cell_type_map[as.character(Idents(seurat))])

  log_step(STEP, STEP_NAME, 80, "Generating annotation plots...")
  # Annotation plots are QC visuals — downsampling to 50k keeps them responsive.
  plot_cells <- min(50000, ncol(seurat))
  plot_idx   <- sort(sample.int(ncol(seurat), plot_cells))
  plot_obj   <- seurat[, plot_idx]
  p_ann <- DimPlot(plot_obj, group.by = "cell_type", label = TRUE, label.size = 3,
                   reduction = "umap",
                   cols = celltype_palette(plot_obj$cell_type)) +
    ggtitle("Cell Type Annotation") + theme(legend.position = "right")
  save_plot(p_ann, pid, "06_umap_annotated", width = 12, height = 8)

  # Dot plot of marker genes — cap cells for responsiveness
  plot_cells_dot <- min(50000, ncol(seurat))
  plot_idx_dot   <- sort(sample.int(ncol(seurat), plot_cells_dot))
  plot_obj_dot   <- seurat[, plot_idx_dot]
  top_markers <- all_markers %>% group_by(cluster) %>%
    slice_max(avg_log2FC, n = top_n_markers) %>% pull(gene) %>% unique()
  p_dot <- DotPlot(plot_obj_dot, features = top_markers, group.by = "cell_type") +
    theme(axis.text.x = element_text(angle = 45, hjust = 1))
  save_plot(p_dot, pid, "06_dotplot_markers",
            width = max(14, length(top_markers) * 0.35), height = 6)

  # Cell type proportion per group
  prop_df <- seurat@meta.data %>%
    group_by(group, cell_type) %>% summarise(n = n(), .groups = "drop") %>%
    group_by(group) %>% mutate(pct = n / sum(n) * 100)
  p_bar <- ggplot(prop_df, aes(x = group, y = pct, fill = cell_type)) +
    geom_bar(stat = "identity") + labs(y = "Cell proportion (%)") +
    scale_fill_celltype(prop_df$cell_type) +
    theme_classic()
  save_plot(p_bar, pid, "06_celltype_proportion", width = 8, height = 6)
  save_csv(prop_df, pid, "06_celltype_proportion.csv")

  # ── Additional publication-standard annotation figures ──────────────────────
  # These mirror the canonical scRNA-seq annotation panel (marker FeaturePlots,
  # a top-marker heatmap, per-sample composition) used throughout the field —
  # e.g. Seurat workflow (Hao 2021) and liver atlases (MacParland 2018).

  # (1) FeaturePlots of canonical lineage markers on the UMAP. Shows *where* each
  # lineage marker is expressed, the standard sanity check behind an annotation.
  canonical <- c("ALB","PECAM1","CLEC4G","CD68","LYZ","CD3D","NKG7","MS4A1","COL1A1")
  canonical <- canonical[canonical %in% rownames(plot_obj)]
  if (length(canonical) > 0) {
    tryCatch({
      p_feat <- FeaturePlot(plot_obj, features = canonical, reduction = "umap",
                            ncol = 3, order = TRUE, cols = c("lightgrey", "#b2182b")) &
        theme(plot.title = element_text(size = 10), axis.title = element_blank())
      save_plot(p_feat, pid, "06_feature_markers",
                width = 12, height = 3.2 * ceiling(length(canonical) / 3))
    }, error = function(e) message("feature plot skipped: ", conditionMessage(e)))
  }

  # Cell-cycle phase UMAP (phase scored in step 3). Flags proliferating niches.
  if ("Phase" %in% colnames(seurat@meta.data)) {
    tryCatch({
      p_phase <- DimPlot(plot_obj, group.by = "Phase", reduction = "umap") +
        ggtitle("Cell Cycle Phase")
      save_plot(p_phase, pid, "06_cellcycle_phase", width = 8, height = 6)
    }, error = function(e) message("phase plot skipped: ", conditionMessage(e)))
  }

  # (2) Top-marker heatmap grouped by cell type (DoHeatmap). Needs scaled data on
  # just the plotted genes; do it on a downsample to bound memory.
  tryCatch({
    top_hm <- all_markers %>% group_by(cluster) %>%
      slice_max(avg_log2FC, n = 5) %>% pull(gene) %>% unique()
    top_hm <- head(top_hm, 60)
    if (length(top_hm) >= 3) {
      hm_cells <- min(20000, ncol(seurat))
      hm_obj   <- seurat[, sort(sample.int(ncol(seurat), hm_cells))]
      Idents(hm_obj) <- factor(hm_obj$cell_type)
      hm_obj <- ScaleData(hm_obj, features = top_hm, verbose = FALSE)
      p_hm <- DoHeatmap(hm_obj, features = top_hm, group.by = "cell_type",
                        group.colors = celltype_palette(hm_obj$cell_type),
                        size = 3) +
        theme(axis.text.y = element_text(size = 6))
      save_plot(p_hm, pid, "06_marker_heatmap", width = 12, height = 10)
    }
  }, error = function(e) message("marker heatmap skipped: ", conditionMessage(e)))

  # (3) Per-sample cell-type composition (stacked bar) — reveals sample-level
  # heterogeneity the per-group bar averages away.
  tryCatch({
    prop_s <- seurat@meta.data %>%
      group_by(sample, cell_type) %>% summarise(n = n(), .groups = "drop") %>%
      group_by(sample) %>% mutate(pct = n / sum(n) * 100)
    p_bar_s <- ggplot(prop_s, aes(x = sample, y = pct, fill = cell_type)) +
      geom_bar(stat = "identity") + labs(y = "Cell proportion (%)", x = NULL) +
      scale_fill_celltype(prop_s$cell_type) +
      theme_classic() +
      theme(axis.text.x = element_text(angle = 45, hjust = 1))
    save_plot(p_bar_s, pid, "06_celltype_proportion_sample",
              width = max(8, length(unique(prop_s$sample)) * 0.5), height = 6)
    save_csv(prop_s, pid, "06_celltype_proportion_sample.csv")
  }, error = function(e) message("per-sample proportion skipped: ", conditionMessage(e)))

  # (4) Statistical test of cell-type proportion differences across groups
  # (speckle::propeller) — bar charts alone can't say a shift is significant.
  # Needs ≥2 groups and per-sample replication.
  if (isTRUE(params$proportion_test %||% TRUE) && has_speckle &&
      length(unique(seurat$group)) >= 2) {
    tryCatch({
      log_step(STEP, STEP_NAME, 88, "Testing cell-type proportions (propeller)...")
      pres <- speckle::propeller(clusters = seurat$cell_type,
                                 sample   = seurat$sample,
                                 group    = seurat$group)
      pres_df <- data.frame(cell_type = rownames(pres), pres, row.names = NULL)
      save_csv(pres_df, pid, "06_proportion_test.csv")
      # Per-sample proportions as a group-coloured boxplot per cell type.
      samp_grp <- unique(seurat@meta.data[, c("sample", "group")])
      prop_box <- seurat@meta.data %>%
        group_by(sample, cell_type) %>% summarise(n = n(), .groups = "drop") %>%
        group_by(sample) %>% mutate(pct = n / sum(n) * 100) %>% ungroup() %>%
        left_join(samp_grp, by = "sample")
      p_box <- ggplot(prop_box, aes(x = group, y = pct, fill = group)) +
        geom_boxplot(outlier.size = 0.5) +
        facet_wrap(~ cell_type, scales = "free_y") +
        labs(y = "Cell proportion (%)", x = NULL) +
        theme_bw() + theme(legend.position = "none",
                           axis.text.x = element_text(angle = 45, hjust = 1))
      save_plot(p_box, pid, "06_proportion_boxplot", width = 12, height = 8)
    }, error = function(e) message("proportion test skipped: ", conditionMessage(e)))
  }

  save_seurat(seurat, pid, "06_annotated.rds")

  # Per-cluster summary JSON consumed by AnnotationReview UI.
  # Frontend pulls this to show real cluster list (instead of MOCK_CLUSTERS),
  # lets the user rename/merge/skip, then writes back via PATCH /annotation.
  # Three-tier confidence band so the UI can colour clusters by trust level:
  #   high   ≥ 0.7   — green, auto-approve candidate
  #   medium 0.3-0.7 — amber, worth a glance
  #   low    < 0.3   — red,   already labelled "Unknown" by upstream logic
  conf_band <- function(conf) {
    if (conf >= 0.7) "high" else if (conf >= 0.3) "medium" else "low"
  }
  cluster_summary <- lapply(cluster_ids, function(cl) {
    cells_in_cl <- WhichCells(seurat, idents = cl)
    top5 <- all_markers %>%
      filter(cluster == cl) %>%
      arrange(desc(avg_log2FC)) %>%
      head(5) %>%
      pull(gene)
    conf <- unname(cluster_confidence[cl])
    list(
      id              = paste0("c", cl),
      cluster_id      = as.character(cl),
      cell_count      = length(cells_in_cl),
      suggested_type  = unname(cell_type_map[cl]),
      confidence      = round(conf, 3),
      confidence_band = conf_band(conf),
      top_markers     = as.character(top5),
      status          = "unreviewed"
    )
  })
  cs_tmp <- file.path(tempdir(), "06_cluster_summary.json")
  writeLines(toJSON(cluster_summary, auto_unbox = TRUE, pretty = TRUE), cs_tmp)
  oss_upload(cs_tmp, sprintf("projects/%s/results/06_cluster_summary.json", pid))
  file.remove(cs_tmp)

  # Sample-purity sanity check: when grouping declares CD45+ enrichment in
  # sample names (regex match) but >15% cells land in non-immune labels, the
  # FACS sort is likely impure or those clusters are mis-labeled. Surface as
  # a warning the report will render with a red callout.
  ct_counts <- table(seurat$cell_type)
  non_immune <- c("EC", "LSEC", "Epithelia", "Mesenchyme")
  n_non_immune <- sum(ct_counts[names(ct_counts) %in% non_immune], na.rm = TRUE)
  pct_non_immune <- 100 * n_non_immune / sum(ct_counts)
  sample_names <- unique(seurat$sample)
  cd45_pos_hint <- any(grepl("cd45[+]|cd45plus|CD45\\+", sample_names, ignore.case = TRUE)) ||
    any(grepl("cd45[+]", names(params$grouping$samples %||% list()), ignore.case = TRUE))
  warnings_out <- list()
  if (cd45_pos_hint && pct_non_immune > 15) {
    warnings_out[["facs_purity"]] <- list(
      severity = "high",
      pct_non_immune = round(pct_non_immune, 1),
      message = sprintf(
        "样本名提示 CD45+ 富集, 但 %.1f%% 细胞被注释为非免疫细胞 (EC/Epithelia/Mesenchyme). 可能是 FACS 纯度不足或 marker module 误标 — 请在注释审核界面 review.",
        pct_non_immune)
    )
  } else if (pct_non_immune > 25) {
    # Generic high non-immune share — fires regardless of sample naming.
    # 25% is generous for whole-tissue scRNA-seq too; above this implies
    # either real heterogeneity or noisy auto-annotation worth a look.
    warnings_out[["high_non_immune"]] <- list(
      severity = "medium",
      pct_non_immune = round(pct_non_immune, 1),
      message = sprintf(
        "%.1f%% 细胞被注释为非免疫 (EC/Epithelia/Mesenchyme). 如果样本是免疫富集 (CD45+) 这是异常高, 建议审核; 如果是全组织样本则正常.",
        pct_non_immune)
    )
  }
  unknown_pct <- 100 * (ct_counts["Unknown"] %||% 0) / sum(ct_counts)
  if (!is.na(unknown_pct) && unknown_pct > 10) {
    warnings_out[["unknown_clusters"]] <- list(
      severity = "medium",
      pct_unknown = round(unknown_pct, 1),
      message = sprintf("%.1f%% 细胞落在 Unknown cluster (低置信). 建议在 AnnotationReview 中根据 marker 人工命名.", unknown_pct)
    )
  }
  if (length(warnings_out) > 0) {
    w_tmp <- file.path(tempdir(), "06_annotation_warnings.json")
    writeLines(toJSON(warnings_out, auto_unbox = TRUE, pretty = TRUE), w_tmp)
    oss_upload(w_tmp, sprintf("projects/%s/results/06_annotation_warnings.json", pid))
    file.remove(w_tmp)
  }

  write_audit(pid, STEP, STEP_NAME,
    params_used = list(
      marker_source = params$marker_source %||% "builtin",
      min_pct       = marker_min_pct,
      min_logfc     = marker_min_lfc,
      top_markers_per_cluster = top_n_markers
    ),
    stats = list(
      n_cell_types = length(unique(seurat$cell_type)),
      top_types    = names(head(sort(ct_counts, decreasing = TRUE), 5))
    ),
    started_at = STEP_START
  )
  log_done(STEP, STEP_NAME, sprintf("%d cell types annotated: %s.",
           length(ct_counts), paste(names(ct_counts), collapse=", ")))
}, error = function(e) { log_error(STEP, STEP_NAME, conditionMessage(e)); quit(status = 1) })
