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
          disabled={it.disabled}
          className={styles.tab}
          onClick={() => onChange(it.value)}
        >
          {it.label}
        </button>
      ))}
    </div>
  )
}
