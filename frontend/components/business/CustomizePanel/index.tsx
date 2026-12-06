'use client'
import { useEffect, useState } from 'react'
import { Check, RotateCcw, Save, Trash2 } from 'lucide-react'
import { Drawer } from '@/components/primitives/Drawer'
import { Button } from '@/components/primitives/Button'
import { Input } from '@/components/primitives/Input'
import { Modal } from '@/components/primitives/Modal'
import { useLang, useT } from '@/lib/i18n'
import { REPORT_STEPS, LEGACY_SECTION_MAP } from '@/lib/report-sections'
import styles from './styles.module.css'

export type ReportTheme = 'inherit' | 'light' | 'dark' | 'paper'
export type ReportFont = 'modern' | 'editorial' | 'mono'
export type ReportDensity = 'spacious' | 'normal' | 'compact'
export type AccentName = 'jade' | 'magenta' | 'coral' | 'amber' | 'indigo'
export type FigureScale = 'normal' | 'large' | 'xlarge'
export type CaptionMode = 'full' | 'compact' | 'hidden'

import { type ChartOverride, CHART_PALETTES, DEFAULT_PALETTE } from '@/lib/report-charts'

export interface ReportConfig {
  reportTitle: string
  reportSubtitle: string
  theme: ReportTheme
  font: ReportFont
  density: ReportDensity
  accent: AccentName
  figureScale: FigureScale
  captionMode: CaptionMode
  tablePageSize: number
  showCoverFigure: boolean
  showMethods: boolean
  sections: Record<string, boolean>
  subtypes: Record<'ec' | 'lsec' | 'macrophage', boolean>
  enrichment: {
    go: boolean
    kegg: boolean
    gsea: boolean
    ec: boolean
    macrophage: boolean
  }
  // Per-chart customization (axis/title labels + thresholds), keyed by the
  // figure's backing CSV filename. Travels with the report (download + cloud).
  charts: Record<string, ChartOverride>
  // Global categorical palette for interactive charts.
  chartPalette: string[]
}

interface SavedVersion {
  id: string
  name: string
  createdAt: number
  config: ReportConfig
}

export const DEFAULT_REPORT_CONFIG: ReportConfig = {
  reportTitle: '',
  reportSubtitle: '',
  theme: 'inherit',
  font: 'modern',
  density: 'normal',
  accent: 'jade',
  figureScale: 'normal',
  captionMode: 'full',
  tablePageSize: 80,
  showCoverFigure: true,
  showMethods: true,
  sections: Object.fromEntries(REPORT_STEPS.map((s) => [s.id, true])),
  subtypes: { ec: true, lsec: true, macrophage: true },
  enrichment: { go: true, kegg: true, gsea: true, ec: true, macrophage: true },
  charts: {},
  chartPalette: DEFAULT_PALETTE,
}

/** Migrate legacy section-based configs to the current visible-step shape. */
export function migrateReportConfig(raw: unknown): ReportConfig {
  const base = { ...DEFAULT_REPORT_CONFIG }
  if (!raw || typeof raw !== 'object') return base
  const incoming = raw as Partial<ReportConfig> & { sections?: Record<string, boolean> }

  const sections: Record<string, boolean> = { ...base.sections }
  if (incoming.sections) {
    // New visible-step keys take precedence.
    for (const step of REPORT_STEPS) {
      if (step.id in incoming.sections) {
        sections[step.id] = incoming.sections[step.id] !== false
      }
    }

    // Legacy step9/step10/step11 individual subtype toggles -> grouped step9 + subtypes.
    if (!('step9' in incoming.sections)) {
      const anySubtypeOn = ['step9', 'step10', 'step11'].some((id) => incoming.sections?.[id] !== false)
      sections.step9 = anySubtypeOn
    }
    const subtypeMap: Record<string, 'ec' | 'lsec' | 'macrophage'> = {
      step9: 'ec',
      step10: 'lsec',
      step11: 'macrophage',
    }
    const nextSubtypes = { ...base.subtypes }
    for (const [legacyStep, subtypeKey] of Object.entries(subtypeMap)) {
      if (legacyStep in incoming.sections) {
        nextSubtypes[subtypeKey] = incoming.sections[legacyStep] !== false
      }
    }

    // Legacy appendix key step12 -> visible step10.
    if (!('step10' in incoming.sections) && 'step12' in incoming.sections) {
      sections.step10 = incoming.sections.step12 !== false
    }

    // Map legacy 8-chapter keys to visible step keys.
    for (const [legacyKey, stepIds] of Object.entries(LEGACY_SECTION_MAP)) {
      if (legacyKey in incoming.sections) {
        const on = incoming.sections[legacyKey] !== false
        for (const stepId of stepIds) {
          if (!(stepId in incoming.sections)) {
            sections[stepId] = on
          }
        }
      }
    }

    return {
      ...base,
      ...incoming,
      sections,
      subtypes: { ...base.subtypes, ...(incoming.subtypes ?? {}), ...nextSubtypes },
      enrichment: { ...base.enrichment, ...(incoming.enrichment ?? {}) },
      charts: { ...base.charts, ...(incoming.charts ?? {}) },
    }
  }

  return {
    ...base,
    ...incoming,
    sections,
    subtypes: { ...base.subtypes, ...(incoming.subtypes ?? {}) },
    enrichment: { ...base.enrichment, ...(incoming.enrichment ?? {}) },
    charts: { ...base.charts, ...(incoming.charts ?? {}) },
  }
}

