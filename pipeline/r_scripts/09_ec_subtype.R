suppressPackageStartupMessages({
  library(Seurat); library(ggplot2); library(patchwork); library(dplyr)
})
source("utils/params.R"); source("utils/progress.R"); source("utils/oss_io.R")
source("utils/audit.R"); source("utils/seurat_compat.R")
STEP <- 9; STEP_NAME <- "EC 亚群分析"
STEP_START <- Sys.time()

# EC subtype markers (matching M202506240211 Fig)
EC_SUBTYPES <- list(
  "Artery EC"   = c("GJA5","LTBP4","FBLN2","CXCL12","EFNB2"),
  "Capillary EC"= c("CA4","RGCC","HPGD","BTNL9","PRX"),
  "Vein EC"     = c("ACKR1","PLVAP","IL6ST","ADGRG6"),
  "Tip EC"      = c("ESM1","APLN","PGF","ANGPT2"),
  "Lymph EC"    = c("PROX1","LYVE1","PDPN","CCL21"),
  "LSEC"        = c("STAB1","STAB2","CLEC4G","FCN2","FCN3")
)

tryCatch({
  set.seed(42)
  args <- parse_args(); pid <- args$project_id; params <- load_params(args$params)

  if (!isTRUE(params$enabled %||% TRUE)) {
    log_done(STEP, STEP_NAME, "用户已关闭此步骤 — 跳过。"); quit(status = 0)
  }
  sub_res <- params$subtype_resolution %||% 0.4

  log_step(STEP, STEP_NAME, 10, "Subsetting EC cells...")
  seurat <- load_seurat(pid, "06_annotated.rds")
  ec_cells <- WhichCells(seurat, expression = cell_type %in% c("EC","LSEC"))
  if (length(ec_cells) < 20) {
    log_done(STEP, STEP_NAME, sprintf("EC/LSEC cells not found or too few (%d) — skipping.", length(ec_cells)))
    quit(status = 0)
  }
  sub <- subset(seurat, cells = ec_cells)

  log_step(STEP, STEP_NAME, 30, sprintf("Re-clustering %d EC/LSEC cells...", ncol(sub)))
  # Sub-cluster on the RNA (log-normalized) assay rather than SCT residuals.
  # FindVariableFeatures on an SCT subset recombines the per-sample residual
  # matrices and dies with "number of columns of matrices must match" once a
  # model is sparsely represented in the subset (rare on big subsets like EC,
  # fatal on small ones like LSEC). RNA log-norm is the standard substrate for
  # sub-clustering + module scoring anyway, and is path-agnostic.
  if ("RNA" %in% Assays(sub)) { DefaultAssay(sub) <- "RNA"; sub <- ensure_rna_normalized(sub) }
  sub <- FindVariableFeatures(sub, nfeatures = 2000, verbose = FALSE)
  sub <- ScaleData(sub, verbose = FALSE)
  sub <- RunPCA(sub, npcs = 20, verbose = FALSE)
  sub <- RunUMAP(sub, dims = 1:20, verbose = FALSE)
  sub <- FindNeighbors(sub, dims = 1:20, verbose = FALSE)
  sub <- FindClusters(sub, resolution = sub_res, verbose = FALSE)

  sub <- prep_markers(sub)

  # Score subtypes
  for (st in names(EC_SUBTYPES)) {
    genes <- intersect(EC_SUBTYPES[[st]], rownames(sub))
    if (length(genes) > 0)
      sub <- AddModuleScore(sub, features = list(genes), name = gsub(" ", "_", st))
  }

  score_cols <- paste0(gsub(" ", "_", names(EC_SUBTYPES)), "1")
  score_cols  <- score_cols[score_cols %in% colnames(sub@meta.data)]
  cl_ids <- levels(Idents(sub))
  sub_map <- sapply(cl_ids, function(cl) {
    cells <- WhichCells(sub, idents = cl)
    ms <- colMeans(sub@meta.data[cells, score_cols, drop = FALSE])
    sub("1$", "", names(which.max(ms)))
  })
  sub$ec_subtype <- unname(sub_map[as.character(Idents(sub))])

  p_umap <- DimPlot(sub, group.by = "ec_subtype", label = TRUE, reduction = "umap") +
    ggtitle("EC Subtypes")
  p_grp  <- DimPlot(sub, group.by = "group", reduction = "umap") + ggtitle("By Group")
  save_plot(p_umap | p_grp, pid, "09_ec_subtype_umap", width = 14, height = 6)

  # recorrect_umi=FALSE: sub was already PrepSCTFindMarkers'd via prep_markers()
  # above; let FindAllMarkers reuse those corrected counts instead of re-running
  # SCT correction per cluster (which errors on the multi-model subset). No-op
  # on the LogNormalize path.
  markers <- FindAllMarkers(sub, only.pos = TRUE, min.pct = 0.25,
                            logfc.threshold = 0.25, verbose = FALSE,
                            recorrect_umi = FALSE)
  save_csv(markers, pid, "09_ec_subtype_markers.csv")

  prop_df <- sub@meta.data %>%
    group_by(group, ec_subtype) %>% summarise(n = n(), .groups = "drop") %>%
    group_by(group) %>% mutate(pct = n / sum(n) * 100)
  p_prop <- ggplot(prop_df, aes(x = group, y = pct, fill = ec_subtype)) +
    geom_bar(stat = "identity") + labs(y = "EC subtype proportion (%)") + theme_classic()
  save_plot(p_prop, pid, "09_ec_proportion", width = 8, height = 6)
  save_csv(prop_df, pid, "09_ec_proportion.csv")

  save_seurat(sub, pid, "09_ec_subtype.rds")
  write_audit(pid, STEP, STEP_NAME,
    params_used = list(subtype_resolution = sub_res),
    stats = list(
      n_subtypes    = length(unique(sub$ec_subtype)),
      subtype_names = unique(sub$ec_subtype)
    ),
    started_at = STEP_START
  )
  log_done(STEP, STEP_NAME, sprintf("EC subtypes: %s.", paste(unique(sub$ec_subtype), collapse=", ")))
}, error = function(e) { log_error(STEP, STEP_NAME, conditionMessage(e)); quit(status = 1) })
