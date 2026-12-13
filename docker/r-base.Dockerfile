# ─── Stage: R base with all bioinformatics packages ───────────────────────────
# Build once, then tag and push to your registry so workers rebuild in seconds.
#   docker build -f docker/r-base.Dockerfile -t genflow-r-base:4.6.2 .
FROM rocker/r-ver:4.6.2

ARG APT_MIRROR=""
# Tip: for fully deterministic CRAN builds, override CRAN_MIRROR with a dated
# Posit Package Manager snapshot (e.g. https://packagemanager.posit.co/cran/2026-01-15).
ARG CRAN_MIRROR="https://cran.r-project.org"
ARG BIOC_MIRROR=""
# Pin GitHub bioinformatics packages to specific refs/commit SHAs at build time.
ARG CELLCHAT_REF="main"
ARG PRESTO_REF="master"
ARG SEURATDISK_REF="master"
ARG DOUBLETFINDER_REF="master"
ARG LISI_REF="master"

# System libraries needed by R packages
RUN if [ -n "$APT_MIRROR" ]; then \
      sed -i "s|archive.ubuntu.com|${APT_MIRROR}|g; s|security.ubuntu.com|${APT_MIRROR}|g; s|ports.ubuntu.com|${APT_MIRROR}|g" \
        /etc/apt/sources.list /etc/apt/sources.list.d/*.sources 2>/dev/null || true; \
    fi \
 && apt-get update && apt-get install -y --no-install-recommends \
    cmake \
    libuv1-dev \
    libcurl4-openssl-dev \
    libssl-dev \
    libxml2-dev \
    libhdf5-dev \
    libfontconfig1-dev \
    libharfbuzz-dev \
    libfribidi-dev \
    libfreetype6-dev \
    libpng-dev \
    libtiff5-dev \
    libjpeg-dev \
    libgit2-dev \
    libglpk-dev \
    libgmp-dev \
    libopenblas-dev \
    fonts-noto-cjk \
    python3 \
    python3-pip \
    python3-venv \
    curl \
    && rm -rf /var/lib/apt/lists/*

# Route R's BLAS/LAPACK to the multi-threaded OpenBLAS. The stock rocker image
# links the single-threaded reference BLAS, which pins PCA / Harmony / UMAP /
# SCTransform to one core; OpenBLAS gives a 2-8× speedup on those linear-algebra
# heavy steps with zero code changes. Thread count is bounded at runtime via
# OMP_NUM_THREADS / OPENBLAS_NUM_THREADS (see docker-compose.yml).
RUN update-alternatives --set "libblas.so.3-$(uname -m)-linux-gnu" \
      "/usr/lib/$(uname -m)-linux-gnu/openblas-pthread/libblas.so.3" 2>/dev/null || true \
 && update-alternatives --set "liblapack.so.3-$(uname -m)-linux-gnu" \
      "/usr/lib/$(uname -m)-linux-gnu/openblas-pthread/liblapack.so.3" 2>/dev/null || true

# ── Layer 1: BiocManager + remotes (small, cached first) ──────────────────────
# install.packages can return success after a download or compilation failure.
ARG R_BUILD_JOBS=4
RUN Rscript -e "options(timeout=600); \
  install.packages(c('BiocManager','remotes'), repos='${CRAN_MIRROR}', Ncpus=${R_BUILD_JOBS}); \
  stopifnot(requireNamespace('BiocManager'), requireNamespace('remotes'))"

# ── Layer 2: Seurat ecosystem (largest, cache separately) ─────────────────────
RUN Rscript -e "options(timeout=600); install.packages('Seurat', repos='${CRAN_MIRROR}', Ncpus=${R_BUILD_JOBS}); stopifnot(requireNamespace('Seurat'))"

# ── Layer 3: harmony ──────────────────────────────────────────────────────────
RUN Rscript -e "options(timeout=600); install.packages('harmony', repos='${CRAN_MIRROR}', Ncpus=${R_BUILD_JOBS}); stopifnot(requireNamespace('harmony'))"

# ── Layer 4: Visualization + utilities ────────────────────────────────────────
# qs2: multi-threaded zstd (de)serialization for the large (~1.9 GB) Seurat
# checkpoints passed between steps. Replaces gzip saveRDS in utils/oss_io.R —
# 5-10× faster read/write, smaller on disk. utils/oss_io.R falls back to
# saveRDS/readRDS if qs2 is somehow absent, so this line is what activates it.
RUN R -e "options(timeout=600); install.packages(c( \
    'ggplot2','dplyr','tidyr','purrr', \
    'jsonlite','optparse', \
    'patchwork','viridis','scales','ggrepel', \
    'pheatmap','RColorBrewer','circlize', \
    'Matrix','igraph', \
    'clustree','qs2' \
  ), repos='${CRAN_MIRROR}', Ncpus=${R_BUILD_JOBS}); \
  stopifnot(requireNamespace('qs2'), requireNamespace('clustree'))"

# ── Layer 5: Bioconductor ─────────────────────────────────────────────────────
# NMF needs Biobase, so install it with both Bioconductor and CRAN available.
# BiocNeighbors is a CellChat dependency that the GitHub installer doesn't
# auto-pull; CellChat install silently fails without it.
# glmGamPoi: SCTransform(vst.flavor='v2') needs it for the fast/memory-lean GLM
# fit; without it Seurat falls back to the native impl which is ~10× slower and
# OOM-kills on large (>50k cell) merges.
RUN R -e "if (nzchar('${BIOC_MIRROR}')) options(BioC_mirror='${BIOC_MIRROR}'); \
  options(timeout=600, repos=c(CRAN='${CRAN_MIRROR}')); \
  BiocManager::install(c( \
    'Biobase','NMF','clusterProfiler','org.Hs.eg.db','org.Mm.eg.db', \
    'enrichplot','DOSE','ReactomePA', \
    'ComplexHeatmap','BiocParallel','BiocNeighbors','glmGamPoi', \
    'celda','scDblFinder','edgeR','limma','speckle', \
    'bluster','SingleR','celldex','decoupleR','OmnipathR', \
    'scater','batchelor','miloR','UCell','slingshot','zellkonverter' \
  ), ask=FALSE, update=FALSE, Ncpus=${R_BUILD_JOBS}); \
  stopifnot(requireNamespace('Biobase'), requireNamespace('NMF'), requireNamespace('edgeR'), requireNamespace('BiocNeighbors'))"

# scater       — multivariate MAD outlier QC metrics (step 2).
# batchelor    — fastMNN mutual-nearest-neighbor batch integration (step 4).
# miloR        — cluster-free kNN neighborhood differential abundance (step 6).
# UCell        — rank-based, dataset-independent gene signature scoring (steps 9-11).
# slingshot    — principal-curve pseudotime trajectory inference (steps 9-11).

# celda        — decontX ambient-RNA decontamination (works on filtered matrices;
#                SoupX needs raw droplets we don't have).
# scDblFinder  — fast multi-sample doublet detection (step 2).
# edgeR/limma  — pseudobulk differential expression (step 8); more rigorous than
#                per-cell Wilcoxon for multi-sample designs (Squair 2021).
# speckle      — propeller cell-type proportion testing across groups (step 6).

# ── Layer 6: CellChat (GitHub-only) ───────────────────────────────────────────
# CellChat is not on CRAN — the install.packages call always fails and we fall
# through to install_github. Pin to jinworks/CellChat (community maintenance
# fork; the original sqjin repo went unmaintained). `upgrade='never'` keeps
# the rest of the layer cache valid; `dependencies=TRUE` makes sure NMF +
# ComplexHeatmap deps are present (already installed in layer 4-5, but no
# harm in being explicit).
RUN R -e "options(timeout=600); \
  remotes::install_github('jinworks/CellChat', ref='${CELLCHAT_REF}', upgrade='never', dependencies=TRUE)" && \
    R -e "stopifnot('CellChat' %in% installed.packages()[,'Package'])"

# ── Layer 6b: presto (fast Wilcoxon for Seurat::FindMarkers) ──────────────────
# Without this Seurat falls back to its own Rcpp impl: ~10× slower + 5-10×
# more memory. Step 6 (cell-type annotation) OOMs on real datasets at 2-4 GB
# pod limits without presto.
RUN R -e "remotes::install_github('immunogenomics/presto', ref='${PRESTO_REF}', upgrade='never')"

# ── Layer 6c: lisi (optional iLISI/cLISI batch integration metrics) ───────────
# Soft-install so transient GitHub rate limits never break the build;
# 04_batch_correct.R has an exact BiocNeighbors-based LISI fallback.
RUN R -e "tryCatch( \
    remotes::install_github('immunogenomics/lisi', ref='${LISI_REF}', upgrade='never'), \
    error=function(e) message('lisi skipped (built-in fallback active): ', e\$message) \
  )"

# ── Layer 6d: BPCells & liana (optional v2.0 scale & communication consensus) ─
# Soft-installed so optional million-cell disk matrices (BPCells) and
# multi-method ligand-receptor consensus (liana) never block image builds.
RUN R -e "tryCatch( \
    remotes::install_github('bnprks/BPCells/r', upgrade='never'), \
    error=function(e) message('BPCells skipped: ', e\$message) \
  ); tryCatch( \
    remotes::install_github('saezlab/liana', upgrade='never'), \
    error=function(e) message('liana skipped: ', e\$message) \
  )"

# ── Layer 7: SeuratDisk / additional IO ───────────────────────────────────────
RUN R -e "tryCatch( \
    remotes::install_github('mojaveazure/seurat-disk', ref='${SEURATDISK_REF}', upgrade='never'), \
    error=function(e) message('SeuratDisk skipped: ', e\$message) \
  )"

# ── Layer 7b: DoubletFinder (GitHub-only) ─────────────────────────────────────
# Step 2 doublet detection. Not on CRAN; without it 02_qc_filter.R silently
# disables the doublet pass (doubletfinder=false in the audit) even though the
# UI defaults to "DoubletFinder". Pin to the maintained fork.
RUN R -e "options(timeout=600); \
  remotes::install_github('chris-mcginnis-ucsf/DoubletFinder', ref='${DOUBLETFINDER_REF}', upgrade='never')" && \
    R -e "stopifnot('DoubletFinder' %in% installed.packages()[,'Package'])"

# ── Layer 8: Quarto report packages ───────────────────────────────────────────
RUN R -e "install.packages(c('DT','knitr','rmarkdown','glue','gt'), \
    repos='${CRAN_MIRROR}')"

# ── Layer 9: Quarto CLI ────────────────────────────────────────────────────────
# ARM64 (Apple Silicon / AWS Graviton) と AMD64 の両方に対応
RUN ARCH=$(dpkg --print-architecture) && \
    QUARTO_VER="1.6.42" && \
    curl -fsSL "https://github.com/quarto-dev/quarto-cli/releases/download/v${QUARTO_VER}/quarto-${QUARTO_VER}-linux-${ARCH}.deb" \
         -o /tmp/quarto.deb && \
    dpkg -i /tmp/quarto.deb && \
    rm /tmp/quarto.deb && \
    quarto check

# Annotation DBs are large data packages; install and verify them last so a
# cached/partial Bioconductor layer cannot produce a worker that fails at
# `library(org.Hs.eg.db)` in step 8.
RUN R -e "options(timeout=600); if (nzchar('${BIOC_MIRROR}')) options(BioC_mirror='${BIOC_MIRROR}'); \
  BiocManager::install(c('org.Hs.eg.db','org.Mm.eg.db'), ask=FALSE, update=FALSE)" && \
    R -e "stopifnot(requireNamespace('org.Hs.eg.db', quietly=TRUE), requireNamespace('org.Mm.eg.db', quietly=TRUE))"

# ── Layer 10: Offline reference caches for SingleR (celldex) & decoupleR ──────
# Prefetch lightweight reference atlases and regulatory networks into
# /opt/genflow/ref_cache so air-gapped or restricted workers run Steps 06/08
# without runtime network access. Soft-fails individually so transient mirror
# issues never break the image build.
ARG PREFETCH_REF_CACHE="1"
ENV GENFLOW_REF_CACHE="/opt/genflow/ref_cache"
RUN mkdir -p /opt/genflow/ref_cache/celldex /opt/genflow/ref_cache/decoupler && \
    if [ "${PREFETCH_REF_CACHE}" = "1" ]; then \
      R -e "options(timeout=300); \
        cd_dir <- '/opt/genflow/ref_cache/celldex'; \
        dc_dir <- '/opt/genflow/ref_cache/decoupler'; \
        save_safe <- function(expr, path, label) { \
          tryCatch({ obj <- eval(expr); saveRDS(obj, path); message('Cached: ', label) }, \
                   error=function(e) message('Skip cache ', label, ': ', conditionMessage(e))) \
        }; \
        if (requireNamespace('celldex', quietly=TRUE)) { \
          save_safe(quote(celldex::HumanPrimaryCellAtlasData()), file.path(cd_dir, 'hpca.rds'), 'celldex:hpca'); \
          save_safe(quote(celldex::BlueprintEncodeData()), file.path(cd_dir, 'blueprint_encode.rds'), 'celldex:blueprint_encode'); \
          save_safe(quote(celldex::MouseRNAseqData()), file.path(cd_dir, 'mouse_rnaseq.rds'), 'celldex:mouse_rnaseq'); \
        }; \
        if (requireNamespace('decoupleR', quietly=TRUE)) { \
          save_safe(quote(decoupleR::get_progeny(organism='human', top=500)), file.path(dc_dir, 'progeny_human.rds'), 'decoupleR:progeny_human'); \
          save_safe(quote(decoupleR::get_progeny(organism='mouse', top=500)), file.path(dc_dir, 'progeny_mouse.rds'), 'decoupleR:progeny_mouse'); \
          save_safe(quote(decoupleR::get_collectri(organism='human', split_complexes=FALSE)), file.path(dc_dir, 'collectri_human.rds'), 'decoupleR:collectri_human'); \
          save_safe(quote(decoupleR::get_collectri(organism='mouse', split_complexes=FALSE)), file.path(dc_dir, 'collectri_mouse.rds'), 'decoupleR:collectri_mouse'); \
        }"; \
    fi
