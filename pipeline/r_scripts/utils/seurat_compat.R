# Seurat v5 / normalization-path compatibility helpers.
#
# Step 3 offers two normalization paths and they leave the object in very
# different shapes:
#   - LogNormalize → DefaultAssay "RNA", a v5 Assay5 with per-sample split layers
#   - SCTransform  → DefaultAssay "SCT", an SCTAssay carrying per-sample models
# Marker/DE code written for one path errors on the other: JoinLayers has no
# method for an SCTAssay ("no applicable method for 'JoinLayers'"), and
# FindMarkers on a multi-model SCT assay is invalid until PrepSCTFindMarkers
# recomputes a single corrected count slot. These helpers paper over that so
# every downstream step works regardless of the path chosen in step 3.

# Seurat's SCTransform, FindAllMarkers/FindMarkers all use future.apply's
# future_lapply. On the SCT path the per-worker closure captures the entire
# SCTAssay (corrected-count model + raw UMIs), which quickly exceeds future's
# default 500 MiB `future.globals.maxSize` guard. We never actually need
# parallelism inside a single R step (Prefect runs one step per worker), so run
# future sequentially and raise the ceiling to 8 GiB to allow large closures.
library(future)
plan(sequential)
options(future.globals.maxSize = 8 * 1024^3)

# Make `obj` ready for FindMarkers / FindAllMarkers on its active assay.
prep_markers <- function(obj) {
  assay <- DefaultAssay(obj)
  if (assay == "SCT") {
    obj <- PrepSCTFindMarkers(obj, verbose = FALSE)
  } else if (inherits(obj[[assay]], "Assay5")) {
    obj <- JoinLayers(obj)
  }
  obj
}

# Guarantee the RNA assay carries a log-normalized `data` layer. CellChat and
# other consumers read RNA data directly; on the SCT path NormalizeData was only
# run on the SCT assay, so RNA still holds raw counts (possibly in split layers).
ensure_rna_normalized <- function(obj) {
  if (!"RNA" %in% Assays(obj)) return(obj)
  if (inherits(obj[["RNA"]], "Assay5")) {
    obj[["RNA"]] <- JoinLayers(obj[["RNA"]])
  }
  obj <- NormalizeData(obj, assay = "RNA", verbose = FALSE)
  obj
}
