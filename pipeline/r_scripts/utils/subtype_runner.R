# Unified generalized subtype slot runner for Steps 9, 10, 11 (v1.2.0).
# Preserves legacy output filenames (09_ec_*, 10_lsec_*, 11_mac_*) for 100%
# backwards compatibility while supporting arbitrary target cell types, custom
# slot labels, UCell functional modules, and slingshot pseudotime trajectories.

run_subtype_slot <- function(step_num, step_name, prefix, subtype_col,
                             default_targets, default_markers,
                             default_modules = NULL, default_res = 0.4,
                             npcs = 15L, legacy_pol_prefix = NULL) {
  step_start <- Sys.time()
  tryCatch({
    set.seed(42)
    args <- parse_args(); pid <- args$project_id; params <- load_params(args$params)

    if (!isTRUE(params$enabled %||% TRUE)) {
      log_done(step_num, step_name, "用户已关闭此步骤 — 跳过。"); quit(status = 0)
    }

    sub_res      <- params$subtype_resolution %||% default_res
    organism     <- params$organism %||% params$species %||% "human"
    target_types <- resolve_target_cell_types(params, default_targets)
    raw_markers  <- resolve_subtype_markers(params, default_markers)
    marker_src   <- params$subtype_marker_source %||% "builtin"
    score_method <- tolower(params$module_score_method %||% "ucell")
    slot_label   <- params$slot_label %||% step_name

    log_step(step_num, step_name, 10, sprintf(
      "Subsetting %s cells for '%s' (%d subtype panels, %s)...",
      paste(target_types, collapse = "/"), slot_label, length(raw_markers), marker_src
    ))
    seurat <- load_seurat(pid, "06_annotated.rds")
    sel_cells <- colnames(seurat)[as.character(seurat$cell_type) %in% target_types]
    if (length(sel_cells) < 20L) {
      log_done(step_num, step_name, sprintf(
        "%s cells not found or too few (%d) — skipping.",
        paste(target_types, collapse = "/"), length(sel_cells)
      ))
      quit(status = 0)
    }
    sub <- subset(seurat, cells = sel_cells)

    log_step(step_num, step_name, 30, sprintf("Re-clustering %d %s cells...", ncol(sub), slot_label))
    sc_res <- subcluster_with_harmony(sub, npcs = npcs, res = sub_res, batch_key = "sample")
    sub <- sc_res$obj
    reduction_use <- sc_res$reduction_use

    sub <- prep_markers(sub)

    adapted_markers <- adapt_marker_case(raw_markers, organism = organism, available_genes = rownames(sub))
    scored <- score_subtypes_zscore(sub, adapted_markers, score_method = score_method)
    sub <- scored$obj
    sub@meta.data[[subtype_col]] <- unname(scored$subtype_map[as.character(Idents(sub))])

    p_umap <- DimPlot(sub, group.by = subtype_col, label = TRUE, reduction = "umap") +
      ggtitle(sprintf("%s (%s)", slot_label, toupper(reduction_use)))
    p_grp  <- DimPlot(sub, group.by = "group", reduction = "umap") + ggtitle("By Group")
    save_plot(p_umap | p_grp, pid, paste0(prefix, "_subtype_umap"), width = 14, height = 6)

    save_subtype_dotplot(sub, adapted_markers, subtype_col, pid,
                         paste0(prefix, "_subtype_dotplot"),
                         sprintf("%s Canonical Markers", slot_label))

    # Relax thresholds once if small cell pool yields zero markers.
    markers <- FindAllMarkers(sub, only.pos = TRUE, min.pct = 0.25,
                              logfc.threshold = 0.25, verbose = FALSE,
                              recorrect_umi = FALSE)
    if (nrow(markers) == 0L) {
      log_step(step_num, step_name, 65,
        "No markers at default thresholds — retrying with min.pct=0.1, logfc=0.1...")
      markers <- FindAllMarkers(sub, only.pos = TRUE, min.pct = 0.1,
                                logfc.threshold = 0.1, verbose = FALSE,
                                recorrect_umi = FALSE)
    }
    if (nrow(markers) == 0L) {
      skip_note <- list(
        reason = sprintf("%s 细胞数过少 (%d 个), 放宽阈值后仍未找到显著标志基因", slot_label, ncol(sub)),
        n_cells = ncol(sub),
        n_subtypes = length(unique(sub@meta.data[[subtype_col]]))
      )
      sk_tmp <- file.path(tempdir(), paste0(prefix, "_subtype_markers_skipped.json"))
      writeLines(jsonlite::toJSON(skip_note, auto_unbox = TRUE, pretty = TRUE), sk_tmp)
      oss_upload(sk_tmp, sprintf("projects/%s/results/%s_subtype_markers_skipped.json", pid, prefix))
      unlink(sk_tmp)
    }
    save_csv(markers, pid, paste0(prefix, "_subtype_markers.csv"))

    prop_df <- sub@meta.data |>
      group_by(group, subtype_val = .data[[subtype_col]]) |>
      summarise(n = n(), .groups = "drop") |>
      group_by(group) |>
      mutate(pct = n / sum(n) * 100)
    colnames(prop_df)[colnames(prop_df) == "subtype_val"] <- subtype_col
    p_prop <- ggplot(prop_df, aes(x = group, y = pct, fill = .data[[subtype_col]])) +
      geom_bar(stat = "identity") +
      labs(y = sprintf("%s proportion (%%)", slot_label), fill = "Subtype") +
      theme_classic()
    save_plot(p_prop, pid, paste0(prefix, "_proportion"), width = 8, height = 6)
    save_csv(prop_df, pid, paste0(prefix, "_proportion.csv"))

    propeller_ok <- run_subtype_propeller(sub, subtype_col, pid, paste0(prefix, "_proportion_stats.csv"))

    # Generalized functional / polarization module scoring (UCell or AddModuleScore)
    mod_res <- list(scored = FALSE, method_used = NULL, modules = character(0))
    run_modules <- isTRUE(params$polarization_score %||% TRUE)
    if (run_modules) {
      raw_mods <- params$module_markers %||% params$polarization_markers
      if (!is.null(raw_mods) && length(raw_mods) > 0L) {
        raw_mods <- lapply(raw_mods, function(g) as.character(unlist(g, use.names = FALSE)))
        raw_mods <- raw_mods[vapply(raw_mods, function(g) length(g) > 0L, logical(1))]
      }
      if (is.null(raw_mods) || length(raw_mods) == 0L) {
        raw_mods <- default_modules
      }
      if (!is.null(raw_mods) && length(raw_mods) > 0L) {
        log_step(
          step_num, step_name, 78,
          sprintf("Scoring %d functional module(s) (%s)...", length(raw_mods), score_method)
        )
        adapted_mods <- adapt_marker_case(raw_mods, organism = organism, available_genes = rownames(sub))
        mod_res <- score_functional_modules(
          sub, adapted_mods, score_method, pid, prefix, slot_label,
          legacy_pol_prefix = legacy_pol_prefix
        )
        sub <- mod_res$obj
      }
    }

    # Slingshot pseudotime trajectory inference
    log_step(step_num, step_name, 88, "Running slingshot trajectory inference...")
    traj_res <- run_subtype_trajectory(sub, subtype_col, pid, prefix, params, slot_label)

    save_seurat(sub, pid, paste0(prefix, "_subtype.rds"))
    extra_pkgs <- c(
      if (identical(scored$method_used, "UCell") || identical(mod_res$method_used, "UCell")) "UCell",
      if (isTRUE(traj_res$used)) "slingshot",
      if (identical(traj_res$root_method, "CytoTRACE2")) "CytoTRACE2"
    )
    write_audit(pid, step_num, step_name,
      params_used = list(
        slot_label               = slot_label,
        subtype_resolution       = sub_res,
        organism                 = organism,
        subtype_marker_source    = marker_src,
        target_cell_types        = as.list(target_types),
        module_score_method      = score_method,
        trajectory_enable        = isTRUE(params$trajectory_enable %||% TRUE),
        trajectory_start_cluster = as.character(params$trajectory_start_cluster %||% "")
      ),
      stats = list(
        slot_label             = slot_label,
        n_cells                = ncol(sub),
        n_subtypes             = length(unique(sub@meta.data[[subtype_col]])),
        subtype_names          = unique(sub@meta.data[[subtype_col]]),
        reduction_use          = reduction_use,
        propeller_tested       = propeller_ok,
        subtype_score_method   = scored$method_used,
        module_scored          = isTRUE(mod_res$scored),
        module_score_method    = mod_res$method_used,
        module_names           = as.list(mod_res$modules),
        trajectory_used        = isTRUE(traj_res$used),
        trajectory_root        = traj_res$root_cluster %||% NULL,
        trajectory_root_method = traj_res$root_method %||% NULL,
        trajectory_n_lineages  = traj_res$n_lineages %||% NULL,
        trajectory_n_genes     = traj_res$n_dynamic_genes %||% NULL
      ),
      started_at = step_start,
      extra_pkgs = extra_pkgs
    )
    log_done(step_num, step_name, sprintf(
      "%s (%s, %s): %s.",
      slot_label, reduction_use, scored$method_used,
      paste(unique(sub@meta.data[[subtype_col]]), collapse = ", ")
    ))
  }, error = function(e) {
    log_error(step_num, step_name, conditionMessage(e))
    quit(status = 1)
  })
}
