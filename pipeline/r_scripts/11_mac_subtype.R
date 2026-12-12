suppressPackageStartupMessages({
  library(Seurat); library(ggplot2); library(patchwork); library(dplyr); library(jsonlite)
})
source("utils/params.R"); source("utils/progress.R"); source("utils/oss_io.R")
source("utils/audit.R"); source("utils/seurat_compat.R")
source("utils/subtype_helpers.R"); source("utils/subtype_runner.R")

MAC_SUBTYPES <- list(
  "Kupffer Cell"      = c("VSIG4", "TIMD4", "MARCO", "CD163", "CLEC4F"),
  "Monocyte-derived"  = c("CD14", "S100A8", "S100A9", "VCAN", "FCN1"),
  "Inflammatory Mac"  = c("IL1B", "TNF", "CXCL8", "CCL3", "CCL4"),
  "Anti-inflam Mac"   = c("MRC1", "CD163", "IL10", "TGFB1", "FOLR2"),
  "Proliferating Mac" = c("MKI67", "TOP2A", "PCNA", "STMN1")
)

DEFAULT_POLARIZATION <- list(
  M1 = c("CD86", "NOS2", "TNF", "IL1B", "CXCL9", "CXCL10", "IL6"),
  M2 = c("CD163", "MRC1", "ARG1", "IL10", "TGFB1", "FOLR2")
)

run_subtype_slot(
  step_num          = 11L,
  step_name         = "Mac 亚群分析",
  prefix            = "11_mac",
  subtype_col       = "mac_subtype",
  default_targets   = c("Macrophage"),
  default_markers   = MAC_SUBTYPES,
  default_modules   = DEFAULT_POLARIZATION,
  default_res       = 0.35,
  npcs              = 15L,
  legacy_pol_prefix = "11_mac_polarization"
)
