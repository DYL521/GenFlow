'use client'
import { Check } from 'lucide-react'
import { useLang } from '@/lib/i18n'
import { PIPELINE, PHASES, type Phase } from '@/lib/mock/pipeline'
import type { StepEvent } from '@/lib/useProgress'
import styles from './styles.module.css'

type Status = 'pending' | 'running' | 'done' | 'failed' | 'cancelled'

interface Props {
  stepEvents: Record<number, StepEvent>
  activeStep?: number
  onSelect?: (step: number) => void
}

export function PipelineTrack({ stepEvents, activeStep, onSelect }: Props) {
  const { lang } = useLang()
  return (
    <div className={styles.wrap}>
      <div className={styles.header}>
        <span className={styles.eyebrow}>{lang === 'zh' ? '流水线' : 'Pipeline'}</span>
        <span className={styles.spacer} />
        <div className={styles.legend}>
          {(Object.entries(PHASES) as [Phase, (typeof PHASES)[Phase]][]).map(([k, v]) => (
            <span key={k} className={styles.legendItem}>
              <span className={styles.legendDot} style={{ background: `var(--stain-${v.color})` }} />
              {v.label[lang]}
            </span>
          ))}
        </div>
      </div>

      <div className={styles.scroll}>
        <div className={styles.track} role="list">
          {PIPELINE.map((step, idx) => {
            const ev = stepEvents[step.num]
            const status: Status = (ev?.status as Status) ?? 'pending'
            const phase = PHASES[step.phase]
            const isActive = activeStep === step.num
            const pct = status === 'running' ? Math.round(ev?.progress_pct ?? 0) : null
            return (
              <button
                key={step.id}
                type="button"
                role="listitem"
                className={`${styles.node} ${isActive ? styles.active : ''}`}
                onClick={() => onSelect?.(step.num)}
                aria-label={step.name[lang]}
              >
                {idx < PIPELINE.length - 1 && (
                  <span
                    className={styles.connector}
                    style={{ background: status === 'done' ? 'var(--stain-jade)' : 'var(--hairline)' }}
                  />
                )}
                <span
                  className={`${styles.dot} ${styles[status]}`}
                  style={
                    status === 'running'
                      ? {
                          background: `var(--stain-${phase.color})`,
                          borderColor: `var(--stain-${phase.color})`,
                          boxShadow: `0 0 0 4px var(--stain-${phase.color}-soft)`,
                        }
                      : undefined
                  }
                >
                  {status === 'done' ? (
                    <Check size={14} color="#fff" />
                  ) : (
                    String(step.num).padStart(2, '0')
                  )}
                </span>
                <span
                  className={styles.label}
                  style={
                    status === 'running'
                      ? { color: `var(--stain-${phase.color})`, fontWeight: 700 }
                      : undefined
                  }
                >
                  {step.name[lang]}
                </span>
                {pct !== null && <span className={styles.pct}>{pct}%</span>}
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
