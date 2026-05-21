import type { HTMLAttributes, ElementType } from 'react'
import styles from './styles.module.css'

interface Props extends HTMLAttributes<HTMLElement> {
  as?: ElementType
  padded?: boolean
  tight?: boolean
  bordered?: boolean
  elevation?: 0 | 1 | 2 | 3
}

export function Card({
  as: As = 'div',
  padded = true,
  tight = false,
  bordered = true,
  elevation = 1,
  className,
  children,
  ...rest
}: Props) {
  const cls = [
    styles.card,
    padded && !tight && styles.padded,
    tight && styles.tight,
    !bordered && styles.noBorder,
    elevation > 0 && styles[`e${elevation}`],
    className,
  ]
    .filter(Boolean)
    .join(' ')
  return (
    <As className={cls} {...rest}>
      {children}
    </As>
  )
}
