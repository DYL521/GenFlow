'use client'
import { useEffect, useMemo, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import useSWR from 'swr'
import { Pause, X, Activity } from 'lucide-react'
import { Button } from '@/components/primitives/Button'
import { Pill, type PillTone } from '@/components/primitives/Pill'
import { Spinner } from '@/components/primitives/Spinner'
import { PipelineTrack } from '@/components/business/PipelineTrack'
import { SpecimenViz } from '@/components/business/SpecimenViz'
import { LogDrawer } from '@/components/business/LogDrawer'
import { FailureCard } from '@/components/business/FailureCard'
import { useLang, useT } from '@/lib/i18n'
import { useProgress } from '@/lib/useProgress'
import { getProject, runStep, cancelRun, type Project } from '@/lib/api'
import { PIPELINE } from '@/lib/mock/pipeline'
import { toastBus } from '@/lib/toast-bus'
import styles from './styles.module.css'

const STATUS_TONE: Record<string, PillTone> = {
  idle: 'neutral',
  running: 'coral',
  completed: 'jade',
  failed: 'rose',
  stale: 'amber',
  partial: 'indigo',
}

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
  const { steps: stepEvents, logsByStep, connected, ensureLogLoaded } = useProgress(id)

  const [selectedStep, setSelectedStep] = useState<number>(1)
  const [retrying, setRetrying] = useState(false)
  const [startedAt] = useState(() => Date.now())
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [])

  useEffect(() => {
    // Auto-follow the running step
    const running = Object.values(stepEvents).find((s) => s.status === 'running')
    if (running) setSelectedStep(running.step)
    else {
      const failed = Object.values(stepEvents).find((s) => s.status === 'failed')
      if (failed) setSelectedStep(failed.step)
    }
  }, [stepEvents])

  useEffect(() => {
    void ensureLogLoaded(selectedStep)
  }, [selectedStep, ensureLogLoaded])

  const failedEvent = useMemo(
    () => Object.values(stepEvents).find((s) => s.status === 'failed'),
    [stepEvents]
  )
  const doneCount = useMemo(
    () => Object.values(stepEvents).filter((s) => s.status === 'done').length,
    [stepEvents]
  )
  const progress = doneCount / PIPELINE.length

  const restartFrom = async (stepNum: number) => {
    setRetrying(true)
    try {
      await runStep(id, stepNum, true)
      await mutate()
      toastBus.emit({ type: 'success', message: lang === 'zh' ? '已重启' : 'Restarted' })
    } catch (e) {
      const detail = (e as { response?: { data?: { detail?: string } } })?.response?.data?.detail
      toastBus.emit({ type: 'error', message: detail || 'Restart failed' })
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

  if (!project) {
    return <div style={{ display: 'grid', placeItems: 'center', padding: 80 }}><Spinner size={24} /></div>
  }

  const selectedDef = PIPELINE.find((s) => s.num === selectedStep)
  const selectedEvent = stepEvents[selectedStep]
  const stepLog = logsByStep[selectedStep]
  const elapsed = (now - startedAt) / 1000

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <div>
          <h1 className={styles.title}>{project.name}</h1>
          <div className={styles.metrics}>
            <div className={styles.metric}>
              <span className={styles.metricVal}>
                <Pill tone={STATUS_TONE[project.display_status] ?? 'neutral'} soft dot>
                  {t(`status.${project.display_status}`)}
                </Pill>
              </span>
              <span className={styles.metricLabel}>{lang === 'zh' ? '状态' : 'Status'}</span>
            </div>
            <div className={styles.metric}>
              <span className={styles.metricVal}>{doneCount} / {PIPELINE.length}</span>
              <span className={styles.metricLabel}>{lang === 'zh' ? '步骤' : 'Steps'}</span>
            </div>
            <div className={styles.metric}>
              <span className={styles.metricVal}>{fmtElapsed(elapsed)}</span>
              <span className={styles.metricLabel}>{t('run.elapsed')}</span>
            </div>
            <div className={styles.metric}>
              <span className={styles.metricVal}>
                <Activity size={14} style={{ verticalAlign: 'middle', color: connected ? 'var(--success)' : 'var(--ink-dim)' }} />{' '}
                {connected ? 'live' : 'offline'}
              </span>
              <span className={styles.metricLabel}>{lang === 'zh' ? '连接' : 'Stream'}</span>
            </div>
          </div>
        </div>
        <div className={styles.actions}>
          {project.pipeline_status === 'running' && (
            <Button variant="outline" leading={<Pause size={14} />} disabled>
              {t('run.pause')}
            </Button>
          )}
          {project.pipeline_status === 'running' && (
            <Button variant="danger" leading={<X size={14} />} onClick={stop}>
              {t('run.stop')}
            </Button>
          )}
          {project.display_status === 'completed' && (
            <Button href={`/projects/${id}/result`}>
              {lang === 'zh' ? '查看报告' : 'View report'}
            </Button>
          )}
        </div>
      </header>

      {failedEvent && (
        <FailureCard
          step={failedEvent.step}
          error={failedEvent.message || ''}
          onRetry={() => restartFrom(failedEvent.step)}
          onCancel={stop}
          retrying={retrying}
        />
      )}

      <div className={styles.layout}>
        <div className={styles.main}>
          <div className={styles.card} style={{ padding: 0 }}>
            <SpecimenViz progress={progress} label={selectedDef ? `Step ${selectedStep} · ${selectedDef.name[lang]}` : undefined} />
          </div>
          <div className={styles.card}>
            <PipelineTrack
              stepEvents={stepEvents}
              activeStep={selectedStep}
              onSelect={setSelectedStep}
            />
          </div>
          {selectedDef && (
            <div className={styles.card}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, marginBottom: 12 }}>
                <div>
                  <h3 style={{ margin: 0, fontFamily: 'var(--ff-display)', fontSize: 18, fontWeight: 600 }}>
                    {String(selectedDef.num).padStart(2, '0')} · {selectedDef.name[lang]}
                  </h3>
                  <p style={{ margin: '4px 0 0', color: 'var(--ink-mid)', fontSize: 13 }}>
                    {selectedEvent?.message || selectedDef.description[lang]}
                  </p>
                </div>
                <Pill
                  tone={STATUS_TONE[selectedEvent?.status ?? 'pending'] ?? 'neutral'}
                  soft
                >
                  {selectedEvent?.status ?? 'pending'}
                </Pill>
              </div>
              <LogDrawer
                step={selectedStep}
                lines={stepLog?.lines ?? []}
                droppedFromHead={stepLog?.droppedFromHead ?? 0}
              />
            </div>
          )}
        </div>

        <aside className={styles.side}>
          <div className={styles.card}>
            <div style={{ fontFamily: 'var(--ff-mono)', fontSize: 11, letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--ink-dim)', marginBottom: 12 }}>
              {lang === 'zh' ? '阶段进度' : 'Phase progress'}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {(['core', 'compare', 'subtype', 'output'] as const).map((phase) => {
                const phaseSteps = PIPELINE.filter((s) => s.phase === phase)
                const done = phaseSteps.filter((s) => stepEvents[s.num]?.status === 'done').length
                return (
                  <div key={phase} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                    <span style={{ fontSize: 13, color: 'var(--ink-mid)' }}>{t(`run.phase.${phase}`)}</span>
                    <span style={{ fontFamily: 'var(--ff-mono)', fontSize: 13, color: 'var(--ink)' }}>
                      {done} / {phaseSteps.length}
                    </span>
                  </div>
                )
              })}
            </div>
          </div>
          <div className={styles.card}>
            <div style={{ fontFamily: 'var(--ff-mono)', fontSize: 11, letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--ink-dim)', marginBottom: 12 }}>
              {lang === 'zh' ? '快捷操作' : 'Quick actions'}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <Button variant="ghost" block onClick={() => router.push(`/projects/${id}/annotation`)}>
                {t('ann.title')}
              </Button>
              <Button variant="ghost" block onClick={() => router.push(`/projects/${id}/result`)}>
                {t('res.title')}
              </Button>
            </div>
          </div>
        </aside>
      </div>
    </div>
  )
}
