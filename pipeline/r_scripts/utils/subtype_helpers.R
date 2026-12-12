# Shared helpers for subtype re-clustering (Steps 9, 10, 11).
# Provides backend-injected marker resolution, mouse gene-case adaptation,
# sub-cluster Harmony batch integration, column z-scored module-score annotation,
# canonical marker DotPlots, and donor-level speckle::propeller proportion tests.

resolve_subtype_markers <- function(params, fallback_markers) {
  sm <- params$subtype_markers
  if (!is.null(sm) && length(sm) > 0L) {
    parsed <- lapply(sm, function(g) as.character(unlist(g, use.names = FALSE)))
    parsed <- parsed[vapply(parsed, function(g) length(g) > 0L, logical(1))]
    if (length(parsed) > 0L) return(parsed)
  }
  fallback_markers
}

resolve_target_cell_types <- function(params, fallback_types) {
  tt <- unlist(params$target_cell_types, use.names = FALSE)
  tt <- as.character(tt[nzchar(as.character(tt))])
  if (length(tt) > 0L) tt else fallback_types
}

adapt_marker_case <- function(marker_list, organism = "human", available_genes = NULL) {
  is_mouse <- identical(tolower(organism %||% "human"), "mouse")
  to_title <- function(x) {
    paste0(toupper(substring(x, 1L, 1L)), tolower(substring(x, 2L)))
  }
  lapply(marker_list, function(genes) {
    g <- as.character(genes)
    if (is_mouse) {
      g <- vapply(g, function(sym) {
        if (!is.null(available_genes) && sym %in% available_genes) return(sym)
        to_title(sym)
      }, character(1), USE.NAMES = FALSE)
    }
    if (!is.null(available_genes)) {
      g <- intersect(g, available_genes)
    }
    unique(g)
  })
}

subcluster_with_harmony <- function(sub, npcs = 15L, res = 0.4, batch_key = "sample") {
  if ("RNA" %in% Assays(sub)) {
    DefaultAssay(sub) <- "RNA"
    sub <- ensure_rna_normalized(sub)
  }
  if ("RNA" %in% Assays(sub) && inherits(sub[["RNA"]], "Assay5")) {
    sub <- JoinLayers(sub)
  }
  sub <- FindVariableFeatures(sub, nfeatures = min(2000L, nrow(sub)), verbose = FALSE)
  sub <- ScaleData(sub, features = VariableFeatures(sub), verbose = FALSE)
  npcs_use <- max(2L, min(as.integer(npcs), ncol(sub) - 1L, length(VariableFeatures(sub)) - 1L))
  sub <- RunPCA(sub, npcs = npcs_use, verbose = FALSE)

  reduction_use <- "pca"
  bkey <- if (batch_key %in% colnames(sub@meta.data)) batch_key else "sample"
  n_batches <- if (bkey %in% colnames(sub@meta.data)) {
    length(unique(sub@meta.data[[bkey]]))
  } else {
    1L
  }
  if (n_batches >= 2L && ncol(sub) >= 100L && requireNamespace("harmony", quietly = TRUE)) {
    sub <- tryCatch({
      s_h <- harmony::RunHarmony(
        sub,
        group.by.vars = bkey,
        reduction.use = "pca",
        dims.use      = seq_len(npcs_use),
        verbose       = FALSE
      )
      reduction_use <- "harmony"
      s_h
    }, error = function(e) {
      message("Sub-cluster Harmony skipped (", conditionMessage(e), ") — using PCA.")
      sub
    })
  }

  sub <- RunUMAP(sub, reduction = reduction_use, dims = seq_len(npcs_use), verbose = FALSE)
  sub <- FindNeighbors(sub, reduction = reduction_use, dims = seq_len(npcs_use), verbose = FALSE)
  sub <- FindClusters(sub, resolution = res, verbose = FALSE)
  list(obj = sub, reduction_use = reduction_use, npcs_used = npcs_use)
}

