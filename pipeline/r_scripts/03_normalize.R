suppressPackageStartupMessages({
  library(Seurat); library(ggplot2)
})
source("utils/params.R"); source("utils/progress.R"); source("utils/oss_io.R")
source("utils/audit.R"); source("utils/seurat_compat.R")
STEP <- 3; STEP_NAME <- "标准化"
STEP_START <- Sys.time()

tryCatch({
  args <- parse_args(); pid <- args$project_id; params <- load_params(args$params)

  log_step(STEP, STEP_NAME, 10, "Loading filtered object...")
  seurat <- load_seurat(pid, "02_filtered.rds")

  # Defensive: any zero / NA / NaN / Inf UMI count breaks SCTransform / LogNormalize.
  # The QC step should already filter these, but guard against stale/bypassed input.
  # Also recalculate nCount_RNA from the count matrix because the metadata column
  # can become out of sync with the actual matrix after decontX / doublet filtering.
  raw_counts <- GetAssayData(seurat, assay = "RNA", layer = "counts")
  cs <- as.numeric(colSums(raw_counts))
  bad_umi <- is.na(cs) | is.nan(cs) | is.infinite(cs) | cs <= 0
  if (any(bad_umi)) {
    n_bad <- sum(bad_umi)
    message(sprintf("Warning: %d cells with zero/invalid UMI counts removed before normalization", n_bad))
    seurat <- seurat[, !bad_umi]
  }
  if (ncol(seurat) == 0) stop("No cells remain after filtering invalid UMI counts; cannot normalize.")
  if (nrow(seurat) == 0) stop("No genes remain after filtering; cannot normalize.")

  # Sync metadata columns with the cleaned matrix so downstream tools do not see
  # stale values from removed cells or out-of-sync QC metrics.
  seurat$nCount_RNA <- as.numeric(colSums(GetAssayData(seurat, assay = "RNA", layer = "counts")))
  seurat$nFeature_RNA <- as.numeric(colSums(GetAssayData(seurat, assay = "RNA", layer = "counts") > 0))

  # Backend sends method/n_variable_features; tolerate legacy norm_method/n_hvg.
  norm_method  <- params$method %||% params$norm_method %||% "LogNormalize"
  n_hvg        <- params$n_variable_features %||% params$n_hvg %||% 2000
  scale_factor <- params$scale_factor %||% 10000
  regress_vars <- unlist(params$regress_vars %||% "percent.mt", use.names = FALSE)
  regress_vars <- as.character(regress_vars[nzchar(as.character(regress_vars))])
  do_cellcycle <- isTRUE(params$cellcycle_score %||% TRUE)

  # Drop any log_umi-like columns that may have been carried over from upstream
  # with stale/invalid values; Seurat will recreate them cleanly during normalization.
  for (col in c("log_umi", "log_umi_orig")) {
    if (col %in% colnames(seurat@meta.data)) {
      seurat[[col]] <- NULL
    }
  }

  # Seurat v5 stores multi-sample counts in split layers; both normalization
  # paths need a single counts matrix. Join only when the RNA assay is Assay5
  # to stay compatible with v3 objects.
  join_if_assay5 <- function(obj) {
    if ("RNA" %in% Assays(obj) && inherits(obj[["RNA"]], "Assay5")) {
      obj <- JoinLayers(obj)
    }
    obj
  }

  seurat <- join_if_assay5(seurat)

  # Cell-cycle scoring runs BEFORE ScaleData / SCTransform so that S.Score,
  # G2M.Score, and CC.Difference are available if requested in regress_vars.
  if (do_cellcycle) {
    log_step(STEP, STEP_NAME, 22, "Scoring cell cycle (pre-scaling)...")
    seurat <- NormalizeData(seurat, normalization.method = "LogNormalize",
                            scale.factor = scale_factor, verbose = FALSE)
    org <- params$organism %||% params$species %||% "human"
    to_title <- function(x) paste0(toupper(substring(x, 1, 1)), tolower(substring(x, 2)))
    s_genes   <- Seurat::cc.genes.updated.2019$s.genes
    g2m_genes <- Seurat::cc.genes.updated.2019$g2m.genes
    if (org == "mouse") {
      s_genes <- to_title(s_genes)
      g2m_genes <- to_title(g2m_genes)
    }
    tryCatch({
      seurat <- CellCycleScoring(seurat,
        s.features   = s_genes,
        g2m.features = g2m_genes,
        set.ident    = FALSE)
      if (all(c("S.Score", "G2M.Score") %in% colnames(seurat@meta.data))) {
        seurat$CC.Difference <- seurat$S.Score - seurat$G2M.Score
      }
    }, error = function(e) message("cell cycle scoring skipped: ", conditionMessage(e)))
  }

  # Defensive: keep only existing regression variables and validate finite values.
  valid_regress <- intersect(regress_vars, colnames(seurat@meta.data))
  for (v in valid_regress) {
    vals <- seurat[[v]][, 1]
    if (any(is.na(vals) | is.nan(vals) | is.infinite(vals))) {
      stop(sprintf("Regression variable '%s' contains NA/NaN/Inf values; please re-run QC.", v))
    }
  }

  hvg_method <- "sct"
  regressed_vars <- character(0)
  if (norm_method == "SCTransform") {
    log_step(STEP, STEP_NAME, 35, "Running SCTransform...")
    regressed_vars <- valid_regress
    seurat <- SCTransform(seurat,
                          vars.to.regress = if (length(valid_regress) > 0) valid_regress else NULL,
                          variable.features.n = n_hvg,
                          return.only.var.genes = TRUE,
                          verbose = FALSE)
  } else {
    log_step(STEP, STEP_NAME, 35, "Running LogNormalize...")
    if (!do_cellcycle) {
      seurat <- NormalizeData(seurat, normalization.method = "LogNormalize",
                              scale.factor = scale_factor, verbose = FALSE)
    }
    # Use publication-standard `vst` for cohorts < 80k cells; fall back to
    # memory-lean `dispersion` on very large cohorts (>= 80k cells).
    hvg_method <- if (ncol(seurat) < 80000L) "vst" else "dispersion"
    seurat <- FindVariableFeatures(seurat, selection.method = hvg_method,
                                   nfeatures = n_hvg, verbose = FALSE)
    # Apply vars.to.regress on HVGs when cohort size <= 80k cells; skip on
    # mega-cohorts to stay safely within the 24 GiB worker memory ceiling.
    use_regress <- if (ncol(seurat) <= 80000L && length(valid_regress) > 0) valid_regress else NULL
    regressed_vars <- use_regress %||% character(0)
    seurat <- ScaleData(seurat, features = VariableFeatures(seurat),
                        vars.to.regress = use_regress,
                        verbose = FALSE)
  }

  log_step(STEP, STEP_NAME, 80, "Plotting top variable features...")
  tryCatch({
    # VariableFeaturePlot can't read an SCTAssay's mean/variance metrics
    # ("incorrect number of dimensions"), so on the SCT path the figure was
    # silently skipped. Compute a standard mean-variance HVG plot on a
    # temporary RNA-assay copy — works for both SCTransform and LogNormalize.
    vf_obj <- seurat
    if ("RNA" %in% Assays(vf_obj) && DefaultAssay(vf_obj) != "RNA") {
      DefaultAssay(vf_obj) <- "RNA"
      vf_obj <- ensure_rna_normalized(vf_obj)
      vf_obj <- FindVariableFeatures(vf_obj, selection.method = "vst",
                                     nfeatures = n_hvg, verbose = FALSE)
    }
    top20 <- head(VariableFeatures(vf_obj), 20)
    p <- VariableFeaturePlot(vf_obj)
    p <- LabelPoints(plot = p, points = top20, repel = TRUE)
    save_plot(p, pid, "03_variable_features", width = 10, height = 6)

    # Ranked high-variable-gene table backing the figure (gene → mean/variance).
    hvf <- tryCatch(HVFInfo(vf_obj), error = function(e) NULL)
    if (!is.null(hvf)) {
      vf <- VariableFeatures(vf_obj)
      hvf <- hvf[vf, , drop = FALSE]
      hvf <- cbind(gene = rownames(hvf), rank = seq_len(nrow(hvf)), round(hvf, 4))
      save_csv(hvf, pid, "03_variable_features.csv")
    }
  }, error = function(e) {
    message(sprintf("Warning: variable feature plot skipped: %s", conditionMessage(e)))
  })

  log_step(STEP, STEP_NAME, 92, "Saving normalized object...")
  save_seurat(seurat, pid, "03_normalized.rds")

  write_audit(pid, STEP, STEP_NAME,
    params_used = list(
      norm_method     = norm_method,
      n_hvg           = n_hvg,
      scale_factor    = scale_factor,
      regress_vars    = regress_vars,
      cellcycle_score = do_cellcycle
    ),
    stats = list(
      n_hvg_selected = length(VariableFeatures(seurat)),
      norm_method    = norm_method,
      hvg_method     = hvg_method,
      regressed_vars = as.list(regressed_vars)
    ),
    started_at = STEP_START
  )
  log_done(STEP, STEP_NAME, sprintf("Normalized %d cells, %d HVG selected.", ncol(seurat), n_hvg))
}, error = function(e) { log_error(STEP, STEP_NAME, conditionMessage(e)); quit(status = 1) })
