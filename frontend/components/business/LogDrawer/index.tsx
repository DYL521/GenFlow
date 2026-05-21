'use client'
import { useEffect, useRef } from 'react'
import type { LogLine } from '@/lib/useProgress'
import styles from './styles.module.css'

interface Props {
  step: number
  lines: LogLine[]
  droppedFromHead?: number
}

export function LogDrawer({ step, lines, droppedFromHead = 0 }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight
  }, [lines])
  return (
    <div className={styles.wrap}>
      <div className={styles.head}>
        <span className={styles.title}>step {step} · live log</span>
        {droppedFromHead > 0 && (
          <span className={styles.title} style={{ color: 'var(--ink-faint)' }}>
            {droppedFromHead} earlier lines trimmed
          </span>
        )}
      </div>
      <div ref={ref} className={styles.viewer}>
        {lines.length === 0 ? (
          <span className={styles.dim}>—</span>
        ) : (
          lines.map((l, i) => (
            <span key={i} className={`${styles.line} ${l.stream === 'stderr' ? styles.err : ''}`}>
              {l.text}
            </span>
          ))
        )}
      </div>
    </div>
  )
}
