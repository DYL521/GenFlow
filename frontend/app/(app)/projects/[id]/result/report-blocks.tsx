'use client'
// Building blocks of the result page: stat cards, method boxes, figures, data tables.
import { createContext, useContext, useEffect, useRef, useState } from 'react'
import useSWR from 'swr'
import { Columns2, ChevronLeft, ChevronRight, Maximize2 } from 'lucide-react'
import { ResultImage as FigureImg } from '@/components/business/ResultImage'
import { AssetDownload } from '@/components/business/AssetDownload'
import { Button } from '@/components/primitives/Button'
import { Modal } from '@/components/primitives/Modal'
import { useLang } from '@/lib/i18n'
import { assetUrl, getProjectTable, type ProjectTable } from '@/lib/api'
import { PIPELINE, formatValue } from '@/lib/pipeline-steps'
import { PARAM_MAP } from '@/lib/step-catalog'
import { InlineChart, ChartToggle } from '@/components/business/ReportChart'
import { chartForFigure, type ChartOverride } from '@/lib/report-charts'
import { tableScope, preferredColumns, columnLabel, filenameFromSrc, provenanceForFile, formatCell } from './report-format'
import { FigureComparison, comparisonSet, type Comparison, type Plate } from './FigureComparison'
import { useFigureZoom } from './useFigureZoom'
import styles from './styles.module.css'

// Provides the project id to ReportFigure (deeply nested) without threading it
// through every call site, so figures can fetch their backing CSV for the
// interactive chart view.
export const ProjectIdContext = createContext<string>('')
// Per-figure chart overrides live on the report config, so edits travel with
// the download and persist to the cloud alongside the rest of report settings.
export const ChartCfgContext = createContext<{ overrides: Record<string, ChartOverride>; setOverride: (file: string, o: ChartOverride) => void; palette: string[] } | null>(null)

// Summary fields remain unavailable until returned by the pipeline.
export type RealSummary = {
  project_name?: string
  updated_at?: string
  total_cells?: number | null
  input_cells?: number | null
  qc_cells?: number | null
  deg_cell_types?: string[]
  reviewed_cells?: number | null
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
  warnings?: AnalysisWarning[]
  gene_harmonization?: { harmonized?: boolean; n_symbols_remapped?: number; n_genes_common?: number; gene_overlap_pct?: number } | null
}
export type AnalysisWarning = { code: string; step: number; severity: 'high' | 'medium' | 'info' | string; title: string; message: string; samples?: string[] }
export type StepTiming = { step: number; name: string; duration_sec?: number | null; duration_human?: string }
export type StepParamEntry = { step: number; name: string; params: Record<string, unknown>; source?: 'audit' | 'unavailable' }
export type Artifact = { step: number; step_name: string; key: string; filename: string; size_bytes: number; file_type: string }

// Section numbering + translations for SubSection, provided once by the page.
// SubSection used to be declared inside ResultPage, which made it a new
// component type on every render and remounted every subsection (resetting
// table search / paging and open figure dialogs) whenever the page re-rendered.
export const ReportNavContext = createContext<{ sectionNum: (id: string) => string; t: (key: string) => string }>({
  sectionNum: () => '',
  t: (key) => key,
})

export function SubSection({ stepId, subId, labelKey, children }: {
  stepId: string
  subId: string
  labelKey: string
  children: React.ReactNode
}) {
  const { sectionNum, t } = useContext(ReportNavContext)
  return (
    <div id={`${stepId}-${subId}`} className={styles.subsection}>
      <h3 className={styles.subsectionH}>{sectionNum(`${stepId}-${subId}`)} · {t(labelKey)}</h3>
      {children}
    </div>
  )
}

export function KeyStat({ value, label }: { value: string; label: string }) {
  return (
    <div className={styles.keyStat}>
      <div className={styles.keyStatVal}>{value}</div>
      <div className={styles.keyStatLabel}>{label}</div>
    </div>
  )
}

export function RunCard({ label, value, note, primary = false }: { label: string; value: string; note: string; primary?: boolean }) {
  return (
    <div className={`${styles.runCard} ${primary ? styles.runCardPrimary : ''}`}>
      <div className={styles.runLabel}>{label}</div>
      <div className={styles.runValue}>{value}</div>
      <div className={styles.runNote}>{note}</div>
    </div>
  )
}

