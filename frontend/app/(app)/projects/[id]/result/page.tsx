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
import { CustomizePanel, DEFAULT_REPORT_CONFIG, type ReportConfig, type AccentName } from '@/components/business/CustomizePanel'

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
import { MOCK_SUMMARY } from '@/lib/mock/results'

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
  { step: 8, name: 'EC-Mac 富集分析', duration_human: '2min', duration_sec: 126 },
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
  const subtypeConfig = { ...DEFAULT_REPORT_CONFIG.subtypes, ...(config.subtypes ?? {}) }
  const enabledSubtypeLabels = [
    subtypeConfig.ec && 'EC',
    subtypeConfig.lsec && 'LSEC',
    subtypeConfig.macrophage && 'Macrophage',
  ].filter(Boolean).join('、')
  const hasSubtypeSection = isOn('subtype') && Object.values(subtypeConfig).some(Boolean)
  const tocItems = useMemo(() => {
    const items: Array<{ id: string; label: string; num: string; depth?: 1 | 2 }> = [
      { id: 'run-summary', label: lang === 'zh' ? '执行摘要' : 'Executive summary', num: '00' },
    ]
    let n = 1
    const next = () => String(n++).padStart(2, '0')
    if (config.sections.summary !== false) items.push({ id: 'summary', label: t('res.s1'), num: next() })
    if (config.sections.atlas !== false) items.push(
      ...sectionWithChildren(next(), { id: 'atlas', label: t('res.s2') }, [
        { id: 'qc-figures', label: lang === 'zh' ? '质控与整合图' : 'QC and integration figures' },
      ]),
    )
    if (config.sections.clusters !== false) items.push(
      ...sectionWithChildren(next(), { id: 'clusters', label: t('res.s3') }, [
        { id: 'annotation-figures', label: lang === 'zh' ? '注释与组成图' : 'Annotation figures' },
        { id: 'annotation-tables', label: lang === 'zh' ? '组成统计表' : 'Composition tables' },
      ]),
    )
    if (config.sections.deg !== false) items.push(
      ...sectionWithChildren(next(), { id: 'deg', label: t('res.s4') }, [
        { id: 'deg-figures', label: lang === 'zh' ? '火山图' : 'Volcano plots' },
        { id: 'deg-tables', label: lang === 'zh' ? '差异表达表' : 'DE tables' },
      ]),
    )
    if (config.sections.pathway !== false) items.push(
      ...sectionWithChildren(next(), { id: 'pathway', label: t('res.s5') }, [
        { id: 'pathway-figures', label: lang === 'zh' ? '富集图' : 'Enrichment figures' },
        { id: 'pathway-tables', label: lang === 'zh' ? '富集结果表' : 'Enrichment tables' },
      ]),
    )
    if (config.sections.comm !== false) items.push(
      ...sectionWithChildren(next(), { id: 'comm', label: t('res.s6') }, [
        { id: 'comm-figures', label: lang === 'zh' ? '通讯网络图' : 'Communication figures' },
        { id: 'comm-tables', label: lang === 'zh' ? '通讯明细表' : 'Communication tables' },
      ]),
    )
    const subtypes = { ...DEFAULT_REPORT_CONFIG.subtypes, ...(config.subtypes ?? {}) }
    if (config.sections.subtype !== false && Object.values(subtypes).some(Boolean)) items.push(
      ...sectionWithChildren(next(), { id: 'subtype', label: t('res.s7') }, [
        { id: 'subtype-figures', label: lang === 'zh' ? '亚群图' : 'Subtype figures' },
        { id: 'subtype-tables', label: lang === 'zh' ? '亚群结果表' : 'Subtype tables' },
      ]),
    )
    if (config.sections.appendix !== false) items.push(
      { id: 'csv-results', label: lang === 'zh' ? '其它 CSV 结果表' : 'Additional CSV tables', num: next() },
      { id: 'references', label: lang === 'zh' ? '方法依据' : 'Method references', num: next() },
      { id: 'appendix', label: lang === 'zh' ? '附件下载' : 'Downloads', num: next() },
    )
    return items
  }, [config.sections, config.subtypes, lang, t])
  const sectionNum = (sectionId: string) => tocItems.find((item) => item.id === sectionId)?.num ?? ''
  const [activeSection, setActiveSection] = useState<string>(RUN_SECTION.id)

  // Load saved config last-used (if any version) — fallback default.
  useEffect(() => {
    const lsKey = `gf.report.${id}.last`
    try {
      const raw = localStorage.getItem(lsKey)
      if (raw) {
        const saved = JSON.parse(raw)
        setConfig({
          ...DEFAULT_REPORT_CONFIG,
          ...saved,
          sections: { ...DEFAULT_REPORT_CONFIG.sections, ...(saved.sections ?? {}) },
          subtypes: { ...DEFAULT_REPORT_CONFIG.subtypes, ...(saved.subtypes ?? {}) },
        })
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
  const enrichmentFigures = pickFigures(/^08_(go|kegg|gsea_go)_(EC|Macrophage)(?:_|\.png)/)
  const enrichmentTables = pickTables(/^08_(go|kegg|gsea_go)_(EC|Macrophage)(?:_|\.csv)/)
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
    '10_lsec_subtype_markers.csv',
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

        {isOn('summary') && (
          <section id="summary" className={styles.section}>
            <div className={styles.sectionNum}>§ 01 · Overview</div>
            <h2 className={styles.sectionH}>{sectionNum('summary')} · {t('res.s1')}</h2>
            <div className={styles.prose}>
              <p>
                {lang === 'zh'
                  ? `GenFlow 对本项目 scRNA-seq 数据完成端到端处理。质控后保留 ${SUM.total_cells.toLocaleString()} 个细胞（保留率 ${SUM.retained_pct}%），随后进行标准化、降维、批次校正、聚类和细胞类型注释，共得到 ${SUM.clusters} 个聚类并归入 ${SUM.cell_types} 种主要细胞类型。当前报告按 ${comparisonSummary} 展示组间结果。`
                  : `GenFlow processed this scRNA-seq project end to end. After QC, ${SUM.total_cells.toLocaleString()} cells were retained (${SUM.retained_pct}% retention), followed by normalization, dimensionality reduction, batch correction, clustering, and cell-type annotation into ${SUM.clusters} clusters and ${SUM.cell_types} major cell types. Group-level results are reported for ${comparisonSummary}.`}
              </p>
              <p>
                {lang === 'zh'
                  ? `下游分析按细胞类型与比较组组织结果，共输出 ${SUM.total_degs.toLocaleString()} 条差异表达记录，并生成 GO/KEGG ORA 与 GSEA 结果（共 ${SUM.significant_pathways} 条通路或基因集记录）。${SUM.cellchat_skipped ? '本次运行未生成 CellChat 结果。' : `CellChat 分析输出 ${SUM.lr_pairs} 条配体-受体通讯记录。`}`
                  : `Downstream analysis is organized by cell type and comparison, producing ${SUM.total_degs.toLocaleString()} DEG records and GO/KEGG ORA plus GSEA outputs (${SUM.significant_pathways} pathway or gene-set records). ${SUM.cellchat_skipped ? 'CellChat results were not generated in this run.' : `CellChat produced ${SUM.lr_pairs} ligand-receptor communication records.`}`}
              </p>
            </div>
            <div className={styles.keyStats}>
              <KeyStat value={SUM.total_cells.toLocaleString()} label={lang === 'zh' ? '细胞总数' : 'Cells'} />
              <KeyStat value={String(SUM.cell_types)} label={lang === 'zh' ? '细胞类型' : 'Cell types'} />
              <KeyStat value={String(SUM.clusters)} label={lang === 'zh' ? '聚类' : 'Clusters'} />
              <KeyStat value={SUM.total_degs.toLocaleString()} label={lang === 'zh' ? '差异基因' : 'DEGs'} />
              <KeyStat value={String(SUM.significant_pathways)} label={lang === 'zh' ? '富集通路' : 'Pathways'} />
              <KeyStat value={SUM.cellchat_skipped ? '—' : String(SUM.lr_pairs)} label={lang === 'zh' ? 'LR 通讯对' : 'LR pairs'} />
            </div>
            {SUM.top_types.length > 0 && (
              <div className={styles.badges}>
                {SUM.top_types.map((type) => <span key={type} className={styles.badge}>{type}</span>)}
              </div>
            )}
            <ul className={styles.findings}>
              <li className={styles.findingItem}>
                <span className={styles.findingDot} />
                <span>{lang === 'zh' ? `质控后数据规模为 ${SUM.total_cells.toLocaleString()} 个细胞；样本层面的组间推断仍应结合每组样本数、批次结构和协变量共同评估。` : `${SUM.total_cells.toLocaleString()} cells passed QC; group-level inference should still be evaluated against sample counts, batch structure, and covariates.`}</span>
              </li>
              <li className={styles.findingItem}>
                <span className={styles.findingDot} />
                <span>{lang === 'zh' ? '差异表达和富集结果按细胞类型及比较组分别呈现；结论应结合火山图、调整后 p 值、效应量和通路表共同判读。' : 'DE and enrichment outputs are organized by cell type and comparison; interpretation should combine volcano plots, adjusted p values, effect sizes, and pathway tables.'}</span>
              </li>
              <li className={styles.findingItem}>
                <span className={styles.findingDot} />
                <span>{lang === 'zh' ? '细胞通讯结果用于提出候选配体-受体轴，后续仍需结合表达验证、空间定位或实验验证。' : 'Cell communication results nominate candidate ligand-receptor axes and should be followed by expression, spatial, or experimental validation.'}</span>
              </li>
            </ul>
          </section>
        )}

        {isOn('atlas') && (
          <section id="atlas" className={styles.section}>
            <div className={styles.sectionNum}>§ 02 · QC & Processing</div>
            <h2 className={styles.sectionH}>{sectionNum('atlas')} · {t('res.s2')}</h2>
            <MethodBox
              title={lang === 'zh' ? '方法与参数' : 'Method and parameters'}
              desc={lang === 'zh'
                ? `使用 Seurat 进行质量控制、SCTransform 标准化与 Harmony 批次矫正。质控后保留 ${SUM.total_cells.toLocaleString()} 个细胞，进入降维、聚类和注释流程。`
                : `Seurat QC, SCTransform normalization, and Harmony correction were used before dimensionality reduction, clustering, and annotation.`}
              meta="Seurat · SCTransform · Harmony"
            />
            <div className={styles.prose}>
              <p>{lang === 'zh'
                ? `基于标准化与批次校正后的低维表示，当前项目识别出 ${SUM.cell_types} 种主要细胞类型。UMAP 用于展示整体细胞状态结构、批次混合情况和注释标签的空间分布。`
                : `Based on normalized and batch-corrected low-dimensional embeddings, this project resolves ${SUM.cell_types} major cell types. UMAP panels summarize global cell-state structure, batch mixing, and annotation labels.`}</p>
            </div>
            <div id="qc-figures" className={styles.figureGrid2}>
              <ReportFigure src={FIGS.qcPre} alt="QC before filtering" fallback={<UMAP height={280} />} caption={lang === 'zh' ? '过滤前质控指标分布。' : 'QC metrics before filtering.'} />
              <ReportFigure src={FIGS.qcPost} alt="QC after filtering" fallback={<UMAP height={280} />} caption={lang === 'zh' ? '过滤后质控指标分布。' : 'QC metrics after filtering.'} />
            </div>
            <ReportFigure src={FIGS.batch} alt="Batch correction UMAP" fallback={<UMAP height={360} />} caption={lang === 'zh' ? 'Harmony 批次矫正后的 UMAP。' : 'Harmony-corrected UMAP.'} height={360} />
            <div id="annotation-figures" className={styles.figureGrid2}>
              <ReportFigure src={FIGS.qcScatter} alt="QC scatter" fallback={<UMAP height={280} />} caption={lang === 'zh' ? '质控指标散点关系。' : 'QC metric scatter relationships.'} height={280} />
              <ReportFigure src={FIGS.variable} alt="Variable features" fallback={<UMAP height={280} />} caption={lang === 'zh' ? '高变基因选择结果。' : 'Highly variable feature selection.'} height={280} />
              <ReportFigure src={FIGS.elbow} alt="Elbow plot" fallback={<UMAP height={280} />} caption={lang === 'zh' ? 'PCA elbow plot 用于选择下游维度。' : 'PCA elbow plot for downstream dimension choice.'} height={280} />
              <ReportFigure src={FIGS.clustree} alt="Clustree" fallback={<UMAP height={280} />} caption={lang === 'zh' ? '不同 resolution 下的聚类稳定性。' : 'Cluster stability across resolutions.'} height={280} />
            </div>
            <div className={styles.figure}>
              <FigureImg src={FIGS.umap} alt="Cell type UMAP" height={420}
                fallback={<UMAP height={420} />} />
              <div className={styles.provenance}>{provenanceForFile(filenameFromSrc(FIGS.umap))}</div>
              <div className={styles.caption}>
                <strong>Figure 1.</strong>{' '}
                {lang === 'zh'
                  ? 'UMAP 嵌入图，按注释细胞类型着色。每个点代表单个细胞。'
                  : 'UMAP embedding coloured by annotated cell type. Each dot is a single cell.'}
              </div>
            </div>
          </section>
        )}

        {isOn('clusters') && (
          <section id="clusters" className={styles.section}>
            <div className={styles.sectionNum}>§ 03 · Cell-type Annotation</div>
            <h2 className={styles.sectionH}>{sectionNum('clusters')} · {t('res.s3')}</h2>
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
            <div className={styles.figureGrid2}>
              <ReportFigure src={FIGS.clusters} alt="Cluster UMAP" fallback={<UMAP height={300} />} caption={lang === 'zh' ? '最终聚类 UMAP。' : 'Final clustering UMAP.'} height={300} />
              <ReportFigure src={FIGS.proportion} alt="Cell-type proportions" fallback={<MarkerDotPlot />} caption={lang === 'zh' ? '各组细胞类型比例。' : 'Cell-type proportions by group.'} height={300} />
              <ReportFigure src={FIGS.proportionSample} alt="Cell-type proportions by sample" fallback={<MarkerDotPlot />} caption={lang === 'zh' ? '各样本细胞类型比例。' : 'Cell-type proportions by sample.'} height={300} />
              <ReportFigure src={FIGS.proportionBox} alt="Cell-type proportion boxplot" fallback={<MarkerDotPlot />} caption={lang === 'zh' ? '细胞比例组间分布。' : 'Between-group cell proportion distribution.'} height={300} />
            </div>
            <ReportFigure
              src={FIGS.featureMarkers}
              alt="Feature marker plots"
              fallback={<MarkerDotPlot />}
              caption={lang === 'zh' ? '代表性 marker 在 UMAP 上的表达分布。' : 'Representative marker expression on UMAP.'}
              height={360}
            />
            <div className={styles.figure}>
              <FigureImg src={FIGS.dotMarkers} alt="Marker dot plot" height={360}
                fallback={<MarkerDotPlot />} />
              <div className={styles.provenance}>{provenanceForFile(filenameFromSrc(FIGS.dotMarkers))}</div>
              <div className={styles.caption}>
                <strong>Figure 2.</strong>{' '}
                {lang === 'zh'
                  ? '每个细胞类型的 top marker 表达点图。点大小 = 表达细胞比例；颜色 = 平均表达水平。'
                : 'Top-marker expression dot plot per cell type. Size = fraction of cells; colour = mean expression.'}
              </div>
            </div>
            <ReportFigure
              src={FIGS.markerHeatmap}
              alt="Marker heatmap"
              fallback={<MarkerDotPlot />}
              caption={lang === 'zh' ? '细胞类型 marker 热图。' : 'Cell-type marker heatmap.'}
              height={420}
            />
            <div id="annotation-tables" className={styles.tableGrid}>
              <DataTable
                projectId={id}
                filename="06_celltype_proportion.csv"
                title={lang === 'zh' ? '细胞类型比例表' : 'Cell-type proportions'}
                description={lang === 'zh' ? '按实验组汇总的主要细胞类型数量与比例。' : 'Cell-type counts and fractions summarized by group.'}
                limit={config.tablePageSize}
              />
              <DataTable
                projectId={id}
                filename="06_proportion_test.csv"
                title={lang === 'zh' ? '细胞比例差异检验' : 'Cell proportion test'}
                description={lang === 'zh' ? 'propeller 组间细胞比例检验结果。' : 'Between-group cell proportion test from propeller.'}
                limit={config.tablePageSize}
              />
            </div>
          </section>
        )}

        {isOn('deg') && (
          <section id="deg" className={styles.section}>
            <div className={styles.sectionNum}>§ 04 · Differential Expression</div>
            <h2 className={styles.sectionH}>{sectionNum('deg')} · {t('res.s4')}</h2>
            <MethodBox
              title={lang === 'zh' ? '统计策略' : 'Statistical strategy'}
              desc={lang === 'zh'
                ? '优先采用样本级 pseudobulk 差异分析，避免把细胞数误当作生物学重复；缺少分组或样本数不足时回退到可解释的细胞级检验。'
                : 'Sample-level pseudobulk testing is preferred to avoid treating cells as biological replicates; guarded fallbacks keep incomplete runs readable.'}
              meta="pseudobulk · edgeR QL · Wilcoxon fallback · BH adjusted p"
            />
            <div className={styles.prose}>
              <p>{lang === 'zh'
                ? '差异表达分析以样本为单位进行聚合建模；当样本数不满足 pseudobulk 设计要求时，流水线回退到逐细胞 Wilcoxon 检验。火山图展示各比较中的效应量与显著性，表格保留完整统计列，便于复核阈值与排序。'
                : 'Differential expression is modeled at sample level when possible, with a cell-level Wilcoxon fallback when the design is underpowered. Volcano plots show effect size and significance; tables retain the generated statistical columns for review.'}</p>
            </div>
            <div id="deg-figures" className={styles.figureGrid2}>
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
            <div id="deg-tables" className={styles.tableGrid}>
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
          </section>
        )}

        {isOn('pathway') && (
          <section id="pathway" className={styles.section}>
            <div className={styles.sectionNum}>§ 05 · Pathway Enrichment</div>
            <h2 className={styles.sectionH}>{sectionNum('pathway')} · {t('res.s5')}</h2>
            <div className={styles.prose}>
              <p>{lang === 'zh'
                ? '富集分析分别报告 ORA 与 GSEA 结果。ORA 基于显著差异基因集合检验 GO Biological Process 与 KEGG 通路富集；GSEA 使用按统计量排序的全基因列表，降低固定阈值对结论的影响。'
                : 'Enrichment analysis reports both ORA and GSEA outputs. ORA tests GO Biological Process and KEGG enrichment among significant DEGs; GSEA uses ranked gene lists to reduce dependence on a fixed DEG threshold.'}</p>
            </div>
            <div id="pathway-figures" className={styles.figureGrid2}>
              {(enrichmentFigures.length ? enrichmentFigures : [
                '08_go_EC.png', '08_kegg_EC.png', '08_gsea_go_EC.png',
                '08_go_Macrophage.png', '08_kegg_Macrophage.png', '08_gsea_go_Macrophage.png',
              ]).map((name) => (
                <ReportFigure
                  key={name}
                  src={fig(name)}
                  alt={captionForFigure(name, lang)}
                  fallback={<PathwayBars />}
                  caption={captionForFigure(name, lang)}
                  height={name.includes('gsea') ? 360 : 320}
                />
              ))}
            </div>
            <div id="pathway-tables" className={styles.tableGrid}>
              {enrichmentTables.map((name) => (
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
          </section>
        )}

        {isOn('comm') && (
          <section id="comm" className={styles.section}>
            <div className={styles.sectionNum}>§ 06 · Cell-Cell Communication</div>
            <h2 className={styles.sectionH}>{sectionNum('comm')} · {t('res.s6')}</h2>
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
                <div id="comm-figures" className={styles.figureGrid2}>
                  {cellchatFigures.compare.map((name) => (
                    <ReportFigure key={name} src={fig(name)} alt={captionForCellChat(name, lang, primaryCellchatComparison)} fallback={<Chord height={320} />} caption={captionForCellChat(name, lang, primaryCellchatComparison)} height={340} />
                  ))}
                  {cellchatFigures.diff.map((name) => (
                    <ReportFigure key={name} src={fig(name)} alt={captionForCellChat(name, lang, primaryCellchatComparison)} fallback={<Chord height={320} />} caption={captionForCellChat(name, lang, primaryCellchatComparison)} height={340} />
                  ))}
                  {cellchatFigures.pathway.map((name) => (
                    <ReportFigure key={name} src={fig(name)} alt={captionForCellChat(name, lang, primaryCellchatComparison)} fallback={<Chord height={320} />} caption={captionForCellChat(name, lang, primaryCellchatComparison)} height={340} />
                  ))}
                </div>
                {cellchatFigures.bubble.map((name) => (
                  <ReportFigure key={name} src={fig(name)} alt={captionForCellChat(name, lang, primaryCellchatComparison)} fallback={<Chord height={360} />} caption={captionForCellChat(name, lang, primaryCellchatComparison)} height={500} wide />
                ))}
                {cellchatFigures.bubbleFull.map((name) => (
                  <ReportFigure key={name} src={fig(name)} alt={captionForCellChat(name, lang, primaryCellchatComparison)} fallback={<Chord height={360} />} caption={captionForCellChat(name, lang, primaryCellchatComparison)} height={560} wide />
                ))}
                <div id="comm-tables" className={styles.tableGrid}>
                  <DataTable
                    projectId={id}
                    filename="07_cellchat_lr_pairs.csv"
                    title={lang === 'zh' ? '配体-受体通讯明细' : 'Ligand-receptor communication table'}
                    description={lang === 'zh' ? '按 source、target、ligand、receptor、prob、pval 展示前 80 行。' : 'First 80 rows with source, target, ligand, receptor, probability, and p value.'}
                    limit={config.tablePageSize}
                  />
                  <DataTable
                    projectId={id}
                    filename="07_cellchat_pathways.csv"
                    title={lang === 'zh' ? 'CellChat 显著通路汇总' : 'CellChat pathway summary'}
                    limit={config.tablePageSize}
                  />
                </div>
              </>
            )}
          </section>
        )}

        {hasSubtypeSection && (
          <section id="subtype" className={styles.section}>
            <div className={styles.sectionNum}>§ {sectionNum('subtype')} · Subtypes</div>
            <h2 className={styles.sectionH}>{sectionNum('subtype')} · {t('res.s7')}</h2>
            <div className={styles.prose}>
              <p>{lang === 'zh'
                ? `${enabledSubtypeLabels} 细胞进行二次聚类和 marker 复核。亚群命名基于当前 marker 表达模式，应结合既往标志基因和外部验证谨慎解释。`
                : `${enabledSubtypeLabels} compartments were re-clustered and reviewed with subtype markers. Subtype labels are based on the current marker patterns and should be interpreted with known markers and external validation.`}</p>
            </div>
            <div id="subtype-figures" className={styles.figureGrid2}>
              {subtypeConfig.ec && <ReportFigure src={FIGS.ecSubtype} alt="EC subtype UMAP" fallback={<SubUmap seed={7} />} caption={lang === 'zh' ? 'EC 亚群 UMAP。' : 'EC subtype UMAP.'} height={300} />}
              {subtypeConfig.ec && <ReportFigure src={FIGS.ecProp} alt="EC subtype proportions" fallback={<SubUmap seed={8} />} caption={lang === 'zh' ? 'EC 亚群比例。' : 'EC subtype proportions.'} height={300} />}
              {subtypeConfig.lsec && <ReportFigure src={FIGS.lsecSubtype} alt="LSEC subtype UMAP" fallback={<SubUmap seed={9} />} caption={lang === 'zh' ? 'LSEC 亚群 UMAP。' : 'LSEC subtype UMAP.'} height={300} />}
              {subtypeConfig.lsec && <ReportFigure src={FIGS.lsecProp} alt="LSEC subtype proportions" fallback={<SubUmap seed={11} />} caption={lang === 'zh' ? 'LSEC 亚群比例。' : 'LSEC subtype proportions.'} height={300} />}
              {subtypeConfig.macrophage && <ReportFigure src={FIGS.macSubtype} alt="Macrophage subtype UMAP" fallback={<SubUmap seed={10} />} caption={lang === 'zh' ? 'Macrophage 亚群 UMAP。' : 'Macrophage subtype UMAP.'} height={300} />}
              {subtypeConfig.macrophage && <ReportFigure src={FIGS.macProp} alt="Macrophage subtype proportions" fallback={<SubUmap seed={12} />} caption={lang === 'zh' ? 'Macrophage 亚群比例。' : 'Macrophage subtype proportions.'} height={300} />}
            </div>
            <div id="subtype-tables" className={styles.tableGrid}>
              {subtypeConfig.ec && <DataTable projectId={id} filename="09_ec_proportion.csv" title={lang === 'zh' ? 'EC 亚群比例表' : 'EC subtype proportions'} limit={config.tablePageSize} />}
              {subtypeConfig.ec && <DataTable projectId={id} filename="09_ec_subtype_markers.csv" title={lang === 'zh' ? 'EC 亚群 Top Marker' : 'EC subtype top markers'} limit={config.tablePageSize} />}
              {subtypeConfig.lsec && <DataTable projectId={id} filename="10_lsec_subtype_markers.csv" title={lang === 'zh' ? 'LSEC 亚群 Top Marker' : 'LSEC subtype top markers'} limit={config.tablePageSize} />}
              {subtypeConfig.macrophage && <DataTable projectId={id} filename="11_mac_polarization.csv" title={lang === 'zh' ? 'Macrophage 极化评分' : 'Macrophage polarization'} limit={config.tablePageSize} />}
              {subtypeConfig.macrophage && <DataTable projectId={id} filename="11_mac_subtype_markers.csv" title={lang === 'zh' ? 'Macrophage 亚群 Top Marker' : 'Macrophage subtype top markers'} limit={config.tablePageSize} />}
            </div>
          </section>
        )}

        {isOn('appendix') && appendixTables.length > 0 && (
          <section id="csv-results" className={styles.section}>
            <div className={styles.sectionNum}>Data · CSV Tables</div>
            <h2 className={styles.sectionH}>{sectionNum('csv-results')} · {lang === 'zh' ? '其它 CSV 结果表' : 'Additional CSV result tables'}</h2>
            <div className={styles.prose}>
              <p>{lang === 'zh' ? '以下为未在前文图表章节展开的流水线 CSV 结果。页面提供预览、过滤和分页；完整文件会包含在打包下载中。' : 'These CSV outputs were not expanded in the main analysis sections. The page provides preview, filtering, and pagination; full files are included in the result bundle.'}</p>
            </div>
            <div className={styles.tableGrid}>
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

        {isOn('appendix') && (
          <section id="references" className={styles.section}>
            <div className={styles.sectionNum}>Methods · References</div>
            <h2 className={styles.sectionH}>{sectionNum('references')} · {lang === 'zh' ? '方法依据与解读边界' : 'Method references and interpretation limits'}</h2>
            <div className={styles.prose}>
              <p>{lang === 'zh'
                ? '本报告采用单细胞转录组常见分析框架组织结果：质控与归一化、降维聚类、细胞类型注释、样本层面差异表达、通路富集和配体-受体通讯推断。统计显著性、效应量、样本重复和生物学背景应共同用于解释结果。'
                : 'This report follows common scRNA-seq analysis practice: QC and normalization, embedding and clustering, cell-type annotation, sample-aware differential expression, pathway enrichment, and ligand-receptor communication inference. Statistical significance, effect size, biological replication, and context should be interpreted together.'}</p>
            </div>
            <ul className={styles.referenceList}>
              <li>Amezquita et al. 2020. Orchestrating single-cell analysis with Bioconductor.</li>
              <li>Hao et al. 2024. Dictionary learning for integrative, multimodal and scalable single-cell analysis.</li>
              <li>Yu et al. 2012. clusterProfiler: an R package for comparing biological themes among gene clusters.</li>
              <li>Jin et al. 2021. Inference and analysis of cell-cell communication using CellChat.</li>
            </ul>
          </section>
        )}

        {isOn('appendix') && (
          <section id="appendix" className={styles.section}>
            <div className={styles.sectionNum}>Appendix · Reproducibility</div>
            <h2 className={styles.sectionH}>{sectionNum('appendix')} · {lang === 'zh' ? '附件下载' : 'Downloads'}</h2>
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

function sectionWithChildren(
  num: string,
  parent: { id: string; label: string },
  children: Array<{ id: string; label: string }>
) {
  return [
    { ...parent, num },
    ...children.map((child, i) => ({ ...child, num: `${num}.${i + 1}`, depth: 2 as const })),
  ]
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

function ReportFigure({ src, alt, fallback, caption, height = 320, wide = false }: {
  src: string; alt: string; fallback: React.ReactNode; caption: string; height?: number; wide?: boolean
}) {
  const [open, setOpen] = useState(false)
  const source = provenanceForFile(filenameFromSrc(src))
  return (
    <figure className={`${styles.figure} ${wide ? styles.wideFigure : ''}`}>
      <button type="button" className={styles.zoomButton} onClick={() => setOpen(true)} aria-label="Open full-size image">
        <Search size={14} />
      </button>
      <div className={wide ? styles.figureScroller : styles.figurePreview} onClick={() => setOpen(true)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') setOpen(true) }}>
        <FigureImg src={src} alt={alt} height={height} fallback={fallback} />
      </div>
      {source && <div className={styles.provenance}>{source}</div>}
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
