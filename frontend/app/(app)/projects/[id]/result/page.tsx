'use client'
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useParams } from 'next/navigation'
import useSWR from 'swr'
import { ChevronRight, Download, FileText, Microscope, Printer, Search, Sliders, Workflow } from 'lucide-react'
import { ResultImage as FigureImg } from '@/components/business/ResultImage'
import { Button } from '@/components/primitives/Button'
import { Modal } from '@/components/primitives/Modal'
import { CustomizePanel, DEFAULT_REPORT_CONFIG, migrateReportConfig, type ReportConfig, type AccentName } from '@/components/business/CustomizePanel'

import { useLang, useT } from '@/lib/i18n'
import { api, apiErrorMessage, assetUrl, getProject, getProjectAssets, getProjectTable, getDraft, putDraft, type Project, type ProjectAssets, type ProjectTable } from '@/lib/api'
import { toastBus } from '@/lib/toast-bus'
import { REPORT_STEPS } from '@/lib/report-sections'
import { PIPELINE, formatValue } from '@/lib/pipeline-steps'
import { fromBackendStepParams, PARAM_MAP_UNSUPPORTED } from '@/lib/pipeline-param-map'
import { InlineChart, ChartToggle } from '@/components/business/ReportChart'
import { chartForFigure, DEFAULT_PALETTE, type ChartOverride } from '@/lib/report-charts'
// Provides the project id to ReportFigure (deeply nested) without threading it
// through every call site, so figures can fetch their backing CSV for the
// interactive chart view.
const ProjectIdContext = createContext<string>('')
// Per-figure chart overrides live on the report config, so edits travel with
// the download and persist to the cloud alongside the rest of report settings.
const ChartCfgContext = createContext<{ overrides: Record<string, ChartOverride>; setOverride: (file: string, o: ChartOverride) => void; palette: string[] } | null>(null)

// Summary fields remain unavailable until returned by the pipeline.
type RealSummary = {
  project_name?: string
  updated_at?: string
  total_cells?: number | null
  samples?: number | null
  retained_pct?: number | null
  samples_by_group?: Record<string, number>
  cells_by_group?: Record<string, number>
  clusters?: number | null
  cell_types?: number | null
  top_types?: string[]
  duration_human?: string
  total_degs?: number | null
  significant_pathways?: number | null
  go_terms?: number | null
  kegg_terms?: number | null
  lr_pairs?: number | null
  cellchat_skipped?: boolean
  step_timings?: StepTiming[]
  step_params?: StepParamEntry[]
  artifacts?: Artifact[]
}
type StepTiming = { step: number; name: string; duration_sec?: number | null; duration_human?: string }
type StepParamEntry = { step: number; name: string; params: Record<string, unknown> }
type Artifact = { step: number; step_name: string; key: string; filename: string; size_bytes: number; file_type: string }
import styles from './styles.module.css'

const ACCENT_MAP: Record<AccentName, string> = {
  jade: 'var(--stain-jade)',
  magenta: 'var(--stain-magenta)',
  coral: 'var(--stain-coral)',
  amber: 'var(--stain-amber)',
  indigo: 'var(--stain-indigo)',
}
const ACCENT_SOFT_MAP: Record<AccentName, string> = {
  jade: 'var(--stain-jade-soft)',
  magenta: 'var(--stain-magenta-soft)',
  coral: 'var(--stain-coral-soft)',
  amber: 'var(--stain-amber-soft)',
  indigo: 'var(--stain-indigo-soft)',
}


const RUN_SECTION = { id: 'run-summary', titleKey: 'run-summary' }

