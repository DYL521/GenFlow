'use client'
import { useLang } from '@/lib/i18n'
import { PIPELINE } from '@/lib/mock/pipeline'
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
      <div className={styles.track} role="list">
        {PIPELINE.map((step) => {
          const status: Status = (stepEvents[step.num]?.status as Status) ?? 'pending'
          const isActive = activeStep === step.num
          return (
            <button
              key={step.id}
              type="button"
              className={`${styles.node} ${isActive ? styles.active : ''}`}
              onClick={() => onSelect?.(step.num)}
              aria-label={step.name[lang]}
            >
              <span className={`${styles.bar} ${styles[status]}`} />
              <span className={styles.label}>
                {String(step.num).padStart(2, '0')} · {step.name[lang]}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
