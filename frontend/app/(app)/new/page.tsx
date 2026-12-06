'use client'
import { validatePipelineParams } from '@/lib/pipeline-param-map'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowLeft, Upload, Microscope, Plus, Trash2, Loader2, Check, AlertCircle, FileSpreadsheet, Download } from 'lucide-react'
import { Button } from '@/components/primitives/Button'
import { Input, Textarea } from '@/components/primitives/Input'
import { Pill } from '@/components/primitives/Pill'
import { RunPreviewRail } from '@/components/business/RunPreviewRail'
import { StepCard } from '@/components/business/StepCard'
import { useLang, useT } from '@/lib/i18n'
import { toastBus } from '@/lib/toast-bus'
import { PIPELINE, buildDefaults, diffCount, totalEta, type ParamValues } from '@/lib/pipeline-steps'
import { guessGroup, type DraftSample, type GroupKind } from '@/lib/samples'
import { createProject, getProject, updateGrouping, updateStepParams, apiErrorMessage } from '@/lib/api'
import { applyTissuePreset, useTissuePresets } from '@/lib/tissue-presets'
import { Select } from '@/components/primitives/Select'
import { groupFiles, isCompleteSample, uploadSample, withConcurrency } from '@/lib/upload'
import { loadDraft, saveDraft as storeDraft, type ProjectDraft } from '@/lib/project-draft'
import { fromBackendStepParams } from '@/lib/pipeline-param-map'
import { planDraftSync, serverBaseline, type SyncBaseline } from '@/lib/new-autosave'
import { buildSampleTableTemplate, previewSampleImport } from '@/lib/sample-table-import'
import styles from './styles.module.css'

function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB']
  let v = bytes / 1024
  let i = 0
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++ }
  return `${v.toFixed(1)} ${units[i]}`
}

const GROUP_ORDER: GroupKind[] = ['control', 'disease', 'exclude']
const GROUP_TONE = { control: 'jade', disease: 'amber', exclude: 'neutral' }

