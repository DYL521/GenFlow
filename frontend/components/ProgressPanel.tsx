'use client'
import { useEffect, useRef } from 'react'
import type { StepEvent } from '@/lib/useProgress'

const STEP_DEFS = [
  { num: 1,  name: '数据解析',       phase: '基础处理',    tag: 'core' },
  { num: 2,  name: '质量控制',       phase: '基础处理',    tag: 'core' },
  { num: 3,  name: '标准化',         phase: '基础处理',    tag: 'core' },
  { num: 4,  name: '批次矫正',       phase: '基础处理',    tag: 'core' },
  { num: 5,  name: '降维 & 聚类',   phase: '基础处理',    tag: 'core' },
  { num: 6,  name: '细胞类型注释',   phase: '基础处理',    tag: 'core' },
  { num: 7,  name: '细胞通讯分析',   phase: '比较分析',    tag: 'comp' },
  { num: 8,  name: 'EC-Mac 富集',   phase: '比较分析',    tag: 'comp' },
  { num: 9,  name: 'EC 亚群分析',   phase: '亚群精细分析', tag: 'sub'  },
  { num: 10, name: 'LSEC 亚群分析', phase: '亚群精细分析', tag: 'sub'  },
  { num: 11, name: 'Mac 亚群分析',  phase: '亚群精细分析', tag: 'sub'  },
  { num: 12, name: '报告生成',       phase: '报告输出',    tag: 'out'  },
]

const TAG_COLORS: Record<string, { bg: string; text: string }> = {
  core: { bg: 'rgba(77,136,255,0.15)',  text: '#4d88ff' },
  comp: { bg: 'rgba(245,166,35,0.15)',  text: '#f5a623' },
  sub:  { bg: 'rgba(168,85,247,0.15)', text: '#a855f7' },
  out:  { bg: 'rgba(0,207,170,0.15)',   text: '#00cfaa' },
}

interface Props {
  steps: Record<number, StepEvent>
  logs: string[]
}

function StatusIcon({ status }: { status?: string }) {
  if (status === 'done')   return <span style={{ color: '#00cfaa', fontSize: 16 }}>✓</span>
  if (status === 'failed') return <span style={{ color: '#ff4f6d', fontSize: 16 }}>✗</span>
  if (status === 'running') return (
    <span style={{ color: '#4d88ff', fontSize: 16, display: 'inline-block',
                   animation: 'spin 1s linear infinite' }}>↻</span>
  )
  return <span style={{ color: 'var(--text-dim)', fontSize: 16, opacity: 0.4 }}>○</span>
}

export default function ProgressPanel({ steps, logs }: Props) {
  const logRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight
  }, [logs])

  const seen = new Set<string>()
  const phases = STEP_DEFS.map(s => s.phase).filter(p => { if (seen.has(p)) return false; seen.add(p); return true })

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 380px', gap: 24,
                  height: 'calc(100vh - 220px)' }}>
      {/* Step list */}
      <div style={{ overflowY: 'auto' }}>
        {phases.map(phase => {
          const phaseSteps = STEP_DEFS.filter(s => s.phase === phase)
          const tc = TAG_COLORS[phaseSteps[0].tag]
          return (
            <div key={phase} style={{ marginBottom: 24 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: tc.text, marginBottom: 10,
                            textTransform: 'uppercase', letterSpacing: '1px' }}>
                {phase}
              </div>
              {phaseSteps.map(s => {
                const ev = steps[s.num]
                const status = ev?.status ?? 'pending'
                return (
                  <div key={s.num} style={{
                    display: 'flex', alignItems: 'center', gap: 14,
                    padding: '13px 16px',
                    background: 'var(--bg-card)',
                    border: '1px solid var(--border)',
                    borderLeft: status === 'running' ? '3px solid #4d88ff' : '3px solid transparent',
                    borderRadius: 8, marginBottom: 8,
                  }}>
                    <StatusIcon status={status} />
                    <span style={{ flex: 1, fontSize: 14 }}>{s.num}. {s.name}</span>
                    <span style={{ fontSize: 10, padding: '2px 8px', borderRadius: 8,
                                   background: tc.bg, color: tc.text }}>{s.tag}</span>
                    {status === 'running' && (ev?.progress_pct ?? 0) > 0 && (
                      <span style={{ fontSize: 12, color: '#4d88ff', minWidth: 36, textAlign: 'right' }}>
                        {ev.progress_pct}%
                      </span>
                    )}
                    {status === 'done' && (
                      <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>完成</span>
                    )}
                  </div>
                )
              })}
            </div>
          )
        })}
      </div>

      {/* Log panel */}
      <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border)',
                    borderRadius: 12, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
        <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--border)',
                      fontSize: 13, fontWeight: 600, color: 'var(--text-mid)' }}>实时日志</div>
        <div ref={logRef} style={{ flex: 1, overflowY: 'auto', padding: '12px 16px',
                                   fontFamily: 'monospace', fontSize: 12 }}>
          {logs.length === 0 ? (
            <span style={{ color: 'var(--text-dim)' }}>等待分析启动...</span>
          ) : logs.map((l, i) => (
            <div key={i} style={{ color: '#9aaec8', marginBottom: 4, lineHeight: 1.5,
                                  wordBreak: 'break-all' }}>{l}</div>
          ))}
        </div>
      </div>
    </div>
  )
}
