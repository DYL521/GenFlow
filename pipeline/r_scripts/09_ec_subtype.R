suppressPackageStartupMessages({
  library(Seurat); library(ggplot2); library(patchwork); library(dplyr); library(jsonlite)
})
source("utils/params.R"); source("utils/progress.R"); source("utils/oss_io.R")
source("utils/audit.R"); source("utils/seurat_compat.R")
source("utils/subtype_helpers.R"); source("utils/subtype_runner.R")

EC_SUBTYPES <- list(
  "Artery EC"    = c("GJA5", "LTBP4", "FBLN2", "CXCL12", "EFNB2"),
  "Capillary EC" = c("CA4", "RGCC", "HPGD", "BTNL9", "PRX"),
  "Vein EC"      = c("ACKR1", "PLVAP", "IL6ST", "ADGRG6"),
  "Tip EC"       = c("ESM1", "APLN", "PGF", "ANGPT2"),
  "Lymph EC"     = c("PROX1", "LYVE1", "PDPN", "CCL21"),
  "LSEC"         = c("STAB1", "STAB2", "CLEC4G", "FCN2", "FCN3")
)

run_subtype_slot(
  step_num        = 9L,
  step_name       = "EC 亚群分析",
  prefix          = "09_ec",
  subtype_col     = "ec_subtype",
  default_targets = c("EC", "LSEC"),
  default_markers = EC_SUBTYPES,
  default_modules = NULL,
  default_res     = 0.4,
  npcs            = 20L
)
