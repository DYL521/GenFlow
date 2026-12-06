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
  gene_id_harmonize <- isTRUE(params$gene_id_harmonize %||% TRUE)

  log_step(STEP, STEP_NAME, 5, "Reading grouping config...")
  grouping <- params$grouping
  samples  <- grouping$samples

  raw_entries <- list()
  ens_symbol_tables <- list()
  for (i in seq_along(samples)) {
    s <- samples[[i]]
    sample_name <- s$name
    oss_prefix  <- s$oss_prefix
    donor_val   <- if (!is.null(s$donor_id) && nzchar(trimws(as.character(s$donor_id)))) {
      trimws(as.character(s$donor_id))
    } else {
      sample_name
    }
    batch_val   <- if (!is.null(s$batch) && nzchar(trimws(as.character(s$batch)))) {
      trimws(as.character(s$batch))
    } else {
      ""
    }
    log_step(STEP, STEP_NAME, 5 + i * (70 / length(samples)),
             sprintf("Loading sample %s (%s)...", sample_name, s$group))

    # Detect format: look for barcodes.tsv.gz (10x) or .h5
    keys <- oss_list(oss_prefix)
    local_dir <- file.path(tempdir(), sample_name)
    dir.create(local_dir, showWarnings = FALSE, recursive = TRUE)

    used_ensembl <- FALSE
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
      feat_path <- file.path(local_dir, "features.tsv.gz")
      feat_df <- tryCatch(
        read.delim(gzfile(feat_path), header = FALSE, stringsAsFactors = FALSE),
        error = function(e) NULL
      )
      if (gene_id_harmonize && !is.null(feat_df) && ncol(feat_df) >= 2 &&
          any(grepl("^ENS[A-Z]*G[0-9]+", feat_df[[1]]))) {
        counts <- Read10X(data.dir = local_dir, gene.column = 1)
        if (is.list(counts)) counts <- counts[[1]]
        ens_ids <- sub("\\.[0-9]+$", "", rownames(counts))
        rownames(counts) <- make.unique(ens_ids)
        feat_ens <- sub("\\.[0-9]+$", "", feat_df[[1]])
        ens_symbol_tables[[sample_name]] <- setNames(as.character(feat_df[[2]]), feat_ens)
        used_ensembl <- TRUE
      } else {
        counts <- Read10X(data.dir = local_dir)
        if (is.list(counts)) counts <- counts[[1]]
      }
    } else if (any(grepl("\\.h5$", keys))) {
      h5_key <- keys[grepl("\\.h5$", keys)][1]
      local_h5 <- file.path(local_dir, "data.h5")
      oss_download(h5_key, local_h5)
      counts <- Read10X_h5(local_h5)
      if (is.list(counts)) counts <- counts[[1]]
    } else {
      stop(sprintf("Unsupported format for sample %s", sample_name))
    }

    raw_entries[[sample_name]] <- list(
      counts       = counts,
      sample_name  = sample_name,
      group        = s$group,
      sample_id    = s$sample_id,
      donor_id     = donor_val,
      batch        = batch_val,
      used_ensembl = used_ensembl
    )
    unlink(local_dir, recursive = TRUE)
  }

  # Cross-cohort Ensembl ID harmonization: resolve old vs new HGNC symbols (e.g.
  # FYB -> FYB1, CECR1 -> ADA2) when all 10x samples carry Ensembl IDs.
  all_ensembl <- length(raw_entries) > 0 &&
    all(vapply(raw_entries, function(x) isTRUE(x$used_ensembl), logical(1)))
  harmonize_report <- list(harmonized = FALSE, n_symbols_remapped = 0L, examples = list())
  parse_warnings <- list()

  if (all_ensembl && length(ens_symbol_tables) > 0) {
    log_step(STEP, STEP_NAME, 80, "Harmonizing gene symbols via Ensembl IDs...")
    all_ens <- unique(unlist(lapply(ens_symbol_tables, names), use.names = FALSE))
    canonical <- character(length(all_ens))
    names(canonical) <- all_ens
    remapped_examples <- list()
    n_remapped <- 0L
    for (ens in all_ens) {
      syms <- unique(na.omit(vapply(ens_symbol_tables, function(tb) {
        if (ens %in% names(tb)) tb[[ens]] else NA_character_
      }, character(1))))
      syms <- syms[nzchar(syms)]
      if (length(syms) == 0) {
        canonical[[ens]] <- ens
      } else if (length(syms) == 1) {
        canonical[[ens]] <- syms[1]
      } else {
        # Prefer newer non-KIAA/FAM/C*orf/RP11 symbols when references differ.
        legacy_pat <- "^(KIAA|FAM|C[0-9XY]+orf|RP[0-9]+-|AC[0-9]+\\.|AL[0-9]+\\.)"
        modern <- syms[!grepl(legacy_pat, syms)]
        chosen <- if (length(modern) > 0) modern[length(modern)] else syms[length(syms)]
        canonical[[ens]] <- chosen
        n_remapped <- n_remapped + 1L
        if (length(remapped_examples) < 15) {
          remapped_examples[[length(remapped_examples) + 1]] <- list(
            ensembl = ens, from = as.list(syms), to = chosen
          )
        }
      }
    }
    canon_unique <- make.unique(canonical)
    names(canon_unique) <- names(canonical)
    for (nm in names(raw_entries)) {
      mat <- raw_entries[[nm]]$counts
      ids <- rownames(mat)
      mapped <- ifelse(ids %in% names(canon_unique), canon_unique[ids], ids)
      rownames(mat) <- make.unique(as.character(mapped))
      raw_entries[[nm]]$counts <- mat
    }
    harmonize_report <- list(
      harmonized         = TRUE,
      n_genes_union      = length(all_ens),
      n_symbols_remapped = n_remapped,
      examples           = remapped_examples
    )
    if (n_remapped > 0) {
      parse_warnings[["symbol_version_drift"]] <- list(
        severity = "info",
        title    = "已通过 Ensembl ID 自动对齐跨队列基因名",
        message  = sprintf(
          "检测到 %d 个基因在不同样本参考基因组中使用了新旧不同 Symbol（如 %s），已按 Ensembl ID 统一标准名以消除假阳性差异基因。",
          n_remapped,
          paste(vapply(head(remapped_examples, 4), function(ex) {
            sprintf("%s→%s", paste(unlist(ex$from), collapse = "/"), ex$to)
          }, character(1)), collapse = "、")
        )
      )
    }
  }

  seurat_list <- list()
  for (nm in names(raw_entries)) {
    entry <- raw_entries[[nm]]
    sobj <- CreateSeuratObject(counts = entry$counts, project = entry$sample_name,
                               min.cells = min_cells_use, min.features = min_features_use)
    sobj$sample    <- entry$sample_name
    sobj$group     <- entry$group
    sobj$sample_id <- entry$sample_id
    sobj$donor_id  <- entry$donor_id
    sobj$batch     <- entry$batch
    seurat_list[[entry$sample_name]] <- sobj
  }
  rm(raw_entries)

  # Check cross-group gene overlap after per-sample filtering.
  if (length(seurat_list) >= 2) {
    gene_sets <- lapply(seurat_list, rownames)
    common_genes <- Reduce(intersect, gene_sets)
    union_genes  <- Reduce(union, gene_sets)
    overlap_pct  <- round(100 * length(common_genes) / max(1, length(union_genes)), 1)
    harmonize_report$n_genes_common <- length(common_genes)
    harmonize_report$gene_overlap_pct <- overlap_pct
    if (overlap_pct < 60) {
      parse_warnings[["low_gene_overlap"]] <- list(
        severity = "high",
        title    = "跨样本共有基因交集偏低",
        message  = sprintf(
          "合并后各样本共有基因占比仅 %.1f%%（%d / %d），提示不同样本可能来自差异较大的参考基因组注释版本或测序深度，请重点核查差异表达基因来源。",
          overlap_pct, length(common_genes), length(union_genes)
        )
      )
    }
  }

  # Upload harmonization report and any parse warnings.
  gh_tmp <- file.path(tempdir(), "01_gene_harmonization.json")
  writeLines(toJSON(harmonize_report, auto_unbox = TRUE, pretty = TRUE), gh_tmp)
  oss_upload(gh_tmp, sprintf("projects/%s/results/01_gene_harmonization.json", pid))
  file.remove(gh_tmp)
  if (length(parse_warnings) > 0) {
    pw_tmp <- file.path(tempdir(), "01_parse_warnings.json")
    writeLines(toJSON(parse_warnings, auto_unbox = TRUE, pretty = TRUE), pw_tmp)
    oss_upload(pw_tmp, sprintf("projects/%s/results/01_parse_warnings.json", pid))
    file.remove(pw_tmp)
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
      organism          = organism_use,
      min_cells         = min_cells_use,
      min_features      = min_features_use,
      gene_id_harmonize = gene_id_harmonize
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
