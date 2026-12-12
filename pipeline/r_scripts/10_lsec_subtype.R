suppressPackageStartupMessages({
  library(Seurat); library(ggplot2); library(patchwork); library(dplyr); library(jsonlite)
})
source("utils/params.R"); source("utils/progress.R"); source("utils/oss_io.R")
source("utils/audit.R"); source("utils/seurat_compat.R")
source("utils/subtype_helpers.R"); source("utils/subtype_runner.R")

LSEC_SUBTYPES <- list(
  "Zone 1 LSEC"    = c("FCN2", "FCN3", "C1QB", "C1QC", "CLEC1B"),
  "Zone 2 LSEC"    = c("CLEC4G", "CLEC4M", "LYVE1", "STAB1"),
  "Zone 3 LSEC"    = c("STAB2", "CD14", "ICAM1", "VCAM1"),
  "Activated LSEC" = c("PECAM1", "CDH5", "VWF", "KDR", "NOS3")
)

run_subtype_slot(
  step_num        = 10L,
  step_name       = "LSEC 亚群分析",
  prefix          = "10_lsec",
  subtype_col     = "lsec_subtype",
  default_targets = c("LSEC"),
  default_markers = LSEC_SUBTYPES,
  default_modules = NULL,
  default_res     = 0.3,
  npcs            = 15L
)
