'use client'
import { useEffect, useState } from 'react'
import { getSystemConfig, type TissuePreset } from './api'
import type { ParamValues } from './pipeline-steps'
import { STEP_CATALOG } from './step-catalog'

export type { TissuePreset }

// Generated from backend/models/project.py TISSUE_PRESETS; the server list wins once loaded.
export const FALLBACK_TISSUE_PRESETS: TissuePreset[] = STEP_CATALOG.tissue_presets

export const SUBTYPE_STEPS = STEP_CATALOG.subtype_steps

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
