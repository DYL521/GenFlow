suppressPackageStartupMessages({
  library(Seurat)
  library(jsonlite)
})
source("utils/params.R")
source("utils/progress.R")
source("utils/oss_io.R")

STEP <- 1; STEP_NAME <- "数据解析"

tryCatch({
  args   <- parse_args()
  pid    <- args$project_id
  params <- load_params(args$params)

  log_step(STEP, STEP_NAME, 5, "Reading grouping config...")
  grouping <- params$grouping
  samples  <- grouping$samples

  seurat_list <- list()
  for (i in seq_along(samples)) {
    s <- samples[[i]]
    sample_name <- s$name
    oss_prefix  <- s$oss_prefix
    log_step(STEP, STEP_NAME, 5 + i * (80 / length(samples)),
             sprintf("Loading sample %s (%s)...", sample_name, s$group))

    # Detect format: look for barcodes.tsv.gz (10x) or .h5
    keys <- oss_list(oss_prefix)
    local_dir <- file.path(tempdir(), sample_name)
    dir.create(local_dir, showWarnings = FALSE, recursive = TRUE)

    if (any(grepl("barcodes\\.tsv(\\.gz)?$", keys))) {
      # 10x three-file format
      for (k in keys) {
        fname <- basename(k)
        oss_download(k, file.path(local_dir, fname))
      }
      # Rename files to standard names for Read10X compatibility (handles GSM-prefixed GEO files)
      for (pattern in list(
        list(pattern="barcodes\\.tsv(\\.gz)?$", dest="barcodes.tsv.gz"),
        list(pattern="(genes|features)\\.tsv(\\.gz)?$", dest="features.tsv.gz"),
        list(pattern="matrix\\.mtx(\\.gz)?$", dest="matrix.mtx.gz")
      )) {
        matches <- list.files(local_dir, pattern=pattern$pattern, full.names=TRUE)
        if (length(matches) > 0 && basename(matches[1]) != pattern$dest) {
          file.rename(matches[1], file.path(local_dir, pattern$dest))
        }
      }
      sobj <- Read10X(data.dir = local_dir)
      sobj <- CreateSeuratObject(counts = sobj, project = sample_name,
                                 min.cells = 3, min.features = 200)
    } else if (any(grepl("\\.h5$", keys))) {
      h5_key <- keys[grepl("\\.h5$", keys)][1]
      local_h5 <- file.path(local_dir, "data.h5")
      oss_download(h5_key, local_h5)
      sobj <- Read10X_h5(local_h5)
      sobj <- CreateSeuratObject(counts = sobj, project = sample_name,
                                 min.cells = 3, min.features = 200)
    } else {
      stop(sprintf("Unsupported format for sample %s", sample_name))
    }

    sobj$sample  <- sample_name
    sobj$group   <- s$group
    sobj$sample_id <- s$sample_id
    seurat_list[[sample_name]] <- sobj
    unlink(local_dir, recursive = TRUE)
  }

  log_step(STEP, STEP_NAME, 88, "Merging samples...")
  if (length(seurat_list) == 1) {
    merged <- seurat_list[[1]]
  } else {
    merged <- merge(seurat_list[[1]], y = seurat_list[-1],
                    add.cell.ids = names(seurat_list))
  }

  # Basic stats
  stats <- list(
    total_cells  = ncol(merged),
    total_genes  = nrow(merged),
    n_samples    = length(seurat_list),
    samples      = lapply(seurat_list, function(s) list(
      name  = unique(s$sample),
      cells = ncol(s)
    ))
  )

  log_step(STEP, STEP_NAME, 95, "Saving merged object and stats...")
  save_seurat(merged, pid, "01_parsed.rds")

  stats_tmp <- file.path(tempdir(), "parse_stats.json")
  writeLines(toJSON(stats, auto_unbox = TRUE), stats_tmp)
  oss_upload(stats_tmp, sprintf("projects/%s/results/parse_stats.json", pid))
  file.remove(stats_tmp)

  log_done(STEP, STEP_NAME, sprintf("Loaded %d cells from %d samples.", stats$total_cells, stats$n_samples))
}, error = function(e) {
  log_error(STEP, STEP_NAME, conditionMessage(e))
  quit(status = 1)
})
