'use client'
import { useMemo } from 'react'

const NODES = ['T cell', 'B cell', 'Mono', 'NK', 'DC', 'Endo', 'Macro', 'Plasma']

function rng(seed: number) {
  let s = seed
  return () => {
    s = (s * 9301 + 49297) % 233280
    return s / 233280
  }
}

export function Chord({ height = 320 }: { height?: number }) {
  const N = NODES.length
  const r = useMemo(() => rng(3), [])
  const edges = useMemo(() => {
    const out: { a: number; b: number; w: number }[] = []
    for (let i = 0; i < N; i++) {
      for (let j = i + 1; j < N; j++) {
        const w = r()
        if (w > 0.45) out.push({ a: i, b: j, w })
      }
    }
    return out
  }, [r, N])
  const radius = 38
  const positions = useMemo(
    () =>
      NODES.map((_, i) => {
        const angle = (i / N) * Math.PI * 2 - Math.PI / 2
        return { x: 50 + Math.cos(angle) * radius, y: 50 + Math.sin(angle) * radius }
      }),
    [N, radius]
  )
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="xMidYMid meet" style={{ width: '100%', height }}>
      <circle cx="50" cy="50" r={radius} fill="none" stroke="var(--border)" strokeWidth="0.2" strokeDasharray="0.5 0.5" />
      {edges.map((e, i) => {
        const p1 = positions[e.a]
        const p2 = positions[e.b]
        const colors = ['var(--stain-jade)', 'var(--stain-magenta)', 'var(--stain-coral)', 'var(--stain-amber)', 'var(--stain-indigo)']
        return (
          <path
            key={i}
            d={`M ${p1.x} ${p1.y} Q 50 50 ${p2.x} ${p2.y}`}
            fill="none"
            stroke={colors[i % colors.length]}
            strokeWidth={e.w * 1.6}
            opacity={0.6}
          />
        )
      })}
      {positions.map((p, i) => (
        <g key={i}>
          <circle cx={p.x} cy={p.y} r="2.2" fill="var(--surface)" stroke="var(--ink)" strokeWidth="0.4" />
          <text
            x={p.x}
            y={p.y - 4}
            textAnchor="middle"
            fontSize="2.6"
            fontFamily="var(--ff-mono)"
            fill="var(--ink)"
          >
            {NODES[i]}
          </text>
        </g>
      ))}
    </svg>
  )
}
