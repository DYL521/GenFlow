'use client'
import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { Steps, Button, Input, Form, message, Spin } from 'antd'
import AuthGuard from '@/components/AuthGuard'
import FileUploadZone from '@/components/FileUploadZone'
import SampleGroupingTable from '@/components/SampleGroupingTable'
import StepParamAccordion, { DEFAULT_STEP_PARAMS, validateParams, type StepParams } from '@/components/StepParamAccordion'
import { createProject, getProject, updateGrouping, updateStepParams, runProject, type Grouping } from '@/lib/api'
import dayjs from 'dayjs'

const PIPELINE_STEPS = [
  { num: 1,  name: '数据解析',       tag: 'core' },
  { num: 2,  name: '质量控制',       tag: 'core' },
  { num: 3,  name: '标准化',         tag: 'core' },
  { num: 4,  name: '批次矫正',       tag: 'core' },
  { num: 5,  name: '降维 & 聚类',   tag: 'core' },
  { num: 6,  name: '细胞类型注释',   tag: 'core' },
  { num: 7,  name: '细胞通讯分析',   tag: 'comp' },
  { num: 8,  name: 'EC-Mac 富集',   tag: 'comp' },
  { num: 9,  name: 'EC 亚群分析',   tag: 'sub'  },
  { num: 10, name: 'LSEC 亚群分析', tag: 'sub'  },
  { num: 11, name: 'Mac 亚群分析',  tag: 'sub'  },
  { num: 12, name: '报告生成',       tag: 'out'  },
]

const TAG_STYLE: Record<string, { bg: string; color: string }> = {
  core: { bg: 'rgba(77,136,255,0.15)',  color: '#4d88ff' },
  comp: { bg: 'rgba(245,166,35,0.15)',  color: '#f5a623' },
  sub:  { bg: 'rgba(168,85,247,0.15)', color: '#a855f7' },
  out:  { bg: 'rgba(0,207,170,0.15)',   color: '#00cfaa' },
}

const EMPTY_GROUPING: Grouping = {
  groups: [{ name: 'Normal', color: '#00cfaa' }, { name: 'Cirrhosis', color: '#f5a623' }],
  samples: [], control_group: 'Normal', disease_group: 'Cirrhosis',
}

