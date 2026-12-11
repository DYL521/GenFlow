# Multi-algorithm ligand-receptor consensus via liana (v2.0.0).
# Complements CellChat by aggregating NATMI, Connectome, LogFC, SingleCellSignalR,
# and CellPhoneDB rankings; soft-skips when liana is absent.

run_liana_consensus <- function(seurat, pid, params) {
  if (!isTRUE(params$liana_consensus %||% TRUE)) {
    return(list(used = FALSE, reason = "disabled"))
  }
  if (!requireNamespace("liana", quietly = TRUE)) {
    message("liana not installed — skipping multi-algorithm LR consensus.")
    return(list(used = FALSE, reason = "package_missing"))
  }
  tryCatch({
    org <- tolower(params$organism %||% params$species %||% "human")
    res_name <- if (identical(org, "mouse")) "MouseConsensus" else "Consensus"
    Idents(seurat) <- factor(seurat$cell_type)
    liana_res <- liana::liana_wrap(seurat, resource = res_name)
    agg <- liana::liana_aggregate(liana_res)
    top_agg <- head(agg[order(agg$aggregate_rank), , drop = FALSE], 500L)
    save_csv(top_agg, pid, "07_liana_consensus.csv")
    list(used = TRUE, resource = res_name, n_consensus_pairs = nrow(top_agg))
  }, error = function(e) {
    message("liana consensus skipped: ", conditionMessage(e))
    list(used = FALSE, reason = paste0("error: ", conditionMessage(e)))
  })
}
