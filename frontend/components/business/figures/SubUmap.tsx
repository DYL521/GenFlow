'use client'
import { useMemo } from 'react'

function rng(seed: number) {
  let s = seed
  return () => {
    s = (s * 9301 + 49297) % 233280
    return s / 233280
  }
}

const COLORS = ['var(--primary)', 'var(--stain-magenta)', 'var(--stain-amber)', 'var(--stain-indigo)']

export function SubUmap({ seed = 1 }: { seed?: number }) {
  const data = useMemo(() => {
    const r = rng(seed * 100)
    const groups = [
      { cx: 50, cy: 50, c: COLORS[0] },
      { cx: 120, cy: 60, c: COLORS[1] },
      { cx: 75, cy: 130, c: COLORS[2] },
      { cx: 140, cy: 130, c: COLORS[3] },
    ]
    const pts: { x: number; y: number; c: string }[] = []
    groups.forEach((g) => {
      for (let i = 0; i < 40; i++) {
        const a = r() * Math.PI * 2
        const d = Math.sqrt(r()) * 22
        pts.push({ x: g.cx + Math.cos(a) * d, y: g.cy + Math.sin(a) * d, c: g.c })
      }
    })
    return pts
  }, [seed])
  return (
    <svg viewBox="0 0 200 180" width="100%" style={{ display: 'block' }}>
      {data.map((p, i) => (
        <circle key={i} cx={p.x} cy={p.y} r="1.6" fill={p.c} opacity="0.8" />
      ))}
    </svg>
  )
}