score_subtypes_zscore <- function(sub, subtype_markers, score_method = "ucell") {
  scored_names <- character(0)
  score_cols   <- character(0)
  use_ucell <- identical(tolower(score_method %||% "ucell"), "ucell") &&
               requireNamespace("UCell", quietly = TRUE)
  actual_method <- if (use_ucell) "UCell" else "AddModuleScore"

  if (use_ucell) {
    valid_list <- Filter(function(g) length(intersect(g, rownames(sub))) > 0L, subtype_markers)
    if (length(valid_list) > 0L) {
      safe_names <- make.unique(gsub("[^A-Za-z0-9_]", "_", names(valid_list)), sep = "_")
      names(valid_list) <- safe_names
      uc_ok <- tryCatch({
        sub <- UCell::AddModuleScore_UCell(sub, features = valid_list, name = "_UC")
        TRUE
      }, error = function(e) {
        message("UCell subtype scoring failed (", conditionMessage(e), ") — falling back to AddModuleScore.")
        FALSE
      })
      if (uc_ok) {
        orig_names <- names(Filter(function(g) length(intersect(g, rownames(sub))) > 0L, subtype_markers))
        for (i in seq_along(safe_names)) {
          col_name <- paste0(safe_names[i], "_UC")
          if (col_name %in% colnames(sub@meta.data)) {
            scored_names <- c(scored_names, orig_names[i])
            score_cols   <- c(score_cols, col_name)
          }
        }
      } else {
        actual_method <- "AddModuleScore"
      }
    }
  }

  if (length(score_cols) == 0L) {
    actual_method <- "AddModuleScore"
    for (st in names(subtype_markers)) {
      genes <- intersect(subtype_markers[[st]], rownames(sub))
      if (length(genes) > 0L) {
        safe_col <- gsub("[^A-Za-z0-9_]", "_", st)
        sub <- AddModuleScore(sub, features = list(genes), name = safe_col)
        col_name <- paste0(safe_col, "1")
        if (col_name %in% colnames(sub@meta.data)) {
          scored_names <- c(scored_names, st)
          score_cols   <- c(score_cols, col_name)
        }
      }
    }
  }

  cl_ids <- levels(Idents(sub))
  if (length(score_cols) == 0L) {
    sub_map <- rep("Unassigned", length(cl_ids))
    names(sub_map) <- cl_ids
    return(list(obj = sub, subtype_map = sub_map, method_used = actual_method))
  }

  score_mat <- t(vapply(cl_ids, function(cl) {
    cells <- WhichCells(sub, idents = cl)
    colMeans(sub@meta.data[cells, score_cols, drop = FALSE])
  }, numeric(length(score_cols))))
  if (length(score_cols) == 1L) {
    score_mat <- matrix(score_mat, ncol = 1L)
  }
  rownames(score_mat) <- cl_ids
  colnames(score_mat) <- scored_names

  use_z <- nrow(score_mat) >= 3L && ncol(score_mat) >= 2L
  z_mat <- if (use_z) scale(score_mat) else score_mat
  z_mat[!is.finite(z_mat)] <- 0

  sub_map <- vapply(cl_ids, function(cl) {
    colnames(z_mat)[which.max(z_mat[cl, ])]
  }, character(1))
  names(sub_map) <- cl_ids
  list(obj = sub, subtype_map = sub_map, method_used = actual_method)
}

save_subtype_dotplot <- function(sub, subtype_markers, group_col, pid, plot_name, title) {
  genes <- unique(unlist(subtype_markers, use.names = FALSE))
  genes <- intersect(genes, rownames(sub))
  if (length(genes) < 2L || length(unique(sub@meta.data[[group_col]])) < 2L) {
    return(invisible(FALSE))
  }
  tryCatch({
    p <- DotPlot(sub, features = genes, group.by = group_col) +
      RotatedAxis() +
      ggtitle(title) +
      theme(axis.text.x = element_text(size = 8.5))
    w <- max(9, min(18, length(genes) * 0.42 + 3))
    h <- max(4.5, length(unique(sub@meta.data[[group_col]])) * 0.55 + 2.5)
    save_plot(p, pid, plot_name, width = w, height = h)
    TRUE
  }, error = function(e) {
    message("Subtype dotplot skipped: ", conditionMessage(e))
    FALSE
  })
}

