# Render every cell_type-dependent Step-6 output (figures + tables) from an
# annotated Seurat object.
#
# Shared by 06_annotation.R (auto-annotation) and 06b_apply_overrides.R
# (post-override). Before this existed, 06b patched only the RDS and the
# per-group proportion CSV, so the UMAP, proportion plots and per-sample /
# proportion-test tables still showed the *pre-override* labels — e.g. an
# "Unknown" cluster the user dropped in review kept appearing in the report.
# Routing both paths through one function keeps the whole Step-6 output set
# consistent with the final cell_type labels.
#
# Assumes the caller has already sourced Seurat, ggplot2, dplyr, palette.R,
# oss_io.R (save_plot/save_csv), progress.R (log_step) and params.R (`%||%`).
render_annotation_outputs <- function(seurat, all_markers, pid, params,
                                      top_n_markers = 10,
                                      has_speckle = requireNamespace("speckle", quietly = TRUE),
                                      step = 6, step_name = "细胞类型注释") {

  # Per-cell annotation table: barcode -> cluster -> cell_type (+ sample/group),
  # so "which cells make up each final cell type" is answerable from the report.
  md6 <- seurat@meta.data
  cluster_col <- if ("seurat_clusters" %in% colnames(md6)) as.character(md6$seurat_clusters) else NA
  save_csv(
    data.frame(
      cell_barcode = rownames(md6),
      sample       = md6$sample,
      group        = md6$group,
      cluster      = cluster_col,
      cell_type    = as.character(seurat$cell_type),
      stringsAsFactors = FALSE
    ),
    pid, "06_cell_annotation.csv"
  )

  log_step(step, step_name, 80, "Generating annotation plots...")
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
  top_markers <- top_markers[top_markers %in% rownames(seurat)]
  if (length(top_markers) > 0) {
    p_dot <- DotPlot(plot_obj_dot, features = top_markers, group.by = "cell_type") +
      theme(axis.text.x = element_text(angle = 45, hjust = 1))
    save_plot(p_dot, pid, "06_dotplot_markers",
              width = max(14, length(top_markers) * 0.35), height = 6)
  }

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

  # FeaturePlots of canonical lineage markers on the UMAP.
  # Automatically derived from the active project marker library (params$custom_markers)
  # ordered by annotated cell-type abundance (1 expressed marker per type, max 9),
  # so PBMC, generic tissues, custom panels, and mouse cohorts all render cleanly.
  avail_genes <- rownames(plot_obj)
  org <- tolower(params$organism %||% params$species %||% "human")
  to_title <- function(x) paste0(toupper(substring(x, 1L, 1L)), tolower(substring(x, 2L)))
  canonical <- character(0)
  cm <- params$custom_markers
  if (!is.null(cm) && length(cm) > 0L) {
    ct_ord <- names(sort(table(as.character(plot_obj$cell_type)), decreasing = TRUE))
    ordered_types <- unique(c(intersect(ct_ord, names(cm)), names(cm)))
    for (ct_nm in ordered_types) {
      glist <- as.character(unlist(cm[[ct_nm]], use.names = FALSE))
      if (org == "mouse") {
        glist <- vapply(glist, function(sym) {
          if (sym %in% avail_genes) sym else to_title(sym)
        }, character(1), USE.NAMES = FALSE)
      }
      hit <- setdiff(intersect(glist, avail_genes), canonical)
      if (length(hit) > 0L) canonical <- c(canonical, hit[1L])
      if (length(canonical) >= 9L) break
    }
  }
  if (length(canonical) == 0L && !is.null(all_markers) && nrow(all_markers) > 0L && "gene" %in% colnames(all_markers)) {
    canonical <- head(unique(intersect(as.character(all_markers$gene), avail_genes)), 9L)
  }
  if (length(canonical) > 0L) {
    tryCatch({
      p_feat <- FeaturePlot(plot_obj, features = canonical, reduction = "umap",
                            ncol = 3, order = TRUE, cols = c("lightgrey", "#b2182b")) &
        theme(plot.title = element_text(size = 10), axis.title = element_blank())
      save_plot(p_feat, pid, "06_feature_markers",
                width = 12, height = 3.2 * ceiling(length(canonical) / 3))
    }, error = function(e) message("feature plot skipped: ", conditionMessage(e)))
  }

  # Cell-cycle phase UMAP (phase scored in step 3).
  if ("Phase" %in% colnames(seurat@meta.data)) {
    tryCatch({
      p_phase <- DimPlot(plot_obj, group.by = "Phase", reduction = "umap") +
        ggtitle("Cell Cycle Phase")
      save_plot(p_phase, pid, "06_cellcycle_phase", width = 8, height = 6)
    }, error = function(e) message("phase plot skipped: ", conditionMessage(e)))
  }

  # Top-marker heatmap grouped by cell type (DoHeatmap).
  tryCatch({
    top_hm <- all_markers %>% group_by(cluster) %>%
      slice_max(avg_log2FC, n = 5) %>% pull(gene) %>% unique()
    top_hm <- head(top_hm[top_hm %in% rownames(seurat)], 60)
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

  # Per-sample cell-type composition (stacked bar).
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

  # Statistical test of cell-type proportion differences across groups.
  if (isTRUE(params$proportion_test %||% TRUE) && has_speckle &&
      length(unique(seurat$group)) >= 2) {
    tryCatch({
      log_step(step, step_name, 88, "Testing cell-type proportions (propeller)...")
      has_donor <- "donor_id" %in% colnames(seurat@meta.data) &&
        any(nzchar(as.character(seurat$donor_id)))
      prop_unit <- if (has_donor) as.character(seurat$donor_id) else as.character(seurat$sample)
      pres <- speckle::propeller(clusters = seurat$cell_type,
                                 sample   = prop_unit,
                                 group    = seurat$group)
      pres_df <- data.frame(cell_type = rownames(pres), pres, row.names = NULL)
      save_csv(pres_df, pid, "06_proportion_test.csv")
      box_meta <- data.frame(
        unit      = prop_unit,
        group     = as.character(seurat$group),
        cell_type = as.character(seurat$cell_type),
        stringsAsFactors = FALSE
      )
      samp_grp <- unique(box_meta[, c("unit", "group")])
      prop_box <- box_meta |>
        group_by(unit, cell_type) |>
        summarise(n = n(), .groups = "drop") |>
        group_by(unit) |>
        mutate(pct = n / sum(n) * 100) |>
        ungroup() |>
        left_join(samp_grp, by = "unit")
      p_box <- ggplot(prop_box, aes(x = group, y = pct, fill = group)) +
        geom_boxplot(outlier.size = 0.5) +
        facet_wrap(~ cell_type, scales = "free_y") +
        labs(y = "Cell proportion (%)", x = NULL) +
        theme_bw() + theme(legend.position = "none",
                           axis.text.x = element_text(angle = 45, hjust = 1))
      save_plot(p_box, pid, "06_proportion_boxplot", width = 12, height = 8)

      # For 3+ group cohorts, propeller runs a global ANOVA F-test; add a
      # pairwise Wilcoxon post-hoc table per (group1, group2, cell_type).
      grp_levels <- sort(unique(as.character(prop_box$group)))
      if (length(grp_levels) >= 3) {
        pairs_mat <- combn(grp_levels, 2, simplify = TRUE)
        pw_rows <- list()
        for (pi in seq_len(ncol(pairs_mat))) {
          g1 <- pairs_mat[1, pi]
          g2 <- pairs_mat[2, pi]
          for (ct in sort(unique(prop_box$cell_type))) {
            v1 <- prop_box$pct[prop_box$group == g1 & prop_box$cell_type == ct]
            v2 <- prop_box$pct[prop_box$group == g2 & prop_box$cell_type == ct]
            if (length(v1) >= 2 && length(v2) >= 2) {
              wt <- suppressWarnings(wilcox.test(v2, v1))
              pw_rows[[length(pw_rows) + 1]] <- data.frame(
                cell_type   = ct,
                group_1     = g1,
                group_2     = g2,
                mean_pct_1  = round(mean(v1), 3),
                mean_pct_2  = round(mean(v2), 3),
                diff_pct    = round(mean(v2) - mean(v1), 3),
                p_value     = wt$p.value,
                stringsAsFactors = FALSE
              )
            }
          }
        }
        if (length(pw_rows) > 0) {
          pw_df <- do.call(rbind, pw_rows)
          pw_df$fdr <- p.adjust(pw_df$p_value, method = "BH")
          save_csv(pw_df, pid, "06_proportion_pairwise.csv")
        }
      }
    }, error = function(e) message("proportion test skipped: ", conditionMessage(e)))
  }

  # Cluster-free kNN neighborhood differential abundance (miloR, v1.2.0).
  milo_res <- list(used = FALSE, skip_reason = "helper_not_loaded")
  if (exists("run_milo_da", mode = "function")) {
    milo_res <- run_milo_da(seurat, pid, params)
  }

  # Lightweight gene expression index (per gene x cell_type x group) for
  # interactive online gene lookup in /result.
  tryCatch({
    hvg <- VariableFeatures(seurat)
    m_genes <- unique(as.character(all_markers$gene))
    keep_genes <- intersect(unique(c(hvg, m_genes)), rownames(seurat))
    if (length(keep_genes) > 3000) keep_genes <- keep_genes[seq_len(3000)]
    if (length(keep_genes) > 0) {
      mat <- GetAssayData(seurat, assay = "RNA", layer = "data")[keep_genes, , drop = FALSE]
      meta_key <- paste(as.character(seurat$cell_type), as.character(seurat$group), sep = "|||")
      keys <- sort(unique(meta_key))
      rows_list <- lapply(keys, function(k) {
        idx <- which(meta_key == k)
        if (length(idx) == 0) return(NULL)
        sub_m <- mat[, idx, drop = FALSE]
        avg_v <- Matrix::rowMeans(sub_m)
        pct_v <- Matrix::rowMeans(sub_m > 0) * 100
        parts <- strsplit(k, "|||", fixed = TRUE)[[1]]
        keep <- pct_v >= 1
        if (!any(keep)) return(NULL)
        data.frame(
          gene      = names(avg_v)[keep],
          cell_type = parts[1],
          group     = parts[2],
          avg_expr  = round(as.numeric(avg_v[keep]), 4),
          pct_expr  = round(as.numeric(pct_v[keep]), 1),
          stringsAsFactors = FALSE
        )
      })
      expr_df <- do.call(rbind, Filter(Negate(is.null), rows_list))
      if (!is.null(expr_df) && nrow(expr_df) > 0) {
        save_csv(expr_df, pid, "06_gene_expression_summary.csv")
      }
    }
  }, error = function(e) message("gene expression index skipped: ", conditionMessage(e)))

  # Compact UMAP coordinate index (06_umap_coords.csv) for interactive Canvas /
  # Lasso exploration in /result (v2.0.0). Caps at 100k cells via stratified
  # sampling by cell_type to keep browser transfer < 2 MB.
  if ("umap" %in% Reductions(seurat)) {
    tryCatch({
      umap_emb <- Embeddings(seurat, "umap")
      n_total <- ncol(seurat)
      max_pts <- 100000L
      keep_idx <- if (n_total > max_pts) {
        set.seed(42)
        sort(sample.int(n_total, max_pts))
      } else {
        seq_len(n_total)
      }
      md <- seurat@meta.data[keep_idx, , drop = FALSE]
      coords_df <- data.frame(
        barcode   = colnames(seurat)[keep_idx],
        umap_1    = round(as.numeric(umap_emb[keep_idx, 1L]), 3),
        umap_2    = round(as.numeric(umap_emb[keep_idx, 2L]), 3),
        cell_type = as.character(md$cell_type),
        group     = if ("group" %in% colnames(md)) as.character(md$group) else "",
        sample    = if ("sample" %in% colnames(md)) as.character(md$sample) else "",
        cluster   = if ("seurat_clusters" %in% colnames(md)) as.character(md$seurat_clusters) else "",
        stringsAsFactors = FALSE
      )
      save_csv(coords_df, pid, "06_umap_coords.csv")
    }, error = function(e) message("UMAP coordinate export skipped: ", conditionMessage(e)))
  }

  invisible(list(milo = milo_res))
}
