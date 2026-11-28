suppressPackageStartupMessages({
  library(Seurat)
  library(jsonlite)
})
source("utils/params.R")
source("utils/progress.R")
source("utils/oss_io.R")
source("utils/audit.R")

STEP <- 1; STEP_NAME <- "数据解析"; STEP_START <- Sys.time()

tryCatch({
  args   <- parse_args()
  pid    <- args$project_id
  params <- load_params(args$params)

  min_cells_use    <- as.integer(params$min_cells %||% 3)
  min_features_use <- as.integer(params$min_features %||% 200)
  organism_use     <- as.character(params$organism %||% "human")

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
                                 min.cells = min_cells_use, min.features = min_features_use)
    } else if (any(grepl("\\.h5$", keys))) {
      h5_key <- keys[grepl("\\.h5$", keys)][1]
      local_h5 <- file.path(local_dir, "data.h5")
      oss_download(h5_key, local_h5)
      sobj <- Read10X_h5(local_h5)
      sobj <- CreateSeuratObject(counts = sobj, project = sample_name,
                                 min.cells = min_cells_use, min.features = min_features_use)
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

  excluded <- grouping$excluded_samples %||% list()

  # Basic stats
  stats <- list(
    total_cells     = ncol(merged),
    total_genes     = nrow(merged),
    n_samples       = length(seurat_list),
    n_excluded      = length(excluded),
    samples         = lapply(seurat_list, function(s) list(
      name  = unique(s$sample),
      group = unique(s$group),
      cells = ncol(s),
      used  = TRUE
    )),
    excluded_samples = lapply(excluded, function(s) list(
      name  = s$name,
      group = "",
      cells = NA,
      used  = FALSE
    ))
  )

  log_step(STEP, STEP_NAME, 93, "Writing sample info table...")
  # Build sample_info CSV (used + excluded) for report
  active_df <- do.call(rbind, lapply(seurat_list, function(s) data.frame(
    样本名称 = unique(s$sample),
    分组     = unique(s$group),
    细胞数   = ncol(s),
    状态     = "参与分析",
    stringsAsFactors = FALSE
  )))
  excluded_df <- if (length(excluded) > 0) {
    do.call(rbind, lapply(excluded, function(s) data.frame(
      样本名称 = s$name,
      分组     = "—",
      细胞数   = NA_integer_,
      状态     = "已排除",
      stringsAsFactors = FALSE
    )))
  } else NULL
  sample_info <- rbind(active_df, excluded_df)
  si_tmp <- file.path(tempdir(), "01_sample_info.csv")
  write.csv(sample_info, si_tmp, row.names = FALSE, fileEncoding = "UTF-8")
  oss_upload(si_tmp, sprintf("projects/%s/results/01_sample_info.csv", pid))
  file.remove(si_tmp)

  log_step(STEP, STEP_NAME, 97, "Saving merged object and stats...")
  save_seurat(merged, pid, "01_parsed.rds")

  stats_tmp <- file.path(tempdir(), "parse_stats.json")
  writeLines(toJSON(stats, auto_unbox = TRUE), stats_tmp)
  oss_upload(stats_tmp, sprintf("projects/%s/results/parse_stats.json", pid))
  file.remove(stats_tmp)

  write_audit(pid, STEP, STEP_NAME,
    params_used = list(
      organism     = organism_use,
      min_cells    = min_cells_use,
      min_features = min_features_use
    ),
    stats = list(
      n_samples          = stats$n_samples,
      n_excluded_samples = length(excluded),
      total_cells        = stats$total_cells,
      n_genes            = nrow(merged)
    ),
    started_at = STEP_START
  )

  log_done(STEP, STEP_NAME, sprintf(
    "Loaded %d cells from %d samples%s.",
    stats$total_cells, stats$n_samples,
    if (length(excluded) > 0) sprintf("（排除 %d 个样本）", length(excluded)) else ""
  ))
}, error = function(e) {
  log_error(STEP, STEP_NAME, conditionMessage(e))
  quit(status = 1)
})
