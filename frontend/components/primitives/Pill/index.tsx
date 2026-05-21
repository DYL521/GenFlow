import type { ReactNode } from 'react'
import styles from './styles.module.css'

export type PillTone = 'jade' | 'magenta' | 'coral' | 'amber' | 'indigo' | 'rose' | 'neutral'

interface Props {
  tone?: PillTone
  soft?: boolean
  dot?: boolean
  children: ReactNode
  className?: string
}

export function Pill({ tone = 'neutral', soft = false, dot = false, children, className }: Props) {
  const cls = [styles.pill, styles[`tone_${tone}`], soft && styles.soft, className].filter(Boolean).join(' ')
  return (
    <span className={cls}>
      {dot && <span className={styles.dot} aria-hidden />}
      {children}
    </span>
  )
}