export default function ResultPage() {
  const t = useT()
  const { lang } = useLang()
  const params = useParams<{ id: string }>()
  const id = params.id

  const { data: project, error: projectError, isLoading: projectLoading } = useSWR<Project>(['/project', id], () => getProject(id))
  const { data: realSummary, error: summaryError, mutate: reloadSummary } = useSWR<RealSummary>(
    id ? ['/project-summary', id] : null,
    () => api.get<RealSummary>(`/api/projects/${id}/summary`).then(r => r.data)
  )
  const { data: assets, error: assetsError, mutate: reloadAssets } = useSWR<ProjectAssets>(
    id ? ['/project-assets', id] : null,
    () => getProjectAssets(id)
  )
  const SUM = {
    total_cells: realSummary?.total_cells ?? '—',
    samples:     realSummary?.samples ?? '—',
    retained_pct: realSummary?.retained_pct ?? '—',
    clusters:    realSummary?.clusters ?? '—',
    cell_types:  realSummary?.cell_types ?? '—',
    duration:    realSummary?.duration_human || '—',
    total_degs:  realSummary?.total_degs ?? '—',
    significant_pathways: realSummary?.significant_pathways ?? '—',
    lr_pairs:    realSummary?.lr_pairs ?? '—',
    cellchat_skipped: realSummary?.cellchat_skipped ?? false,
    top_types: realSummary?.top_types ?? [],
  }
  const fig = (name: string) => assetUrl(`/api/projects/${id}/figures/${name}`)
  const FIGS = {
    umap: fig('06_umap_annotated.png'),
    batch: fig('04_batch_umap.png'),
    elbow: fig('04_elbow_plot.png'),
    qcPre: fig('02_qc_prefilter.png'),
    qcPost: fig('02_qc_postfilter.png'),
    qcScatter: fig('02_qc_scatter.png'),
    variable: fig('03_variable_features.png'),
    clusters: fig('05_umap_clusters.png'),
    clustree: fig('05_clustree.png'),
    featureMarkers: fig('06_feature_markers.png'),
    dotMarkers: fig('06_dotplot_markers.png'),
    markerHeatmap: fig('06_marker_heatmap.png'),
    proportion: fig('06_celltype_proportion.png'),
    proportionSample: fig('06_celltype_proportion_sample.png'),
    proportionBox: fig('06_proportion_boxplot.png'),
    goEC: fig('08_go_EC.png'),
    keggEC: fig('08_kegg_EC.png'),
    goMac: fig('08_go_Macrophage.png'),
    keggMac: fig('08_kegg_Macrophage.png'),
    gseaEC: fig('08_gsea_go_EC.png'),
    gseaMac: fig('08_gsea_go_Macrophage.png'),
    ecSubtype: fig('09_ec_subtype_umap.png'),
    ecProp: fig('09_ec_proportion.png'),
    lsecSubtype: fig('10_lsec_subtype_umap.png'),
    lsecProp: fig('10_lsec_proportion.png'),
    macSubtype: fig('11_mac_subtype_umap.png'),
    macProp: fig('11_mac_proportion.png'),
  }
  const [openCustomize, setOpenCustomize] = useState(false)
  const [config, setConfig] = useState<ReportConfig>(DEFAULT_REPORT_CONFIG)
  const [downloadingBundle, setDownloadingBundle] = useState(false)
  const isOn = (id: string) => id === RUN_SECTION.id || config.sections[id] !== false
  const enrichmentConfig = { ...DEFAULT_REPORT_CONFIG.enrichment, ...(config.enrichment ?? {}) }
  const tocItems = useMemo(() => {
    const items: Array<{ id: string; label: string; num: string; depth?: 1 | 2 }> = [
      { id: 'run-summary', label: lang === 'zh' ? '执行摘要' : 'Executive summary', num: '00' },
    ]
    for (const step of REPORT_STEPS) {
      if (config.sections[step.id] === false) continue
      const num = String(step.num).padStart(2, '0')
      items.push({ id: step.id, label: t(step.titleKey), num })
      if (step.subSections) {
        step.subSections.forEach((sub, i) => {
          if (step.id === 'step8' && ['go', 'kegg', 'gsea'].includes(sub.id)) {
            if (config.enrichment?.[sub.id as 'go'|'kegg'|'gsea'] === false) return
          }
          if (step.id === 'step9' && ['ec', 'lsec', 'mac'].includes(sub.id)) {
            if (config.subtypes?.[sub.id === 'mac' ? 'macrophage' : sub.id as 'ec'|'lsec'|'macrophage'] === false) return
          }
          items.push({ id: `${step.id}-${sub.id}`, label: t(sub.labelKey), num: `${num}.${i + 1}`, depth: 2 })
        })
      }
    }
    return items
  }, [config.sections, config.enrichment, config.subtypes, lang, t])
  const sectionNum = (sectionId: string) => tocItems.find((item) => item.id === sectionId)?.num ?? ''
  function SubSection({ stepId, subId, labelKey, children }: {
    stepId: string
    subId: string
    labelKey: string
    children: React.ReactNode
  }) {
    return (
      <div id={`${stepId}-${subId}`} className={styles.subsection}>
        <h3 className={styles.subsectionH}>{sectionNum(`${stepId}-${subId}`)} · {t(labelKey)}</h3>
        {children}
      </div>
    )
  }
  const [activeSection, setActiveSection] = useState<string>(RUN_SECTION.id)

  // Load saved config last-used (if any version) — fallback default.
  // Load report config: cloud copy (cross-device) wins over the local one, else
  // the local fallback, else defaults.
  const cloudLoaded = useRef(false)
  useEffect(() => {
    let local: unknown
    try { const raw = localStorage.getItem(`gf.report.${id}.last`); if (raw) local = JSON.parse(raw) } catch { /* ignore */ }
    if (local) setConfig(migrateReportConfig(local))
    getDraft<ReportConfig>(id, 'report')
      .then((cloud) => { if (cloud) setConfig(migrateReportConfig(cloud)) })
      .catch(() => { /* cloud config optional */ })
      .finally(() => { cloudLoaded.current = true })
  }, [id])

  useEffect(() => {
    try { localStorage.setItem(`gf.report.${id}.last`, JSON.stringify(config)) } catch { /* ignore */ }
    if (!cloudLoaded.current) return  // don't overwrite cloud before the initial load resolves
    const t = window.setTimeout(() => { void putDraft(id, 'report', config).catch(() => {}) }, 800)
    return () => window.clearTimeout(t)
  }, [config, id])

  useEffect(() => {
    const updateActive = () => {
      let current = tocItems[0]?.id ?? RUN_SECTION.id
      for (const item of tocItems) {
        const el = document.getElementById(item.id)
        if (!el) continue
        if (el.getBoundingClientRect().top <= 140) current = item.id
      }
      setActiveSection(current)
    }
    updateActive()
    window.addEventListener('scroll', updateActive, { passive: true })
    window.addEventListener('resize', updateActive)
    return () => {
      window.removeEventListener('scroll', updateActive)
      window.removeEventListener('resize', updateActive)
    }
  }, [tocItems])

  const reportName = config.reportTitle.trim() || project?.name || (lang === 'zh' ? '分析报告' : 'Analysis report')
  const publishedAt = project?.updated_at ? new Date(project.updated_at) : null
  const reportDate = publishedAt && !Number.isNaN(publishedAt.getTime()) ? publishedAt.toLocaleDateString(lang === 'zh' ? 'zh-CN' : 'en-GB') : '—'
  const retention = typeof SUM.retained_pct === 'number' ? `${SUM.retained_pct}%` : '—'
  const groupNames = project?.grouping?.groups?.map((g) => g.name).filter(Boolean) ?? []
  const controlGroup = project?.grouping?.control_group || groupNames[0]
  const nonControlGroups = controlGroup ? groupNames.filter((name) => name !== controlGroup) : groupNames.slice(1)
  const diseasePairs = controlGroup ? nonControlGroups.map((name) => `${name} vs ${controlGroup}`) : []
  const diseasePairPairs = nonControlGroups.flatMap((left, i) => nonControlGroups.slice(i + 1).map((right) => `${right} vs ${left}`))
  const pairwiseLabels = [...diseasePairs, ...diseasePairPairs]
  const comparisonLabel =
    groupNames.length > 2
      ? pairwiseLabels.join(' / ')
      : project?.grouping?.disease_group && project?.grouping?.control_group
      ? `${project.grouping.disease_group} vs ${project.grouping.control_group}`
      : groupNames.length > 0
        ? groupNames.join(' / ')
        : (lang === 'zh' ? '组间比较' : 'Group comparison')
  const groupSummary = groupNames.length > 0
    ? groupNames.map((name) => {
      const samples = realSummary?.samples_by_group?.[name]
      const cells = realSummary?.cells_by_group?.[name]
      return `${name}${samples ? ` ${samples} samples` : ''}${cells ? `, ${cells.toLocaleString()} cells` : ''}`
    }).join(' · ')
    : comparisonLabel
  const comparisonSummary = pairwiseLabels.length > 0 ? pairwiseLabels.join(' / ') : comparisonLabel
  const analysisTitle = config.reportSubtitle.trim() || (lang === 'zh' ? '单细胞转录组综合分析报告' : 'Integrated scRNA-seq Analysis Report')

  const accentColor = ACCENT_MAP[config.accent]
  const themeStyle = { ['--primary' as never]: accentColor, ['--primary-soft' as never]: ACCENT_SOFT_MAP[config.accent] }
  const timings = realSummary?.step_timings ?? []
  const maxTimingSec = Math.max(...timings.map((ti) => ti.duration_sec ?? 0), 1)
  const artifacts = realSummary?.artifacts?.length ? realSummary.artifacts : []
  const figureNames = assets?.figures ?? []
  const tableNames = assets?.tables ?? []
  const pickFigures = (pattern: RegExp) => figureNames.filter((name) => pattern.test(name))
  const pickTables = (pattern: RegExp) => tableNames.filter((name) => pattern.test(name))
  // Any step-8 cell type (set by the tissue preset), not just EC / Macrophage.
  const volcanoFigures = pickFigures(/^08_volcano_[^.]+\.png$/)
  const degTables = pickTables(/^08_deg_[^.]+\.csv$/)
  const goFigures = pickFigures(/^08_go_[^.]+\.png$/)
  const goTables = pickTables(/^08_go_[^.]+\.csv$/)
  const keggFigures = pickFigures(/^08_kegg_[^.]+\.png$/)
  const keggTables = pickTables(/^08_kegg_[^.]+\.csv$/)
  const gseaFigures = pickFigures(/^08_gsea_go_[^.]+\.png$/)
  const gseaTables = pickTables(/^08_gsea_go_[^.]+\.csv$/)
  const enrichmentTables = [...goTables, ...keggTables, ...gseaTables]
  const primaryCellchatComparison = project?.grouping?.disease_group && project?.grouping?.control_group
    ? `${project.grouping.disease_group} vs ${project.grouping.control_group}`
    : comparisonLabel
  const cellchatFigures = {
    compare: pickFigures(/^07_cellchat_compare_count(?:_|\.png)/),
    diff: pickFigures(/^07_cellchat_diff_network(?:_|\.png)/),
    pathway: pickFigures(/^07_cellchat_pathway_scatter(?:_|\.png)/),
    bubble: pickFigures(/^07_cellchat_bubble(?:_|\.png)/).filter((name) => !name.includes('_full')),
    bubbleFull: pickFigures(/^07_cellchat_bubble_full(?:_|\.png)/),
  }
  const renderedTables = new Set([
    '02_qc_summary.csv', '02_doublet_rate.csv', '03_variable_features.csv',
    '04_pca_variance.csv', '05_cluster_composition.csv',
    '05_cell_cluster_assignment.csv', '06_cell_annotation.csv',
    '06_celltype_proportion.csv',
    '06_proportion_test.csv',
    ...degTables,
    ...enrichmentTables,
    '07_cellchat_lr_pairs.csv',
    '07_cellchat_pathways.csv',
    '09_ec_proportion.csv',
    '09_ec_subtype_markers.csv',
    '10_lsec_proportion.csv',
    '10_lsec_subtype_markers.csv',
    '11_mac_proportion.csv',
    '11_mac_polarization.csv',
    '11_mac_subtype_markers.csv',
  ])
  const appendixTables = tableNames.filter((name) => !renderedTables.has(name))
  const buildReportHtml = async () => {
    const toc = document.querySelector(`.${styles.toc}`)?.cloneNode(true) as HTMLElement | null
    const report = document.querySelector(`.${styles.report}`)?.cloneNode(true) as HTMLElement | null
    if (!report) throw new Error('Report is not ready')
    report.querySelectorAll<HTMLElement>('[data-export-table]').forEach(section => {
      const slot = document.createElement('div')
      slot.dataset.exportTable = section.dataset.exportTable
      section.replaceWith(slot)
    })
    report.querySelectorAll('input, select').forEach(el => el.remove())
    // Strip interactive chart controls (toggle + edit toolbar); the SVG chart
    // (ECharts SVG renderer, so it survives cloneNode/serialization) stays.
    report.querySelectorAll('[data-chart-ui]').forEach((el) => el.remove())
    report.querySelectorAll(`.${styles.actions}`).forEach((el) => el.remove())
    const normalizeSrc = (src: string) => {
      const match = src.match(/\/api\/projects\/[^/]+\/figures\/([^?#]+)/)
      return match ? `figures/${decodeURIComponent(match[1])}` : src
    }
    report.querySelectorAll('img').forEach((img) => {
      img.setAttribute('src', normalizeSrc(img.getAttribute('src') || ''))
      img.removeAttribute('loading')
    })
    // Inline stylesheets so the exported HTML stays usable offline / outside
    // the Next.js dev server. Falls back to the original <link> on fetch error.
    const cssBlocks = await Promise.all(
      Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')).map(async (link) => {
        try {
          const res = await fetch(link.href)
          if (!res.ok) throw new Error('Stylesheet unavailable')
          const css = await res.text()
          return `<style>/* ${escapeHtml(link.href)} */\n${css}</style>`
        } catch {
          return `<link rel="stylesheet" href="${link.href}">`
        }
      })
    )
    const cssLinks = cssBlocks.join('\n')
    return `<!doctype html>
<html lang="${lang}" data-theme="light">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(reportName)}</title>
  ${cssLinks}
  <style>
    body { margin: 0; background: #f5f7fa; }
    .exportShell { --primary: ${accentColor}; --primary-soft: ${ACCENT_SOFT_MAP[config.accent]}; display: grid; grid-template-columns: 210px minmax(0, 1fr); gap: 28px; max-width: 1440px; margin: 0 auto; padding: 40px; }
    .exportShell aside { position: sticky !important; top: 24px !important; align-self: start; height: calc(100vh - 48px) !important; max-height: calc(100vh - 48px) !important; width: auto !important; padding-top: 0 !important; overflow-y: auto; }
    .exportShell article { margin-left: 0 !important; max-width: 1040px; padding-top: 0 !important; }
    button, .${styles.actions} { display: none !important; }
    @media (max-width: 900px) { .exportShell { display: block; padding: 16px; } .exportShell aside { position: static !important; height: auto !important; max-height: 240px !important; margin-bottom: 20px; display: flex !important; } }
    @media print { .exportShell { display: block; padding: 0; } .exportShell aside { position: static !important; display: block !important; height: auto !important; max-height: none !important; margin-bottom: 24px; } }
  </style>
</head>
<body>
  <main class="exportShell">
    ${toc ? toc.outerHTML : ''}
    ${report.outerHTML}
  </main>
</body>
</html>`
  }
  const downloadResultBundle = async () => {
    setDownloadingBundle(true)
    try {
      const res = await api.post(`/api/projects/${id}/result.zip`, {
        report_title: reportName,
        report_config: config,
        report_html: await buildReportHtml(),
      }, { responseType: 'blob' })
      const blobUrl = URL.createObjectURL(res.data)
      const a = document.createElement('a')
      a.href = blobUrl
      a.download = `GenFlow_result_${id.slice(0, 8)}.zip`
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 30_000)
    } catch (e) {
      toastBus.emit({ type: 'error', message: apiErrorMessage(e, lang === 'zh' ? '打包下载失败' : 'Failed to download bundle') })
    } finally {
      setDownloadingBundle(false)
    }
  }

  if (projectError) return <div role="alert">{lang === 'zh' ? '无法加载项目，请返回工作台重试。' : 'Unable to load project. Return to the workbench to retry.'}<Button href="/bench">{lang === 'zh' ? '返回工作台' : 'Back to workbench'}</Button></div>
  if (projectLoading || !project) return <p role="status">{lang === 'zh' ? '正在加载项目…' : 'Loading project…'}</p>
  return (
    <ProjectIdContext.Provider value={id}>
    <ChartCfgContext.Provider value={{ overrides: config.charts ?? {}, setOverride: (file, o) => setConfig((c) => ({ ...c, charts: { ...c.charts, [file]: o } })), palette: config.chartPalette ?? DEFAULT_PALETTE }}>
    <div className={styles.page} style={themeStyle} data-theme={config.theme === 'inherit' ? undefined : config.theme}>
      <div className={styles.mobileToc}>
        <label htmlFor="report-section-jump">{lang === 'zh' ? '报告目录' : 'Report contents'}</label>
        <select id="report-section-jump" value={activeSection} onChange={event => {
          const section = document.getElementById(event.target.value)
          section?.scrollIntoView({ behavior: 'instant', block: 'start' })
          setActiveSection(event.target.value)
        }}>{tocItems.map(item => <option key={item.id} value={item.id}>{item.depth === 2 ? '　' : ''}{item.label}</option>)}</select>
      </div>
      <aside className={styles.toc} aria-label={lang === 'zh' ? '报告目录' : 'Report contents'}>
        <div className={styles.tocHead}>{t('res.toc')}</div>
        {tocItems.map((item) => (
          <a
            key={item.id}
            href={`#${item.id}`}
            aria-current={activeSection === item.id ? 'location' : undefined}
            className={`${styles.tocLink} ${item.depth === 2 ? styles.tocSubLink : ''} ${activeSection === item.id ? styles.active : ''}`}
          >
            <span className={styles.tocNum}>{item.num}</span>
            {item.label}
          </a>
        ))}
      </aside>

      <article
        className={styles.report}
        data-theme={config.theme === 'inherit' ? undefined : config.theme}
        data-font={config.font}
        data-density={config.density}
        data-figure-scale={config.figureScale}
        data-caption-mode={config.captionMode}
        data-show-methods={config.showMethods ? 'true' : 'false'}
        style={themeStyle}
      >
        <header className={styles.cover}>
          <p className={styles.reportNotice} role="status">{lang === 'zh' ? '仅展示已生成结果；— 表示数据暂不可用。表格为分页预览，完整数据请查看下载包内 CSV。' : 'Only generated results are shown; — means unavailable. Tables are paginated previews; full data is in the downloaded CSV files.'}</p>
          {(summaryError || assetsError) && <div className={styles.reportWarning} role="alert">{lang === 'zh' ? '部分结果加载失败。' : 'Some results failed to load.'}<Button variant="outline" onClick={() => { void reloadSummary(); void reloadAssets() }}>{lang === 'zh' ? '重新加载' : 'Reload'}</Button></div>}
          {project?.display_status !== 'completed' && <p className={styles.reportWarning} role="status">{lang === 'zh' ? '本项目尚未完成，或已有结果需要更新。请先在流程页核对状态。' : 'This project is incomplete or results need updating. Check the pipeline status.'}</p>}
          <div className={styles.coverEyebrow}>
            <span>GenFlow report</span>
            <span className={styles.coverSep}>—</span>
            <span>scRNA-seq</span>
            <span className={styles.coverSep}>—</span>
            <span>{comparisonLabel}</span>
          </div>
          <div className={styles.coverTitleBlock}>
            <h1 className={styles.coverTitle}>{reportName}</h1>
            <p className={styles.coverSubtitle}>{analysisTitle}</p>
          </div>
          <div className={styles.coverMetaGrid}>
            <CoverMeta label={lang === 'zh' ? '数据规模' : 'Scale'} value={`${SUM.samples ?? '—'} samples · ${SUM.total_cells.toLocaleString()} cells`} />
            <CoverMeta label={lang === 'zh' ? '分析对象' : 'Biology'} value={`${SUM.cell_types} types · ${SUM.clusters} clusters`} />
            <CoverMeta label={lang === 'zh' ? '分组设计' : 'Groups'} value={groupSummary} />
            <CoverMeta label={lang === 'zh' ? '报告时间' : 'Updated'} value={reportDate} />
          </div>
          <p className={styles.coverDeck}>
            {lang === 'zh'
              ? `本报告整合质控、降维聚类、细胞类型注释、差异表达、GO/KEGG/GSEA 富集、细胞通讯和关键亚群分析。当前分组比较为 ${comparisonSummary}；结果共识别 ${SUM.cell_types} 种主要细胞类型，汇总 ${SUM.total_degs.toLocaleString()} 条差异表达记录和 ${SUM.significant_pathways} 条通路/基因集记录${SUM.cellchat_skipped ? '，本次运行未生成 CellChat 通讯结果。' : `，并汇总 ${SUM.lr_pairs} 条配体-受体通讯记录。`}`
              : `This report combines QC, embedding and clustering, cell-type annotation, differential expression, GO/KEGG/GSEA enrichment, cell communication, and subtype analysis. The reported comparisons are ${comparisonSummary}; outputs summarize ${SUM.cell_types} cell types, ${SUM.total_degs.toLocaleString()} differential-expression records, ${SUM.significant_pathways} pathway/gene-set records${SUM.cellchat_skipped ? ', with CellChat skipped in this run.' : `, and ${SUM.lr_pairs} ligand-receptor records.`}`}
          </p>
          <div className={styles.coverByline}>
            <span>{t('res.published')} {reportDate}</span>
            <span>{lang === 'zh' ? '耗时' : 'Duration'} {SUM.duration}</span>
            <span>QC {retention}</span>

          </div>
          <div className={styles.actions}>
            <Button leading={<Sliders size={14} />} onClick={() => setOpenCustomize(true)}>
              {t('res.customize')}
            </Button>
            {/* Back to the pipeline view — the only place single-step re-runs live.
                Completed projects land here on /result with no other way to reach
                /progress, so users can't re-run a step (e.g. re-annotate). */}
            <Button
              variant="outline"
              leading={<Workflow size={14} />}
              href={`/projects/${id}/progress`}
            >
              {lang === 'zh' ? '流程 / 重新运行' : 'Pipeline / Re-run'}
            </Button>
            <Button
              variant="outline"
              leading={<Download size={14} />}
              onClick={downloadResultBundle}
              loading={downloadingBundle}
            >
              {lang === 'zh' ? '下载离线报告与完整表格' : 'Download offline report & full tables'}
            </Button>
            <Button
              variant="outline"
              leading={<Printer size={14} />}
              onClick={() => window.print()}
            >
              {lang === 'zh' ? '打印 / 另存为 PDF' : 'Print / save as PDF'}
            </Button>
          </div>
          {config.showCoverFigure && (
            <div className={styles.coverViz}>
              <ReportFigure src={FIGS.umap} alt="Cell type UMAP" caption={lang === 'zh' ? '细胞类型总览 · UMAP' : 'Cell-type overview · UMAP'} height={380} />
            </div>
          )}
        </header>

        <section id="run-summary" className={`${styles.section} ${styles.summaryPanel}`}>
          <div>
            <div className={styles.sectionNum}>§ 00 · Executive Summary</div>
            <h2 className={styles.sectionH}>00 · {lang === 'zh' ? '执行摘要' : 'Executive summary'}</h2>
          </div>
          <div className={styles.runSummary}>
            <RunCard label={lang === 'zh' ? '质控后细胞' : 'Cells after QC'} value={SUM.total_cells.toLocaleString()} note={`${lang === 'zh' ? '保留率' : 'Retention'} ${retention}`} primary />
            <RunCard label={lang === 'zh' ? '样本数量' : 'Samples'} value={`${SUM.samples ?? '—'}`} note={comparisonSummary} />
            <RunCard label={lang === 'zh' ? '细胞类型' : 'Cell types'} value={`${SUM.cell_types}`} note={`${SUM.clusters} ${lang === 'zh' ? '聚类' : 'clusters'}`} />
            <RunCard label={lang === 'zh' ? '运行耗时' : 'Runtime'} value={SUM.duration || '—'} note={reportDate} />
          </div>
          <details className={styles.timing}>
            <summary><ChevronRight size={14} />{lang === 'zh' ? '步骤运行时间' : 'Step runtime'}</summary>
            <table className={styles.timingTable}>
              <tbody>
                {timings.map((row) => (
                  <tr key={row.step}>
                    <td className={styles.timingNum}>{String(row.step).padStart(2, '0')}</td>
                    <td>{row.name}</td>
                    <td className={styles.timingBar}><i style={{ width: `${Math.max(12, Math.min(100, ((row.duration_sec ?? 0) / maxTimingSec) * 100))}%` }} /></td>
                    <td className={styles.timingDur}>{row.duration_human || `${Math.round(row.duration_sec ?? 0)}s`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </section>

        {isOn('step1') && (
          <section id="step1" className={styles.section}>
            <div className={styles.sectionNum}>§ {sectionNum('step1')} · Step 01</div>
            <h2 className={styles.sectionH}>{sectionNum('step1')} · {t('res.step1')}</h2>
            <div className={styles.prose}>
              <p>{t('res.step1.desc')}</p>
            </div>
            <div className={styles.keyStats}>
              <KeyStat value={`${SUM.samples ?? '—'}`} label={lang === 'zh' ? '样本数' : 'Samples'} />
              <KeyStat value={`${SUM.total_cells.toLocaleString()}`} label={lang === 'zh' ? '总细胞数' : 'Total cells'} />
              <KeyStat value={`${groupNames.length || '—'}`} label={lang === 'zh' ? '分组数' : 'Groups'} />
              <KeyStat value={comparisonSummary} label={lang === 'zh' ? '比较设计' : 'Comparisons'} />
            </div>
            <StepParams step={1} summary={realSummary} lang={lang} />
          </section>
        )}

        {isOn('step2') && (
          <section id="step2" className={styles.section}>
            <div className={styles.sectionNum}>§ {sectionNum('step2')} · Step 02</div>
            <h2 className={styles.sectionH}>{sectionNum('step2')} · {t('res.step2')}</h2>
            <MethodBox
              title={lang === 'zh' ? '质控策略' : 'QC strategy'}
              desc={lang === 'zh'
                ? `基于 nFeature、nCount、线粒体比例和双细胞评分过滤低质量细胞。质控后保留 ${SUM.total_cells.toLocaleString()} 个细胞（保留率 ${retention}）。`
                : `Low-quality cells were filtered by nFeature, nCount, mitochondrial percentage, and doublet scores. ${SUM.total_cells.toLocaleString()} cells retained (${retention} retention).`}
              meta="Seurat · DoubletFinder / Scrublet · mt% filter"
              params={<StepParams step={2} summary={realSummary} lang={lang} />}
            />
            <div id="step2-figures" className={styles.figureGrid2}>
              <ReportFigure src={FIGS.qcPre} alt="QC before filtering" caption={lang === 'zh' ? '过滤前质控指标分布。' : 'QC metrics before filtering.'} />
              <ReportFigure src={FIGS.qcPost} alt="QC after filtering" caption={lang === 'zh' ? '过滤后质控指标分布。' : 'QC metrics after filtering.'} />
              <ReportFigure src={FIGS.qcScatter} alt="QC scatter" caption={lang === 'zh' ? '质控指标散点关系。' : 'QC metric scatter relationships.'} height={280} />
            </div>
            <div id="step2-tables" className={styles.tableGrid}>
              <DataTable projectId={id} filename="02_qc_summary.csv" title={lang === 'zh' ? '各样本质控汇总' : 'Per-sample QC summary'} description={lang === 'zh' ? '每个样本过滤前后的细胞数、保留率与 nFeature / 线粒体比例中位数。' : 'Cells before/after filtering, retention, and median nFeature / mt% per sample.'} limit={config.tablePageSize} />
              <DataTable projectId={id} filename="02_doublet_rate.csv" title={lang === 'zh' ? '双细胞比例' : 'Doublet rate'} description={lang === 'zh' ? '各样本 scDblFinder 双细胞检出比例。' : 'Per-sample scDblFinder doublet fraction.'} limit={config.tablePageSize} />
            </div>
          </section>
        )}

        {isOn('step3') && (
          <section id="step3" className={styles.section}>
            <div className={styles.sectionNum}>§ {sectionNum('step3')} · Step 03</div>
            <h2 className={styles.sectionH}>{sectionNum('step3')} · {t('res.step3')}</h2>
            <MethodBox
              title={lang === 'zh' ? '标准化方法' : 'Normalization method'}
              desc={t('res.step3.desc')}
              meta="SCTransform / LogNormalize · ScaleFactor 10000"
              params={<StepParams step={3} summary={realSummary} lang={lang} />}
            />
            <div id="step3-figures" className={styles.figureGrid2}>
              <ReportFigure src={FIGS.variable} alt="Variable features" caption={lang === 'zh' ? '高变基因选择结果。' : 'Highly variable feature selection.'} height={360} />
            </div>
            <div id="step3-tables" className={styles.tableGrid}>
              <DataTable projectId={id} filename="03_variable_features.csv" title={lang === 'zh' ? '高变基因表' : 'Highly variable genes'} description={lang === 'zh' ? '按方差排序的高变基因及其均值 / 标准化方差。' : 'Variance-ranked variable genes with mean / standardized variance.'} limit={config.tablePageSize} />
            </div>
          </section>
        )}

        {isOn('step4') && (
          <section id="step4" className={styles.section}>
            <div className={styles.sectionNum}>§ {sectionNum('step4')} · Step 04</div>
            <h2 className={styles.sectionH}>{sectionNum('step4')} · {t('res.step4')}</h2>
            <MethodBox
              title={lang === 'zh' ? '批次矫正' : 'Batch correction'}
              desc={t('res.step4.desc')}
              meta="Harmony · PCA integration"
              params={<StepParams step={4} summary={realSummary} lang={lang} />}
            />
            <div id="step4-figures" className={styles.figureGrid2}>
              <ReportFigure src={FIGS.batch} alt="Batch correction UMAP" caption={lang === 'zh' ? 'Harmony 批次矫正后的 UMAP。' : 'Harmony-corrected UMAP.'} height={360} />
            </div>
            <div id="step4-tables" className={styles.tableGrid}>
              <DataTable projectId={id} filename="04_pca_variance.csv" title={lang === 'zh' ? 'PCA 各主成分方差' : 'PCA variance per PC'} description={lang === 'zh' ? '每个主成分解释的方差比例与累计比例（对应 elbow plot 选维）。' : 'Variance explained and cumulative fraction per PC (matches the elbow plot).'} limit={config.tablePageSize} />
            </div>
          </section>
        )}

        {isOn('step5') && (
          <section id="step5" className={styles.section}>
            <div className={styles.sectionNum}>§ {sectionNum('step5')} · Step 05</div>
            <h2 className={styles.sectionH}>{sectionNum('step5')} · {t('res.step5')}</h2>
            <MethodBox
              title={lang === 'zh' ? '降维与聚类' : 'Dimensionality reduction & clustering'}
              desc={t('res.step5.desc')}
              meta="PCA · UMAP · Louvain / Leiden"
              params={<StepParams step={5} summary={realSummary} lang={lang} />}
            />
            <div id="step5-figures" className={styles.figureGrid2}>
              <ReportFigure src={FIGS.elbow} alt="Elbow plot" caption={lang === 'zh' ? 'PCA elbow plot 用于选择下游维度。' : 'PCA elbow plot for downstream dimension choice.'} height={280} />
              <ReportFigure src={FIGS.clustree} alt="Clustree" caption={lang === 'zh' ? '不同 resolution 下的聚类稳定性。' : 'Cluster stability across resolutions.'} height={280} />
              <ReportFigure src={FIGS.clusters} alt="Cluster UMAP" caption={lang === 'zh' ? '最终聚类 UMAP。' : 'Final clustering UMAP.'} height={300} />
            </div>
            <div id="step5-tables" className={styles.tableGrid}>
              <DataTable projectId={id} filename="05_cluster_composition.csv" title={lang === 'zh' ? '各聚类细胞组成' : 'Cluster composition'} description={lang === 'zh' ? '每个聚类的细胞总数，及按样本 / 分组的细胞数分布。' : 'Cell count per cluster, broken down by sample and group.'} limit={config.tablePageSize} />
              <DataTable projectId={id} filename="05_cell_cluster_assignment.csv" title={lang === 'zh' ? '细胞-聚类归属表' : 'Cell → cluster assignment'} description={lang === 'zh' ? '每个细胞属于哪个聚类（可搜索 barcode / 样本 / 聚类编号）。' : 'Which cluster each cell belongs to (search by barcode / sample / cluster).'} limit={config.tablePageSize} />
            </div>
          </section>
        )}

        {isOn('step6') && (
          <section id="step6" className={styles.section}>
            <div className={styles.sectionNum}>§ {sectionNum('step6')} · Step 06</div>
            <h2 className={styles.sectionH}>{sectionNum('step6')} · {t('res.step6')}</h2>
            <MethodBox
              title={lang === 'zh' ? '注释可信度' : 'Annotation confidence'}
              desc={lang === 'zh'
                ? '结合 marker 基因模块得分与 FindAllMarkers 结果进行细胞类型注释，低置信度簇会进入人工复核。'
                : 'Marker module scores and FindAllMarkers results support annotation; low-confidence clusters are routed to manual review.'}
              meta="FindAllMarkers · marker score · review gate"
              params={<StepParams step={6} summary={realSummary} lang={lang} />}
            />
            <div className={styles.prose}>
              <p>{lang === 'zh'
                ? `FindAllMarkers (Wilcoxon, log2FC > 0.25, min.pct > 0.25) 用于识别每个簇的特征基因。marker 点图展示候选细胞类型的表达证据；最终注释需结合已知标志基因、组织背景和人工复核。`
                : 'FindAllMarkers (Wilcoxon, log2FC > 0.25, min.pct > 0.25) was used to identify cluster marker genes. Marker dot plots show expression evidence for candidate cell-type labels; final annotation should consider known markers, tissue context, and manual review.'}</p>
            </div>
            <div id="step6-figures" className={styles.figureGrid2}>
              <ReportFigure src={FIGS.proportion} alt="Cell-type proportions" caption={lang === 'zh' ? '各组细胞类型比例。' : 'Cell-type proportions by group.'} height={300} />
              <ReportFigure src={FIGS.proportionSample} alt="Cell-type proportions by sample" caption={lang === 'zh' ? '各样本细胞类型比例。' : 'Cell-type proportions by sample.'} height={300} />
              <ReportFigure src={FIGS.proportionBox} alt="Cell-type proportion boxplot" caption={lang === 'zh' ? '细胞比例组间分布。' : 'Between-group cell proportion distribution.'} height={300} />
            </div>
            <ReportFigure src={FIGS.featureMarkers} alt="Feature marker plots" caption={lang === 'zh' ? '代表性 marker 在 UMAP 上的表达分布。' : 'Representative marker expression on UMAP.'} height={360} />
            <ReportFigure src={FIGS.dotMarkers} alt="Marker dot plot" caption={lang === 'zh' ? 'Marker 表达点图。点大小表示表达细胞比例，颜色表示平均表达水平。横向滚动查看基因，或打开大图。' : 'Marker dot plot. Size indicates expressing-cell fraction; color indicates mean expression. Scroll horizontally or open the full figure.'} height={300} wide />
            <ReportFigure src={FIGS.markerHeatmap} alt="Marker heatmap" caption={lang === 'zh' ? '细胞类型 Marker 热图。' : 'Cell-type marker heatmap.'} height={420} />
            <ReportFigure src={FIGS.umap} alt="Cell type UMAP" caption={lang === 'zh' ? 'UMAP 嵌入图，按审核后的细胞类型着色。每个点代表一个细胞。' : 'UMAP colored by reviewed cell type. Each point represents a cell.'} height={420} />
            <div id="step6-tables" className={styles.tableGrid}>
              <DataTable projectId={id} filename="06_celltype_proportion.csv" title={lang === 'zh' ? '细胞类型比例表' : 'Cell-type proportions'} description={lang === 'zh' ? '按实验组汇总的主要细胞类型数量与比例。' : 'Cell-type counts and fractions summarized by group.'} limit={config.tablePageSize} />
              <DataTable projectId={id} filename="06_proportion_test.csv" title={lang === 'zh' ? '细胞比例差异检验' : 'Cell proportion test'} description={lang === 'zh' ? 'propeller 组间细胞比例检验结果。' : 'Between-group cell proportion test from propeller.'} limit={config.tablePageSize} />
              <DataTable projectId={id} filename="06_cell_annotation.csv" title={lang === 'zh' ? '细胞-类型归属表' : 'Cell → cell-type assignment'} description={lang === 'zh' ? '每个细胞的最终细胞类型（含 cluster / 样本 / 分组，可搜索）—— 即“每一类由哪些细胞组成”。' : 'Final cell type per cell (with cluster / sample / group; searchable).'} limit={config.tablePageSize} />
            </div>
          </section>
        )}

        {isOn('step7') && (
          <section id="step7" className={styles.section}>
            <div className={styles.sectionNum}>§ {sectionNum('step7')} · Step 07</div>
            <h2 className={styles.sectionH}>{sectionNum('step7')} · {t('res.step7')}</h2>
            <div className={styles.prose}>
              <p>{lang === 'zh'
                ? 'CellChat 基于细胞类型表达谱和配体-受体先验数据库估计通讯概率，并用于比较不同分组中的候选信号轴。气泡图用于定位 source-target 与配体-受体对；这些结果代表转录层面的推断，不能直接等同于蛋白互作或功能验证。'
                : 'CellChat estimates communication probabilities from cell-type expression profiles and prior ligand-receptor databases, then compares candidate signaling axes across groups. Bubble plots localize source-target ligand-receptor pairs; these are transcriptomic inferences and should not be read as direct protein interaction or functional validation.'}</p>
            </div>
            {SUM.cellchat_skipped ? (
              <div className={styles.skipped}>
                <Microscope size={24} />
                <h3>{lang === 'zh' ? '本次运行跳过 CellChat' : 'CellChat skipped in this run'}</h3>
                <p>{lang === 'zh' ? '通常是因为分组、细胞类型数量或依赖环境不足。报告保留此章节用于说明分析状态。' : 'Usually caused by insufficient groups, cell types, or runtime dependencies. The section remains as provenance.'}</p>
              </div>
            ) : (
              <>
                <SubSection stepId="step7" subId="compare" labelKey="res.sub.cellchat_compare">
                  <div className={styles.figureGrid2}>
                    {cellchatFigures.compare.map((name) => (
                      <ReportFigure key={name} src={fig(name)} alt={captionForCellChat(name, lang, primaryCellchatComparison)} caption={captionForCellChat(name, lang, primaryCellchatComparison)} height={340} />
                    ))}
                  </div>
                </SubSection>

                <SubSection stepId="step7" subId="diff" labelKey="res.sub.cellchat_diff">
                  <div className={styles.figureGrid2}>
                    {cellchatFigures.diff.map((name) => (
                      <ReportFigure key={name} src={fig(name)} alt={captionForCellChat(name, lang, primaryCellchatComparison)} caption={captionForCellChat(name, lang, primaryCellchatComparison)} height={340} />
                    ))}
                  </div>
                </SubSection>

                <SubSection stepId="step7" subId="pathway" labelKey="res.sub.cellchat_pathway">
                  <div className={styles.figureGrid2}>
                    {cellchatFigures.pathway.map((name) => (
                      <ReportFigure key={name} src={fig(name)} alt={captionForCellChat(name, lang, primaryCellchatComparison)} caption={captionForCellChat(name, lang, primaryCellchatComparison)} height={340} />
                    ))}
                  </div>
                  <div className={styles.tableGrid}>
                    <DataTable
                      projectId={id}
                      filename="07_cellchat_pathways.csv"
                      title={lang === 'zh' ? 'CellChat 显著通路汇总' : 'CellChat pathway summary'}
                      limit={config.tablePageSize}
                    />
                  </div>
                </SubSection>

                <SubSection stepId="step7" subId="bubble" labelKey="res.sub.cellchat_bubble">
                  {cellchatFigures.bubble.map((name) => (
                    <ReportFigure key={name} src={fig(name)} alt={captionForCellChat(name, lang, primaryCellchatComparison)} caption={captionForCellChat(name, lang, primaryCellchatComparison)} height={500} wide />
                  ))}
                  {cellchatFigures.bubbleFull.map((name) => (
                    <ReportFigure key={name} src={fig(name)} alt={captionForCellChat(name, lang, primaryCellchatComparison)} caption={captionForCellChat(name, lang, primaryCellchatComparison)} height={560} wide />
                  ))}
                  <div className={styles.tableGrid}>
                    <DataTable
                      projectId={id}
                      filename="07_cellchat_lr_pairs.csv"
                      title={lang === 'zh' ? '配体-受体通讯明细' : 'Ligand-receptor communication table'}
                      description={lang === 'zh' ? '按 source、target、ligand、receptor、prob、pval 展示前 80 行。' : 'First 80 rows with source, target, ligand, receptor, probability, and p value.'}
                      limit={config.tablePageSize}
                    />
                  </div>
                </SubSection>
              </>
            )}
          </section>
        )}

        {isOn('step8') && (
          <section id="step8" className={styles.section}>
            <div className={styles.sectionNum}>§ {sectionNum('step8')} · Step 08</div>
            <h2 className={styles.sectionH}>{sectionNum('step8')} · {t('res.step8')}</h2>
            <MethodBox
              title={lang === 'zh' ? '统计策略' : 'Statistical strategy'}
              desc={lang === 'zh'
                ? '优先采用样本级 pseudobulk 差异分析，避免把细胞数误当作生物学重复；缺少分组或样本数不足时回退到可解释的细胞级检验。富集分析分别报告 ORA 与 GSEA 结果。'
                : 'Sample-level pseudobulk testing is preferred to avoid treating cells as biological replicates; guarded fallbacks keep incomplete runs readable. Enrichment reports both ORA and GSEA outputs.'}
              meta="pseudobulk · edgeR QL · Wilcoxon fallback · clusterProfiler · BH adjusted p"
              params={<StepParams step={8} summary={realSummary} lang={lang} />}
            />

            <SubSection stepId="step8" subId="deg" labelKey="res.sub.deg">
              <div className={styles.prose}>
                <p>{lang === 'zh'
                  ? '差异表达分析以样本为单位进行聚合建模；当样本数不满足 pseudobulk 设计要求时，流水线回退到逐细胞 Wilcoxon 检验。火山图展示各比较中的效应量与显著性，表格保留完整统计列，便于复核阈值与排序。'
                  : 'Differential expression is modeled at sample level when possible, with a cell-level Wilcoxon fallback when the design is underpowered. Volcano plots show effect size and significance; tables retain the generated statistical columns for review.'}</p>
              </div>
              <div className={styles.figureGrid2}>
                {(volcanoFigures.length ? volcanoFigures : ['08_volcano_EC.png', '08_volcano_Macrophage.png']).map((name) => (
                  <ReportFigure
                    key={name}
                    src={fig(name)}
                    alt={captionForFigure(name, lang)}
                    caption={captionForFigure(name, lang)}
                    height={300}
                  />
                ))}
              </div>
              <div className={styles.tableGrid}>
                {degTables.map((name) => (
                  <DataTable
                    key={name}
                    projectId={id}
                    filename={name}
                    title={captionForTable(name, lang)}
                    description={lang === 'zh' ? '预览前 50 行；完整 CSV 可在附录产物或打包下载中获取。' : 'Previewing the first 50 rows; the full CSV is available in artifacts or the result bundle.'}
                    limit={config.tablePageSize}
                  />
                ))}
              </div>
            </SubSection>

            {enrichmentConfig.go !== false && (
              <SubSection stepId="step8" subId="go" labelKey="res.sub.go">
                <div className={styles.figureGrid2}>
                  {(goFigures.length ? goFigures : ['08_go_EC.png', '08_go_Macrophage.png']).filter((name) =>
                    enrichmentConfig.ec !== false || !name.includes('_EC')
                  ).filter((name) =>
                    enrichmentConfig.macrophage !== false || !name.includes('_Macrophage')
                  ).map((name) => (
                    <ReportFigure
                      key={name}
                      src={fig(name)}
                      alt={captionForFigure(name, lang)}
                      caption={captionForFigure(name, lang)}
                      height={320}
                    />
                  ))}
                </div>
                <div className={styles.tableGrid}>
                  {goTables.filter((name) =>
                    enrichmentConfig.ec !== false || !name.includes('_EC')
                  ).filter((name) =>
                    enrichmentConfig.macrophage !== false || !name.includes('_Macrophage')
                  ).map((name) => (
                    <DataTable
                      key={name}
                      projectId={id}
                      filename={name}
                      title={captionForTable(name, lang)}
                      description={lang === 'zh' ? '通路名称较长时会自动换行；数值列保留科学计数法以便复核。' : 'Long pathway names wrap automatically; numeric columns keep compact scientific notation where appropriate.'}
                      limit={config.tablePageSize}
                    />
                  ))}
                </div>
              </SubSection>
            )}

            {enrichmentConfig.kegg !== false && (
              <SubSection stepId="step8" subId="kegg" labelKey="res.sub.kegg">
                <div className={styles.figureGrid2}>
                  {(keggFigures.length ? keggFigures : ['08_kegg_EC.png', '08_kegg_Macrophage.png']).filter((name) =>
                    enrichmentConfig.ec !== false || !name.includes('_EC')
                  ).filter((name) =>
                    enrichmentConfig.macrophage !== false || !name.includes('_Macrophage')
                  ).map((name) => (
                    <ReportFigure
                      key={name}
                      src={fig(name)}
                      alt={captionForFigure(name, lang)}
                      caption={captionForFigure(name, lang)}
                      height={320}
                    />
                  ))}
                </div>
                <div className={styles.tableGrid}>
                  {keggTables.filter((name) =>
                    enrichmentConfig.ec !== false || !name.includes('_EC')
                  ).filter((name) =>
                    enrichmentConfig.macrophage !== false || !name.includes('_Macrophage')
                  ).map((name) => (
                    <DataTable
                      key={name}
                      projectId={id}
                      filename={name}
                      title={captionForTable(name, lang)}
                      description={lang === 'zh' ? '通路名称较长时会自动换行；数值列保留科学计数法以便复核。' : 'Long pathway names wrap automatically; numeric columns keep compact scientific notation where appropriate.'}
                      limit={config.tablePageSize}
                    />
                  ))}
                </div>
              </SubSection>
            )}

            {enrichmentConfig.gsea !== false && (
              <SubSection stepId="step8" subId="gsea" labelKey="res.sub.gsea">
                <div className={styles.figureGrid2}>
                  {(gseaFigures.length ? gseaFigures : ['08_gsea_go_EC.png', '08_gsea_go_Macrophage.png']).filter((name) =>
                    enrichmentConfig.ec !== false || !name.includes('_EC')
                  ).filter((name) =>
                    enrichmentConfig.macrophage !== false || !name.includes('_Macrophage')
                  ).map((name) => (
                    <ReportFigure
                      key={name}
                      src={fig(name)}
                      alt={captionForFigure(name, lang)}
                      caption={captionForFigure(name, lang)}
                      height={360}
                    />
                  ))}
                </div>
                <div className={styles.tableGrid}>
                  {gseaTables.filter((name) =>
                    enrichmentConfig.ec !== false || !name.includes('_EC')
                  ).filter((name) =>
                    enrichmentConfig.macrophage !== false || !name.includes('_Macrophage')
                  ).map((name) => (
                    <DataTable
                      key={name}
                      projectId={id}
                      filename={name}
                      title={captionForTable(name, lang)}
                      description={lang === 'zh' ? '通路名称较长时会自动换行；数值列保留科学计数法以便复核。' : 'Long pathway names wrap automatically; numeric columns keep compact scientific notation where appropriate.'}
                      limit={config.tablePageSize}
                    />
                  ))}
                </div>
              </SubSection>
            )}
          </section>
        )}

        {isOn('step9') && (
          <section id="step9" className={styles.section}>
            <div className={styles.sectionNum}>§ {sectionNum('step9')} · Step 09</div>
            <h2 className={styles.sectionH}>{sectionNum('step9')} · {t('res.s7')}</h2>
            <MethodBox
              title={lang === 'zh' ? '亚群分析策略' : 'Subtype analysis strategy'}
              desc={t('res.subtype.desc')}
              meta="Seurat sub-cluster · FindAllMarkers · AddModuleScore"
              params={<StepParams step={9} summary={realSummary} lang={lang} />}
            />

            {config.subtypes.ec !== false && (
              <SubSection stepId="step9" subId="ec" labelKey="res.sub.ec">
                <div className={styles.figureGrid2}>
                  <ReportFigure src={FIGS.ecSubtype} alt="EC subtype UMAP" caption={lang === 'zh' ? 'EC 亚群 UMAP。' : 'EC subtype UMAP.'} height={300} />
                </div>
                <div className={styles.figureGrid2}>
                  <ReportFigure src={FIGS.ecProp} alt="EC subtype proportions" caption={lang === 'zh' ? 'EC 亚群比例。' : 'EC subtype proportions.'} height={300} />
                </div>
                <div className={styles.tableGrid}>
                  <DataTable projectId={id} filename="09_ec_proportion.csv" title={lang === 'zh' ? 'EC 亚群比例表' : 'EC subtype proportions'} limit={config.tablePageSize} />
                  <DataTable projectId={id} filename="09_ec_subtype_markers.csv" title={lang === 'zh' ? 'EC 亚群 Top Marker' : 'EC subtype top markers'} limit={config.tablePageSize} />
                </div>
              </SubSection>
            )}

            {config.subtypes.lsec !== false && (
              <SubSection stepId="step9" subId="lsec" labelKey="res.sub.lsec">
                <div className={styles.figureGrid2}>
                  <ReportFigure src={FIGS.lsecSubtype} alt="LSEC subtype UMAP" caption={lang === 'zh' ? 'LSEC 亚群 UMAP。' : 'LSEC subtype UMAP.'} height={300} />
                </div>
                <div className={styles.figureGrid2}>
                  <ReportFigure src={FIGS.lsecProp} alt="LSEC subtype proportions" caption={lang === 'zh' ? 'LSEC 亚群比例。' : 'LSEC subtype proportions.'} height={300} />
                </div>
                <div className={styles.tableGrid}>
                  <DataTable projectId={id} filename="10_lsec_proportion.csv" title={lang === 'zh' ? 'LSEC 亚群比例表' : 'LSEC subtype proportions'} limit={config.tablePageSize} />
                  <DataTable projectId={id} filename="10_lsec_subtype_markers.csv" title={lang === 'zh' ? 'LSEC 亚群 Top Marker' : 'LSEC subtype top markers'} limit={config.tablePageSize} />
                </div>
              </SubSection>
            )}

            {config.subtypes.macrophage !== false && (
              <SubSection stepId="step9" subId="mac" labelKey="res.sub.macrophage">
                <div className={styles.figureGrid2}>
                  <ReportFigure src={FIGS.macSubtype} alt="Macrophage subtype UMAP" caption={lang === 'zh' ? 'Macrophage 亚群 UMAP。' : 'Macrophage subtype UMAP.'} height={300} />
                </div>
                <div className={styles.figureGrid2}>
                  <ReportFigure src={FIGS.macProp} alt="Macrophage subtype proportions" caption={lang === 'zh' ? 'Macrophage 亚群比例。' : 'Macrophage subtype proportions.'} height={300} />
                </div>
                <div className={styles.tableGrid}>
                  <DataTable projectId={id} filename="11_mac_proportion.csv" title={lang === 'zh' ? 'Macrophage 亚群比例表' : 'Mac subtype proportions'} limit={config.tablePageSize} />
                  <DataTable projectId={id} filename="11_mac_subtype_markers.csv" title={lang === 'zh' ? 'Macrophage 亚群 Top Marker' : 'Mac subtype top markers'} limit={config.tablePageSize} />
                  <DataTable projectId={id} filename="11_mac_polarization.csv" title={lang === 'zh' ? 'Macrophage 极化评分' : 'Macrophage polarization'} limit={config.tablePageSize} />
                </div>
              </SubSection>
            )}
          </section>
        )}

        {isOn('step10') && appendixTables.length > 0 && (
          <section id="step10" className={styles.section}>
            <div className={styles.sectionNum}>§ {sectionNum('step10')} · Step 10</div>
            <h2 className={styles.sectionH}>{sectionNum('step10')} · {t('res.step12')}</h2>
            <div className={styles.prose}>
              <p>{t('res.step12.desc')}</p>
            </div>
            <div id="step10-csv-tables" className={styles.tableGrid}>
              {appendixTables.map((name) => (
                <DataTable
                  key={name}
                  projectId={id}
                  filename={name}
                  title={captionForTable(name, lang)}
                  description={lang === 'zh' ? '该表来自流水线产物；页面展示预览，完整内容包含在打包下载中。' : 'Generated by the pipeline; this page shows a preview and the full file is included in the result bundle.'}
                  limit={config.tablePageSize}
                />
              ))}
            </div>
          </section>
        )}

        {isOn('step10') && (
          <section id="step10-references" className={styles.section}>
            <div className={styles.sectionNum}>Methods · References</div>
            <h2 className={styles.sectionH}>{sectionNum('step10')} · {lang === 'zh' ? '方法依据与解读边界' : 'Method references and interpretation limits'}</h2>
            <div className={styles.prose}>
              <p>{lang === 'zh'
                ? '本报告采用单细胞转录组常见分析框架组织结果：质控与归一化、降维聚类、细胞类型注释、样本层面差异表达、通路富集和配体-受体通讯推断。统计显著性、效应量、样本重复和生物学背景应共同用于解释结果。'
                : 'This report follows common scRNA-seq analysis practice: QC and normalization, embedding and clustering, cell-type annotation, sample-aware differential expression, pathway enrichment, and ligand-receptor communication inference. Statistical significance, effect size, biological replication, and context should be interpreted together.'}</p>
            </div>
            <ul className={styles.referenceList}>
              <li>Amezquita et al. 2020. Orchestrating single-cell analysis with Bioconductor.</li>
              <li>Hao et al. 2024. Dictionary learning for integrative, multimodal and scalable single-cell analysis.</li>
              <li>Yu et al. 2012. clusterProfiler: An R package for comparing biological themes among gene clusters.</li>
              <li>Jin et al. 2021. Inference and analysis of cell-cell communication using CellChat.</li>
            </ul>
          </section>
        )}

        {isOn('step10') && (
          <section id="step10-downloads" className={styles.section}>
            <div className={styles.sectionNum}>Appendix · Reproducibility</div>
            <h2 className={styles.sectionH}>{sectionNum('step10')} · {lang === 'zh' ? '附件下载' : 'Downloads'}</h2>
            <div className={styles.prose}>
              <p>{lang === 'zh'
                ? '本次分析的中间产物与最终结果均可下载。建议保留 .rds 文件以便后续自定义分析。'
                : 'All intermediate and final artifacts are downloadable. Keep the .rds files if you intend to do further custom analyses.'}</p>
            </div>
            <div className={styles.fileList}>
              {artifacts.length === 0 && (
                <div className={styles.emptyTable}>{lang === 'zh' ? '暂无可下载产物' : 'No downloadable artifacts yet'}</div>
              )}
              {artifacts.map((f) => (
                <a key={`${f.step}-${f.filename}`} className={styles.fileRow} href={assetUrl(`/api/projects/${id}/steps/${f.step}/files/${encodeURIComponent(f.key)}`)} target="_blank" rel="noreferrer">
                  <FileText size={16} color="var(--ink-mid)" />
                  <span className={styles.fileName}>{f.filename}</span>
                  <span className={styles.fileStep}>{f.step_name}</span>
                  <span className={styles.fileSize}>{formatBytes(f.size_bytes)}</span>
                  <Download size={14} color="var(--ink-mid)" />
                </a>
              ))}
            </div>
          </section>
        )}
      </article>

      <CustomizePanel
        open={openCustomize}
        onClose={() => setOpenCustomize(false)}
        projectId={id}
        config={config}
        onChange={setConfig}
      />
    </div>
    </ChartCfgContext.Provider>
    </ProjectIdContext.Provider>
  )
}

function KeyStat({ value, label }: { value: string; label: string }) {
  return (
    <div className={styles.keyStat}>
      <div className={styles.keyStatVal}>{value}</div>
      <div className={styles.keyStatLabel}>{label}</div>
    </div>
  )
}

function RunCard({ label, value, note, primary = false }: { label: string; value: string; note: string; primary?: boolean }) {
  return (
    <div className={`${styles.runCard} ${primary ? styles.runCardPrimary : ''}`}>
      <div className={styles.runLabel}>{label}</div>
      <div className={styles.runValue}>{value}</div>
      <div className={styles.runNote}>{note}</div>
    </div>
  )
}

function CoverMeta({ label, value }: { label: string; value: string }) {
  return (
    <div className={styles.coverMeta}>
      <div className={styles.coverMetaLabel}>{label}</div>
      <div className={styles.coverMetaValue}>{value}</div>
    </div>
  )
}

function MethodBox({ title, desc, meta, params }: { title: string; desc: string; meta: string; params?: React.ReactNode }) {
  return (
    <details className={styles.method} open>
      <summary><span>{title}</span><ChevronRight size={14} /></summary>
      <div className={styles.methodBody}>
        <p>{desc}</p>
        <div className={styles.methodMeta}>{meta}</div>
        {params}
      </div>
    </details>
  )
}

// Renders a step's actual run parameters (defaults + user overrides) from the
// summary, so the report shows the values that produced it rather than fixed
// text. Backend keys are converted to the frontend schema for labels/formatting,
// and preview-only params are skipped (they never reached the pipeline).
function StepParams({ step, summary, lang }: { step: number; summary?: RealSummary; lang: 'zh' | 'en' }) {
  const entry = summary?.step_params?.find((s) => s.step === step)
  const def = PIPELINE.find((s) => s.num === step)
  if (!entry || !def) return null
  const fv = fromBackendStepParams([{ step, params: entry.params }])[`step${step}`] ?? {}
  const unsupported = PARAM_MAP_UNSUPPORTED[step] ?? []
  const rows = def.params.filter((p) => !unsupported.includes(p.id) && fv[p.id] !== undefined)
  if (rows.length === 0) return null
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 16px', marginTop: 10 }}>
      {rows.map((p) => (
        <span key={p.id} style={{ fontSize: 12, color: 'var(--ink-dim)' }}>
          {p.label[lang]}:{' '}
          <span style={{ fontFamily: 'var(--ff-mono)', color: 'var(--ink)', fontWeight: 600 }}>
            {formatValue(p, fv[p.id], lang)}
          </span>
        </span>
      ))}
    </div>
  )
}

// Which data table(s) in the downloaded `tables/` folder back each figure.
// Keyed by figure PNG basename. Lets the report state, under every figure,
// exactly which CSV holds its underlying numbers — figures and tables don't
// share a 1:1 filename (e.g. three marker figures all come from one table).
const FIGURE_TABLES: Record<string, string[]> = {
  '02_qc_prefilter.png': ['02_qc_summary.csv'],
  '02_qc_postfilter.png': ['02_qc_summary.csv'],
  '02_qc_scatter.png': ['02_qc_summary.csv'],
  '02_decontx_contamination.png': ['02_doublet_rate.csv'],
  '03_variable_features.png': ['03_variable_features.csv'],
  '04_elbow_plot.png': ['04_pca_variance.csv'],
  '05_umap_clusters.png': ['05_cluster_composition.csv', '05_cell_cluster_assignment.csv'],
  '06_umap_annotated.png': ['06_cell_annotation.csv'],
  '06_celltype_proportion.png': ['06_celltype_proportion.csv'],
  '06_celltype_proportion_sample.png': ['06_celltype_proportion_sample.csv'],
  '06_proportion_boxplot.png': ['06_proportion_test.csv'],
  '06_dotplot_markers.png': ['06_all_markers_wilcox.csv'],
  '06_marker_heatmap.png': ['06_all_markers_wilcox.csv'],
  '06_feature_markers.png': ['06_all_markers_wilcox.csv'],
  '07_cellchat_compare_count.png': ['07_cellchat_pathways.csv', '07_cellchat_lr_pairs.csv'],
  '07_cellchat_diff_network.png': ['07_cellchat_lr_pairs.csv'],
  '07_cellchat_diff_circle.png': ['07_cellchat_lr_pairs.csv'],
  '07_cellchat_pathway_scatter.png': ['07_cellchat_pathways.csv'],
  '08_volcano_EC_disease_vs_control.png': ['08_deg_EC_disease_vs_control.csv'],
  '08_volcano_EC.png': ['08_deg_EC_disease_vs_control.csv'],
  '08_volcano_Macrophage_disease_vs_control.png': ['08_deg_Macrophage_disease_vs_control.csv'],
  '08_volcano_Macrophage.png': ['08_deg_Macrophage_disease_vs_control.csv'],
  '08_gsea_go_EC.png': ['08_gsea_go_EC.csv'],
  '08_gsea_go_EC_disease_vs_control.png': ['08_gsea_go_EC_disease_vs_control.csv'],
  '09_ec_subtype_umap.png': ['09_ec_subtype_markers.csv'],
  '09_ec_proportion.png': ['09_ec_proportion.csv'],
  '10_lsec_subtype_umap.png': ['10_lsec_subtype_markers.csv'],
  '10_lsec_proportion.png': ['10_lsec_proportion.csv'],
  '11_mac_subtype_umap.png': ['11_mac_subtype_markers.csv', '11_mac_polarization.csv'],
  '11_mac_proportion.png': ['11_mac_proportion.csv'],
}

function ReportFigure({ src, alt, caption, height = 320, wide = false }: {
  src: string; alt: string; caption: string; height?: number; wide?: boolean
}) {
  const { lang } = useLang()
  const projectId = useContext(ProjectIdContext)
  const chartCfg = useContext(ChartCfgContext)
  const [open, setOpen] = useState(false)
  const [actualSize, setActualSize] = useState(false)
  const [view, setView] = useState<'png' | 'chart'>('png')
  const source = provenanceForFile(filenameFromSrc(src))
  const relatedTables = FIGURE_TABLES[filenameFromSrc(src)] ?? []
  // Figures with tabular backing can flip to an interactive, re-labelable chart.
  const chart = chartForFigure(filenameFromSrc(src))
  return (
    <figure className={`${styles.figure} ${wide ? styles.wideFigure : ''}`} style={{ ['--figure-height' as string]: `${height}px` }}>
      {chart && projectId && <ChartToggle mode={view} setMode={setView} lang={lang} />}
      {chart && projectId && view === 'chart' ? (
        <InlineChart
          projectId={projectId} file={chart.csv} kind={chart.kind} baseX={chart.x} height={height} lang={lang}
          override={chartCfg?.overrides[chart.csv]}
          onOverrideChange={chartCfg ? (o) => chartCfg.setOverride(chart.csv, o) : undefined}
          palette={chartCfg?.palette}
        />
      ) : (
      <>
      <button type="button" className={styles.zoomButton} onClick={() => setOpen(true)} aria-label={lang === 'zh' ? `查看大图：${alt}` : `Open full-size: ${alt}`}>
        <Search size={14} />
      </button>
      <div className={wide ? styles.figureScroller : styles.figurePreview} onClick={() => setOpen(true)} role="button" aria-label={lang === 'zh' ? `放大图件：${alt}` : `Enlarge figure: ${alt}`} tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(true) } }}>
        <FigureImg src={src} alt={alt} height={height} natural />
      </div>
      </>
      )}
      <figcaption className={styles.caption}>{caption}</figcaption>
      {(source || relatedTables.length > 0) && <details className={styles.figureSources}>
        <summary>{lang === 'zh' ? '图件来源与关联数据' : 'Figure source & related data'}</summary>
        {source && <div className={styles.provenance}>{source}</div>}
        {relatedTables.length > 0 && <div className={styles.provenance}>{relatedTables.join(' · ')}</div>}
      </details>}
      <Modal open={open} onClose={() => setOpen(false)} size="xl" title={alt}>
        <div className={styles.zoomTools}>
          <button type="button" aria-pressed={!actualSize} onClick={() => setActualSize(false)}>{lang === 'zh' ? '适应窗口' : 'Fit to window'}</button>
          <button type="button" aria-pressed={actualSize} onClick={() => setActualSize(true)}>{lang === 'zh' ? '原始尺寸' : 'Actual size'}</button>
          <a href={src} target="_blank" rel="noreferrer">{lang === 'zh' ? '打开原图 ↗' : 'Open original ↗'}</a>
        </div>
        <div className={styles.zoomBody} data-actual-size={actualSize} tabIndex={0} role="region" aria-label={alt}>
          {/* eslint-disable-next-line @next/next/no-img-element -- backend-served figure shown at native size; next/image needs known dimensions */}
          <img src={src} alt={alt} />
        </div>
      </Modal>
    </figure>
  )
}

