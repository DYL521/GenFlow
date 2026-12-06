suppressPackageStartupMessages({
  library(Seurat); library(ggplot2); library(patchwork); library(jsonlite)
})
source("utils/params.R"); source("utils/progress.R"); source("utils/oss_io.R")
source("utils/audit.R")
STEP <- 7; STEP_NAME <- "细胞通讯分析"
STEP_START <- Sys.time()

# CellChat is an optional GitHub-only dep. Treat its absence as a soft-skip
# (worker images built without it can still run the rest of the pipeline) —
# a noisy hard failure here would block the report unnecessarily.
has_cellchat <- requireNamespace("CellChat", quietly = TRUE)
if (has_cellchat) suppressPackageStartupMessages(library(CellChat))

tryCatch({
  args <- parse_args(); pid <- args$project_id; params <- load_params(args$params)

  if (!isTRUE(params$cellchat_enable %||% TRUE)) {
    log_done(STEP, STEP_NAME, "CellChat disabled — skipping.")
    quit(status = 0)
  }

  if (!has_cellchat) {
    # Emit a placeholder JSON so step12 (report) can render a graceful "skipped"
    # note instead of breaking on missing inputs.
    skip_note <- list(
      status = "skipped",
      reason = "CellChat package not installed in worker image",
      hint   = "Install via remotes::install_github('jinworks/CellChat') and rebuild docker/r-base.Dockerfile"
    )
    sk_tmp <- file.path(tempdir(), "07_cellchat_skipped.json")
    writeLines(toJSON(skip_note, auto_unbox = TRUE, pretty = TRUE), sk_tmp)
    oss_upload(sk_tmp, sprintf("projects/%s/results/07_cellchat_skipped.json", pid))
    file.remove(sk_tmp)
    log_done(STEP, STEP_NAME, "CellChat not installed — step skipped, downstream steps will proceed.")
    quit(status = 0)
  }

  log_step(STEP, STEP_NAME, 5, "Loading annotated object...")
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
  if (length(disease_groups) == 0) {
    log_done(STEP, STEP_NAME, "No disease groups found — skipping CellChat.")
    quit(status = 0)
  }

  # Backend sends database/min_cells; tolerate legacy species/cellchat_min_cells.
  species_db   <- params$database %||% params$species %||% "human"
  cc_min_cells <- params$min_cells %||% params$cellchat_min_cells %||% 10
  # Cap cells per group: CellChat's computeCommunProb keeps dense matrices in
  # memory and a 100k+ cell subset exceeds the 24 GiB worker limit. 10k cells
  # per condition preserves major cell-type communication patterns.
  max_cells_per_group <- params$cellchat_max_cells_per_group %||% 10000
  db_name <- if (species_db == "human") "CellChatDB.human" else "CellChatDB.mouse"
  CellChatDB <- get(db_name)

  # LR database subsets to include. Defaults to Secreted Signaling (prior
  # behaviour). Fibrosis studies should add "ECM-Receptor".
  db_subset <- params$db_subset
  if (is.null(db_subset) || length(db_subset) == 0) db_subset <- "Secreted Signaling"
  compute_centrality <- params$compute_centrality %||% TRUE
  log_step(STEP, STEP_NAME, 12, sprintf("CellChat DB subsets: %s", paste(db_subset, collapse = ", ")))
  log_step(STEP, STEP_NAME, 15, sprintf("Groups: %s (control: %s)", paste(all_groups, collapse = ", "), ctrl_grp))

  create_cellchat <- function(seurat_sub, group_label) {
    log_step(STEP, STEP_NAME, 20, sprintf("Creating CellChat object for %s...", group_label))
    # Memory cap per group.
    if (ncol(seurat_sub) > max_cells_per_group) {
      set.seed(42)
      keep_cells <- sample(colnames(seurat_sub), max_cells_per_group)
      seurat_sub <- seurat_sub[, keep_cells]
      log_step(STEP, STEP_NAME, 22, sprintf("%s: subsampled %d cells for CellChat.", group_label, max_cells_per_group))
    }
    # Use data matrix directly to avoid CellChat 1.x / SeuratObject 5.x slot incompatibility
    data.input <- GetAssayData(seurat_sub, assay = "RNA", layer = "data")
    meta <- seurat_sub@meta.data
    cc <- createCellChat(object = data.input, meta = meta, group.by = "cell_type")
    CellChatDB.use <- subsetDB(CellChatDB, search = db_subset, key = "annotation")
    cc@DB <- CellChatDB.use
    cc <- subsetData(cc)
    cc <- identifyOverExpressedGenes(cc)
    cc <- identifyOverExpressedInteractions(cc)
    cc <- computeCommunProb(cc, type = "triMean")
    cc <- filterCommunication(cc, min.cells = cc_min_cells)
    cc <- computeCommunProbPathway(cc)
    cc <- aggregateNet(cc)
    if (isTRUE(compute_centrality)) {
      cc <- tryCatch(netAnalysis_computeCentrality(cc, slot.name = "netP"),
                     error = function(e) { message("centrality skipped: ", conditionMessage(e)); cc })
    }
    cc
  }

  # Build per-group CellChat objects once; reuse for each pairwise comparison.
  cc_by_group <- list()
  for (grp in all_groups) {
    seurat_grp <- tryCatch(subset(seurat, subset = group == grp), error = function(e) NULL)
    if (is.null(seurat_grp) || ncol(seurat_grp) == 0) next
    cc_by_group[[grp]] <- create_cellchat(seurat_grp, grp)
  }

  # Align every group to a common cell-type universe. Each group only carries the
  # cell types present in its own cells, so mergeCellChat produces count matrices
  # of different dimensions across conditions — netVisual_diffInteraction then
  # fails with "replacement has length zero". liftCellChat pads each object with
  # the missing cell types (this is CellChat's recommended step when comparing
  # datasets of differing composition).
  all_cell_types <- sort(unique(unlist(lapply(cc_by_group,
                        function(cc) as.character(levels(cc@idents))))))
  cc_by_group <- lapply(cc_by_group, function(cc) {
    if (length(levels(cc@idents)) < length(all_cell_types)) {
      cc <- tryCatch(liftCellChat(cc, all_cell_types),
                     error = function(e) { message("liftCellChat skipped: ", conditionMessage(e)); cc })
    }
    cc
  })

  wrap_axis <- function(x, width = 24) {
    vapply(as.character(x), function(s) paste(strwrap(s, width = width), collapse = "\n"), character(1))
  }
  lr_bubble_plot <- function(cc_merged, max_lr = 20, max_pairs = 28) {
    lr <- subsetCommunication(cc_merged)
    if (!is.data.frame(lr) || nrow(lr) == 0) stop("no LR pairs")
    lr <- lr[is.finite(lr$prob) & lr$prob > 0, , drop = FALSE]
    if (!nrow(lr)) stop("no positive LR probabilities")

    lr_pair <- aggregate(prob ~ interaction_name, data = lr, sum)
    keep_lr <- head(lr_pair[order(-lr_pair$prob), "interaction_name"], max_lr)
    lr <- lr[lr$interaction_name %in% keep_lr, , drop = FALSE]

    lr$source_target <- paste(lr$source, lr$target, sep = " -> ")
    st <- aggregate(prob ~ source_target, data = lr, sum)
    keep_st <- head(st[order(-st$prob), "source_target"], max_pairs)
    lr <- lr[lr$source_target %in% keep_st, , drop = FALSE]

    cond_col <- intersect(c("datasets", "condition", "group"), names(lr))[1]
    lr$condition <- if (!is.na(cond_col)) as.character(lr[[cond_col]]) else ""
    lr$x <- ifelse(nzchar(lr$condition), paste(lr$source_target, lr$condition, sep = "\n"), lr$source_target)

    lr$interaction_name <- factor(lr$interaction_name, levels = rev(keep_lr))
    lr$x <- factor(lr$x, levels = unique(lr$x[order(lr$source_target, lr$condition)]))

    ggplot(lr, aes(x, interaction_name, size = prob, color = pval)) +
      geom_point(alpha = 0.85) +
      scale_color_gradient(low = "#d73027", high = "#2c7fb8", trans = "reverse", name = "p value") +
      scale_size_continuous(range = c(1.5, 6), name = "prob") +
      scale_x_discrete(labels = function(x) wrap_axis(gsub("\n", " ", x), 22)) +
      scale_y_discrete(labels = function(x) wrap_axis(x, 28)) +
      labs(x = "source -> target / condition", y = "ligand-receptor pair") +
      theme_bw(base_size = 10) +
      theme(axis.text.x = element_text(angle = 45, hjust = 1, vjust = 1, size = 8),
            axis.text.y = element_text(size = 8, lineheight = 0.9),
            legend.position = "right",
            plot.margin = margin(8, 18, 8, 18, "pt"))
  }

  # Pairwise Control vs each disease group. This matches the original two-group
  # design but extends naturally to 3+ groups. Outputs are tagged with the
  # disease group name so results for LC and PSVD do not overwrite each other.
  pairwise_results <- list()

  for (dis_grp in disease_groups) {
    log_step(STEP, STEP_NAME, 75, sprintf("Generating comparison plots (%s vs %s)...", ctrl_grp, dis_grp))

    cc_merged <- mergeCellChat(list(cc_by_group[[ctrl_grp]], cc_by_group[[dis_grp]]),
                                add.names = c(ctrl_grp, dis_grp))
    pairwise_results[[dis_grp]] <- cc_merged

    # The legacy report template expects unsuffixed filenames for the primary
    # disease group. Use unsuffixed names for that group and suffixed names
    # (e.g. _Control_vs_PSVD) for additional disease groups.
    is_primary <- dis_grp == disease_groups[1]
    suffix <- if (is_primary) "" else sprintf("_%s_vs_%s", ctrl_grp, dis_grp)

    tryCatch({
      p_count <- compareInteractions(cc_merged, show.legend = FALSE, group = c(1,2)) |>
        wrap_plots()
      save_plot(p_count, pid, sprintf("07_cellchat_compare_count%s", suffix), width = 8, height = 5)
    }, error = function(e) message("compareInteractions plot skipped: ", conditionMessage(e)))

    # Differential interaction figure. netVisual_diffInteraction (circle plot) is
    # fragile — on real merged objects it throws "replacement has length zero"
    # even after liftCellChat. netVisual_heatmap conveys the same information
    # (red = increased in disease, blue = decreased) far more robustly and is the
    # primary figure; the circle plot is attempted as a best-effort extra.
    diffnet_done <- FALSE
    tryCatch({
      ph <- netVisual_heatmap(cc_merged, measure = "count")
      save_plot(ph, pid, sprintf("07_cellchat_diff_network%s", suffix), width = 9, height = 8)
      diffnet_done <- TRUE
    }, error = function(e) message("diff heatmap skipped: ", conditionMessage(e)))
    tryCatch({
      # Circle plot into an explicit device (avoids the un-writable Rplots.pdf in
      # the container). Only used as a supplementary figure; non-fatal.
      png_tmp <- file.path(tempdir(), sprintf("diffcircle%s.png", suffix))
      png(png_tmp, width = 1000, height = 800)
      netVisual_diffInteraction(cc_merged, weight.scale = TRUE)
      dev.off()
      oss_upload(png_tmp, sprintf("projects/%s/figures/07_cellchat_diff_circle%s.png", pid, suffix))
      if (!diffnet_done) {
        oss_upload(png_tmp, sprintf("projects/%s/figures/07_cellchat_diff_network%s.png", pid, suffix))
      }
    }, error = function(e) message("diffInteraction circle skipped: ", conditionMessage(e)))

    # netVisual_bubble with all pairs becomes unreadable on real data: 18 cell
    # types × dozens of LR pairs collide into a grid where labels overlap.
    # Strategy:
    #   1) Render a "focused" bubble keeping only the top-N most significant LR
    #      pairs across both conditions (default 30) — the headline figure
    #      embedded in the report body.
    #   2) Render a "full" bubble with all pairs at higher resolution for users
    #      who want to inspect everything — linked from the report appendix.
    tryCatch({
      p_bubble_full <- lr_bubble_plot(cc_merged, max_lr = 40, max_pairs = 60)
      save_plot(p_bubble_full, pid, sprintf("07_cellchat_bubble_full%s", suffix), width = 22, height = 14)
    }, error = function(e) message("bubble (full) skipped: ", conditionMessage(e)))

    tryCatch({
      p_bubble <- lr_bubble_plot(cc_merged, max_lr = 20, max_pairs = 14)
      save_plot(p_bubble, pid, sprintf("07_cellchat_bubble%s", suffix), width = 16, height = 10)
    }, error = function(e) message("bubble plot skipped: ", conditionMessage(e)))

    # netAnalysis_signalingChanges_scatter requires a specific cell type
    # for `idents.use`; NULL errors with "argument is of length zero".
    # Respect user-configured params$focus_cell_type when present; otherwise
    # automatically select the cell type with the largest differential
    # communication weight shift between the two compared conditions.
    tryCatch({
      cell_types <- levels(cc_merged@idents$joint)
      if (length(cell_types) > 0L) {
        focus_req <- as.character(params$focus_cell_type %||% "")
        if (nzchar(focus_req) && focus_req %in% cell_types) {
          pick <- focus_req
        } else {
          pick <- tryCatch({
            w1 <- cc_merged@net[[1]]$weight
            w2 <- cc_merged@net[[2]]$weight
            shared <- intersect(intersect(rownames(w1), rownames(w2)), cell_types)
            if (length(shared) > 0L) {
              tot1 <- rowSums(w1[shared, shared, drop = FALSE]) + colSums(w1[shared, shared, drop = FALSE])
              tot2 <- rowSums(w2[shared, shared, drop = FALSE]) + colSums(w2[shared, shared, drop = FALSE])
              shared[which.max(abs(tot2 - tot1))]
            } else {
              cell_types[1L]
            }
          }, error = function(e) cell_types[1L])
        }
        p_heat <- netAnalysis_signalingChanges_scatter(cc_merged, idents.use = pick)
        save_plot(p_heat, pid, sprintf("07_cellchat_pathway_scatter%s", suffix), width = 10, height = 8)
      }
    }, error = function(e) message("pathway scatter skipped: ", conditionMessage(e)))

    tryCatch({
      pathway_df <- as.data.frame(cc_merged@net[[1]]$count)
      save_csv(pathway_df, pid, sprintf("07_cellchat_pathways%s.csv", suffix))
    }, error = function(e) message("pathway CSV skipped: ", conditionMessage(e)))

    # Per-condition LR-pair list — Result page summary endpoint counts the
    # rows to surface "LR pairs" KPI. Concatenate ctrl + disease into one
    # long table tagged by condition.
    tryCatch({
      lr_ctrl <- subsetCommunication(cc_by_group[[ctrl_grp]]); lr_ctrl$condition <- ctrl_grp
      lr_dis  <- subsetCommunication(cc_by_group[[dis_grp]]);  lr_dis$condition  <- dis_grp
      lr_all  <- rbind(lr_ctrl, lr_dis)
      save_csv(lr_all, pid, sprintf("07_cellchat_lr_pairs%s.csv", suffix))
    }, error = function(e) message("LR pair CSV skipped: ", conditionMessage(e)))
  }

  # Save RDS for downstream: use the primary disease group (matches legacy
  # disease_group) so the report can read a representative object if needed.
  first_dis <- disease_groups[1]
  cc_merged <- pairwise_results[[first_dis]]
  tmp <- file.path(tempdir(), "07_cellchat.rds")
  saveRDS(cc_merged, tmp)
  oss_upload(tmp, sprintf("projects/%s/results/07_cellchat.rds", pid))
  file.remove(tmp)

  # Also save an all-groups merged object when there are >2 groups.
  if (length(cc_by_group) > 2) {
    tryCatch({
      log_step(STEP, STEP_NAME, 90, "Saving all-groups merged CellChat object...")
      cc_all <- mergeCellChat(cc_by_group, add.names = names(cc_by_group))
      tmp_all <- file.path(tempdir(), "07_cellchat_all_groups.rds")
      saveRDS(cc_all, tmp_all)
      oss_upload(tmp_all, sprintf("projects/%s/results/07_cellchat_all_groups.rds", pid))
      file.remove(tmp_all)
    }, error = function(e) message("all-groups merge skipped: ", conditionMessage(e)))
  }

  # Per-group pathway strength summary across all analyzed groups (supports
  # multi-group comparison tables and pathway heatmaps).
  tryCatch({
    pw_list <- lapply(names(cc_by_group), function(g) {
      prob_arr <- cc_by_group[[g]]@netP$prob
      if (is.null(prob_arr) || length(dim(prob_arr)) < 3) return(NULL)
      pws <- dimnames(prob_arr)[[3]]
      if (is.null(pws) || length(pws) == 0) return(NULL)
      totals <- vapply(seq_along(pws), function(k) sum(prob_arr[, , k], na.rm = TRUE), numeric(1))
      data.frame(
        group          = g,
        pathway        = pws,
        total_strength = round(totals, 6),
        stringsAsFactors = FALSE
      )
    })
    pw_summary <- do.call(rbind, Filter(Negate(is.null), pw_list))
    if (!is.null(pw_summary) && nrow(pw_summary) > 0) {
      pw_summary <- pw_summary[order(pw_summary$group, -pw_summary$total_strength), , drop = FALSE]
      save_csv(pw_summary, pid, "07_cellchat_pathway_summary.csv")
    }
  }, error = function(e) message("pathway summary CSV skipped: ", conditionMessage(e)))

  n_paths_ctrl <- length(cc_by_group[[ctrl_grp]]@netP$pathways)
  n_paths_per_group <- vapply(cc_by_group, function(cc) length(cc@netP$pathways), integer(1))
  n_ints <- tryCatch(sum(cc_merged@net[[1]]$count > 0), error = function(e) NA_integer_)
  write_audit(pid, STEP, STEP_NAME,
    params_used = list(
      database   = species_db,
      db_subset  = db_subset,
      min_cells  = cc_min_cells,
      compute_centrality = compute_centrality,
      cellchat_max_cells_per_group = max_cells_per_group
    ),
    stats = list(
      n_interactions = n_ints,
      n_cell_groups  = length(levels(cc_by_group[[ctrl_grp]]@idents)),
      groups_analyzed = names(cc_by_group),
      pathways_per_group = as.list(n_paths_per_group)
    ),
    started_at = STEP_START,
    extra_pkgs = "CellChat"
  )
  log_done(STEP, STEP_NAME, sprintf("CellChat: %s=%d pathways; groups: %s.",
           ctrl_grp, n_paths_ctrl, paste(names(n_paths_per_group), collapse = ", ")))
}, error = function(e) { log_error(STEP, STEP_NAME, conditionMessage(e)); quit(status = 1) })
