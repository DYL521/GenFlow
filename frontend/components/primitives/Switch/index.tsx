'use client'
import type { ReactNode } from 'react'
import styles from './styles.module.css'

interface Props {
  checked: boolean
  onChange: (v: boolean) => void
  label?: ReactNode
  size?: 'sm' | 'md'
  disabled?: boolean
  ariaLabel?: string
}

export function Switch({ checked, onChange, label, size = 'md', disabled, ariaLabel }: Props) {
  const cls = [
    styles.wrap,
    checked && styles.checked,
    size === 'sm' && styles.small,
    disabled && styles.disabled,
  ]
    .filter(Boolean)
    .join(' ')
  return (
    <label className={cls}>
      <input
        type="checkbox"
        className={styles.input}
        checked={checked}
        onChange={(e) => !disabled && onChange(e.target.checked)}
        disabled={disabled}
        aria-label={ariaLabel}
      />
      <span className={styles.track}>
        <span className={styles.thumb} />
      </span>
      {label && <span className={styles.label}>{label}</span>}
    </label>
  )
}
