'use client'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useParams } from 'next/navigation'
import useSWR from 'swr'
import { ChevronRight, Download, FileText, Microscope, Printer, Search, Sliders, Workflow } from 'lucide-react'
import { Button } from '@/components/primitives/Button'
import { Modal } from '@/components/primitives/Modal'
import { UMAP } from '@/components/business/figures/UMAP'
import { Volcano } from '@/components/business/figures/Volcano'
import { PathwayBars } from '@/components/business/figures/PathwayBars'
import { Chord } from '@/components/business/figures/Chord'
import { CoverFigure } from '@/components/business/figures/CoverFigure'
import { MarkerDotPlot } from '@/components/business/figures/MarkerDotPlot'
import { SubUmap } from '@/components/business/figures/SubUmap'
import { CustomizePanel, DEFAULT_REPORT_CONFIG, migrateReportConfig, type ReportConfig, type AccentName } from '@/components/business/CustomizePanel'

// Render an R-pipeline output PNG. If the file doesn't exist (yet) or fails
// to load, fall back to the SVG mock child component so the section still
// shows something.
function FigureImg({ src, alt, fallback, height = 420 }: {
  src: string; alt: string; fallback: React.ReactNode; height?: number
}) {
  const [failed, setFailed] = useState(false)
  if (failed) return <>{fallback}</>
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      onError={() => setFailed(true)}
      style={{
        width: '100%',
        height,
        ['--figure-height' as never]: `${height}px`,
        objectFit: 'contain',
        display: 'block',
        background: 'var(--surface)',
        borderRadius: 8,
      }}
    />
  )
}
import { useLang, useT } from '@/lib/i18n'
import { api, apiErrorMessage, assetUrl, getProject, getProjectAssets, getProjectTable, type Project, type ProjectAssets, type ProjectTable } from '@/lib/api'
import { MOCK_SUMMARY, REPORT_STEPS } from '@/lib/mock/results'

// Real numbers fetched from /api/projects/{id}/summary; we overlay them on
// the existing MOCK_SUMMARY shape so the rest of the file keeps working —
// only KPI strings / cover deck pull from real data when present.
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
  artifacts?: Artifact[]
}
type StepTiming = { step: number; name: string; duration_sec?: number | null; duration_human?: string }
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

const FALLBACK_TIMINGS: StepTiming[] = [
  { step: 2, name: '质量控制', duration_human: '17s', duration_sec: 17 },
  { step: 4, name: '批次矫正 (Harmony)', duration_human: '38s', duration_sec: 38 },
  { step: 6, name: '细胞类型注释', duration_human: '1min', duration_sec: 87 },
  { step: 8, name: '差异表达与富集分析', duration_human: '2min', duration_sec: 126 },
]

const RUN_SECTION = { id: 'run-summary', titleKey: 'run-summary' }

