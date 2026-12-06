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

score_subtypes_zscore <- function(sub, subtype_markers) {
  scored_names <- character(0)
  score_cols   <- character(0)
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

  cl_ids <- levels(Idents(sub))
  if (length(score_cols) == 0L) {
    sub_map <- rep("Unassigned", length(cl_ids))
    names(sub_map) <- cl_ids
    return(list(obj = sub, subtype_map = sub_map))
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
  list(obj = sub, subtype_map = sub_map)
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
