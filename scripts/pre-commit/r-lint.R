#!/usr/bin/env Rscript
# R checks for pre-commit and CI, using the repo's .lintr.R.
#
#   r-lint.R [--base <git-ref>] <files...>
#
# 1. Every file must parse (hard error, whole file).
# 2. lintr findings are reported only on lines this change adds or modifies:
#    staged lines by default (pre-commit), or lines changed since <git-ref>
#    with --base (CI). Existing code is cleaned up as files are touched instead
#    of being mass-reformatted. Use --all to report every finding (no diff
#    filter), e.g. Rscript scripts/pre-commit/r-lint.R --all pipeline/r_scripts/*.R
#
# Needs R with the lintr package (install.packages("lintr")).

args <- commandArgs(trailingOnly = TRUE)
base <- NULL
report_all <- FALSE
files <- character()
i <- 1
while (i <= length(args)) {
  if (args[i] == "--base") {
    base <- args[i + 1]
    i <- i + 2
  } else if (args[i] == "--all") {
    report_all <- TRUE
    i <- i + 1
  } else {
    files <- c(files, args[i])
    i <- i + 1
  }
}
files <- files[file.exists(files)]
if (length(files) == 0) quit(status = 0)

if (!requireNamespace("lintr", quietly = TRUE)) {
  message("lintr is not installed: install.packages(\"lintr\"). Skipping R lint.")
  quit(status = 0)
}

# Line numbers (in the new version of `file`) added or modified by this change.
changed_lines <- function(file) {
  diff_args <- if (is.null(base)) c("diff", "--cached", "-U0", "--", file) else c("diff", "-U0", base, "--", file)
  out <- suppressWarnings(system2("git", diff_args, stdout = TRUE, stderr = FALSE))
  hunks <- regmatches(out, regexpr("^@@ [^@]* \\+[0-9]+(,[0-9]+)? @@", out))
  lines <- integer()
  for (h in hunks) {
    m <- regmatches(h, regexec("\\+([0-9]+)(,([0-9]+))?", h))[[1]]
    start <- as.integer(m[2])
    n <- if (nzchar(m[4])) as.integer(m[4]) else 1L
    if (n > 0) lines <- c(lines, seq(start, length.out = n))
  }
  # A file git does not track yet has no diff: treat every line as new.
  tracked <- length(suppressWarnings(system2("git", c("ls-files", "--", file),
                                             stdout = TRUE, stderr = FALSE))) > 0
  if (!tracked) lines <- seq_along(readLines(file, warn = FALSE))
  lines
}

failed <- FALSE
for (f in files) {
  parsed <- tryCatch({
    parse(f, keep.source = FALSE)
    TRUE
  }, error = function(e) {
    message(sprintf("%s: parse error: %s", f, conditionMessage(e)))
    FALSE
  })
  if (!parsed) {
    failed <- TRUE
    next
  }

  lints <- lintr::lint(f)
  if (!report_all) {
    keep <- changed_lines(f)
    lints <- lints[vapply(lints, function(l) l$line_number %in% keep, logical(1))]
  }
  if (length(lints) > 0) {
    print(lints)
    failed <- TRUE
  }
}

if (failed) {
  message("\nR lint failed (rules in .lintr.R). Fix the lines above, or add `# nolint` with a reason.")
  quit(status = 1)
}
