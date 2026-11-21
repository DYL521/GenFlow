import { buildDefaults, type ParamValues } from './mock/pipeline'
import type { DraftSample } from './mock/samples'

export type ProjectDraft = {
  name: string; description: string; samples: DraftSample[]
  projectId: string | null; params: ParamValues; learnMode: boolean; savedAt?: string
  tissuePreset?: string
}

// Scope browser drafts to the signed-in account, never to a shared global key.
export function draftKey(kind: string): string { return prefix() + kind }

function prefix(): string {
  const token = localStorage.getItem('token')
  if (!token) throw new Error('Not signed in')
  const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
  const payload = JSON.parse(atob(part.padEnd(Math.ceil(part.length / 4) * 4, '=')))
  if (typeof payload.sub !== 'string' || !payload.sub) throw new Error('Missing account')
  return `gf.draft.v1.${encodeURIComponent(payload.sub)}.`
}

export function loadDraft(projectId?: string): ProjectDraft | null {
  try {
    const raw = localStorage.getItem(prefix() + (projectId || 'current'))
    if (!raw) return null
    const draft = JSON.parse(raw) as ProjectDraft
    if (typeof draft.name !== 'string' || !Array.isArray(draft.samples) ||
      !draft.params || typeof draft.params !== 'object' ||
      (projectId && draft.projectId !== projectId)) return null
    const defaults = buildDefaults()
    return { ...draft, params: Object.fromEntries(Object.entries(defaults).map(([step, values]) =>
      [step, { ...values, ...draft.params[step] }])), samples: draft.samples.map(s => ({
        ...s, status: s.status === 'uploading' ? 'error' : s.status,
      })) }
  } catch { return null }
}

export function saveDraft(draft: ProjectDraft): string {
  const savedAt = new Date().toISOString()
  const json = JSON.stringify({ ...draft, savedAt })
  const key = prefix()
  if (draft.projectId) localStorage.setItem(key + draft.projectId, json)
  localStorage.setItem(key + 'current', json)
  return savedAt
}

export function clearDraft(projectId: string): void {
  const key = prefix()
  localStorage.removeItem(key + projectId)
  if (loadDraft()?.projectId === projectId) localStorage.removeItem(key + 'current')
}
