'use client'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ReportAssistant } from './ReportAssistant'
import { useParams } from 'next/navigation'
import useSWR from 'swr'
import { ArrowUp, Check, ChevronRight, Copy, Download, FileText, Link2, Printer, Sliders, Workflow } from 'lucide-react'
import { ShareReviewModal } from '@/components/business/ShareReviewModal/ShareReviewModal'
import { Button } from '@/components/primitives/Button'
import { AssetDownload } from '@/components/business/AssetDownload'
import { fetchProjectAsset } from '@/lib/protected-assets'
import { CustomizePanel, DEFAULT_REPORT_CONFIG, migrateReportConfig, type ReportConfig, type AccentName } from '@/components/business/CustomizePanel'

import { useLang, useT } from '@/lib/i18n'
import { api, apiErrorMessage, assetUrl, getProject, getProjectAssets, getDraft, putDraft, type Project, type ProjectAssets } from '@/lib/api'
import { toastBus } from '@/lib/toast-bus'
import { REPORT_STEPS } from '@/lib/report-sections'
import { DEFAULT_PALETTE } from '@/lib/report-charts'
import { KeyStat, RunCard, CoverMeta, MethodBox, StepParams, ReportFigure, DataTable, ProjectIdContext, ChartCfgContext, RealSummary, ReportNavContext, SubSection } from './report-blocks'
import { comparisonEvidence, evidenceTime, cellSummary, captionForTable, formatBytes, escapeHtml, generateMaterialsMethods, generateBibtexCitations } from './report-format'
import { CellChatSection } from './sections/CellChatSection'
import { DegEnrichmentSection } from './sections/DegEnrichmentSection'
import { GeneExplorer } from '@/components/business/GeneExplorer'
import { UmapExplorer } from '@/components/business/UmapExplorer/UmapExplorer'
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
  const { stages, headline, hasStages } = cellSummary(realSummary, lang)
  const SUM = {
    samples:     realSummary?.samples ?? '—',
    retained_pct: realSummary?.retained_pct ?? '—',
    clusters:    realSummary?.clusters ?? '—',
    cell_types:  realSummary?.cell_types ?? '—',
    duration:    realSummary?.duration_human || '—',
    total_degs:  realSummary?.total_degs ?? '—',
    significant_pathways: realSummary?.significant_pathways ?? '—',
    cellchat_skipped: realSummary?.cellchat_skipped,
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
  const [openShare, setOpenShare] = useState(false)
  const [config, setConfig] = useState<ReportConfig>(DEFAULT_REPORT_CONFIG)
  const [downloadingBundle, setDownloadingBundle] = useState(false)
  const [preparingPrint, setPreparingPrint] = useState(false)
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
  const [activeSection, setActiveSection] = useState<string>(RUN_SECTION.id)
  const [showBackTop, setShowBackTop] = useState(false)
  const [artifactType, setArtifactType] = useState<string>('all')
  const [artifactQuery, setArtifactQuery] = useState('')
  const [methodsLang, setMethodsLang] = useState<'zh' | 'en' | null>(null)
  const [methodsCopied, setMethodsCopied] = useState(false)
  const [bibtexCopied, setBibtexCopied] = useState(false)
  const activeMethodsLang = methodsLang ?? lang
  const methodsProse = useMemo(
    () => generateMaterialsMethods(realSummary, activeMethodsLang),
    [realSummary, activeMethodsLang],
  )
  const copyMethods = async () => {
    if (!methodsProse) return
    try {
      await navigator.clipboard.writeText(methodsProse)
      setMethodsCopied(true)
      window.setTimeout(() => setMethodsCopied(false), 1800)
      toastBus.emit({ type: 'success', message: lang === 'zh' ? '已复制方法核对清单' : 'Methods checklist copied' })
    } catch {
      toastBus.emit({ type: 'error', message: lang === 'zh' ? '复制失败，请手动选中文本复制' : 'Copy failed — please select and copy the text manually' })
    }
  }
  const bibtex = useMemo(() => generateBibtexCitations(realSummary), [realSummary])
  const copyBibtex = async () => {
    if (!bibtex) return
    try {
      await navigator.clipboard.writeText(bibtex)
      setBibtexCopied(true)
      window.setTimeout(() => setBibtexCopied(false), 1800)
      toastBus.emit({ type: 'success', message: lang === 'zh' ? '已复制候选文献，请核对后引用' : 'Candidate references copied for review' })
    } catch {
      toastBus.emit({ type: 'error', message: lang === 'zh' ? '复制失败' : 'Copy failed' })
    }
  }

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
    let rafId = 0
    const updateActive = () => {
      rafId = 0
      setShowBackTop(window.scrollY > 600)
      const atBottom = window.scrollY > 0 && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 24
      if (atBottom && tocItems.length > 0) {
        setActiveSection(tocItems[tocItems.length - 1].id)
        return
      }
      let current = tocItems[0]?.id ?? RUN_SECTION.id
      for (const item of tocItems) {
        const el = document.getElementById(item.id)
        if (!el) continue
        if (el.getBoundingClientRect().top <= 140) current = item.id
      }
      setActiveSection(current)
    }
    const scheduleUpdate = () => {
      if (rafId) return
      rafId = window.requestAnimationFrame(updateActive)
    }
    updateActive()
    window.addEventListener('scroll', scheduleUpdate, { passive: true })
    window.addEventListener('resize', scheduleUpdate, { passive: true })
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId)
      window.removeEventListener('scroll', scheduleUpdate)
      window.removeEventListener('resize', scheduleUpdate)
    }
  }, [tocItems, projectLoading])

  const reportName = config.reportTitle.trim() || project?.name || (lang === 'zh' ? '分析报告' : 'Analysis report')
  const projectUpdatedAt = project?.updated_at ? new Date(project.updated_at) : null
  const reportDate = projectUpdatedAt && !Number.isNaN(projectUpdatedAt.getTime()) ? projectUpdatedAt.toLocaleDateString(lang === 'zh' ? 'zh-CN' : 'en-GB') : '—'
  const retention = typeof SUM.retained_pct === 'number' ? `${SUM.retained_pct}%` : '—'
  const groupNames = project?.grouping?.groups?.map((g) => g.name).filter(Boolean) ?? []
  // Group membership alone does not establish which comparisons produced results.
  const comparisonLabel = groupNames.length === 2 && project?.grouping?.disease_group && project.grouping.control_group
    ? `${project.grouping.disease_group} vs ${project.grouping.control_group}`
    : groupNames.join(' / ') || (lang === 'zh' ? '未记录分组' : 'Groups unavailable')
  const groupSummary = groupNames.length > 0
    ? groupNames.map((name) => {
      const samples = realSummary?.samples_by_group?.[name]
      const cells = realSummary?.cells_by_group?.[name]
      return [
        name,
        samples != null && (lang === 'zh' ? `${samples} 个样本` : `${samples} samples`),
        cells != null && (lang === 'zh' ? `输入 ${cells.toLocaleString()} 个细胞` : `${cells.toLocaleString()} input cells`),
      ].filter(Boolean).join(' · ')
    }).join(' · ')
    : comparisonLabel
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
  const degStep = project?.step_cache?.find(s => s.step === 8)
  const evidence = comparisonEvidence(tableNames, groupNames, realSummary?.deg_cell_types ?? [])
  const zh = lang === 'zh'
  const goFigures = pickFigures(/^08_go_[^.]+\.png$/)
  const goTables = pickTables(/^08_go_[^.]+\.csv$/)
  const keggFigures = pickFigures(/^08_kegg_[^.]+\.png$/)
  const keggTables = pickTables(/^08_kegg_[^.]+\.csv$/)
  const reactomeFigures = pickFigures(/^08_reactome_[^.]+\.png$/)
  const reactomeTables = pickTables(/^08_reactome_[^.]+\.csv$/)
  const gseaFigures = pickFigures(/^08_gsea_go_[^.]+\.png$/)
  const gseaTables = pickTables(/^08_gsea_go_[^.]+\.csv$/)
  const progenyFigures = pickFigures(/^08_progeny_[^.]+\.png$/)
  const progenyTables = pickTables(/^08_progeny_[^.]+\.csv$/)
  const tfFigures = pickFigures(/^08_tf_activity_[^.]+\.png$/)
  const tfTables = pickTables(/^08_tf_activity_[^.]+\.csv$/)
  const enrichmentTables = [...goTables, ...keggTables, ...reactomeTables, ...gseaTables, ...progenyTables, ...tfTables]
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
    '02_qc_summary.csv', '02_doublet_rate.csv', '02_dissociation_summary.csv', '03_variable_features.csv',
    '04_pca_variance.csv', '04_batch_metrics.csv', '05_cluster_composition.csv', '05_cluster_quality.csv',
    '05_cell_cluster_assignment.csv', '06_cell_annotation.csv', '06_singler_scores.csv',
    '06_milo_da_results.csv', '06_celltype_proportion.csv', '06_umap_coords.csv',
    '06_proportion_test.csv',
    ...degTables,
    ...enrichmentTables,
    '07_cellchat_lr_pairs.csv',
    '07_cellchat_pathways.csv',
    '09_ec_proportion.csv',
    '09_ec_proportion_stats.csv',
    '09_ec_subtype_markers.csv',
    '09_ec_modules.csv',
    '09_ec_trajectory_genes.csv',
    '09_ec_pseudotime_summary.csv',
    '10_lsec_proportion.csv',
    '10_lsec_proportion_stats.csv',
    '10_lsec_subtype_markers.csv',
    '10_lsec_modules.csv',
    '10_lsec_trajectory_genes.csv',
    '10_lsec_pseudotime_summary.csv',
    '11_mac_proportion.csv',
    '11_mac_proportion_stats.csv',
    '11_mac_polarization.csv',
    '11_mac_modules.csv',
    '11_mac_subtype_markers.csv',
    '11_mac_trajectory_genes.csv',
    '11_mac_pseudotime_summary.csv',
  ])
  const appendixTables = tableNames.filter((name) => !renderedTables.has(name))
  const buildReportHtml = async () => {
    // ZIP-relative image URLs must never resolve against the live project route.
    const snapshot = document.implementation.createHTMLDocument('')
    const liveReport = document.querySelector<HTMLElement>(`.${styles.report}`)
    if (!liveReport) throw new Error('Report is not ready')
    const liveToc = document.querySelector<HTMLElement>(`.${styles.toc}`)
    const toc = liveToc && snapshot.importNode(liveToc, true)
    const report = snapshot.importNode(liveReport, true)
    report.querySelectorAll<HTMLElement>('[data-export-table]').forEach(section => {
      const slot = snapshot.createElement('div')
      slot.dataset.exportTable = section.dataset.exportTable
      section.replaceWith(slot)
    })
    report.querySelectorAll('[data-report-assistant], input, select').forEach(el => el.remove())
    // Strip interactive chart controls (toggle + edit toolbar); the SVG chart
    // (ECharts SVG renderer, so it survives cloneNode/serialization) stays.
    report.querySelectorAll('[data-chart-ui]').forEach((el) => el.remove())
    report.querySelectorAll(`.${styles.actions}`).forEach((el) => el.remove())
    const normalizeSrc = (src: string) => {
      const match = src.match(/\/api\/projects\/[^/]+\/figures\/([^?#]+)/)
      return match ? `figures/${decodeURIComponent(match[1])}` : src
    }
    report.querySelectorAll('img').forEach((img) => {
      img.setAttribute('src', normalizeSrc(img.dataset.assetSrc || img.getAttribute('src') || ''))
      img.style.display = 'block'
      img.removeAttribute('data-asset-src')
      img.removeAttribute('loading')
    })
    report.querySelectorAll('[data-asset-loading]').forEach(el => el.remove())
    // Keep the downloadable artifact inventory visible in offline HTML even
    // though interactive <button> controls are hidden in the exported shell.
    report.querySelectorAll(`button.${styles.fileRow}`).forEach((btn) => {
      const row = snapshot.createElement('div')
      row.className = btn.className
      row.innerHTML = btn.innerHTML
      btn.replaceWith(row)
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
      const zhMethods = generateMaterialsMethods(realSummary, 'zh')
      const enMethods = generateMaterialsMethods(realSummary, 'en')
      const combinedMethods = [
        zhMethods ? `# Materials & Methods (中文)\n\n${zhMethods}` : '',
        enMethods ? `# Materials & Methods (English)\n\n${enMethods}` : '',
      ].filter(Boolean).join('\n\n---\n\n')
      const res = await api.post(`/api/projects/${id}/result.zip`, {
        report_title: reportName,
        report_config: config,
        report_html: await buildReportHtml(),
        materials_methods: combinedMethods || undefined,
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

  const handlePrintReport = async () => {
    setPreparingPrint(true)
    try {
      window.dispatchEvent(new Event('genflow:preload-figures'))
      const srcs = Array.from(document.querySelectorAll<HTMLImageElement>('img[data-asset-src]'))
        .map((img) => img.dataset.assetSrc)
        .filter((s): s is string => Boolean(s))
      const unique = Array.from(new Set(srcs))
      if (unique.length > 0) {
        await Promise.allSettled(unique.map((src) => fetchProjectAsset(src)))
        await new Promise((resolve) => window.setTimeout(resolve, 120))
      }
    } finally {
      setPreparingPrint(false)
    }
    window.print()
  }

  if (projectError) return <div role="alert">{lang === 'zh' ? '无法加载项目，请返回工作台重试。' : 'Unable to load project. Return to the workbench to retry.'}<Button href="/bench">{lang === 'zh' ? '返回工作台' : 'Back to workbench'}</Button></div>
  if (projectLoading || !project) return <p role="status">{lang === 'zh' ? '正在加载项目…' : 'Loading project…'}</p>
  return (
    <ProjectIdContext.Provider value={id}>
    <ReportNavContext.Provider value={{ sectionNum, t }}>
    <ChartCfgContext.Provider value={{ overrides: config.charts ?? {}, setOverride: (file, o) => setConfig((c) => ({ ...c, charts: { ...c.charts, [file]: o } })), palette: config.chartPalette ?? DEFAULT_PALETTE }}>
    <div className={styles.page} style={themeStyle} data-theme={config.theme === 'inherit' ? undefined : config.theme}>
      <div className={styles.mobileToc}>
        <a href="#run-summary">{lang === 'zh' ? '查看摘要' : 'Summary'}</a>
        <select id="report-section-jump" aria-label={lang === 'zh' ? '报告目录' : 'Report contents'} value={activeSection === RUN_SECTION.id ? '' : activeSection} onChange={event => {
          const section = document.getElementById(event.target.value)
          section?.scrollIntoView({ behavior: 'instant', block: 'start' })
          setActiveSection(event.target.value)
        }}>
          <option value="" disabled>{lang === 'zh' ? '跳至报告章节' : 'Jump to section'}</option>
          {tocItems.map(item => <option key={item.id} value={item.id}>{item.depth === 2 ? '　' : ''}{item.label}</option>)}
        </select>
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
          {(realSummary?.warnings?.length ?? 0) > 0 && (
            <div className={styles.qcAlerts} role="region" aria-label={lang === 'zh' ? '科研质量与方法学预警' : 'Scientific quality & methodology warnings'}>
              <div className={styles.qcAlertsTitle}>
                {lang === 'zh' ? `科研质量与方法学提示（${realSummary!.warnings!.length} 项）` : `Scientific quality & methodology notices (${realSummary!.warnings!.length})`}
              </div>
              {realSummary!.warnings!.map((w) => (
                <div key={`${w.step}-${w.code}`} className={`${styles.qcAlertItem} ${styles[`qcAlert_${w.severity}`] ?? ''}`}>
                  <strong>Step {String(w.step).padStart(2, '0')} · {w.title}</strong>
                  <p>{w.message}</p>
                </div>
              ))}
            </div>
          )}
          {project?.display_status !== 'completed' && <p className={styles.reportWarning} role="status">{lang === 'zh' ? '本项目尚未完成，或已有结果需要更新。请先在流程页核对状态。' : 'This project is incomplete or results need updating. Check the pipeline status.'}</p>}
          <div className={styles.masthead}>
            <svg className={styles.wave} aria-hidden="true" viewBox="0 0 480 220" fill="none">
              {Array.from({ length: 38 }, (_, i) => (
                <path key={i} stroke="currentColor" strokeWidth=".85"
                  d={`M0 ${200+i*2} C150 ${260-i*7} 190 ${-120+i*10} 320 ${80+i*3} S450 ${180-i*7} 520 ${-60+i*4}`} />
              ))}
            </svg>
            <div className={styles.coverEyebrow}>GENFLOW &nbsp; / &nbsp; scRNA-seq &nbsp; · &nbsp; {comparisonLabel}</div>
            <h1 className={styles.coverTitle}>{reportName}</h1>
            <p className={styles.coverSubtitle}>{analysisTitle}</p>
            <p className={styles.groups}>{lang === 'zh' ? '分组设计' : 'Groups'} · {groupSummary}</p>
          </div>
          <div className={styles.coverMetaGrid}>
            <CoverMeta label={lang === 'zh' ? '样本' : 'Samples'} value={String(SUM.samples ?? '—')} />
            <CoverMeta label={headline.label} value={headline.count?.toLocaleString() ?? '—'} />
            <CoverMeta label={lang === 'zh' ? '聚类' : 'Clusters'} value={String(SUM.clusters)} />
            <CoverMeta label={lang === 'zh' ? '细胞类型' : 'Cell types'} value={String(SUM.cell_types)} />
          </div>
          <div className={styles.coverByline}>
            <span>{lang === 'zh' ? '项目更新' : 'Project updated'} {reportDate}</span>
            <span>{lang === 'zh' ? '耗时' : 'Duration'} {SUM.duration}</span>
            <span>{lang === 'zh' ? '质控保留率' : 'QC retention'} {retention}</span>
            <span>{project?.annotation_confirmed === true
              ? (lang === 'zh' ? '注释已确认' : 'Annotation confirmed')
              : project?.annotation_confirmed === false
                ? (lang === 'zh' ? '注释未确认' : 'Annotation unconfirmed')
                : (lang === 'zh' ? '注释状态未知' : 'Review status unknown')}</span>
            {realSummary?.gene_harmonization?.harmonized && (
              <span>
                {lang === 'zh'
                  ? `Ensembl 对齐 ${realSummary.gene_harmonization.n_genes_common?.toLocaleString() ?? '—'} 基因`
                  : `Ensembl harmonized (${realSummary.gene_harmonization.n_genes_common?.toLocaleString() ?? '—'} genes)`}
              </span>
            )}
          </div>
          <div className={styles.actions}>
            <Button href="#run-summary">{lang === 'zh' ? '查看执行摘要' : 'View summary'}</Button>
            <Button
              variant="outline"
              leading={<Download size={14} />}
              onClick={downloadResultBundle}
              loading={downloadingBundle}
            >
              {lang === 'zh' ? '下载报告与表格' : 'Download report & tables'}
            </Button>
            <details className={styles.moreActions}>
              <summary>{lang === 'zh' ? '更多操作' : 'More actions'}</summary>
              <div className={styles.actionList}>
                <Button variant="outline" leading={<Sliders size={14} />} onClick={() => setOpenCustomize(true)}>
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
                  leading={<Link2 size={14} />}
                  onClick={() => setOpenShare(true)}
                >
                  {lang === 'zh' ? '分享审稿链接' : 'Share review link'}
                </Button>
                {assets?.has_h5ad && (
                  <Button
                    variant="outline"
                    leading={<Download size={14} />}
                    onClick={async () => {
                      try {
                        const token = localStorage.getItem('token') || ''
                        const res = await fetch(`/api/projects/${id}/export/h5ad`, {
                          headers: token ? { Authorization: `Bearer ${token}` } : {},
                        })
                        if (!res.ok) throw new Error('Download failed')
                        const blob = await res.blob()
                        const url = URL.createObjectURL(blob)
                        const a = document.createElement('a')
                        a.href = url
                        a.download = `${reportName || id}_annotated.h5ad`
                        a.click()
                        URL.revokeObjectURL(url)
                      } catch {
                        toastBus.emit({ type: 'error', message: lang === 'zh' ? '下载 .h5ad 失败' : 'Failed to download .h5ad' })
                      }
                    }}
                  >
                    {lang === 'zh' ? '导出 .h5ad' : 'Export .h5ad'}
                  </Button>
                )}
                <Button
                  variant="outline"
                  leading={<Printer size={14} />}
                  onClick={handlePrintReport}
                  loading={preparingPrint}
                >
                  {lang === 'zh' ? '打印 / 另存为 PDF' : 'Print / save as PDF'}
                </Button>
              </div>
            </details>
          </div>
        </header>

        <section id="run-summary" tabIndex={-1} className={`${styles.section} ${styles.summaryPanel}`}>
          <div>
            <div className={styles.sectionNum}>§ 00 · Executive Summary</div>
            <h2 className={styles.sectionH}>00 · {lang === 'zh' ? '执行摘要' : 'Executive summary'}</h2>
          </div>
          {hasStages ? (
            <div className={styles.runSummary}>
              {stages.map(({ label, count }, index) => (
                <RunCard key={label} label={label} value={count?.toLocaleString() ?? '—'}
                  note={count == null ? (lang === 'zh' ? '未记录' : 'Not recorded') : [
                    lang === 'zh' ? '输入解析' : 'Input record',
                    `${lang === 'zh' ? '质控保留率' : 'QC retention'} ${retention}`,
                    lang === 'zh' ? '注释确认记录' : 'Review record',
                  ][index]}
                  primary={index === 1 && count != null} />
              ))}
            </div>
          ) : (
            <p className={styles.reportNotice}>{lang === 'zh'
              ? '本报告缺少分阶段计数，无法核实摘要细胞数所属阶段。'
              : 'Stage counts are unavailable. The stage of the summary cell count cannot be verified.'}</p>
          )}
          <p className={styles.coverDeck}>
            {lang === 'zh'
              ? `分组设计：${comparisonLabel}。摘要记录了 ${SUM.cell_types} 种细胞类型、${SUM.total_degs.toLocaleString()} 条差异表达记录和 ${SUM.significant_pathways} 条通路或基因集记录。${SUM.cellchat_skipped ? '细胞通讯步骤已跳过。' : ''}`
              : `Study design: ${comparisonLabel}. Summary counts: ${SUM.cell_types} cell types, ${SUM.total_degs.toLocaleString()} differential-expression records and ${SUM.significant_pathways} pathway or gene-set records.${SUM.cellchat_skipped ? ' Cell communication was skipped.' : ''}`}
          </p>
          <section className={styles.evidence} aria-labelledby="comparison-heading">
            <h3 id="comparison-heading">{zh ? '差异表达 · 结果表核对' : 'Differential expression · Result tables'}</h3>
            <div>
              <span>{zh ? '注释确认' : 'Annotation confirmation'} · {project?.annotation_confirmed === false
                ? (zh ? '未确认' : 'Unconfirmed')
                : evidenceTime(project?.annotation_confirmed_at, zh)}</span>
              <span>{zh ? '第 8 步最近结束' : 'Step 8 last finished'} · {evidenceTime(degStep?.last_finished_at, zh)}</span>
            </div>
            {(!degStep || degStep.stale || degStep.status !== 'done') && <p>{zh
              ? '第 8 步尚未核实为最新完成状态。现有表可能来自此前运行。'
              : 'Step 8 is not verified as current and complete. Tables may be from an earlier run.'}</p>}
            {!assets ? <p>{assetsError ? (zh ? '无法读取文件清单' : 'File list unavailable') : (zh ? '正在读取清单…' : 'Loading files…')}</p>
              : !evidence.length ? <p>{zh ? '清单中未找到差异表达表' : 'No differential expression tables listed'}</p>
              : evidence.map(({ label, files }) => (
                <details key={files[0]}>
                  <summary>{label || (zh ? '比较待核对' : 'Comparison unverified')} · {files.length} CSV</summary>
                  <ul>{files.map(file => <li key={file}>{file}</li>)}</ul>
                </details>
              ))}
          </section>
          <ReportAssistant key={[id, lang, project?.current_run_id, project?.updated_at].join(':')} id={id} zh={lang === 'zh'} />
          <details className={styles.timing}>
            <summary><ChevronRight size={14} />{lang === 'zh' ? '步骤运行时间' : 'Step runtime'}</summary>
            {!timings.length && <p>{lang === 'zh' ? '未记录步骤耗时' : 'Step times unavailable'}</p>}
            <table className={styles.timingTable}>
              <tbody>
                {timings.map((row) => (
                  <tr key={row.step}>
                    <td className={styles.timingNum}>{String(row.step).padStart(2, '0')}</td>
                    <td>{row.name}</td>
                    <td className={styles.timingBar}><i style={{ width: `${Math.max(0, Math.min(100, ((row.duration_sec ?? 0) / maxTimingSec) * 100))}%` }} /></td>
                    <td className={styles.timingDur}>{row.duration_sec == null ? (row.duration_human || '—') : `${row.duration_sec}s`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
          {config.showCoverFigure && (
            <div className={styles.coverViz}>
              <ReportFigure src={FIGS.umap} alt="Cell type UMAP" caption={lang === 'zh' ? '细胞类型总览 · UMAP' : 'Cell-type overview · UMAP'} height={380} />
            </div>
          )}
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
              <KeyStat value={realSummary?.input_cells?.toLocaleString() ?? '—'} label={stages[0].label} />
              <KeyStat value={`${groupNames.length || '—'}`} label={lang === 'zh' ? '分组数' : 'Groups'} />
              <KeyStat value={comparisonLabel} label={lang === 'zh' ? '分组设计' : 'Study groups'} />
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
                ? `质控后细胞数：${realSummary?.qc_cells?.toLocaleString() ?? '—'}。质控保留率：${retention}。`
                : `Cells after QC: ${realSummary?.qc_cells?.toLocaleString() ?? '—'}. QC retention: ${retention}.`}
              meta={lang === 'zh' ? '来源：步骤 2 质控记录' : 'Source: step 2 QC record'}
              params={<StepParams step={2} summary={realSummary} lang={lang} />}
            />
            <div id="step2-figures" className={styles.figureGrid2}>
              <ReportFigure src={FIGS.qcPre} alt="QC before filtering" caption={lang === 'zh' ? '过滤前质控指标分布。' : 'QC metrics before filtering.'} />
              <ReportFigure src={FIGS.qcPost} alt="QC after filtering" caption={lang === 'zh' ? '过滤后质控指标分布。' : 'QC metrics after filtering.'} />
              <ReportFigure src={FIGS.qcScatter} alt="QC scatter" caption={lang === 'zh' ? '质控指标散点关系。' : 'QC metric scatter relationships.'} height={280} />
              {figureNames.includes('02_dissociation_stress.png') && (
                <ReportFigure src={fig('02_dissociation_stress.png')} alt="Dissociation stress score" caption={lang === 'zh' ? '各样本解离应激转录本（FOS/JUN/HSP）占比分布，虚线为 5% 参考线。' : 'Per-sample dissociation stress transcript percentage (FOS/JUN/HSP); dashed line marks 5% reference.'} height={280} />
              )}
            </div>
            <div id="step2-tables" className={styles.tableGrid}>
              <DataTable projectId={id} filename="02_qc_summary.csv" title={lang === 'zh' ? '各样本质控汇总' : 'Per-sample QC summary'} description={lang === 'zh' ? '每个样本过滤前后的细胞数、保留率与 nFeature / 线粒体比例中位数。' : 'Cells before/after filtering, retention, and median nFeature / mt% per sample.'} limit={config.tablePageSize} />
              <DataTable projectId={id} filename="02_doublet_rate.csv" title={lang === 'zh' ? '双细胞比例' : 'Doublet rate'} description={lang === 'zh' ? '各样本 scDblFinder 双细胞检出比例。' : 'Per-sample scDblFinder doublet fraction.'} limit={config.tablePageSize} />
              {tableNames.includes('02_dissociation_summary.csv') && (
                <DataTable projectId={id} filename="02_dissociation_summary.csv" title={lang === 'zh' ? '解离应激汇总 (FOS/JUN/HSP)' : 'Dissociation stress summary'} description={lang === 'zh' ? '各样本解离应激转录本中位数、均值与高应激（>5%）细胞占比。' : 'Per-sample median/mean dissociation stress % and fraction of high-stress (>5%) cells.'} limit={config.tablePageSize} />
              )}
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
              <ReportFigure src={FIGS.batch} alt="Batch correction UMAP" caption={lang === 'zh' ? '批次矫正前后 UMAP 对比（按样本 / 分组着色）。' : 'Before vs. after batch correction UMAP (colored by sample / group).'} height={360} />
              {figureNames.includes('04_lisi_comparison.png') && (
                <ReportFigure src={fig('04_lisi_comparison.png')} alt="iLISI and cLISI comparison" caption={lang === 'zh' ? '批次整合前后 iLISI（越高混合越充分）与 cLISI（越接近 1 生物学分组越保留）分布对比。' : 'Before vs. after integration iLISI (higher = better mixing) and cLISI (closer to 1 = biological preservation).'} height={360} />
              )}
            </div>
            <div id="step4-tables" className={styles.tableGrid}>
              {tableNames.includes('04_batch_metrics.csv') && (
                <DataTable projectId={id} filename="04_batch_metrics.csv" title={lang === 'zh' ? '批次混合度定量评估' : 'Quantitative batch mixing metrics'} description={lang === 'zh' ? '校正前（PCA）与校正后空间的 kNN 标准化样本混合熵（越接近 1 混合越充分）与组间局部纯度。' : 'Normalized kNN sample mixing entropy (closer to 1 = better mixing) and local group purity before vs. after integration.'} limit={config.tablePageSize} />
              )}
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
              {(!assets || figureNames.includes('05_clustree.png')) && (
                <ReportFigure src={FIGS.clustree} alt="Clustree" caption={lang === 'zh' ? '不同 resolution 下的聚类稳定性。' : 'Cluster stability across resolutions.'} height={280} />
              )}
              <ReportFigure src={FIGS.clusters} alt="Cluster UMAP" caption={lang === 'zh' ? '最终聚类 UMAP。' : 'Final clustering UMAP.'} height={300} />
            </div>
            <div id="step5-tables" className={styles.tableGrid}>
              <DataTable projectId={id} filename="05_cluster_composition.csv" title={lang === 'zh' ? '各聚类细胞组成' : 'Cluster composition'} description={lang === 'zh' ? '每个聚类的细胞总数，及按样本 / 分组的细胞数分布。' : 'Cell count per cluster, broken down by sample and group.'} limit={config.tablePageSize} />
              {tableNames.includes('05_cluster_quality.csv') && (
                <DataTable projectId={id} filename="05_cluster_quality.csv" title={lang === 'zh' ? '聚类分离度与纯度质量表 (bluster)' : 'Cluster silhouette & purity (bluster)'} description={lang === 'zh' ? '每簇中位近似轮廓系数与邻域纯度，用于评估聚类分辨率是否合理。' : 'Per-cluster median approximate silhouette width and neighbor purity for evaluating clustering resolution.'} limit={config.tablePageSize} />
              )}
              {figureNames.includes('05_cluster_silhouette.png') && (
                <ReportFigure src={fig('05_cluster_silhouette.png')} alt="Cluster silhouette quality" caption={lang === 'zh' ? '各聚类簇中位近似轮廓系数（bluster）；虚线为 0.1 参考线。' : 'Per-cluster median approximate silhouette width (bluster); dashed line marks 0.1 reference.'} height={320} />
              )}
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
              {figureNames.includes('06_milo_beeswarm.png') && (
                <ReportFigure src={fig('06_milo_beeswarm.png')} alt="miloR differential abundance beeswarm" caption={lang === 'zh' ? 'miloR 无聚类偏差 kNN 邻域差异丰度蜂群图（SpatialFDR 高亮显著富集/耗竭邻域）。' : 'miloR cluster-free kNN neighborhood differential abundance beeswarm plot (colored by SpatialFDR).'} height={320} />
              )}
              {figureNames.includes('06_milo_nhood_graph.png') && (
                <ReportFigure src={fig('06_milo_nhood_graph.png')} alt="miloR neighborhood graph" caption={lang === 'zh' ? 'miloR 邻域网络在 UMAP 空间的 logFC 分布（与 propeller 供体级检验互补）。' : 'miloR neighborhood graph overlaid on UMAP colored by logFC (complementary to propeller).'} height={320} />
              )}
            </div>
            <ReportFigure src={FIGS.featureMarkers} alt="Feature marker plots" caption={lang === 'zh' ? '代表性 marker 在 UMAP 上的表达分布。' : 'Representative marker expression on UMAP.'} height={360} />
            <ReportFigure src={FIGS.dotMarkers} alt="Marker dot plot" caption={lang === 'zh' ? 'Marker 表达点图。点大小表示表达细胞比例，颜色表示平均表达水平。横向滚动查看基因，或打开大图。' : 'Marker dot plot. Size indicates expressing-cell fraction; color indicates mean expression. Scroll horizontally or open the full figure.'} height={300} wide />
            <ReportFigure src={FIGS.markerHeatmap} alt="Marker heatmap" caption={lang === 'zh' ? '细胞类型 Marker 热图。' : 'Cell-type marker heatmap.'} height={420} />
            <ReportFigure src={FIGS.umap} alt="Cell type UMAP" caption={lang === 'zh' ? 'UMAP 嵌入图，按审核后的细胞类型着色。每个点代表一个细胞。' : 'UMAP colored by reviewed cell type. Each point represents a cell.'} height={420} />
            <div id="step6-tables" className={styles.tableGrid}>
              <DataTable projectId={id} filename="06_celltype_proportion.csv" title={lang === 'zh' ? '细胞类型比例表' : 'Cell-type proportions'} description={lang === 'zh' ? '按实验组汇总的主要细胞类型数量与比例。' : 'Cell-type counts and fractions summarized by group.'} limit={config.tablePageSize} />
              <DataTable projectId={id} filename="06_proportion_test.csv" title={lang === 'zh' ? '细胞比例差异检验' : 'Cell proportion test'} description={lang === 'zh' ? 'propeller 组间细胞比例检验结果。' : 'Between-group cell proportion test from propeller.'} limit={config.tablePageSize} />
              {tableNames.includes('06_proportion_pairwise.csv') && (
                <DataTable projectId={id} filename="06_proportion_pairwise.csv" title={lang === 'zh' ? '多组两两细胞比例检验' : 'Pairwise cell proportion post-hoc test'} description={lang === 'zh' ? '3 组及以上队列的组间两两 Wilcoxon 检验与 BH FDR。' : 'Pairwise Wilcoxon tests with BH FDR for 3+ group cohorts.'} limit={config.tablePageSize} />
              )}
              {tableNames.includes('06_singler_scores.csv') && (
                <DataTable projectId={id} filename="06_singler_scores.csv" title={lang === 'zh' ? 'SingleR 参考图谱交叉验证表' : 'SingleR reference cross-check'} description={lang === 'zh' ? 'Marker 自动注释与 SingleR 参考图谱预测结果及一致性状态。' : 'Marker-based labels compared against SingleR reference atlas predictions and consensus status.'} limit={config.tablePageSize} />
              )}
              {tableNames.includes('06_milo_da_results.csv') && (
                <DataTable projectId={id} filename="06_milo_da_results.csv" title={lang === 'zh' ? 'miloR 邻域差异丰度检验表' : 'miloR neighborhood DA results'} description={lang === 'zh' ? '按供体建图统计的 kNN 邻域 logFC、SpatialFDR 及所属主细胞类型。' : 'Donor-level kNN neighborhood logFC, SpatialFDR, and annotated cell type.'} limit={config.tablePageSize} />
              )}
              <DataTable projectId={id} filename="06_cell_annotation.csv" title={lang === 'zh' ? '细胞-类型归属表' : 'Cell → cell-type assignment'} description={lang === 'zh' ? '每个细胞的最终细胞类型（含 cluster / 样本 / 分组，可搜索）—— 即“每一类由哪些细胞组成”。' : 'Final cell type per cell (with cluster / sample / group; searchable).'} limit={config.tablePageSize} />
            </div>
            <GeneExplorer
              projectId={id}
              lang={lang}
              tissuePreset={project?.tissue_preset}
              organism={(() => {
                const org = realSummary?.step_params?.find((s) => s.step === 1)?.params?.organism
                return typeof org === 'string' ? org : undefined
              })()}
            />
            {tableNames.includes('06_umap_coords.csv') && (
              <UmapExplorer projectId={id} lang={lang} colors={config.chartPalette} />
            )}
          </section>
        )}

        {isOn('step7') && (
          <CellChatSection
            id={id}
            lang={lang}
            config={config}
            fig={fig}
            cellchatSkipped={SUM.cellchat_skipped === true}
            cellchatFigures={cellchatFigures}
            primaryCellchatComparison={primaryCellchatComparison}
          />
        )}

        {isOn('step8') && (
          <DegEnrichmentSection
            id={id}
            lang={lang}
            config={config}
            enrichmentConfig={enrichmentConfig}
            fig={fig}
            realSummary={realSummary}
            assets={{ volcanoFigures, degTables, goFigures, goTables, keggFigures, keggTables, reactomeFigures, reactomeTables, gseaFigures, gseaTables, progenyFigures, progenyTables, tfFigures, tfTables }}
          />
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
                  {figureNames.includes('09_ec_subtype_dotplot.png') && (
                    <ReportFigure src={fig('09_ec_subtype_dotplot.png')} alt="EC subtype markers dotplot" caption={lang === 'zh' ? 'EC 亚群经典标志基因验证气泡图。' : 'Canonical marker dotplot across EC subtypes.'} height={300} />
                  )}
                </div>
                <div className={styles.figureGrid2}>
                  <ReportFigure src={FIGS.ecProp} alt="EC subtype proportions" caption={lang === 'zh' ? 'EC 亚群比例。' : 'EC subtype proportions.'} height={300} />
                  {figureNames.includes('09_ec_modules.png') && (
                    <ReportFigure src={fig('09_ec_modules.png')} alt="Slot 1 functional modules" caption={lang === 'zh' ? '亚群功能模块评分分布（UCell / AddModuleScore）。' : 'Subtype functional module score distributions (UCell / AddModuleScore).'} height={300} />
                  )}
                  {figureNames.includes('09_ec_trajectory_umap.png') && (
                    <ReportFigure src={fig('09_ec_trajectory_umap.png')} alt="Slot 1 slingshot trajectory" caption={lang === 'zh' ? 'slingshot 拟时序轨迹 UMAP 与主曲线。' : 'slingshot pseudotime trajectory UMAP with principal curves.'} height={300} />
                  )}
                  {figureNames.includes('09_ec_trajectory_density.png') && (
                    <ReportFigure src={fig('09_ec_trajectory_density.png')} alt="Slot 1 pseudotime density" caption={lang === 'zh' ? '各实验组沿拟时序密度分布。' : 'Group pseudotime density distributions.'} height={300} />
                  )}
                  {figureNames.includes('09_ec_trajectory_heatmap.png') && (
                    <ReportFigure src={fig('09_ec_trajectory_heatmap.png')} alt="Slot 1 dynamic genes heatmap" caption={lang === 'zh' ? '沿拟时序显著变化的 Top 动态基因热图。' : 'Top dynamic genes changing along pseudotime.'} height={340} />
                  )}
                </div>
                <div className={styles.tableGrid}>
                  <DataTable projectId={id} filename="09_ec_proportion.csv" title={lang === 'zh' ? 'EC 亚群比例表' : 'EC subtype proportions'} limit={config.tablePageSize} />
                  {tableNames.includes('09_ec_proportion_stats.csv') && (
                    <DataTable projectId={id} filename="09_ec_proportion_stats.csv" title={lang === 'zh' ? 'EC 亚群供体级比例检验 (propeller)' : 'EC subtype donor-level proportion test (propeller)'} limit={config.tablePageSize} />
                  )}
                  {tableNames.includes('09_ec_modules.csv') && (
                    <DataTable projectId={id} filename="09_ec_modules.csv" title={lang === 'zh' ? '亚群功能模块评分表' : 'Subtype functional module scores'} limit={config.tablePageSize} />
                  )}
                  {tableNames.includes('09_ec_trajectory_genes.csv') && (
                    <DataTable projectId={id} filename="09_ec_trajectory_genes.csv" title={lang === 'zh' ? '拟时序动态基因表 (slingshot)' : 'Trajectory dynamic genes (slingshot)'} limit={config.tablePageSize} />
                  )}
                  <DataTable projectId={id} filename="09_ec_subtype_markers.csv" title={lang === 'zh' ? 'EC 亚群 Top Marker' : 'EC subtype top markers'} limit={config.tablePageSize} />
                </div>
              </SubSection>
            )}

            {config.subtypes.lsec !== false && (
              <SubSection stepId="step9" subId="lsec" labelKey="res.sub.lsec">
                <div className={styles.figureGrid2}>
                  <ReportFigure src={FIGS.lsecSubtype} alt="LSEC subtype UMAP" caption={lang === 'zh' ? 'LSEC 亚群 UMAP。' : 'LSEC subtype UMAP.'} height={300} />
                  {figureNames.includes('10_lsec_subtype_dotplot.png') && (
                    <ReportFigure src={fig('10_lsec_subtype_dotplot.png')} alt="LSEC subtype markers dotplot" caption={lang === 'zh' ? 'LSEC 亚群经典标志基因验证气泡图。' : 'Canonical marker dotplot across LSEC subtypes.'} height={300} />
                  )}
                </div>
                <div className={styles.figureGrid2}>
                  <ReportFigure src={FIGS.lsecProp} alt="LSEC subtype proportions" caption={lang === 'zh' ? 'LSEC 亚群比例。' : 'LSEC subtype proportions.'} height={300} />
                  {figureNames.includes('10_lsec_modules.png') && (
                    <ReportFigure src={fig('10_lsec_modules.png')} alt="Slot 2 functional modules" caption={lang === 'zh' ? '亚群功能模块评分分布（UCell / AddModuleScore）。' : 'Subtype functional module score distributions (UCell / AddModuleScore).'} height={300} />
                  )}
                  {figureNames.includes('10_lsec_trajectory_umap.png') && (
                    <ReportFigure src={fig('10_lsec_trajectory_umap.png')} alt="Slot 2 slingshot trajectory" caption={lang === 'zh' ? 'slingshot 拟时序轨迹 UMAP 与主曲线。' : 'slingshot pseudotime trajectory UMAP with principal curves.'} height={300} />
                  )}
                  {figureNames.includes('10_lsec_trajectory_density.png') && (
                    <ReportFigure src={fig('10_lsec_trajectory_density.png')} alt="Slot 2 pseudotime density" caption={lang === 'zh' ? '各实验组沿拟时序密度分布。' : 'Group pseudotime density distributions.'} height={300} />
                  )}
                  {figureNames.includes('10_lsec_trajectory_heatmap.png') && (
                    <ReportFigure src={fig('10_lsec_trajectory_heatmap.png')} alt="Slot 2 dynamic genes heatmap" caption={lang === 'zh' ? '沿拟时序显著变化的 Top 动态基因热图。' : 'Top dynamic genes changing along pseudotime.'} height={340} />
                  )}
                </div>
                <div className={styles.tableGrid}>
                  <DataTable projectId={id} filename="10_lsec_proportion.csv" title={lang === 'zh' ? 'LSEC 亚群比例表' : 'LSEC subtype proportions'} limit={config.tablePageSize} />
                  {tableNames.includes('10_lsec_proportion_stats.csv') && (
                    <DataTable projectId={id} filename="10_lsec_proportion_stats.csv" title={lang === 'zh' ? 'LSEC 亚群供体级比例检验 (propeller)' : 'LSEC subtype donor-level proportion test (propeller)'} limit={config.tablePageSize} />
                  )}
                  {tableNames.includes('10_lsec_modules.csv') && (
                    <DataTable projectId={id} filename="10_lsec_modules.csv" title={lang === 'zh' ? '亚群功能模块评分表' : 'Subtype functional module scores'} limit={config.tablePageSize} />
                  )}
                  {tableNames.includes('10_lsec_trajectory_genes.csv') && (
                    <DataTable projectId={id} filename="10_lsec_trajectory_genes.csv" title={lang === 'zh' ? '拟时序动态基因表 (slingshot)' : 'Trajectory dynamic genes (slingshot)'} limit={config.tablePageSize} />
                  )}
                  <DataTable projectId={id} filename="10_lsec_subtype_markers.csv" title={lang === 'zh' ? 'LSEC 亚群 Top Marker' : 'LSEC subtype top markers'} limit={config.tablePageSize} />
                </div>
              </SubSection>
            )}

            {config.subtypes.macrophage !== false && (
              <SubSection stepId="step9" subId="mac" labelKey="res.sub.macrophage">
                <div className={styles.figureGrid2}>
                  <ReportFigure src={FIGS.macSubtype} alt="Macrophage subtype UMAP" caption={lang === 'zh' ? 'Macrophage 亚群 UMAP。' : 'Macrophage subtype UMAP.'} height={300} />
                  {figureNames.includes('11_mac_subtype_dotplot.png') && (
                    <ReportFigure src={fig('11_mac_subtype_dotplot.png')} alt="Macrophage subtype markers dotplot" caption={lang === 'zh' ? 'Macrophage 亚群经典标志基因验证气泡图。' : 'Canonical marker dotplot across macrophage subtypes.'} height={300} />
                  )}
                </div>
                <div className={styles.figureGrid2}>
                  <ReportFigure src={FIGS.macProp} alt="Macrophage subtype proportions" caption={lang === 'zh' ? 'Macrophage 亚群比例。' : 'Macrophage subtype proportions.'} height={300} />
                  {figureNames.includes('11_mac_polarization.png') && (
                    <ReportFigure src={fig('11_mac_polarization.png')} alt="Macrophage M1/M2 polarization" caption={lang === 'zh' ? '巨噬细胞功能 / M1/M2 极化评分分布与组间检验（UCell / AddModuleScore）。' : 'Macrophage functional / M1/M2 polarization score distribution and group comparison.'} height={300} />
                  )}
                  {figureNames.includes('11_mac_trajectory_umap.png') && (
                    <ReportFigure src={fig('11_mac_trajectory_umap.png')} alt="Macrophage slingshot trajectory" caption={lang === 'zh' ? '巨噬细胞 slingshot 拟时序轨迹 UMAP 与主曲线。' : 'Macrophage slingshot pseudotime trajectory UMAP with principal curves.'} height={300} />
                  )}
                  {figureNames.includes('11_mac_trajectory_density.png') && (
                    <ReportFigure src={fig('11_mac_trajectory_density.png')} alt="Macrophage pseudotime density" caption={lang === 'zh' ? '巨噬细胞各实验组沿拟时序密度分布。' : 'Macrophage group pseudotime density distributions.'} height={300} />
                  )}
                  {figureNames.includes('11_mac_trajectory_heatmap.png') && (
                    <ReportFigure src={fig('11_mac_trajectory_heatmap.png')} alt="Macrophage dynamic genes heatmap" caption={lang === 'zh' ? '巨噬细胞沿拟时序显著变化的 Top 动态基因热图。' : 'Top dynamic genes changing along macrophage pseudotime.'} height={340} />
                  )}
                </div>
                <div className={styles.tableGrid}>
                  <DataTable projectId={id} filename="11_mac_proportion.csv" title={lang === 'zh' ? 'Macrophage 亚群比例表' : 'Mac subtype proportions'} limit={config.tablePageSize} />
                  {tableNames.includes('11_mac_proportion_stats.csv') && (
                    <DataTable projectId={id} filename="11_mac_proportion_stats.csv" title={lang === 'zh' ? 'Macrophage 亚群供体级比例检验 (propeller)' : 'Macrophage subtype donor-level proportion test (propeller)'} limit={config.tablePageSize} />
                  )}
                  <DataTable projectId={id} filename="11_mac_subtype_markers.csv" title={lang === 'zh' ? 'Macrophage 亚群 Top Marker' : 'Mac subtype top markers'} limit={config.tablePageSize} />
                  <DataTable projectId={id} filename="11_mac_polarization.csv" title={lang === 'zh' ? 'Macrophage 功能/极化评分' : 'Macrophage functional/polarization scores'} limit={config.tablePageSize} />
                  {tableNames.includes('11_mac_trajectory_genes.csv') && (
                    <DataTable projectId={id} filename="11_mac_trajectory_genes.csv" title={lang === 'zh' ? 'Macrophage 拟时序动态基因表 (slingshot)' : 'Macrophage trajectory dynamic genes (slingshot)'} limit={config.tablePageSize} />
                  )}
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
            {methodsProse && (
              <div className={styles.methodsCard}>
                <div className={styles.methodsHead}>
                  <div>
                    <div className={styles.methodsTitle}>
                      {lang === 'zh' ? '方法与证据核对' : 'Methods and evidence review'}
                    </div>
                    <div className={styles.methodsSub}>
                      {bibtex
                        ? (lang === 'zh' ? '候选文献仅对应记录的设置，引用前请逐项核对。' : 'Candidate references reflect recorded settings. Verify each before citing.')
                        : (lang === 'zh' ? '当前记录不足以生成候选文献。' : 'No candidate references available from these records.')}
                    </div>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                    <button
                      type="button"
                      className={`${styles.compTab} ${activeMethodsLang === 'zh' ? styles.compTabActive : ''}`}
                      aria-pressed={activeMethodsLang === 'zh'}
                      onClick={() => setMethodsLang('zh')}
                    >
                      中文
                    </button>
                    <button
                      type="button"
                      className={`${styles.compTab} ${activeMethodsLang === 'en' ? styles.compTabActive : ''}`}
                      aria-pressed={activeMethodsLang === 'en'}
                      onClick={() => setMethodsLang('en')}
                    >
                      English
                    </button>
                    <Button
                      size="sm"
                      variant="outline"
                      leading={methodsCopied ? <Check size={13} /> : <Copy size={13} />}
                      onClick={copyMethods}
                    >
                      {methodsCopied ? (lang === 'zh' ? '已复制' : 'Copied') : (lang === 'zh' ? '复制核对清单' : 'Copy checklist')}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      leading={bibtexCopied ? <Check size={13} /> : <Copy size={13} />}
                      disabled={!bibtex}
                      onClick={copyBibtex}
                    >
                      {bibtexCopied ? (lang === 'zh' ? '已复制 BibTeX' : 'BibTeX copied') : (lang === 'zh' ? '复制候选 BibTeX' : 'Copy candidate BibTeX')}
                    </Button>
                  </div>
                </div>
                <div className={styles.methodsBody}>{methodsProse}</div>
              </div>
            )}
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
            {artifacts.length > 0 && (() => {
              const types = Array.from(new Set(artifacts.map((a) => (a.file_type || '').toLowerCase()).filter(Boolean))).sort()
              const needle = artifactQuery.trim().toLowerCase()
              const filteredArtifacts = artifacts.filter((a) => {
                if (artifactType !== 'all' && (a.file_type || '').toLowerCase() !== artifactType) return false
                if (needle && !a.filename.toLowerCase().includes(needle) && !a.step_name.toLowerCase().includes(needle)) return false
                return true
              })
              return (
                <>
                  <div className={styles.compSwitcher} style={{ justifyContent: 'space-between' }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                      <button
                        type="button"
                        className={`${styles.compTab} ${artifactType === 'all' ? styles.compTabActive : ''}`}
                        aria-pressed={artifactType === 'all'}
                        onClick={() => setArtifactType('all')}
                      >
                        {lang === 'zh' ? `全部 (${artifacts.length})` : `All (${artifacts.length})`}
                      </button>
                      {types.map((tp) => {
                        const count = artifacts.filter((a) => (a.file_type || '').toLowerCase() === tp).length
                        return (
                          <button
                            key={tp}
                            type="button"
                            className={`${styles.compTab} ${artifactType === tp ? styles.compTabActive : ''}`}
                            aria-pressed={artifactType === tp}
                            onClick={() => setArtifactType(tp)}
                          >
                            .{tp} ({count})
                          </button>
                        )
                      })}
                    </div>
                    <input
                      type="search"
                      value={artifactQuery}
                      onChange={(e) => setArtifactQuery(e.target.value)}
                      aria-label={lang === 'zh' ? '筛选产物文件名' : 'Filter artifact filenames'}
                      placeholder={lang === 'zh' ? '搜索文件名或步骤…' : 'Search filename or step…'}
                      className={styles.artifactSearch}
                    />
                  </div>
                  <div className={styles.fileList}>
                    {filteredArtifacts.length === 0 ? (
                      <div className={styles.emptyTable}>{lang === 'zh' ? '没有匹配的产物文件' : 'No matching artifacts'}</div>
                    ) : filteredArtifacts.map((f) => (
                      <AssetDownload key={`${f.step}-${f.filename}`} className={styles.fileRow} src={assetUrl(`/api/projects/${id}/steps/${f.step}/files/${encodeURIComponent(f.key)}`)} filename={f.filename}>
                        <FileText size={16} color="var(--ink-mid)" />
                        <span className={styles.fileName}>{f.filename}</span>
                        <span className={styles.fileStep}>{f.step_name}</span>
                        <span className={styles.fileSize}>{formatBytes(f.size_bytes)}</span>
                        <Download size={14} color="var(--ink-mid)" />
                      </AssetDownload>
                    ))}
                  </div>
                </>
              )
            })()}
            {artifacts.length === 0 && (
              <div className={styles.fileList}>
                <div className={styles.emptyTable}>{lang === 'zh' ? '暂无可下载产物' : 'No downloadable artifacts yet'}</div>
              </div>
            )}
          </section>
        )}
      </article>

      {showBackTop && (
        <button
          type="button"
          className={styles.backTop}
          aria-label={lang === 'zh' ? '返回报告顶部' : 'Back to top'}
          title={lang === 'zh' ? '返回顶部' : 'Back to top'}
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
        >
          <ArrowUp size={16} />
        </button>
      )}

      <CustomizePanel
        open={openCustomize}
        onClose={() => setOpenCustomize(false)}
        projectId={id}
        config={config}
        onChange={setConfig}
      />
      <ShareReviewModal
        projectId={id}
        open={openShare}
        lang={lang}
        onClose={() => setOpenShare(false)}
      />
    </div>
    </ChartCfgContext.Provider>
    </ReportNavContext.Provider>
    </ProjectIdContext.Provider>
  )
}
