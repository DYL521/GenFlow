'use client'
import { Check, LocateFixed } from 'lucide-react'
import { useLang } from '@/lib/i18n'
import { VISIBLE_STEPS, PHASES, TRACK_LABELS, type Phase, visibleStepStatus, visibleStepProgress } from '@/lib/pipeline-steps'
import type { StepEvent } from '@/lib/useProgress'
import { Button } from '@/components/primitives/Button'
import styles from './styles.module.css'

interface Props {
  stepEvents: Record<number, StepEvent>
  activeStep: number
  onSelect: (step: number) => void
  followRunning: boolean
  onFollow: () => void
}

const phases = (Object.keys(PHASES) as Phase[]).map(key => ({
  ...PHASES[key], key, steps: VISIBLE_STEPS.filter(step => step.phase === key),
}))

export function PipelineTrack({ stepEvents, activeStep, onSelect, followRunning, onFollow }: Props) {
  const { lang } = useLang()
  const zh = lang === 'zh'
  return (
    <div>
      <div className={styles.header}>
        <h2>{zh ? '分析流程' : 'Analysis pipeline'}</h2>
        <Button variant="ghost" leading={<LocateFixed size={16} />} onClick={onFollow} aria-pressed={followRunning}>
          {zh ? (followRunning ? '已跟随当前步骤' : '跟随当前步骤') : (followRunning ? 'Following active step' : 'Follow active step')}
        </Button>
      </div>
      <div className={styles.scroll}>
        <div className={styles.track} style={{ '--count': VISIBLE_STEPS.length } as React.CSSProperties}>
          {phases.map(phase => (
            <div key={phase.key} role="group" aria-label={phase.label[lang]} className={styles.phase}
              style={{ gridColumn: 'span ' + phase.steps.length, '--phase': 'var(--stain-' + phase.color + ')' } as React.CSSProperties}>
              <div className={styles.phaseName}>{phase.label[lang]}</div>
              <div className={styles.steps}>
                {phase.steps.map(step => {
                  const status = visibleStepStatus(step, stepEvents)
                  const pct = status === 'running' ? visibleStepProgress(step, stepEvents) : null
                  return (
                    <button key={step.id} type="button" className={styles.node} aria-pressed={activeStep === step.displayNum}
                      data-status={status} onClick={() => onSelect(step.displayNum)}>
                      <span className={styles.number}>{String(step.displayNum).padStart(2, '0')}</span>
                      <span className={styles.label}>{step.name[lang]}</span>
                      <span className={styles.status}>
                        {status === 'done' && <Check size={13} aria-hidden />}
                        {TRACK_LABELS[status][lang]}{pct !== null && pct > 0 ? ' ' + pct + '%' : ''}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
