'use client'
import { useMemo } from 'react'

function rng(seed: number) {
  let s = seed || 1
  return () => {
    s = (s * 9301 + 49297) % 233280
    return s / 233280
  }
}

export function hashSeed(str: string): number {
  let h = 0
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) % 233280
  return h || 1
}

const STAINS = [
  'var(--stain-jade)', 'var(--stain-magenta)', 'var(--stain-coral)',
  'var(--stain-indigo)', 'var(--stain-amber)', 'var(--stain-jade-2)',
  'var(--stain-magenta)', 'var(--stain-indigo)',
]

interface Props {
  seed?: number
  clusters?: number
  dotCount?: number
}

/** Decorative, seeded UMAP-style scatter — fills its container. Not real coordinates. */
export function MiniUmap({ seed = 1, clusters = 6, dotCount = 120 }: Props) {
  const groups = useMemo(() => {
    const r = rng(seed * 131 + 7)
    const cs = Array.from({ length: clusters }, (_, i) => ({
      cx: 18 + r() * 64,
      cy: 18 + r() * 64,
      rad: 7 + r() * 9,
      color: STAINS[i % STAINS.length],
    }))
    const per = Math.max(4, Math.floor(dotCount / clusters))
    const pts: { x: number; y: number; r: number; c: string }[] = []
    cs.forEach((g) => {
      for (let i = 0; i < per; i++) {
        const a = r() * Math.PI * 2
        const d = Math.sqrt(r()) * g.rad
        pts.push({ x: g.cx + Math.cos(a) * d, y: g.cy + Math.sin(a) * d, r: 0.7 + r() * 0.7, c: g.color })
      }
    })
    return pts
  }, [seed, clusters, dotCount])

  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="xMidYMid meet" style={{ width: '100%', height: '100%', display: 'block' }} aria-hidden>
      {groups.map((p, i) => (
        <circle key={i} cx={p.x} cy={p.y} r={p.r} fill={p.c} opacity={0.7} />
      ))}
    </svg>
  )
}
