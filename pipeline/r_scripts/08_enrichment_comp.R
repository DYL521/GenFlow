suppressPackageStartupMessages({
  library(Seurat); library(clusterProfiler); library(ggplot2)
  library(org.Hs.eg.db); library(dplyr); library(jsonlite)
})
source("utils/params.R"); source("utils/progress.R"); source("utils/oss_io.R")
source("utils/audit.R"); source("utils/seurat_compat.R")
STEP <- 8; STEP_NAME <- "差异表达与富集分析"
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
  kegg_species <- if (org_species == "human") "hsa" else "mmu"
  reactome_org <- if (org_species == "human") "human" else "mouse"
  has_reactome <- requireNamespace("ReactomePA", quietly = TRUE)
  has_decoupler <- requireNamespace("decoupleR", quietly = TRUE)
  decoupler_enable <- isTRUE(params$decoupler_enable %||% TRUE) && has_decoupler
  decoupler_top_tfs <- as.integer(params$decoupler_top_tfs %||% 20L)
  progeny_net <- NULL
  collectri_net <- NULL
  decoupler_used <- FALSE
  progeny_computed <- 0L
  tf_computed <- 0L
  if (decoupler_enable) {
    ref_cache_root <- Sys.getenv("GENFLOW_REF_CACHE", unset = "/opt/genflow/ref_cache")
    prog_rds <- file.path(ref_cache_root, "decoupler", sprintf("progeny_%s.rds", org_species))
    coll_rds <- file.path(ref_cache_root, "decoupler", sprintf("collectri_%s.rds", org_species))
    progeny_net <- tryCatch(
      if (file.exists(prog_rds)) readRDS(prog_rds) else decoupleR::get_progeny(organism = org_species, top = 500),
      error = function(e) {
        message("PROGENy net unavailable: ", conditionMessage(e))
        NULL
      }
    )
    collectri_net <- tryCatch(
      if (file.exists(coll_rds)) {
        readRDS(coll_rds)
      } else {
        decoupleR::get_collectri(organism = org_species, split_complexes = FALSE)
      },
      error = function(e) {
        message("CollecTRI net unavailable: ", conditionMessage(e))
        NULL
      }
    )
  }
  gsea_rank_metric <- params$gsea_rank_metric %||% "log2fc"
  pcut  <- params$pvalue_cutoff %||% 0.05
  qcut  <- params$qvalue_cutoff %||% 0.2
  lfc   <- params$log2fc_cutoff %||% 0.585   # |log2FC| cutoff for the significant-DEG set
  padj_method <- params$p_adj_method %||% "BH"
  top_n <- params$top_terms %||% 20

  wrap_axis <- function(x, width = 30) {
    vapply(as.character(x), function(s) paste(strwrap(s, width = width), collapse = "\n"), character(1))
  }
  readable_enrich_plot <- function(p) {
    p +
      scale_y_discrete(labels = wrap_axis) +
      theme(axis.text.y = element_text(size = 9, lineheight = 0.9),
            plot.margin = margin(8, 18, 8, 18, "pt"))
  }

  # KEGG pathway data, fetched once and reused. enrichKEGG() re-downloads the
  # full KEGG gene↔pathway mapping over the network on *every* call — and this
  # step calls it for EC and Macrophage across every pairwise comparison, so the
  # online round-trips (and KEGG rate-limiting) dominated runtime. Instead pull
  # the mapping once via download_KEGG() and drive all enrichments through the
  # offline enricher() with TERM2GENE/TERM2NAME — this is exactly the USER_DATA
  # enrichKEGG builds internally, so results are equivalent. Cache to disk too so
  # subsequent runs skip the download entirely (KEGG changes slowly; delete the
  # cache file to refresh).
  .kegg_env <- new.env(parent = emptyenv())
  get_kegg_data <- function(species) {
    if (!is.null(.kegg_env[[species]])) return(.kegg_env[[species]])
    cache_dir <- file.path(Sys.getenv("LOCAL_STORAGE_ROOT", unset = tempdir()), "cache")
    dir.create(cache_dir, showWarnings = FALSE, recursive = TRUE)
    cache_file <- file.path(cache_dir, sprintf("kegg_%s.rds", species))
    kd <- NULL
    if (file.exists(cache_file)) {
      kd <- tryCatch(readRDS(cache_file), error = function(e) NULL)
    }
    if (is.null(kd)) {
      kd <- clusterProfiler::download_KEGG(species)
      tryCatch(saveRDS(kd, cache_file), error = function(e) NULL)
    }
    .kegg_env[[species]] <- kd
    kd
  }
  enrich_kegg_cached <- function(gene_ids, species) {
    kd <- get_kegg_data(species)
    res <- enricher(gene_ids,
                    TERM2GENE     = kd$KEGGPATHID2EXTID,
                    TERM2NAME     = kd$KEGGPATHID2NAME,
                    pAdjustMethod = padj_method,
                    pvalueCutoff  = pcut,
                    qvalueCutoff  = qcut)
    if (!is.null(res) && nrow(res) > 0) {
      res <- tryCatch(
        clusterProfiler::setReadable(res, OrgDb = orgdb, keyType = "ENTREZID"),
        error = function(e) res
      )
    }
    res
  }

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
  filter_housekeeping <- isTRUE(params$filter_housekeeping %||% TRUE)
  is_housekeeping <- function(g) {
    if (!filter_housekeeping) return(rep(FALSE, length(g)))
    # Case-insensitive matching covers both human (MT-/RPS/RPL/NDUF*) and
    # mouse (mt-/Rps/Rpl/Nduf*) housekeeping, ribosomal, Ig/TCR, and mito genes.
    grepl("^(MT-|MTRNR|MTATP|MTND|MTCO|MTCYB|RPS|RPL|MRPS|MRPL|RNA[0-9]|HSPA|HSPB|HSP90|MALAT1|NEAT1|XIST|TSIX)",
          g, ignore.case = TRUE) |
      grepl("^(LINC|MIR|SNOR|RPSAP|RPLP|EEF1)", g, ignore.case = TRUE) |
      grepl("^(IGH[ADEGM]|IGHV|IGK[CV]|IGL[CV]|IGLL|IGJ|JCHAIN|TR[ABGD][CV])", g, ignore.case = TRUE) |
      grepl("^(NDUF[ABCSV]|ATP5|ATP6V|COX[0-9]|UQCR|SDH[ABCD]|CYC1)", g, ignore.case = TRUE)
  }

  # DEG method: "pseudobulk" (default) aggregates counts per sample and tests
  # with edgeR — the statistically correct approach for multi-sample designs
  # (per-cell Wilcoxon treats cells as replicates and inflates significance;
  # Squair 2021). Falls back to Wilcoxon when a cell type has <2 samples/group.
  deg_method <- params$deg_method %||% "pseudobulk"
  has_edger  <- requireNamespace("edgeR", quietly = TRUE)
  wilcoxon_fallbacks <- character(0)

  # Pseudobulk DE via edgeR quasi-likelihood. Returns a Seurat-FindMarkers-shaped
  # data.frame (rownames=gene, avg_log2FC, p_val, p_val_adj) or NULL to signal
  # "not enough replication — fall back".
  pseudobulk_de <- function(sub, group1, group2) {
    if (!has_edger) return(NULL)
    meta <- sub@meta.data
    donor_col <- if ("donor_id" %in% colnames(meta)) "donor_id" else "sample"
    smap <- unique(meta[meta$group %in% c(group1, group2), c(donor_col, "group")])
    colnames(smap)[1] <- "donor_unit"
    ns <- table(smap$group)
    if (any(ns[c(group1, group2)] < 2)) return(NULL)   # need ≥2 donors/group
    counts <- GetAssayData(sub, assay = "RNA", layer = "counts")
    donors <- as.character(meta[[donor_col]])
    agg <- vapply(smap$donor_unit, function(d) {
      Matrix::rowSums(counts[, donors == d, drop = FALSE])
    }, numeric(nrow(counts)))
    grp <- factor(smap$group, levels = c(group1, group2))
    y <- edgeR::DGEList(counts = agg, group = grp)
    keep <- edgeR::filterByExpr(y, group = grp)
    y <- y[keep, , keep.lib.sizes = FALSE]
    y <- edgeR::calcNormFactors(y)
    design <- model.matrix(~ grp)
    test_coef <- 2L
    if ("batch" %in% colnames(meta)) {
      bmap <- unique(meta[meta$group %in% c(group1, group2), c(donor_col, "batch")])
      b_vec <- as.character(bmap$batch[match(smap$donor_unit, bmap[[donor_col]])])
      if (all(nzchar(b_vec)) && length(unique(b_vec)) >= 2) {
        bfac <- factor(b_vec)
        cand <- model.matrix(~ bfac + grp)
        if (qr(cand)$rank == ncol(cand) && nrow(cand) > ncol(cand)) {
          design <- cand
          test_coef <- ncol(design)
          message("pseudobulk_de: adjusting for batch covariate (~ batch + group)")
        }
      }
    }
    y <- edgeR::estimateDisp(y, design)
    fit <- edgeR::glmQLFit(y, design)
    qlf <- edgeR::glmQLFTest(fit, coef = test_coef)          # group2 vs group1
    tt <- edgeR::topTags(qlf, n = Inf)$table
    data.frame(row.names = rownames(tt),
               avg_log2FC = tt$logFC, p_val = tt$PValue, p_val_adj = tt$FDR,
               stringsAsFactors = FALSE)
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
    # Pseudobulk (edgeR) when possible, else per-cell Wilcoxon fallback.
    deg_method_used <- "wilcox"
    deg_all <- NULL
    if (deg_method == "pseudobulk") {
      deg_all <- tryCatch(pseudobulk_de(sub, group1, group2),
                          error = function(e) { message("pseudobulk failed: ", conditionMessage(e)); NULL })
      if (!is.null(deg_all)) deg_method_used <- "pseudobulk"
    }
    if (is.null(deg_all)) {
      if (deg_method == "pseudobulk") {
        wilcoxon_fallbacks <<- c(
          wilcoxon_fallbacks,
          sprintf("%s (%s vs %s)", cell_type_label, group2, group1)
        )
      }
      # On the SCT path FindMarkers defaults to recorrect_umi=TRUE, which re-runs
      # the cross-sample UMI correction and re-triggers "multiple models with
      # unequal library sizes"; prep_markers() already ran PrepSCTFindMarkers().
      deg_all <- FindMarkers(sub, ident.1 = group2, ident.2 = group1,
                         test.use = deg_test, min.pct = 0.1,
                         logfc.threshold = min(0.25, lfc), verbose = FALSE,
                         recorrect_umi = FALSE)
    }
    log_step(STEP, STEP_NAME, 33, sprintf("%s %s vs %s: DEG method = %s.",
             cell_type_label, group2, group1, deg_method_used))
    deg <- deg_all[deg_all$p_val_adj < pcut & abs(deg_all$avg_log2FC) >= lfc, ]
    # Sanitize filenames: cell types may contain spaces; group names are user-provided.
    safe_ct <- gsub(" ", "_", cell_type_label)
    safe_g1 <- gsub("[^A-Za-z0-9_-]", "_", group1)
    safe_g2 <- gsub("[^A-Za-z0-9_-]", "_", group2)
    save_csv(deg, pid, sprintf("08_deg_%s_%s_vs_%s.csv", safe_ct, safe_g2, safe_g1))

    # Volcano plot — the canonical DEG visualization (up/down/NS by |log2FC| and
    # adjusted p), with the top genes labelled via ggrepel.
    tryCatch({
      vdf <- deg_all
      vdf$gene <- rownames(vdf)
      vdf$sig <- ifelse(vdf$p_val_adj < pcut & abs(vdf$avg_log2FC) >= lfc,
                        ifelse(vdf$avg_log2FC > 0, "Up", "Down"), "NS")
      vdf$neglog10p <- -log10(pmax(vdf$p_val_adj, .Machine$double.xmin))
      lab <- head(vdf[order(vdf$p_val_adj), ][vdf$sig[order(vdf$p_val_adj)] != "NS", , drop = FALSE], 15)
      p_volc <- ggplot(vdf, aes(avg_log2FC, neglog10p, color = sig)) +
        geom_point(size = 0.7, alpha = 0.6) +
        scale_color_manual(values = c(Up = "#d62728", Down = "#1f77b4", NS = "grey75"),
                           name = NULL) +
        geom_vline(xintercept = c(-lfc, lfc), linetype = "dashed", color = "grey50") +
        geom_hline(yintercept = -log10(pcut), linetype = "dashed", color = "grey50") +
        labs(x = "log2 fold change", y = "-log10 adjusted p",
             title = sprintf("%s: %s vs %s", cell_type_label, group2, group1)) +
        theme_bw()
      if (requireNamespace("ggrepel", quietly = TRUE) && nrow(lab) > 0) {
        p_volc <- p_volc + ggrepel::geom_text_repel(
          data = lab, aes(label = gene), size = 3, max.overlaps = 20, show.legend = FALSE)
      }
      save_plot(p_volc, pid, sprintf("08_volcano_%s_%s_vs_%s", safe_ct, safe_g2, safe_g1),
                width = 8, height = 7)
      if (legacy) save_plot(p_volc, pid, sprintf("08_volcano_%s", safe_ct), width = 8, height = 7)
    }, error = function(e) message("volcano plot skipped: ", conditionMessage(e)))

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
                    qvalueCutoff  = qcut,
                    readable   = TRUE)
    if (!is.null(ego) && nrow(ego) > 0) {
      p_go <- dotplot(ego, showCategory = top_n) +
        ggtitle(sprintf("%s: GO-BP (%s vs %s)", cell_type_label, group2, group1))
      p_go <- readable_enrich_plot(p_go)
      go_h <- max(8, min(top_n, nrow(as.data.frame(ego))) * 0.38 + 2)
      save_plot(p_go, pid, sprintf("08_go_%s_%s_vs_%s", safe_ct, safe_g2, safe_g1),
                width = 12, height = go_h)
      save_csv(as.data.frame(ego), pid, sprintf("08_go_%s_%s_vs_%s.csv", safe_ct, safe_g2, safe_g1))
      # Legacy unsuffixed filenames for the primary disease group (keeps the
      # two-group report template working until it is updated for 3+ groups).
      if (legacy) {
        save_plot(p_go, pid, sprintf("08_go_%s", safe_ct), width = 12, height = go_h)
        save_csv(as.data.frame(ego), pid, sprintf("08_go_%s.csv", safe_ct))
      }
    }

    # KEGG enrichment — offline via cached KEGG data (see get_kegg_data above).
    ekegg <- enrich_kegg_cached(gene_ids, kegg_species)
    if (!is.null(ekegg) && nrow(ekegg) > 0) {
      p_kegg <- dotplot(ekegg, showCategory = top_n) +
        ggtitle(sprintf("%s: KEGG (%s vs %s)", cell_type_label, group2, group1))
      p_kegg <- readable_enrich_plot(p_kegg)
      kegg_h <- max(8, min(top_n, nrow(as.data.frame(ekegg))) * 0.38 + 2)
      save_plot(p_kegg, pid, sprintf("08_kegg_%s_%s_vs_%s", safe_ct, safe_g2, safe_g1),
                width = 12, height = kegg_h)
      save_csv(as.data.frame(ekegg), pid, sprintf("08_kegg_%s_%s_vs_%s.csv", safe_ct, safe_g2, safe_g1))
      if (legacy) {
        save_plot(p_kegg, pid, sprintf("08_kegg_%s", safe_ct), width = 12, height = kegg_h)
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

    # Reactome pathway enrichment — curated mechanistic pathways complementing KEGG.
    if (has_reactome && length(gene_ids) >= 5) {
      tryCatch({
        ereact <- ReactomePA::enrichPathway(
          gene          = gene_ids,
          organism      = reactome_org,
          pAdjustMethod = padj_method,
          pvalueCutoff  = pcut,
          qvalueCutoff  = qcut,
          readable      = TRUE
        )
        if (!is.null(ereact) && nrow(ereact) > 0) {
          p_react <- dotplot(ereact, showCategory = top_n) +
            ggtitle(sprintf("%s: Reactome (%s vs %s)", cell_type_label, group2, group1))
          p_react <- readable_enrich_plot(p_react)
          react_h <- max(8, min(top_n, nrow(as.data.frame(ereact))) * 0.38 + 2)
          save_plot(p_react, pid, sprintf("08_reactome_%s_%s_vs_%s", safe_ct, safe_g2, safe_g1),
                    width = 12, height = react_h)
          save_csv(as.data.frame(ereact), pid,
                   sprintf("08_reactome_%s_%s_vs_%s.csv", safe_ct, safe_g2, safe_g1))
          if (legacy) {
            save_plot(p_react, pid, sprintf("08_reactome_%s", safe_ct), width = 12, height = react_h)
            save_csv(as.data.frame(ereact), pid, sprintf("08_reactome_%s.csv", safe_ct))
          }
        }
      }, error = function(e) message("Reactome skipped: ", conditionMessage(e)))
    }

    # GSEA — ranked (whole-transcriptome) enrichment, complements the ORA above.
    # Uses ALL tested genes ranked by log2FC (or signed -log10(p) when selected),
    # so it catches coordinated shifts that don't pass the per-gene DEG cutoff.
    if (isTRUE(params$gsea_enable %||% TRUE)) {
      tryCatch({
        rank_df <- deg_all[!is_housekeeping(rownames(deg_all)), , drop = FALSE]
        map <- bitr(rownames(rank_df), fromType = "SYMBOL", toType = "ENTREZID",
                    OrgDb = orgdb, drop = TRUE)
        map <- map[!duplicated(map$SYMBOL), ]
        if (identical(gsea_rank_metric, "signed_stat") && "p_val" %in% colnames(rank_df)) {
          p_safe <- pmax(rank_df[map$SYMBOL, "p_val"], 1e-300)
          gl <- sign(rank_df[map$SYMBOL, "avg_log2FC"]) * (-log10(p_safe))
        } else {
          gl <- rank_df[map$SYMBOL, "avg_log2FC"]
        }
        names(gl) <- map$ENTREZID
        gl <- sort(gl[is.finite(gl)], decreasing = TRUE)
        if (length(gl) >= 50) {
          set.seed(42)
          gse <- gseGO(geneList = gl, OrgDb = orgdb, ont = "BP",
                       pvalueCutoff = pcut, pAdjustMethod = padj_method,
                       eps = 0, verbose = FALSE)
          if (!is.null(gse) && nrow(gse) > 0) {
            gse <- tryCatch(
              clusterProfiler::setReadable(gse, OrgDb = orgdb, keyType = "ENTREZID"),
              error = function(e) gse
            )
            gsea_top <- min(top_n, 12)
            p_gse <- dotplot(gse, showCategory = gsea_top, split = ".sign") +
              ggplot2::facet_grid(. ~ .sign) +
              ggtitle(sprintf("%s: GSEA GO-BP (%s vs %s)", cell_type_label, group2, group1))
            p_gse <- readable_enrich_plot(p_gse)
            gsea_h <- max(9, gsea_top * 0.5 + 3)
            save_plot(p_gse, pid, sprintf("08_gsea_go_%s_%s_vs_%s", safe_ct, safe_g2, safe_g1),
                      width = 14, height = gsea_h)
            save_csv(as.data.frame(gse), pid, sprintf("08_gsea_go_%s_%s_vs_%s.csv", safe_ct, safe_g2, safe_g1))
            if (legacy) {
              save_plot(p_gse, pid, sprintf("08_gsea_go_%s", safe_ct), width = 14, height = gsea_h)
              save_csv(as.data.frame(gse), pid, sprintf("08_gsea_go_%s.csv", safe_ct))
            }
          }
        }
      }, error = function(e) message("GSEA skipped: ", conditionMessage(e)))
    }

    # ── decoupleR: PROGENy pathway activity & CollecTRI TF activity ──────────
    if (decoupler_enable && (!is.null(progeny_net) || !is.null(collectri_net)) && nrow(deg_all) >= 20L) {
      tryCatch({
        p_safe <- pmax(deg_all$p_val %||% deg_all$p_val_adj, 1e-300)
        stat_vec <- sign(deg_all$avg_log2FC) * (-log10(p_safe))
        names(stat_vec) <- rownames(deg_all)
        stat_vec <- stat_vec[is.finite(stat_vec) & !is.na(names(stat_vec)) & nzchar(names(stat_vec))]
        stat_vec <- stat_vec[!duplicated(names(stat_vec))]
        if (length(stat_vec) >= 20L) {
          stat_mat <- matrix(stat_vec, ncol = 1L, dimnames = list(names(stat_vec), "stat"))

          if (!is.null(progeny_net)) {
            prog_res <- decoupleR::run_mlm(
              mat = stat_mat, net = progeny_net,
              .source = "source", .target = "target", .mor = "weight", minsize = 5
            )
            if (!is.null(prog_res) && nrow(prog_res) > 0L) {
              prog_df <- as.data.frame(prog_res)
              prog_df <- prog_df[order(prog_df$score, decreasing = TRUE), , drop = FALSE]
              save_csv(prog_df, pid, sprintf("08_progeny_%s_%s_vs_%s.csv", safe_ct, safe_g2, safe_g1))
              if (legacy) save_csv(prog_df, pid, sprintf("08_progeny_%s.csv", safe_ct))
              decoupler_used <<- TRUE
              progeny_computed <<- progeny_computed + 1L

              prog_df$source_f <- factor(prog_df$source, levels = rev(prog_df$source))
              prog_df$dir <- ifelse(prog_df$score >= 0, "Activated", "Repressed")
              p_prog <- ggplot(prog_df, aes(x = source_f, y = score, fill = dir)) +
                geom_col(width = 0.72) +
                geom_hline(yintercept = 0, color = "grey40") +
                coord_flip() +
                scale_fill_manual(values = c(Activated = "#d62728", Repressed = "#1f77b4"), name = NULL) +
                labs(
                  x = "PROGENy Pathway",
                  y = "Activity score (MLM)",
                  title = sprintf("%s: PROGENy Pathway Activity (%s vs %s)", cell_type_label, group2, group1)
                ) +
                theme_bw()
              save_plot(p_prog, pid, sprintf("08_progeny_%s_%s_vs_%s", safe_ct, safe_g2, safe_g1),
                        width = 8, height = 6)
              if (legacy) save_plot(p_prog, pid, sprintf("08_progeny_%s", safe_ct), width = 8, height = 6)
            }
          }

          if (!is.null(collectri_net)) {
            tf_res <- decoupleR::run_ulm(
              mat = stat_mat, net = collectri_net,
              .source = "source", .target = "target", .mor = "mor", minsize = 5
            )
            if (!is.null(tf_res) && nrow(tf_res) > 0L) {
              tf_df <- as.data.frame(tf_res)
              tf_df <- tf_df[order(abs(tf_df$score), decreasing = TRUE), , drop = FALSE]
              save_csv(tf_df, pid, sprintf("08_tf_activity_%s_%s_vs_%s.csv", safe_ct, safe_g2, safe_g1))
              if (legacy) save_csv(tf_df, pid, sprintf("08_tf_activity_%s.csv", safe_ct))
              decoupler_used <<- TRUE
              tf_computed <<- tf_computed + 1L

              tf_sig <- tf_df[tf_df$p_value < 0.05, , drop = FALSE]
              if (nrow(tf_sig) == 0L) tf_sig <- tf_df
              tf_top <- head(tf_sig, decoupler_top_tfs)
              tf_top <- tf_top[order(tf_top$score, decreasing = TRUE), , drop = FALSE]
              tf_top$source_f <- factor(tf_top$source, levels = rev(tf_top$source))
              tf_top$dir <- ifelse(tf_top$score >= 0, "Activated", "Repressed")
              p_tf <- ggplot(tf_top, aes(x = source_f, y = score, fill = dir)) +
                geom_col(width = 0.72) +
                geom_hline(yintercept = 0, color = "grey40") +
                coord_flip() +
                scale_fill_manual(values = c(Activated = "#d62728", Repressed = "#1f77b4"), name = NULL) +
                labs(
                  x = "Transcription Factor (CollecTRI)",
                  y = "Activity score (ULM)",
                  title = sprintf("%s: Top TF Activity (%s vs %s)", cell_type_label, group2, group1)
                ) +
                theme_bw()
              tf_h <- max(6, nrow(tf_top) * 0.28 + 2.2)
              save_plot(p_tf, pid, sprintf("08_tf_activity_%s_%s_vs_%s", safe_ct, safe_g2, safe_g1),
                        width = 8, height = tf_h)
              if (legacy) save_plot(p_tf, pid, sprintf("08_tf_activity_%s", safe_ct), width = 8, height = tf_h)
            }
          }
        }
      }, error = function(e) message("decoupleR skipped: ", conditionMessage(e)))
    }
  }

  # Target cell types come from the project's tissue preset (params$deg_cell_types,
  # e.g. liver -> EC + Macrophage). An empty list means "the most abundant
  # annotated types", so non-liver tissues still get a DEG/enrichment section.
  ct_counts <- sort(table(seurat$cell_type), decreasing = TRUE)
  ct_counts <- ct_counts[!names(ct_counts) %in% c("Unknown", "Unassigned", "Doublet")]
  deg_cell_types <- unlist(params$deg_cell_types %||% list())
  if (length(deg_cell_types) == 0) {
    deg_cell_types <- head(names(ct_counts[ct_counts >= 20]), 3)
  }
  deg_cell_types <- deg_cell_types[deg_cell_types %in% names(ct_counts)]
  if (length(deg_cell_types) == 0) {
    log_step(STEP, STEP_NAME, 30, "No configured DEG cell type present in this dataset; nothing to compare.")
  }

  # Run pairwise enrichment for each target cell type across all group combinations.
  # The primary comparison (control vs first disease group) also writes legacy
  # unsuffixed filenames so the existing two-group report template still works.
  primary_dis <- disease_groups[1]
  comparisons <- combn(all_groups, 2, simplify = TRUE)
  for (i in seq_len(ncol(comparisons))) {
    g1 <- comparisons[1, i]
    g2 <- comparisons[2, i]
    is_primary <- (g1 == ctrl_grp && g2 == primary_dis)
    for (ct in deg_cell_types) run_enrichment(ct, g1, g2, legacy = is_primary)
  }

  if (length(wilcoxon_fallbacks) > 0) {
    deg_warnings <- list(
      deg_wilcoxon_fallback = list(
        severity = "medium",
        title = "部分差异分析已降级为单细胞 Wilcoxon 检验",
        message = sprintf(
          paste0(
            "以下比较因组内供体/样本数不足（<2 个生物学重复）或 pseudobulk 建模失败，",
            "已自动降级为单细胞级 %s 检验（p 值可能偏乐观，建议结合 log2FC 与供体一致性复核）：%s。"
          ),
          deg_test,
          paste(unique(wilcoxon_fallbacks), collapse = "；")
        )
      )
    )
    w_tmp <- file.path(tempdir(), "08_deg_warnings.json")
    writeLines(toJSON(deg_warnings, auto_unbox = TRUE, pretty = TRUE), w_tmp)
    oss_upload(w_tmp, sprintf("projects/%s/results/08_deg_warnings.json", pid))
    file.remove(w_tmp)
  }

  write_audit(pid, STEP, STEP_NAME,
    params_used = list(
      organism         = org_species,
      deg_method       = deg_method,
      deg_test         = deg_test,
      pvalue_cutoff    = pcut,
      log2fc_cutoff    = lfc,
      qvalue_cutoff    = params$qvalue_cutoff %||% 0.2,
      p_adj_method     = padj_method,
      top_terms        = top_n,
      gsea_enable         = isTRUE(params$gsea_enable %||% TRUE),
      gsea_rank_metric    = gsea_rank_metric,
      filter_housekeeping = filter_housekeeping,
      decoupler_enable    = decoupler_enable,
      decoupler_top_tfs   = decoupler_top_tfs
    ),
    stats = list(
      cell_types_analysed = as.list(deg_cell_types),
      wilcoxon_fallback_comparisons = as.list(unique(wilcoxon_fallbacks)),
      decoupler_used      = decoupler_used,
      progeny_computed    = progeny_computed,
      tf_computed         = tf_computed
    ),
    started_at = STEP_START,
    extra_pkgs = c("clusterProfiler", if (has_reactome) "ReactomePA", if (decoupler_used) "decoupleR")
  )
  log_done(STEP, STEP_NAME, sprintf(
    "DEG & pathway enrichment completed for %d cell type(s): %s.",
    length(deg_cell_types), paste(deg_cell_types, collapse = ", ")
  ))
}, error = function(e) { log_error(STEP, STEP_NAME, conditionMessage(e)); quit(status = 1) })
