suppressPackageStartupMessages({
  library(Seurat); library(ggplot2); library(patchwork); library(dplyr)
})
source("utils/params.R"); source("utils/progress.R"); source("utils/oss_io.R")
source("utils/audit.R"); source("utils/seurat_compat.R")
STEP <- 11; STEP_NAME <- "Mac 亚群分析"
STEP_START <- Sys.time()

MAC_SUBTYPES <- list(
  "Kupffer Cell"      = c("VSIG4","TIMD4","MARCO","CD163","CLEC4F"),
  "Monocyte-derived"  = c("CD14","S100A8","S100A9","VCAN","FCN1"),
  "Inflammatory Mac"  = c("IL1B","TNF","CXCL8","CCL3","CCL4"),
  "Anti-inflam Mac"   = c("MRC1","CD163","IL10","TGFB1","FOLR2"),
  "Proliferating Mac" = c("MKI67","TOP2A","PCNA","STMN1")
)

tryCatch({
  set.seed(42)
  args <- parse_args(); pid <- args$project_id; params <- load_params(args$params)

  if (!isTRUE(params$enabled %||% TRUE)) {
    log_done(STEP, STEP_NAME, "用户已关闭此步骤 — 跳过。"); quit(status = 0)
  }
  sub_res <- params$subtype_resolution %||% 0.35

  log_step(STEP, STEP_NAME, 10, "Subsetting Macrophage cells...")
  seurat <- load_seurat(pid, "06_annotated.rds")
  mac_cells <- WhichCells(seurat, expression = cell_type == "Macrophage")
  if (length(mac_cells) < 20) {
    log_done(STEP, STEP_NAME, sprintf("Macrophage cells not found or too few (%d) — skipping.", length(mac_cells)))
    quit(status = 0)
  }
  sub <- subset(seurat, cells = mac_cells)

  log_step(STEP, STEP_NAME, 30, sprintf("Re-clustering %d Macrophage cells...", ncol(sub)))
  # Sub-cluster on the RNA (log-normalized) assay rather than SCT residuals:
  # FindVariableFeatures on an SCT subset recombines per-sample residual
  # matrices and dies with "number of columns of matrices must match" when a
  # model is sparsely represented in the subset. RNA log-norm is the standard
  # substrate for sub-clustering + module scoring anyway, and is path-agnostic.
  if ("RNA" %in% Assays(sub)) { DefaultAssay(sub) <- "RNA"; sub <- ensure_rna_normalized(sub) }
  sub <- FindVariableFeatures(sub, nfeatures = 2000, verbose = FALSE)
  sub <- ScaleData(sub, verbose = FALSE)
  sub <- RunPCA(sub, npcs = 15, verbose = FALSE)
  sub <- RunUMAP(sub, dims = 1:15, verbose = FALSE)
  sub <- FindNeighbors(sub, dims = 1:15, verbose = FALSE)
  sub <- FindClusters(sub, resolution = sub_res, verbose = FALSE)

  sub <- JoinLayers(sub)

  for (st in names(MAC_SUBTYPES)) {
    genes <- intersect(MAC_SUBTYPES[[st]], rownames(sub))
    if (length(genes) > 0)
      sub <- AddModuleScore(sub, features = list(genes), name = gsub("[ -]","_",st))
  }
  score_cols <- paste0(gsub("[ -]","_",names(MAC_SUBTYPES)),"1")
  score_cols  <- score_cols[score_cols %in% colnames(sub@meta.data)]
  cl_ids <- levels(Idents(sub))
  sub_map <- sapply(cl_ids, function(cl) {
    cells <- WhichCells(sub, idents = cl)
    ms <- colMeans(sub@meta.data[cells, score_cols, drop = FALSE])
    sub("1$","",names(which.max(ms)))
  })
  sub$mac_subtype <- unname(sub_map[as.character(Idents(sub))])

  p_umap <- DimPlot(sub, group.by = "mac_subtype", label = TRUE, reduction = "umap") +
    ggtitle("Macrophage Subtypes")
  p_grp  <- DimPlot(sub, group.by = "group", reduction = "umap") + ggtitle("By Group")
  save_plot(p_umap | p_grp, pid, "11_mac_subtype_umap", width = 14, height = 6)

  # Prep the SCT assay once and reuse its corrected counts (recorrect_umi=FALSE)
  # so FindAllMarkers doesn't re-run cross-sample correction per cluster on this
  # multi-model subset. No-op on the LogNormalize path.
  sub <- prep_markers(sub)
  markers <- FindAllMarkers(sub, only.pos = TRUE, min.pct = 0.25,
                            logfc.threshold = 0.25, verbose = FALSE,
                            recorrect_umi = FALSE)
  save_csv(markers, pid, "11_mac_subtype_markers.csv")

  prop_df <- sub@meta.data %>%
    group_by(group, mac_subtype) %>% summarise(n=n(),.groups="drop") %>%
    group_by(group) %>% mutate(pct=n/sum(n)*100)
  p_prop <- ggplot(prop_df, aes(x=group, y=pct, fill=mac_subtype)) +
    geom_bar(stat="identity") + labs(y="Macrophage subtype proportion (%)") + theme_classic()
  save_plot(p_prop, pid, "11_mac_proportion", width=8, height=6)
  save_csv(prop_df, pid, "11_mac_proportion.csv")

  # Optional M1/M2 polarization scoring
  polarization <- isTRUE(params$polarization_score %||% TRUE)
  if (polarization) {
    m1 <- intersect(c("CD86","NOS2","TNF","IL1B","CXCL9","CXCL10","IL6"), rownames(sub))
    m2 <- intersect(c("CD163","MRC1","ARG1","IL10","TGFB1","FOLR2"), rownames(sub))
    if (length(m1) > 0) sub <- AddModuleScore(sub, features = list(m1), name = "M1_score")
    if (length(m2) > 0) sub <- AddModuleScore(sub, features = list(m2), name = "M2_score")
    pol_cols <- intersect(c("M1_score1","M2_score1"), colnames(sub@meta.data))
    if (length(pol_cols) > 0) {
      pol_df <- sub@meta.data %>% group_by(group) %>%
        summarise(across(all_of(pol_cols), ~ mean(.x)), .groups = "drop")
      save_csv(pol_df, pid, "11_mac_polarization.csv")
    }
  }

  save_seurat(sub, pid, "11_mac_subtype.rds")
  write_audit(pid, STEP, STEP_NAME,
    params_used = list(subtype_resolution = sub_res, polarization_score = polarization),
    stats = list(
      n_subtypes    = length(unique(sub$mac_subtype)),
      subtype_names = unique(sub$mac_subtype)
    ),
    started_at = STEP_START
  )
  log_done(STEP, STEP_NAME, sprintf("Mac subtypes: %s.", paste(unique(sub$mac_subtype), collapse=", ")))
}, error = function(e) { log_error(STEP, STEP_NAME, conditionMessage(e)); quit(status = 1) })
