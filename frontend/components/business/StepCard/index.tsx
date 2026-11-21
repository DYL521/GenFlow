'use client'
import { useEffect, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { Pill, type PillTone } from '@/components/primitives/Pill'
import { useLang, useT } from '@/lib/i18n'
import { type Step, PHASES, diffCount } from '@/lib/pipeline-steps'
import { ParamRow } from '@/components/business/ParamRow'
import { PARAM_MAP_UNSUPPORTED } from '@/lib/pipeline-param-map'
import styles from './styles.module.css'

interface Props {
  step: Step
  values: Record<string, unknown>
  onChange: (params: Record<string, unknown>) => void
  learn: boolean
  initialOpen?: boolean
  /** Bump to force this card open (e.g. when an AI suggestion patches it). */
  openSignal?: number
}

export function StepCard({ step, values, onChange, learn, initialOpen = false, openSignal }: Props) {
  const t = useT()
  const { lang } = useLang()
  const [open, setOpen] = useState(initialOpen)
  const [showAdvanced, setShowAdvanced] = useState(false)

  useEffect(() => {
    if (openSignal) setOpen(true)
  }, [openSignal])

  const customs = diffCount(step, values)
  const phase = PHASES[step.phase]

  const setParam = (id: string, v: unknown) => onChange({ ...values, [id]: v })

  const unsupported = PARAM_MAP_UNSUPPORTED[step.num] ?? []
  const basics = step.params.filter((p) => !p.advanced && !unsupported.includes(p.id))
  const advanced = step.params.filter((p) => p.advanced && !unsupported.includes(p.id))

  return (
    <div className={`${styles.step} ${open ? styles.open : ''}`}>
      <button type="button" className={styles.head} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className={styles.num}>{String(step.num).padStart(2, '0')}</span>
        <div className={styles.titleWrap}>
          <h3 className={styles.title}>{step.name[lang]}</h3>
          <p className={styles.desc}>{step.description[lang]}</p>
        </div>
        <span className={styles.meta}>
          <Pill tone={phase.color as PillTone} soft>{phase.label[lang]}</Pill>
          {customs > 0 && (
            <Pill tone="indigo" soft>
              {customs} {t('review.custom')}
            </Pill>
          )}
          <ChevronDown size={16} className={styles.chev} />
        </span>
      </button>
      {open && (
        <div className={styles.body}>
          {basics.length + advanced.length === 0 && <p>{lang === 'zh' ? '此步骤使用固定配置，无需设置。' : 'This step uses a fixed configuration.'}</p>}
          {learn && step.learn && (
            <div className={styles.teach}>
              {step.learn.why && (
                <div>
                  <h4>{t('learn.why')}</h4>
                  <p>{step.learn.why[lang]}</p>
                </div>
              )}
              {step.learn.algorithm && (
                <div>
                  <h4>{t('learn.algo')}</h4>
                  <p>{step.learn.algorithm[lang]}</p>
                </div>
              )}
              {step.learn.tips && (
                <div>
                  <h4>{t('learn.tips')}</h4>
                  <p>{step.learn.tips[lang]}</p>
                </div>
              )}
            </div>
          )}
          {basics.map((p) => (
            <ParamRow key={p.id} param={p} value={values[p.id]} onChange={(v) => setParam(p.id, v)} learn={learn} />
          ))}
          {advanced.length > 0 && (
            <>
              <button
                type="button"
                className={styles.disclosure}
                onClick={() => setShowAdvanced((s) => !s)}
              >
                <ChevronDown size={12} style={{ transform: showAdvanced ? 'rotate(180deg)' : undefined }} />
                {t('new.params.advanced')} ({advanced.length})
              </button>
              {showAdvanced &&
                advanced.map((p) => (
                  <ParamRow key={p.id} param={p} value={values[p.id]} onChange={(v) => setParam(p.id, v)} learn={learn} />
                ))}
            </>
          )}
        </div>
      )}
    </div>
  )
}
