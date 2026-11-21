'use client'
import { Check } from 'lucide-react'
import { useLang } from '@/lib/i18n'
import { VISIBLE_STEPS, PHASES, type Phase, visibleStepStatus, visibleStepProgress } from '@/lib/pipeline-steps'
import type { StepEvent } from '@/lib/useProgress'
import styles from './styles.module.css'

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
        <div
          className={styles.track}
          role="list"
          style={{ '--visible-steps': VISIBLE_STEPS.length } as React.CSSProperties}
        >
          {VISIBLE_STEPS.map((step, idx) => {
            const status = visibleStepStatus(step, stepEvents)
            const phase = PHASES[step.phase]
            const isActive = activeStep === step.displayNum
            const pct = status === 'running' ? visibleStepProgress(step, stepEvents) : null
            return (
              <button
                key={step.id}
                type="button"
                role="listitem"
                className={`${styles.node} ${isActive ? styles.active : ''}`}
                onClick={() => onSelect?.(step.displayNum)}
                aria-label={step.name[lang]}
              >
                {idx < VISIBLE_STEPS.length - 1 && (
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
                    String(step.displayNum).padStart(2, '0')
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
                {pct !== null && pct > 0 && <span className={styles.pct}>{pct}%</span>}
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
