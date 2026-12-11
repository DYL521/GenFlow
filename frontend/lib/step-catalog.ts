// Step parameter catalog: backend/models/project.py is the single source of
// truth for which parameters the pipeline runs, their defaults and allowed
// options. ./generated/step-catalog.json is generated from it
// (backend/scripts/export_step_catalog.py) and checked for staleness in CI.
// The frontend owns only presentation: labels, help text, grouping, slider ranges.
import catalog from './generated/step-catalog.json'

export interface CatalogStep {
  num: number
  name: string
  script: string
  defaults: Record<string, unknown>
  options: Record<string, string[]>
  backend_only: Record<string, string>
}

export const STEP_CATALOG = catalog as unknown as {
  defaults_version: number
  steps: CatalogStep[]
  subtype_steps: number[]
  tissue_presets: { id: string; label: { zh: string; en: string }; description?: { zh: string; en: string }; subtype_steps: number[]; deg_cell_types: string[] }[]
}

// The redesigned frontend pipeline schema (./pipeline-steps.ts) is richer than
// the backend's STEP_DEFAULT_PARAMS (backend/models/project.py). This maps the
// frontend param keys that have an exact backend equivalent (same semantics +
// type) onto the backend's step_params keys, keyed by step number.
//
// Frontend-only params with NO backend equivalent are deliberately omitted — the
// R pipeline cannot consume them yet. See PARAM_MAP_UNSUPPORTED for that list so
// the UI can flag them instead of silently pretending they take effect.
export const PARAM_MAP: Record<string, Record<string, string>> = {
  step1: { organism: 'organism', min_cells_per_gene: 'min_cells', min_features_pre: 'min_features' },
  step2: { qc_method: 'qc_method', qc_nmads: 'qc_nmads', min_features: 'min_genes', max_features: 'max_genes', max_percent_mt: 'max_mt_pct', max_percent_hb: 'max_percent_hb', doublet_enable: 'doublet_enable', decontx_enable: 'decontx_enable', dissociation_score: 'dissociation_score' },
  step3: { method: 'method', n_variable_features: 'n_variable_features', scale_factor: 'scale_factor', regress_vars: 'regress_vars', cellcycle_score: 'cellcycle_score' },
  step4: { integration_method: 'integration_method', batch_var: 'batch_key', theta: 'theta', max_iter: 'max_iter', compute_lisi: 'compute_lisi' },
  step5: { n_pcs: 'n_pcs', cluster_resolution: 'resolution', umap_n_neighbors: 'n_neighbors', cluster_algo: 'cluster_algo' },
  step6: { min_pct: 'min_pct', min_logfc: 'min_logfc', top_markers_per_cluster: 'top_markers_per_cluster', confidence_min: 'confidence_min', singler_enable: 'singler_enable', singler_ref: 'singler_ref', milo_enable: 'milo_enable', milo_k: 'milo_k', milo_prop: 'milo_prop', milo_fdr: 'milo_fdr', export_h5ad: 'export_h5ad' },
  step7: { min_cells_per_group: 'min_cells', db_subset: 'db_subset', compute_centrality: 'compute_centrality' },
  step8: { deg_test: 'deg_test', p_adj_cutoff: 'pvalue_cutoff', log2fc_cutoff: 'log2fc_cutoff', qvalue_cutoff: 'qvalue_cutoff', p_adj_method: 'p_adj_method', top_terms: 'top_terms', gsea_enable: 'gsea_enable', decoupler_enable: 'decoupler_enable', decoupler_top_tfs: 'decoupler_top_tfs' },
  step9: { sub_resolution: 'subtype_resolution', enabled: 'enabled', module_score_method: 'module_score_method', trajectory_enable: 'trajectory_enable', trajectory_start_cluster: 'trajectory_start_cluster' },
  step10: { sub_resolution: 'subtype_resolution', enabled: 'enabled', module_score_method: 'module_score_method', trajectory_enable: 'trajectory_enable', trajectory_start_cluster: 'trajectory_start_cluster' },
  step11: { sub_resolution: 'subtype_resolution', enabled: 'enabled', polarization_score: 'polarization_score', module_score_method: 'module_score_method', trajectory_enable: 'trajectory_enable', trajectory_start_cluster: 'trajectory_start_cluster' },
}

const BY_NUM = new Map(STEP_CATALOG.steps.map((s) => [s.num, s]))

/** Backend default for a backend param key, or undefined when the backend has none. */
export function backendDefault(stepNum: number, backendKey: string): unknown {
  return BY_NUM.get(stepNum)?.defaults[backendKey]
}

/** Allowed values the backend declares for a select / multi param, if any. */
export function backendOptions(stepNum: number, backendKey: string): string[] | undefined {
  return BY_NUM.get(stepNum)?.options[backendKey]
}
