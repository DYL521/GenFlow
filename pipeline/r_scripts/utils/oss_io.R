# OSS operations via oss2 CLI wrapper
# Requires: pip install oss2 and env vars OSS_ACCESS_KEY_ID etc.
# Falls back to local filesystem if LOCAL_STORAGE_ROOT is set and OSS is not configured.

LOCAL_ROOT <- Sys.getenv("LOCAL_STORAGE_ROOT", unset = "")
USE_LOCAL <- nchar(LOCAL_ROOT) > 0 && nchar(Sys.getenv("OSS_ACCESS_KEY_ID")) == 0

# ── Serialization backend ─────────────────────────────────────────────────────
# Big Seurat objects reach ~1.9 GB. Default saveRDS (gzip, single-threaded) is a
# major bottleneck: steps 3→6 each write and the next step re-reads the whole
# object. qs2 uses multi-threaded zstd — 5-10× faster, smaller on disk. We keep
# the ".rds" filenames unchanged (the API / _scan_outputs key off the extension)
# and only swap the serializer. If qs2 isn't installed yet (image not rebuilt),
# fall back to saveRDS/readRDS transparently. Reads try qs2 first, then fall back
# to readRDS so legacy gzip-RDS checkpoints from earlier runs still load.
.HAS_QS2 <- requireNamespace("qs2", quietly = TRUE)

.qs_nthreads <- function() {
  n <- suppressWarnings(as.integer(Sys.getenv("QS_NTHREADS", unset = "")))
  if (is.na(n) || n < 1) {
    n <- tryCatch(parallel::detectCores(), error = function(e) 1L)
    if (is.na(n) || n < 1) n <- 1L
    n <- min(n, 8L)
  }
  n
}

.write_obj <- function(obj, path) {
  if (.HAS_QS2) {
    qs2::qs_save(obj, path, nthreads = .qs_nthreads())
  } else {
    saveRDS(obj, path)
  }
  invisible(path)
}

.read_obj <- function(path) {
  if (.HAS_QS2) {
    out <- tryCatch(qs2::qs_read(path, nthreads = .qs_nthreads()),
                    error = function(e) NULL)
    if (!is.null(out)) return(out)
  }
  readRDS(path)  # legacy gzip-RDS fallback (pre-qs2 checkpoints)
}

# ── I/O timing accumulator (baseline instrumentation) ─────────────────────────
# Tracks total wall-clock spent (de)serializing objects this step so write_audit
# can surface it as `io_sec` — the number Phase-1a optimizations should shrink.
.io_env <- new.env(parent = emptyenv())
.io_env$seconds <- 0
add_io_time <- function(t) .io_env$seconds <- .io_env$seconds + as.numeric(t)
get_io_seconds <- function() round(.io_env$seconds, 2)

oss_download <- function(oss_key, local_path) {
  if (USE_LOCAL) {
    src <- file.path(LOCAL_ROOT, oss_key)
    ok <- file.copy(src, local_path, overwrite = TRUE)
    if (!ok) stop(sprintf("Local copy failed: %s -> %s", src, local_path))
    invisible(local_path)
  } else {
    py_code <- paste0(
      "import oss2,os; b=oss2.Bucket(oss2.Auth(os.environ['OSS_ACCESS_KEY_ID'],",
      "os.environ['OSS_ACCESS_KEY_SECRET']),os.environ['OSS_ENDPOINT'],",
      "os.environ['OSS_BUCKET']); b.get_object_to_file(",
      deparse(oss_key), ",", deparse(local_path), ")"
    )
    ret <- system2("python3", args = c("-c", py_code), stdout = FALSE, stderr = FALSE)
    if (ret != 0) stop(sprintf("OSS download failed: %s", oss_key))
    invisible(local_path)
  }
}

oss_upload <- function(local_path, oss_key) {
  if (USE_LOCAL) {
    dest <- file.path(LOCAL_ROOT, oss_key)
    dir.create(dirname(dest), showWarnings = FALSE, recursive = TRUE)
    ok <- file.copy(local_path, dest, overwrite = TRUE)
    if (!ok) stop(sprintf("Local copy failed: %s -> %s", local_path, dest))
    invisible(oss_key)
  } else {
    py_code <- paste0(
      "import oss2,os; b=oss2.Bucket(oss2.Auth(os.environ['OSS_ACCESS_KEY_ID'],",
      "os.environ['OSS_ACCESS_KEY_SECRET']),os.environ['OSS_ENDPOINT'],",
      "os.environ['OSS_BUCKET']); b.put_object_from_file(",
      deparse(oss_key), ",", deparse(local_path), ")"
    )
    ret <- system2("python3", args = c("-c", py_code), stdout = FALSE, stderr = FALSE)
    if (ret != 0) stop(sprintf("OSS upload failed: %s -> %s", local_path, oss_key))
    invisible(oss_key)
  }
}

