# lintr config (lintr >= 3.2) for pipeline/r_scripts and pipeline/quarto_report/R.
# Tidyverse-style defaults minus rules that fight this codebase's conventions,
# plus a few correctness checks. Run: Rscript -e 'lintr::lint_dir("pipeline")'
linters <- lintr::linters_with_defaults(
  line_length_linter = lintr::line_length_linter(120),
  # `args <- parse_args(); pid <- args$project_id` style is used on purpose.
  semicolon_linter = lintr::semicolon_linter(allow_compound = TRUE),
  # STEP / STEP_NAME constants and Seurat/CellChat-style camelCase names.
  object_name_linter = lintr::object_name_linter(
    styles = c("snake_case", "SNAKE_CASE", "symbols", "camelCase", "CamelCase", "dotted.case")
  ),
  # Step scripts call helpers defined in source()d utils/*.R, which lintr
  # cannot see, so every helper call would be reported as undefined.
  object_usage_linter = NULL,
  # Hand-aligned argument lists are common in plotting code.
  indentation_linter = NULL,
  equals_na_linter = lintr::equals_na_linter(),
  class_equals_linter = lintr::class_equals_linter(),
  undesirable_function_linter = lintr::undesirable_function_linter(
    fun = c(attach = NA, browser = NA, debug = NA, setwd = "use file.path() instead")
  )
)
encoding <- "UTF-8"
