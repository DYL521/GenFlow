# Multi-sample smoke test (R pipeline)

Minimal manual test to validate the R-side changes that CI can't run
(no R runtime / no data in CI). Run once after touching any of:
`01_parse_data.R`, `02_qc_filter.R`, `03_normalize.R`, `04_batch_correct.R`,
`08_enrichment_comp.R`, or the param wiring in `frontend/lib/pipeline-steps.ts`
/ `frontend/lib/step-catalog.ts` (generated from `backend/models/project.py`).

Covers: organism (human/mouse) unification, MAD adaptive QC, CCA/RPCA
integration, log2FC DEG cutoff, and the report reflecting final params.

---

## 0. Dataset

Use the smallest data that still exercises grouping + integration:

- **≥2 control + ≥2 disease samples** (4 total). Small is fine — subsample each
  to ~1–2k cells so a full run finishes in minutes.
- Prepare **two variants** to test the organism switch:
  - **Human** (symbols like `MT-ND1`, `HBB`, `CD3D`).
  - **Mouse** (symbols like `mt-Nd1`, `Hbb-bs`, `Cd3d`) — reuse a public mouse
    10x set, or lower-case-title-map a human toy set for a pure code check.

Each sample = a 10x triplet (`matrix.mtx.gz` + `features.tsv.gz` +
`barcodes.tsv.gz`) or a single `.h5` / `.h5ad` / `.rds`.

---

## 1. Run

Fastest path is through the app (exercises upload → params → flow → report):

1. `/new` → name it, upload the 4 samples, assign 2 control / 2 disease.
2. Set the params under test (see each case below), **Confirm & start**.
3. At the annotation gate, confirm, let steps 7–12 finish.
4. Open `/result`.

Per-step artifacts land under
`"$LOCAL_STORAGE_ROOT"/projects/<id>/results/` — inspect the audit JSONs and
CSV/PNG outputs named below. Audit files are `step_0N_audit.json` and carry
`params_used` (what actually ran) + `stats`.

---

## 2. Checklist

### A. Organism = human (baseline)
- [ ] `step_01_audit.json` exists with `n_samples`, `total_cells`, `min_cells`, `min_features`, `organism`.
- [ ] `step_02_audit.json` → `stats.cells_before` matches Step 1 `total_cells` (pre-doublet denominator), `stats.retention_pct` is sane (not ~0, not 100).
- [ ] `02_qc_prefilter.png` shows a **non-zero `percent.mt`** distribution.
- [ ] `step_03_audit.json` → `stats.n_hvg_selected` honors configured `n_hvg` (default `2000`).
- [ ] Run completes through step 12; `/result` renders with post-override `total_cells` and non-double-counted GO/KEGG pathway totals.

### B. Organism = mouse (the correctness fix)
Re-run the mouse dataset with organism = **mouse** on step 1.
- [ ] `percent.mt` in `02_qc_*` is **> 0** (was 0 before the fix — the tell that
      the mito pattern is wrong is a near-zero mt% and almost no cells filtered).
- [ ] `03` cell-cycle: object metadata has non-empty `S.Score` / `G2M.Score`
      (title-case mouse cc genes matched). Check `step_03_audit.json` /
      the phase UMAP in the report step 6 section.
- [ ] `07` CellChat used the **mouse** DB (log line / `07_cellchat_*` produced,
      or `07_cellchat_skipped.json` only for a legitimate reason).
- [ ] `08` GO/KEGG ran against **mmu / org.Mm** (no "no gene can be mapped"
      wipeout; `08_go_*` / `08_kegg_*` non-empty).
- [ ] `/result` step 1 shows **物种 / Organism: mouse**.

### C. MAD adaptive QC
Step 2 → filtering mode = **adaptive**, nmads = 3.
- [ ] Run finishes; `step_02_audit.json` reflects adaptive (retention differs
      from the fixed-threshold run on the same data).
- [ ] No crash on a sample with very few cells (degenerate MAD → keeps all).
- [ ] Sanity: adaptive retention is per-sample reasonable, not 0% or 100%.

### D. Integration: CCA and RPCA
Run twice — step 4 method = **cca**, then **rpca**.
- [ ] `step_04_audit.json` → `stats.method` == `integrated.cca` / `integrated.rpca`
      (NOT `harmony` — if it says harmony, the branch fell back; read the log
      for the reason, e.g. SCT assay or a missing dependency).
- [ ] `04_batch_umap.png`: samples are **mixed**, not split by sample.
- [ ] Harmony (default) and **none** still work (method == `harmony` / `pca`).
- [ ] Single-sample project: integration skipped, method == `pca`, no error.

> Note: anchor integration is wired for the **LogNormalize** path only; with
> SCTransform selected it intentionally falls back to Harmony.

### E. log2FC DEG cutoff
Step 8 → set **log2FC cutoff = 1.5** (vs default 0.585) on the same data.
- [ ] `08_deg_<celltype>_<g2>_vs_<g1>.csv`: **every** row has
      `|avg_log2FC| >= 1.5`; total significant rows **fewer** than at 0.585.
- [ ] Volcano `08_volcano_*.png`: Up/Down points start at ±1.5 (grey NS band
      widens accordingly).
- [ ] `gsea_enable = false` → no `08_gsea_go_*` outputs; `= true` → present.

### F. Report reflects final params + editable re-run
- [ ] `/result`: under each method box the shown values match what you set
      (QC mode, integration method, log2FC, organism on step 1, etc.).
- [ ] On `/progress`, "Re-run this step" → change a value (e.g. step 5
      resolution) → **Save & re-run**. Downstream marks stale.
- [ ] "Resume stale steps" finishes; `/result` now shows the **new** value
      (confirms adjust → persist → re-run → report round-trip).

---

## 3. Quick R-only check (no data)

Syntax/parse check the edited scripts before a full run:

```bash
for f in 02_qc_filter 03_normalize 04_batch_correct 08_enrichment_comp; do
  Rscript -e "invisible(parse('pipeline/r_scripts/$f.R')); cat('$f OK\n')"
done
```

Parsing OK ≠ semantics OK — the run above is what validates behavior.