run_subtype_propeller <- function(sub, subtype_col, pid, out_csv) {
  if (!requireNamespace("speckle", quietly = TRUE)) return(FALSE)
  meta <- sub@meta.data
  if (!all(c(subtype_col, "group") %in% colnames(meta))) return(FALSE)
  donor_col <- if ("donor_id" %in% colnames(meta)) "donor_id" else "sample"
  if (!donor_col %in% colnames(meta)) return(FALSE)

  subtypes <- as.character(meta[[subtype_col]])
  donors   <- as.character(meta[[donor_col]])
  groups   <- as.character(meta$group)
  if (length(unique(subtypes)) < 2L || length(unique(groups)) < 2L) return(FALSE)
  d_per_g <- tapply(donors, groups, function(x) length(unique(x)))
  if (any(d_per_g < 2L)) return(FALSE)

  tryCatch({
    prop_res <- speckle::propeller(
      clusters  = subtypes,
      sample    = donors,
      group     = groups,
      transform = "logit"
    )
    prop_df <- as.data.frame(prop_res)
    prop_df <- cbind(subtype = rownames(prop_df), prop_df)
    rownames(prop_df) <- NULL
    save_csv(prop_df, pid, out_csv)
    TRUE
  }, error = function(e) {
    message("Subtype propeller skipped: ", conditionMessage(e))
    FALSE
  })
}

