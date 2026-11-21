import type { ParamValues } from './pipeline-steps'
import { buildDefaults, PIPELINE } from './pipeline-steps'

// The redesigned frontend pipeline schema (lib/pipeline-steps.ts) is richer than
// the backend's STEP_DEFAULT_PARAMS (backend/models/project.py). This maps the
// frontend param keys that have an exact backend equivalent (same semantics +
// type) onto the backend's step_params keys, keyed by step number.
//
// Frontend-only params with NO backend equivalent are deliberately omitted — the
// R pipeline cannot consume them yet. See PARAM_MAP_UNSUPPORTED for that list so
// the UI can flag them instead of silently pretending they take effect.
const PARAM_MAP: Record<string, Record<string, string>> = {
  step1: { organism: 'organism', min_cells_per_gene: 'min_cells', min_features_pre: 'min_features' },
  step2: { qc_method: 'qc_method', qc_nmads: 'qc_nmads', min_features: 'min_genes', max_features: 'max_genes', max_percent_mt: 'max_mt_pct', max_percent_hb: 'max_percent_hb', doublet_enable: 'doublet_enable', decontx_enable: 'decontx_enable' },
  step3: { method: 'method', n_variable_features: 'n_variable_features', scale_factor: 'scale_factor', regress_vars: 'regress_vars', cellcycle_score: 'cellcycle_score' },
  step4: { integration_method: 'integration_method', batch_var: 'batch_key', theta: 'theta', max_iter: 'max_iter' },
  step5: { n_pcs: 'n_pcs', cluster_resolution: 'resolution', umap_n_neighbors: 'n_neighbors', cluster_algo: 'cluster_algo' },
  step6: { min_pct: 'min_pct', min_logfc: 'min_logfc', top_markers_per_cluster: 'top_markers_per_cluster', confidence_min: 'confidence_min' },
  step7: { min_cells_per_group: 'min_cells', db_subset: 'db_subset', compute_centrality: 'compute_centrality' },
  step8: { deg_test: 'deg_test', p_adj_cutoff: 'pvalue_cutoff', log2fc_cutoff: 'log2fc_cutoff', qvalue_cutoff: 'qvalue_cutoff', p_adj_method: 'p_adj_method', top_terms: 'top_terms', gsea_enable: 'gsea_enable' },
  step9: { sub_resolution: 'subtype_resolution', enabled: 'enabled' },
  step10: { sub_resolution: 'subtype_resolution', enabled: 'enabled' },
  step11: { sub_resolution: 'subtype_resolution', enabled: 'enabled', polarization_score: 'polarization_score' },
}

// Frontend params the backend R pipeline does not (yet) support, by step number.
// Surfaced so the UI / reviewers know these selections won't reach the pipeline.
export const PARAM_MAP_UNSUPPORTED: Record<number, string[]> = {
  1: ['input_format'],
  2: [],
  3: [],
  4: [],
  5: ['umap_min_dist'],
  6: ['method', 'reference'],
  7: [],
  8: ['enrich_dbs'],
  9: ['focus_cell_type'],
  10: [],
  11: [],
  12: ['format', 'figure_dpi', 'include_intermediate_rds'],
}

/**
 * Translate the frontend pipeline param values into the backend's
 * `{ "<stepNum>": { <backendKey>: value } }` shape, including only params the
 * backend supports. Returns an entry per step that has at least one mapped value.
 */
export function toBackendStepParams(params: ParamValues): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {}
  for (const [stepId, mapping] of Object.entries(PARAM_MAP)) {
    const values = params[stepId]
    if (!values) continue
    const stepNum = stepId.replace('step', '')
    const mapped: Record<string, unknown> = {}
    for (const [feKey, beKey] of Object.entries(mapping)) {
      if (values[feKey] !== undefined) mapped[beKey] = values[feKey]
    }
    if (Object.keys(mapped).length > 0) out[stepNum] = mapped
  }
  return out
}

export function fromBackendStepParams(steps: { step: number; params: Record<string, unknown> }[]): ParamValues {
  const out = buildDefaults()
  for (const step of steps) {
    const id = `step${step.step}`
    for (const [front, back] of Object.entries(PARAM_MAP[id] ?? {})) {
      if (step.params[back] !== undefined) out[id][front] = step.params[back]
    }
  }
  return out
}

/** Validate only executable parameters; disabled subtype settings are ignored. */
export function validatePipelineParams(params: ParamValues, lang: 'zh' | 'en' = 'zh'): string[] {
  const errors: string[] = []
  for (const step of PIPELINE) {
    const values = params[step.id] ?? {}
    if (values.enabled === false) continue
    for (const field of step.params) {
      if (!PARAM_MAP[step.id]?.[field.id]) continue
      const value = values[field.id]
      let invalid = false
      if (field.type === 'number' || field.type === 'range') {
        invalid = typeof value !== 'number' || !Number.isFinite(value) ||
          (field.min !== undefined && value < field.min) || (field.max !== undefined && value > field.max) ||
          (field.step === 1 && !Number.isInteger(value))
      } else if (field.type === 'boolean') invalid = typeof value !== 'boolean'
      else if (field.type === 'select') invalid = !field.options?.some(o => o.value === value)
      else if (field.type === 'multi') invalid = !Array.isArray(value) || value.some(v => !field.options?.some(o => o.value === v))
      else if (field.type === 'text') invalid = typeof value !== 'string' || !value.trim()
      if (invalid) errors.push(`${step.num} · ${field.label[lang]}: ${lang === 'zh' ? '请输入有效值' : 'Enter a valid value'}${field.min !== undefined ? ` (${field.min}–${field.max ?? '∞'})` : ''}`)
    }
  }
  if (Number(params.step2?.min_features) >= Number(params.step2?.max_features)) {
    errors.push(lang === 'zh' ? '质控基因数下限必须小于上限。' : 'QC minimum genes must be below maximum genes.')
  }
  return errors
}
