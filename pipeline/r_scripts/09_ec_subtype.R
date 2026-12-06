suppressPackageStartupMessages({
  library(Seurat); library(ggplot2); library(patchwork); library(dplyr)
})
source("utils/params.R"); source("utils/progress.R"); source("utils/oss_io.R")
source("utils/audit.R"); source("utils/seurat_compat.R"); source("utils/subtype_helpers.R")
STEP <- 9; STEP_NAME <- "EC 亚群分析"
STEP_START <- Sys.time()

# EC subtype markers (human HGNC; auto-adapted to mouse title-case when organism=="mouse")
EC_SUBTYPES <- list(
  "Artery EC"    = c("GJA5", "LTBP4", "FBLN2", "CXCL12", "EFNB2"),
  "Capillary EC" = c("CA4", "RGCC", "HPGD", "BTNL9", "PRX"),
  "Vein EC"      = c("ACKR1", "PLVAP", "IL6ST", "ADGRG6"),
  "Tip EC"       = c("ESM1", "APLN", "PGF", "ANGPT2"),
  "Lymph EC"     = c("PROX1", "LYVE1", "PDPN", "CCL21"),
  "LSEC"         = c("STAB1", "STAB2", "CLEC4G", "FCN2", "FCN3")
)

tryCatch({
  set.seed(42)
  args <- parse_args(); pid <- args$project_id; params <- load_params(args$params)

  if (!isTRUE(params$enabled %||% TRUE)) {
    log_done(STEP, STEP_NAME, "用户已关闭此步骤 — 跳过。"); quit(status = 0)
  }
  sub_res  <- params$subtype_resolution %||% 0.4
  organism <- params$organism %||% params$species %||% "human"
  target_types <- resolve_target_cell_types(params, c("EC", "LSEC"))
  raw_markers  <- resolve_subtype_markers(params, EC_SUBTYPES)
  marker_src   <- params$subtype_marker_source %||% "builtin"

  log_step(STEP, STEP_NAME, 10, sprintf(
    "Subsetting %s cells (%d subtype panels, %s)...",
    paste(target_types, collapse = "/"), length(raw_markers), marker_src
  ))
  seurat <- load_seurat(pid, "06_annotated.rds")
  ec_cells <- colnames(seurat)[as.character(seurat$cell_type) %in% target_types]
  if (length(ec_cells) < 20) {
    log_done(STEP, STEP_NAME, sprintf(
      "%s cells not found or too few (%d) — skipping.",
      paste(target_types, collapse = "/"), length(ec_cells)
    ))
    quit(status = 0)
  }
  sub <- subset(seurat, cells = ec_cells)

  log_step(STEP, STEP_NAME, 30, sprintf("Re-clustering %d EC/LSEC cells...", ncol(sub)))
  sc_res <- subcluster_with_harmony(sub, npcs = 20L, res = sub_res, batch_key = "sample")
  sub <- sc_res$obj
  reduction_use <- sc_res$reduction_use

  sub <- prep_markers(sub)

  # Species-adapted markers + column z-scored module scoring across subclusters.
  ec_markers <- adapt_marker_case(raw_markers, organism = organism, available_genes = rownames(sub))
  scored <- score_subtypes_zscore(sub, ec_markers)
  sub <- scored$obj
  sub$ec_subtype <- unname(scored$subtype_map[as.character(Idents(sub))])

  p_umap <- DimPlot(sub, group.by = "ec_subtype", label = TRUE, reduction = "umap") +
    ggtitle(sprintf("EC Subtypes (%s)", toupper(reduction_use)))
  p_grp  <- DimPlot(sub, group.by = "group", reduction = "umap") + ggtitle("By Group")
  save_plot(p_umap | p_grp, pid, "09_ec_subtype_umap", width = 14, height = 6)

  save_subtype_dotplot(sub, ec_markers, "ec_subtype", pid, "09_ec_subtype_dotplot",
                       "EC Subtype Canonical Markers")

  # recorrect_umi=FALSE: sub was already PrepSCTFindMarkers'd via prep_markers()
  # above; let FindAllMarkers reuse those corrected counts instead of re-running
  # SCT correction per cluster (which errors on the multi-model subset). No-op
  # on the LogNormalize path.
  markers <- FindAllMarkers(sub, only.pos = TRUE, min.pct = 0.25,
                            logfc.threshold = 0.25, verbose = FALSE,
                            recorrect_umi = FALSE)
  save_csv(markers, pid, "09_ec_subtype_markers.csv")

  prop_df <- sub@meta.data |>
    group_by(group, ec_subtype) |>
    summarise(n = n(), .groups = "drop") |>
    group_by(group) |>
    mutate(pct = n / sum(n) * 100)
  p_prop <- ggplot(prop_df, aes(x = group, y = pct, fill = ec_subtype)) +
    geom_bar(stat = "identity") + labs(y = "EC subtype proportion (%)") + theme_classic()
  save_plot(p_prop, pid, "09_ec_proportion", width = 8, height = 6)
  save_csv(prop_df, pid, "09_ec_proportion.csv")

  propeller_ok <- run_subtype_propeller(sub, "ec_subtype", pid, "09_ec_proportion_stats.csv")

  save_seurat(sub, pid, "09_ec_subtype.rds")
  write_audit(pid, STEP, STEP_NAME,
    params_used = list(
      subtype_resolution    = sub_res,
      organism              = organism,
      subtype_marker_source = marker_src,
      target_cell_types     = as.list(target_types)
    ),
    stats = list(
      n_subtypes       = length(unique(sub$ec_subtype)),
      subtype_names    = unique(sub$ec_subtype),
      reduction_use    = reduction_use,
      propeller_tested = propeller_ok
    ),
    started_at = STEP_START
  )
  log_done(STEP, STEP_NAME, sprintf(
    "EC subtypes (%s): %s.", reduction_use, paste(unique(sub$ec_subtype), collapse = ", ")
  ))
}, error = function(e) { log_error(STEP, STEP_NAME, conditionMessage(e)); quit(status = 1) })
