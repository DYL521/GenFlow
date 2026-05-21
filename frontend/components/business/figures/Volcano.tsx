'use client'
import { useMemo } from 'react'

function rng(seed: number) {
  let s = seed
  return () => {
    s = (s * 9301 + 49297) % 233280
    return s / 233280
  }
}

export function Volcano({ height = 280 }: { height?: number }) {
  const points = useMemo(() => {
    const r = rng(7)
    return Array.from({ length: 320 }, () => {
      const lfc = (r() - 0.5) * 6
      const sig = -Math.log10(Math.max(1e-6, r() * 0.3 + Math.abs(lfc) < 1 ? 0.5 : 0.01))
      return { lfc, sig }
    })
  }, [])
  const x = (v: number) => ((v + 4) / 8) * 100
  const y = (v: number) => 100 - Math.min(100, (v / 6) * 100)
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="xMidYMid meet" style={{ width: '100%', height }}>
      <line x1={x(-1)} y1="0" x2={x(-1)} y2="100" stroke="var(--ink-faint)" strokeWidth="0.2" strokeDasharray="1 1" />
      <line x1={x(1)} y1="0" x2={x(1)} y2="100" stroke="var(--ink-faint)" strokeWidth="0.2" strokeDasharray="1 1" />
      <line x1="0" y1={y(1.3)} x2="100" y2={y(1.3)} stroke="var(--ink-faint)" strokeWidth="0.2" strokeDasharray="1 1" />
      {points.map((p, i) => {
        const sig = p.sig > 1.3
        const up = p.lfc > 1
        const down = p.lfc < -1
        const fill = sig && up ? 'var(--stain-rose)' : sig && down ? 'var(--stain-jade)' : 'var(--ink-faint)'
        return <circle key={i} cx={x(p.lfc)} cy={y(p.sig)} r="0.6" fill={fill} opacity={0.75} />
      })}
    </svg>
  )
}
