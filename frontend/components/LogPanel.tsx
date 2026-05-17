'use client'
import { useEffect, useRef, useState, useMemo, useCallback } from 'react'
import { DownloadOutlined, CopyOutlined, CaretDownOutlined } from '@ant-design/icons'
import { Button, Tooltip, message } from 'antd'
import type { LogLine } from '@/lib/useProgress'

interface Props {
  projectId: string
  step: number
  status: 'pending' | 'ready' | 'running' | 'done' | 'failed' | 'cancelled' | 'skipped' | string
  lines: LogLine[]
  droppedFromHead: number
  /** Caller's chance to refetch tail (e.g. on user-driven manual refresh). */
  onRefresh?: () => void
}

const ERROR_RE   = /\b(ERROR|FATAL|Error in |Error:)/i
const WARN_RE    = /\b(WARN|WARNING|Warning)/i
const INFO_RE    = /\b(\[INFO\]|==>|>>>|INFO:)/i

function lineColor(l: LogLine): string {
  if (l.stream === 'stderr' || ERROR_RE.test(l.text)) return '#ff7875'
  if (WARN_RE.test(l.text))  return '#ffc53d'
  if (INFO_RE.test(l.text))  return '#4fc3f7'
  return 'rgba(230,237,235,0.92)'
}

function fmtTime(ts: number): string {
  const d = new Date(ts * 1000)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  const ss = String(d.getSeconds()).padStart(2, '0')
  return `${hh}:${mm}:${ss}`
}

function bytesOf(lines: LogLine[]): number {
  let n = 0; for (const l of lines) n += l.text.length + 1; return n
}

