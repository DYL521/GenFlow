'use client'
import { useEffect, useState } from 'react'
import { getSystemConfig, type TissuePreset } from './api'
import type { ParamValues } from './pipeline-steps'

export type { TissuePreset }

// Mirrors backend models/project.py TISSUE_PRESETS; the server list wins once loaded.
export const FALLBACK_TISSUE_PRESETS: TissuePreset[] = [
  { id: 'liver', label: { zh: '肝脏', en: 'Liver' }, subtype_steps: [9, 10, 11], deg_cell_types: ['EC', 'Macrophage'] },
  { id: 'pbmc', label: { zh: '外周血 (PBMC)', en: 'Blood (PBMC)' }, subtype_steps: [], deg_cell_types: ['T_cell', 'CD14_Monocyte', 'B_cell'] },
  { id: 'generic', label: { zh: '通用组织', en: 'Other tissue' }, subtype_steps: [], deg_cell_types: [] },
]

export const SUBTYPE_STEPS = [9, 10, 11] as const

export function useTissuePresets(): TissuePreset[] {
  const [presets, setPresets] = useState<TissuePreset[]>(FALLBACK_TISSUE_PRESETS)
  useEffect(() => {
    let alive = true
    getSystemConfig()
      .then((c) => { if (alive && c.tissue_presets?.length) setPresets(c.tissue_presets) })
      .catch(() => { /* keep fallback */ })
    return () => { alive = false }
  }, [])
  return presets
}

/** Switch the liver-specific subtype steps (9-11) on/off to match a preset. */
export function applyTissuePreset(params: ParamValues, preset: TissuePreset | undefined): ParamValues {
  if (!preset) return params
  const next = { ...params }
  for (const n of SUBTYPE_STEPS) {
    const id = `step${n}`
    next[id] = { ...(next[id] ?? {}), enabled: preset.subtype_steps.includes(n) }
  }
  return next
}
