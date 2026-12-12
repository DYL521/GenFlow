import type { ParamValues } from './pipeline-steps'
import { buildDefaults, PIPELINE } from './pipeline-steps'
import { PARAM_MAP } from './step-catalog'

export { PARAM_MAP }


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
      else if (field.type === 'text') invalid = typeof value !== 'string' || (field.default !== '' && !value.trim())
      if (invalid) errors.push(`${step.num} · ${field.label[lang]}: ${lang === 'zh' ? '请输入有效值' : 'Enter a valid value'}${field.min !== undefined ? ` (${field.min}–${field.max ?? '∞'})` : ''}`)
    }
  }
  if (Number(params.step2?.min_features) >= Number(params.step2?.max_features)) {
    errors.push(lang === 'zh' ? '质控基因数下限必须小于上限。' : 'QC minimum genes must be below maximum genes.')
  }
  return errors
}
