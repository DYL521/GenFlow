'use client'
import styles from './styles.module.css'

type SingleProps = {
  min: number
  max: number
  step?: number
  value: number
  onChange: (v: number) => void
  dual?: false
  showValues?: boolean
  ariaLabel?: string
}
type DualProps = {
  min: number
  max: number
  step?: number
  value: [number, number]
  onChange: (v: [number, number]) => void
  dual: true
  showValues?: boolean
  ariaLabel?: string
}
export type Props = SingleProps | DualProps

export function Slider(props: Props) {
  const { min, max, step = 1, showValues = true } = props
  const span = max - min
  if (props.dual) {
    const [a, b] = props.value
    const lo = Math.min(a, b)
    const hi = Math.max(a, b)
    return (
      <div className={`${styles.wrap} ${styles.dual}`}>
        <div className={styles.track}>
          <div className={styles.rail} />
          <div
            className={styles.fill}
            style={{ left: `${((lo - min) / span) * 100}%`, right: `${100 - ((hi - min) / span) * 100}%` }}
          />
          <input
            type="range"
            className={styles.input}
            min={min}
            max={max}
            step={step}
            value={a}
            aria-label={props.ariaLabel}
            onChange={(e) => {
              const v = Number(e.target.value)
              props.onChange([Math.min(v, b), b])
            }}
          />
          <input
            type="range"
            className={styles.input}
            min={min}
            max={max}
            step={step}
            value={b}
            aria-label={props.ariaLabel}
            onChange={(e) => {
              const v = Number(e.target.value)
              props.onChange([a, Math.max(v, a)])
            }}
          />
        </div>
        {showValues && (
          <div className={styles.values}>
            <span>{lo}</span>
            <span>{hi}</span>
          </div>
        )}
      </div>
    )
  }
  const pct = ((props.value - min) / span) * 100
  return (
    <div className={styles.wrap}>
      <div className={styles.track}>
        <div className={styles.rail} />
        <div className={styles.fill} style={{ left: 0, right: `${100 - pct}%` }} />
        <input
          type="range"
          className={styles.input}
          min={min}
          max={max}
          step={step}
          value={props.value}
          aria-label={props.ariaLabel}
          onChange={(e) => props.onChange(Number(e.target.value))}
        />
      </div>
      {showValues && (
        <div className={styles.values}>
          <span>{min}</span>
          <span>{props.value}</span>
          <span>{max}</span>
        </div>
      )}
    </div>
  )
}
