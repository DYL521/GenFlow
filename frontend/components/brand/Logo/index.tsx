import styles from './styles.module.css'

interface Props {
  size?: number
  withWordmark?: boolean
}

export function Logo({ size = 24, withWordmark = true }: Props) {
  const dim = size + 14
  return (
    <div className={styles.wrap}>
      <span className={styles.mark} style={{ width: dim, height: dim }}>
        <svg viewBox="0 0 32 32" width={dim} height={dim} aria-hidden>
          <defs>
            <radialGradient id="gflogo" cx="35%" cy="35%" r="70%">
              <stop offset="0%" stopColor="var(--stain-jade)" />
              <stop offset="55%" stopColor="var(--stain-magenta)" stopOpacity="0.8" />
              <stop offset="100%" stopColor="var(--stain-indigo)" stopOpacity="0.85" />
            </radialGradient>
          </defs>
          <circle cx="16" cy="16" r="13" fill="url(#gflogo)" />
          <circle cx="16" cy="16" r="13" fill="none" stroke="var(--ink)" strokeOpacity="0.18" strokeWidth="0.8" />
          <circle cx="11" cy="13" r="1.6" fill="#fff" fillOpacity="0.85" />
          <circle cx="20" cy="12" r="1.1" fill="#fff" fillOpacity="0.7" />
          <circle cx="14" cy="20" r="1.3" fill="#fff" fillOpacity="0.8" />
          <circle cx="21" cy="20" r="0.9" fill="#fff" fillOpacity="0.6" />
        </svg>
      </span>
      {withWordmark && (
        <span className={styles.wordmark} style={{ fontSize: size * 0.85 }}>
          Gen<span className={styles.flow}>Flow</span>
        </span>
      )}
    </div>
  )
}
