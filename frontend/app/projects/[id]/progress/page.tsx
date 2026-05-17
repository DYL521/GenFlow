'use client'
import { useEffect, useState, useCallback, useRef } from 'react'
import { useParams, useRouter } from 'next/navigation'
import {
  Button, Spin, Tag, Tooltip, Switch, Input, InputNumber,
  Select, message, Popconfirm, Divider, Badge, Drawer, Modal,
} from 'antd'
import {
  PlayCircleOutlined, ReloadOutlined, DownloadOutlined,
  FileOutlined, PictureOutlined, FileTextOutlined, TableOutlined,
  LeftOutlined, CheckCircleFilled, CloseCircleFilled,
  LoadingOutlined, ClockCircleOutlined, UploadOutlined, WarningOutlined,
  DatabaseOutlined, DeleteOutlined, ExclamationCircleOutlined, StopOutlined,
} from '@ant-design/icons'
import AuthGuard from '@/components/AuthGuard'
import LogPanel from '@/components/LogPanel'
import { useProgress } from '@/lib/useProgress'
import type { LogLine, StepEvent } from '@/lib/useProgress'
import {
  getProject, listSteps, updateStepParams, resetStepParams,
  runStep, runProject, cancelRun, resetRun, getCurrentRun,
  stepFileUrl, recommendParams, deleteSample,
  type Project, type StepCache, type ParamSchema,
} from '@/lib/api'

const STATUS_META: Record<string, { color: string; icon: React.ReactNode; label: string }> = {
  pending: { color: '#555',    icon: <ClockCircleOutlined />,  label: '等待中' },
  ready:   { color: '#1677ff', icon: <PlayCircleOutlined />,   label: '就绪' },
  running: { color: '#fa8c16', icon: <LoadingOutlined spin />,  label: '运行中' },
  done:    { color: '#52c41a', icon: <CheckCircleFilled />,    label: '完成' },
  failed:  { color: '#ff4d4f', icon: <CloseCircleFilled />,    label: '失败' },
  stale:   { color: '#fa8c16', icon: <WarningOutlined />,      label: '过时' },
  skipped: { color: '#888',    icon: <ClockCircleOutlined />,  label: '跳过' },
}

const FILE_ICON: Record<string, React.ReactNode> = {
  rds: <FileOutlined />, png: <PictureOutlined />, pdf: <FileTextOutlined />,
  csv: <TableOutlined />, html: <FileTextOutlined />, log: <FileTextOutlined />,
}

const fmtSize = (b: number) => b < 1048576 ? `${(b/1024).toFixed(1)} KB` : `${(b/1048576).toFixed(1)} MB`
const fmtDur  = (s?: number) => !s ? '' : s < 60 ? `${s.toFixed(0)}s` : `${Math.floor(s/60)}m ${Math.floor(s%60)}s`

function ParamEditor({ schema, value, onChange, expertMode, recommendations }: {
  schema: ParamSchema[]; value: Record<string, unknown>
  onChange: (k: string, v: unknown) => void; expertMode: boolean
  recommendations?: Record<string, unknown>
}) {
  const shown = expertMode ? schema : schema.slice(0, 3)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {shown.map(p => {
        const rec = recommendations?.[p.key]
        return (
          <div key={p.key}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4, alignItems: 'center' }}>
              <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>{p.label}</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {rec !== undefined && (
                  <Tooltip title={`系统建议值：${rec}`}>
                    <span
                      onClick={() => onChange(p.key, rec)}
                      style={{ fontSize: 10, background: 'rgba(0,207,170,0.15)', color: 'var(--accent)',
                               borderRadius: 4, padding: '1px 6px', cursor: 'pointer', userSelect: 'none' }}>
                      建议 {String(rec)}
                    </span>
                  </Tooltip>
                )}
                <Tooltip title={p.desc}><span style={{ fontSize: 11, color: 'var(--accent)', cursor: 'help' }}>?</span></Tooltip>
              </div>
            </div>
            {p.type === 'bool' ? (
              <Switch checked={!!value[p.key]} onChange={v => onChange(p.key, v)} size="small" />
            ) : p.type === 'select' ? (
              <Select value={value[p.key] as string} onChange={v => onChange(p.key, v)}
                options={p.options?.map(o => ({ label: o, value: o }))} size="small" style={{ width: '100%' }} />
            ) : p.type === 'int' ? (
              <InputNumber value={value[p.key] as number} onChange={v => onChange(p.key, v)}
                size="small" style={{ width: '100%' }} precision={0} />
            ) : p.type === 'float' ? (
              <InputNumber value={value[p.key] as number} onChange={v => onChange(p.key, v)}
                size="small" style={{ width: '100%' }} step={0.05} />
            ) : (
              <Input value={(value[p.key] as string) ?? ''} onChange={e => onChange(p.key, e.target.value)} size="small" />
            )}
          </div>
        )
      })}
      {!expertMode && schema.length > 3 && (
        <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>专家模式可查看全部 {schema.length} 个参数</div>
      )}
    </div>
  )
}

