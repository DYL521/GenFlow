import styles from './styles.module.css'

export function SpecimenBg() {
  return (
    <div className={styles.bg} aria-hidden>
      <div className={`${styles.blob} ${styles.b1}`} />
      <div className={`${styles.blob} ${styles.b2}`} />
      <div className={`${styles.blob} ${styles.b3}`} />
    </div>
  )
}