export default function ResultPage() {
  const t = useT()
  const { lang } = useLang()
  const params = useParams<{ id: string }>()
  const id = params.id

  const { data: project } = useSWR<Project>(['/project', id], () => getProject(id))
  const { data: realSummary } = useSWR<RealSummary>(
    id ? ['/project-summary', id] : null,
    () => api.get<RealSummary>(`/api/projects/${id}/summary`).then(r => r.data).catch(() => ({}))
  )
  const { data: assets } = useSWR<ProjectAssets>(
    id ? ['/project-assets', id] : null,
    () => getProjectAssets(id).catch(() => ({ figures: [], tables: [] }))
  )
  // Real-or-mock helpers — render real numbers when the summary endpoint
  // gives us one, fall back to the demo values otherwise.
  const v = <T,>(real: T | null | undefined, mock: T): T => (real == null ? mock : real)
  const SUM = {
    total_cells: v(realSummary?.total_cells, MOCK_SUMMARY.total_cells),
    samples:     v(realSummary?.samples, MOCK_SUMMARY.samples),
    retained_pct: v(realSummary?.retained_pct, MOCK_SUMMARY.retained_pct),
    clusters:    v(realSummary?.clusters, MOCK_SUMMARY.clusters),
    cell_types:  v(realSummary?.cell_types, MOCK_SUMMARY.cell_types),
    duration:    realSummary?.duration_human || MOCK_SUMMARY.duration,
    total_degs:  v(realSummary?.total_degs, MOCK_SUMMARY.total_degs),
    significant_pathways: v(realSummary?.significant_pathways, MOCK_SUMMARY.significant_pathways),
    lr_pairs:    v(realSummary?.lr_pairs, MOCK_SUMMARY.lr_pairs),
    cellchat_skipped: realSummary?.cellchat_skipped ?? false,
    top_types: realSummary?.top_types ?? [],
  }
  // Real figure paths served by `/api/projects/{id}/figures/{filename}` after
  // step 5/6/8 ran. Frontend `<FigureImg>` wraps them with a graceful
  // fallback to the SVG mock components when the file 404s (pre-step state).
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
      items.push({ id: step.id, label: `${num} · ${t(step.titleKey)}`, num })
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
  useEffect(() => {
    const lsKey = `gf.report.${id}.last`
    try {
      const raw = localStorage.getItem(lsKey)
      if (raw) {
        const saved = JSON.parse(raw)
        setConfig(migrateReportConfig(saved))
      }
    } catch { /* ignore */ }
  }, [id])

  useEffect(() => {
    localStorage.setItem(`gf.report.${id}.last`, JSON.stringify(config))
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

  const reportName = config.reportTitle.trim() || project?.name || (lang === 'zh' ? '示例分析报告' : 'Demo Analysis Report')
  const publishedAt = project?.updated_at ? new Date(project.updated_at) : new Date()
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
  const timings = realSummary?.step_timings?.length ? realSummary.step_timings : FALLBACK_TIMINGS
  const maxTimingSec = Math.max(...timings.map((ti) => ti.duration_sec ?? 20), 1)
  const artifacts = realSummary?.artifacts?.length ? realSummary.artifacts : []
  const figureNames = assets?.figures ?? []
  const tableNames = assets?.tables ?? []
  const pickFigures = (pattern: RegExp) => figureNames.filter((name) => pattern.test(name))
  const pickTables = (pattern: RegExp) => tableNames.filter((name) => pattern.test(name))
  const volcanoFigures = pickFigures(/^08_volcano_(EC|Macrophage)(?:_|\.png)/)
  const degTables = pickTables(/^08_deg_(EC|Macrophage)(?:_|\.csv)/)
  const goFigures = pickFigures(/^08_go_(EC|Macrophage)(?:_|\.png)/)
  const goTables = pickTables(/^08_go_(EC|Macrophage)(?:_|\.csv)/)
  const keggFigures = pickFigures(/^08_kegg_(EC|Macrophage)(?:_|\.png)/)
  const keggTables = pickTables(/^08_kegg_(EC|Macrophage)(?:_|\.csv)/)
  const gseaFigures = pickFigures(/^08_gsea_go_(EC|Macrophage)(?:_|\.png)/)
  const gseaTables = pickTables(/^08_gsea_go_(EC|Macrophage)(?:_|\.csv)/)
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
    if (!report) return ''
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
          const css = await res.text()
          return `<style>/* ${escapeHtml(link.href)} */\n${css}</style>`
        } catch {
          return `<link rel="stylesheet" href="${link.href}">`
        }
      })
    )
    const cssLinks = cssBlocks.join('\n')
    return `<!doctype html>
<html lang="${lang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(reportName)}</title>
  ${cssLinks}
  <style>
    body { margin: 0; background: #fafaf7; }
    .exportShell { --primary: ${accentColor}; --primary-soft: ${ACCENT_SOFT_MAP[config.accent]}; display: grid; grid-template-columns: 300px minmax(0, 1fr); gap: 40px; max-width: 1440px; margin: 0 auto; padding: 40px; }
    .exportShell aside { position: sticky !important; top: 24px !important; align-self: start; height: calc(100vh - 48px) !important; max-height: calc(100vh - 48px) !important; width: auto !important; padding-top: 0 !important; overflow-y: auto; }
    .exportShell article { margin-left: 0 !important; max-width: 1040px; padding-top: 0 !important; }
    button, .${styles.actions} { display: none !important; }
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
      window.alert(apiErrorMessage(e, lang === 'zh' ? '打包下载失败' : 'Failed to download bundle'))
    } finally {
      setDownloadingBundle(false)
    }
  }

  return (
    <div className={styles.page} style={themeStyle}>
      <aside className={styles.toc}>
        <div className={styles.tocHead}>{t('res.toc')}</div>
        {tocItems.map((item) => (
          <a
            key={item.id}
            href={`#${item.id}`}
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
            <CoverMeta label={lang === 'zh' ? '报告时间' : 'Updated'} value={publishedAt.toLocaleDateString()} />
          </div>
          <p className={styles.coverDeck}>
            {lang === 'zh'
              ? `本报告整合质控、降维聚类、细胞类型注释、差异表达、GO/KEGG/GSEA 富集、细胞通讯和关键亚群分析。当前分组比较为 ${comparisonSummary}；结果共识别 ${SUM.cell_types} 种主要细胞类型，汇总 ${SUM.total_degs.toLocaleString()} 条差异表达记录和 ${SUM.significant_pathways} 条通路/基因集记录${SUM.cellchat_skipped ? '，本次运行未生成 CellChat 通讯结果。' : `，并汇总 ${SUM.lr_pairs} 条配体-受体通讯记录。`}`
              : `This report combines QC, embedding and clustering, cell-type annotation, differential expression, GO/KEGG/GSEA enrichment, cell communication, and subtype analysis. The reported comparisons are ${comparisonSummary}; outputs summarize ${SUM.cell_types} cell types, ${SUM.total_degs.toLocaleString()} differential-expression records, ${SUM.significant_pathways} pathway/gene-set records${SUM.cellchat_skipped ? ', with CellChat skipped in this run.' : `, and ${SUM.lr_pairs} ligand-receptor records.`}`}
          </p>
          <div className={styles.coverByline}>
            <span>{t('res.published')} {publishedAt.toLocaleDateString()}</span>
            <span>{lang === 'zh' ? '耗时' : 'Duration'} {SUM.duration}</span>
            <span>QC {SUM.retained_pct}%</span>
            <span>by <a href="https://github.com/DYL521/" target="_blank" rel="noreferrer">yulin.deng</a></span>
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
              {lang === 'zh' ? '打包下载' : 'Download bundle'}
            </Button>
            <Button
              variant="outline"
              leading={<Printer size={14} />}
              onClick={() => window.print()}
            >
              {lang === 'zh' ? '下载 PDF' : 'Download PDF'}
            </Button>
          </div>
          {config.showCoverFigure && (
            <div className={styles.coverViz}>
              <CoverFigure />
            </div>
          )}
        </header>

        <section id="run-summary" className={`${styles.section} ${styles.summaryPanel}`}>
          <div>
            <div className={styles.sectionNum}>§ 00 · Executive Summary</div>
            <h2 className={styles.sectionH}>00 · {lang === 'zh' ? '执行摘要' : 'Executive summary'}</h2>
          </div>
          <div className={styles.runSummary}>
            <RunCard label={lang === 'zh' ? '项目' : 'Project'} value={reportName} note={lang === 'zh' ? 'scRNA-seq 自动报告' : 'Automated scRNA-seq report'} primary />
            <RunCard label={lang === 'zh' ? '输入规模' : 'Input scale'} value={`${SUM.samples ?? '—'} samples`} note={`${SUM.total_cells.toLocaleString()} cells · QC ${SUM.retained_pct}%`} />
            <RunCard label={lang === 'zh' ? '比较设计' : 'Design'} value={`${groupNames.length || '—'} groups`} note={comparisonSummary} />
            <RunCard label={lang === 'zh' ? '运行耗时' : 'Runtime'} value={SUM.duration || '—'} note={publishedAt.toLocaleDateString()} />
          </div>
          <details className={styles.timing} open>
            <summary><ChevronRight size={14} />{lang === 'zh' ? '步骤运行时间' : 'Step runtime'}</summary>
            <table className={styles.timingTable}>
              <tbody>
                {timings.map((row) => (
                  <tr key={row.step}>
                    <td className={styles.timingNum}>{String(row.step).padStart(2, '0')}</td>
                    <td>{row.name}</td>
                    <td className={styles.timingBar}><i style={{ width: `${Math.max(12, Math.min(100, ((row.duration_sec ?? 20) / maxTimingSec) * 100))}%` }} /></td>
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
          </section>
        )}

        {isOn('step2') && (
          <section id="step2" className={styles.section}>
            <div className={styles.sectionNum}>§ {sectionNum('step2')} · Step 02</div>
            <h2 className={styles.sectionH}>{sectionNum('step2')} · {t('res.step2')}</h2>
            <MethodBox
              title={lang === 'zh' ? '质控策略' : 'QC strategy'}
              desc={lang === 'zh'
                ? `基于 nFeature、nCount、线粒体比例和双细胞评分过滤低质量细胞。质控后保留 ${SUM.total_cells.toLocaleString()} 个细胞（保留率 ${SUM.retained_pct}%）。`
                : `Low-quality cells were filtered by nFeature, nCount, mitochondrial percentage, and doublet scores. ${SUM.total_cells.toLocaleString()} cells retained (${SUM.retained_pct}% retention).`}
              meta="Seurat · DoubletFinder / Scrublet · mt% filter"
            />
            <div id="step2-figures" className={styles.figureGrid2}>
              <ReportFigure src={FIGS.qcPre} alt="QC before filtering" fallback={<UMAP height={280} />} caption={lang === 'zh' ? '过滤前质控指标分布。' : 'QC metrics before filtering.'} />
              <ReportFigure src={FIGS.qcPost} alt="QC after filtering" fallback={<UMAP height={280} />} caption={lang === 'zh' ? '过滤后质控指标分布。' : 'QC metrics after filtering.'} />
              <ReportFigure src={FIGS.qcScatter} alt="QC scatter" fallback={<UMAP height={280} />} caption={lang === 'zh' ? '质控指标散点关系。' : 'QC metric scatter relationships.'} height={280} />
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
            />
            <div id="step3-figures" className={styles.figureGrid2}>
              <ReportFigure src={FIGS.variable} alt="Variable features" fallback={<UMAP height={360} />} caption={lang === 'zh' ? '高变基因选择结果。' : 'Highly variable feature selection.'} height={360} />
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
            />
            <div id="step4-figures" className={styles.figureGrid2}>
              <ReportFigure src={FIGS.batch} alt="Batch correction UMAP" fallback={<UMAP height={360} />} caption={lang === 'zh' ? 'Harmony 批次矫正后的 UMAP。' : 'Harmony-corrected UMAP.'} height={360} />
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
            />
            <div id="step5-figures" className={styles.figureGrid2}>
              <ReportFigure src={FIGS.elbow} alt="Elbow plot" fallback={<UMAP height={280} />} caption={lang === 'zh' ? 'PCA elbow plot 用于选择下游维度。' : 'PCA elbow plot for downstream dimension choice.'} height={280} />
              <ReportFigure src={FIGS.clustree} alt="Clustree" fallback={<UMAP height={280} />} caption={lang === 'zh' ? '不同 resolution 下的聚类稳定性。' : 'Cluster stability across resolutions.'} height={280} />
              <ReportFigure src={FIGS.clusters} alt="Cluster UMAP" fallback={<UMAP height={300} />} caption={lang === 'zh' ? '最终聚类 UMAP。' : 'Final clustering UMAP.'} height={300} />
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
            />
            <div className={styles.prose}>
              <p>{lang === 'zh'
                ? `FindAllMarkers (Wilcoxon, log2FC > 0.25, min.pct > 0.25) 用于识别每个簇的特征基因。marker 点图展示候选细胞类型的表达证据；最终注释需结合已知标志基因、组织背景和人工复核。`
                : 'FindAllMarkers (Wilcoxon, log2FC > 0.25, min.pct > 0.25) was used to identify cluster marker genes. Marker dot plots show expression evidence for candidate cell-type labels; final annotation should consider known markers, tissue context, and manual review.'}</p>
            </div>
            <div id="step6-figures" className={styles.figureGrid2}>
              <ReportFigure src={FIGS.proportion} alt="Cell-type proportions" fallback={<MarkerDotPlot />} caption={lang === 'zh' ? '各组细胞类型比例。' : 'Cell-type proportions by group.'} height={300} />
              <ReportFigure src={FIGS.proportionSample} alt="Cell-type proportions by sample" fallback={<MarkerDotPlot />} caption={lang === 'zh' ? '各样本细胞类型比例。' : 'Cell-type proportions by sample.'} height={300} />
              <ReportFigure src={FIGS.proportionBox} alt="Cell-type proportion boxplot" fallback={<MarkerDotPlot />} caption={lang === 'zh' ? '细胞比例组间分布。' : 'Between-group cell proportion distribution.'} height={300} />
            </div>
            <ReportFigure src={FIGS.featureMarkers} alt="Feature marker plots" fallback={<MarkerDotPlot />} caption={lang === 'zh' ? '代表性 marker 在 UMAP 上的表达分布。' : 'Representative marker expression on UMAP.'} height={360} />
            <div className={styles.figure}>
              <FigureImg src={FIGS.dotMarkers} alt="Marker dot plot" height={360} fallback={<MarkerDotPlot />} />
              <div className={styles.provenance}>{provenanceForFile(filenameFromSrc(FIGS.dotMarkers))}</div>
              <div className={styles.caption}>
                <strong>Figure 1.</strong>{' '}
                {lang === 'zh'
                  ? '每个细胞类型的 top marker 表达点图。点大小 = 表达细胞比例；颜色 = 平均表达水平。'
                  : 'Top-marker expression dot plot per cell type. Size = fraction of cells; colour = mean expression.'}
              </div>
            </div>
            <ReportFigure src={FIGS.markerHeatmap} alt="Marker heatmap" fallback={<MarkerDotPlot />} caption={lang === 'zh' ? '细胞类型 marker 热图。' : 'Cell-type marker heatmap.'} height={420} />
            <div className={styles.figure}>
              <FigureImg src={FIGS.umap} alt="Cell type UMAP" height={420} fallback={<UMAP height={420} />} />
              <div className={styles.provenance}>{provenanceForFile(filenameFromSrc(FIGS.umap))}</div>
              <div className={styles.caption}>
                <strong>Figure 2.</strong>{' '}
                {lang === 'zh'
                  ? 'UMAP 嵌入图，按注释细胞类型着色。每个点代表单个细胞。'
                  : 'UMAP embedding coloured by annotated cell type. Each dot is a single cell.'}
              </div>
            </div>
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
                      <ReportFigure key={name} src={fig(name)} alt={captionForCellChat(name, lang, primaryCellchatComparison)} fallback={<Chord height={320} />} caption={captionForCellChat(name, lang, primaryCellchatComparison)} height={340} />
                    ))}
                  </div>
                </SubSection>

                <SubSection stepId="step7" subId="diff" labelKey="res.sub.cellchat_diff">
                  <div className={styles.figureGrid2}>
                    {cellchatFigures.diff.map((name) => (
                      <ReportFigure key={name} src={fig(name)} alt={captionForCellChat(name, lang, primaryCellchatComparison)} fallback={<Chord height={320} />} caption={captionForCellChat(name, lang, primaryCellchatComparison)} height={340} />
                    ))}
                  </div>
                </SubSection>

                <SubSection stepId="step7" subId="pathway" labelKey="res.sub.cellchat_pathway">
                  <div className={styles.figureGrid2}>
                    {cellchatFigures.pathway.map((name) => (
                      <ReportFigure key={name} src={fig(name)} alt={captionForCellChat(name, lang, primaryCellchatComparison)} fallback={<Chord height={320} />} caption={captionForCellChat(name, lang, primaryCellchatComparison)} height={340} />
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
                    <ReportFigure key={name} src={fig(name)} alt={captionForCellChat(name, lang, primaryCellchatComparison)} fallback={<Chord height={360} />} caption={captionForCellChat(name, lang, primaryCellchatComparison)} height={500} wide />
                  ))}
                  {cellchatFigures.bubbleFull.map((name) => (
                    <ReportFigure key={name} src={fig(name)} alt={captionForCellChat(name, lang, primaryCellchatComparison)} fallback={<Chord height={360} />} caption={captionForCellChat(name, lang, primaryCellchatComparison)} height={560} wide />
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
                    fallback={<Volcano height={300} />}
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
                      fallback={<PathwayBars />}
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
                      fallback={<PathwayBars />}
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
                      fallback={<PathwayBars />}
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
            />

            {config.subtypes.ec !== false && (
              <SubSection stepId="step9" subId="ec" labelKey="res.sub.ec">
                <div className={styles.figureGrid2}>
                  <ReportFigure src={FIGS.ecSubtype} alt="EC subtype UMAP" fallback={<SubUmap seed={7} />} caption={lang === 'zh' ? 'EC 亚群 UMAP。' : 'EC subtype UMAP.'} height={300} />
                </div>
                <div className={styles.figureGrid2}>
                  <ReportFigure src={FIGS.ecProp} alt="EC subtype proportions" fallback={<SubUmap seed={8} />} caption={lang === 'zh' ? 'EC 亚群比例。' : 'EC subtype proportions.'} height={300} />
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
                  <ReportFigure src={FIGS.lsecSubtype} alt="LSEC subtype UMAP" fallback={<SubUmap seed={9} />} caption={lang === 'zh' ? 'LSEC 亚群 UMAP。' : 'LSEC subtype UMAP.'} height={300} />
                </div>
                <div className={styles.figureGrid2}>
                  <ReportFigure src={FIGS.lsecProp} alt="LSEC subtype proportions" fallback={<SubUmap seed={11} />} caption={lang === 'zh' ? 'LSEC 亚群比例。' : 'LSEC subtype proportions.'} height={300} />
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
                  <ReportFigure src={FIGS.macSubtype} alt="Macrophage subtype UMAP" fallback={<SubUmap seed={10} />} caption={lang === 'zh' ? 'Macrophage 亚群 UMAP。' : 'Macrophage subtype UMAP.'} height={300} />
                </div>
                <div className={styles.figureGrid2}>
                  <ReportFigure src={FIGS.macProp} alt="Macrophage subtype proportions" fallback={<SubUmap seed={12} />} caption={lang === 'zh' ? 'Macrophage 亚群比例。' : 'Macrophage subtype proportions.'} height={300} />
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

function MethodBox({ title, desc, meta }: { title: string; desc: string; meta: string }) {
  return (
    <details className={styles.method} open>
      <summary><span>{title}</span><ChevronRight size={14} /></summary>
      <div className={styles.methodBody}>
        <p>{desc}</p>
        <div className={styles.methodMeta}>{meta}</div>
      </div>
    </details>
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

function ReportFigure({ src, alt, fallback, caption, height = 320, wide = false }: {
  src: string; alt: string; fallback: React.ReactNode; caption: string; height?: number; wide?: boolean
}) {
  const { lang } = useLang()
  const [open, setOpen] = useState(false)
  const source = provenanceForFile(filenameFromSrc(src))
  const relatedTables = FIGURE_TABLES[filenameFromSrc(src)] ?? []
  return (
    <figure className={`${styles.figure} ${wide ? styles.wideFigure : ''}`}>
      <button type="button" className={styles.zoomButton} onClick={() => setOpen(true)} aria-label="Open full-size image">
        <Search size={14} />
      </button>
      <div className={wide ? styles.figureScroller : styles.figurePreview} onClick={() => setOpen(true)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') setOpen(true) }}>
        <FigureImg src={src} alt={alt} height={height} fallback={fallback} />
      </div>
      {source && <div className={styles.provenance}>{source}</div>}
      {relatedTables.length > 0 && (
        <div className={styles.provenance}>
          {lang === 'zh' ? '对应数据表 · tables/ ：' : 'Data tables · tables/ : '}
          {relatedTables.join(' , ')}
        </div>
      )}
      <figcaption className={styles.caption}>{caption}</figcaption>
      <Modal open={open} onClose={() => setOpen(false)} size="xl" title={alt}>
        <div className={styles.zoomBody}>
          <img src={src} alt={alt} />
        </div>
      </Modal>
    </figure>
  )
}

function DataTable({ projectId, filename, title, description, limit = 80 }: {
  projectId: string; filename: string; title: string; description?: string; limit?: number
}) {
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
  const { data, error, isLoading } = useSWR<ProjectTable>(
    projectId && visible ? ['/project-table', projectId, filename, limit, offset, query] : null,
    () => getProjectTable(projectId, filename, limit, offset, query)
  )
  const columns = preferredColumns(filename, data?.columns ?? [])
  const total = data?.filtered_rows ?? data?.total_rows ?? 0
  const canPrev = offset > 0
  const canNext = offset + limit < total
  return (
    <section ref={ref} className={styles.tableBlock}>
      <div className={styles.tableHead}>
        <div>
          <h3>{title}</h3>
          <div className={styles.provenance}>{provenanceForFile(filename)}</div>
          {description && <p>{description}</p>}
        </div>
        <span className={styles.tableMeta}>
          {!visible ? 'preview' : isLoading ? 'loading' : error ? 'unavailable' : `${Math.min(offset + 1, total || 0)}-${Math.min(offset + (data?.rows.length ?? 0), total)}/${total}`}
        </span>
      </div>
      {error ? (
        <div className={styles.emptyTable}>尚未生成该表格</div>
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
              placeholder="过滤基因、通路、细胞类型或比较组"
            />
            <div className={styles.tablePager}>
              <button type="button" disabled={!canPrev} onClick={() => setOffset(Math.max(0, offset - limit))}>上一页</button>
              <button type="button" disabled={!canNext} onClick={() => setOffset(offset + limit)}>下一页</button>
            </div>
          </div>
          <div className={styles.dataTableWrap}>
            <table className={styles.dataTable}>
              <thead>
                <tr>
                  {columns.map((col) => <th key={col}>{columnLabel(filename, col)}</th>)}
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
                    <td colSpan={Math.max(1, columns.length)}>加载中...</td>
                  </tr>
                )}
                {!visible && (
                  <tr>
                    <td colSpan={Math.max(1, columns.length)}>滚动到此处后加载表格预览</td>
                  </tr>
                )}
                {visible && !isLoading && data?.rows.length === 0 && (
                  <tr>
                    <td colSpan={Math.max(1, columns.length)}>没有匹配记录</td>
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
    '04': '04_integration.R',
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
