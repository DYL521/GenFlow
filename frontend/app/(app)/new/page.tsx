'use client'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowLeft, Upload, Download, Microscope, Plus, Trash2, Loader2, Check, AlertCircle } from 'lucide-react'
import { Button } from '@/components/primitives/Button'
import { Input, Textarea } from '@/components/primitives/Input'
import { Pill, type PillTone } from '@/components/primitives/Pill'
import { RunPreviewRail } from '@/components/business/RunPreviewRail'
import { StepCard } from '@/components/business/StepCard'
import { AIAssistant } from '@/components/business/AIAssistant'
import { useLang, useT } from '@/lib/i18n'
import { toastBus } from '@/lib/toast-bus'
import { PIPELINE, buildDefaults, diffCount, totalEta, type ParamValues } from '@/lib/mock/pipeline'
import { guessGroup, type DraftSample, type GroupKind } from '@/lib/mock/samples'
import { createProject, getProject, apiErrorMessage } from '@/lib/api'
import { groupFiles, isCompleteSample, uploadSample, withConcurrency } from '@/lib/upload'
import styles from './styles.module.css'

function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB']
  let v = bytes / 1024
  let i = 0
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++ }
  return `${v.toFixed(1)} ${units[i]}`
}

const GROUP_TONE: Record<GroupKind, PillTone> = { control: 'jade', disease: 'amber', exclude: 'neutral' }
const GROUP_ORDER: GroupKind[] = ['control', 'disease', 'exclude']

