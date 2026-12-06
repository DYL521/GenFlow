'use client'
import { useRef, useState, type ReactNode } from 'react'
import styles from './styles.module.css'

interface Props {
  content: ReactNode
  placement?: 'top' | 'bottom'
  delay?: number
  children: ReactNode
}

export function Tooltip({ content, placement = 'top', delay = 200, children }: Props) {
  const [open, setOpen] = useState(false)
  const timerRef = useRef<number | null>(null)
  const show = () => {
    if (timerRef.current) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => setOpen(true), delay)
  }
  const hide = () => {
    if (timerRef.current) window.clearTimeout(timerRef.current)
    setOpen(false)
  }
  return (
    <span className={styles.wrap} onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide}>
      {children}
      {open && (
        <span role="tooltip" className={`${styles.bubble} ${styles[placement]}`}>
          {content}
        </span>
      )}
    </span>
  )
}
