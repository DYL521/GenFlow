'use client'
import { useEffect, useState, useRef, useCallback } from 'react'

// ── Derive WS base from current page origin so it works behind nginx without config ─
const WS_BASE = process.env.NEXT_PUBLIC_WS_URL
  ?? (typeof window !== 'undefined'
      ? window.location.origin.replace(/^http/, 'ws')
      : 'ws://localhost:8000')

// HTTP base for the raw `fetch` calls below. Empty string = same origin (works
// behind nginx); when the API lives on a different host (split-origin dev,
// separate API domain) NEXT_PUBLIC_API_URL prepends it. Mirrors lib/api.ts.
const HTTP_BASE = process.env.NEXT_PUBLIC_API_URL ?? ''

// ── Frame types (server → client) ────────────────────────────────────────────
// Progress events come on channel `progress:{pid}`.
export interface StepEvent {
  type?: 'progress' | undefined  // backward-compat: older frames omit `type`
  project_id: string
  step: number
  step_name: string
  status: 'pending' | 'running' | 'done' | 'failed' | 'cancelled'
  progress_pct: number
  message: string
  timestamp: string
}

// Log batches come on channel `logs:{pid}:{step}`.
export interface LogLine {
  ts: number           // unix seconds, fractional
  stream: 'stdout' | 'stderr'
  text: string
}

export interface LogFrame {
  type: 'log'
  v: number
  project_id: string
  step: number
  lines: LogLine[]
}

// ── Ring buffer limits ───────────────────────────────────────────────────────
// Chosen so a step printing 50KB/sec for an hour can run without crashing
// the browser. See architecture doc.
const MAX_LINES_PER_STEP = 5000
const MAX_BYTES_PER_STEP = 2 * 1024 * 1024

interface PerStepLog {
  lines: LogLine[]
  bytes: number
  droppedFromHead: number       // count of lines we dropped from the top
  fileOffset: number            // server byte offset we've consumed up to (for tail-on-reconnect)
}

function appendLines(prev: PerStepLog, more: LogLine[]): PerStepLog {
  if (more.length === 0) return prev
  const lines = prev.lines.concat(more)
  let bytes = prev.bytes + more.reduce((n, l) => n + l.text.length + 1, 0)
  let droppedFromHead = prev.droppedFromHead
  // Trim from the head until both limits are satisfied.
  while (lines.length > MAX_LINES_PER_STEP || bytes > MAX_BYTES_PER_STEP) {
    const head = lines.shift()
    if (!head) break
    bytes -= head.text.length + 1
    droppedFromHead++
  }
  return { lines, bytes, droppedFromHead, fileOffset: prev.fileOffset }
}

// ── Reconnect tuning ─────────────────────────────────────────────────────────
const RECONNECT_INITIAL_MS = 500
const RECONNECT_MAX_MS = 10_000

export interface UseProgressReturn {
  steps: Record<number, StepEvent>
  logsByStep: Record<number, PerStepLog>
  connected: boolean
  /** Force-fetch missing log bytes for a step (e.g. on reconnect or first view). */
  ensureLogLoaded: (step: number) => Promise<void>
  /**
   * Drop cached logs. Call when re-running a step (or the whole pipeline) so
   * stale lines from the previous attempt don't bleed into the new run.
   * Also resets the byte offset for tail-on-reconnect so the next fetch
   * doesn't try to resume from an obsolete position.
   *   clearLogs()      → wipe everything
   *   clearLogs(6)     → wipe step 6 only
   */
  clearLogs: (step?: number) => void
  /**
   * Re-hydrate step statuses from the server's step_cache. Call after triggering
   * a re-run so downstream steps that the server just marked `stale` flip back to
   * "not run" (grey) instead of lingering green — WS sends no frames for stale
   * steps, so without this the track keeps showing the previous run's `done`.
   * Live-running steps are preserved (WS is fresher than the snapshot for those).
   */
  refresh: () => Promise<void>
}

