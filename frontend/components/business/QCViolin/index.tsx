'use client'
import { useEffect, useMemo, useRef } from 'react'
import { useT } from '@/lib/i18n'
import { keptFraction, type QCDist } from '@/lib/mock/qc'
import styles from './styles.module.css'

interface Props {
  dist: QCDist
  lower: number
  upper: number
  onChange: (next: [number, number]) => void
  title: string
  subtitle?: string
  readOnly?: boolean
}

// Plot geometry (fixed aspect — width:100% scales uniformly so dots stay round).
const W = 168
const H = 224
const padL = 38
const padTop = 14
const padBottom = 18
const plotW = W - padL - 12
const plotH = H - padTop - padBottom
const cx = padL + plotW / 2

function rng(seed: number) {
  let s = seed || 1
  return () => {
    s = (s * 9301 + 49297) % 233280
    return s / 233280
  }
}

function fmtTick(v: number, unit?: string): string {
  if (v >= 1000) return `${(v / 1000).toFixed(1)}k${unit ?? ''}`
  return `${Math.round(v)}${unit ?? ''}`
}

export function QCViolin({ dist, lower, upper, onChange, title, subtitle, readOnly }: Props) {
  const t = useT()
  const svgRef = useRef<SVGSVGElement>(null)
  const dragRef = useRef<'min' | 'max' | null>(null)
  const min = dist.min
  const max = dist.max
  const kept = keptFraction(dist, lower, upper)
  const step = dist.unit === '%' ? 0.5 : max > 20000 ? 500 : 50

  const y = (v: number) => padTop + (1 - (v - min) / (max - min)) * plotH

  // Density silhouette
  const { silhouette, maxVal } = useMemo(() => {
    const N = 30
    const counts = new Array(N).fill(0)
    for (const v of dist.values) {
      if (v < min || v > max) continue
      let i = Math.floor(((v - min) / (max - min)) * N)
      if (i >= N) i = N - 1
      counts[i]++
    }
    // light smoothing
    const sm = counts.map((_, i) => {
      const a = counts[i - 1] ?? 0
      const b = counts[i]
      const c = counts[i + 1] ?? 0
      return (a + 2 * b + c) / 4
    })
    return { silhouette: sm, maxVal: Math.max(...sm, 1) }
  }, [dist, min, max])

  const path = useMemo(() => {
    const xFromDensity = (d: number) => (d / maxVal) * (plotW * 0.42)
    const pts = silhouette.length
    const yStep = plotH / (pts - 1)
    let r = ''
    let l = ''
    silhouette.forEach((d, i) => {
      const py = padTop + plotH - i * yStep
      const dx = xFromDensity(d)
      r += `${i === 0 ? 'M' : 'L'}${(cx + dx).toFixed(1)},${py.toFixed(1)} `
      l = `L${(cx - dx).toFixed(1)},${py.toFixed(1)} ` + l
    })
    return `${r}${l}Z`
  }, [silhouette, maxVal])

  const dots = useMemo(() => {
    const xFromDensity = (d: number) => (d / maxVal) * (plotW * 0.42)
    const r = rng(dist.values.length + 7)
    return dist.values
      .filter((_, i) => i % 8 === 0)
      .map((v) => {
        const bin = Math.min(silhouette.length - 1, Math.max(0, Math.floor(((v - min) / (max - min)) * silhouette.length)))
        const spread = xFromDensity(silhouette[bin]) * 1.5
        return { v, dx: (r() - 0.5) * spread }
      })
      .filter((d) => d.v >= min && d.v <= max)
  }, [dist, silhouette, maxVal, min, max])

  // Threshold dragging
  useEffect(() => {
    if (readOnly) return
    const onMove = (e: MouseEvent | TouchEvent) => {
      if (!dragRef.current || !svgRef.current) return
      const rect = svgRef.current.getBoundingClientRect()
      const clientY = ('touches' in e ? e.touches[0].clientY : e.clientY) - rect.top
      const svgY = (clientY / rect.height) * H
      const frac = 1 - (svgY - padTop) / plotH
      const val = min + Math.max(0, Math.min(1, frac)) * (max - min)
      const snapped = Math.round(val / step) * step
      if (dragRef.current === 'min') onChange([Math.min(snapped, upper - step), upper])
      else onChange([lower, Math.max(snapped, lower + step)])
    }
    const onUp = () => { dragRef.current = null }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('touchmove', onMove)
    window.addEventListener('mouseup', onUp)
    window.addEventListener('touchend', onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('touchmove', onMove)
      window.removeEventListener('mouseup', onUp)
      window.removeEventListener('touchend', onUp)
    }
  }, [readOnly, lower, upper, min, max, step, onChange])

  const ticks = Array.from({ length: 5 }, (_, i) => min + (max - min) * (i / 4))

  return (
    <div className={styles.card}>
      <div className={styles.head}>
        <div style={{ minWidth: 0 }}>
          <h3 className={styles.title}>{title}{dist.unit && ` (${dist.unit})`}</h3>
          {subtitle && <div style={{ fontSize: 'var(--t-11)', color: 'var(--ink-dim)', marginTop: 2 }}>{subtitle}</div>}
        </div>
        <span className={styles.kept}>{t('qc.kept_rate')}: {(kept * 100).toFixed(1)}%</span>
      </div>

      <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} width="100%" style={{ display: 'block', userSelect: 'none', touchAction: 'none' }}>
        {/* y-axis ticks */}
        {ticks.map((v, i) => (
          <g key={i}>
            <line x1={padL - 4} x2={padL} y1={y(v)} y2={y(v)} stroke="var(--ink-dim)" strokeWidth="0.5" />
            <text x={padL - 6} y={y(v) + 3} fontSize="8" fontFamily="var(--ff-mono)" fill="var(--ink-dim)" textAnchor="end">
              {fmtTick(v, dist.unit)}
            </text>
          </g>
        ))}
        <line x1={padL} y1={padTop} x2={padL} y2={H - padBottom} stroke="var(--ink-dim)" strokeWidth="0.5" />

        {/* fail-shaded zones */}
        {!readOnly && (
          <>
            <rect x={padL} y={padTop} width={plotW} height={Math.max(0, y(upper) - padTop)} fill="var(--stain-rose)" opacity="0.06" />
            <rect x={padL} y={y(lower)} width={plotW} height={Math.max(0, (H - padBottom) - y(lower))} fill="var(--stain-rose)" opacity="0.06" />
          </>
        )}

        {/* violin */}
        <path d={path} fill="var(--primary-soft)" stroke="var(--primary)" strokeWidth="0.7" strokeOpacity="0.4" />

        {/* scatter */}
        {dots.map((d, i) => {
          const ok = readOnly || (d.v >= lower && d.v <= upper)
          return <circle key={i} cx={cx + d.dx} cy={y(d.v)} r="0.9" fill={ok ? 'var(--primary)' : 'var(--stain-rose)'} opacity={ok ? 0.5 : 0.7} />
        })}

        {/* threshold lines */}
        {!readOnly && (
          <>
            <ThreshLine y={y(upper)} value={upper} unit={dist.unit} which="max" onDown={() => { dragRef.current = 'max' }} />
            <ThreshLine y={y(lower)} value={lower} unit={dist.unit} which="min" onDown={() => { dragRef.current = 'min' }} />
          </>
        )}
      </svg>

      <div className={styles.caption}>
        {dist.values.length.toLocaleString()} cells
      </div>
    </div>
  )
}

function ThreshLine({ y, value, unit, which, onDown }: { y: number; value: number; unit?: string; which: 'min' | 'max'; onDown: () => void }) {
  const color = which === 'min' ? 'var(--stain-indigo)' : 'var(--stain-amber)'
  const down = (e: React.MouseEvent | React.TouchEvent) => { e.preventDefault(); onDown() }
  return (
    <g style={{ cursor: 'ns-resize' }} onMouseDown={down} onTouchStart={down}>
      <line x1={padL} y1={y} x2={W - 12} y2={y} stroke={color} strokeWidth="1.4" strokeDasharray="4 3" />
      <circle cx={padL} cy={y} r="4.5" fill={color} />
      <g transform={`translate(${W - 14}, ${y})`}>
        <rect x={-44} y={-9} width={44} height={18} rx={4} fill={color} />
        <text x={-22} y={3.5} fontSize="9" fontFamily="var(--ff-mono)" fontWeight="700" fill="#fff" textAnchor="middle">
          {value >= 1000 ? `${(value / 1000).toFixed(1)}k` : value}{unit}
        </text>
      </g>
    </g>
  )
}
