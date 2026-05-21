'use client'
import { useMemo, useRef } from 'react'
import { useT } from '@/lib/i18n'
import { keptFraction, type QCDist } from '@/lib/mock/qc'
import styles from './styles.module.css'

interface Props {
  dist: QCDist
  lower: number
  upper: number
  onChange: (next: [number, number]) => void
  title: string
}

function bin(values: number[], buckets: number, min: number, max: number): number[] {
  const out = new Array(buckets).fill(0)
  const width = (max - min) / buckets
  for (const v of values) {
    if (v < min || v > max) continue
    let i = Math.floor((v - min) / width)
    if (i >= buckets) i = buckets - 1
    out[i]++
  }
  const peak = Math.max(...out, 1)
  return out.map((c) => c / peak)
}

export function QCViolin({ dist, lower, upper, onChange, title }: Props) {
  const t = useT()
  const bins = useMemo(() => bin(dist.values, 36, dist.min, dist.max), [dist])
  const kept = keptFraction(dist, lower, upper)
  const wrapRef = useRef<HTMLDivElement>(null)

  const positionFor = (v: number) => {
    const ratio = 1 - (v - dist.min) / (dist.max - dist.min)
    return ratio * 100
  }

  const onDrag = (which: 'lower' | 'upper') => (e: React.PointerEvent) => {
    e.preventDefault()
    const node = wrapRef.current
    if (!node) return
    const rect = node.getBoundingClientRect()
    const move = (ev: PointerEvent) => {
      const y = Math.min(rect.height, Math.max(0, ev.clientY - rect.top))
      const ratio = 1 - y / rect.height
      const val = dist.min + ratio * (dist.max - dist.min)
      if (which === 'lower') {
        onChange([Math.min(val, upper - 1), upper])
      } else {
        onChange([lower, Math.max(val, lower + 1)])
      }
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const violinPath = useMemo(() => {
    const n = bins.length
    const cx = 50
    const left: string[] = []
    const right: string[] = []
    bins.forEach((v, i) => {
      const y = (i / (n - 1)) * 100
      const w = v * 35
      left.push(`${cx - w},${100 - y}`)
      right.push(`${cx + w},${100 - y}`)
    })
    return `M ${left.join(' L ')} L ${right.reverse().join(' L ')} Z`
  }, [bins])

  return (
    <div className={styles.card}>
      <div className={styles.head}>
        <h3 className={styles.title}>{title}{dist.unit && ` (${dist.unit})`}</h3>
        <span className={styles.kept}>
          {t('qc.kept_rate')}: {(kept * 100).toFixed(1)}%
        </span>
      </div>
      <div className={styles.svgWrap} ref={wrapRef}>
        <svg className={styles.svg} viewBox="0 0 100 100" preserveAspectRatio="none">
          <path d={violinPath} fill="var(--stain-jade-soft)" stroke="var(--stain-jade)" strokeWidth="0.3" />
          {/* Kept band */}
          <rect
            x="0"
            y={positionFor(upper)}
            width="100"
            height={positionFor(lower) - positionFor(upper)}
            fill="var(--primary-soft)"
            opacity="0.4"
          />
        </svg>
        <div
          className={styles.handle}
          style={{ top: `${positionFor(upper)}%` }}
          onPointerDown={onDrag('upper')}
        >
          <span className={styles.label}>↑ {upper.toFixed(dist.unit === '%' ? 1 : 0)}</span>
        </div>
        <div
          className={styles.handle}
          style={{ top: `${positionFor(lower)}%` }}
          onPointerDown={onDrag('lower')}
        >
          <span className={styles.label}>↓ {lower.toFixed(dist.unit === '%' ? 1 : 0)}</span>
        </div>
      </div>
      <div className={styles.bottomLabels}>
        <span>{dist.max}{dist.unit}</span>
        <span>{dist.min}{dist.unit}</span>
      </div>
    </div>
  )
}
