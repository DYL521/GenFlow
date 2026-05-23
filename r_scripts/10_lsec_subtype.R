suppressPackageStartupMessages({
  library(Seurat); library(ggplot2); library(patchwork); library(dplyr)
})
source("utils/params.R"); source("utils/progress.R"); source("utils/oss_io.R")
source("utils/audit.R")
STEP <- 10; STEP_NAME <- "LSEC 亚群分析"
STEP_START <- Sys.time()

LSEC_SUBTYPES <- list(
  "Zone 1 LSEC"  = c("FCN2","FCN3","C1QB","C1QC","CLEC1B"),
  "Zone 2 LSEC"  = c("CLEC4G","CLEC4M","LYVE1","STAB1"),
  "Zone 3 LSEC"  = c("STAB2","CD14","ICAM1","VCAM1"),
  "Activated LSEC"= c("PECAM1","CDH5","VWF","KDR","NOS3")
)

tryCatch({
  args <- parse_args(); pid <- args$project_id; params <- load_params(args$params)

  if (!isTRUE(params$enabled %||% TRUE)) {
    log_done(STEP, STEP_NAME, "用户已关闭此步骤 — 跳过。"); quit(status = 0)
  }
  sub_res <- params$subtype_resolution %||% 0.3

  log_step(STEP, STEP_NAME, 10, "Subsetting LSEC cells...")
  seurat <- load_seurat(pid, "06_annotated.rds")
  lsec_cells <- WhichCells(seurat, expression = cell_type == "LSEC")
  if (length(lsec_cells) < 20) {
    log_done(STEP, STEP_NAME, sprintf("LSEC cells not found or too few (%d) — skipping.", length(lsec_cells)))
    quit(status = 0)
  }
  sub <- subset(seurat, cells = lsec_cells)

  log_step(STEP, STEP_NAME, 30, sprintf("Re-clustering %d LSEC cells...", ncol(sub)))
  sub <- FindVariableFeatures(sub, nfeatures = 2000, verbose = FALSE)
  sub <- ScaleData(sub, verbose = FALSE)
  sub <- RunPCA(sub, npcs = 15, verbose = FALSE)
  sub <- RunUMAP(sub, dims = 1:15, verbose = FALSE)
  sub <- FindNeighbors(sub, dims = 1:15, verbose = FALSE)
  sub <- FindClusters(sub, resolution = sub_res, verbose = FALSE)

  sub <- JoinLayers(sub)

  for (st in names(LSEC_SUBTYPES)) {
    genes <- intersect(LSEC_SUBTYPES[[st]], rownames(sub))
    if (length(genes) > 0)
      sub <- AddModuleScore(sub, features = list(genes), name = gsub(" ","_",st))
  }
  score_cols <- paste0(gsub(" ","_",names(LSEC_SUBTYPES)),"1")
  score_cols  <- score_cols[score_cols %in% colnames(sub@meta.data)]
  cl_ids <- levels(Idents(sub))
  sub_map <- sapply(cl_ids, function(cl) {
    cells <- WhichCells(sub, idents = cl)
    ms <- colMeans(sub@meta.data[cells, score_cols, drop = FALSE])
    sub("1$","",names(which.max(ms)))
  })
  sub$lsec_subtype <- unname(sub_map[as.character(Idents(sub))])

  p_umap <- DimPlot(sub, group.by = "lsec_subtype", label = TRUE, reduction = "umap") +
    ggtitle("LSEC Subtypes")
  p_grp  <- DimPlot(sub, group.by = "group", reduction = "umap") + ggtitle("By Group")
  save_plot(p_umap | p_grp, pid, "10_lsec_subtype_umap", width = 14, height = 6)

  markers <- FindAllMarkers(sub, only.pos = TRUE, min.pct = 0.25,
                            logfc.threshold = 0.25, verbose = FALSE)
  save_csv(markers, pid, "10_lsec_subtype_markers.csv")

  prop_df <- sub@meta.data %>%
    group_by(group, lsec_subtype) %>% summarise(n=n(),.groups="drop") %>%
    group_by(group) %>% mutate(pct=n/sum(n)*100)
  p_prop <- ggplot(prop_df, aes(x=group, y=pct, fill=lsec_subtype)) +
    geom_bar(stat="identity") + labs(y="LSEC subtype proportion (%)") + theme_classic()
  save_plot(p_prop, pid, "10_lsec_proportion", width=8, height=6)
  save_csv(prop_df, pid, "10_lsec_proportion.csv")

  save_seurat(sub, pid, "10_lsec_subtype.rds")
  write_audit(pid, STEP, STEP_NAME,
    params_used = list(subtype_resolution = sub_res),
    stats = list(
      n_subtypes    = length(unique(sub$lsec_subtype)),
      subtype_names = unique(sub$lsec_subtype)
    ),
    started_at = STEP_START
  )
  log_done(STEP, STEP_NAME, sprintf("LSEC subtypes: %s.", paste(unique(sub$lsec_subtype), collapse=", ")))
}, error = function(e) { log_error(STEP, STEP_NAME, conditionMessage(e)); quit(status = 1) })
