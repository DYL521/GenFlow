'use client'
import { useEffect, useMemo, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import useSWR from 'swr'
import { ArrowLeft, Pause, X, ChevronDown, Bell, Globe, Check, RotateCcw, Dna } from 'lucide-react'
import { Button } from '@/components/primitives/Button'
import { Pill, type PillTone } from '@/components/primitives/Pill'
import { Spinner } from '@/components/primitives/Spinner'
import { PipelineTrack } from '@/components/business/PipelineTrack'
import { SpecimenViz } from '@/components/business/SpecimenViz'
import { LogDrawer } from '@/components/business/LogDrawer'
import { FailureCard } from '@/components/business/FailureCard'
import { useLang, useT } from '@/lib/i18n'
import { useProgress, type StepEvent } from '@/lib/useProgress'
import { api, getProject, runStep, runProject, cancelRun, apiErrorMessage, type Project } from '@/lib/api'
import {
  PIPELINE, PHASES, VISIBLE_STEPS, backendToVisible, visibleStepProgress,
} from '@/lib/mock/pipeline'
import { REPORT_STEPS } from '@/lib/mock/results'
import { toastBus } from '@/lib/toast-bus'
import styles from './styles.module.css'

const STATUS_TONE: Record<string, PillTone> = {
  idle: 'neutral',
  running: 'coral',
  completed: 'jade',
  failed: 'rose',
  stale: 'amber',
  partial: 'indigo',
  awaiting_review: 'amber',
}

type Status = StepEvent['status']

function fmtElapsed(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '—'
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  return `${m}m ${String(s).padStart(2, '0')}s`
}

export default function ProgressPage() {
  const t = useT()
  const { lang } = useLang()
  const params = useParams<{ id: string }>()
  const router = useRouter()
  const id = params.id

  const { data: project, mutate } = useSWR<Project>(['/project', id], () => getProject(id), {
    refreshInterval: 8000,
  })
  const { steps: stepEvents, logsByStep, connected, ensureLogLoaded, refresh } = useProgress(id)

  const [selectedVisibleStep, setSelectedVisibleStep] = useState<number>(1)
  const [selectedSubStep, setSelectedSubStep] = useState<number | null>(null)
  const [retrying, setRetrying] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [logOpen, setLogOpen] = useState(true)

  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const tid = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(tid)
  }, [])

  const { data: summary } = useSWR<{ duration_sec?: number | null; duration_human?: string | null }>(
    id ? ['/project-summary', id] : null,
    () => api.get(`/api/projects/${id}/summary`).then((r) => r.data).catch(() => ({}))
  )

  const visibleStep = useMemo(
    () => VISIBLE_STEPS.find((s) => s.displayNum === selectedVisibleStep) ?? VISIBLE_STEPS[0],
    [selectedVisibleStep]
  )
  const isGroup = visibleStep.backendSteps.length > 1
  const effectiveBackendStep = selectedSubStep ?? visibleStep.backendSteps[0]

  // Auto-select running/failed events, mapping backend step to visible step + sub-step.
  useEffect(() => {
    const running = Object.values(stepEvents).find((s) => s.status === 'running')
    if (running) {
      const visibleNum = backendToVisible(running.step)
      setSelectedVisibleStep(visibleNum)
      const vs = VISIBLE_STEPS.find((s) => s.displayNum === visibleNum)
      if (vs && vs.backendSteps.length > 1) setSelectedSubStep(running.step)
      else setSelectedSubStep(null)
    } else {
      const failed = Object.values(stepEvents).find((s) => s.status === 'failed')
      if (failed) {
        const visibleNum = backendToVisible(failed.step)
        setSelectedVisibleStep(visibleNum)
        const vs = VISIBLE_STEPS.find((s) => s.displayNum === visibleNum)
        if (vs && vs.backendSteps.length > 1) setSelectedSubStep(failed.step)
        else setSelectedSubStep(null)
      }
    }
  }, [stepEvents])

  useEffect(() => {
    void ensureLogLoaded(effectiveBackendStep)
  }, [effectiveBackendStep, ensureLogLoaded])

  const failedEvent = useMemo(
    () => Object.values(stepEvents).find((s) => s.status === 'failed'),
    [stepEvents]
  )
  const runningEvent = useMemo(
    () => Object.values(stepEvents).find((s) => s.status === 'running'),
    [stepEvents]
  )

  const visibleDoneCount = useMemo(
    () => VISIBLE_STEPS.filter((vs) =>
      vs.backendSteps.every((bs) => stepEvents[bs]?.status === 'done')
    ).length,
    [stepEvents]
  )
  const runningVisibleStep = useMemo(
    () => VISIBLE_STEPS.find((vs) =>
      vs.backendSteps.some((bs) => stepEvents[bs]?.status === 'running')
    ),
    [stepEvents]
  )
  const runningFraction = useMemo(() => {
    if (!runningVisibleStep) return 0
    return visibleStepProgress(runningVisibleStep, stepEvents) / 100
  }, [runningVisibleStep, stepEvents])
  const progress = visibleDoneCount / VISIBLE_STEPS.length
  const overallPct = Math.round(((visibleDoneCount + runningFraction) / VISIBLE_STEPS.length) * 100)
  const remainingMin = useMemo(() => {
    const total = VISIBLE_STEPS.filter((vs) =>
      !vs.backendSteps.every((bs) => stepEvents[bs]?.status === 'done')
    ).reduce((sum, vs) => {
      const runningChildren = vs.backendSteps.filter((bs) => stepEvents[bs]?.status === 'running')
      if (runningChildren.length > 0) {
        const remainings = runningChildren.map((bs) => {
          const pct = stepEvents[bs]?.progress_pct ?? 0
          const backendDef = PIPELINE.find((s) => s.num === bs)
          return (backendDef?.eta_min ?? 0) * (1 - pct / 100)
        })
        return sum + Math.max(...remainings)
      }
      return sum + vs.eta_min
    }, 0)
    return Math.round(total * 10) / 10
  }, [stepEvents])

  const restartFrom = async (stepNum: number) => {
    setRetrying(true)
    try {
      await runStep(id, stepNum, true)
      await mutate()
      await refresh()
      toastBus.emit({ type: 'success', message: lang === 'zh' ? '已重启' : 'Restarted' })
    } catch (e) {
      toastBus.emit({ type: 'error', message: apiErrorMessage(e, 'Restart failed') })
    } finally {
      setRetrying(false)
    }
  }

  const retryFromFailed = async () => {
    setRetrying(true)
    try {
      await runProject(id)
      await mutate()
      await refresh()
      toastBus.emit({ type: 'success', message: lang === 'zh' ? '已从失败步骤继续运行' : 'Resumed from the failed step' })
    } catch (e) {
      toastBus.emit({ type: 'error', message: apiErrorMessage(e, 'Retry failed') })
    } finally {
      setRetrying(false)
    }
  }

  const continueDownstream = async () => {
    setRetrying(true)
    try {
      await runProject(id)
      await mutate()
      await refresh()
      toastBus.emit({ type: 'success', message: lang === 'zh' ? '已继续运行剩余步骤' : 'Resumed downstream steps' })
    } catch (e) {
      toastBus.emit({ type: 'error', message: apiErrorMessage(e, 'Resume failed') })
    } finally {
      setRetrying(false)
    }
  }

  const stop = async () => {
    if (!project?.current_run_id) return
    try {
      await cancelRun(id, project.current_run_id)
      await mutate()
      toastBus.emit({ type: 'info', message: lang === 'zh' ? '已终止' : 'Cancelled' })
    } catch {
      toastBus.emit({ type: 'error', message: 'Cancel failed' })
    }
  }

  const onSelectVisible = (displayNum: number) => {
    setSelectedVisibleStep(displayNum)
    const vs = VISIBLE_STEPS.find((s) => s.displayNum === displayNum)
    if (vs && vs.backendSteps.length > 1) {
      // If a child is currently running or failed, keep it selected; otherwise default to first.
      const activeChild = vs.backendSteps.find((bs) => {
        const st = stepEvents[bs]?.status
        return st === 'running' || st === 'failed'
      })
      setSelectedSubStep(activeChild ?? null)
    } else {
      setSelectedSubStep(null)
    }
  }

  if (!project) {
    return <div style={{ display: 'grid', placeItems: 'center', padding: 80 }}><Spinner size={24} /></div>
  }

  const selectedDef = PIPELINE.find((s) => s.num === effectiveBackendStep)
  const selectedEvent = stepEvents[effectiveBackendStep]
  const selectedPhase = selectedDef ? PHASES[selectedDef.phase] : null
  const selectedReportStep = REPORT_STEPS.find((s) => s.num === selectedVisibleStep)
  const stepLog = logsByStep[effectiveBackendStep]
  const stepPct = Math.round(selectedEvent?.progress_pct ?? 0)
  const isRunning = project.pipeline_status === 'running'

  let elapsed: number
  if (isRunning && project.current_run_started_at) {
    const t0 = new Date(project.current_run_started_at).getTime()
    elapsed = Math.max(0, (now - t0) / 1000)
  } else if (summary?.duration_sec) {
    elapsed = summary.duration_sec
  } else {
    elapsed = 0
  }

  const staleSteps = project.step_cache.filter((c) => c.stale || c.status === 'stale')
  const staleCount = staleSteps.length
  const firstStaleStep = staleSteps[0]?.step ?? null
  const hasStaleDownstream = staleCount > 0 && !isRunning && project.display_status !== 'awaiting_review' && project.display_status !== 'failed'

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <div className={styles.headLeft}>
          <button className={styles.backLink} onClick={() => router.push('/bench')}>
            <ArrowLeft size={14} /> {lang === 'zh' ? '返回工作台' : 'Back to bench'}
          </button>
          <div className={styles.pillRow}>
            <Pill tone={STATUS_TONE[project.display_status] ?? 'neutral'} soft dot>
              {t(`status.${project.display_status}`)}
            </Pill>
            <span className={styles.mono}>{visibleDoneCount}/{VISIBLE_STEPS.length} {lang === 'zh' ? '步' : 'steps'}</span>
          </div>
          <h1 className={styles.title}>{project.name}</h1>
          <div className={styles.metaLine}>
            <span className={styles.mono}>
              {isRunning
                ? (lang === 'zh' ? '本次运行 ' : 'this run ')
                : (lang === 'zh' ? '累计耗时 ' : 'total ')}
              {fmtElapsed(elapsed)}
            </span>
            <span className={styles.metaDot}>·</span>
            <span className={styles.mono} style={{ color: connected ? 'var(--stain-jade-2)' : 'var(--ink-dim)' }}>
              {connected ? (lang === 'zh' ? '实时连接' : 'live') : (lang === 'zh' ? '未连接' : 'offline')}
            </span>
          </div>
        </div>
        <div className={styles.actions}>
          <Button variant="ghost" leading={<Dna size={14} />} href={`/projects/${id}/markers`}>
            {lang === 'zh' ? 'Marker 库' : 'Markers'}
          </Button>
          {isRunning && (
            <Button variant="outline" leading={<Pause size={14} />} disabled>
              {t('run.pause')}
            </Button>
          )}
          {isRunning && (
            <Button variant="danger" leading={<X size={14} />} onClick={stop}>
              {t('run.stop')}
            </Button>
          )}
          {project.display_status === 'completed' && (
            <Button href={`/projects/${id}/result`}>
              {lang === 'zh' ? '查看报告' : 'View report'}
            </Button>
          )}
          {project.display_status === 'awaiting_review' && (
            <Button href={`/projects/${id}/annotation`} trailing={<span>→</span>}>
              {lang === 'zh' ? '审核注释' : 'Review annotations'}
            </Button>
          )}
          {hasStaleDownstream && (
            <Button onClick={continueDownstream} loading={retrying} trailing={<span>→</span>}>
              {lang === 'zh' ? `继续运行剩余 ${staleCount} 步` : `Resume ${staleCount} stale step(s)`}
            </Button>
          )}
        </div>
      </header>

      {hasStaleDownstream && firstStaleStep !== null && (
        <div className={styles.reviewBanner} style={{ borderLeftColor: 'var(--stain-amber)' }}>
          <div className={styles.reviewIcon}>⏸</div>
          <div>
            <div className={styles.reviewTitle}>
              {lang === 'zh'
                ? `流水线暂停: ${staleCount} 个下游步骤待运行 (Step ${String(firstStaleStep).padStart(2, '0')} 及之后)`
                : `Pipeline paused: ${staleCount} downstream step(s) waiting (Step ${String(firstStaleStep).padStart(2, '0')}+)`}
            </div>
            <div className={styles.reviewBody}>
              {lang === 'zh'
                ? '前面某一步被单独重跑后, 它的下游步骤被自动标 stale (避免基于旧结果继续往下推). 点右上角"继续运行剩余步"或在新建分析里启动 full run, 流水线会从第一个 stale 步开始把剩下的全部跑完, 已完成的步骤会自动跳过.'
                : 'A step was re-run alone, so its downstream got marked stale (to avoid building on outdated results). Click "Resume stale steps" above — the pipeline restarts from the first stale step and skips already-done ones.'}
            </div>
          </div>
        </div>
      )}

      {project.display_status === 'awaiting_review' && (
        <div className={styles.reviewBanner}>
          <div className={styles.reviewIcon}>🔬</div>
          <div>
            <div className={styles.reviewTitle}>
              {lang === 'zh' ? '等待人工审核注释' : 'Awaiting annotation review'}
            </div>
            <div className={styles.reviewBody}>
              {lang === 'zh'
                ? `Step 6 已生成自动细胞类型注释。继续 Step 7-${VISIBLE_STEPS[VISIBLE_STEPS.length - 1].displayNum} 之前需在「注释审核」中确认 / 修正 cluster 标签 — 在低质量注释上跑亚群分析和富集是无意义的。`
                : `Step 6 produced auto-annotations. Please confirm/correct cluster labels in Annotation Review before running Step 7-${VISIBLE_STEPS[VISIBLE_STEPS.length - 1].displayNum} — subtype and enrichment analyses on noisy labels are uninformative.`}
            </div>
          </div>
        </div>
      )}

      {failedEvent && (
        <FailureCard
          step={failedEvent.step}
          error={failedEvent.message || ''}
          onRetry={() => retryFromFailed()}
          onEdit={() => setEditOpen(true)}
          retrying={retrying}
        />
      )}

      <div className={styles.stage}>
        <section className={styles.card} style={{ padding: 0, overflow: 'hidden' }}>
          <div className={styles.cardHead}>
            <span className={styles.eyebrow}>{lang === 'zh' ? '中间预览' : 'Live preview'}</span>
            <span className={styles.pulseDot} />
            <span className={styles.cardHeadHint}>{lang === 'zh' ? '基于已完成步骤' : 'from completed steps'}</span>
            <span style={{ flex: 1 }} />
            <span className={styles.mono}>UMAP · resolution 0.6</span>
          </div>
          <div className={styles.specimenWrap}>
            <SpecimenViz progress={progress} />
            <FloatingAnnot style={{ top: '14%', left: '22%' }} label="Macrophage" color="jade" />
            <FloatingAnnot style={{ top: '30%', right: '18%' }} label="EC" color="amber" />
            <FloatingAnnot style={{ bottom: '22%', left: '28%' }} label="T cell" color="indigo" />
            <FloatingAnnot style={{ bottom: '14%', right: '28%' }} label="LSEC" color="magenta" />
          </div>
          <div className={styles.metricsRow}>
            <BigMetric value={`${visibleDoneCount}/${VISIBLE_STEPS.length}`} label={lang === 'zh' ? '步骤' : 'Steps'} accent="coral" />
            <BigMetric value={`${overallPct}%`} label={lang === 'zh' ? '整体进度' : 'Overall'} />
            <BigMetric value={fmtElapsed(elapsed)} label={t('run.elapsed')} />
            <BigMetric value={connected ? 'live' : 'offline'} label={lang === 'zh' ? '连接' : 'Stream'} last />
          </div>
        </section>

        <section className={styles.card} style={{ padding: 0, display: 'flex', flexDirection: 'column' }}>
          <div className={styles.cardHead}>
            <span className={styles.eyebrow}>
              {isGroup && selectedSubStep
                ? `${lang === 'zh' ? '第' : 'Step'} ${String(selectedVisibleStep).padStart(2, '0')}.${visibleStep.backendSteps.indexOf(selectedSubStep) + 1}`
                : `${lang === 'zh' ? '第' : 'Step'} ${String(selectedVisibleStep).padStart(2, '0')}`}
            </span>
            <span style={{ flex: 1 }} />
            <span className={styles.stepPct}>{stepPct}%</span>
          </div>
          <div className={styles.stepBody}>
            {selectedDef && selectedPhase && (
              <>
                <div>
                  <Pill tone={selectedPhase.color as PillTone} soft dot>
                    {selectedPhase.label[lang]}
                  </Pill>
                  <h2 className={styles.stepName}>{selectedDef.name[lang]}</h2>
                  <p className={styles.stepDesc}>{selectedEvent?.message || selectedDef.description[lang]}</p>
                </div>

                <div className={styles.progressBlock}>
                  <div className={styles.progressTrack}>
                    <div className={styles.progressFill} style={{ width: `${stepPct}%` }} />
                  </div>
                  <div className={styles.progressMeta}>
                    <span>{selectedDef.tool}</span>
                    <span>
                      {(() => {
                        const sc = project.step_cache.find((c) => c.step === effectiveBackendStep)
                        if (sc?.last_started_at && sc?.last_finished_at) {
                          const dur = (new Date(sc.last_finished_at).getTime() - new Date(sc.last_started_at).getTime()) / 1000
                          return `${fmtElapsed(dur)} · ETA ${selectedDef.eta_min}min`
                        }
                        if (sc?.last_started_at && sc?.status === 'running') {
                          const dur = (now - new Date(sc.last_started_at).getTime()) / 1000
                          return `${fmtElapsed(dur)} / ${selectedDef.eta_min}min`
                        }
                        return `${Math.floor((stepPct / 100) * selectedDef.eta_min)}/${selectedDef.eta_min} min`
                      })()}
                    </span>
                  </div>
                </div>

                <div className={styles.subTask}>
                  <div className={styles.eyebrow} style={{ marginBottom: 10 }}>
                    {lang === 'zh' ? '当前任务' : 'Current sub-task'}
                  </div>
                  <div className={styles.subTaskBox}>
                    {selectedEvent?.status === 'running' && <span className={styles.spinner} />}
                    <div style={{ minWidth: 0 }}>
                      <div className={styles.subTaskName}>{selectedDef.tool}</div>
                      <div className={styles.subTaskMeta}>
                        {selectedEvent?.message || (lang === 'zh' ? '等待调度…' : 'queued…')}
                      </div>
                    </div>
                  </div>
                </div>

                {isGroup && !selectedSubStep && (
                  <div className={styles.subSteps}>
                    <div className={styles.eyebrow} style={{ marginBottom: 10 }}>
                      {lang === 'zh' ? '子分析' : 'Sub-analyses'}
                    </div>
                    <ol className={styles.subStepList}>
                      {visibleStep.backendSteps.map((bs, i) => {
                        const def = PIPELINE.find((s) => s.num === bs)!
                        const ev = stepEvents[bs]
                        const status: Status = (ev?.status as Status) ?? 'pending'
                        return (
                          <li key={bs} className={styles.subStepItem}>
                            <button
                              type="button"
                              className={styles.subStepButton}
                              onClick={() => setSelectedSubStep(bs)}
                            >
                              <span className={styles.subStepNum}>
                                {String(selectedVisibleStep).padStart(2, '0')}.{i + 1}
                              </span>
                              <span>{def.name[lang]}</span>
                              <span className={styles.subStepStatus}>
                                {status === 'running'
                                  ? `${Math.round(ev?.progress_pct ?? 0)}%`
                                  : t(`status.${status}`)}
                              </span>
                            </button>
                          </li>
                        )
                      })}
                    </ol>
                  </div>
                )}

                {selectedReportStep?.subSections && selectedReportStep.subSections.length > 0 && !isGroup && (
                  <div className={styles.subSteps}>
                    <div className={styles.eyebrow} style={{ marginBottom: 10 }}>
                      {lang === 'zh' ? '子步骤' : 'Sub-steps'}
                    </div>
                    <ol className={styles.subStepList}>
                      {selectedReportStep.subSections.map((sub, i) => (
                        <li key={sub.id} className={styles.subStepItem}>
                          <span className={styles.subStepNum}>
                            {String(selectedVisibleStep).padStart(2, '0')}.{i + 1}
                          </span>
                          <span>{t(sub.labelKey)}</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                )}

                {selectedEvent?.status === 'done' && !runningEvent ? (
                  <div className={styles.subTask}>
                    <Button
                      variant="outline"
                      leading={<RotateCcw size={13} />}
                      onClick={() => setEditOpen(true)}
                    >
                      {lang === 'zh' ? '重新运行此步' : 'Re-run this step'}
                    </Button>
                    <p className={styles.subTaskMeta} style={{ marginTop: 8 }}>
                      {lang === 'zh'
                        ? '用最新参数/代码重跑此步；其下游步骤会标记为 stale，随后可「继续运行剩余步」跑到报告。'
                        : 'Re-runs with the latest params/code; downstream steps get marked stale, then "Resume stale steps" finishes the pipeline.'}
                    </p>
                  </div>
                ) : (
                  <div className={styles.etaBlock}>
                    <span className={styles.etaBig}>~{remainingMin}</span>
                    <span className={styles.etaLabel}>
                      {lang === 'zh' ? '分钟剩余 · 整体完成 ' : 'min remaining · overall '}
                      <span style={{ color: 'var(--stain-jade-2)', fontWeight: 600 }}>{overallPct}%</span>
                    </span>
                  </div>
                )}
              </>
            )}
          </div>
        </section>
      </div>

      <section className={styles.card}>
        <PipelineTrack stepEvents={stepEvents} activeStep={selectedVisibleStep} onSelect={onSelectVisible} />
      </section>

      <section className={styles.card} style={{ padding: 0, overflow: 'hidden' }}>
        <button className={styles.logToggle} onClick={() => setLogOpen((o) => !o)}>
          <span className={styles.eyebrow}>{lang === 'zh' ? '实时日志' : 'Live log'}</span>
          <span className={styles.pulseDot} />
          <span className={styles.mono}>{stepLog?.lines.length ?? 0} {lang === 'zh' ? '行' : 'lines'}</span>
          <span style={{ flex: 1 }} />
          <ChevronDown size={16} color="var(--ink-dim)" style={{ transform: logOpen ? 'rotate(180deg)' : 'none', transition: 'transform 200ms' }} />
        </button>
        {logOpen && (
          <div style={{ padding: '0 var(--s-5) var(--s-5)' }}>
            <LogDrawer step={effectiveBackendStep} lines={stepLog?.lines ?? []} droppedFromHead={stepLog?.droppedFromHead ?? 0} />
          </div>
        )}
      </section>

      <div className={styles.chipRow}>
        <ToggleChip icon={<Bell size={13} />} label={lang === 'zh' ? '完成后通知我' : 'Notify when done'} />
        <ToggleChip icon={<Globe size={13} />} label={lang === 'zh' ? '后台运行' : 'Run in background'} />
      </div>

      {editOpen && selectedDef && (
        <EditStepRetryModal
          step={failedEvent?.step ?? effectiveBackendStep}
          onClose={() => setEditOpen(false)}
          onRetry={() => { setEditOpen(false); void restartFrom(failedEvent?.step ?? effectiveBackendStep) }}
          lang={lang}
        />
      )}
    </div>
  )
}

function FloatingAnnot({ label, color, style }: { label: string; color: string; style: React.CSSProperties }) {
  return (
    <div className={styles.floatAnnot} style={{ color: `var(--stain-${color})`, ...style }}>
      <span className={styles.floatDot} style={{ background: `var(--stain-${color})` }} />
      {label}
    </div>
  )
}

function BigMetric({ value, label, accent, last }: { value: string; label: string; accent?: string; last?: boolean }) {
  return (
    <div className={`${styles.bigMetric} ${last ? styles.bigMetricLast : ''}`}>
      <div className={styles.bigMetricVal} style={accent ? { color: `var(--stain-${accent})` } : undefined}>{value}</div>
      <div className={styles.eyebrow} style={{ fontSize: 9, marginTop: 4 }}>{label}</div>
    </div>
  )
}

function ToggleChip({ icon, label }: { icon: React.ReactNode; label: string }) {
  const [on, setOn] = useState(true)
  return (
    <button type="button" className={`${styles.chip} ${on ? styles.chipOn : ''}`} onClick={() => setOn((o) => !o)}>
      {icon}
      {label}
    </button>
  )
}

function EditStepRetryModal({
  step, onClose, onRetry, lang,
}: { step: number; onClose: () => void; onRetry: () => void; lang: 'zh' | 'en' }) {
  const stepDef = PIPELINE.find((s) => s.num === step)
  const basicParams = stepDef?.params.filter((p) => !p.advanced).slice(0, 3) ?? []
  return (
    <div className={styles.modalOverlay} onClick={onClose}>
      <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
        <div className={styles.modalHead}>
          <div className={styles.eyebrow}>
            {lang === 'zh' ? `从 Step ${step} 重新运行` : `Retry from Step ${step}`}
          </div>
          <h3 className={styles.modalTitle}>{stepDef?.name[lang]}</h3>
        </div>
        <div className={styles.modalBody}>
          <div className={styles.modalNotice}>
            <div className={styles.modalNoticeRow}>
              <Check size={13} color="var(--stain-jade-2)" />
              <span>
                {lang === 'zh'
                  ? `前 ${step - 1} 步成功，不会重跑`
                  : `Previous ${step - 1} step(s) succeeded — will be skipped`}
              </span>
            </div>
            <div className={styles.modalNoticeMeta}>
              {lang === 'zh' ? '预计耗时 ' : 'Estimated time '}
              <span className={styles.mono}>~{stepDef?.eta_min} {lang === 'zh' ? '分钟' : 'min'}</span>
            </div>
          </div>

          <div className={styles.eyebrow} style={{ marginBottom: 10 }}>
            {lang === 'zh' ? '当前参数' : 'Current parameters'}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {basicParams.map((p) => (
              <div key={p.id} className={styles.modalParam}>
                <span style={{ fontSize: 12, color: 'var(--ink-mid)' }}>{p.label[lang]}</span>
                <span className={styles.mono} style={{ fontWeight: 600 }}>{String(p.default)}</span>
              </div>
            ))}
          </div>
        </div>
        <div className={styles.modalFooter}>
          <Button variant="ghost" onClick={onClose}>{lang === 'zh' ? '取消' : 'Cancel'}</Button>
          <Button leading={<RotateCcw size={13} />} onClick={onRetry}>
            {lang === 'zh' ? '从此步重新运行' : 'Retry from this step'}
          </Button>
        </div>
      </div>
    </div>
  )
}