export function CoverMeta({ label, value }: { label: string; value: string }) {
  return (
    <div className={styles.coverMeta}>
      <div className={styles.coverMetaLabel}>{label}</div>
      <div className={styles.coverMetaValue}>{value}</div>
    </div>
  )
}

export function MethodBox({ title, desc, meta, params }: { title: string; desc: string; meta: string; params?: React.ReactNode }) {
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

// Only display recorded values; editor defaults must never fill gaps in an audit.
export function StepParams({ step, summary, lang }: { step: number; summary?: RealSummary; lang: 'zh' | 'en' }) {
  const entry = summary?.step_params?.find((s) => s.step === step)
  const def = PIPELINE.find((s) => s.num === step)
  if (!entry || entry.source !== 'audit' || Object.keys(entry.params).length === 0) {
    return <p className={styles.paramSource}>{lang === 'zh' ? '未记录运行参数，无法核验。' : 'Run parameters were not recorded and cannot be verified.'}</p>
  }
  const mapping = PARAM_MAP[`step${step}`] ?? {}
  const rows = Object.entries(entry.params).map(([key, value]) => {
    const field = def?.params.find((p) => mapping[p.id] === key)
    const text = value === null ? '—' : field ? formatValue(field, value, lang)
      : typeof value === 'boolean' ? (lang === 'zh' ? (value ? '开启' : '关闭') : (value ? 'On' : 'Off'))
      : Array.isArray(value) ? value.join(', ') : typeof value === 'object' ? JSON.stringify(value) : String(value)
    return { key, label: field?.label[lang] ?? key, text }
  })
  return (
    <div className={styles.paramAudit}>
      <p className={styles.paramSource}>{lang === 'zh' ? '参数来源：运行审计记录（仅展示已记录值）' : 'Source: run audit (recorded values only)'}</p>
      <dl className={styles.paramList}>{rows.map((row) => (
        <div key={row.key}><dt>{row.label}</dt><dd>{row.text}</dd></div>
      ))}</dl>
    </div>
  )
}

// Which data table(s) in the downloaded `tables/` folder back each figure.
// Keyed by figure PNG basename. Lets the report state, under every figure,
// exactly which CSV holds its underlying numbers — figures and tables don't
// share a 1:1 filename (e.g. three marker figures all come from one table).
export const FIGURE_TABLES: Record<string, string[]> = {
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

// Resolve only mounted, visible PNG controls in the chapter's current filter order.
// Keep authenticated URLs out of extra HTML attributes and offline snapshots.
const plates = new WeakMap<HTMLButtonElement, Plate>()

export function adjacentFigure(index: number, direction: -1 | 1, count: number) {
  return count <= 1 ? 0 : (index + direction + count) % count
}

export function figureSwipe(dx: number, dy: number, width: number) {
  if (Math.abs(dx) < Math.min(84, Math.max(48, width * 0.16)) || Math.abs(dx) < Math.abs(dy) * 2) return 0
  return dx < 0 ? 1 : -1
}

function FigureReader({ items, start, close }: { items: Plate[]; start: number; close: () => void }) {
  const zh = useLang().lang === 'zh'
  const [index, setIndex] = useState(start)
  const { region, scale, selectScale } = useFigureZoom(index)
  const { src, alt, caption } = items[index]
  const touch = useRef<{ x: number; y: number } | null>(null)
  const canSwipe = items.length > 1 && scale === 'fit'
  const cancelSwipe = () => { touch.current = null }
  const [copied, setCopied] = useState<{ index: number; ok: boolean }>()
  const copyCaption = async () => {
    try {
      await navigator.clipboard.writeText(caption)
      setCopied({ index, ok: true })
    } catch { setCopied({ index, ok: false }) }
  }
  const move = (delta: -1 | 1) => {
    setIndex(i => adjacentFigure(i, delta, items.length))
    setCopied(undefined)
  }
  return (
    <Modal open mobileFullscreen onClose={close} size="xl" title={<span aria-live="polite">{alt}</span>}>
      <div className={styles.readerLayout}>
        <div className={styles.readerBar}>
          {items.length > 1 && (
            <div className={styles.readerNav} role="group" aria-label={zh ? '本节图件' : 'Figures in section'}>
              <button type="button" onClick={() => move(-1)} aria-label={zh ? '上一张' : 'Previous figure'}><ChevronLeft size={18} /></button>
              <span aria-live="polite">{index + 1} / {items.length}</span>
              <button type="button" onClick={() => move(1)} aria-label={zh ? '下一张' : 'Next figure'}><ChevronRight size={18} /></button>
            </div>
          )}
          <div className={styles.zoomTools} role="group" aria-label={zh ? '图件缩放' : 'Figure zoom'}>
            {(['fit', 'native', 1.5, 2] as const).map(mode => (
              <button type="button" key={mode} aria-pressed={scale === mode}
                title={typeof mode === 'number' ? (zh ? `按窗口宽度的 ${mode * 100}% 显示` : `${mode * 100}% of viewer width`) : undefined}
                onClick={() => selectScale(mode)}>
                {mode === 'fit' ? (zh ? '适应窗口' : 'Fit') : mode === 'native' ? (zh ? '原始尺寸' : 'Actual size') : mode * 100 + '%'}
              </button>
            ))}
          </div>
        </div>
        <div key={index} ref={region} className={styles.zoomBody} data-actual-size={scale === 'native'} data-fit={scale === 'fit'}
          tabIndex={0} role="region" aria-label={alt}
          data-swipe={canSwipe}
          onTouchStart={event => {
            const point = event.touches[0]
            touch.current = canSwipe && event.touches.length === 1
                && event.currentTarget.querySelector('img')?.naturalWidth
              ? { x: point.clientX, y: point.clientY } : null
          }}
          onTouchCancel={cancelSwipe}
          onTouchMove={event => { if (event.touches.length !== 1) cancelSwipe() }}
          onTouchEnd={event => {
            const start = touch.current
            cancelSwipe()
            if (!start || !canSwipe || event.touches.length || event.changedTouches.length !== 1) return
            const point = event.changedTouches[0]
            const direction = figureSwipe(point.clientX - start.x, point.clientY - start.y, event.currentTarget.clientWidth)
            if (direction) move(direction)
          }}>
          <div style={{ width: typeof scale === 'number' ? scale * 100 + '%' : '100%' }}>
            <FigureImg src={src} alt={alt} natural actualSize={scale === 'native'} eager />
          </div>
        </div>
        <div className={styles.gestureHint}>
          {typeof scale === 'number' && <strong>{Math.round(scale * 100)}% · </strong>}
          {scale !== 'fit' ? (zh ? '拖动查看细节' : 'Drag to pan')
            : canSwipe ? (zh ? '双指缩放 · 左右滑动翻图' : 'Pinch to zoom · Swipe to browse')
            : (zh ? '双指缩放' : 'Pinch to zoom')}
        </div>
        <div className={styles.readerNotes}>
          <p className={styles.caption}>{caption}</p>
          <div className={styles.readerFooter}>
            <div className={styles.provenance}>{filenameFromSrc(src)}</div>
            <div className={styles.zoomTools}>
              <button type="button" onClick={copyCaption} aria-live="polite">{copied?.index === index && copied.ok ? (zh ? '已复制图注' : 'Caption copied') : (zh ? '复制图注' : 'Copy caption')}</button>
              <AssetDownload key={src} src={src} filename={filenameFromSrc(src)}>{zh ? '下载原图' : 'Download original'}</AssetDownload>
            </div>
          </div>
          {copied?.index === index && !copied.ok && <p role="alert">{zh ? '无法复制，请手动选择上方图注。' : 'Copy failed. Select the caption above to copy it manually.'}</p>}
        </div>
      </div>
    </Modal>
  )
}

export function ReportFigure({ src, alt, caption, height = 320, wide = false }: {
  src: string; alt: string; caption: string; height?: number; wide?: boolean
}) {
  const { lang } = useLang()
  const projectId = useContext(ProjectIdContext)
  const chartCfg = useContext(ChartCfgContext)
  const trigger = useRef<HTMLButtonElement>(null)
  const [comparison, setComparison] = useState<Comparison | null>(null)
  const [gallery, setGallery] = useState<{ items: Plate[]; index: number } | null>(null)
  const [view, setView] = useState<'png' | 'chart'>('png')
  const compare = () => {
    const button = trigger.current
    if (!button) return
    const collect = (root: Element | null) => Array.from(root?.querySelectorAll<HTMLButtonElement>('button[data-plate]') ?? [])
      .filter(el => el.getClientRects().length && plates.has(el)).map(el => plates.get(el)!)
    setComparison(comparisonSet({ src, alt, caption }, collect(button.closest('section[id]')), collect(button.closest('article'))))
  }
  const browse = () => {
    const button = trigger.current
    if (!button) return
    button.focus({ preventScroll: true })
    const section = button.closest('section[id]') ?? button.closest('figure')
    const buttons = Array.from(section?.querySelectorAll<HTMLButtonElement>('button[data-plate]') ?? [])
      .filter(el => el.getClientRects().length && plates.has(el))
    const index = buttons.indexOf(button)
    if (index >= 0) setGallery({ items: buttons.map(el => plates.get(el)!), index })
  }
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
        <div className={styles.figureFrame}>
          <div
            className={wide ? styles.figureScroller : styles.figurePreview}
            onClick={e => {
              if (e.target instanceof HTMLImageElement) browse()
            }}
          >
            <FigureImg src={src} alt={alt} height={height} natural />
          </div>
        </div>
      )}
      <figcaption className={styles.caption}>{caption}</figcaption>
      <div className={styles.figureActions}>
        {view === 'png' && (
          <button type="button" className={styles.zoomButton} onClick={browse} data-plate=""
            ref={el => {
              trigger.current = el
              if (el) plates.set(el, { src, alt, caption })
            }}
            aria-haspopup="dialog" aria-label={lang === 'zh' ? `查看大图：${alt}` : `Open full-size: ${alt}`}>
            <Maximize2 size={16} aria-hidden />{lang === 'zh' ? '查看大图' : 'Open full-size'}
          </button>
        )}
        {view === 'png' && <button type="button" data-chart-ui className={styles.compareButton}
          aria-haspopup="dialog" onClick={compare}>
          <Columns2 size={16} aria-hidden />{lang === 'zh' ? '对比图件' : 'Compare'}
        </button>}
        {(source || relatedTables.length > 0) && <details className={styles.figureSources}>
          <summary>{lang === 'zh' ? '图件来源与关联数据' : 'Figure source & related data'}</summary>
          {source && <div className={styles.provenance}>{source}</div>}
          {relatedTables.length > 0 && <div className={styles.provenance}>{relatedTables.join(' · ')}</div>}
        </details>}
      </div>
      {comparison && <FigureComparison {...comparison} zh={lang === 'zh'} close={() => setComparison(null)} />}
      {gallery && <FigureReader items={gallery.items} start={gallery.index} close={() => setGallery(null)} />}
    </figure>
  )
}

