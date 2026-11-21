# Canonical cell-type colour palette — shared across every figure so a given
# cell type is the SAME colour in the annotation UMAP, dot plot, marker heatmap,
# proportion bars and downstream panels. Without this each ggplot picks its own
# colours and the report reads as inconsistent. Import via source("utils/palette.R").

CELLTYPE_COLORS <- c(
  Hepatocyte    = "#4C72B0",
  EC            = "#DD8452",
  LSEC          = "#C44E52",
  Macrophage    = "#55A868",
  T_cell        = "#8172B3",
  B_cell        = "#937860",
  NK_cell       = "#DA8BC3",
  Fibroblast    = "#8C8C8C",
  Cholangiocyte = "#CCB974",
  Unknown       = "#BBBBBB"
)

# Named colour vector covering exactly `labels`. Known lineages take their fixed
# colour; any extra labels (e.g. subtype names) get a deterministic fallback so
# the mapping is stable across runs.
celltype_palette <- function(labels) {
  labels <- unique(as.character(labels))
  labels <- labels[!is.na(labels)]
  known <- intersect(labels, names(CELLTYPE_COLORS))
  extra <- setdiff(labels, names(CELLTYPE_COLORS))
  cols <- CELLTYPE_COLORS[known]
  if (length(extra) > 0) {
    fb <- grDevices::hcl.colors(max(length(extra), 3L), "Dark3")[seq_along(extra)]
    names(fb) <- extra
    cols <- c(cols, fb)
  }
  cols
}

scale_color_celltype <- function(labels, ...) ggplot2::scale_color_manual(values = celltype_palette(labels), ...)
scale_fill_celltype  <- function(labels, ...) ggplot2::scale_fill_manual(values = celltype_palette(labels), ...)
