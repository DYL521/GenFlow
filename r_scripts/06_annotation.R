suppressPackageStartupMessages({
  library(Seurat); library(ggplot2); library(patchwork); library(dplyr); library(jsonlite)
})
source("utils/params.R"); source("utils/progress.R"); source("utils/oss_io.R")
source("utils/audit.R"); source("utils/seurat_compat.R")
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
  for (cl in cluster_ids) {
    cells_in_cl <- WhichCells(score_obj, idents = cl)
    mean_scores <- colMeans(score_obj@meta.data[cells_in_cl, score_cols, drop = FALSE])
    sorted <- sort(mean_scores, decreasing = TRUE)
    best  <- names(sorted)[1]
    margin <- sorted[1] - (if (length(sorted) > 1) sorted[2] else 0)
    denom  <- abs(sorted[1]) + abs(if (length(sorted) > 1) sorted[2] else 0) + 1e-6
    conf   <- max(0, min(1, margin / denom))
    cluster_confidence[cl] <- conf
    cell_type_map[cl] <- if (conf < confidence_min) "Unknown" else sub("1$", "", best)
  }

  seurat$cell_type <- unname(cell_type_map[as.character(Idents(seurat))])

  log_step(STEP, STEP_NAME, 80, "Generating annotation plots...")
  # Annotation plots are QC visuals — downsampling to 50k keeps them responsive.
  plot_cells <- min(50000, ncol(seurat))
  plot_idx   <- sort(sample.int(ncol(seurat), plot_cells))
  plot_obj   <- seurat[, plot_idx]
  p_ann <- DimPlot(plot_obj, group.by = "cell_type", label = TRUE, label.size = 3,
                   reduction = "umap") +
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
    theme_classic()
  save_plot(p_bar, pid, "06_celltype_proportion", width = 8, height = 6)
  save_csv(prop_df, pid, "06_celltype_proportion.csv")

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
