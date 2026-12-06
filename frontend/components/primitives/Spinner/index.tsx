import styles from './styles.module.css'

export function Spinner({ size = 16 }: { size?: number }) {
  return <span className={styles.spin} style={{ width: size, height: size }} role="status" aria-label="loading" />
}
