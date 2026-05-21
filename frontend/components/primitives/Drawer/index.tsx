'use client'
import { useEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import styles from './styles.module.css'

interface Props {
  open: boolean
  onClose: () => void
  side?: 'right' | 'bottom'
  width?: number
  title?: ReactNode
  children: ReactNode
}

export function Drawer({ open, onClose, side = 'right', width = 420, title, children }: Props) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open || typeof window === 'undefined') return null

  return createPortal(
    <>
      <div className={styles.overlay} onClick={onClose} />
      <aside
        className={`${styles.drawer} ${styles[side]}`}
        style={side === 'right' ? { width } : undefined}
        role="dialog"
        aria-modal="true"
      >
        {title && (
          <div className={styles.header}>
            <h2 className={styles.title}>{title}</h2>
            <button type="button" className={styles.close} onClick={onClose} aria-label="Close">
              <X size={16} />
            </button>
          </div>
        )}
        <div className={styles.body}>{children}</div>
      </aside>
    </>,
    document.body
  )
}
