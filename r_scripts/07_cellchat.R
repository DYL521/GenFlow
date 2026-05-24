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
      hint   = "Install via remotes::install_github('jinworks/CellChat') and rebuild Dockerfile.r-base"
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
  ctrl_grp <- grouping$control_group
  dis_grp  <- grouping$disease_group

  # Backend sends database/min_cells; tolerate legacy species/cellchat_min_cells.
  species_db   <- params$database %||% params$species %||% "human"
  cc_min_cells <- params$min_cells %||% params$cellchat_min_cells %||% 10
  db_name <- if (species_db == "human") "CellChatDB.human" else "CellChatDB.mouse"
  CellChatDB <- get(db_name)

  # LR database subsets to include. Defaults to Secreted Signaling (prior
  # behaviour). Fibrosis studies should add "ECM-Receptor".
  db_subset <- params$db_subset
  if (is.null(db_subset) || length(db_subset) == 0) db_subset <- "Secreted Signaling"
  compute_centrality <- params$compute_centrality %||% TRUE
  log_step(STEP, STEP_NAME, 12, sprintf("CellChat DB subsets: %s", paste(db_subset, collapse = ", ")))

  create_cellchat <- function(seurat_sub, group_label) {
    log_step(STEP, STEP_NAME, 20, sprintf("Creating CellChat object for %s...", group_label))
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

  seurat_ctrl <- subset(seurat, subset = group == ctrl_grp)
  seurat_dis  <- subset(seurat, subset = group == dis_grp)

  cc_ctrl <- create_cellchat(seurat_ctrl, ctrl_grp)
  cc_dis  <- create_cellchat(seurat_dis, dis_grp)

  log_step(STEP, STEP_NAME, 65, "Merging CellChat objects for comparison...")
  cc_merged <- mergeCellChat(list(cc_ctrl, cc_dis),
                              add.names = c(ctrl_grp, dis_grp))

  log_step(STEP, STEP_NAME, 75, "Generating comparison plots...")

  tryCatch({
    p_count <- compareInteractions(cc_merged, show.legend = FALSE, group = c(1,2)) |>
      wrap_plots()
    save_plot(p_count, pid, "07_cellchat_compare_count", width = 8, height = 5)
  }, error = function(e) message("compareInteractions plot skipped: ", conditionMessage(e)))

  tryCatch({
    p_diff <- netVisual_diffInteraction(cc_merged, weight.scale = TRUE)
    save_plot(p_diff, pid, "07_cellchat_diff_network", width = 10, height = 8)
  }, error = function(e) message("diffInteraction plot skipped: ", conditionMessage(e)))

  tryCatch({
    p_bubble <- netVisual_bubble(cc_merged, comparison = c(1, 2),
                                 angle.x = 45, remove.isolate = FALSE)
    save_plot(p_bubble, pid, "07_cellchat_bubble", width = 14, height = 8)
  }, error = function(e) message("bubble plot skipped: ", conditionMessage(e)))

  tryCatch({
    p_heat <- netAnalysis_signalingChanges_scatter(cc_merged, idents.use = NULL)
    save_plot(p_heat, pid, "07_cellchat_pathway_scatter", width = 10, height = 8)
  }, error = function(e) message("pathway scatter skipped: ", conditionMessage(e)))

  tryCatch({
    pathway_df <- as.data.frame(cc_merged@net[[1]]$count)
    save_csv(pathway_df, pid, "07_cellchat_pathways.csv")
  }, error = function(e) message("pathway CSV skipped: ", conditionMessage(e)))

  # Save RDS for downstream
  tmp <- file.path(tempdir(), "07_cellchat.rds")
  saveRDS(cc_merged, tmp)
  oss_upload(tmp, sprintf("projects/%s/results/07_cellchat.rds", pid))
  file.remove(tmp)

  n_paths_ctrl <- length(cc_ctrl@netP$pathways)
  n_paths_dis  <- length(cc_dis@netP$pathways)
  n_ints <- tryCatch(sum(cc_merged@net[[1]]$count > 0), error = function(e) NA_integer_)
  write_audit(pid, STEP, STEP_NAME,
    params_used = list(
      database   = species_db,
      db_subset  = db_subset,
      min_cells  = cc_min_cells,
      compute_centrality = compute_centrality
    ),
    stats = list(
      n_interactions = n_ints,
      n_cell_groups  = length(levels(cc_ctrl@idents))
    ),
    started_at = STEP_START,
    extra_pkgs = "CellChat"
  )
  log_done(STEP, STEP_NAME, sprintf("CellChat: %s=%d pathways, %s=%d pathways.",
           ctrl_grp, n_paths_ctrl, dis_grp, n_paths_dis))
}, error = function(e) { log_error(STEP, STEP_NAME, conditionMessage(e)); quit(status = 1) })