function DataTable({ projectId, filename, title, description, limit = 80 }: {
  projectId: string; filename: string; title: string; description?: string; limit?: number
}) {
  const { lang } = useLang()
  const zh = lang === 'zh'
  const ref = useRef<HTMLElement | null>(null)
  const [visible, setVisible] = useState(false)
  const [query, setQuery] = useState('')
  const [offset, setOffset] = useState(0)
  useEffect(() => {
    if (visible) return
    const el = ref.current
    if (!el) return
    const obs = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) setVisible(true)
    }, { rootMargin: '600px 0px' })
    obs.observe(el)
    return () => obs.disconnect()
  }, [visible])
  const { data, error, isLoading, mutate } = useSWR<ProjectTable>(
    projectId && visible ? ['/project-table', projectId, filename, limit, offset, query] : null,
    () => getProjectTable(projectId, filename, limit, offset, query)
  )
  const columns = preferredColumns(filename, data?.columns ?? [])
  const total = data?.filtered_rows ?? data?.total_rows ?? 0
  const canPrev = offset > 0
  const canNext = offset + limit < total
  return (
    <section ref={ref} className={styles.tableBlock} data-export-table={filename}>
      <div className={styles.tableHead}>
        <div>
          <h3>{title}</h3>
          <div className={styles.provenance}>{provenanceForFile(filename)}</div>
          {description && <p>{description}</p>}
        </div>
        <span className={styles.tableMeta}>
          {!visible ? (zh ? '按需加载' : 'On demand') : isLoading ? (zh ? '加载中' : 'Loading') : error ? (zh ? '不可用' : 'Unavailable') : `${Math.min(offset + 1, total || 0)}-${Math.min(offset + (data?.rows.length ?? 0), total)}/${total}`}
        </span>
      </div>
      {error ? (
        <div className={styles.emptyTable} role="alert"><p>{error?.response?.status === 404 ? (zh ? '该表格尚未生成或不可用。' : 'This table has not been generated or is unavailable.') : (zh ? '表格加载失败，请重试。' : 'Table failed to load. Please retry.')}</p><Button variant="outline" size="sm" onClick={() => void mutate()}>{zh ? '重新加载' : 'Retry'}</Button></div>
      ) : (
        <>
          <div className={styles.tableTools}>
            <input
              className={styles.tableSearch}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setOffset(0)
              }}
              type="search"
              aria-label={`${zh ? '搜索表格' : 'Search table'}: ${title}`}
              placeholder={zh ? '过滤基因、通路、细胞类型或比较组' : 'Filter genes, pathways, cell types or groups'}
            />
            <div className={styles.tablePager}>
              <button type="button" disabled={!canPrev || isLoading} onClick={() => setOffset(Math.max(0, offset - limit))}>{zh ? '上一页' : 'Previous'}</button>
              <button type="button" disabled={!canNext || isLoading} onClick={() => setOffset(offset + limit)}>{zh ? '下一页' : 'Next'}</button>
            </div>
          </div>
          <div className={styles.dataTableWrap} tabIndex={0} role="region" aria-label={title}>
            <table className={styles.dataTable}><caption className={styles.srOnly}>{title}</caption>
              <thead>
                <tr>
                  {columns.map((col) => <th scope="col" key={col}>{columnLabel(filename, col)}</th>)}
                </tr>
              </thead>
              <tbody>
                {(data?.rows ?? []).map((row, idx) => (
                  <tr key={idx}>
                    {columns.map((col) => <td key={col}>{formatCell(row[col])}</td>)}
                  </tr>
                ))}
                {isLoading && (
                  <tr>
                    <td colSpan={Math.max(1, columns.length)}>{zh ? '加载中…' : 'Loading…'}</td>
                  </tr>
                )}
                {!visible && (
                  <tr>
                    <td colSpan={Math.max(1, columns.length)}>{zh ? '滚动到此处后加载表格预览' : 'Table preview loads when in view'}</td>
                  </tr>
                )}
                {visible && !isLoading && data?.rows.length === 0 && (
                  <tr>
                    <td colSpan={Math.max(1, columns.length)}>{zh ? '没有匹配记录' : 'No matching records'}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  )
}

function preferredColumns(filename: string, columns: string[]) {
  if (!columns.length) return ['']
  const geneCol = columns[0] === '' ? [''] : []
  if (filename.startsWith('08_deg_')) {
    return [...geneCol, 'avg_log2FC', 'pct.1', 'pct.2', 'p_val_adj'].filter((c) => columns.includes(c))
  }
  if (filename.startsWith('08_go_') || filename.startsWith('08_kegg_')) {
    return ['Description', 'GeneRatio', 'BgRatio', 'p.adjust', 'qvalue', 'Count'].filter((c) => columns.includes(c))
  }
  if (filename.startsWith('07_cellchat_lr_pairs')) {
    return ['source', 'target', 'ligand', 'receptor', 'prob', 'pval', 'pathway_name', 'condition'].filter((c) => columns.includes(c))
  }
  if (filename.includes('proportion')) {
    return columns.filter((c) => c !== '').slice(0, 8)
  }
  return columns.filter((c) => c !== '').slice(0, 8)
}

function columnLabel(filename: string, col: string) {
  if (col === '') return filename.startsWith('08_deg_') ? 'gene' : 'id'
  if (col === 'p_val_adj') return 'padj'
  if (col === 'p.adjust') return 'padj'
  return col
}

function filenameFromSrc(src: string) {
  return decodeURIComponent(src.split('/').pop()?.split('?')[0] ?? '')
}

function provenanceForFile(filename: string) {
  const step = filename.match(/^(\d{2})_/)?.[1]
  if (!step) return ''
  const scripts: Record<string, string> = {
    '02': '02_qc_filter.R',
    '03': '03_normalize.R',
    '04': '04_batch_correct.R',
    '05': '05_clustering.R',
    '06': '06_annotation.R',
    '07': '07_cellchat.R',
    '08': '08_enrichment_comp.R',
    '09': '09_ec_subtype.R',
    '10': '10_lsec_subtype.R',
    '11': '11_mac_subtype.R',
  }
  return `Source: Step ${step} · ${scripts[step] ?? `step ${step}`} · ${filename}`
}

function captionForFigure(filename: string, lang: 'zh' | 'en') {
  const base = filename.replace(/\.png$/, '')
  const parts = base.split('_')
  if (base.startsWith('08_volcano_')) {
    const cell = parts[2]
    const comp = parts.slice(3).join(' ').replace(' vs ', ' vs ')
    return lang === 'zh'
      ? `${cell} 差异表达火山图${comp ? `（${comp}）` : ''}。横轴为 log2 fold change，纵轴为校正显著性，标注基因用于提示主要效应来源。`
      : `${cell} differential-expression volcano${comp ? ` (${comp})` : ''}. The x-axis shows log2 fold change and the y-axis summarizes adjusted statistical significance.`
  }
  if (base.startsWith('08_go_') || base.startsWith('08_kegg_') || base.startsWith('08_gsea_go_')) {
    const kind = base.startsWith('08_go_') ? 'GO Biological Process ORA' : base.startsWith('08_kegg_') ? 'KEGG ORA' : 'GSEA GO Biological Process'
    const cell = base.replace(/^08_(go|kegg|gsea_go)_/, '').split('_')[0]
    const comp = base.replace(/^08_(go|kegg|gsea_go)_[^_]+_?/, '').replaceAll('_', ' ')
    return lang === 'zh'
      ? `${cell} ${kind} 结果${comp ? `（${comp}）` : ''}。图中展示排序靠前的通路或基因集，颜色和点/条形大小对应富集显著性与基因数量或比例。`
      : `${cell} ${kind}${comp ? ` (${comp})` : ''}. Top-ranked pathways or gene sets are shown; color and mark size encode enrichment significance and gene count or ratio.`
  }
  return filename.replace(/_/g, ' ').replace(/\.png$/, '')
}

function captionForTable(filename: string, lang: 'zh' | 'en') {
  const base = filename.replace(/\.csv$/, '')
  const clean = base.replace(/^08_/, '').replaceAll('_', ' ')
  if (base.startsWith('08_deg_')) return lang === 'zh' ? `${clean} 差异表达结果表` : `${clean} differential-expression table`
  if (base.startsWith('08_go_')) return lang === 'zh' ? `${clean} GO 富集结果表` : `${clean} GO enrichment table`
  if (base.startsWith('08_kegg_')) return lang === 'zh' ? `${clean} KEGG 富集结果表` : `${clean} KEGG enrichment table`
  if (base.startsWith('08_gsea_go_')) return lang === 'zh' ? `${clean} GSEA GO-BP 结果表` : `${clean} GSEA GO-BP table`
  if (base === '06_all_markers_wilcox') return lang === 'zh' ? '全部聚类 Marker 基因表' : 'All cluster marker genes'
  if (base.includes('proportion')) return lang === 'zh' ? `${base.replaceAll('_', ' ')} 比例结果表` : `${base.replaceAll('_', ' ')} proportion table`
  if (base.includes('cellchat')) return lang === 'zh' ? `${base.replaceAll('_', ' ')} 通讯结果表` : `${base.replaceAll('_', ' ')} communication table`
  if (base.includes('markers')) return lang === 'zh' ? `${base.replaceAll('_', ' ')} marker 表` : `${base.replaceAll('_', ' ')} marker table`
  return base.replaceAll('_', ' ')
}

function captionForCellChat(filename: string, lang: 'zh' | 'en', primaryComparison: string) {
  const suffix = filename
    .replace(/^07_cellchat_(compare_count|diff_network|pathway_scatter|bubble_full|bubble)/, '')
    .replace(/\.png$/, '')
    .replace(/^_/, '')
  const comparison = suffix
    ? suffix.split('_vs_').reverse().join(' vs ')
    : primaryComparison
  if (filename.includes('compare_count')) {
    return lang === 'zh' ? `CellChat 通讯数量与强度对比（${comparison}）。` : `CellChat interaction count and strength comparison (${comparison}).`
  }
  if (filename.includes('diff_network')) {
    return lang === 'zh' ? `CellChat 差异通讯网络（${comparison}）。边颜色表示相对增强方向，边宽表示差异强度。` : `CellChat differential communication network (${comparison}). Edge color marks direction of relative enrichment and edge width marks effect magnitude.`
  }
  if (filename.includes('pathway_scatter')) {
    return lang === 'zh' ? `CellChat 信号通路强度变化散点图（${comparison}）。` : `CellChat pathway-level signaling shift scatter plot (${comparison}).`
  }
  if (filename.includes('bubble_full')) {
    return lang === 'zh' ? `完整显著配体-受体对 Bubble Plot（${comparison}）。横向滚动用于保留 source-target 标签可读性。` : `Full significant ligand-receptor bubble plot (${comparison}); horizontal scrolling preserves source-target label readability.`
  }
  return lang === 'zh' ? `显著配体-受体对 Bubble Plot（${comparison}）。点大小表示通讯概率，颜色表示统计显著性。` : `Significant ligand-receptor bubble plot (${comparison}); point size encodes communication probability and color encodes statistical significance.`
}

function formatCell(value: unknown) {
  if (value == null || value === '') return '—'
  const str = String(value)
  const n = Number(str)
  if (Number.isFinite(n) && str.trim() !== '') {
    if (Math.abs(n) > 0 && Math.abs(n) < 0.001) return n.toExponential(2)
    if (Math.abs(n) >= 1000) return n.toLocaleString(undefined, { maximumFractionDigits: 1 })
    return n.toLocaleString(undefined, { maximumSignificantDigits: 4 })
  }
  return str
}

function formatBytes(bytes?: number | null) {
  if (!bytes) return '—'
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[char] || char))
}
