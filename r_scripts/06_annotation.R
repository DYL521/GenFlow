suppressPackageStartupMessages({
  library(Seurat); library(ggplot2); library(patchwork); library(dplyr)
})
source("utils/params.R"); source("utils/progress.R"); source("utils/oss_io.R")
source("utils/audit.R")
STEP <- 6; STEP_NAME <- "细胞类型注释"
STEP_START <- Sys.time()

# Liver cell type marker genes (matching M202506240211)
LIVER_MARKERS <- list(
  "EC"          = c("PECAM1","CDH5","ENG","CLEC14A","VWF"),
  "LSEC"        = c("LYVE1","STAB1","STAB2","CLEC4G","CLEC4M","FCN2","FCN3"),
  "Macrophage"  = c("CD68","MARCO","VSIG4","TIMD4","CSF1R","C1QB","C1QC"),
  "T_cell"      = c("CD3D","CD3E","CD3G","TRAC","TRBC1","CD8A","CD4"),
  "B_cell"      = c("CD19","MS4A1","CD79A","CD79B","IGHM","IGHG1"),
  "pDC"         = c("LILRA4","IL3RA","CLEC4C","JCHAIN","PTCRA"),
  "ILC"         = c("KLRB1","NCR1","GNLY","NKG7","GZMB"),
  "Mast"        = c("TPSAB1","TPSB2","CPA3","KIT","ENPP3"),
  "Mesenchyme"  = c("ACTA2","COL1A1","COL1A2","DCN","LUM","PDGFRB"),
  "Epithelia"   = c("ALB","APOA1","APOA2","FABP1","HNF4A","ASGR1")
)

tryCatch({
  args <- parse_args(); pid <- args$project_id; params <- load_params(args$params)

  log_step(STEP, STEP_NAME, 10, "Loading clustered object...")
  seurat <- load_seurat(pid, "05_clustered.rds")

  log_step(STEP, STEP_NAME, 20, "Joining layers (Seurat v5)...")
  seurat <- JoinLayers(seurat)

  marker_min_pct <- params$min_pct %||% 0.25
  marker_min_lfc <- params$min_logfc %||% 0.25
  top_n_markers  <- params$top_markers_per_cluster %||% 10
  log_step(STEP, STEP_NAME, 25, "Finding cluster marker genes (Wilcoxon)...")
  all_markers <- FindAllMarkers(seurat, only.pos = TRUE, min.pct = marker_min_pct,
                                logfc.threshold = marker_min_lfc, test.use = "wilcox", verbose = FALSE)
  save_csv(all_markers, pid, "06_all_markers_wilcox.csv")

  log_step(STEP, STEP_NAME, 60, "Scoring cell types with marker gene sets...")
  for (ct in names(LIVER_MARKERS)) {
    genes <- intersect(LIVER_MARKERS[[ct]], rownames(seurat))
    if (length(genes) > 0) {
      seurat <- AddModuleScore(seurat, features = list(genes), name = ct)
    }
  }

  # Assign cell type to each cluster by highest module score
  score_cols <- paste0(names(LIVER_MARKERS), "1")
  score_cols <- score_cols[score_cols %in% colnames(seurat@meta.data)]

  cluster_ids <- levels(Idents(seurat))
  cell_type_map <- sapply(cluster_ids, function(cl) {
    cells_in_cl <- WhichCells(seurat, idents = cl)
    mean_scores <- colMeans(seurat@meta.data[cells_in_cl, score_cols, drop = FALSE])
    best <- names(which.max(mean_scores))
    sub("1$", "", best)
  })

  seurat$cell_type <- unname(cell_type_map[as.character(Idents(seurat))])

  log_step(STEP, STEP_NAME, 80, "Generating annotation plots...")
  p_ann <- DimPlot(seurat, group.by = "cell_type", label = TRUE, label.size = 3,
                   reduction = "umap") +
    ggtitle("Cell Type Annotation") + theme(legend.position = "right")
  save_plot(p_ann, pid, "06_umap_annotated", width = 12, height = 8)

  # Dot plot of marker genes
  top_markers <- all_markers %>% group_by(cluster) %>%
    slice_max(avg_log2FC, n = top_n_markers) %>% pull(gene) %>% unique()
  p_dot <- DotPlot(seurat, features = top_markers, group.by = "cell_type") +
    theme(axis.text.x = element_text(angle = 45, hjust = 1))
  save_plot(p_dot, pid, "06_dotplot_markers",
            width = max(14, length(top_markers) * 0.35), height = 6)

  # Cell type proportion per group
  prop_df <- seurat@meta.data %>%
    group_by(group, cell_type) %>% summarise(n = n(), .groups = "drop") %>%
    group_by(group) %>% mutate(pct = n / sum(n) * 100)
  p_bar <- ggplot(prop_df, aes(x = group, y = pct, fill = cell_type)) +
    geom_bar(stat = "identity") + labs(y = "Cell proportion (%)") +
    theme_classic()
  save_plot(p_bar, pid, "06_celltype_proportion", width = 8, height = 6)
  save_csv(prop_df, pid, "06_celltype_proportion.csv")

  save_seurat(seurat, pid, "06_annotated.rds")

  ct_counts <- table(seurat$cell_type)
  write_audit(pid, STEP, STEP_NAME,
    params_used = list(
      marker_source = params$marker_source %||% "builtin",
      min_pct       = marker_min_pct,
      min_logfc     = marker_min_lfc,
      top_markers_per_cluster = top_n_markers
    ),
    stats = list(
      n_cell_types = length(unique(seurat$cell_type)),
      top_types    = names(head(sort(ct_counts, decreasing = TRUE), 5))
    ),
    started_at = STEP_START
  )
  log_done(STEP, STEP_NAME, sprintf("%d cell types annotated: %s.",
           length(ct_counts), paste(names(ct_counts), collapse=", ")))
}, error = function(e) { log_error(STEP, STEP_NAME, conditionMessage(e)); quit(status = 1) })