interface Props {
  open: boolean
  onClose: () => void
  projectId: string
  config: ReportConfig
  onChange: (c: ReportConfig) => void
}

const ACCENTS: { id: AccentName; color: string }[] = [
  { id: 'jade', color: 'var(--stain-jade)' },
  { id: 'magenta', color: 'var(--stain-magenta)' },
  { id: 'coral', color: 'var(--stain-coral)' },
  { id: 'amber', color: 'var(--stain-amber)' },
  { id: 'indigo', color: 'var(--stain-indigo)' },
]

const SWATCH_BG: Record<ReportTheme, { bg: string; fg: string }> = {
  inherit: { bg: 'linear-gradient(135deg, var(--bg) 50%, var(--surface) 50%)', fg: 'var(--ink)' },
  light: { bg: '#fafaf9', fg: '#1a1a1a' },
  paper: { bg: '#f7f1e1', fg: '#2d2418' },
  dark: { bg: '#181c25', fg: '#e8e6df' },
}

export function CustomizePanel({ open, onClose, projectId, config, onChange }: Props) {
  const t = useT()
  const { lang } = useLang()
  const [versions, setVersions] = useState<SavedVersion[]>([])
  const [showSave, setShowSave] = useState(false)
  const [versionName, setVersionName] = useState('')
  const [justSaved, setJustSaved] = useState(false)
  const lsKey = `gf.report.${projectId}.versions`

  useEffect(() => {
    try {
      const raw = localStorage.getItem(lsKey)
      if (raw) setVersions(JSON.parse(raw))
    } catch { /* ignore */ }
  }, [lsKey])

  const persist = (next: SavedVersion[]) => {
    setVersions(next)
    localStorage.setItem(lsKey, JSON.stringify(next))
  }
  const normalizeConfig = (raw: ReportConfig) => migrateReportConfig(raw)

  const saveVersion = () => {
    const id = `v_${Date.now()}`
    const name = versionName.trim() || (lang === 'zh' ? `版本 ${versions.length + 1}` : `Version ${versions.length + 1}`)
    persist([...versions, { id, name, createdAt: Date.now(), config }])
    setVersionName('')
    setShowSave(false)
    setJustSaved(true)
    setTimeout(() => setJustSaved(false), 1500)
  }

  const removeVersion = (id: string) => persist(versions.filter((v) => v.id !== id))

  return (
    <Drawer open={open} onClose={onClose} side="right" width={380} title={t('editor.title')}>
      <div className={styles.section}>
        <p className={styles.label}>{lang === 'zh' ? '报告信息' : 'Report info'}</p>
        <Input
          value={config.reportTitle}
          onChange={(e) => onChange({ ...config, reportTitle: e.target.value })}
          placeholder={lang === 'zh' ? '留空使用项目名称' : 'Blank uses project name'}
          label={lang === 'zh' ? '标题' : 'Title'}
        />
        <Input
          value={config.reportSubtitle}
          onChange={(e) => onChange({ ...config, reportSubtitle: e.target.value })}
          placeholder={lang === 'zh' ? '留空使用默认副标题' : 'Blank uses default subtitle'}
          label={lang === 'zh' ? '副标题' : 'Subtitle'}
        />
        <button type="button" className={styles.switchRow} onClick={() => onChange({ ...config, showCoverFigure: !config.showCoverFigure })}>
          <span className={`${styles.checkbox} ${config.showCoverFigure ? styles.checkboxOn : ''}`}>{config.showCoverFigure && <Check size={11} color="#fff" />}</span>
          <span>{lang === 'zh' ? '显示封面示意图' : 'Show cover visual'}</span>
        </button>
        <button type="button" className={styles.switchRow} onClick={() => onChange({ ...config, showMethods: !config.showMethods })}>
          <span className={`${styles.checkbox} ${config.showMethods ? styles.checkboxOn : ''}`}>{config.showMethods && <Check size={11} color="#fff" />}</span>
          <span>{lang === 'zh' ? '显示方法参数框' : 'Show method boxes'}</span>
        </button>
      </div>

      {/* Theme */}
      <div className={styles.section}>
        <p className={styles.label}>{t('editor.theme')}</p>
        <div className={styles.swatchRow}>
          {(['inherit', 'light', 'paper', 'dark'] as ReportTheme[]).map((th) => (
            <button
              key={th}
              type="button"
              className={`${styles.swatchTile} ${config.theme === th ? styles.active : ''}`}
              onClick={() => onChange({ ...config, theme: th })}
            >
              <span className={styles.swatchAa} style={{ background: SWATCH_BG[th].bg, color: SWATCH_BG[th].fg }}>Aa</span>
              <span className={styles.swatchLabel}>
                {th === 'inherit' ? (lang === 'zh' ? '跟随' : 'Inherit') : t(`editor.theme.${th}`)}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Accent */}
      <div className={styles.section}>
        <p className={styles.label}>{t('editor.accent')}</p>
        <p className={styles.hint}>{t('editor.accent.hint')}</p>
        <div className={styles.swatches}>
          {ACCENTS.map((a) => (
            <button
              key={a.id}
              type="button"
              aria-label={a.id}
              className={`${styles.swatch} ${config.accent === a.id ? styles.active : ''}`}
              style={{ background: a.color }}
              onClick={() => onChange({ ...config, accent: a.id })}
            >
              {config.accent === a.id && <Check size={14} color="#fff" />}
            </button>
          ))}
        </div>
      </div>

      {/* Chart palette (global, for interactive charts) */}
      <div className={styles.section}>
        <p className={styles.label}>{lang === 'zh' ? '图表配色' : 'Chart palette'}</p>
        <p className={styles.hint}>{lang === 'zh' ? '交互图的全局分类配色；单张图可在报告里再调。' : 'Global palette for interactive charts; each chart can be tweaked in the report.'}</p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {CHART_PALETTES.map((p) => {
            const active = (config.chartPalette ?? DEFAULT_PALETTE).join(',') === p.colors.join(',')
            return (
              <button key={p.id} type="button" onClick={() => onChange({ ...config, chartPalette: p.colors })}
                style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px', borderRadius: 8, cursor: 'pointer',
                  border: `1px solid ${active ? 'var(--ink)' : 'var(--hairline)'}`, background: 'var(--surface)' }}>
                <span style={{ display: 'flex', borderRadius: 4, overflow: 'hidden' }}>
                  {p.colors.slice(0, 6).map((c) => <span key={c} style={{ width: 16, height: 16, background: c }} />)}
                </span>
                <span style={{ fontSize: 12, color: 'var(--ink-mid)' }}>{p.name[lang]}</span>
                {active && <Check size={13} style={{ marginLeft: 'auto' }} />}
              </button>
            )
          })}
        </div>
      </div>

      {/* Font */}
      <div className={styles.section}>
        <p className={styles.label}>{t('editor.font')}</p>
        <div className={styles.seg}>
          {([
            { value: 'modern' as ReportFont, label: t('editor.font.modern'), font: 'var(--ff-sans)' },
            { value: 'editorial' as ReportFont, label: t('editor.font.editorial'), font: 'var(--ff-editorial)' },
            { value: 'mono' as ReportFont, label: t('editor.font.mono'), font: 'var(--ff-mono)' },
          ]).map((o) => (
            <button
              key={o.value}
              type="button"
              className={`${styles.segBtn} ${config.font === o.value ? styles.active : ''}`}
              onClick={() => onChange({ ...config, font: o.value })}
            >
              <span className={styles.segSample} style={{ fontFamily: o.font }}>Aa</span>
              <span>{o.label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Density */}
      <div className={styles.section}>
        <p className={styles.label}>{t('editor.density')}</p>
        <div className={styles.seg}>
          {([
            { value: 'compact' as ReportDensity, label: t('editor.density.compact') },
            { value: 'normal' as ReportDensity, label: t('editor.density.normal') },
            { value: 'spacious' as ReportDensity, label: t('editor.density.spacious') },
          ]).map((o) => (
            <button
              key={o.value}
              type="button"
              className={`${styles.segBtn} ${config.density === o.value ? styles.active : ''}`}
              onClick={() => onChange({ ...config, density: o.value })}
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>

      <div className={styles.section}>
        <p className={styles.label}>{lang === 'zh' ? '图表显示' : 'Figures'}</p>
        <p className={styles.hint}>{lang === 'zh' ? '这里调整报告展示。图内坐标轴和标题需要回到对应分析步骤重绘。' : 'Controls report display. In-plot axes and titles require rerunning the relevant analysis step.'}</p>
        <div className={styles.seg}>
          {([
            { value: 'normal' as FigureScale, label: lang === 'zh' ? '标准' : 'Normal' },
            { value: 'large' as FigureScale, label: lang === 'zh' ? '放大' : 'Large' },
            { value: 'xlarge' as FigureScale, label: lang === 'zh' ? '超大' : 'XL' },
          ]).map((o) => (
            <button key={o.value} type="button" className={`${styles.segBtn} ${config.figureScale === o.value ? styles.active : ''}`} onClick={() => onChange({ ...config, figureScale: o.value })}>
              {o.label}
            </button>
          ))}
        </div>
        <div className={styles.seg}>
          {([
            { value: 'full' as CaptionMode, label: lang === 'zh' ? '完整图注' : 'Full captions' },
            { value: 'compact' as CaptionMode, label: lang === 'zh' ? '简短' : 'Compact' },
            { value: 'hidden' as CaptionMode, label: lang === 'zh' ? '隐藏' : 'Hidden' },
          ]).map((o) => (
            <button key={o.value} type="button" className={`${styles.segBtn} ${config.captionMode === o.value ? styles.active : ''}`} onClick={() => onChange({ ...config, captionMode: o.value })}>
              {o.label}
            </button>
          ))}
        </div>
      </div>

      <div className={styles.section}>
        <p className={styles.label}>{lang === 'zh' ? '表格' : 'Tables'}</p>
        <div className={styles.seg}>
          {[40, 80, 120].map((n) => (
            <button key={n} type="button" className={`${styles.segBtn} ${config.tablePageSize === n ? styles.active : ''}`} onClick={() => onChange({ ...config, tablePageSize: n })}>
              {n} / page
            </button>
          ))}
        </div>
      </div>

      {/* Section toggles */}
      <div className={styles.section}>
        <p className={styles.label}>{t('editor.sections')}</p>
        <div className={styles.sectionToggles}>
          {REPORT_STEPS.map((s) => {
            const on = config.sections[s.id] !== false
            return (
              <div key={s.id}>
                <button
                  type="button"
                  className={styles.sectionRow}
                  onClick={() => {
                    const nextSections = { ...config.sections, [s.id]: !on }
                    const nextSubtypes = { ...config.subtypes }
                    if (s.id === 'step9') {
                      nextSubtypes.ec = !on
                      nextSubtypes.lsec = !on
                      nextSubtypes.macrophage = !on
                    }
                    onChange({ ...config, sections: nextSections, subtypes: nextSubtypes })
                  }}
                >
                  <span className={`${styles.checkbox} ${on ? styles.checkboxOn : ''}`}>
                    {on && <Check size={11} color="#fff" />}
                  </span>
                  <span className={styles.sectionNum}>{String(s.num).padStart(2, '0')}</span>
                  <span className={`${styles.sectionLabel} ${on ? '' : styles.sectionOff}`}>{t(s.titleKey)}</span>
                </button>
                {s.id === 'step8' && (
                  <div className={`${styles.subRows} ${on ? '' : styles.subRowsMuted}`}>
                    {[
                      { key: 'go', label: 'GO' },
                      { key: 'kegg', label: 'KEGG' },
                      { key: 'gsea', label: 'GSEA' },
                    ].map(({ key, label }) => {
                      const childOn = config.enrichment?.[key as keyof ReportConfig['enrichment']] !== false
                      return (
                        <button
                          key={key}
                          type="button"
                          className={styles.subRow}
                          onClick={() => onChange({
                            ...config,
                            enrichment: { ...DEFAULT_REPORT_CONFIG.enrichment, ...(config.enrichment ?? {}), [key]: !childOn },
                          })}
                        >
                          <span className={`${styles.checkbox} ${childOn ? styles.checkboxOn : ''}`}>
                            {childOn && <Check size={11} color="#fff" />}
                          </span>
                          <span className={`${styles.sectionLabel} ${childOn ? '' : styles.sectionOff}`}>
                            {lang === 'zh' ? `显示 ${label} 富集` : `Show ${label} enrichment`}
                          </span>
                        </button>
                      )
                    })}
                    {[
                      { key: 'ec', label: 'EC' },
                      { key: 'macrophage', label: 'Macrophage' },
                    ].map(({ key, label }) => {
                      const childOn = config.enrichment?.[key as keyof ReportConfig['enrichment']] !== false
                      return (
                        <button
                          key={key}
                          type="button"
                          className={styles.subRow}
                          onClick={() => onChange({
                            ...config,
                            enrichment: { ...DEFAULT_REPORT_CONFIG.enrichment, ...(config.enrichment ?? {}), [key]: !childOn },
                          })}
                        >
                          <span className={`${styles.checkbox} ${childOn ? styles.checkboxOn : ''}`}>
                            {childOn && <Check size={11} color="#fff" />}
                          </span>
                          <span className={`${styles.sectionLabel} ${childOn ? '' : styles.sectionOff}`}>
                            {lang === 'zh' ? `显示 ${label} 细胞类型` : `Show ${label} cell type`}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                )}
                {s.id === 'step9' && (
                  <div className={`${styles.subRows} ${on ? '' : styles.subRowsMuted}`}>
                    {[
                      { key: 'ec', label: 'EC' },
                      { key: 'lsec', label: 'LSEC' },
                      { key: 'macrophage', label: lang === 'zh' ? '巨噬细胞' : 'Macrophage' },
                    ].map(({ key, label }) => {
                      const childOn = config.subtypes?.[key as keyof ReportConfig['subtypes']] !== false
                      return (
                        <button
                          key={key}
                          type="button"
                          className={styles.subRow}
                          onClick={() => onChange({
                            ...config,
                            subtypes: { ...DEFAULT_REPORT_CONFIG.subtypes, ...(config.subtypes ?? {}), [key]: !childOn },
                          })}
                        >
                          <span className={`${styles.checkbox} ${childOn ? styles.checkboxOn : ''}`}>
                            {childOn && <Check size={11} color="#fff" />}
                          </span>
                          <span className={`${styles.sectionLabel} ${childOn ? '' : styles.sectionOff}`}>
                            {lang === 'zh' ? `显示 ${label} 亚群` : `Show ${label} subtype`}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>

      {/* Versions */}
      <div className={styles.section}>
        <p className={styles.label}>{t('res.versions')}</p>
        {versions.length === 0 ? (
          <p className={styles.empty}>{t('editor.versions.empty')}</p>
        ) : (
          <div className={styles.versions}>
            {versions.map((v) => (
              <div key={v.id} className={styles.version} onClick={() => onChange(normalizeConfig(v.config))} role="button" tabIndex={0}>
                <span className={styles.versionSwatch} style={{ background: SWATCH_BG[v.config.theme === 'inherit' ? 'light' : v.config.theme].bg }}>Aa</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className={styles.versionName}>{v.name}</div>
                  <div className={styles.versionMeta}>
                    <span className={styles.versionDot} style={{ background: ACCENTS.find((a) => a.id === v.config.accent)?.color }} />
                    {v.config.font} · {v.config.density}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); removeVersion(v.id) }}
                  className={styles.versionDel}
                  aria-label="delete"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Footer actions */}
      <div className={styles.footer}>
        <Button variant="ghost" leading={<RotateCcw size={13} />} onClick={() => onChange(DEFAULT_REPORT_CONFIG)}>
          {t('editor.reset')}
        </Button>
        <span style={{ flex: 1 }} />
        <Button leading={justSaved ? <Check size={13} /> : <Save size={14} />} onClick={() => setShowSave(true)}>
          {justSaved ? t('editor.saved') : t('res.save_version')}
        </Button>
      </div>

      <Modal
        open={showSave}
        onClose={() => setShowSave(false)}
        title={lang === 'zh' ? '给这个版本起个名字' : 'Name this version'}
        footer={
          <>
            <Button variant="ghost" onClick={() => setShowSave(false)}>{t('common.cancel')}</Button>
            <Button onClick={saveVersion}>{t('common.save')}</Button>
          </>
        }
      >
        <Input
          value={versionName}
          onChange={(e) => setVersionName(e.target.value)}
          placeholder={lang === 'zh' ? '例如：投稿版 v1' : 'e.g. Submission draft v1'}
          autoFocus
        />
      </Modal>
    </Drawer>
  )
}
