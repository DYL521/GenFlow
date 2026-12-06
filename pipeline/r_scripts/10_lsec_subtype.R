suppressPackageStartupMessages({
  library(Seurat); library(ggplot2); library(patchwork); library(dplyr); library(jsonlite)
})
source("utils/params.R"); source("utils/progress.R"); source("utils/oss_io.R")
source("utils/audit.R"); source("utils/seurat_compat.R"); source("utils/subtype_helpers.R")
STEP <- 10; STEP_NAME <- "LSEC 亚群分析"
STEP_START <- Sys.time()

LSEC_SUBTYPES <- list(
  "Zone 1 LSEC"    = c("FCN2", "FCN3", "C1QB", "C1QC", "CLEC1B"),
  "Zone 2 LSEC"    = c("CLEC4G", "CLEC4M", "LYVE1", "STAB1"),
  "Zone 3 LSEC"    = c("STAB2", "CD14", "ICAM1", "VCAM1"),
  "Activated LSEC" = c("PECAM1", "CDH5", "VWF", "KDR", "NOS3")
)

tryCatch({
  set.seed(42)
  args <- parse_args(); pid <- args$project_id; params <- load_params(args$params)

  if (!isTRUE(params$enabled %||% TRUE)) {
    log_done(STEP, STEP_NAME, "用户已关闭此步骤 — 跳过。"); quit(status = 0)
  }
  sub_res  <- params$subtype_resolution %||% 0.3
  organism <- params$organism %||% params$species %||% "human"
  target_types <- resolve_target_cell_types(params, c("LSEC"))
  raw_markers  <- resolve_subtype_markers(params, LSEC_SUBTYPES)
  marker_src   <- params$subtype_marker_source %||% "builtin"

  log_step(STEP, STEP_NAME, 10, sprintf(
    "Subsetting %s cells (%d subtype panels, %s)...",
    paste(target_types, collapse = "/"), length(raw_markers), marker_src
  ))
  seurat <- load_seurat(pid, "06_annotated.rds")
  lsec_cells <- colnames(seurat)[as.character(seurat$cell_type) %in% target_types]
  if (length(lsec_cells) < 20) {
    log_done(STEP, STEP_NAME, sprintf(
      "%s cells not found or too few (%d) — skipping.",
      paste(target_types, collapse = "/"), length(lsec_cells)
    ))
    quit(status = 0)
  }
  sub <- subset(seurat, cells = lsec_cells)

  log_step(STEP, STEP_NAME, 30, sprintf("Re-clustering %d LSEC cells...", ncol(sub)))
  sc_res <- subcluster_with_harmony(sub, npcs = 15L, res = sub_res, batch_key = "sample")
  sub <- sc_res$obj
  reduction_use <- sc_res$reduction_use

  lsec_markers <- adapt_marker_case(raw_markers, organism = organism, available_genes = rownames(sub))
  scored <- score_subtypes_zscore(sub, lsec_markers)
  sub <- scored$obj
  sub$lsec_subtype <- unname(scored$subtype_map[as.character(Idents(sub))])

  p_umap <- DimPlot(sub, group.by = "lsec_subtype", label = TRUE, reduction = "umap") +
    ggtitle(sprintf("LSEC Subtypes (%s)", toupper(reduction_use)))
  p_grp  <- DimPlot(sub, group.by = "group", reduction = "umap") + ggtitle("By Group")
  save_plot(p_umap | p_grp, pid, "10_lsec_subtype_umap", width = 14, height = 6)

  save_subtype_dotplot(sub, lsec_markers, "lsec_subtype", pid, "10_lsec_subtype_dotplot",
                       "LSEC Subtype Canonical Markers")

  # On small cell pools (a few hundred), default min.pct=0.25 + logfc=0.25
  # routinely returns 0 markers. Try a fall-back relaxed pass before giving
  # up so the report has SOMETHING actionable.
  sub <- prep_markers(sub)
  markers <- FindAllMarkers(sub, only.pos = TRUE, min.pct = 0.25,
                            logfc.threshold = 0.25, verbose = FALSE,
                            recorrect_umi = FALSE)
  if (nrow(markers) == 0) {
    log_step(STEP, STEP_NAME, 80,
      "No markers at default thresholds — retrying with min.pct=0.1, logfc=0.1...")
    markers <- FindAllMarkers(sub, only.pos = TRUE, min.pct = 0.1,
                              logfc.threshold = 0.1, verbose = FALSE,
                              recorrect_umi = FALSE)
  }
  if (nrow(markers) == 0) {
    skip_note <- list(
      reason = sprintf("LSEC 亚群细胞数过少 (%d 个), 即使放宽阈值也找不到统计显著的标志基因",
                       ncol(sub)),
      n_cells = ncol(sub),
      n_subtypes = length(unique(sub$lsec_subtype))
    )
    sk_tmp <- file.path(tempdir(), "10_lsec_subtype_markers_skipped.json")
    writeLines(jsonlite::toJSON(skip_note, auto_unbox = TRUE, pretty = TRUE), sk_tmp)
    oss_upload(sk_tmp, sprintf("projects/%s/results/10_lsec_subtype_markers_skipped.json", pid))
    file.remove(sk_tmp)
  }
  save_csv(markers, pid, "10_lsec_subtype_markers.csv")

  prop_df <- sub@meta.data |>
    group_by(group, lsec_subtype) |>
    summarise(n = n(), .groups = "drop") |>
    group_by(group) |>
    mutate(pct = n / sum(n) * 100)
  p_prop <- ggplot(prop_df, aes(x = group, y = pct, fill = lsec_subtype)) +
    geom_bar(stat = "identity") + labs(y = "LSEC subtype proportion (%)") + theme_classic()
  save_plot(p_prop, pid, "10_lsec_proportion", width = 8, height = 6)
  save_csv(prop_df, pid, "10_lsec_proportion.csv")

  propeller_ok <- run_subtype_propeller(sub, "lsec_subtype", pid, "10_lsec_proportion_stats.csv")

  save_seurat(sub, pid, "10_lsec_subtype.rds")
  write_audit(pid, STEP, STEP_NAME,
    params_used = list(
      subtype_resolution    = sub_res,
      organism              = organism,
      subtype_marker_source = marker_src,
      target_cell_types     = as.list(target_types)
    ),
    stats = list(
      n_subtypes       = length(unique(sub$lsec_subtype)),
      subtype_names    = unique(sub$lsec_subtype),
      reduction_use    = reduction_use,
      propeller_tested = propeller_ok
    ),
    started_at = STEP_START
  )
  log_done(STEP, STEP_NAME, sprintf(
    "LSEC subtypes (%s): %s.", reduction_use, paste(unique(sub$lsec_subtype), collapse = ", ")
  ))
}, error = function(e) { log_error(STEP, STEP_NAME, conditionMessage(e)); quit(status = 1) })