export default function NewProjectPage() {
  const router = useRouter()
  const [step, setStep]             = useState(0)
  const [projectId, setProjectId]   = useState<string | null>(null)
  const [projectName, setProjectName] = useState(`分析-${dayjs().format('YYYYMMDD-HHmm')}`)
  const [initializing, setInitializing] = useState(true)
  const initialized = useRef(false)
  const [grouping, setGrouping]     = useState<Grouping>(EMPTY_GROUPING)
  const [existingSamples, setExistingSamples] = useState<{ name: string; sampleId: string }[]>([])
  const [stepParams, setStepParams] = useState<StepParams>(DEFAULT_STEP_PARAMS)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (initialized.current) return
    initialized.current = true

    const params = new URLSearchParams(window.location.search)
    const existingId = params.get('id')

    if (existingId) {
      // Resume an existing in-progress project
      getProject(existingId)
        .then(proj => {
          setProjectId(proj.id)
          setProjectName(proj.name)
          if (proj.grouping && proj.grouping.samples.length > 0) {
            setGrouping(proj.grouping)
            setExistingSamples(
              proj.grouping.samples.map(s => ({ name: s.name, sampleId: s.sample_id }))
            )
          }
        })
        .catch(() => {
          // Project gone or access denied — start fresh
          message.warning('原项目不可访问，已新建项目')
          startFresh()
        })
        .finally(() => setInitializing(false))
    } else {
      startFresh()
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const startFresh = () => {
    const name = `分析-${dayjs().format('YYYYMMDD-HHmm')}`
    setProjectName(name)
    createProject(name)
      .then(proj => {
        setProjectId(proj.id)
        // Write ID into URL so refresh restores state
        window.history.replaceState(null, '', `/projects/new?id=${proj.id}`)
      })
      .catch(() => message.error('初始化项目失败，请刷新重试'))
      .finally(() => setInitializing(false))
  }

  const handleSampleUploaded = (name: string, id: string) => {
    setGrouping(prev => {
      const existing = prev.samples.find(s => s.sample_id === id)
      if (existing) return prev
      return { ...prev, samples: [...prev.samples, { sample_id: id, name, group: '' }] }
    })
  }

  const handleNameBlur = async () => {
    if (!projectId || !projectName.trim()) return
    try {
      await fetch(`/api/projects/${projectId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` },
        body: JSON.stringify({ name: projectName }),
      })
    } catch { /* silent */ }
  }

  const goToGrouping = () => {
    if (grouping.samples.length === 0) { message.warning('请先上传至少一个样本数据'); return }
    setStep(1)
  }

  const saveGroupingAndNext = async () => {
    if (!projectId) return
    const activeSamples = grouping.samples.filter(s => s.group)
    const excludedCount = grouping.samples.length - activeSamples.length
    if (activeSamples.length === 0) { message.error('至少需要为一个样本分配分组'); return }
    if (!grouping.control_group || !grouping.disease_group) {
      message.error('请设置比较方向（对照组 vs 疾病组）'); return
    }
    if (excludedCount > 0) message.info(`${excludedCount} 个样本已排除，将不参与本次分析`)
    setSubmitting(true)
    try {
      await updateGrouping(projectId, grouping)
      setStep(2)
    } catch { message.error('保存分组配置失败') }
    finally { setSubmitting(false) }
  }

  const goToConfirm = () => {
    const issues = validateParams(stepParams)
    const errCount = Object.values(issues).reduce((n, arr) => n + arr.filter(i => i.level === 'error').length, 0)
    if (errCount > 0) { message.error(`参数存在 ${errCount} 个错误，请修正后再继续`); return }
    setStep(3)
  }

  const startAnalysis = async () => {
    if (!projectId) return
    const activeSamples = grouping.samples.filter(s => s.group)
    if (activeSamples.length === 0) { message.error('至少需要为一个样本分配分组'); return }
    if (!grouping.control_group || !grouping.disease_group) {
      message.error('请设置比较方向（对照组 vs 疾病组）'); return
    }
    setSubmitting(true)
    try {
      const STEP_KEY_MAP: Record<string, number> = {
        step2: 2, step3: 3, step4: 4, step5: 5,
        step6: 6, step7: 7, step8: 8, step9: 9, step10: 10, step11: 11,
      }
      await Promise.all(
        Object.entries(STEP_KEY_MAP).map(([k, n]) =>
          updateStepParams(projectId, n, stepParams[k as keyof StepParams] as Record<string, unknown>)
        )
      )
      await runProject(projectId)
      router.push(`/projects/${projectId}/progress`)
    } catch { message.error('启动分析失败') }
    finally { setSubmitting(false) }
  }

  return (
    <AuthGuard>
      <div style={{ minHeight: '100vh', background: 'var(--bg)', padding: 'clamp(20px, 4vw, 40px)' }}>
        <div style={{ maxWidth: 900, margin: '0 auto' }}>
          <h2 style={{ fontFamily: 'Syne, sans-serif', fontWeight: 800, marginBottom: 40 }}>新建分析项目</h2>
          <Steps current={step} style={{ marginBottom: 48 }} items={[
            { title: '基本信息' }, { title: '样本分组' },
            { title: '参数配置' }, { title: '确认运行' },
          ]} />

          {/* Step 0: Name + Upload */}
          {step === 0 && (
            <div>
              <Form.Item label={<span style={{ fontWeight: 600 }}>项目名称</span>} style={{ marginBottom: 28 }}>
                <Input
                  value={projectName}
                  onChange={e => setProjectName(e.target.value)}
                  onBlur={handleNameBlur}
                  placeholder="例：肝硬化 scRNA-seq 分析"
                  size="large"
                  style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text)' }}
                />
              </Form.Item>
              <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 16 }}>上传数据文件</div>
              {initializing ? (
                <div style={{ textAlign: 'center', padding: 48, border: '2px dashed var(--border)',
                              borderRadius: 12, color: 'var(--text-dim)', fontSize: 14 }}>
                  <Spin size="large" />
                  <div style={{ marginTop: 12 }}>正在初始化项目…</div>
                </div>
              ) : projectId ? (
                <FileUploadZone
                  projectId={projectId}
                  existingSamples={existingSamples}
                  onUploaded={handleSampleUploaded}
                  onRemoved={sampleId => setGrouping(prev => ({
                    ...prev, samples: prev.samples.filter(s => s.sample_id !== sampleId)
                  }))}
                />
              ) : (
                <div style={{ textAlign: 'center', padding: 48, border: '2px dashed var(--border)',
                              borderRadius: 12, color: 'var(--text-dim)', fontSize: 14 }}>
                  初始化失败，请刷新页面重试
                </div>
              )}
              {projectId && grouping.samples.length > 0 && (
                <div style={{ marginTop: 16, fontSize: 13, color: 'var(--accent)' }}>
                  ✓ 已上传 {grouping.samples.length} 个样本
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 40 }}>
                <Button onClick={() => router.push('/dashboard')} style={{ color: 'var(--text-dim)' }}>取消</Button>
                <Button type="primary" disabled={initializing || !projectId}
                  style={{ background: 'var(--accent)', border: 'none', color: '#030d0a', fontWeight: 600 }}
                  onClick={goToGrouping}>
                  下一步
                </Button>
              </div>
            </div>
          )}

          {/* Step 1: Sample grouping */}
          {step === 1 && (
            <div>
              <SampleGroupingTable value={grouping} onChange={setGrouping} />
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 40 }}>
                <Button onClick={() => setStep(0)} style={{ color: 'var(--text-dim)' }}>上一步</Button>
                <Button type="primary" loading={submitting}
                  style={{ background: 'var(--accent)', border: 'none', color: '#030d0a', fontWeight: 600 }}
                  onClick={saveGroupingAndNext}>
                  下一步
                </Button>
              </div>
            </div>
          )}

          {/* Step 2: Parameters */}
          {step === 2 && (
            <div>
              <StepParamAccordion value={stepParams} onChange={setStepParams} />
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 40 }}>
                <Button onClick={() => setStep(1)} style={{ color: 'var(--text-dim)' }}>上一步</Button>
                <Button type="primary"
                  style={{ background: 'var(--accent)', border: 'none', color: '#030d0a', fontWeight: 600 }}
                  onClick={goToConfirm}>
                  下一步
                </Button>
              </div>
            </div>
          )}

          {/* Step 3: Confirm */}
          {step === 3 && (
            <div>
              <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border)',
                            borderRadius: 12, padding: 28, marginBottom: 24 }}>
                <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 20 }}>分析流水线（12步）</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
                  {PIPELINE_STEPS.map(s => {
                    const ts = TAG_STYLE[s.tag]
                    return (
                      <div key={s.num} style={{ display: 'flex', alignItems: 'center', gap: 10,
                                                padding: '10px 14px', border: '1px solid var(--border)',
                                                borderRadius: 8, background: 'var(--bg)' }}>
                        <span style={{ width: 24, height: 24, borderRadius: '50%',
                                       background: ts.bg, display: 'flex', alignItems: 'center',
                                       justifyContent: 'center', fontSize: 11, color: ts.color,
                                       fontWeight: 700, flexShrink: 0 }}>
                          {s.num}
                        </span>
                        <span style={{ flex: 1, fontSize: 13 }}>{s.name}</span>
                        <span style={{ fontSize: 10, padding: '2px 7px', borderRadius: 8,
                                       background: ts.bg, color: ts.color }}>{s.tag}</span>
                      </div>
                    )
                  })}
                </div>
              </div>
              <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border)',
                            borderRadius: 12, padding: 28, marginBottom: 28 }}>
                <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 12 }}>分组配置</div>
                <div style={{ color: 'var(--text-mid)', fontSize: 13 }}>
                  <strong style={{ color: '#f5a623' }}>{grouping.disease_group}</strong>
                  {' '}vs{' '}
                  <strong style={{ color: '#00cfaa' }}>{grouping.control_group}</strong>
                  {' · '}
                  <span style={{ color: 'var(--accent)' }}>
                    {grouping.samples.filter(s => s.group).length} 个样本参与分析
                  </span>
                  {grouping.samples.filter(s => !s.group).length > 0 && (
                    <span style={{ color: 'var(--text-dim)', marginLeft: 8 }}>
                      （{grouping.samples.filter(s => !s.group).length} 个已排除）
                    </span>
                  )}
                </div>
                <div style={{ marginTop: 8, fontSize: 12, color: 'var(--text-dim)' }}>
                  标准化: {stepParams.step3.norm_method} · 分辨率: {stepParams.step5.resolution}
                </div>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <Button onClick={() => setStep(2)} style={{ color: 'var(--text-dim)' }}>上一步</Button>
                <Button type="primary" size="large" loading={submitting}
                  style={{ background: 'var(--accent)', border: 'none', color: '#030d0a',
                           fontWeight: 600, padding: '0 40px' }}
                  onClick={startAnalysis}>
                  🚀 启动分析
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </AuthGuard>
  )
}
