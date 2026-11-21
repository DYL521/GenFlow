'use client'
import { forwardRef, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react'
import styles from './styles.module.css'

interface CommonProps {
  label?: ReactNode
  hint?: ReactNode
  error?: string
  prefix?: ReactNode
  suffix?: ReactNode
  mono?: boolean
  size?: 'md' | 'lg'
}

type Props = CommonProps & Omit<InputHTMLAttributes<HTMLInputElement>, 'size'>

export const Input = forwardRef<HTMLInputElement, Props>(function Input(
  { label, hint, error, prefix, suffix, mono, size = 'md', className, ...rest },
  ref
) {
  const shellCls = [styles.shell, error && styles.error, size === 'lg' && styles.large].filter(Boolean).join(' ')
  return (
    <label className={[styles.wrap, className].filter(Boolean).join(' ')}>
      {label && <span className={styles.label}>{label}</span>}
      <span className={shellCls}>
        {prefix && <span className={`${styles.affix} ${styles.prefix}`}>{prefix}</span>}
        <input
          ref={ref}
          className={[styles.input, mono && styles.mono].filter(Boolean).join(' ')}
          {...rest}
        />
        {suffix && <span className={`${styles.affix} ${styles.suffix}`}>{suffix}</span>}
      </span>
      {(error || hint) && (
        <span className={[styles.hint, error && styles.hintError].filter(Boolean).join(' ')}>
          {error || hint}
        </span>
      )}
    </label>
  )
})

type TextareaProps = Omit<CommonProps, 'prefix' | 'suffix'> & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'size'>

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { label, hint, error, mono, className, ...rest },
  ref
) {
  const shellCls = [styles.shell, styles.shellTextarea, error && styles.error].filter(Boolean).join(' ')
  return (
    <label className={[styles.wrap, className].filter(Boolean).join(' ')}>
      {label && <span className={styles.label}>{label}</span>}
      <span className={shellCls}>
        <textarea
          ref={ref}
          className={[styles.input, mono && styles.mono].filter(Boolean).join(' ')}
          {...rest}
        />
      </span>
      {(error || hint) && (
        <span className={[styles.hint, error && styles.hintError].filter(Boolean).join(' ')}>
          {error || hint}
        </span>
      )}
    </label>
  )
})