export default function NewProjectPage() {
  const t = useT()
  const { lang } = useLang()
  const router = useRouter()

  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [samples, setSamples] = useState<DraftSample[]>([])
  const [projectId, setProjectId] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [learnMode, setLearnMode] = useState(true)
  const [params, setParams] = useState<ParamValues>(() => buildDefaults())
  const [showFirstHint, setShowFirstHint] = useState(true)
  const [openSignals, setOpenSignals] = useState<Record<string, number>>({})

  useEffect(() => {
    const stored = localStorage.getItem('gf.learn_mode')
    if (stored === 'off') setLearnMode(false)
    if (localStorage.getItem('gf.seen_new_hint') === '1') setShowFirstHint(false)

    // Editing an existing, not-yet-started project: hydrate from the server and
    // ignore any stale new-project draft. The review/launch flow reuses this
    // projectId, so no duplicate project is created.
    const editId = new URLSearchParams(window.location.search).get('project')
    if (editId) {
      getProject(editId)
        .then((p) => {
          setName(p.name)
          setDescription(p.description)
          setProjectId(p.id)
          setSamples((p.grouping?.samples ?? []).map((s) => ({
            id: s.sample_id,
            name: s.name,
            size: '—',
            tissue: '',
            estCells: 0,
            group: (s.group === 'disease' ? 'disease' : s.group === 'exclude' ? 'exclude' : 'control') as GroupKind,
            status: 'done' as const,
          })))
        })
        .catch((e) => toastBus.emit({ type: 'error', message: apiErrorMessage(e, lang === 'zh' ? '加载项目失败' : 'Failed to load project') }))
      return
    }

    const raw = sessionStorage.getItem('gf.new_draft')
    if (raw) {
      try {
        const d = JSON.parse(raw)
        if (typeof d.name === 'string') setName(d.name)
        if (typeof d.description === 'string') setDescription(d.description)
        if (Array.isArray(d.samples)) setSamples(d.samples)
        if (typeof d.projectId === 'string') setProjectId(d.projectId)
        if (d.params && typeof d.params === 'object') setParams(d.params)
        if (typeof d.learnMode === 'boolean') setLearnMode(d.learnMode)
      } catch {
        /* ignore malformed draft */
      }
    }
  }, [])

  useEffect(() => {
    localStorage.setItem('gf.learn_mode', learnMode ? 'on' : 'off')
  }, [learnMode])

  const dismissHint = () => {
    setShowFirstHint(false)
    localStorage.setItem('gf.seen_new_hint', '1')
  }

  const openFilePicker = () => {
    if (!name.trim()) {
      toastBus.emit({ type: 'warning', message: lang === 'zh' ? '请先填写项目名称，再上传数据' : 'Enter a project name before uploading' })
      return
    }
    fileInputRef.current?.click()
  }

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return
    const files = Array.from(fileList)
    setUploading(true)
    try {
      // A project must exist before we can presign uploads into it.
      let pid = projectId
      if (!pid) {
        const proj = await createProject(name.trim(), description)
        pid = proj.id
        setProjectId(pid)
      }
      const groups = groupFiles(files)
      const incomplete = groups.filter((g) => !isCompleteSample(g.files)).map((g) => g.sampleName)
      if (incomplete.length > 0) {
        toastBus.emit({
          type: 'warning',
          message: (lang === 'zh' ? '以下样本缺少完整的 10x 三件套（barcodes/features/matrix）：' : 'Incomplete 10x triplet: ') + incomplete.join(', '),
        })
      }
      // Seed rows in "uploading" state (skip names already present).
      setSamples((prev) => {
        const existing = new Set(prev.map((s) => s.id))
        const added = groups
          .filter((g) => !existing.has(g.sampleName))
          .map<DraftSample>((g) => ({
            id: g.sampleName,
            name: g.sampleName,
            size: humanSize(g.files.reduce((sum, f) => sum + f.size, 0)),
            tissue: String(g.files.length),
            estCells: 0,
            group: guessGroup(g.sampleName),
            status: 'uploading',
          }))
        return [...prev, ...added]
      })
      const failed: string[] = []
      await withConcurrency(groups, 4, async (g) => {
        try {
          await uploadSample(pid!, g.sampleName, g.sampleName, g.files)
          setSamples((prev) => prev.map((s) => (s.id === g.sampleName ? { ...s, status: 'done' } : s)))
        } catch {
          failed.push(g.sampleName)
          setSamples((prev) => prev.map((s) => (s.id === g.sampleName ? { ...s, status: 'error' } : s)))
        }
      })
      if (failed.length > 0) {
        toastBus.emit({ type: 'error', message: (lang === 'zh' ? '部分样本上传失败：' : 'Upload failed: ') + failed.join(', ') })
      } else {
        toastBus.emit({ type: 'success', message: lang === 'zh' ? `已上传 ${groups.length} 个样本` : `${groups.length} samples uploaded` })
      }
    } catch (e) {
      toastBus.emit({ type: 'error', message: apiErrorMessage(e, lang === 'zh' ? '上传失败' : 'Upload failed') })
    } finally {
      setUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const geoNotice = () => {
    toastBus.emit({ type: 'info', message: lang === 'zh' ? 'GEO 在线导入暂未接入，请用本地文件上传（10x mtx/h5）' : 'GEO import is not wired yet — upload local 10x files instead' })
  }

  const clearSamples = () => setSamples([])

  const cycleGroup = (id: string) => {
    setSamples((prev) =>
      prev.map((s) => {
        if (s.id !== id) return s
        const cur = (s.group ?? 'control') as GroupKind
        const next = GROUP_ORDER[(GROUP_ORDER.indexOf(cur) + 1) % GROUP_ORDER.length]
        return { ...s, group: next }
      })
    )
  }

  const activeSamples = useMemo(() => samples.filter((s) => s.group && s.group !== 'exclude'), [samples])
  const totalCells = useMemo(() => activeSamples.reduce((sum, s) => sum + (s.estCells || 0), 0), [activeSamples])
  const controlN = samples.filter((s) => s.group === 'control').length
  const diseaseN = samples.filter((s) => s.group === 'disease').length

  const customParamCount = useMemo(
    () => PIPELINE.reduce((sum, step) => sum + diffCount(step, params[step.id]), 0),
    [params]
  )
  const eta = useMemo(() => totalEta(params), [params])
  const allUploaded = samples.length > 0 && samples.every((s) => s.status === undefined || s.status === 'done')
  const canStart = name.trim().length > 0 && allUploaded && !uploading && !!projectId

  const persistDraft = () => {
    sessionStorage.setItem('gf.new_draft', JSON.stringify({ name, description, samples, projectId, params, learnMode }))
  }
  const start = () => {
    if (!canStart) {
      const msg = uploading
        ? (lang === 'zh' ? '请等待上传完成' : 'Wait for uploads to finish')
        : (lang === 'zh' ? '请填写项目名并上传至少一个样本' : 'Add a project name and upload at least one sample')
      toastBus.emit({ type: 'warning', message: msg })
      return
    }
    persistDraft()
    router.push('/new/review')
  }
  const saveDraft = () => {
    persistDraft()
    toastBus.emit({ type: 'success', message: lang === 'zh' ? '已保存为草稿' : 'Draft saved' })
  }
  const previewQC = () => {
    persistDraft()
    router.push('/new/qc')
  }
  const applyAIPatch = (patch: ParamValues) => {
    setParams((prev) => {
      const next = { ...prev }
      for (const [stepId, fields] of Object.entries(patch)) next[stepId] = { ...next[stepId], ...fields }
      return next
    })
    setOpenSignals((prev) => {
      const next = { ...prev }
      for (const stepId of Object.keys(patch)) next[stepId] = (next[stepId] || 0) + 1
      return next
    })
    toastBus.emit({ type: 'success', message: lang === 'zh' ? 'AI 建议已应用到参数' : 'AI suggestion applied to params' })
  }

  return (
    <div className={styles.page}>
      <div className={styles.canvas}>
        <header className={styles.head}>
          <button className={styles.backLink} onClick={() => router.push('/bench')}>
            <ArrowLeft size={14} /> {lang === 'zh' ? '返回工作台' : 'Back to bench'}
          </button>
          <div className={styles.headRow}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <h1 className={styles.title}>{t('new.title')}</h1>
              <p className={styles.sub}>{t('new.sub')}</p>
            </div>
            <LearnModeToggle on={learnMode} setOn={setLearnMode} lang={lang} t={t} />
          </div>
          {showFirstHint && learnMode && (
            <div className={styles.firstHint}>
              <span className={styles.firstHintIcon}><Microscope size={13} /></span>
              <span>
                {t('new.learn_first')}{' '}
                <button type="button" onClick={dismissHint} className={styles.gotIt}>
                  {lang === 'zh' ? '知道了' : 'Got it'}
                </button>
              </span>
            </div>
          )}
        </header>

        {/* Block 1 — project */}
        <section className={styles.block}>
          <div className={styles.blockHead}>
            <h2 className={styles.blockTitle}>
              <span className={styles.blockNum}>01</span>
              {t('new.block.name')}
            </h2>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <Input
              label={lang === 'zh' ? '项目名称' : 'Project name'}
              placeholder={t('new.name_ph')}
              value={name}
              onChange={(e) => setName(e.target.value)}
              size="lg"
              required
            />
            <Textarea
              label={lang === 'zh' ? '项目描述（可选）' : 'Description (optional)'}
              placeholder={lang === 'zh' ? '研究目标、样本来源、关注的生物学问题...' : 'Research goal, sample provenance, biological question…'}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
            />
          </div>
        </section>

        {/* Block 2 — samples */}
        <section className={styles.block}>
          <div className={styles.blockHead}>
            <h2 className={styles.blockTitle}>
              <span className={styles.blockNum}>02</span>
              {t('new.block.samples')}
            </h2>
            {samples.length > 0 && <Pill tone="jade" soft>{samples.length} {lang === 'zh' ? '样本' : 'samples'}</Pill>}
          </div>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".gz,.tsv,.mtx,.h5,.h5ad,.rds"
            style={{ display: 'none' }}
            onChange={(e) => handleFiles(e.target.files)}
          />
          {samples.length === 0 ? (
            <div className={styles.upload}>
              <div className={styles.uploadInner}>
                <Upload size={32} color="var(--ink-dim)" />
                <h3 className={styles.uploadTitle}>{t('new.upload.title')}</h3>
                <p className={styles.uploadSub}>{t('new.upload.sub')}</p>
                <div className={styles.uploadActions}>
                  <Button leading={uploading ? <Loader2 size={14} className={styles.spin} /> : <Upload size={14} />} onClick={openFilePicker} disabled={uploading}>
                    {t('new.upload.browse')}
                  </Button>
                  <Button variant="outline" leading={<Download size={14} />} onClick={geoNotice} disabled={uploading}>
                    {t('new.upload.geo')}
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <div className={styles.sampleTable}>
              <div className={styles.sampleHeadRow}>
                <span>{lang === 'zh' ? '样本' : 'Sample'}</span>
                <span>{lang === 'zh' ? '大小' : 'Size'}</span>
                <span>{lang === 'zh' ? '状态' : 'Status'}</span>
                <span>{lang === 'zh' ? '分组' : 'Group'}</span>
              </div>
              {samples.map((s) => (
                <div key={s.id} className={styles.sampleRow}>
                  <span className={styles.sampleName}>{s.name}</span>
                  <span className={styles.sampleMeta}>{s.size}</span>
                  <span className={styles.sampleMeta}>
                    {s.status === 'uploading' ? (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <Loader2 size={12} className={styles.spin} /> {lang === 'zh' ? '上传中…' : 'Uploading…'}
                      </span>
                    ) : s.status === 'error' ? (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: 'var(--stain-rose-2, #e06)' }}>
                        <AlertCircle size={12} /> {lang === 'zh' ? '失败' : 'Failed'}
                      </span>
                    ) : (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: 'var(--stain-jade-2)' }}>
                        <Check size={12} /> {lang === 'zh' ? '就绪' : 'Ready'}
                      </span>
                    )}
                  </span>
                  <button type="button" className={styles.groupPillBtn} onClick={() => cycleGroup(s.id)}>
                    <Pill tone={GROUP_TONE[(s.group ?? 'control') as GroupKind]} dot>
                      {t(`new.groups.${s.group ?? 'control'}`)}
                    </Pill>
                  </button>
                </div>
              ))}
              <div className={styles.sampleActions}>
                <Button variant="ghost" size="sm" leading={uploading ? <Loader2 size={12} className={styles.spin} /> : <Plus size={12} />} onClick={openFilePicker} disabled={uploading}>
                  {lang === 'zh' ? '添加更多样本' : 'Add more samples'}
                </Button>
                <Button variant="ghost" size="sm" leading={<Trash2 size={12} />} onClick={clearSamples} disabled={uploading}>
                  {lang === 'zh' ? '清空' : 'Clear'}
                </Button>
              </div>
            </div>
          )}
          {samples.length > 0 && (
            <div className={styles.qcPrompt}>
              <div className={styles.qcPromptText}>
                <div className={styles.qcPromptTitle}>
                  {lang === 'zh' ? '在跑全流程前先看 QC 分布？' : 'Want to see QC distributions first?'}
                </div>
                <div className={styles.qcPromptSub}>
                  {lang === 'zh' ? '快速估算每个样本的 nFeature / mt% 分布，再回头精调阈值（~30 秒）' : 'Quick estimate of per-sample nFeature / mt%, drag thresholds, then commit (~30s)'}
                </div>
              </div>
              <Button variant="outline" size="sm" leading={<Microscope size={13} />} onClick={previewQC}>
                {lang === 'zh' ? '预览 QC 分布' : 'Preview QC'}
              </Button>
            </div>
          )}
        </section>

        {/* Block 3 — groups */}
        <section className={styles.block}>
          <div className={styles.blockHead}>
            <h2 className={styles.blockTitle}>
              <span className={styles.blockNum}>03</span>
              {t('new.block.groups')}
            </h2>
            <span className={styles.blockNum}>{activeSamples.length} / {samples.length}</span>
          </div>
          {samples.length === 0 ? (
            <p style={{ margin: 0, color: 'var(--ink-dim)', fontSize: 13 }}>{t('new.groups.hint')}</p>
          ) : (
            <>
              <div className={styles.groupCols}>
                {GROUP_ORDER.map((g) => {
                  const inGroup = samples.filter((s) => (s.group ?? 'control') === g)
                  return (
                    <div key={g} className={styles.groupCol}>
                      <div className={styles.groupColHead}>
                        <span className={styles.groupColDot} style={{ background: g === 'exclude' ? 'var(--ink-faint)' : `var(--stain-${GROUP_TONE[g]})` }} />
                        <span className={styles.groupColLabel}>{t(`new.groups.${g}`)}</span>
                        <span className={styles.groupColCount}>{inGroup.length}</span>
                      </div>
                      <div className={styles.groupChips}>
                        {inGroup.length === 0 ? (
                          <span className={styles.groupEmpty}>—</span>
                        ) : (
                          inGroup.map((s) => (
                            <button key={s.id} type="button" className={styles.groupChip} onClick={() => cycleGroup(s.id)}>
                              {s.name}
                            </button>
                          ))
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
              <p className={styles.groupHint}>{t('new.groups.hint')}</p>
            </>
          )}
        </section>

        {/* Block 4 — params */}
        <section className={styles.block}>
          <div className={styles.blockHead}>
            <h2 className={styles.blockTitle}>
              <span className={styles.blockNum}>04</span>
              {t('new.block.params')}
            </h2>
            <Pill tone="neutral" soft>{customParamCount === 0 ? (lang === 'zh' ? '默认值' : 'Smart defaults') : `${customParamCount} ${lang === 'zh' ? '处自定义' : 'custom'}`}</Pill>
          </div>
          <div className={styles.steps}>
            {PIPELINE.map((step, idx) => (
              <StepCard
                key={step.id}
                step={step}
                values={params[step.id]}
                onChange={(next) => setParams((p) => ({ ...p, [step.id]: next }))}
                learn={learnMode}
                initialOpen={idx === 1}
                openSignal={openSignals[step.id]}
              />
            ))}
          </div>
        </section>
      </div>

      <RunPreviewRail
        name={name}
        sampleCount={activeSamples.length}
        totalCells={totalCells}
        controlLabel={t('new.groups.control')}
        controlN={controlN}
        diseaseLabel={t('new.groups.disease')}
        diseaseN={diseaseN}
        customParamCount={customParamCount}
        etaMin={eta}
        onStart={start}
        onSaveDraft={saveDraft}
        disabled={!canStart}
      />

      {samples.length > 0 && (
        <AIAssistant
          name={name}
          description={description}
          samples={samples}
          params={params}
          onApplyPatch={applyAIPatch}
        />
      )}
    </div>
  )
}

function LearnModeToggle({ on, setOn, lang, t }: { on: boolean; setOn: (v: boolean) => void; lang: 'zh' | 'en'; t: (k: string) => string }) {
  return (
    <button type="button" className={`${styles.learnToggle} ${on ? styles.learnOn : ''}`} onClick={() => setOn(!on)} title={t('new.learn_mode_hint')}>
      <Microscope size={16} color={on ? 'var(--stain-jade-2)' : 'var(--ink-mid)'} />
      <span className={styles.learnText}>
        <span className={styles.learnLabel}>{t('new.learn_mode')}</span>
        <span className={styles.learnState}>{on ? (lang === 'zh' ? '已开启' : 'On') : (lang === 'zh' ? '已关闭' : 'Off')}</span>
      </span>
      <span className={`${styles.learnSwitch} ${on ? styles.learnSwitchOn : ''}`}>
        <span className={styles.learnKnob} />
      </span>
    </button>
  )
}
