'use client'
import { useId, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { useDialogFocus } from '../useDialogFocus'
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
  const dialogRef = useDialogFocus(open, onClose)
  const titleId = useId()

  if (!open || typeof window === 'undefined') return null

  return createPortal(
    <>
      <div className={styles.overlay} onClick={onClose} />
      <div
        className={`${styles.drawer} ${styles[side]}`}
        style={side === 'right' ? { width, maxWidth: '100vw' } : undefined}
        ref={dialogRef}
        tabIndex={-1}
        aria-labelledby={title ? titleId : undefined}
        aria-label={title ? undefined : 'Dialog'}
        role="dialog"
        aria-modal="true"
      >
        {title && (
          <div className={styles.header}>
            <h2 id={titleId} className={styles.title}>{title}</h2>
            <button type="button" className={styles.close} onClick={onClose} aria-label="Close">
              <X size={16} />
            </button>
          </div>
        )}
        <div className={styles.body}>{children}</div>
      </div>
    </>,
    document.body
  )
}