export function useProgress(projectId: string): UseProgressReturn {
  const [steps, setSteps] = useState<Record<number, StepEvent>>({})
  const [logsByStep, setLogsByStep] = useState<Record<number, PerStepLog>>({})
  const [connected, setConnected] = useState(false)

  // Hydrate from the project's persisted step_cache on mount so the UI
  // reflects past runs (failed / done / stale) the moment the user lands.
  // Without this the page sat on empty stepEvents → fell back to the mock
  // "Step 1 queued ~95min" placeholder and FailureCard never rendered.
  // WS frames overlay on top, providing live updates while the pipeline
  // is actually running.
  const hydrate = useCallback(async (force = false) => {
    if (!projectId) return
    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null
    if (!token) return
    try {
      const r = await fetch(`${HTTP_BASE}/api/projects/${projectId}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (!r.ok) return
      const d = await r.json()
      if (!d || !Array.isArray(d.step_cache)) return
      const seeded: Record<number, StepEvent> = {}
      for (const c of d.step_cache as Array<{
        step: number; name: string; status: string; error_message?: string
      }>) {
        // step_cache.status is the union of pending/ready/running/done/
        // failed/skipped/stale. WS StepEvent only knows the first four
        // (+cancelled). Collapse intermediate states to 'pending' for UI;
        // stale → 'pending' too so PipelineTrack greys it out properly.
        const uiStatus: StepEvent['status'] = (
          c.status === 'done' || c.status === 'failed' || c.status === 'running'
            ? c.status
            : 'pending'
        )
        seeded[c.step] = {
          type: 'progress',
          project_id: projectId,
          step: c.step,
          step_name: c.name,
          status: uiStatus,
          progress_pct: c.status === 'done' ? 100 : 0,
          message: c.error_message || '',
          timestamp: new Date().toISOString(),
        }
      }
      setSteps(prev => {
        // Mount seed: only if we have nothing yet (never clobber live WS state).
        if (!force) return Object.keys(prev).length === 0 ? seeded : prev
        // Forced refresh (post re-run): adopt the fresh cache status for every
        // step so downstream `stale` → 'pending' (grey) takes effect, but keep
        // any step that is live-running locally (WS is fresher for those).
        const merged: Record<number, StepEvent> = { ...seeded }
        for (const k of Object.keys(prev)) {
          const n = Number(k)
          if (prev[n]?.status === 'running') merged[n] = prev[n]
        }
        return merged
      })
    } catch {
      /* ignore */
    }
  }, [projectId])

  // Hydrate from the project's persisted step_cache on mount so the UI reflects
  // past runs (failed / done / stale) the moment the user lands. WS frames
  // overlay on top with live updates while the pipeline is actually running.
  useEffect(() => { void hydrate(false) }, [hydrate])

  // Refs survive across reconnects so we can resume the byte offset.
  const offsetsRef = useRef<Record<number, number>>({})
  const wsRef = useRef<WebSocket | null>(null)
  const reconnectAttemptsRef = useRef(0)
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const closedByUserRef = useRef(false)

  const writeFrame = useCallback((raw: string) => {
    let msg: unknown
    try { msg = JSON.parse(raw) } catch { return }
    if (!msg || typeof msg !== 'object') return
    const m = msg as Record<string, unknown>

    if (m.type === 'log' && typeof m.step === 'number' && Array.isArray(m.lines)) {
      const step = m.step
      const lines = m.lines as LogLine[]
      setLogsByStep(prev => {
        const cur = prev[step] ?? { lines: [], bytes: 0, droppedFromHead: 0, fileOffset: offsetsRef.current[step] ?? 0 }
        return { ...prev, [step]: appendLines(cur, lines) }
      })
      return
    }

    // Anything else (no `type`, or type==='connected'/'progress') is a step status event.
    if (m.type === 'connected') return
    if (typeof m.step === 'number') {
      setSteps(prev => ({ ...prev, [m.step as number]: msg as StepEvent }))
    }
  }, [])

  // Tail-on-reconnect / first-view fetch.
  const ensureLogLoaded = useCallback(async (step: number) => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null
    if (!token) return
    const fromOffset = offsetsRef.current[step] ?? 0
    try {
      const resp = await fetch(
        `${HTTP_BASE}/api/projects/${projectId}/steps/${step}/log?from_offset=${fromOffset}${fromOffset === 0 ? '&tail=200000' : ''}`,
        { headers: { Authorization: `Bearer ${token}` } },
      )
      if (!resp.ok) return
      const data = await resp.json() as { offset: number, size: number, text: string }
      offsetsRef.current[step] = data.offset
      if (!data.text) return
      // Parse text into LogLine entries: each non-empty line is one.
      // The server-side format is "<iso> [O|E] <text>\n".
      const parsed: LogLine[] = data.text.split('\n').filter(Boolean).map(l => {
        const m = /^([\d\-T:.Z+]+)\s+\[([OE])\]\s(.*)$/.exec(l)
        if (m) {
          return {
            ts: Date.parse(m[1]) / 1000,
            stream: m[2] === 'E' ? 'stderr' : 'stdout',
            text: m[3],
          }
        }
        return { ts: Date.now() / 1000, stream: 'stdout', text: l }
      })
      setLogsByStep(prev => {
        const cur = prev[step] ?? { lines: [], bytes: 0, droppedFromHead: 0, fileOffset: 0 }
        const next = appendLines(cur, parsed)
        next.fileOffset = data.offset
        return { ...prev, [step]: next }
      })
    } catch { /* network blip — next reconnect will retry */ }
  }, [projectId])

  // ── WS lifecycle with auto-reconnect ──
  useEffect(() => {
    if (!projectId) return
    closedByUserRef.current = false

    const connect = () => {
      const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null
      if (!token) return
      const ws = new WebSocket(
        `${WS_BASE}/ws/projects/${projectId}/progress?token=${encodeURIComponent(token)}`,
      )
      wsRef.current = ws

      ws.onopen = () => {
        setConnected(true)
        reconnectAttemptsRef.current = 0
        // Tail every step whose status is currently "running" — we may
        // have missed lines while disconnected. Cheap when nothing's
        // running (server returns empty).
        const running = Object.values(steps).filter(s => s.status === 'running')
        running.forEach(s => { ensureLogLoaded(s.step) })
      }

      ws.onmessage = e => writeFrame(e.data as string)

      ws.onclose = () => {
        setConnected(false)
        if (closedByUserRef.current) return
        // Exponential backoff capped at RECONNECT_MAX_MS.
        const attempt = reconnectAttemptsRef.current++
        const delay = Math.min(RECONNECT_MAX_MS, RECONNECT_INITIAL_MS * Math.pow(2, attempt))
        reconnectTimerRef.current = setTimeout(connect, delay)
      }

      ws.onerror = () => {
        // onclose will follow and handle reconnection.
      }
    }

    connect()

    return () => {
      closedByUserRef.current = true
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current)
      wsRef.current?.close()
    }
    // We intentionally exclude `steps` from deps — including it would
    // tear down the WS on every status update. The `steps` reference
    // inside `onopen` is captured by closure and only used for the
    // best-effort tail; staleness is harmless there.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, writeFrame, ensureLogLoaded])

  const clearLogs = useCallback((step?: number) => {
    if (step === undefined) {
      offsetsRef.current = {}
      setLogsByStep({})
    } else {
      offsetsRef.current[step] = 0
      setLogsByStep(prev => {
        if (!(step in prev)) return prev
        const next = { ...prev }
        delete next[step]
        return next
      })
    }
  }, [])

  return { steps, logsByStep, connected, ensureLogLoaded, clearLogs, refresh: () => hydrate(true) }
}
