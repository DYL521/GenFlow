suppressPackageStartupMessages({
  library(Seurat); library(clusterProfiler); library(ggplot2)
  library(org.Hs.eg.db); library(dplyr)
})
source("utils/params.R"); source("utils/progress.R"); source("utils/oss_io.R")
source("utils/audit.R")
STEP <- 8; STEP_NAME <- "EC-Mac 富集分析"
STEP_START <- Sys.time()

tryCatch({
  args <- parse_args(); pid <- args$project_id; params <- load_params(args$params)

  log_step(STEP, STEP_NAME, 10, "Loading annotated object...")
  seurat <- load_seurat(pid, "06_annotated.rds")

  grouping <- params$grouping
  ctrl_grp <- grouping$control_group
  dis_grp  <- grouping$disease_group

  # Backend sends organism; tolerate legacy species.
  org_species <- params$organism %||% params$species %||% "human"
  orgdb <- if (org_species == "human") org.Hs.eg.db else org.Mm.eg.db
  pcut  <- params$pvalue_cutoff %||% 0.05
  padj_method <- params$p_adj_method %||% "BH"
  top_n <- params$top_terms %||% 20

  # DEG test: wilcox (default), MAST, DESeq2, t. MAST/DESeq2 need their packages;
  # fall back to wilcox if the requested test's package isn't installed.
  deg_test <- params$deg_test %||% "wilcox"
  pkg_for_test <- c(DESeq2 = "DESeq2", MAST = "MAST")
  if (deg_test %in% names(pkg_for_test) &&
      !requireNamespace(pkg_for_test[[deg_test]], quietly = TRUE)) {
    log_step(STEP, STEP_NAME, 20, sprintf("%s requested but package unavailable — using wilcox.", deg_test))
    deg_test <- "wilcox"
  }

  run_enrichment <- function(cell_type_label, group1, group2) {
    log_step(STEP, STEP_NAME, 30, sprintf("DEG: %s in %s vs %s...", cell_type_label, group1, group2))
    cells <- WhichCells(seurat, expression = cell_type == cell_type_label)
    sub   <- subset(seurat, cells = cells)

    Idents(sub) <- sub$group
    if (!all(c(group1, group2) %in% levels(Idents(sub)))) return(NULL)
    sub <- JoinLayers(sub)
    deg <- FindMarkers(sub, ident.1 = group2, ident.2 = group1,
                       test.use = deg_test, min.pct = 0.1,
                       logfc.threshold = 0.25, verbose = FALSE)
    deg <- deg[deg$p_val_adj < pcut, ]
    save_csv(deg, pid, sprintf("08_deg_%s_%s_vs_%s.csv",
             gsub(" ", "_", cell_type_label), group2, group1))

    # GO enrichment
    gene_ids <- bitr(rownames(deg), fromType = "SYMBOL", toType = "ENTREZID",
                     OrgDb = orgdb, drop = TRUE)$ENTREZID
    if (length(gene_ids) < 5) return(NULL)

    ego <- enrichGO(gene       = gene_ids,
                    OrgDb      = orgdb,
                    ont        = "BP",
                    pAdjustMethod = padj_method,
                    pvalueCutoff  = pcut,
                    readable   = TRUE)
    if (!is.null(ego) && nrow(ego) > 0) {
      p_go <- dotplot(ego, showCategory = top_n) +
        ggtitle(sprintf("%s: GO-BP (%s vs %s)", cell_type_label, group2, group1))
      save_plot(p_go, pid, sprintf("08_go_%s", gsub(" ", "_", cell_type_label)),
                width = 10, height = 8)
      save_csv(as.data.frame(ego), pid, sprintf("08_go_%s.csv", gsub(" ", "_", cell_type_label)))
    }

    # KEGG enrichment
    ekegg <- enrichKEGG(gene      = gene_ids,
                         organism  = if (org_species == "human") "hsa" else "mmu",
                         pAdjustMethod = padj_method,
                         pvalueCutoff = pcut)
    if (!is.null(ekegg) && nrow(ekegg) > 0) {
      p_kegg <- dotplot(ekegg, showCategory = top_n) +
        ggtitle(sprintf("%s: KEGG (%s vs %s)", cell_type_label, group2, group1))
      save_plot(p_kegg, pid, sprintf("08_kegg_%s", gsub(" ", "_", cell_type_label)),
                width = 10, height = 8)
      save_csv(as.data.frame(ekegg), pid, sprintf("08_kegg_%s.csv", gsub(" ", "_", cell_type_label)))
    }
  }

  run_enrichment("EC",         ctrl_grp, dis_grp)
  run_enrichment("Macrophage", ctrl_grp, dis_grp)

  write_audit(pid, STEP, STEP_NAME,
    params_used = list(
      organism      = org_species,
      deg_test      = deg_test,
      pvalue_cutoff = pcut,
      qvalue_cutoff = params$qvalue_cutoff %||% 0.2,
      p_adj_method  = padj_method,
      top_terms     = top_n
    ),
    stats = list(
      cell_types_analysed = list("EC", "Macrophage")
    ),
    started_at = STEP_START,
    extra_pkgs = c("clusterProfiler")
  )
  log_done(STEP, STEP_NAME, "EC and Macrophage GO/KEGG enrichment completed.")
}, error = function(e) { log_error(STEP, STEP_NAME, conditionMessage(e)); quit(status = 1) })