export default function NewProjectPage() {
  const t = useT()
  const { lang } = useLang()
  const router = useRouter()

  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [tissuePreset, setTissuePreset] = useState('liver')
  const tissuePresets = useTissuePresets()
  const [samples, setSamples] = useState<DraftSample[]>([])
  const [projectId, setProjectId] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [learnMode, setLearnMode] = useState(true)
  const [params, setParams] = useState<ParamValues>(() => buildDefaults())
  const [showFirstHint, setShowFirstHint] = useState(true)
  const [ready, setReady] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [saveState, setSaveState] = useState('')
  const [uploadError, setUploadError] = useState('')
  const [cloudSync, setCloudSync] = useState<'' | 'saving' | 'saved' | 'error'>('')
  const [showMetaImport, setShowMetaImport] = useState(false)
  const [metaImportText, setMetaImportText] = useState('')
  const metaFileInputRef = useRef<HTMLInputElement>(null)
  // Server-truth baseline for cross-device draft sync; seeded at load so a
  // reopen writes nothing and a locally-ahead draft syncs on first edit.
  const syncBaseline = useRef<SyncBaseline | null>(null)

  useEffect(() => {
    const restore = (d: ProjectDraft) => {
      setName(d.name); setDescription(d.description); setSamples(d.samples)
      setProjectId(d.projectId); setParams(d.params); setLearnMode(d.learnMode)
      setTissuePreset(d.tissuePreset || 'liver')
    }
    const editId = new URLSearchParams(window.location.search).get('project')
    const draft = loadDraft(editId || undefined)
    const pid = editId || draft?.projectId
    if (localStorage.getItem('gf.seen_new_hint') === '1') setShowFirstHint(false)
    if (pid) {
      getProject(pid).then(p => {
        if (p.display_status !== 'idle') { router.replace('/projects/' + p.id + '/progress'); return }
        // Seed the cloud-sync baseline from server truth before applying any
        // (possibly ahead) local draft, so local edits get pushed on load.
        syncBaseline.current = serverBaseline(p.grouping?.samples ?? [], p.step_cache)
        if (draft && draft.projectId === p.id) restore({ ...draft, name: p.name, description: p.description, tissuePreset: p.tissue_preset })
        else {
          setName(p.name); setDescription(p.description); setProjectId(p.id); setTissuePreset(p.tissue_preset || 'liver')
          setParams(fromBackendStepParams(p.step_cache))
          setSamples((p.grouping?.samples ?? []).map(sample => ({
            id: sample.sample_id, name: sample.name, size: '—', tissue: '', estCells: 0,
            group: sample.group === 'disease' ? 'disease' : sample.group === 'exclude' ? 'exclude' : 'control',
            donorId: sample.donor_id ?? '',
            batch: sample.batch ?? '',
            status: 'done',
          })))
        }
        setReady(true)
      }).catch(() => setLoadError(true))
    } else { if (draft) restore(draft); setReady(true) }
  }, [router])

  useEffect(() => {
    if (!ready) return
    try {
      storeDraft({ name, description, samples, projectId, params, learnMode, tissuePreset })
      setSaveState('saved')
    } catch { setSaveState('error') }
  }, [ready, name, description, samples, projectId, params, learnMode, tissuePreset])

  useEffect(() => {
    if (!uploading) return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [uploading])

  // Debounced cloud sync: push changed grouping / params to the backend so the
  // draft survives a device switch. Only fully-uploaded samples are pushed
  // (errored/in-flight ones aren't registered server-side yet); writes are
  // skipped entirely when nothing changed vs the baseline.
  useEffect(() => {
    if (!ready || !projectId || uploading || !syncBaseline.current) return
    const doneSamples = samples.filter((s) => s.status === 'done')
    const plan = planDraftSync(doneSamples, params, syncBaseline.current)
    if (!plan.grouping && plan.steps.length === 0) return
    const tid = window.setTimeout(async () => {
      setCloudSync('saving')
      try {
        if (plan.grouping) await updateGrouping(projectId, plan.grouping)
        await Promise.all(plan.steps.map((s) => updateStepParams(projectId, s.num, s.params)))
        syncBaseline.current = plan.next
        setCloudSync('saved')
      } catch { setCloudSync('error') }
    }, 1000)
    return () => window.clearTimeout(tid)
  }, [ready, projectId, uploading, samples, params])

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
    if (uploading || !name.trim()) return
    const files = Array.from(fileList)
    const groups = groupFiles(files)
    const invalid = groups.filter(g => !isCompleteSample(g.files)).map(g => g.sampleName)
    const duplicates = groups.filter(g => samples.some(s => s.id === g.sampleName && s.status !== 'error')).map(g => g.sampleName)
    if (invalid.length || duplicates.length) {
      setUploadError(invalid.length
        ? (lang === 'zh' ? '文件组合不完整或有重复文件，请重新选择完整三件套或单个 h5/h5ad/rds：' : 'Select a complete triplet or one h5/h5ad/rds file: ') + invalid.join(', ')
        : (lang === 'zh' ? '已有同名样本，请为新样本使用不同文件名前缀：' : 'Sample already exists; use a distinct filename prefix: ') + duplicates.join(', '))
      if (fileInputRef.current) fileInputRef.current.value = ''
      return
    }
    setUploadError('')
    setUploading(true)
    try {
      // A project must exist before we can presign uploads into it.
      let pid = projectId
      if (!pid) {
        const proj = await createProject(name.trim(), description, tissuePreset)
        pid = proj.id
        setProjectId(pid)
        syncBaseline.current = serverBaseline(proj.grouping?.samples ?? [], proj.step_cache)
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
      setSamples(prev => prev.map(s => groups.some(g => g.sampleName === s.id) ? { ...s, status: 'uploading' } : s))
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
        setUploadError((lang === 'zh' ? '上传失败。重新选择这些样本的完整文件可重试：' : 'Upload failed. Select the complete files again to retry: ') + failed.join(', '))
      } else {
        toastBus.emit({ type: 'success', message: lang === 'zh' ? `已上传 ${groups.length} 个样本` : `${groups.length} samples uploaded` })
      }
    } catch (e) {
      setUploadError(apiErrorMessage(e, lang === 'zh' ? '上传失败，请重试' : 'Upload failed; retry'))
    } finally {
      setUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const clearSamples = () => setSamples(prev => prev.map(s => ({ ...s, group: 'exclude' })))
  const setGroup = (id: string, group: GroupKind) => setSamples(prev => prev.map(s => s.id === id ? { ...s, group } : s))
  const setDonorId = (id: string, donorId: string) => setSamples(prev => prev.map(s => s.id === id ? { ...s, donorId } : s))
  const setBatch = (id: string, batch: string) => setSamples(prev => prev.map(s => s.id === id ? { ...s, batch } : s))

  const importPreview = useMemo(
    () => (metaImportText.trim() ? previewSampleImport(metaImportText, samples) : null),
    [metaImportText, samples]
  )

  const applyMetaImport = () => {
    if (!importPreview || importPreview.matched.length === 0) return
    const patchById = new Map(importPreview.matched.map((m) => [m.sampleId, m.patch]))
    setSamples((prev) => prev.map((s) => {
      const p = patchById.get(s.id)
      return p ? { ...s, ...p } : s
    }))
    toastBus.emit({
      type: 'success',
      message: lang === 'zh'
        ? `已批量更新 ${importPreview.matched.length} 个样本的元数据`
        : `Updated metadata for ${importPreview.matched.length} sample(s)`,
    })
    setShowMetaImport(false)
    setMetaImportText('')
  }

  const downloadMetaTemplate = () => {
    const csv = buildSampleTableTemplate(samples)
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'genflow-samples-template.csv'
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
  }
  // Block 03 chips cycle control → disease → exclude, mirroring Block 02's select.
  const cycleGroup = (id: string) => setSamples(prev => prev.map(s => {
    if (s.id !== id) return s
    const cur = (s.group ?? 'control') as GroupKind
    return { ...s, group: GROUP_ORDER[(GROUP_ORDER.indexOf(cur) + 1) % GROUP_ORDER.length] }
  }))

  const activeSamples = useMemo(() => samples.filter((s) => s.group && s.group !== 'exclude'), [samples])
  const totalCells = useMemo(() => activeSamples.reduce((sum, s) => sum + (s.estCells || 0), 0), [activeSamples])
  const controlN = samples.filter((s) => s.group === 'control').length
  const diseaseN = samples.filter((s) => s.group === 'disease').length

  const customParamCount = useMemo(
    () => PIPELINE.reduce((sum, step) => sum + diffCount(step, params[step.id]), 0),
    [params]
  )
  const eta = useMemo(() => totalEta(params), [params])
  const allUploaded = activeSamples.length > 0 && activeSamples.every((s) => s.status === 'done')
  const canStart = name.trim().length > 0 && allUploaded && !uploading && !!projectId

  const persistDraft = () => {
    try { storeDraft({ name, description, samples, projectId, params, learnMode, tissuePreset }); setSaveState('saved'); return true }
    catch { setSaveState('error'); return false }
  }
  const start = () => {
    const errors = validatePipelineParams(params, lang)
    if (errors.length) { toastBus.emit({ type: 'error', message: errors.join('；') }); return }
    if (!canStart || !persistDraft()) return
    router.push('/new/review?project=' + projectId)
  }
  const saveDraft = () => { persistDraft() }
  if (loadError) return <div role="alert"><p>{lang === 'zh' ? '草稿项目加载失败，请重试。' : 'Unable to load draft project. Please retry.'}</p><Button onClick={() => window.location.reload()}>{lang === 'zh' ? '重试' : 'Retry'}</Button><Button href="/bench">{lang === 'zh' ? '返回工作台' : 'Back to workbench'}</Button></div>
  if (!ready) return <p role="status">{lang === 'zh' ? '正在恢复配置…' : 'Restoring configuration…'}</p>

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
              <p role={saveState === 'error' ? 'alert' : 'status'}>{saveState === 'error'
                ? (lang === 'zh' ? '草稿保存失败，请检查浏览器存储后点击保存；当前修改仍在页面中。' : 'Draft could not be saved. Check browser storage and save again; edits remain on this page.')
                : (lang === 'zh' ? '配置已自动保存到此浏览器（当前账号），可关闭后继续。上传中的文件仍需保持页面打开。' : 'Configuration saved in this browser for this account. Keep this page open while files upload.')}</p>
              {projectId && cloudSync && <p role={cloudSync === 'error' ? 'alert' : 'status'} style={{ fontSize: 12, color: cloudSync === 'error' ? 'var(--stain-rose-2, #e06)' : 'var(--ink-dim)' }}>{
                cloudSync === 'saving' ? (lang === 'zh' ? '正在同步到云端…' : 'Syncing to cloud…')
                : cloudSync === 'saved' ? (lang === 'zh' ? '✓ 已同步到云端，可在其他设备继续编辑' : '✓ Synced — continue on any device')
                : (lang === 'zh' ? '云端同步失败（本地已保存），下次修改时会重试' : 'Cloud sync failed (saved locally); will retry on next edit')
              }</p>}
            </div>
            <LearnModeToggle on={learnMode} setOn={setLearnMode} lang={lang} t={t} />
            {projectId && <Button variant="outline" disabled={uploading} onClick={() => {
              if (!persistDraft()) return
              setName(''); setDescription(''); setSamples([]); setProjectId(null); setParams(buildDefaults()); setTissuePreset('liver'); setUploadError('')
              syncBaseline.current = null; setCloudSync('')
              window.history.replaceState(null, '', '/new')
            }}>{lang === 'zh' ? '新建另一个分析' : 'Start another analysis'}</Button>}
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
              disabled={!!projectId || uploading}
              hint={projectId ? (lang === 'zh' ? '项目已创建，名称在此处只读。' : 'Project created; its name is read-only here.') : undefined}
              onChange={(e) => setName(e.target.value)}
              size="lg"
              required
            />
            <Textarea
              label={lang === 'zh' ? '项目描述（可选）' : 'Description (optional)'}
              placeholder={lang === 'zh' ? '研究目标、样本来源、关注的生物学问题...' : 'Research goal, sample provenance, biological question…'}
              value={description}
              disabled={!!projectId || uploading}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
            />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span style={{ fontSize: 'var(--t-13)', fontWeight: 'var(--w-m)', color: 'var(--ink-mid)' }} id="tissue-preset-label">
                {lang === 'zh' ? '组织类型' : 'Tissue'}
              </span>
              {projectId || uploading ? (
                <span style={{ fontSize: 'var(--t-14)' }}>
                  {tissuePresets.find((p) => p.id === tissuePreset)?.label[lang] ?? tissuePreset}
                </span>
              ) : (
                <Select
                  ariaLabel={lang === 'zh' ? '组织类型' : 'Tissue'}
                  value={tissuePreset}
                  options={tissuePresets.map((p) => ({ value: p.id, label: p.label[lang] }))}
                  onChange={(v) => {
                    setTissuePreset(v)
                    setParams((prev) => applyTissuePreset(prev, tissuePresets.find((p) => p.id === v)))
                  }}
                />
              )}
              <span style={{ fontSize: 'var(--t-12)', color: 'var(--ink-dim)' }}>
                {lang === 'zh'
                  ? '决定细胞注释的默认 marker 库，以及是否运行肝脏专属的 EC / LSEC / 巨噬细胞亚群分析（步骤 9–11）。创建后仍可在各步骤中调整。'
                  : 'Sets the default annotation marker library and whether the liver-specific EC / LSEC / macrophage subtype steps (9–11) run. Each step stays adjustable.'}
              </span>
            </div>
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
                  <Button leading={uploading ? <Loader2 size={14} className={styles.spin} /> : <Upload size={14} />} onClick={openFilePicker} disabled={uploading || !name.trim()}>
                    {t('new.upload.browse')}
                  </Button>
                </div>
                {!name.trim() && <p className={styles.uploadSub}>{lang === 'zh' ? '请先在上方填写项目名称，再上传数据。' : 'Enter a project name above before uploading.'}</p>}
              </div>
            </div>
          ) : (
            <div className={styles.sampleTable}>
              <div className={styles.sampleHeadRow}>
                <span>{lang === 'zh' ? '样本' : 'Sample'}</span>
                <span>{lang === 'zh' ? '大小' : 'Size'}</span>
                <span>{lang === 'zh' ? '状态' : 'Status'}</span>
                <span>{lang === 'zh' ? '供体 ID（可选）' : 'Donor ID (opt.)'}</span>
                <span>{lang === 'zh' ? '批次（可选）' : 'Batch (opt.)'}</span>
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
                        <Check size={12} /> {lang === 'zh' ? '上传完成' : 'Uploaded'}
                      </span>
                    )}
                  </span>
                  <input
                    type="text"
                    className={styles.donorInput}
                    aria-label={(lang === 'zh' ? '供体 ID：' : 'Donor ID: ') + s.name}
                    placeholder={lang === 'zh' ? '默认同样本' : 'Same as sample'}
                    value={s.donorId ?? ''}
                    onChange={(e) => setDonorId(s.id, e.target.value)}
                  />
                  <input
                    type="text"
                    className={styles.donorInput}
                    aria-label={(lang === 'zh' ? '批次：' : 'Batch: ') + s.name}
                    placeholder={lang === 'zh' ? '如 B1' : 'e.g. B1'}
                    value={s.batch ?? ''}
                    onChange={(e) => setBatch(s.id, e.target.value)}
                  />
                  <select aria-label={(lang === 'zh' ? '分组：' : 'Group: ') + s.name} value={s.group ?? 'control'} onChange={e => setGroup(s.id, e.target.value as GroupKind)}>
                    {GROUP_ORDER.map(g => <option key={g} value={g}>{t('new.groups.' + g)}</option>)}
                  </select>
                </div>
              ))}
              <div className={styles.sampleActions}>
                <Button variant="ghost" size="sm" leading={uploading ? <Loader2 size={12} className={styles.spin} /> : <Plus size={12} />} onClick={openFilePicker} disabled={uploading}>
                  {lang === 'zh' ? '添加更多样本' : 'Add more samples'}
                </Button>
                <Button variant="ghost" size="sm" leading={<FileSpreadsheet size={12} />} onClick={() => setShowMetaImport((v) => !v)} disabled={uploading}>
                  {lang === 'zh' ? '批量导入样本表 (CSV/TSV)' : 'Batch import metadata (CSV/TSV)'}
                </Button>
                <Button variant="ghost" size="sm" leading={<Trash2 size={12} />} onClick={clearSamples} disabled={uploading}>
                  {lang === 'zh' ? '全部排除（保留文件）' : 'Exclude all (keep files)'}
                </Button>
              </div>
              {showMetaImport && (
                <div className={styles.metaImportBox}>
                  <div className={styles.metaImportHead}>
                    <strong>{lang === 'zh' ? '批量导入样本分组 / Donor ID / Batch' : 'Batch import group / donor_id / batch'}</strong>
                    <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
                      <Button variant="ghost" size="sm" leading={<Download size={12} />} onClick={downloadMetaTemplate}>
                        {lang === 'zh' ? '下载当前样本模板' : 'Download template'}
                      </Button>
                      <Button variant="ghost" size="sm" leading={<Upload size={12} />} onClick={() => metaFileInputRef.current?.click()}>
                        {lang === 'zh' ? '选择 CSV/TSV 文件' : 'Choose CSV/TSV'}
                      </Button>
                      <input
                        ref={metaFileInputRef}
                        type="file"
                        accept=".csv,.tsv,.txt"
                        style={{ display: 'none' }}
                        onChange={(e) => {
                          const f = e.target.files?.[0]
                          if (!f) return
                          f.text().then((txt) => setMetaImportText(txt)).catch(() => {})
                          e.target.value = ''
                        }}
                      />
                    </div>
                  </div>
                  <p className={styles.metaImportHint}>
                    {lang === 'zh'
                      ? '支持逗号 (CSV) 或直接从 Excel 复制粘贴 (TSV)，首行需包含 sample 列，可选 group、donor_id、batch 列。'
                      : 'Supports CSV or Excel copy-paste (TSV). Header row must include "sample", with optional "group", "donor_id", and "batch" columns.'}
                  </p>
                  <Textarea
                    rows={4}
                    value={metaImportText}
                    onChange={(e) => setMetaImportText(e.target.value)}
                    placeholder={'sample,group,donor_id,batch\nSample_1,control,Donor1,B1\nSample_2,disease,Donor2,B1'}
                  />
                  {importPreview && (
                    <p className={styles.metaImportPreview}>
                      {lang === 'zh'
                        ? `解析 ${importPreview.totalRows} 行：匹配 ${importPreview.matched.length} 个样本`
                        : `Parsed ${importPreview.totalRows} row(s): matched ${importPreview.matched.length} sample(s)`}
                      {importPreview.unmatched.length > 0 && (
                        <span>
                          {lang === 'zh'
                            ? ` · 未匹配 ${importPreview.unmatched.length} 个（${importPreview.unmatched.slice(0, 4).join(', ')}）`
                            : ` · ${importPreview.unmatched.length} unmatched (${importPreview.unmatched.slice(0, 4).join(', ')})`}
                        </span>
                      )}
                    </p>
                  )}
                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                    <Button variant="ghost" size="sm" onClick={() => { setShowMetaImport(false); setMetaImportText('') }}>
                      {lang === 'zh' ? '取消' : 'Cancel'}
                    </Button>
                    <Button size="sm" disabled={!importPreview || importPreview.matched.length === 0} onClick={applyMetaImport}>
                      {lang === 'zh' ? `应用到 ${importPreview?.matched.length ?? 0} 个样本` : `Apply to ${importPreview?.matched.length ?? 0} sample(s)`}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
          {uploadError && <p role="alert">{uploadError}</p>}
          <p>{lang === 'zh' ? '上传完成后，文件将在分析开始时解析。细胞数和 QC 分布将在计算后显示。分组依据文件名推测，请确认。' : 'Uploaded files are parsed when analysis starts. Cell counts and QC distributions become available after computation. Please confirm the inferred groups.'}</p>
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
                            <button
                              key={s.id}
                              type="button"
                              className={styles.groupChip}
                              onClick={() => cycleGroup(s.id)}
                              disabled={uploading}
                              title={lang === 'zh' ? '点击切换分组（对照 → 疾病 → 排除）' : 'Click to cycle group (control → disease → exclude)'}
                            >
                              {s.name}
                            </button>
                          ))
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
              <p className={styles.groupHint}>{t('new.groups.hint')} {lang === 'zh' ? '· 点击样本可切换其分组。' : '· Click a sample to cycle its group.'}</p>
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
        statusMessage={!name.trim() ? (lang === 'zh' ? '请填写项目名称。' : 'Enter a project name.') : uploading ? (lang === 'zh' ? '请等待上传结束。' : 'Wait for uploads to finish.') : !allUploaded ? (lang === 'zh' ? '请至少纳入一个上传完成的样本。失败样本可重新选择文件重试，或排除。' : 'Include at least one uploaded sample. Retry or exclude failed samples.') : undefined}
      />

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
