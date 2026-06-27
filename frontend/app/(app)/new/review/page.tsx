'use client'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowLeft, Play, Check } from 'lucide-react'
import { Button } from '@/components/primitives/Button'
import { Pill } from '@/components/primitives/Pill'
import { useLang, useT } from '@/lib/i18n'
import { toastBus } from '@/lib/toast-bus'
import {
  PIPELINE,
  PHASES,
  diffCount,
  totalEta,
  formatValue,
  type Phase,
  type ParamValues,
} from '@/lib/mock/pipeline'
import { createProject, runProject, updateStepParams, updateGrouping, apiErrorMessage, type Grouping } from '@/lib/api'
import { toBackendStepParams, PARAM_MAP_UNSUPPORTED } from '@/lib/pipeline-param-map'
import styles from './styles.module.css'

interface DraftSampleLite {
  id: string
  name: string
  group: string | null
  estCells?: number
}
interface Draft {
  name: string
  description: string
  samples: DraftSampleLite[]
  projectId?: string | null
  params: ParamValues
  learnMode: boolean
}

// Build the backend grouping payload (oss_prefix is filled server-side by
// matching sample_id against the entries registered during upload).
function buildGrouping(samples: DraftSampleLite[]): Grouping {
  const active = samples.filter((s) => s.group && s.group !== 'exclude')
  return {
    groups: [
      { name: 'control', color: '#34a78a' },
      { name: 'disease', color: '#d98a3a' },
    ],
    samples: active.map((s) => ({ sample_id: s.id, name: s.name, group: s.group as string })),
    control_group: 'control',
    disease_group: 'disease',
  }
}

