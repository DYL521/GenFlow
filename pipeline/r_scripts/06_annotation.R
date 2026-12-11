suppressPackageStartupMessages({
  library(Seurat); library(ggplot2); library(patchwork); library(dplyr); library(jsonlite)
})
source("utils/params.R"); source("utils/progress.R"); source("utils/oss_io.R")
source("utils/audit.R"); source("utils/seurat_compat.R"); source("utils/palette.R")
source("utils/milo_helpers.R"); source("utils/h5ad_export.R"); source("utils/annotation_render.R")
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

  # ── SingleR + celldex reference cross-check (cluster-level, fast & low-RAM) ──
  singler_used <- FALSE
  singler_ref_used <- NULL
  singler_labels <- setNames(rep(NA_character_, length(cluster_ids)), cluster_ids)
  singler_scores <- setNames(rep(NA_real_, length(cluster_ids)), cluster_ids)
  consensus_map  <- setNames(rep("unmapped", length(cluster_ids)), cluster_ids)

  normalize_lineage <- function(lbl) {
    s <- tolower(trimws(as.character(lbl %||% "")))
    if (!nzchar(s) || s %in% c("unknown", "na", "unassigned")) return("unknown")
    if (grepl("endothel|lsec|\\bec\\b", s)) return("endothelial")
    if (grepl("macrophage|monocyte|kupffer|myeloid", s)) return("macrophage_myeloid")
    if (grepl("dendritic|\\bdc\\b|pdc", s)) return("dendritic")
    if (grepl("t_cell|t cell|t_cells|cd4|cd8", s)) return("t_cell")
    if (grepl("nk_cell|nk cell|natural killer", s)) return("nk_cell")
    if (grepl("plasma", s)) return("plasma")
    if (grepl("b_cell|b cell|b_cells", s)) return("b_cell")
    if (grepl("hepatocyt", s)) return("hepatocyte")
    if (grepl("cholangiocyt|epitheli", s)) return("epithelial")
    if (grepl("fibroblast|stellate|smooth_muscle|smooth muscle|pericyte|mesenchym|chondrocyt", s)) return("stromal")
    if (grepl("neutrophil|granulocyt", s)) return("neutrophil")
    if (grepl("platelet|megakaryocyt|erythro", s)) return("platelet_erythroid")
    s
  }

  singler_enable <- isTRUE(params$singler_enable %||% TRUE)
  if (singler_enable && requireNamespace("SingleR", quietly = TRUE)) {
    tryCatch({
      log_step(STEP, STEP_NAME, 66, "Cross-checking clusters with SingleR reference atlas...")
      org_use <- tolower(as.character(params$organism %||% "human"))
      req_ref <- tolower(as.character(params$singler_ref %||% "auto"))
      if (req_ref == "auto" || !nzchar(req_ref)) {
        req_ref <- if (org_use == "mouse") "mouse_rnaseq" else "hpca"
      }
      ref_cache_root <- Sys.getenv("GENFLOW_REF_CACHE", unset = "/opt/genflow/ref_cache")
      ref_rds <- file.path(ref_cache_root, "celldex", paste0(req_ref, ".rds"))
      ref_se <- NULL
      if (file.exists(ref_rds)) {
        ref_se <- readRDS(ref_rds)
      } else if (requireNamespace("celldex", quietly = TRUE)) {
        ref_se <- switch(req_ref,
          hpca             = celldex::HumanPrimaryCellAtlasData(),
          blueprint_encode = celldex::BlueprintEncodeData(),
          mouse_rnaseq     = celldex::MouseRNAseqData(),
          immgen           = celldex::ImmGenData(),
          celldex::HumanPrimaryCellAtlasData()
        )
      }
      if (!is.null(ref_se)) {
        expr_mat <- GetAssayData(score_obj, assay = DefaultAssay(score_obj), layer = "data")
        cl_vec   <- as.character(Idents(score_obj))
        cl_means <- vapply(cluster_ids, function(cl) {
          idx <- which(cl_vec == cl)
          if (length(idx) == 0L) return(numeric(nrow(expr_mat)))
          if (length(idx) == 1L) as.numeric(expr_mat[, idx]) else Matrix::rowMeans(expr_mat[, idx, drop = FALSE])
        }, numeric(nrow(expr_mat)))
        rownames(cl_means) <- rownames(expr_mat)
        colnames(cl_means) <- cluster_ids

        sr_res <- SingleR::SingleR(test = cl_means, ref = ref_se, labels = ref_se$label.main)
        singler_used <- TRUE
        singler_ref_used <- req_ref
        sr_rows <- list()
        for (i in seq_along(cluster_ids)) {
          cl <- cluster_ids[i]
          lbl <- as.character(sr_res$labels[i])
          sc  <- suppressWarnings(as.numeric(sr_res$scores[i, lbl]))
          if (!is.finite(sc)) sc <- NA_real_
          singler_labels[cl] <- lbl
          singler_scores[cl] <- round(sc, 4)

          mk_norm <- normalize_lineage(cell_type_map[cl])
          sr_norm <- normalize_lineage(lbl)
          cons <- if (mk_norm == "unknown" || sr_norm == "unknown") {
            "unmapped"
          } else if (mk_norm == sr_norm ||
                     (mk_norm %in% c("t_cell", "nk_cell") && sr_norm %in% c("t_cell", "nk_cell")) ||
                     (mk_norm %in% c("b_cell", "plasma") && sr_norm %in% c("b_cell", "plasma"))) {
            "agree"
          } else {
            "conflict"
          }
          consensus_map[cl] <- cons
          sr_rows[[i]] <- data.frame(
            cluster          = cl,
            marker_label     = unname(cell_type_map[cl]),
            singler_label    = lbl,
            singler_score    = round(sc, 4),
            consensus_status = cons,
            stringsAsFactors = FALSE
          )
        }
        save_csv(do.call(rbind, sr_rows), pid, "06_singler_scores.csv")
      }
    }, error = function(e) message("SingleR reference cross-check skipped: ", conditionMessage(e)))
  }

  # Render all cell_type-dependent figures + tables (shared with 06b so a
  # post-override re-render stays consistent with the final labels).
  render_res <- render_annotation_outputs(seurat, all_markers, pid, params,
                                          top_n_markers = top_n_markers, has_speckle = has_speckle,
                                          step = STEP, step_name = STEP_NAME)
  milo_stats <- if (is.list(render_res)) render_res$milo else list(used = FALSE)

  save_seurat(seurat, pid, "06_annotated.rds")
  h5ad_stats <- export_annotated_h5ad(seurat, pid, params)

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
    sr_lbl <- unname(singler_labels[cl])
    sr_sc  <- unname(singler_scores[cl])
    list(
      id               = paste0("c", cl),
      cluster_id       = as.character(cl),
      cell_count       = length(cells_in_cl),
      suggested_type   = unname(cell_type_map[cl]),
      confidence       = round(conf, 3),
      confidence_band  = conf_band(conf),
      top_markers      = as.character(top5),
      status           = "unreviewed",
      singler_label    = if (is.na(sr_lbl)) NULL else sr_lbl,
      singler_score    = if (is.na(sr_sc)) NULL else sr_sc,
      consensus_status = if (singler_used) unname(consensus_map[cl]) else NULL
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
  non_immune <- c(
    "EC", "LSEC", "Epithelia", "Epithelial", "Mesenchyme",
    "Fibroblast", "Pericyte_SMC", "Hepatocyte", "Cholangiocyte"
  )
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

  # Cross-group platform modality mismatch guard (snRNA-seq vs scRNA-seq).
  # Only applicable when Hepatocyte is part of the active marker taxonomy.
  grp_vals <- unique(as.character(seurat$group))
  if (length(grp_vals) >= 2 && "Hepatocyte" %in% names(CELLTYPE_MARKERS)) {
    immune_types <- c("T_cell", "NK_cell", "B_cell", "Plasma_cell")
    grp_stats <- lapply(grp_vals, function(g) {
      idx <- which(as.character(seurat$group) == g)
      if (length(idx) == 0) return(NULL)
      cts <- as.character(seurat$cell_type[idx])
      list(
        group   = g,
        hep_pct = 100 * mean(cts == "Hepatocyte"),
        imm_pct = 100 * mean(cts %in% immune_types)
      )
    })
    grp_stats <- Filter(Negate(is.null), grp_stats)
    sn_like <- Filter(function(x) x$hep_pct > 65 && x$imm_pct < 2, grp_stats)
    sc_like <- Filter(function(x) x$hep_pct < 35 && x$imm_pct > 15, grp_stats)
    if (length(sn_like) > 0 && length(sc_like) > 0) {
      warnings_out[["platform_modality_mismatch"]] <- list(
        severity = "high",
        title    = "疑似 snRNA-seq（单核）与 scRNA-seq（全细胞）跨模态混跑",
        message  = sprintf(
          paste0(
            "组 %s 肝细胞占比 >65%% 且淋巴细胞 <2%%（典型单核测序特征），而组 %s 肝细胞 <35%% 且淋巴细胞 >15%%（典型全细胞测序特征）。",
            "组间比例检验与差异表达可能主要由建库技术差异驱动，请务必核查样本来源。"
          ),
          paste(vapply(sn_like, `[[`, character(1), "group"), collapse = "/"),
          paste(vapply(sc_like, `[[`, character(1), "group"), collapse = "/")
        )
      )
    }
  }
  if (length(warnings_out) > 0) {
    w_tmp <- file.path(tempdir(), "06_annotation_warnings.json")
    writeLines(toJSON(warnings_out, auto_unbox = TRUE, pretty = TRUE), w_tmp)
    oss_upload(w_tmp, sprintf("projects/%s/results/06_annotation_warnings.json", pid))
    file.remove(w_tmp)
  }

  write_audit(pid, STEP, STEP_NAME,
    params_used = list(
      marker_source           = params$marker_source %||% "builtin",
      min_pct                 = marker_min_pct,
      min_logfc               = marker_min_lfc,
      top_markers_per_cluster = top_n_markers,
      confidence_min          = confidence_min,
      singler_enable          = singler_enable,
      singler_ref             = singler_ref_used %||% (params$singler_ref %||% "auto"),
      milo_enable             = isTRUE(params$milo_enable %||% TRUE),
      milo_k                  = as.integer(params$milo_k %||% 30L),
      milo_prop               = as.numeric(params$milo_prop %||% 0.1),
      milo_fdr                = as.numeric(params$milo_fdr %||% 0.1),
      export_h5ad             = isTRUE(params$export_h5ad %||% TRUE)
    ),
    stats = list(
      n_cell_types      = length(unique(seurat$cell_type)),
      top_types         = names(head(sort(ct_counts, decreasing = TRUE), 5)),
      singler_used      = singler_used,
      singler_ref       = singler_ref_used,
      singler_agree_pct = if (singler_used && any(consensus_map %in% c("agree", "conflict"))) {
        round(100 * mean(consensus_map[consensus_map %in% c("agree", "conflict")] == "agree"), 1)
      } else {
        NULL
      },
      milo_used         = isTRUE(milo_stats$used),
      milo_n_nhoods     = milo_stats$n_nhoods %||% NULL,
      milo_n_sig        = milo_stats$n_sig_nhoods %||% NULL,
      milo_design       = milo_stats$design_formula %||% NULL,
      h5ad_exported     = isTRUE(h5ad_stats$exported),
      h5ad_backend      = h5ad_stats$backend %||% NULL
    ),
    started_at = STEP_START,
    extra_pkgs = c(
      if (singler_used) c("SingleR", "celldex"),
      if (isTRUE(milo_stats$used)) "miloR"
    )
  )
  log_done(STEP, STEP_NAME, sprintf("%d cell types annotated: %s.",
           length(ct_counts), paste(names(ct_counts), collapse=", ")))
}, error = function(e) { log_error(STEP, STEP_NAME, conditionMessage(e)); quit(status = 1) })