# Robust functional / polarization module scoring via UCell (rank-based,
# dataset-independent) with automatic fallback to Seurat::AddModuleScore.
score_functional_modules <- function(sub, module_markers, score_method, pid,
                                     prefix, slot_label, legacy_pol_prefix = NULL) {
  if (is.null(module_markers) || length(module_markers) == 0L) {
    return(list(obj = sub, scored = FALSE, method_used = NULL, modules = character(0)))
  }
  valid_mods <- Filter(function(g) length(intersect(g, rownames(sub))) > 0L, module_markers)
  if (length(valid_mods) == 0L) {
    return(list(obj = sub, scored = FALSE, method_used = NULL, modules = character(0)))
  }

  use_ucell <- identical(tolower(score_method %||% "ucell"), "ucell") &&
               requireNamespace("UCell", quietly = TRUE)
  method_used <- if (use_ucell) "UCell" else "AddModuleScore"
  mod_cols <- character(0)
  mod_labels <- character(0)

  if (use_ucell) {
    safe_names <- make.unique(paste0("mod_", gsub("[^A-Za-z0-9_]", "_", names(valid_mods))), sep = "_")
    uc_list <- valid_mods
    names(uc_list) <- safe_names
    uc_ok <- tryCatch({
      sub <- UCell::AddModuleScore_UCell(sub, features = uc_list, name = "_UCell")
      TRUE
    }, error = function(e) {
      message("UCell module scoring failed (", conditionMessage(e), ") — falling back to AddModuleScore.")
      FALSE
    })
    if (uc_ok) {
      orig_names <- names(valid_mods)
      for (i in seq_along(safe_names)) {
        col_nm <- paste0(safe_names[i], "_UCell")
        if (col_nm %in% colnames(sub@meta.data)) {
          mod_cols <- c(mod_cols, col_nm)
          mod_labels <- c(mod_labels, orig_names[i])
        }
      }
    } else {
      method_used <- "AddModuleScore"
    }
  }

  if (length(mod_cols) == 0L) {
    method_used <- "AddModuleScore"
    for (pm in names(valid_mods)) {
      safe_pm <- paste0(gsub("[^A-Za-z0-9_]", "_", pm), "_score")
      sub <- AddModuleScore(sub, features = list(valid_mods[[pm]]), name = safe_pm)
      col_nm <- paste0(safe_pm, "1")
      if (col_nm %in% colnames(sub@meta.data)) {
        mod_cols <- c(mod_cols, col_nm)
        mod_labels <- c(mod_labels, pm)
      }
    }
  }

  if (length(mod_cols) == 0L) {
    return(list(obj = sub, scored = FALSE, method_used = NULL, modules = character(0)))
  }

  mod_df <- sub@meta.data |>
    group_by(group) |>
    summarise(across(all_of(mod_cols), ~ round(mean(.x, na.rm = TRUE), 4)), .groups = "drop")
  mod_df$scoring_method <- method_used
  out_csv <- if (!is.null(legacy_pol_prefix)) paste0(legacy_pol_prefix, ".csv") else paste0(prefix, "_modules.csv")
  save_csv(mod_df, pid, out_csv)
  if (!is.null(legacy_pol_prefix)) {
    save_csv(mod_df, pid, paste0(prefix, "_modules.csv"))
  }

  tryCatch({
    long_rows <- lapply(seq_along(mod_cols), function(i) {
      col <- mod_cols[i]
      lbl <- mod_labels[i]
      if (lbl == "M1") lbl <- "M1 (Pro-inflammatory)"
      if (lbl == "M2") lbl <- "M2 (Anti-inflammatory)"
      data.frame(
        group = as.character(sub@meta.data$group),
        axis  = lbl,
        score = as.numeric(sub@meta.data[[col]]),
        stringsAsFactors = FALSE
      )
    })
    long_df <- do.call(rbind, long_rows)
    grps <- unique(long_df$group)
    sub_txt <- NULL
    if (length(grps) == 2L) {
      p_strs <- vapply(unique(long_df$axis), function(ax) {
        d_ax <- long_df[long_df$axis == ax, , drop = FALSE]
        pv <- tryCatch(stats::wilcox.test(score ~ group, data = d_ax)$p.value, error = function(e) NA_real_)
        if (is.na(pv)) return(paste0(ax, ": NA"))
        sprintf("%s: Wilcoxon p = %.2e", ax, pv)
      }, character(1))
      sub_txt <- paste(p_strs, collapse = "  |  ")
    }
    p_mod <- ggplot(long_df, aes(x = group, y = score, fill = group)) +
      geom_violin(trim = TRUE, alpha = 0.7) +
      geom_boxplot(width = 0.16, outlier.size = 0.4, fill = "white") +
      facet_wrap(~ axis, scales = "free_y") +
      labs(
        x = NULL,
        y = sprintf("Module score (%s)", method_used),
        title = sprintf("%s Functional Module Scores (%s)", slot_label, method_used),
        subtitle = sub_txt
      ) +
      theme_bw() +
      theme(legend.position = "none")
    plot_name <- if (!is.null(legacy_pol_prefix)) legacy_pol_prefix else paste0(prefix, "_modules")
    save_plot(p_mod, pid, plot_name, width = max(9.5, length(mod_cols) * 4.2), height = 5)
  }, error = function(e) message("Module score plot skipped: ", conditionMessage(e)))

  list(obj = sub, scored = TRUE, method_used = method_used, modules = mod_labels)
}

