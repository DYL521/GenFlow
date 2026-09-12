// Terminal-transition notice for a watched pipeline run. Pure so it can be
// unit-tested without the Notification API. The progress page keeps polling
// while backgrounded, so this fires a desktop notification when a run the user
// left running reaches a terminal state.
// ponytail: browser Notification only — delivers while the progress tab stays
// open; "closed the laptop" delivery would need server push (email/web-push).

export type RunStatus = 'idle' | 'running' | 'completed' | 'failed' | 'stale' | 'partial' | 'awaiting_review'

const TERMINAL: Partial<Record<RunStatus, { zh: string; en: string }>> = {
  completed: { zh: '分析已完成 ✅', en: 'Analysis complete ✅' },
  failed: { zh: '分析失败 ❌', en: 'Analysis failed ❌' },
  awaiting_review: { zh: '等待注释审核 🔬', en: 'Awaiting annotation review 🔬' },
}

/**
 * Title for a desktop notification, or null when no notice should fire.
 * Only a genuine running → terminal transition qualifies — so navigating onto
 * an already-finished run (prev === null) never produces a false ping.
 */
export function terminalNotice(prev: RunStatus | null, next: RunStatus, lang: 'zh' | 'en'): string | null {
  if (prev !== 'running') return null
  return TERMINAL[next]?.[lang] ?? null
}
