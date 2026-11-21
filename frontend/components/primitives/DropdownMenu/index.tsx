'use client'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import styles from './styles.module.css'

export interface MenuItem {
  key: string
  label: ReactNode
  onClick?: () => void
  danger?: boolean
  divider?: boolean
  disabled?: boolean
}

interface Props {
  trigger: ReactNode
  items: MenuItem[]
  placement?: 'bottom-start' | 'bottom-end'
  className?: string
}

export function DropdownMenu({ trigger, items, placement = 'bottom-end', className }: Props) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDoc = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onEsc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onEsc)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onEsc)
    }
  }, [open])

  const placementCls = placement === 'bottom-end' ? styles.placement_bottom_end : styles.placement_bottom_start

  return (
    <div ref={wrapRef} className={[styles.wrap, className].filter(Boolean).join(' ')}>
      <span onClick={() => setOpen((o) => !o)}>{trigger}</span>
      {open && (
        <div className={`${styles.menu} ${placementCls}`} role="menu">
          {items.map((it) =>
            it.divider ? (
              <div key={it.key} className={styles.divider} role="separator" />
            ) : (
              <button
                key={it.key}
                type="button"
                role="menuitem"
                disabled={it.disabled}
                className={`${styles.item} ${it.danger ? styles.danger : ''}`}
                onClick={() => {
                  it.onClick?.()
                  setOpen(false)
                }}
              >
                {it.label}
              </button>
            )
          )}
        </div>
      )}
    </div>
  )
}
