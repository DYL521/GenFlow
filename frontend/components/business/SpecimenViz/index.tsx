'use client'
import { useMemo } from 'react'
import styles from './styles.module.css'

interface Cell {
  x: number
  y: number
  cluster: 'j' | 'm' | 'i' | 'a' | 'c'
  visible: boolean
}

function seed(n: number): Cell[] {
  // Deterministic spread so SSR/CSR match.
  const cells: Cell[] = []
  const clusters: Cell['cluster'][] = ['j', 'm', 'i', 'a', 'c']
  for (let i = 0; i < n; i++) {
    const phi = (i / n) * Math.PI * 2 * 1.618
    const r = 0.5 + Math.sin(i * 0.7) * 0.35
    cells.push({
      x: 50 + Math.cos(phi) * r * 30,
      y: 50 + Math.sin(phi) * r * 30,
      cluster: clusters[i % clusters.length],
      visible: true,
    })
  }
  return cells
}

interface Props {
  progress: number // 0..1
  label?: string
}

export function SpecimenViz({ progress, label }: Props) {
  const cells = useMemo(() => seed(60), [])
  const visible = Math.max(8, Math.floor(cells.length * progress))
  return (
    <div className={styles.wrap}>
      <div className={styles.dish} aria-hidden />
      <div className={styles.cells} aria-hidden>
        {cells.map((c, i) => {
          const on = i < visible
          return (
            <span
              key={i}
              className={`${styles.cell} ${styles[c.cluster]}`}
              style={{
                left: `${c.x}%`,
                top: `${c.y}%`,
                opacity: on ? 0.85 : 0.0,
                transform: on ? 'scale(1)' : 'scale(0.4)',
              }}
            />
          )
        })}
      </div>
      {label && <div className={styles.label}>{label}</div>}
    </div>
  )
}
