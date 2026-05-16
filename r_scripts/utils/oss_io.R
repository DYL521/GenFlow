# OSS operations via oss2 CLI wrapper
# Requires: pip install oss2 and env vars OSS_ACCESS_KEY_ID etc.
# Falls back to local filesystem if LOCAL_STORAGE_ROOT is set and OSS is not configured.

LOCAL_ROOT <- Sys.getenv("LOCAL_STORAGE_ROOT", unset = "")
USE_LOCAL <- nchar(LOCAL_ROOT) > 0 && nchar(Sys.getenv("OSS_ACCESS_KEY_ID")) == 0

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

# Save/load Seurat RDS to/from OSS via local temp file
save_seurat <- function(obj, project_id, filename) {
  tmp <- file.path(tempdir(), filename)
  saveRDS(obj, tmp)
  oss_upload(tmp, sprintf("projects/%s/results/%s", project_id, filename))
  file.remove(tmp)
}

load_seurat <- function(project_id, filename) {
  tmp <- file.path(tempdir(), filename)
  oss_download(sprintf("projects/%s/results/%s", project_id, filename), tmp)
  readRDS(tmp)
}

# Save plot PNG + PDF
save_plot <- function(p, project_id, basename, width = 10, height = 8) {
  for (ext in c("png", "pdf")) {
    tmp <- file.path(tempdir(), paste0(basename, ".", ext))
    if (ext == "png") {
      png(tmp, width = width * 100, height = height * 100, res = 100)
    } else {
      pdf(tmp, width = width, height = height)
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
