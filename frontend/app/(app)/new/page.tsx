'use client'
import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Upload, FolderOpen, Database, FlaskConical, Microscope } from 'lucide-react'
import { Button } from '@/components/primitives/Button'
import { Input, Textarea } from '@/components/primitives/Input'
import { Switch } from '@/components/primitives/Switch'
import { RunPreviewRail } from '@/components/business/RunPreviewRail'
import { StepCard } from '@/components/business/StepCard'
import { AIAssistant } from '@/components/business/AIAssistant'
import { useLang, useT } from '@/lib/i18n'
import { toastBus } from '@/lib/toast-bus'
import { PIPELINE, buildDefaults, diffCount, totalEta, type ParamValues } from '@/lib/mock/pipeline'
import { genMockSamples, type DraftSample } from '@/lib/mock/samples'
import styles from './styles.module.css'

export default function NewProjectPage() {
  const t = useT()
  const { lang } = useLang()
  const router = useRouter()

  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [samples, setSamples] = useState<DraftSample[]>([])
  const [learnMode, setLearnMode] = useState(true)
  const [params, setParams] = useState<ParamValues>(() => buildDefaults())
  const [showFirstHint, setShowFirstHint] = useState(true)
  const [openSignals, setOpenSignals] = useState<Record<string, number>>({})

  useEffect(() => {
    const stored = localStorage.getItem('gf.learn_mode')
    if (stored === 'off') setLearnMode(false)
    if (localStorage.getItem('gf.seen_new_hint') === '1') setShowFirstHint(false)
    // Hydrate from a saved draft (round-trips from QC preview / review, or "save draft").
    const raw = sessionStorage.getItem('gf.new_draft')
    if (raw) {
      try {
        const d = JSON.parse(raw)
        if (typeof d.name === 'string') setName(d.name)
        if (typeof d.description === 'string') setDescription(d.description)
        if (Array.isArray(d.samples)) setSamples(d.samples)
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

  const addMockSamples = () => {
    const next = genMockSamples(4)
    setSamples(next)
    toastBus.emit({ type: 'success', message: lang === 'zh' ? '已添加 4 个示例样本' : '4 demo samples added' })
  }

  const groupCount = useMemo(() => {
    const set = new Set(samples.filter((s) => s.group !== 'exclude' && s.group !== null).map((s) => s.group))
    return set.size
  }, [samples])

  const customParamCount = useMemo(
    () => PIPELINE.reduce((sum, step) => sum + diffCount(step, params[step.id]), 0),
    [params]
  )
  const eta = useMemo(() => totalEta(params), [params])

  const canStart = name.trim().length > 0 && samples.length > 0

  const persistDraft = () => {
    sessionStorage.setItem(
      'gf.new_draft',
      JSON.stringify({ name, description, samples, params, learnMode })
    )
  }

  const start = () => {
    if (!canStart) {
      toastBus.emit({ type: 'warning', message: lang === 'zh' ? '请填写项目名并添加样本' : 'Add a project name and samples first' })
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
      for (const [stepId, fields] of Object.entries(patch)) {
        next[stepId] = { ...next[stepId], ...fields }
      }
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
          <h1 className={styles.title}>{t('new.title')}</h1>
          <p className={styles.sub}>{t('new.sub')}</p>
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
              placeholder={
                lang === 'zh'
                  ? '研究目标、样本来源、关注的生物学问题...'
                  : 'Research goal, sample provenance, biological question…'
              }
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
            {samples.length > 0 && (
              <span style={{ color: 'var(--ink-dim)', fontSize: 13 }}>
                {t('new.samples.count', { n: samples.length })}
              </span>
            )}
          </div>
          {samples.length === 0 ? (
            <div className={styles.upload}>
              <div className={styles.uploadInner}>
                <Upload size={32} color="var(--ink-dim)" />
                <h3 className={styles.uploadTitle}>{t('new.upload.title')}</h3>
                <p className={styles.uploadSub}>{t('new.upload.sub')}</p>
                <div className={styles.uploadActions}>
                  <Button variant="outline" leading={<FolderOpen size={14} />} onClick={addMockSamples}>
                    {t('new.upload.browse')}
                  </Button>
                  <Button variant="ghost" leading={<Database size={14} />} onClick={addMockSamples}>
                    {t('new.upload.geo')}
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <div className={styles.samples}>
              {samples.map((s) => (
                <div key={s.id} className={styles.sample}>
                  <span className={styles.sampleName}>{s.name}</span>
                  <span className={styles.sampleMeta}>{s.size}</span>
                  <span className={styles.sampleMeta}>~{s.estCells} cells</span>
                  <div className={styles.groupBtns}>
                    {(['control', 'disease', 'exclude'] as const).map((g) => (
                      <button
                        key={g}
                        type="button"
                        className={[
                          styles.groupBtn,
                          s.group === g && g !== 'exclude' && styles.active,
                          s.group === g && g === 'exclude' && styles.excludeActive,
                        ]
                          .filter(Boolean)
                          .join(' ')}
                        onClick={() => setSamples((prev) => prev.map((x) => (x.id === s.id ? { ...x, group: g } : x)))}
                      >
                        {t(`new.groups.${g}`)}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              <Button variant="ghost" size="sm" onClick={() => setSamples([])}>
                {lang === 'zh' ? '清空样本' : 'Clear samples'}
              </Button>
            </div>
          )}
          {samples.length > 0 && (
            <div className={styles.qcPrompt}>
              <div className={styles.qcPromptText}>
                <div className={styles.qcPromptTitle}>
                  {lang === 'zh' ? '在跑全流程前先看 QC 分布？' : 'Want to see QC distributions first?'}
                </div>
                <div className={styles.qcPromptSub}>
                  {lang === 'zh'
                    ? '快速估算每个样本的 nFeature / mt% 分布，再回头精调阈值（~30 秒）'
                    : 'Quick estimate of per-sample nFeature / mt%, drag thresholds, then commit (~30s)'}
                </div>
              </div>
              <Button variant="outline" size="sm" leading={<Microscope size={13} />} onClick={previewQC}>
                {lang === 'zh' ? '预览 QC 分布' : 'Preview QC'}
              </Button>
            </div>
          )}
        </section>

        {/* Block 3 — groups (inline hint) */}
        <section className={styles.block}>
          <div className={styles.blockHead}>
            <h2 className={styles.blockTitle}>
              <span className={styles.blockNum}>03</span>
              {t('new.block.groups')}
            </h2>
          </div>
          <p style={{ margin: 0, color: 'var(--ink-mid)', fontSize: 13 }}>
            {t('new.groups.hint')} {lang === 'zh' ? `当前分组：${groupCount} 组` : `Current: ${groupCount} groups`}
          </p>
        </section>

        {/* Block 4 — params */}
        <section className={styles.block}>
          <div className={styles.blockHead}>
            <h2 className={styles.blockTitle}>
              <span className={styles.blockNum}>04</span>
              {t('new.block.params')}
            </h2>
            <div className={styles.learnRow}>
              <FlaskConical size={14} color="var(--ink-dim)" />
              <span style={{ fontSize: 13, color: 'var(--ink-mid)' }}>{t('new.learn_mode')}</span>
              <Switch checked={learnMode} onChange={setLearnMode} size="sm" />
            </div>
          </div>
          {showFirstHint && learnMode && (
            <div className={styles.firstHint} style={{ marginBottom: 16 }}>
              {t('new.learn_first')}{' '}
              <button
                type="button"
                onClick={dismissHint}
                style={{ background: 'transparent', border: 0, color: 'var(--primary)', cursor: 'pointer', fontWeight: 600 }}
              >
                {lang === 'zh' ? '知道了' : 'Got it'}
              </button>
            </div>
          )}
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
        sampleCount={samples.length}
        groupCount={groupCount}
        customParamCount={customParamCount}
        totalSteps={PIPELINE.length}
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
