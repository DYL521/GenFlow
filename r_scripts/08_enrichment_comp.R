suppressPackageStartupMessages({
  library(Seurat); library(clusterProfiler); library(ggplot2)
  library(org.Hs.eg.db); library(dplyr); library(jsonlite)
})
source("utils/params.R"); source("utils/progress.R"); source("utils/oss_io.R")
source("utils/audit.R"); source("utils/seurat_compat.R")
STEP <- 8; STEP_NAME <- "EC-Mac 富集分析"
STEP_START <- Sys.time()

tryCatch({
  args <- parse_args(); pid <- args$project_id; params <- load_params(args$params)

  log_step(STEP, STEP_NAME, 10, "Loading annotated object...")
  seurat <- load_seurat(pid, "06_annotated.rds")

  grouping <- params$grouping
  # Multi-group support: derive all groups from the new `groups` list. Fall back
  # to the legacy two-group fields when the frontend hasn't sent `groups` yet.
  if (!is.null(grouping$groups) && length(grouping$groups) > 0) {
    all_groups <- vapply(grouping$groups, function(g) g$name %||% g$label %||% "", character(1))
  } else {
    all_groups <- unique(as.character(seurat$group))
  }
  ctrl_grp <- grouping$control_group %||% all_groups[1]
  disease_groups <- setdiff(all_groups, ctrl_grp)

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

  # Housekeeping / ribosomal / mitochondrial / lncRNA genes pollute KEGG
  # pathway enrichment — they're shared across many "Neurodegenerative" /
  # "Proteasome" / "Oxidative phosphorylation" pathways, so the top hits
  # become uninterpretable when these dominate the input. Filter them out
  # of the gene list passed to bitr/enrichGO/enrichKEGG (keep them in the
  # DEG CSV so users can still inspect them).
  is_housekeeping <- function(g) {
    # mt / ribo / lncRNA / heat shock / sex-linked + nuclear-encoded mito
    # complex genes (NDUF*, ATP5*, COX*, UQCR*, SDH*) — the last family is
    # what drives "Parkinson/Huntington/Alzheimer" KEGG hits on broad DE
    # lists and obscures real signal.
    grepl("^(MT-|MTRNR|MTATP|MTND|MTCO|MTCYB|RPS|RPL|MRPS|MRPL|RNA[0-9]|HSPA|HSPB|HSP90|MALAT1|NEAT1|XIST|TSIX)", g) |
      grepl("^(LINC|MIR|SNOR|RPSAP|RPLP|EEF1)", g) |
      grepl("^(IGH[ADEGM]|IGHV|IGK[CV]|IGL[CV]|IGLL|IGJ|JCHAIN|TR[ABGD][CV])", g) |
      grepl("^(NDUF[ABCSV]|ATP5|ATP6V|COX[0-9]|UQCR|SDH[ABCD]|CYC1)", g)
  }

  run_enrichment <- function(cell_type_label, group1, group2, legacy = FALSE) {
    log_step(STEP, STEP_NAME, 30, sprintf("DEG: %s in %s vs %s...", cell_type_label, group1, group2))
    cells <- WhichCells(seurat, expression = cell_type == cell_type_label)
    if (length(cells) == 0) {
      log_step(STEP, STEP_NAME, 32, sprintf("Skipping %s: no cells found.", cell_type_label))
      return(NULL)
    }
    sub   <- subset(seurat, cells = cells)

    Idents(sub) <- sub$group
    if (!all(c(group1, group2) %in% levels(Idents(sub)))) return(NULL)
    sub <- prep_markers(sub)
    # On the SCT path FindMarkers defaults to recorrect_umi=TRUE, which re-runs
    # the cross-sample UMI correction on just the two groups being compared and
    # re-triggers "multiple models with unequal library sizes" — even though
    # prep_markers() already ran PrepSCTFindMarkers(). Reuse those corrected
    # counts instead. The arg is a no-op on the LogNormalize path.
    deg <- FindMarkers(sub, ident.1 = group2, ident.2 = group1,
                       test.use = deg_test, min.pct = 0.1,
                       logfc.threshold = 0.25, verbose = FALSE,
                       recorrect_umi = FALSE)
    deg <- deg[deg$p_val_adj < pcut, ]
    # Sanitize filenames: cell types may contain spaces; group names are user-provided.
    safe_ct <- gsub(" ", "_", cell_type_label)
    safe_g1 <- gsub("[^A-Za-z0-9_-]", "_", group1)
    safe_g2 <- gsub("[^A-Za-z0-9_-]", "_", group2)
    save_csv(deg, pid, sprintf("08_deg_%s_%s_vs_%s.csv", safe_ct, safe_g2, safe_g1))

    # Enrichment gene list: drop housekeeping/ribo/mt + cap at top-N by |logFC|.
    # On 5-10k DEGs, KEGG returns hundreds of "significant" pathways dominated
    # by the largest term sizes — capping focuses on the biology the user
    # actually wants to see. Keeps DEG CSV unchanged.
    deg_for_enrich <- deg[!is_housekeeping(rownames(deg)), , drop = FALSE]
    n_filtered <- nrow(deg) - nrow(deg_for_enrich)
    top_for_enrich <- params$top_for_enrichment %||% 500
    if (nrow(deg_for_enrich) > top_for_enrich) {
      ord <- order(abs(deg_for_enrich$avg_log2FC), decreasing = TRUE)
      deg_for_enrich <- deg_for_enrich[ord[seq_len(top_for_enrich)], , drop = FALSE]
    }
    log_step(STEP, STEP_NAME, 35, sprintf(
      "%s: enrichment input = %d genes (dropped %d housekeeping; capped at top |logFC|).",
      cell_type_label, nrow(deg_for_enrich), n_filtered))

    # GO enrichment
    gene_ids <- bitr(rownames(deg_for_enrich), fromType = "SYMBOL", toType = "ENTREZID",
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
      save_plot(p_go, pid, sprintf("08_go_%s_%s_vs_%s", safe_ct, safe_g2, safe_g1),
                width = 10, height = 8)
      save_csv(as.data.frame(ego), pid, sprintf("08_go_%s_%s_vs_%s.csv", safe_ct, safe_g2, safe_g1))
      # Legacy unsuffixed filenames for the primary disease group (keeps the
      # two-group report template working until it is updated for 3+ groups).
      if (legacy) {
        save_plot(p_go, pid, sprintf("08_go_%s", safe_ct), width = 10, height = 8)
        save_csv(as.data.frame(ego), pid, sprintf("08_go_%s.csv", safe_ct))
      }
    }

    # KEGG enrichment
    ekegg <- enrichKEGG(gene      = gene_ids,
                         organism  = if (org_species == "human") "hsa" else "mmu",
                         pAdjustMethod = padj_method,
                         pvalueCutoff = pcut)
    if (!is.null(ekegg) && nrow(ekegg) > 0) {
      p_kegg <- dotplot(ekegg, showCategory = top_n) +
        ggtitle(sprintf("%s: KEGG (%s vs %s)", cell_type_label, group2, group1))
      save_plot(p_kegg, pid, sprintf("08_kegg_%s_%s_vs_%s", safe_ct, safe_g2, safe_g1),
                width = 10, height = 8)
      save_csv(as.data.frame(ekegg), pid, sprintf("08_kegg_%s_%s_vs_%s.csv", safe_ct, safe_g2, safe_g1))
      if (legacy) {
        save_plot(p_kegg, pid, sprintf("08_kegg_%s", safe_ct), width = 10, height = 8)
        save_csv(as.data.frame(ekegg), pid, sprintf("08_kegg_%s.csv", safe_ct))
      }
    } else {
      # No significant KEGG hits — emit a placeholder so the report can show a
      # meaningful "why missing" message instead of a generic 404.
      reason <- if (length(gene_ids) < 20) {
        sprintf("仅 %d 个 DEG 映射到 Entrez ID, 数据点不足以做 KEGG 富集", length(gene_ids))
      } else {
        sprintf("KEGG 富集未找到显著通路 (p < %.3f, %d 个输入基因)", pcut, length(gene_ids))
      }
      skip_note <- list(reason = reason, n_input_genes = length(gene_ids),
                         cell_type = cell_type_label, comparison = sprintf("%s_vs_%s", group2, group1))
      sk_tmp <- file.path(tempdir(), sprintf("08_kegg_%s_%s_vs_%s_skipped.json", safe_ct, safe_g2, safe_g1))
      writeLines(jsonlite::toJSON(skip_note, auto_unbox = TRUE, pretty = TRUE), sk_tmp)
      oss_upload(sk_tmp, sprintf("projects/%s/results/08_kegg_%s_%s_vs_%s_skipped.json",
                                 pid, safe_ct, safe_g2, safe_g1))
      file.remove(sk_tmp)
      if (legacy) {
        sk_tmp2 <- file.path(tempdir(), sprintf("08_kegg_%s_skipped.json", safe_ct))
        writeLines(jsonlite::toJSON(skip_note, auto_unbox = TRUE, pretty = TRUE), sk_tmp2)
        oss_upload(sk_tmp2, sprintf("projects/%s/results/08_kegg_%s_skipped.json", pid, safe_ct))
        file.remove(sk_tmp2)
      }
    }
  }

  # Run pairwise enrichment for EC and Macrophage across all group combinations.
  # The primary comparison (control vs first disease group) also writes legacy
  # unsuffixed filenames so the existing two-group report template still works.
  primary_dis <- disease_groups[1]
  comparisons <- combn(all_groups, 2, simplify = TRUE)
  for (i in seq_len(ncol(comparisons))) {
    g1 <- comparisons[1, i]
    g2 <- comparisons[2, i]
    is_primary <- (g1 == ctrl_grp && g2 == primary_dis)
    run_enrichment("EC",         g1, g2, legacy = is_primary)
    run_enrichment("Macrophage", g1, g2, legacy = is_primary)
  }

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