// Live banner shown above a running step's controls. Keeps the operator
// oriented during long bioinfo steps that produce only sporadic stdout.
function RunningBanner({ message, pct, startedAt }: {
  message?: string
  pct: number
  startedAt?: string
}) {
  // Re-render every second so elapsed time updates live, without polling.
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const id = setInterval(() => setTick(t => t + 1), 1000)
    return () => clearInterval(id)
  }, [])
  // Touch `tick` so React doesn't memoize this away.
  void tick

  const elapsed = startedAt
    ? Math.max(0, Math.floor((Date.now() - new Date(startedAt).getTime()) / 1000))
    : 0
  const hh = Math.floor(elapsed / 3600)
  const mm = Math.floor((elapsed % 3600) / 60)
  const ss = elapsed % 60
  const elapsedStr = hh > 0 ? `${hh}h ${mm}m ${ss}s` : mm > 0 ? `${mm}m ${ss}s` : `${ss}s`

  // Filter out the initial bootstrap chatter; keep silent until R gives us
  // something more specific.
  const cleanMsg = message && !/^Starting .* \.\.\.$/.test(message) ? message : null

  return (
    <div style={{
      background: 'rgba(77,136,255,0.08)',
      border: '1px solid rgba(77,136,255,0.3)',
      borderRadius: 8,
      padding: '12px 16px',
      display: 'flex',
      flexDirection: 'column',
      gap: 8,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <LoadingOutlined spin style={{ color: '#4d88ff', fontSize: 16 }} />
        <div style={{ flex: 1, fontSize: 13, color: 'var(--text)', minHeight: 18 }}>
          {cleanMsg ?? <span style={{ color: 'var(--text-dim)', fontStyle: 'italic' }}>等待 R 进程首条进度信息…</span>}
        </div>
        <span style={{ fontSize: 12, color: 'var(--text-dim)', fontVariantNumeric: 'tabular-nums' }}>
          已运行 {elapsedStr}
        </span>
        {pct > 0 && (
          <span style={{ fontSize: 12, color: '#4d88ff', fontWeight: 600, minWidth: 40, textAlign: 'right' }}>
            {pct}%
          </span>
        )}
      </div>
      {pct > 0 && (
        <div style={{ height: 3, background: 'rgba(255,255,255,0.06)', borderRadius: 2, overflow: 'hidden' }}>
          <div style={{
            height: '100%',
            width: `${Math.min(100, pct)}%`,
            background: '#4d88ff',
            transition: 'width 0.3s ease',
          }} />
        </div>
      )}
    </div>
  )
}


function StepDetail({
  step, projectId, expertMode, onUpdated, project, allSteps, projectRunning,
  logLines, logDropped, liveEvent, onBeforeRun,
}: {
  step: StepCache; projectId: string; expertMode: boolean; onUpdated: () => void
  project: Project | null; allSteps: StepCache[]; projectRunning: boolean
  logLines: LogLine[]
  logDropped: number
  liveEvent?: StepEvent
  /** Called right before a successful runStep — used by the page to clear stale logs + enable auto-follow. */
  onBeforeRun?: (step: number) => void
}) {
  const [params, setParams]   = useState<Record<string, unknown>>({ ...step.params })
  const [saving, setSaving]   = useState(false)
  const [running, setRunning] = useState(false)
  const [dirty, setDirty]     = useState(false)
  const [recs, setRecs]       = useState<Record<string, unknown>>({})

  useEffect(() => { setParams({ ...step.params }); setDirty(false) }, [step.step, step.params])
  useEffect(() => {
    if (step.param_schema.length === 0) return
    recommendParams(projectId, step.step)
      .then(r => setRecs(r.recommendations))
      .catch(() => setRecs({}))
  }, [projectId, step.step, step.param_schema.length])

  const handleChange = (k: string, v: unknown) => { setParams(p => ({ ...p, [k]: v })); setDirty(true) }

  const saveParams = async () => {
    setSaving(true)
    try {
      await updateStepParams(projectId, step.step, params)
      setDirty(false)
      message.success(projectRunning ? '参数已保存（将在下次运行时生效）' : '参数已保存')
    } catch { message.error('保存失败') }
    setSaving(false)
  }

  const handleResetParams = async () => {
    try {
      const u = await resetStepParams(projectId, step.step) as StepCache
      setParams({ ...u.params }); setDirty(false); message.success('已重置'); onUpdated()
    } catch { message.error('重置失败') }
  }

  const handleRun = async (force = false) => {
    if (dirty) { message.warning('请先保存参数'); return }
    if (!force) {
      if (!project?.grouping || project.grouping.samples.length === 0) {
        message.error('请先上传样本数据并完成分组配置后再运行分析')
        return
      }
      if (step.step > 1) {
        const prev = allSteps.find(s => s.step === step.step - 1)
        if (prev && !['done', 'skipped'].includes(prev.status)) {
          message.error(`请先完成 Step ${step.step - 1}（${prev.name}）再运行此步`)
          return
        }
      }
    }
    // Wipe this step's stale log buffer so the new run starts clean.
    onBeforeRun?.(step.step)
    setRunning(true)
    try { await runStep(projectId, step.step, force); message.success(`步骤 ${step.step} 已加入队列`); onUpdated() }
    catch (e: unknown) {
      message.error((e as { response?: { data?: { detail?: string } } })?.response?.data?.detail || '启动失败')
    }
    setRunning(false)
  }

  const canRun = !projectRunning &&
    (['ready', 'failed', 'stale'].includes(step.status) || (step.status === 'pending' && step.step === 1))
  const sm = STATUS_META[step.status] ?? STATUS_META.pending

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ fontSize: 17, fontWeight: 700 }}>Step {step.step}. {step.name}</span>
          {step.stale && <Tag color="orange" style={{ fontSize: 11 }}>上游已更新</Tag>}
        </div>
        <Tag icon={sm.icon} color={sm.color} style={{ fontSize: 12, padding: '2px 10px' }}>
          {sm.label}{step.duration_seconds ? ` · ${fmtDur(step.duration_seconds)}` : ''}
        </Tag>
      </div>

      {step.run_count > 0 && (
        <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>
          已运行 {step.run_count} 次{step.last_started_at ? ` · 最近: ${new Date(step.last_started_at).toLocaleString()}` : ''}
        </div>
      )}

      {step.status === 'running' && (
        <RunningBanner
          message={liveEvent?.message}
          pct={liveEvent?.progress_pct ?? 0}
          startedAt={step.last_started_at}
        />
      )}

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        {step.status === 'running' ? (
          <Button icon={<LoadingOutlined />} disabled>运行中…</Button>
        ) : projectRunning ? (
          <Tooltip title="流水线正在运行中，请等待当前步骤完成">
            <Button icon={<LoadingOutlined spin />} disabled>流水线运行中</Button>
          </Tooltip>
        ) : (
          <>
            {canRun && (
              <Button type="primary" icon={<PlayCircleOutlined />} onClick={() => handleRun(false)} loading={running}
                style={{ background: 'var(--accent)', borderColor: 'var(--accent)', color: '#030d0a' }}>
                {step.status === 'done' ? '重新运行' : '运行此步'}
              </Button>
            )}
            {step.status === 'done' && (
              <Popconfirm title="重跑将标记下游步骤为过时，是否继续？" onConfirm={() => handleRun(true)}>
                <Button icon={<ReloadOutlined />} size="small">强制重跑</Button>
              </Popconfirm>
            )}
          </>
        )}
        {dirty && <Button type="primary" ghost onClick={saveParams} loading={saving}>保存参数</Button>}
        <Button size="small" onClick={handleResetParams} style={{ marginLeft: 'auto' }}>重置默认</Button>
      </div>

      {step.status === 'failed' && step.error_message && (
        <div style={{ background: '#2a0a0a', border: '1px solid #5c1a1a', borderRadius: 6, padding: 12 }}>
          <div style={{ color: '#ff7875', fontSize: 12, fontWeight: 600, marginBottom: 6 }}>错误摘要</div>
          <pre style={{ color: '#ffa39e', fontSize: 11, whiteSpace: 'pre-wrap', wordBreak: 'break-all', maxHeight: 150, overflow: 'auto', margin: 0 }}>
            {step.error_message}
          </pre>
          {step.log_key && (
            <a href={stepFileUrl(projectId, step.step, step.log_key)} download
              style={{ display: 'block', marginTop: 8, fontSize: 12, color: '#ff7875' }}>
              <DownloadOutlined /> 下载完整日志
            </a>
          )}
        </div>
      )}

      <Divider style={{ margin: '4px 0' }} />

      {step.param_schema.length > 0 && (
        <div>
          <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-dim)', marginBottom: 10 }}>参数配置</div>
          <ParamEditor schema={step.param_schema} value={params} onChange={handleChange} expertMode={expertMode} recommendations={recs} />
        </div>
      )}

      {step.outputs.length > 0 && (
        <>
          <Divider style={{ margin: '4px 0' }} />
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-dim)', marginBottom: 8 }}>
              输出文件 ({step.outputs.length})
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {step.outputs.map(f => (
                <div key={f.key} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                  background: 'var(--bg)', borderRadius: 4, padding: '6px 10px', border: '1px solid var(--border)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                    <span style={{ color: 'var(--accent)', flexShrink: 0 }}>{FILE_ICON[f.file_type] ?? <FileOutlined />}</span>
                    <span style={{ fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.filename}</span>
                    <span style={{ fontSize: 11, color: 'var(--text-dim)', flexShrink: 0 }}>{fmtSize(f.size_bytes)}</span>
                  </div>
                  <a href={stepFileUrl(projectId, step.step, f.key)} download={f.filename}
                    style={{ color: 'var(--text-dim)', flexShrink: 0, marginLeft: 8 }}><DownloadOutlined /></a>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {(step.status === 'running' || step.status === 'done' || step.status === 'failed') && (
        <>
          <Divider style={{ margin: '4px 0' }} />
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-dim)', marginBottom: 8 }}>
              运行日志
              {step.status === 'running' && (
                <span style={{ marginLeft: 8, color: 'var(--accent)', fontWeight: 400 }}>实时更新中…</span>
              )}
            </div>
            <LogPanel
              projectId={projectId}
              step={step.step}
              status={step.status}
              lines={logLines}
              droppedFromHead={logDropped}
            />
          </div>
        </>
      )}
    </div>
  )
}

export default function ProgressPage() {
  const { id } = useParams<{ id: string }>()
  const router  = useRouter()
  const [project, setProject]           = useState<Project | null>(null)
  const [steps, setSteps]               = useState<StepCache[]>([])
  const [selected, setSelected]         = useState<number>(1)
  const [expertMode, setExpertMode]     = useState(false)
  const [launching, setLaunching]       = useState(false)
  const [sampleDrawer, setSampleDrawer] = useState(false)
  const [deletingId, setDeletingId]     = useState<string | null>(null)
  const [currentRunIsZombie, setCurrentRunIsZombie] = useState(false)
  // Auto-follow: when ON, the right pane auto-jumps to whichever step is
  // currently running. Defaults ON so kicking off a pipeline "just works".
  // Goes OFF whenever the user manually clicks a step that isn't the
  // running one — they're inspecting history, don't yank them away.
  const [autoFollow, setAutoFollow] = useState(true)
  const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const { steps: liveEvents, logsByStep, ensureLogLoaded, clearLogs } = useProgress(id)

  const refresh = useCallback(async () => {
    try {
      const [proj, ss] = await Promise.all([getProject(id), listSteps(id)])
      setProject(proj); setSteps(ss)
      // Check current run for zombie status
      if (proj.current_run_id) {
        const run = await getCurrentRun(id)
        setCurrentRunIsZombie(run?.is_zombie ?? false)
      } else {
        setCurrentRunIsZombie(false)
      }
    } catch { /* ignore */ }
  }, [id])

  useEffect(() => { refresh() }, [refresh])

  useEffect(() => {
    if (!Object.keys(liveEvents).length) return
    setSteps(prev => prev.map(s => {
      const ev = liveEvents[s.step]; if (!ev) return s
      return { ...s,
        status: ev.status === 'running' ? 'running' : ev.status === 'done' ? 'done' : ev.status === 'failed' ? 'failed' : s.status,
        error_message: ev.status === 'failed' ? ev.message : s.error_message,
      }
    }))
  }, [liveEvents])

  useEffect(() => {
    ensureLogLoaded(selected)
  }, [selected, ensureLogLoaded])

  // Auto-follow: snap `selected` to whichever step is currently running.
  // Skip when autoFollow is off (user is inspecting an older step).
  // Use a separate effect (vs piggybacking on the merge above) so it
  // re-fires every time a step transitions running, not on every WS frame.
  const runningStep = Object.values(liveEvents).find(ev => ev.status === 'running')?.step
  useEffect(() => {
    if (!autoFollow) return
    if (runningStep && runningStep !== selected) setSelected(runningStep)
  }, [autoFollow, runningStep, selected])

  useEffect(() => {
    const running = steps.some(s => s.status === 'running') || project?.pipeline_status === 'running'
    if (running && !pollingRef.current) {
      pollingRef.current = setInterval(refresh, 5000)
    } else if (!running && pollingRef.current) {
      clearInterval(pollingRef.current); pollingRef.current = null; refresh()
    }
    return () => { if (pollingRef.current) { clearInterval(pollingRef.current); pollingRef.current = null } }
  }, [steps, project, refresh])

  const handleCancel = async () => {
    if (!project?.current_run_id) return
    try {
      await cancelRun(id, project.current_run_id)
      message.success('已发送取消指令')
      await refresh()
    } catch { message.error('取消失败') }
  }

  const handleResetZombie = async () => {
    if (!project?.current_run_id) return
    try {
      await resetRun(id, project.current_run_id)
      message.success('已重置僵尸任务')
      await refresh()
    } catch (e: unknown) {
      message.error((e as { response?: { data?: { detail?: string } } })?.response?.data?.detail || '重置失败')
    }
  }

  const handleDeleteSample = (sampleId: string, sampleName: string) => {
    if (isRunning) {
      message.warning('分析正在运行中，请等待完成后再删除样本')
      return
    }
    const anyDone = steps.some(s => ['done', 'failed', 'stale'].includes(s.status))
    const stepsDoneCount = steps.filter(s => s.status === 'done').length

    const doDelete = async (resetSteps: boolean) => {
      setDeletingId(sampleId)
      try {
        await deleteSample(id, sampleId, resetSteps)
        message.success(`已删除样本 ${sampleName}`)
        await refresh()
      } catch {
        message.error('删除失败，请重试')
      } finally {
        setDeletingId(null)
      }
    }

    if (!anyDone) {
      Modal.confirm({
        title: `删除样本 "${sampleName}"`,
        content: '将从项目中移除该样本的所有文件，此操作不可撤销。',
        okText: '确认删除', cancelText: '取消',
        okButtonProps: { danger: true },
        onOk: () => doDelete(false),
      })
    } else {
      Modal.confirm({
        title: `删除样本 "${sampleName}"`,
        icon: <ExclamationCircleOutlined style={{ color: '#fa8c16' }} />,
        content: (
          <div>
            <p>已有 <strong>{stepsDoneCount}</strong> 个步骤运行完成，删除此样本后相关分析结果将不再准确。</p>
            <p style={{ color: '#fa8c16', fontSize: 13 }}>建议同时重置所有步骤，以便重新运行完整分析。</p>
          </div>
        ),
        okText: '删除并重置步骤', cancelText: '取消',
        okButtonProps: { danger: true },
        onOk: () => doDelete(true),
        footer: (_, { OkBtn, CancelBtn }) => (
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <CancelBtn />
            <Button danger onClick={() => { Modal.destroyAll(); doDelete(false) }}>仅删除文件</Button>
            <OkBtn />
          </div>
        ),
      })
    }
  }

  const handleRunAll = async () => {
    if (!project?.grouping || project.grouping.samples.length === 0) {
      message.error('请先上传样本数据并完成分组配置后再运行分析')
      return
    }
    // Reset UI so the new run feels fresh:
    //   • drop in-memory log buffers (stale lines from previous runs)
    //   • snap to step 1 so the user sees the starting step immediately
    //   • re-enable auto-follow so subsequent steps surface automatically
    clearLogs()
    setSelected(1)
    setAutoFollow(true)
    setLaunching(true)
    try { await runProject(id); message.success('全流程已启动'); setTimeout(refresh, 1000) }
    catch (e: unknown) {
      message.error((e as { response?: { data?: { detail?: string } } })?.response?.data?.detail || '启动失败')
    }
    setLaunching(false)
  }

  const selectedStep    = steps.find(s => s.step === selected)
  const isRunning       = (project?.pipeline_status === 'running') || steps.some(s => s.status === 'running')
  const canRunPipeline  = project?.can_run ?? false
  const allDone         = steps.length > 0 && steps.every(s => ['done', 'skipped'].includes(s.status))
  const overallStatus   = isRunning ? 'running' : steps.some(s => s.status === 'failed') ? 'failed' : allDone ? 'done' : 'pending'

  return (
    <AuthGuard>
      <div style={{ height: '100vh', display: 'flex', flexDirection: 'column', background: 'var(--bg)', overflow: 'hidden' }}>

        {/* 顶栏 */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          padding: '12px 24px', background: 'var(--bg-panel)', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <Button icon={<LeftOutlined />} size="small" onClick={() => router.push('/dashboard')}
              style={{ background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-dim)' }} />
            <span style={{ fontWeight: 700, fontSize: 15 }}>{project?.name ?? '分析流程'}</span>
            <Tag color={STATUS_META[overallStatus]?.color ?? '#555'}>{STATUS_META[overallStatus]?.label ?? ''}</Tag>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--text-dim)' }}>
              <span>专家模式</span>
              <Switch size="small" checked={expertMode} onChange={setExpertMode} />
            </div>
            <Button icon={<DatabaseOutlined />} size="small" onClick={() => setSampleDrawer(true)}
              style={{ background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-dim)' }}>
              管理样本
            </Button>
            {isRunning && project?.current_run_id && (
              <Popconfirm title="确认取消当前运行？" onConfirm={handleCancel}>
                <Button danger icon={<StopOutlined />} size="small">取消运行</Button>
              </Popconfirm>
            )}
            {currentRunIsZombie && (
              <Popconfirm title="任务心跳超时，强制重置？" onConfirm={handleResetZombie}>
                <Button danger ghost size="small">强制重置</Button>
              </Popconfirm>
            )}
            {allDone && (
              <Button onClick={() => router.push(`/projects/${id}/result`)}
                style={{ background: 'var(--accent)', border: 'none', color: '#030d0a', fontWeight: 600 }}>
                查看报告
              </Button>
            )}
            <Button type="primary" icon={<PlayCircleOutlined />} loading={launching}
              disabled={!canRunPipeline} onClick={handleRunAll}>
              {isRunning ? '运行中…' : '运行全流程'}
            </Button>
          </div>
        </div>

        {/* 未配置数据提示 */}
        {project && !project.grouping && (
          <div style={{ background: '#2a1a00', borderBottom: '1px solid #5c3a00',
            padding: '10px 24px', display: 'flex', alignItems: 'center', gap: 12, flexShrink: 0 }}>
            <WarningOutlined style={{ color: '#fa8c16', fontSize: 16 }} />
            <span style={{ color: '#fa8c16', fontSize: 13 }}>
              尚未上传样本数据和配置分组——请先完成项目设置后再运行分析
            </span>
            <Button size="small" icon={<UploadOutlined />}
              onClick={() => router.push('/projects/new')}
              style={{ marginLeft: 8, background: '#5c3a00', border: '1px solid #8c5a00', color: '#fa8c16' }}>
              上传数据 / 新建项目
            </Button>
          </div>
        )}

        {/* 双栏 */}
        <div style={{ flex: 1, display: 'flex', overflow: 'hidden', position: 'relative' }}>

          {/* Auto-follow status pill — floating, only when relevant */}
          {runningStep !== undefined && !autoFollow && (
            <div
              onClick={() => { setAutoFollow(true); setSelected(runningStep) }}
              title="点击：跟随当前正在运行的步骤"
              style={{
                position: 'absolute', top: 12, right: 20, zIndex: 5,
                background: 'rgba(77,136,255,0.92)', color: '#fff',
                padding: '6px 14px', borderRadius: 20, fontSize: 12, fontWeight: 600,
                cursor: 'pointer', boxShadow: '0 4px 14px rgba(0,0,0,0.45)',
                display: 'flex', alignItems: 'center', gap: 6,
                userSelect: 'none',
              }}>
              <LoadingOutlined spin /> 跟随 Step {runningStep}
            </div>
          )}


          {/* 左栏 */}
          <div style={{ width: 220, flexShrink: 0, background: 'var(--bg-panel)',
            borderRight: '1px solid var(--border)', overflowY: 'auto', padding: '12px 0' }}>
            {steps.length === 0 ? (
              <div style={{ textAlign: 'center', padding: 24 }}><Spin /></div>
            ) : steps.map(s => {
              const sm = STATUS_META[s.status] ?? STATUS_META.pending
              const active = s.step === selected
              const live = liveEvents[s.step]
              const isRunning = s.status === 'running'
              // Suppress the bootstrap "Starting <name>..." chatter — once we
              // have a more specific message from R it replaces this.
              const liveMsg = isRunning && live?.message
                && live.message !== `Starting ${live.step_name}...`
                ? live.message : null
              const pct = isRunning ? (live?.progress_pct ?? 0) : 0
              return (
                <div key={s.step} onClick={() => {
                  setSelected(s.step)
                  // Manual click on a non-running step = user is inspecting
                  // history; stop auto-jumping away. Clicking the running
                  // step instead re-engages follow.
                  setAutoFollow(s.step === runningStep)
                }}
                  style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '10px 16px',
                    cursor: 'pointer', background: active ? 'var(--bg)' : 'transparent',
                    borderLeft: `2px solid ${active ? 'var(--accent)' : 'transparent'}`, transition: 'all 0.15s' }}>
                  <span style={{ color: sm.color, fontSize: 14, flexShrink: 0, paddingTop: 1 }}>{sm.icon}</span>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <div style={{ fontSize: 12, fontWeight: active ? 600 : 400,
                        color: active ? 'var(--text)' : 'var(--text-dim)',
                        whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', flex: 1 }}>
                        {s.step}. {s.name}
                      </div>
                      {isRunning && pct > 0 && (
                        <span style={{ fontSize: 10, color: '#4d88ff', flexShrink: 0 }}>
                          {pct}%
                        </span>
                      )}
                    </div>
                    {liveMsg && (
                      <div title={liveMsg} style={{
                        fontSize: 10, color: '#4d88ff', marginTop: 3,
                        lineHeight: 1.35, overflow: 'hidden',
                        display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical',
                      }}>
                        {liveMsg}
                      </div>
                    )}
                    {s.stale && <div style={{ fontSize: 10, color: '#fa8c16', marginTop: 2 }}>上游已更新</div>}
                    {s.duration_seconds != null && s.status === 'done' && (
                      <div style={{ fontSize: 10, color: 'var(--text-dim)', marginTop: 2 }}>{fmtDur(s.duration_seconds)}</div>
                    )}
                  </div>
                  {isRunning && <Badge status="processing" style={{ flexShrink: 0, marginTop: 2 }} />}
                </div>
              )
            })}
          </div>

          {/* 右栏 */}
          <div style={{ flex: 1, overflowY: 'auto', padding: 28 }}>
            {selectedStep ? (
              <StepDetail key={selectedStep.step} step={selectedStep}
                projectId={id} expertMode={expertMode} onUpdated={refresh}
                project={project} allSteps={steps} projectRunning={isRunning}
                logLines={logsByStep[selectedStep.step]?.lines ?? []}
                logDropped={logsByStep[selectedStep.step]?.droppedFromHead ?? 0}
                liveEvent={liveEvents[selectedStep.step]}
                onBeforeRun={(s) => { clearLogs(s); setAutoFollow(true) }} />
            ) : (
              <div style={{ display: 'flex', justifyContent: 'center', paddingTop: 60 }}><Spin size="large" /></div>
            )}
          </div>
        </div>

      </div>

      {/* 管理样本抽屉 */}
      <Drawer
        title="管理样本"
        open={sampleDrawer}
        onClose={() => setSampleDrawer(false)}
        width={420}
        styles={{ body: { padding: '16px 24px' } }}
      >
        {isRunning && (
          <div style={{
            display: 'flex', alignItems: 'center', gap: 10,
            background: 'rgba(250,140,22,0.1)', border: '1px solid rgba(250,140,22,0.35)',
            borderRadius: 8, padding: '10px 14px', marginBottom: 16,
          }}>
            <LoadingOutlined spin style={{ color: '#fa8c16', flexShrink: 0 }} />
            <span style={{ fontSize: 13, color: '#fa8c16' }}>
              分析正在运行中，完成后才能删除样本
            </span>
          </div>
        )}
        {(!project?.grouping || project.grouping.samples.length === 0) ? (
          <div style={{ textAlign: 'center', padding: 48, color: 'var(--text-dim)', fontSize: 13 }}>
            暂无样本数据
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 4 }}>
              共 {project.grouping.samples.length} 个样本
            </div>
            {project.grouping.samples.map(s => (
              <div key={s.sample_id} style={{
                display: 'flex', alignItems: 'center', gap: 10,
                padding: '10px 14px', background: 'var(--bg-card)',
                border: '1px solid var(--border)', borderRadius: 8,
              }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {s.name}
                  </div>
                  {s.group && (
                    <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 2 }}>
                      分组：{s.group}
                    </div>
                  )}
                </div>
                <Tooltip title={isRunning ? '分析运行中，无法删除' : undefined}>
                  <Button
                    danger size="small" icon={<DeleteOutlined />}
                    disabled={isRunning}
                    loading={deletingId === s.sample_id}
                    onClick={() => handleDeleteSample(s.sample_id, s.name)}
                    style={{ flexShrink: 0 }}
                  >
                    删除
                  </Button>
                </Tooltip>
              </div>
            ))}
          </div>
        )}
      </Drawer>
    </AuthGuard>
  )
}
