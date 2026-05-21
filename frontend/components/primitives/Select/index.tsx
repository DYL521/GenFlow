'use client'
import { useEffect, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import styles from './styles.module.css'

export interface Option<V extends string | number = string> {
  value: V
  label: string
  disabled?: boolean
}

interface Props<V extends string | number = string> {
  value: V | undefined
  onChange: (v: V) => void
  options: Option<V>[]
  placeholder?: string
  className?: string
  ariaLabel?: string
}

export function Select<V extends string | number = string>({
  value,
  onChange,
  options,
  placeholder,
  className,
  ariaLabel,
}: Props<V>) {
  const [open, setOpen] = useState(false)
  const [activeIdx, setActiveIdx] = useState(0)
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDoc = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [open])

  useEffect(() => {
    if (open) {
      const idx = options.findIndex((o) => o.value === value)
      setActiveIdx(idx >= 0 ? idx : 0)
    }
  }, [open, options, value])

  const current = options.find((o) => o.value === value)

  const onKey = (e: React.KeyboardEvent) => {
    if (!open) {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') {
        e.preventDefault()
        setOpen(true)
      }
      return
    }
    if (e.key === 'Escape') { setOpen(false); return }
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIdx((i) => Math.min(options.length - 1, i + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIdx((i) => Math.max(0, i - 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const opt = options[activeIdx]
      if (opt && !opt.disabled) { onChange(opt.value); setOpen(false) }
    }
  }

  return (
    <div ref={wrapRef} className={[styles.wrap, className].filter(Boolean).join(' ')}>
      <button
        type="button"
        className={styles.trigger}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onKey}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
      >
        <span className={current ? undefined : styles.placeholder}>
          {current?.label ?? placeholder ?? ''}
        </span>
        <ChevronDown size={14} className={styles.chevron} />
      </button>
      {open && (
        <ul className={styles.menu} role="listbox">
          {options.map((o, i) => (
            <li
              key={String(o.value)}
              role="option"
              data-active={i === activeIdx}
              aria-selected={o.value === value}
              aria-disabled={o.disabled}
              className={styles.opt}
              onMouseEnter={() => setActiveIdx(i)}
              onClick={() => {
                if (o.disabled) return
                onChange(o.value)
                setOpen(false)
              }}
            >
              {o.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
