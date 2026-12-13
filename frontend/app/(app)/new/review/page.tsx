'use client'
import { validatePipelineParams } from '@/lib/pipeline-param-map'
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
} from '@/lib/pipeline-steps'
import { runProject, updateStepParams, updateGrouping, apiErrorMessage, type Grouping } from '@/lib/api'
import { toBackendStepParams, PARAM_MAP_UNSUPPORTED } from '@/lib/pipeline-param-map'
import { loadDraft, clearDraft, type ProjectDraft } from '@/lib/project-draft'
import { reviewSampleSummary } from '@/lib/samples'
import styles from './styles.module.css'

type Draft = ProjectDraft
type DraftSampleLite = ProjectDraft['samples'][number]

// Build the backend grouping payload (oss_prefix is filled server-side by
// matching sample_id against the entries registered during upload).
function buildGrouping(samples: DraftSampleLite[]): Grouping {
  const active = samples.filter((s) => s.group && s.group !== 'exclude')
  return {
    groups: [
      { name: 'control', color: '#34a78a' },
      { name: 'disease', color: '#d98a3a' },
    ],
    samples: active.map((s) => ({
      sample_id: s.id,
      name: s.name,
      group: s.group as string,
      ...(s.donorId?.trim() ? { donor_id: s.donorId.trim() } : {}),
      ...(s.batch?.trim() ? { batch: s.batch.trim() } : {}),
    })),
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
    const pid = new URLSearchParams(window.location.search).get('project')
    const saved = loadDraft(pid || undefined)
    if (!saved?.projectId) { router.replace('/new'); return }
    setDraft(saved)
  }, [router])

  if (!draft) return null

  const { included: activeSamples, estimatedCells, uniqueDonors, missingDonors } = reviewSampleSummary(draft.samples)
  const paramErrors = validatePipelineParams(draft.params, lang)
  const canLaunch = paramErrors.length === 0 && activeSamples.length > 0 && activeSamples.every(s => s.status === 'done')
  const customs = PIPELINE.reduce((sum, step) => sum + diffCount(step, draft.params[step.id]), 0)
  const eta = totalEta(draft.params)
  const controlN = draft.samples.filter((s) => s.group === 'control').length
  const diseaseN = draft.samples.filter((s) => s.group === 'disease').length
  const zh = lang === 'zh'
  const enabledSteps = PIPELINE.filter((s) => stepEnabled(draft.params, s.id, s)).length

  const launch = async () => {
    if (!canLaunch || !draft.projectId || starting) return
    setStarting(true)
    try {
      const projectId = draft.projectId
      await updateGrouping(projectId, buildGrouping(draft.samples))
      const stepParams = toBackendStepParams(draft.params)
      await Promise.all(
        Object.entries(stepParams).map(([stepNum, params]) =>
          updateStepParams(projectId, Number(stepNum), params)
        )
      )
      await runProject(projectId)
      try { clearDraft(projectId) } catch { /* Run was accepted; storage cleanup must not report launch failure. */ }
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

      {paramErrors.length > 0 && <div role="alert">{paramErrors.map(error => <p key={error}>{error}</p>)}</div>}
      {(activeSamples.length === 0 || activeSamples.some(s => s.status !== 'done')) && <p role="alert">{lang === 'zh' ? '请返回配置，至少纳入一个上传完成的样本。' : 'Return to configuration and include at least one uploaded sample.'}</p>}
      <p>{lang === 'zh' ? '请核对纳入样本与比较方向。第 6 步完成后需要人工审核注释；参考耗时不包含排队与审核等待。' : 'Check included samples and comparison direction. Annotation review is required after step 6; typical duration excludes queueing and review.'}</p>
      {/* Stat tiles */}
      <div className={styles.statGrid}>
        <ReviewStat label={zh ? '预计细胞总数' : 'Estimated cells'} value={estimatedCells?.toLocaleString() ?? '—'} />
        <ReviewStat label={lang === 'zh' ? '样本' : 'Samples'} value={String(activeSamples.length)} sub={lang === 'zh' ? `对照 ${controlN} · 疾病 ${diseaseN} · 排除 ${draft.samples.length - activeSamples.length}` : `${controlN} ctrl · ${diseaseN} dis · ${draft.samples.length - activeSamples.length} excluded`} />
        <ReviewStat label={lang === 'zh' ? '流程步骤' : 'Pipeline steps'} value={`${enabledSteps}/12`} />
        <ReviewStat label={lang === 'zh' ? '参考耗时' : 'Typical duration'} value={`~${eta}`} sub={lang === 'zh' ? '分钟' : 'min'} />
      </div>

      {/* Section A — data & groups */}
      <div className={styles.sectionGroup}>
        <SectionLabel num="A" label={lang === 'zh' ? '数据与分组' : 'Data & groups'} />
        <div className={styles.card}>
          <div className={styles.bubbles}>
            <GroupBubble color="amber" name={t('new.groups.disease')} count={diseaseN} />
            <span className={styles.vs}>{zh ? '参照组' : 'Reference'}</span>
            <GroupBubble color="jade" name={t('new.groups.control')} count={controlN} />
          </div>
          <p className={styles.meta}>
            {zh
              ? `已填写的供体 ID 去重后共 ${uniqueDonors} 个。未填写供体的纳入样本：${missingDonors}。`
              : `${uniqueDonors} distinct donor IDs among included samples. ${missingDonors} samples have no donor ID.`}
          </p>
          {activeSamples.length - missingDonors > uniqueDonors && <p className={styles.meta}>
            {zh ? '多个样本共用供体 ID，请核对样本归属。' : 'Some samples share a donor ID. Check the assignments.'}
          </p>}
          <ul className={styles.samples}>
            {draft.samples.map(s => (
              <li className={styles.sample} key={s.id}>
                <strong>{s.name}</strong>
                <span>{s.group === 'control' ? t('new.groups.control') : s.group === 'disease' ? t('new.groups.disease')
                  : s.group === 'exclude' ? (zh ? '已排除' : 'Excluded') : (zh ? '未分组，未纳入' : 'Ungrouped, not included')}</span>
                <span><small>{zh ? '供体 ID' : 'Donor ID'}</small>{s.donorId?.trim() || '—'}</span>
                <span><small>{zh ? '批次' : 'Batch'}</small>{s.batch?.trim() || '—'}</span>
                <span><small>{zh ? '预计细胞数' : 'Estimated cells'}</small>{Number.isFinite(s.estCells) && s.estCells > 0 ? s.estCells.toLocaleString() : '—'}</span>
              </li>
            ))}
          </ul>
          <p className={styles.meta}>{zh
            ? '— 表示未提供。总数仅在全部纳入样本都有估计值时显示。填写供体与批次不代表运行时已使用。'
            : '— means unavailable. The total requires estimates for all included samples. Entered metadata does not confirm use during the run.'}</p>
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
        <Button variant="outline" leading={<ArrowLeft size={14} />} onClick={() => router.push('/new?project=' + draft.projectId)}>
          {t('review.back_edit')}
        </Button>
        <Button size="lg" leading={<Play size={16} />} onClick={launch} loading={starting} disabled={!canLaunch}>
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
