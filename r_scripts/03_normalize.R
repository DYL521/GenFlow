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

  # Backend sends method/n_variable_features; tolerate legacy norm_method/n_hvg.
  norm_method  <- params$method %||% params$norm_method %||% "LogNormalize"
  n_hvg        <- params$n_variable_features %||% params$n_hvg %||% 2000
  scale_factor <- params$scale_factor %||% 10000
  regress_vars <- params$regress_vars %||% "percent.mt"

  if (norm_method == "SCTransform") {
    log_step(STEP, STEP_NAME, 30, "Running SCTransform...")
    seurat <- SCTransform(seurat, vars.to.regress = regress_vars,
                          variable.features.n = n_hvg, verbose = FALSE)
  } else {
    log_step(STEP, STEP_NAME, 30, "Running LogNormalize...")
    seurat <- JoinLayers(seurat)
    seurat <- NormalizeData(seurat, normalization.method = "LogNormalize",
                            scale.factor = scale_factor, verbose = FALSE)
    seurat <- FindVariableFeatures(seurat, selection.method = "vst",
                                   nfeatures = n_hvg, verbose = FALSE)
    seurat <- ScaleData(seurat, vars.to.regress = regress_vars, verbose = FALSE)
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
  }, error = function(e) {
    message(sprintf("Warning: variable feature plot skipped: %s", conditionMessage(e)))
  })

  log_step(STEP, STEP_NAME, 92, "Saving normalized object...")
  save_seurat(seurat, pid, "03_normalized.rds")

  write_audit(pid, STEP, STEP_NAME,
    params_used = list(
      norm_method = norm_method,
      n_hvg       = n_hvg
    ),
    stats = list(
      n_hvg_selected = length(VariableFeatures(seurat)),
      norm_method    = norm_method
    ),
    started_at = STEP_START
  )
  log_done(STEP, STEP_NAME, sprintf("Normalized %d cells, %d HVG selected.", ncol(seurat), n_hvg))
}, error = function(e) { log_error(STEP, STEP_NAME, conditionMessage(e)); quit(status = 1) })
