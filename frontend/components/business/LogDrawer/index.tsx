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
  // `__PROGRESS__ {...}` lines are the R→backend progress protocol carried on
  // stdout, not human-facing output. Hide them so the live log reads as a clean
  // R console instead of a wall of JSON control frames.
  const shown = lines.filter((l) => !l.text.trimStart().startsWith('__PROGRESS__'))
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight
  }, [shown])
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
        {shown.length === 0 ? (
          <span className={styles.dim}>—</span>
        ) : (
          shown.map((l, i) => (
            <span key={i} className={`${styles.line} ${l.stream === 'stderr' ? styles.err : ''}`}>
              {l.text}
            </span>
          ))
        )}
      </div>
    </div>
  )
}