function stepEnabled(params: ParamValues, stepId: string, step: (typeof PIPELINE)[number]) {
  if (!step.params.find((p) => p.id === 'enabled')) return true
  return params[stepId]?.enabled !== false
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
  const controlN = draft.samples.filter((s) => s.group === 'control').length
  const diseaseN = draft.samples.filter((s) => s.group === 'disease').length
  const totalCells = draft.samples.reduce((sum, s) => sum + (s.estCells ?? 0), 0)
  const enabledSteps = PIPELINE.filter((s) => stepEnabled(draft.params, s.id, s)).length

  const launch = async () => {
    setStarting(true)
    try {
      // The project is created on the /new page during upload; fall back to
      // creating one here only if a legacy draft has no projectId.
      const projectId = draft.projectId || (await createProject(draft.name, draft.description)).id
      await updateGrouping(projectId, buildGrouping(draft.samples))
      const stepParams = toBackendStepParams(draft.params)
      await Promise.all(
        Object.entries(stepParams).map(([stepNum, params]) =>
          updateStepParams(projectId, Number(stepNum), params)
        )
      )
      await runProject(projectId)
      sessionStorage.removeItem('gf.new_draft')
      router.push(`/projects/${projectId}/progress`)
    } catch (e) {
      toastBus.emit({ type: 'error', message: apiErrorMessage(e, lang === 'zh' ? '启动失败' : 'Failed to start') })
    } finally {
      setStarting(false)
    }
  }

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <div className={styles.eyebrow}>{lang === 'zh' ? '启动前确认' : 'Confirm before launch'}</div>
        <h1 className={styles.title}>{draft.name}</h1>
        <p className={styles.sub}>{t('review.sub')}</p>
      </header>

      {/* Stat tiles */}
      <div className={styles.statGrid}>
        <ReviewStat label={lang === 'zh' ? '细胞总数' : 'Total cells'} value={totalCells > 0 ? totalCells.toLocaleString() : '—'} />
        <ReviewStat label={lang === 'zh' ? '样本' : 'Samples'} value={String(draft.samples.length)} sub={lang === 'zh' ? `对照 ${controlN} · 疾病 ${diseaseN}` : `${controlN} ctrl · ${diseaseN} dis`} />
        <ReviewStat label={lang === 'zh' ? '流程步骤' : 'Pipeline steps'} value={`${enabledSteps}/12`} />
        <ReviewStat label={lang === 'zh' ? '预计耗时' : 'Est. duration'} value={`~${eta}`} sub={lang === 'zh' ? '分钟' : 'min'} />
      </div>

      {/* Section A — data & groups */}
      <div className={styles.sectionGroup}>
        <SectionLabel num="A" label={lang === 'zh' ? '数据与分组' : 'Data & groups'} />
        <div className={styles.dataGrid}>
          <div className={styles.card}>
            <div className={styles.cardEyebrow}>{lang === 'zh' ? '比较方向' : 'Comparison'}</div>
            <div className={styles.bubbles}>
              <GroupBubble color="jade" name={t('new.groups.control')} count={controlN} />
              <span className={styles.vs}>vs</span>
              <GroupBubble color="amber" name={t('new.groups.disease')} count={diseaseN} />
            </div>
          </div>
          <div className={styles.card}>
            <div className={styles.cardEyebrow}>{lang === 'zh' ? '样本细胞数' : 'Cells per sample'}</div>
            <div className={styles.chips}>
              {draft.samples.slice(0, 12).map((s) => (
                <span key={s.id} className={styles.chip}>
                  {s.name}{s.estCells ? ` · ${Math.round(s.estCells / 1000)}k` : ''}
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Section B — parameters by phase */}
      <div className={styles.sectionGroup}>
        <div className={styles.bHead}>
          <SectionLabel num="B" label={lang === 'zh' ? '流水线参数' : 'Pipeline parameters'} />
          <span style={{ flex: 1 }} />
          {customs > 0 ? (
            <Pill tone="indigo" soft>{customs} {lang === 'zh' ? '处自定义' : 'custom values'}</Pill>
          ) : (
            <Pill tone="jade" soft>{lang === 'zh' ? '全部使用默认值' : 'All defaults'}</Pill>
          )}
        </div>

        <div className={styles.phaseList}>
          {(Object.entries(PHASES) as [Phase, (typeof PHASES)[Phase]][]).map(([phaseKey, phase]) => {
            const steps = PIPELINE.filter((s) => s.phase === phaseKey)
            if (steps.length === 0) return null
            return (
              <div key={phaseKey}>
                <div className={styles.phaseLabel} style={{ color: `var(--stain-${phase.color})` }}>
                  ● {phase.label[lang]} · Step {steps[0].num}–{steps[steps.length - 1].num}
                </div>
                <div className={styles.phaseBlock}>
                  {steps.map((step, i) => {
                    const values = draft.params[step.id] ?? {}
                    const disabled = !stepEnabled(draft.params, step.id, step)
                    return (
                      <div key={step.id} className={styles.stepRow} style={{ opacity: disabled ? 0.5 : 1, borderBottom: i === steps.length - 1 ? 'none' : undefined }}>
                        <span className={styles.stepNum}>{String(step.num).padStart(2, '0')}</span>
                        <div className={styles.stepNameCol}>
                          <div className={styles.stepName}>
                            {step.name[lang]}
                            {disabled && <span className={styles.skipTag}>{lang === 'zh' ? '跳过' : 'skipped'}</span>}
                          </div>
                          <div className={styles.stepTool}>{step.tool}</div>
                        </div>
                        <div className={styles.stepParams}>
                          {step.params.filter((p) => p.id !== 'enabled').map((p) => {
                            const v = values[p.id]
                            const isCustom = JSON.stringify(v) !== JSON.stringify(p.default)
                            const previewOnly = (PARAM_MAP_UNSUPPORTED[step.num] ?? []).includes(p.id)
                            return (
                              <div key={p.id} className={styles.paramRow}>
                                <span className={styles.paramName}>
                                  {p.label[lang]}
                                  {previewOnly && (
                                    <span className={styles.previewTag} title={lang === 'zh' ? '此参数当前仅供预览，尚未接入后端' : 'This parameter is preview-only — not yet sent to the backend'}>
                                      {lang === 'zh' ? '暂不生效' : 'preview'}
                                    </span>
                                  )}
                                </span>
                                <span className={`${styles.paramValue} ${isCustom ? styles.paramCustom : ''}`}>
                                  {formatValue(p, v, lang)}
                                  {isCustom && <span className={styles.editTag}>{lang === 'zh' ? '改' : 'EDIT'}</span>}
                                </span>
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      </div>

      <div className={styles.footer}>
        <span className={styles.footerNote}>
          <Check size={14} color="var(--stain-jade-2)" />
          {lang === 'zh' ? '确认后将立即开始分析，运行期间可在后台继续使用 GenFlow。' : 'On confirm, the run starts immediately. You can leave the page; it continues in the background.'}
        </span>
        <Button variant="outline" leading={<ArrowLeft size={14} />} onClick={() => router.push('/new')}>
          {t('review.back_edit')}
        </Button>
        <Button size="lg" leading={<Play size={16} />} onClick={launch} loading={starting}>
          {lang === 'zh' ? '确认并启动分析' : 'Confirm & start'}
        </Button>
      </div>
    </div>
  )
}

function ReviewStat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className={styles.statCard}>
      <div className={styles.statLabel}>{label}</div>
      <div className={styles.statVal}>
        {value}
        {sub && <span className={styles.statSub}>{sub}</span>}
      </div>
    </div>
  )
}

function SectionLabel({ num, label }: { num: string; label: string }) {
  return (
    <div className={styles.sectionLabel}>
      <span className={styles.sectionBadge}>{num}</span>
      <span className={styles.sectionLabelText}>{label}</span>
    </div>
  )
}

function GroupBubble({ color, name, count }: { color: string; name: string; count: number }) {
  return (
    <span className={styles.bubble} style={{ background: `var(--stain-${color}-soft)`, color: `var(--stain-${color})` }}>
      <span className={styles.bubbleDot} style={{ background: `var(--stain-${color})` }} />
      <span style={{ fontWeight: 600 }}>{name}</span>
      <span style={{ fontFamily: 'var(--ff-mono)', fontWeight: 700 }}>×{count}</span>
    </span>
  )
}