# Pseudotime trajectory inference via slingshot with optional CytoTRACE2 root
# inference (falls back to transcriptional complexity / median detected genes).
run_subtype_trajectory <- function(sub, subtype_col, pid, prefix, params, slot_label) {
  traj_enable <- isTRUE(params$trajectory_enable %||% TRUE)
  if (!traj_enable) {
    return(list(used = FALSE, skip_reason = "disabled"))
  }
  if (!requireNamespace("slingshot", quietly = TRUE) ||
      !requireNamespace("SingleCellExperiment", quietly = TRUE)) {
    message("slingshot not installed — skipping subtype trajectory inference.")
    return(list(used = FALSE, skip_reason = "package_missing"))
  }
  if (ncol(sub) < 50L || !"umap" %in% Reductions(sub)) {
    return(list(used = FALSE, skip_reason = "too_few_cells_or_no_umap"))
  }
  cl_vec <- as.character(sub@meta.data[[subtype_col]])
  uniq_cl <- unique(cl_vec[!is.na(cl_vec) & nzchar(cl_vec)])
  if (length(uniq_cl) < 2L) {
    return(list(used = FALSE, skip_reason = "fewer_than_two_subtypes"))
  }

  tryCatch({
    umap_emb <- Embeddings(sub, "umap")
    user_root <- as.character(params$trajectory_start_cluster %||% "")
    user_root <- trimws(user_root)
    root_cluster <- NULL
    root_method <- "transcriptional_complexity"

    if (nzchar(user_root) && user_root %in% uniq_cl) {
      root_cluster <- user_root
      root_method <- "user_specified"
    } else if (requireNamespace("CytoTRACE2", quietly = TRUE)) {
      root_cluster <- tryCatch({
        cnts <- as.matrix(GetAssayData(sub, assay = "RNA", layer = "counts"))
        sp <- if (identical(tolower(params$organism %||% "human"), "mouse")) "mouse" else "human"
        ct2 <- CytoTRACE2::cytotrace2(cnts, species = sp, is_seurat = FALSE, ncores = 1L)
        pot <- as.numeric(ct2$CytoTRACE2_Score)
        means <- tapply(pot, cl_vec, mean, na.rm = TRUE)
        root_method <<- "CytoTRACE2"
        names(means)[which.max(means)]
      }, error = function(e) {
        message("CytoTRACE2 root inference skipped (", conditionMessage(e), ") — using transcriptional complexity.")
        NULL
      })
    }

    if (is.null(root_cluster) || !root_cluster %in% uniq_cl) {
      # High transcriptional diversity (detected gene count) is a well-known
      # CytoTRACE proxy for developmental potency when CytoTRACE2 is absent.
      nf <- if ("nFeature_RNA" %in% colnames(sub@meta.data)) {
        as.numeric(sub@meta.data$nFeature_RNA)
      } else {
        as.numeric(Matrix::colSums(GetAssayData(sub, assay = "RNA", layer = "counts") > 0))
      }
      meds <- tapply(nf, cl_vec, stats::median, na.rm = TRUE)
      root_cluster <- names(meds)[which.max(meds)]
      root_method <- "transcriptional_complexity"
    }

    dummy <- Matrix::Matrix(0, nrow = 2L, ncol = ncol(sub), sparse = TRUE)
    rownames(dummy) <- c("G1", "G2"); colnames(dummy) <- colnames(sub)
    sce <- SingleCellExperiment::SingleCellExperiment(
      assays = list(counts = dummy),
      colData = data.frame(subtype = cl_vec, row.names = colnames(sub))
    )
    SingleCellExperiment::reducedDim(sce, "UMAP") <- umap_emb

    sce <- slingshot::slingshot(
      sce,
      clusterLabels = "subtype",
      reducedDim = "UMAP",
      start.clus = root_cluster
    )
    pt_mat <- slingshot::slingPseudotime(sce)
    if (is.null(pt_mat) || ncol(pt_mat) == 0L) {
      return(list(used = FALSE, skip_reason = "no_lineages_found"))
    }
    n_lineages <- ncol(pt_mat)
    pt_mean <- apply(pt_mat, 1L, function(v) mean(v, na.rm = TRUE))
    pt_primary <- as.numeric(pt_mat[, 1L])

    # Summary table by subtype & group
    pt_df <- data.frame(
      cell      = colnames(sub),
      subtype   = cl_vec,
      group     = as.character(sub@meta.data$group),
      pseudotime = round(pt_mean, 4),
      lineage1_pt = round(pt_primary, 4),
      stringsAsFactors = FALSE
    )
    pt_summary <- pt_df |>
      group_by(subtype, group) |>
      summarise(
        n_cells = n(),
        median_pseudotime = round(stats::median(pseudotime, na.rm = TRUE), 3),
        mean_pseudotime   = round(mean(pseudotime, na.rm = TRUE), 3),
        .groups = "drop"
      )
    save_csv(pt_summary, pid, paste0(prefix, "_pseudotime_summary.csv"))

    # 1) UMAP colored by pseudotime + principal curves
    plot_df <- data.frame(
      UMAP_1 = umap_emb[, 1L],
      UMAP_2 = umap_emb[, 2L],
      pseudotime = pt_mean,
      subtype = cl_vec,
      stringsAsFactors = FALSE
    )
    curves <- slingshot::slingCurves(sce, as.df = TRUE)
    p_traj <- ggplot(plot_df, aes(x = UMAP_1, y = UMAP_2, color = pseudotime)) +
      geom_point(size = 0.7, alpha = 0.85) +
      viridis::scale_color_viridis(option = "plasma", na.value = "grey80", name = "Pseudotime") +
      theme_classic(base_size = 11) +
      labs(
        title = sprintf("%s Slingshot Trajectory (root: %s)", slot_label, root_cluster),
        subtitle = sprintf("%d lineage(s) | root method: %s", n_lineages, root_method)
      )
    if (!is.null(curves) && nrow(curves) > 0L) {
      x_col <- colnames(curves)[1L]; y_col <- colnames(curves)[2L]
      p_traj <- p_traj +
        geom_path(data = curves, aes(x = .data[[x_col]], y = .data[[y_col]], group = Lineage),
                  inherit.aes = FALSE, color = "#111827", linewidth = 1.0, alpha = 0.85)
    }
    save_plot(p_traj, pid, paste0(prefix, "_trajectory_umap"), width = 8.5, height = 6.5)

    # 2) Pseudotime density by group
    valid_pt <- pt_df[is.finite(pt_df$pseudotime), , drop = FALSE]
    if (nrow(valid_pt) >= 20L && length(unique(valid_pt$group)) >= 2L) {
      sub_txt <- NULL
      if (length(unique(valid_pt$group)) == 2L) {
        pv <- tryCatch(stats::wilcox.test(pseudotime ~ group, data = valid_pt)$p.value, error = function(e) NA_real_)
        if (!is.na(pv)) sub_txt <- sprintf("Wilcoxon p = %.2e", pv)
      }
      p_dens <- ggplot(valid_pt, aes(x = pseudotime, fill = group, color = group)) +
        geom_density(alpha = 0.35, linewidth = 0.8) +
        theme_bw(base_size = 11) +
        labs(
          x = "Slingshot pseudotime",
          y = "Cell density",
          title = sprintf("%s Pseudotime Distribution by Group", slot_label),
          subtitle = sub_txt
        )
      save_plot(p_dens, pid, paste0(prefix, "_trajectory_density"), width = 8.5, height = 5)
    }

    # 3) Dynamic genes correlated with primary lineage pseudotime (Spearman)
    n_dyn <- 0L
    hvgs <- VariableFeatures(sub)
    if (length(hvgs) < 30L) hvgs <- rownames(sub)[seq_len(min(500L, nrow(sub)))]
    hvgs <- intersect(hvgs[seq_len(min(800L, length(hvgs)))], rownames(sub))
    valid_idx <- which(is.finite(pt_primary))
    if (length(hvgs) >= 5L && length(valid_idx) >= 30L) {
      expr_mat <- GetAssayData(sub, assay = "RNA", layer = "data")[hvgs, valid_idx, drop = FALSE]
      pt_v <- pt_primary[valid_idx]
      cor_rows <- lapply(seq_len(nrow(expr_mat)), function(i) {
        v <- as.numeric(expr_mat[i, ])
        if (stats::sd(v) == 0) return(NULL)
        ct <- tryCatch(
          suppressWarnings(stats::cor.test(v, pt_v, method = "spearman", exact = FALSE)),
          error = function(e) NULL
        )
        if (is.null(ct) || !is.finite(ct$estimate)) return(NULL)
        data.frame(
          gene = rownames(expr_mat)[i],
          spearman_rho = round(unname(ct$estimate), 4),
          p_value = ct$p.value,
          lineage = "Lineage1",
          stringsAsFactors = FALSE
        )
      })
      cor_df <- do.call(rbind, Filter(Negate(is.null), cor_rows))
      if (!is.null(cor_df) && nrow(cor_df) > 0L) {
        cor_df$fdr <- stats::p.adjust(cor_df$p_value, method = "BH")
        cor_df <- cor_df[order(cor_df$fdr, -abs(cor_df$spearman_rho)), , drop = FALSE]
        sig_df <- cor_df[cor_df$fdr < 0.05 & abs(cor_df$spearman_rho) >= 0.2, , drop = FALSE]
        top_df <- if (nrow(sig_df) > 0L) head(sig_df, 50L) else head(cor_df, 30L)
        n_dyn <- nrow(sig_df)
        save_csv(top_df, pid, paste0(prefix, "_trajectory_genes.csv"))

        # Pseudotime-ordered heatmap of top 25 dynamic genes
        hm_genes <- head(top_df$gene, 25L)
        if (length(hm_genes) >= 3L && requireNamespace("pheatmap", quietly = TRUE)) {
          ord_cells <- valid_idx[order(pt_primary[valid_idx])]
          # Bin cells into 50 smooth pseudotime quantiles for crisp visualization
          n_bins <- min(50L, length(ord_cells))
          bins <- cut(seq_along(ord_cells), breaks = n_bins, labels = FALSE)
          hm_raw <- as.matrix(GetAssayData(sub, assay = "RNA", layer = "data")[hm_genes, ord_cells, drop = FALSE])
          hm_binned <- sapply(seq_len(n_bins), function(b) rowMeans(hm_raw[, bins == b, drop = FALSE]))
          hm_scaled <- t(scale(t(hm_binned)))
          hm_scaled[!is.finite(hm_scaled)] <- 0
          hm_scaled[hm_scaled > 2.5] <- 2.5
          hm_scaled[hm_scaled < -2.5] <- -2.5
          tmp_png <- file.path(tempdir(), paste0(prefix, "_trajectory_heatmap.png"))
          grDevices::png(tmp_png, width = 9, height = max(5.5, length(hm_genes) * 0.28 + 2), units = "in", res = 180)
          pheatmap::pheatmap(
            hm_scaled,
            cluster_cols = FALSE,
            cluster_rows = TRUE,
            show_colnames = FALSE,
            color = grDevices::colorRampPalette(c("#2563EB", "#F8FAFC", "#DC2626"))(80),
            main = sprintf("%s Dynamic Genes Along Pseudotime (Lineage 1)", slot_label)
          )
          grDevices::dev.off()
          oss_upload(tmp_png, sprintf("projects/%s/figures/%s_trajectory_heatmap.png", pid, prefix))
          unlink(tmp_png)
        }
      }
    }

    list(
      used            = TRUE,
      root_cluster    = root_cluster,
      root_method     = root_method,
      n_lineages      = as.integer(n_lineages),
      n_dynamic_genes = as.integer(n_dyn)
    )
  }, error = function(e) {
    message("Slingshot trajectory skipped: ", conditionMessage(e))
    list(used = FALSE, skip_reason = paste0("error: ", conditionMessage(e)))
  })
}
