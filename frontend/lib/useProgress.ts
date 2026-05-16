'use client'
import { useEffect, useState, useRef } from 'react'

// Derive WS base from current page origin so it works behind nginx without config
const WS_BASE = process.env.NEXT_PUBLIC_WS_URL
  ?? (typeof window !== 'undefined'
      ? window.location.origin.replace(/^http/, 'ws')
      : 'ws://localhost:8000')

export interface StepEvent {
  project_id: string
  step: number
  step_name: string
  status: 'pending' | 'running' | 'done' | 'failed'
  progress_pct: number
  message: string
  timestamp: string
}

export function useProgress(projectId: string) {
  const [steps, setSteps] = useState<Record<number, StepEvent>>({})
  const [logs, setLogs] = useState<string[]>([])
  const [connected, setConnected] = useState(false)
  const wsRef = useRef<WebSocket | null>(null)

  useEffect(() => {
    if (!projectId) return
    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null
    if (!token) return
    const ws = new WebSocket(`${WS_BASE}/ws/projects/${projectId}/progress?token=${encodeURIComponent(token)}`)
    wsRef.current = ws

    ws.onopen  = () => setConnected(true)
    ws.onclose = () => setConnected(false)
    ws.onmessage = e => {
      try {
        const msg = JSON.parse(e.data) as StepEvent & { type?: string }
        if (msg.type === 'connected') return
        setSteps(prev => ({ ...prev, [msg.step]: msg }))
        setLogs(prev => [
          ...prev,
          `[${msg.timestamp.slice(11, 19)}] Step ${msg.step} ${msg.step_name}: ${msg.message}`
        ].slice(-200))
      } catch { /* ignore malformed */ }
    }
    return () => ws.close()
  }, [projectId])

  return { steps, logs, connected }
}