export function DataTable({ projectId, filename, title, description, limit = 80 }: {
  projectId: string; filename: string; title: string; description?: string; limit?: number
}) {
  const { lang } = useLang()
  const zh = lang === 'zh'
  const ref = useRef<HTMLElement | null>(null)
  const [visible, setVisible] = useState(false)
  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [offset, setOffset] = useState(0)
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query), 250)
    return () => window.clearTimeout(timer)
  }, [query])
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
    projectId && visible ? ['/project-table', projectId, filename, limit, offset, debouncedQuery] : null,
    () => getProjectTable(projectId, filename, limit, offset, debouncedQuery)
  )
  const columns = preferredColumns(filename, data?.columns ?? [])
  const total = data?.filtered_rows ?? data?.total_rows ?? 0
  const pending = isLoading || query !== debouncedQuery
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
          {!visible ? (zh ? '按需加载' : 'On demand') : pending ? (zh ? '加载中' : 'Loading') : error ? (zh ? '不可用' : 'Unavailable') : `${Math.min(offset + 1, total || 0)}-${Math.min(offset + (data?.rows.length ?? 0), total)}/${total}`}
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
              <AssetDownload
                src={assetUrl(`/api/projects/${projectId}/tables/${encodeURIComponent(filename)}?download=true`)}
                filename={filename}
              >
                {zh ? '下载完整 CSV' : 'Download full CSV'}
              </AssetDownload>
              <button type="button" disabled={!canPrev || pending} onClick={() => setOffset(Math.max(0, offset - limit))}>{zh ? '上一页' : 'Previous'}</button>
              <button type="button" disabled={!canNext || pending} onClick={() => setOffset(offset + limit)}>{zh ? '下一页' : 'Next'}</button>
            </div>
            <div className={styles.filterScope} role="status">
              {query.trim() && (pending ? (zh ? '正在筛选…' : 'Filtering…')
                : data && tableScope(data.filtered_rows, data.total_rows, zh))}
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
