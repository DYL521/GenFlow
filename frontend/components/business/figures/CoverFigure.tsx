'use client'
import { useMemo } from 'react'

function rng(seed: number) {
  let s = seed
  return () => {
    s = (s * 9301 + 49297) % 233280
    return s / 233280
  }
}

const STAINS = [
  'var(--stain-jade)', 'var(--stain-magenta)', 'var(--stain-amber)',
  'var(--stain-indigo)', 'var(--stain-coral)',
]

export function CoverFigure() {
  const cells = useMemo(() => {
    const r = rng(12345)
    return Array.from({ length: 240 }, () => ({
      x: 30 + r() * 1140,
      y: 30 + r() * 240,
      rad: 1.2 + r() * 3,
      color: STAINS[Math.floor(r() * STAINS.length)],
      alpha: 0.4 + r() * 0.5,
      delay: r() * 2,
      dur: 3 + Math.floor(r() * 3),
    }))
  }, [])
  const lines = useMemo(() => {
    const r = rng(54321)
    return Array.from({ length: 30 }, () => ({
      x1: 30 + r() * 1140, y1: 30 + r() * 240,
      x2: 30 + r() * 1140, y2: 30 + r() * 240,
    }))
  }, [])

  return (
    <svg viewBox="0 0 1200 300" width="100%" style={{ display: 'block', maxHeight: 280 }}>
      <defs>
        <radialGradient id="cv-jade" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="var(--stain-jade)" stopOpacity="0.35" />
          <stop offset="100%" stopColor="var(--stain-jade)" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="cv-mag" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="var(--stain-magenta)" stopOpacity="0.32" />
          <stop offset="100%" stopColor="var(--stain-magenta)" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="cv-amb" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="var(--stain-amber)" stopOpacity="0.3" />
          <stop offset="100%" stopColor="var(--stain-amber)" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse cx="240" cy="150" rx="220" ry="180" fill="url(#cv-jade)" />
      <ellipse cx="620" cy="160" rx="240" ry="200" fill="url(#cv-mag)" />
      <ellipse cx="960" cy="140" rx="220" ry="180" fill="url(#cv-amb)" />
      <g opacity="0.25">
        {lines.map((l, i) => (
          <line key={i} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} stroke="var(--ink-dim)" strokeWidth="0.4" />
        ))}
      </g>
      {cells.map((c, i) => (
        <circle key={i} cx={c.x} cy={c.y} r={c.rad} fill={c.color} opacity={c.alpha} />
      ))}
    </svg>
  )
}
