'use client'
import { useMemo } from 'react'

function rng(seed: number) {
  let s = seed
  return () => {
    s = (s * 9301 + 49297) % 233280
    return s / 233280
  }
}

const TYPES = ['Hepatocyte', 'LSEC', 'EC', 'Macrophage', 'T cell', 'B cell', 'pDC', 'Mast', 'Mesenchyme']
const MARKERS = ['ALB', 'CLEC4G', 'PECAM1', 'CD68', 'CD3D', 'MS4A1', 'LILRA4', 'TPSAB1', 'COL1A1']

export function MarkerDotPlot() {
  const data = useMemo(() => {
    const r = rng(431)
    return TYPES.map((_, i) =>
      MARKERS.map((__, j) => {
        const dist = Math.abs(i - j)
        const expr = Math.max(0, 1 - dist * 0.3 + (r() - 0.5) * 0.2)
        const pct = Math.max(0.05, expr + (r() - 0.5) * 0.15)
        return { expr, pct }
      })
    )
  }, [])

  const W = 480, H = 280, padL = 90, padT = 30, padR = 20, padB = 50
  const cw = (W - padL - padR) / MARKERS.length
  const rh = (H - padT - padB) / TYPES.length

  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ display: 'block' }}>
      {TYPES.map((t, i) => (
        <text key={t} x={padL - 8} y={padT + rh * (i + 0.5) + 4} textAnchor="end"
          fontFamily="var(--ff-sans)" fontSize="11" fill="var(--ink-mid)">{t}</text>
      ))}
      {MARKERS.map((m, j) => (
        <text key={m} x={padL + cw * (j + 0.5)} y={H - padB + 14}
          transform={`rotate(-40 ${padL + cw * (j + 0.5)} ${H - padB + 14})`}
          fontFamily="var(--ff-mono)" fontSize="10" fill="var(--ink-mid)" textAnchor="end">{m}</text>
      ))}
      {data.map((row, i) => row.map((d, j) => (
        <circle key={`${i}-${j}`} cx={padL + cw * (j + 0.5)} cy={padT + rh * (i + 0.5)}
          r={1 + d.pct * 8} fill="var(--primary)" opacity={d.expr} />
      )))}
    </svg>
  )
}
