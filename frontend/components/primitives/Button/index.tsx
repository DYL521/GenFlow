'use client'
import { forwardRef, type ReactNode, type ButtonHTMLAttributes, type AnchorHTMLAttributes } from 'react'
import styles from './styles.module.css'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'outline' | 'danger'
export type ButtonSize = 'sm' | 'md' | 'lg' | 'xl'

interface BaseProps {
  variant?: ButtonVariant
  size?: ButtonSize
  leading?: ReactNode
  trailing?: ReactNode
  block?: boolean
  loading?: boolean
}

type ButtonProps = BaseProps & ButtonHTMLAttributes<HTMLButtonElement> & {
  href?: undefined
}
type LinkProps = BaseProps & AnchorHTMLAttributes<HTMLAnchorElement> & {
  href: string
}
export type Props = ButtonProps | LinkProps

export const Button = forwardRef<HTMLButtonElement | HTMLAnchorElement, Props>(function Button(
  { variant = 'primary', size = 'md', leading, trailing, block, loading, children, className, ...rest },
  ref
) {
  const cls = [styles.btn, styles[`v_${variant}`], styles[`s_${size}`], block && styles.full, className]
    .filter(Boolean)
    .join(' ')

  if ('href' in rest && rest.href !== undefined) {
    return (
      <a ref={ref as React.Ref<HTMLAnchorElement>} className={cls} {...(rest as AnchorHTMLAttributes<HTMLAnchorElement>)}>
        {leading}
        {children}
        {trailing}
      </a>
    )
  }
  const btnProps = rest as ButtonHTMLAttributes<HTMLButtonElement>
  return (
    <button
      ref={ref as React.Ref<HTMLButtonElement>}
      className={cls}
      type={btnProps.type ?? 'button'}
      {...btnProps}
      disabled={btnProps.disabled || loading}
      aria-busy={loading || undefined}
    >
      {leading}
      {loading ? <span aria-label="loading">…</span> : children}
      {trailing}
    </button>
  )
})
