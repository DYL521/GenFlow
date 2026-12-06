// Draft auto-save planner for the /new page. Pushes the editable config
// (sample→group assignments + per-step params) to the backend as the user
// edits, so a draft survives a device switch (localStorage covers same-device).
//
// Kept pure and separate from the page so the diffing rules are unit-tested:
//  - draft grouping keeps ALL uploaded samples, INCLUDING `exclude` — unlike
//    the launch payload, which trims to active. Dropping excluded samples from
//    a draft would delete their server-side registration (and oss_prefix link).
//  - only genuinely-changed grouping / steps are written, against a baseline
//    seeded from the server at load, so reopening a project writes nothing and
//    a locally-ahead draft syncs up on first edit.
import type { ParamValues } from '@/lib/pipeline-steps'
import { toBackendStepParams, fromBackendStepParams } from '@/lib/pipeline-param-map'
import type { Grouping } from '@/lib/api'

export type DraftGroup = 'control' | 'disease' | 'exclude'
export type DraftSampleLite = { id: string; name: string; group?: DraftGroup | null; donorId?: string; batch?: string }

const GROUPS = [
  { name: 'control', color: '#34a78a' },
  { name: 'disease', color: '#d98a3a' },
]

export function draftGrouping(samples: DraftSampleLite[]): Grouping {
  return {
    groups: GROUPS,
    samples: samples.map((s) => ({
      sample_id: s.id,
      name: s.name,
      group: s.group ?? 'control',
      ...(s.donorId?.trim() ? { donor_id: s.donorId.trim() } : {}),
      ...(s.batch?.trim() ? { batch: s.batch.trim() } : {}),
    })),
    control_group: 'control',
    disease_group: 'disease',
  }
}

// Order-independent signature of the group + donor + batch assignments — the grouping
// content the user edits here (names/colors/control-disease are fixed).
function groupingSig(samples: DraftSampleLite[]): string {
  return JSON.stringify(
    samples
      .map((s) => [s.id, s.group ?? 'control', s.donorId?.trim() ?? '', s.batch?.trim() ?? ''])
      .sort((a, b) => a[0].localeCompare(b[0]))
  )
}

function perStepJson(backend: Record<string, Record<string, unknown>>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [num, p] of Object.entries(backend)) out[num] = JSON.stringify(p)
  return out
}

export type SyncBaseline = { grouping: string; steps: Record<string, string> }

// Baseline = what the server already holds, computed from a loaded project.
// `serverGroup` may be "" (upload registers samples ungrouped) — normalize to
// control so it matches how the page restores group state.
export function serverBaseline(
  serverSamples: Array<{ sample_id: string; name?: string; group?: string; donor_id?: string | null; batch?: string | null }>,
  stepCache: { step: number; params: Record<string, unknown> }[],
): SyncBaseline {
  const norm = (g?: string): DraftGroup => (g === 'disease' ? 'disease' : g === 'exclude' ? 'exclude' : 'control')
  const samples = serverSamples.map((s) => ({
    id: s.sample_id,
    name: s.name ?? s.sample_id,
    group: norm(s.group),
    donorId: s.donor_id ?? '',
    batch: s.batch ?? '',
  }))
  return {
    grouping: groupingSig(samples),
    steps: perStepJson(toBackendStepParams(fromBackendStepParams(stepCache))),
  }
}

export type DraftSyncPlan = {
  grouping?: Grouping
  steps: Array<{ num: number; params: Record<string, unknown> }>
  next: SyncBaseline
}

/**
 * Diff current editable state against the baseline and return the minimal set
 * of writes plus the baseline to adopt once they succeed. `next` always carries
 * the full current state so partial diffs never drift.
 */
export function planDraftSync(samples: DraftSampleLite[], params: ParamValues, baseline: SyncBaseline): DraftSyncPlan {
  const gSig = groupingSig(samples)
  const backend = toBackendStepParams(params)
  const nextSteps = perStepJson(backend)
  const steps: DraftSyncPlan['steps'] = []
  for (const [num, js] of Object.entries(nextSteps)) {
    if (js !== baseline.steps[num]) steps.push({ num: Number(num), params: backend[num] })
  }
  return {
    grouping: gSig !== baseline.grouping ? draftGrouping(samples) : undefined,
    steps,
    next: { grouping: gSig, steps: nextSteps },
  }
}
