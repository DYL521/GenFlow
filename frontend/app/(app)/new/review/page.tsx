'use client'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowLeft, Play } from 'lucide-react'
import { Button } from '@/components/primitives/Button'
import { Pill, type PillTone } from '@/components/primitives/Pill'
import { useLang, useT } from '@/lib/i18n'
import { toastBus } from '@/lib/toast-bus'
import {
  PIPELINE,
  PHASES,
  buildDefaults,
  diffCount,
  totalEta,
  formatValue,
  type ParamValues,
} from '@/lib/mock/pipeline'
import { createProject, runProject, updateStepParams } from '@/lib/api'
import { toBackendStepParams, PARAM_MAP_UNSUPPORTED } from '@/lib/pipeline-param-map'
import styles from './styles.module.css'

interface Draft {
  name: string
  description: string
  samples: Array<{ id: string; name: string; group: string | null }>
  params: ParamValues
  learnMode: boolean
}

export default function ReviewPage() {
  const t = useT()
  const { lang } = useLang()
  const router = useRouter()
  const [draft, setDraft] = useState<Draft | null>(null)
  const [starting, setStarting] = useState(false)

  useEffect(() => {
    const raw = sessionStorage.getItem('gf.new_draft')
    if (!raw) {
      router.replace('/new')
      return
    }
    try {
      setDraft(JSON.parse(raw))
    } catch {
      router.replace('/new')
    }
  }, [router])

  if (!draft) return null

  const customs = PIPELINE.reduce((sum, step) => sum + diffCount(step, draft.params[step.id]), 0)
  const eta = totalEta(draft.params)

  const launch = async () => {
    setStarting(true)
    try {
      const project = await createProject(draft.name, draft.description)
      // Persist the configured (and AI-applied) params the backend supports
      // before kicking off the run, so the pipeline uses the user's choices.
      const stepParams = toBackendStepParams(draft.params)
      await Promise.all(
        Object.entries(stepParams).map(([stepNum, params]) =>
          updateStepParams(project.id, Number(stepNum), params)
        )
      )
      await runProject(project.id)
      sessionStorage.removeItem('gf.new_draft')
      router.push(`/projects/${project.id}/progress`)
    } catch (e) {
      const detail = (e as { response?: { data?: { detail?: string } } })?.response?.data?.detail
      toastBus.emit({ type: 'error', message: detail || (lang === 'zh' ? '启动失败' : 'Failed to start') })
    } finally {
      setStarting(false)
    }
  }

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <h1 className={styles.title}>{t('review.title')}</h1>
        <p className={styles.sub}>{t('review.sub')}</p>
      </header>

      <div className={styles.summaryCard}>
        <div className={styles.summary}>
          <span className={styles.summaryLabel}>{lang === 'zh' ? '项目名' : 'Project'}</span>
          <span className={styles.summaryVal} style={{ fontSize: 16 }}>{draft.name}</span>
        </div>
        <div className={styles.summary}>
          <span className={styles.summaryLabel}>{t('new.block.samples')}</span>
          <span className={styles.summaryVal}>{draft.samples.length}</span>
        </div>
        <div className={styles.summary}>
          <span className={styles.summaryLabel}>{t('review.custom')}</span>
          <span className={styles.summaryVal}>{customs}</span>
        </div>
        <div className={styles.summary}>
          <span className={styles.summaryLabel}>{t('run.remaining')}</span>
          <span className={styles.summaryVal}>~{eta} {t('common.minutes')}</span>
        </div>
      </div>

      {PIPELINE.map((step) => {
        const values = draft.params[step.id] ?? buildDefaults()[step.id]
        const stepCustoms = diffCount(step, values)
        return (
          <section key={step.id} className={styles.section}>
            <div className={styles.sectionHead}>
              <h2 className={styles.sectionTitle}>
                <span style={{ fontFamily: 'var(--ff-mono)', fontSize: 11, color: 'var(--ink-dim)', letterSpacing: '0.14em' }}>
                  {String(step.num).padStart(2, '0')}
                </span>
                {step.name[lang]}
              </h2>
              <div className={styles.sectionMeta}>
                <Pill tone={PHASES[step.phase].color as PillTone} soft>
                  {PHASES[step.phase].label[lang]}
                </Pill>
                {stepCustoms > 0 ? (
                  <Pill tone="indigo" soft>
                    {stepCustoms} {t('review.custom')}
                  </Pill>
                ) : (
                  <Pill tone="neutral" soft>
                    {t('review.default')}
                  </Pill>
                )}
              </div>
            </div>
            {step.params.map((p) => {
              const v = values?.[p.id]
              const isCustom = JSON.stringify(v) !== JSON.stringify(p.default)
              const previewOnly = (PARAM_MAP_UNSUPPORTED[step.num] ?? []).includes(p.id)
              return (
                <div key={p.id} className={styles.row}>
                  <span className={styles.paramName}>{p.label[lang]}</span>
                  <span className={styles.paramValue}>{formatValue(p, v, lang)}</span>
                  {previewOnly ? (
                    <Pill tone="amber" soft>
                      {lang === 'zh' ? '暂不生效' : 'Preview only'}
                    </Pill>
                  ) : (
                    <Pill tone={isCustom ? 'indigo' : 'neutral'} soft>
                      {isCustom ? t('review.custom') : t('review.default')}
                    </Pill>
                  )}
                </div>
              )
            })}
          </section>
        )
      })}

      <div className={styles.actions}>
        <Button variant="ghost" leading={<ArrowLeft size={14} />} onClick={() => router.push('/new')}>
          {t('review.back_edit')}
        </Button>
        <Button size="lg" leading={<Play size={16} />} onClick={launch} loading={starting}>
          {t('review.confirm')}
        </Button>
      </div>
    </div>
  )
}