export default function LogPanel({ projectId, step, status, lines, droppedFromHead }: Props) {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const [follow, setFollow] = useState(true)
  // Lines arrived while user has scrolled away from bottom.
  const [pendingCount, setPendingCount] = useState(0)
  // Track lines length when follow was last on so we know how many are "new".
  const lastSeenCountRef = useRef(lines.length)

  const totalBytes = useMemo(() => bytesOf(lines), [lines])

  // Auto-scroll on new lines if follow is on.
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    if (follow) {
      el.scrollTop = el.scrollHeight
      lastSeenCountRef.current = lines.length
      if (pendingCount !== 0) setPendingCount(0)
    } else {
      // Count lines that arrived since last sync.
      setPendingCount(Math.max(0, lines.length - lastSeenCountRef.current))
    }
    // We don't want `pendingCount` in deps — it would cause an extra render loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines.length, follow])

  // Detect user-initiated scroll to disable follow.
  const onScroll = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    // 30px slop — accommodates rendering jitter.
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 30
    if (atBottom && !follow) {
      setFollow(true)
      lastSeenCountRef.current = lines.length
      setPendingCount(0)
    } else if (!atBottom && follow) {
      setFollow(false)
      lastSeenCountRef.current = lines.length
    }
  }, [follow, lines.length])

  const resumeFollow = useCallback(() => {
    setFollow(true)
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
    lastSeenCountRef.current = lines.length
    setPendingCount(0)
  }, [lines.length])

  const copyVisible = useCallback(async () => {
    try {
      const text = lines.map(l => `${fmtTime(l.ts)} ${l.text}`).join('\n')
      await navigator.clipboard.writeText(text)
      message.success(`已复制 ${lines.length} 行`)
    } catch {
      message.error('复制失败')
    }
  }, [lines])

  const downloadFull = useCallback(async () => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null
    if (!token) return
    try {
      const resp = await fetch(
        `/api/projects/${projectId}/steps/${step}/log?download=1`,
        { headers: { Authorization: `Bearer ${token}` } },
      )
      if (!resp.ok) { message.error('日志下载失败'); return }
      const blob = await resp.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `step${String(step).padStart(2, '0')}_log.log`
      document.body.appendChild(a); a.click(); a.remove()
      URL.revokeObjectURL(url)
    } catch {
      message.error('日志下载失败')
    }
  }, [projectId, step])

  const isRunning = status === 'running'
  const isFailed  = status === 'failed'

  return (
    <div style={{
      border: `1px solid ${isFailed ? '#5c1a1a' : 'var(--border)'}`,
      borderRadius: 8,
      overflow: 'hidden',
      background: '#0a0e0d',
      position: 'relative',
    }}>
      {/* Header */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: 12,
        padding: '8px 12px', borderBottom: '1px solid var(--border)',
        background: 'rgba(255,255,255,0.02)', fontSize: 12,
      }}>
        <Tooltip title={follow ? '跟随尾部中（向上滚动即暂停）' : '已暂停（滚到底部恢复）'}>
          <span style={{
            width: 8, height: 8, borderRadius: '50%',
            background: follow ? '#00cfaa' : 'var(--text-dim)',
            boxShadow: follow ? '0 0 6px #00cfaa' : 'none',
            transition: 'background 0.2s',
          }} />
        </Tooltip>
        <span style={{ color: 'var(--text-dim)' }}>
          {lines.length} 行 · {(totalBytes / 1024).toFixed(1)} KB
          {droppedFromHead > 0 && (
            <span style={{ marginLeft: 8, color: '#ffc53d' }}>
              · 已滚出 {droppedFromHead} 行
            </span>
          )}
        </span>
        <div style={{ flex: 1 }} />
        <Button size="small" icon={<CopyOutlined />} onClick={copyVisible}
          style={{ background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-dim)' }}>
          复制
        </Button>
        <Button size="small" icon={<DownloadOutlined />} onClick={downloadFull}
          style={{ background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-dim)' }}>
          下载完整日志
        </Button>
      </div>

      {/* Log lines */}
      <div
        ref={scrollRef}
        onScroll={onScroll}
        style={{
          maxHeight: isRunning ? 420 : 260,
          minHeight: 120,
          overflowY: 'auto',
          fontFamily: 'ui-monospace, "JetBrains Mono", "Fira Code", Menlo, Consolas, monospace',
          fontSize: 12,
          lineHeight: '18px',
          padding: '8px 12px',
        }}
      >
        {droppedFromHead > 0 && (
          <div style={{
            color: 'var(--text-dim)', fontStyle: 'italic',
            padding: '2px 0', borderBottom: '1px dashed var(--border)', marginBottom: 4,
          }}>
            ⋯ 已滚出顶部 {droppedFromHead} 行，<a onClick={downloadFull}
              style={{ color: '#4fc3f7', cursor: 'pointer' }}>下载完整日志</a>查看
          </div>
        )}
        {lines.length === 0 && (
          <div style={{ color: 'var(--text-dim)', fontStyle: 'italic', padding: '12px 0' }}>
            {isRunning ? '等待第一行输出…' : status === 'pending' || status === 'ready'
              ? '尚未运行' : '无日志'}
          </div>
        )}
        {lines.map((l, i) => (
          <div key={i} style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all', color: lineColor(l) }}>
            <span style={{ color: 'rgba(255,255,255,0.25)', marginRight: 8 }}>{fmtTime(l.ts)}</span>
            {l.text}
          </div>
        ))}
        {isRunning && (
          <div style={{ color: '#00cfaa', opacity: 0.6, animation: 'logblink 1s steps(2) infinite' }}>▎</div>
        )}
      </div>

      {/* "Resume follow" pill */}
      {!follow && pendingCount > 0 && (
        <div style={{
          position: 'absolute', bottom: 12, right: 16,
          background: 'rgba(0,207,170,0.92)', color: '#030d0a',
          padding: '6px 12px', borderRadius: 20, fontSize: 12, fontWeight: 600,
          cursor: 'pointer', boxShadow: '0 4px 12px rgba(0,0,0,0.4)',
          display: 'flex', alignItems: 'center', gap: 6,
        }} onClick={resumeFollow}>
          <CaretDownOutlined /> {pendingCount} 行新内容
        </div>
      )}

      <style>{`
        @keyframes logblink { 50% { opacity: 0; } }
      `}</style>
    </div>
  )
}
