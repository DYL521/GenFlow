'use client'
import { useId, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { useDialogFocus } from '../useDialogFocus'
import styles from './styles.module.css'

interface Props {
  open: boolean
  onClose: () => void
  title?: ReactNode
  size?: 'sm' | 'md' | 'lg' | 'xl' | 'compare'
  footer?: ReactNode
  children: ReactNode
  closeOnOverlay?: boolean
  mobileFullscreen?: boolean
}

export function Modal({ open, onClose, title, size = 'md', footer, children, mobileFullscreen = false, closeOnOverlay = true }: Props) {
  const dialogRef = useDialogFocus(open, onClose)
  const titleId = useId()

  if (!open || typeof window === 'undefined') return null

  return createPortal(
    <div
      className={styles.overlay}
      data-fullscreen={mobileFullscreen || undefined}
      onClick={(e) => {
        if (closeOnOverlay && e.target === e.currentTarget) onClose()
      }}
      ref={dialogRef}
      tabIndex={-1}
      aria-labelledby={title ? titleId : undefined}
      aria-label={title ? undefined : 'Dialog'}
      role="dialog"
      aria-modal="true"
    >
      <div className={`${styles.modal} ${styles[`s_${size}`]}`}>
        {title && (
          <div className={styles.header}>
            {title && <h2 id={titleId} className={styles.title}>{title}</h2>}
            <button type="button" className={styles.close} onClick={onClose} aria-label="Close">
              <X size={16} />
            </button>
          </div>
        )}
        <div className={styles.body}>{children}</div>
        {footer && <div className={styles.footer}>{footer}</div>}
      </div>
    </div>,
    document.body
  )
}
