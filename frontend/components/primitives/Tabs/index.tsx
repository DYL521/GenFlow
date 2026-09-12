'use client'
import type { ReactNode } from 'react'
import styles from './styles.module.css'

export interface TabItem {
  value: string
  label: ReactNode
  disabled?: boolean
}

interface Props {
  value: string
  onChange: (v: string) => void
  items: TabItem[]
  variant?: 'underline' | 'pills'
  className?: string
}

export function Tabs({ value, onChange, items, variant = 'underline', className }: Props) {
  const cls = [styles.wrap, styles[variant], className].filter(Boolean).join(' ')
  return (
    <div className={cls} role="tablist">
      {items.map((it) => (
        <button
          key={it.value}
          type="button"
          role="tab"
          aria-selected={it.value === value}
          tabIndex={it.value === value ? 0 : -1}
          disabled={it.disabled}
          className={styles.tab}
          onClick={() => onChange(it.value)}
          onKeyDown={e => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
            e.preventDefault()
            const enabled = items.filter(item => !item.disabled)
            const index = enabled.findIndex(item => item.value === it.value)
            const next = e.key === 'Home' ? 0 : e.key === 'End' ? enabled.length - 1 :
              (index + (e.key === 'ArrowRight' ? 1 : -1) + enabled.length) % enabled.length
            onChange(enabled[next].value)
            const buttons = e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')
            buttons?.[next]?.focus()
          }}
        >
          {it.label}
        </button>
      ))}
    </div>
  )
}