oss_list <- function(prefix) {
  if (USE_LOCAL) {
    local_prefix_dir <- file.path(LOCAL_ROOT, prefix)
    if (!dir.exists(local_prefix_dir)) return(character(0))
    files <- list.files(local_prefix_dir, full.names = FALSE)
    file.path(prefix, files)
  } else {
    py_code <- paste0(
      "import oss2,os; b=oss2.Bucket(oss2.Auth(os.environ['OSS_ACCESS_KEY_ID'],",
      "os.environ['OSS_ACCESS_KEY_SECRET']),os.environ['OSS_ENDPOINT'],",
      "os.environ['OSS_BUCKET']); ",
      "[print(obj.key) for obj in oss2.ObjectIterator(b,prefix=", deparse(prefix), ")]"
    )
    keys <- system2("python3", args = c("-c", py_code), stdout = TRUE)
    keys
  }
}

# Save/load Seurat object to/from backing store.
#   - local: write/read the destination path directly (no tempdir round-trip —
#     for a 1.9 GB object the old tempdir+file.copy doubled every read/write).
#   - OSS:   (de)serialize via a local temp file, then up/download.
save_seurat <- function(obj, project_id, filename) {
  key <- sprintf("projects/%s/results/%s", project_id, filename)
  t0 <- Sys.time()
  if (USE_LOCAL) {
    dest <- file.path(LOCAL_ROOT, key)
    dir.create(dirname(dest), showWarnings = FALSE, recursive = TRUE)
    .write_obj(obj, dest)
  } else {
    tmp <- file.path(tempdir(), filename)
    .write_obj(obj, tmp)
    oss_upload(tmp, key)
    file.remove(tmp)
  }
  add_io_time(difftime(Sys.time(), t0, units = "secs"))
  invisible(key)
}

load_seurat <- function(project_id, filename) {
  key <- sprintf("projects/%s/results/%s", project_id, filename)
  t0 <- Sys.time()
  if (USE_LOCAL) {
    obj <- .read_obj(file.path(LOCAL_ROOT, key))
  } else {
    tmp <- file.path(tempdir(), filename)
    oss_download(key, tmp)
    obj <- .read_obj(tmp)
  }
  add_io_time(difftime(Sys.time(), t0, units = "secs"))
  obj
}

# Save plot PNG (+ optional PDF). PNG is what the HTML report embeds; the PDF
# copies were only linked from the appendix and doubled ggplot render time
# (print(p) ran twice). Default to PNG-only; set GENFLOW_FIGURE_PDF=1 (or pass
# pdf=TRUE) to also emit the vector PDF.
.figure_pdf_default <- function() {
  v <- tolower(Sys.getenv("GENFLOW_FIGURE_PDF", unset = "0"))
  v %in% c("1", "true", "yes", "on")
}

save_plot <- function(p, project_id, basename, width = 10, height = 8, save_pdf = NULL) {
  if (is.null(save_pdf)) save_pdf <- .figure_pdf_default()
  exts <- if (isTRUE(save_pdf)) c("png", "pdf") else "png"
  for (ext in exts) {
    tmp <- file.path(tempdir(), paste0(basename, ".", ext))
    if (ext == "png") {
      grDevices::png(tmp, width = width * 100, height = height * 100, res = 100)
    } else {
      grDevices::pdf(tmp, width = width, height = height)
    }
    print(p)
    dev.off()
    oss_upload(tmp, sprintf("projects/%s/figures/%s.%s", project_id, basename, ext))
    file.remove(tmp)
  }
}

# Save CSV
save_csv <- function(df, project_id, filename) {
  tmp <- file.path(tempdir(), filename)
  write.csv(df, tmp, row.names = TRUE)
  oss_upload(tmp, sprintf("projects/%s/tables/%s", project_id, filename))
  file.remove(tmp)
}
