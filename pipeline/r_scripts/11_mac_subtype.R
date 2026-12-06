suppressPackageStartupMessages({
  library(Seurat); library(ggplot2); library(patchwork); library(dplyr)
})
source("utils/params.R"); source("utils/progress.R"); source("utils/oss_io.R")
source("utils/audit.R"); source("utils/seurat_compat.R"); source("utils/subtype_helpers.R")
STEP <- 11; STEP_NAME <- "Mac 亚群分析"
STEP_START <- Sys.time()

MAC_SUBTYPES <- list(
  "Kupffer Cell"      = c("VSIG4", "TIMD4", "MARCO", "CD163", "CLEC4F"),
  "Monocyte-derived"  = c("CD14", "S100A8", "S100A9", "VCAN", "FCN1"),
  "Inflammatory Mac"  = c("IL1B", "TNF", "CXCL8", "CCL3", "CCL4"),
  "Anti-inflam Mac"   = c("MRC1", "CD163", "IL10", "TGFB1", "FOLR2"),
  "Proliferating Mac" = c("MKI67", "TOP2A", "PCNA", "STMN1")
)

tryCatch({
  set.seed(42)
  args <- parse_args(); pid <- args$project_id; params <- load_params(args$params)

  if (!isTRUE(params$enabled %||% TRUE)) {
    log_done(STEP, STEP_NAME, "用户已关闭此步骤 — 跳过。"); quit(status = 0)
  }
  sub_res  <- params$subtype_resolution %||% 0.35
  organism <- params$organism %||% params$species %||% "human"
  target_types <- resolve_target_cell_types(params, c("Macrophage"))
  raw_markers  <- resolve_subtype_markers(params, MAC_SUBTYPES)
  marker_src   <- params$subtype_marker_source %||% "builtin"

  log_step(STEP, STEP_NAME, 10, sprintf(
    "Subsetting %s cells (%d subtype panels, %s)...",
    paste(target_types, collapse = "/"), length(raw_markers), marker_src
  ))
  seurat <- load_seurat(pid, "06_annotated.rds")
  mac_cells <- colnames(seurat)[as.character(seurat$cell_type) %in% target_types]
  if (length(mac_cells) < 20) {
    log_done(STEP, STEP_NAME, sprintf(
      "%s cells not found or too few (%d) — skipping.",
      paste(target_types, collapse = "/"), length(mac_cells)
    ))
    quit(status = 0)
  }
  sub <- subset(seurat, cells = mac_cells)

  log_step(STEP, STEP_NAME, 30, sprintf("Re-clustering %d Macrophage cells...", ncol(sub)))
  sc_res <- subcluster_with_harmony(sub, npcs = 15L, res = sub_res, batch_key = "sample")
  sub <- sc_res$obj
  reduction_use <- sc_res$reduction_use

  mac_markers <- adapt_marker_case(raw_markers, organism = organism, available_genes = rownames(sub))
  scored <- score_subtypes_zscore(sub, mac_markers)
  sub <- scored$obj
  sub$mac_subtype <- unname(scored$subtype_map[as.character(Idents(sub))])

  p_umap <- DimPlot(sub, group.by = "mac_subtype", label = TRUE, reduction = "umap") +
    ggtitle(sprintf("Macrophage Subtypes (%s)", toupper(reduction_use)))
  p_grp  <- DimPlot(sub, group.by = "group", reduction = "umap") + ggtitle("By Group")
  save_plot(p_umap | p_grp, pid, "11_mac_subtype_umap", width = 14, height = 6)

  save_subtype_dotplot(sub, mac_markers, "mac_subtype", pid, "11_mac_subtype_dotplot",
                       "Macrophage Subtype Canonical Markers")

  sub <- prep_markers(sub)
  markers <- FindAllMarkers(sub, only.pos = TRUE, min.pct = 0.25,
                            logfc.threshold = 0.25, verbose = FALSE,
                            recorrect_umi = FALSE)
  save_csv(markers, pid, "11_mac_subtype_markers.csv")

  prop_df <- sub@meta.data |>
    group_by(group, mac_subtype) |>
    summarise(n = n(), .groups = "drop") |>
    group_by(group) |>
    mutate(pct = n / sum(n) * 100)
  p_prop <- ggplot(prop_df, aes(x = group, y = pct, fill = mac_subtype)) +
    geom_bar(stat = "identity") + labs(y = "Macrophage subtype proportion (%)") + theme_classic()
  save_plot(p_prop, pid, "11_mac_proportion", width = 8, height = 6)
  save_csv(prop_df, pid, "11_mac_proportion.csv")

  propeller_ok <- run_subtype_propeller(sub, "mac_subtype", pid, "11_mac_proportion_stats.csv")

  # Optional polarization / functional module scoring (injected or default M1/M2).
  polarization <- isTRUE(params$polarization_score %||% TRUE)
  if (polarization) {
    default_pol <- list(
      M1 = c("CD86", "NOS2", "TNF", "IL1B", "CXCL9", "CXCL10", "IL6"),
      M2 = c("CD163", "MRC1", "ARG1", "IL10", "TGFB1", "FOLR2")
    )
    raw_pol <- params$polarization_markers
    if (!is.null(raw_pol) && length(raw_pol) > 0L) {
      raw_pol <- lapply(raw_pol, function(g) as.character(unlist(g, use.names = FALSE)))
      raw_pol <- raw_pol[vapply(raw_pol, function(g) length(g) > 0L, logical(1))]
      if (length(raw_pol) == 0L) raw_pol <- default_pol
    } else {
      raw_pol <- default_pol
    }
    pol_markers <- adapt_marker_case(raw_pol, organism = organism, available_genes = rownames(sub))
    pol_cols <- character(0)
    pol_labels <- character(0)
    for (pm in names(pol_markers)) {
      if (length(pol_markers[[pm]]) > 0L) {
        safe_pm <- paste0(gsub("[^A-Za-z0-9_]", "_", pm), "_score")
        sub <- AddModuleScore(sub, features = list(pol_markers[[pm]]), name = safe_pm)
        col_nm <- paste0(safe_pm, "1")
        if (col_nm %in% colnames(sub@meta.data)) {
          pol_cols <- c(pol_cols, col_nm)
          pol_labels <- c(pol_labels, pm)
        }
      }
    }
    if (length(pol_cols) > 0L) {
      pol_df <- sub@meta.data |>
        group_by(group) |>
        summarise(across(all_of(pol_cols), ~ round(mean(.x), 4)), .groups = "drop")
      save_csv(pol_df, pid, "11_mac_polarization.csv")

      tryCatch({
        long_rows <- lapply(seq_along(pol_cols), function(i) {
          col <- pol_cols[i]
          lbl <- pol_labels[i]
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
            pv <- tryCatch(
              stats::wilcox.test(score ~ group, data = d_ax)$p.value,
              error = function(e) NA_real_
            )
            if (is.na(pv)) return(paste0(ax, ": NA"))
            sprintf("%s: Wilcoxon p = %.2e", ax, pv)
          }, character(1))
          sub_txt <- paste(p_strs, collapse = "  |  ")
        }
        p_pol <- ggplot(long_df, aes(x = group, y = score, fill = group)) +
          geom_violin(trim = TRUE, alpha = 0.7) +
          geom_boxplot(width = 0.16, outlier.size = 0.4, fill = "white") +
          facet_wrap(~ axis, scales = "free_y") +
          labs(
            x = NULL, y = "Module score",
            title = "Macrophage Functional / Polarization Scores",
            subtitle = sub_txt
          ) +
          theme_bw() +
          theme(legend.position = "none")
        save_plot(p_pol, pid, "11_mac_polarization", width = max(10, length(pol_cols) * 4.5), height = 5)
      }, error = function(e) message("Polarization plot skipped: ", conditionMessage(e)))
    }
  }

  save_seurat(sub, pid, "11_mac_subtype.rds")
  write_audit(pid, STEP, STEP_NAME,
    params_used = list(
      subtype_resolution    = sub_res,
      polarization_score    = polarization,
      organism              = organism,
      subtype_marker_source = marker_src,
      target_cell_types     = as.list(target_types)
    ),
    stats = list(
      n_subtypes       = length(unique(sub$mac_subtype)),
      subtype_names    = unique(sub$mac_subtype),
      reduction_use    = reduction_use,
      propeller_tested = propeller_ok
    ),
    started_at = STEP_START
  )
  log_done(STEP, STEP_NAME, sprintf(
    "Mac subtypes (%s): %s.", reduction_use, paste(unique(sub$mac_subtype), collapse = ", ")
  ))
}, error = function(e) { log_error(STEP, STEP_NAME, conditionMessage(e)); quit(status = 1) })
