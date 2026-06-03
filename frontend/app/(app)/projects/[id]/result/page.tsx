'use client'
import { useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import useSWR from 'swr'
import { Sliders, Share2, Download, FileText } from 'lucide-react'
import { Button } from '@/components/primitives/Button'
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
      onError={() => setFailed(true)}
      style={{
        width: '100%',
        height,
        objectFit: 'contain',
        display: 'block',
        background: 'var(--surface)',
        borderRadius: 8,
      }}
    />
  )
}
import { useLang, useT } from '@/lib/i18n'
import { api, getProject, type Project } from '@/lib/api'
import { RESULT_SECTIONS, MOCK_SUMMARY } from '@/lib/mock/results'

// Real numbers fetched from /api/projects/{id}/summary; we overlay them on
// the existing MOCK_SUMMARY shape so the rest of the file keeps working —
// only KPI strings / cover deck pull from real data when present.
type RealSummary = {
  total_cells?: number | null
  samples?: number | null
  retained_pct?: number | null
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
}
import styles from './styles.module.css'

const ACCENT_MAP: Record<AccentName, string> = {
  jade: 'var(--stain-jade)',
  magenta: 'var(--stain-magenta)',
  coral: 'var(--stain-coral)',
  amber: 'var(--stain-amber)',
  indigo: 'var(--stain-indigo)',
}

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
  }
  // Real figure paths served by `/api/projects/{id}/figures/{filename}` after
  // step 5/6/8 ran. Frontend `<FigureImg>` wraps them with a graceful
  // fallback to the SVG mock components when the file 404s (pre-step state).
  const FIGS = {
    umap: `/api/projects/${id}/figures/06_umap_annotated.png`,
    batch: `/api/projects/${id}/figures/04_batch_umap.png`,
    elbow: `/api/projects/${id}/figures/04_elbow_plot.png`,
    dotMarkers: `/api/projects/${id}/figures/06_dotplot_markers.png`,
    proportion: `/api/projects/${id}/figures/06_celltype_proportion.png`,
    goEC: `/api/projects/${id}/figures/08_go_EC.png`,
    goMac: `/api/projects/${id}/figures/08_go_Macrophage.png`,
    keggMac: `/api/projects/${id}/figures/08_kegg_Macrophage.png`,
  }
  const [openCustomize, setOpenCustomize] = useState(false)
  const [config, setConfig] = useState<ReportConfig>(DEFAULT_REPORT_CONFIG)
  const [activeSection, setActiveSection] = useState<string>(RESULT_SECTIONS[0].id)

  // Load saved config last-used (if any version) — fallback default.
  useEffect(() => {
    const lsKey = `gf.report.${id}.last`
    try {
      const raw = localStorage.getItem(lsKey)
      if (raw) setConfig(JSON.parse(raw))
    } catch { /* ignore */ }
  }, [id])

  useEffect(() => {
    localStorage.setItem(`gf.report.${id}.last`, JSON.stringify(config))
  }, [config, id])

  useEffect(() => {
    const opts: IntersectionObserverInit = { rootMargin: '-30% 0px -60% 0px', threshold: 0 }
    const obs = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (e.isIntersecting) setActiveSection(e.target.id)
      })
    }, opts)
    RESULT_SECTIONS.forEach((s) => {
      const el = document.getElementById(s.id)
      if (el) obs.observe(el)
    })
    return () => obs.disconnect()
  }, [])

  const reportName = project?.name ?? (lang === 'zh' ? '示例分析报告' : 'Demo Analysis Report')
  const publishedAt = project?.updated_at ? new Date(project.updated_at) : new Date()

  const isOn = (id: string) => config.sections[id] !== false
  const accentColor = ACCENT_MAP[config.accent]

  return (
    <div className={styles.page}>
      <aside className={styles.toc}>
        <div className={styles.tocHead}>{t('res.toc')}</div>
        {RESULT_SECTIONS.filter((s) => isOn(s.id)).map((s, i) => (
          <a
            key={s.id}
            href={`#${s.id}`}
            className={`${styles.tocLink} ${activeSection === s.id ? styles.active : ''}`}
          >
            <span className={styles.tocNum}>{String(i + 1).padStart(2, '0')}</span>
            {t(s.titleKey)}
          </a>
        ))}
      </aside>

      <article
        className={styles.report}
        data-theme={config.theme === 'inherit' ? undefined : config.theme}
        data-font={config.font}
        data-density={config.density}
        style={{ ['--primary' as never]: accentColor, ['--primary-soft' as never]: `${accentColor.replace(')', ', 0.12)').replace('var(', 'color-mix(in srgb, var(')} ` }}
      >
        <header className={styles.cover}>
          <div className={styles.coverEyebrow}>
            <span>scRNA-seq · {reportName}</span>
            <span className={styles.coverSep}>—</span>
            <span>{t('res.published')} {publishedAt.toLocaleDateString()}</span>
            <span className={styles.coverSep}>—</span>
            <span>{lang === 'zh' ? '耗时' : 'Duration'} {SUM.duration}</span>
          </div>
          <h1 className={styles.coverTitle}>{reportName}</h1>
          <p className={styles.coverDeck}>
            {lang === 'zh'
              ? `基于 ${SUM.samples ?? '若干'} 个肝脏 scRNA-seq 样本, 共识别 ${SUM.cell_types} 种主要细胞类型与 ${SUM.clusters} 个聚类, 共 ${SUM.total_cells.toLocaleString()} 个细胞 (QC 保留 ${SUM.retained_pct}%).`
              : `From ${SUM.samples ?? 'multiple'} liver scRNA-seq samples, we resolve ${SUM.cell_types} cell types across ${SUM.clusters} clusters, ${SUM.total_cells.toLocaleString()} cells total (QC retention ${SUM.retained_pct}%).`}
          </p>
          <div className={styles.actions}>
            <Button leading={<Sliders size={14} />} onClick={() => setOpenCustomize(true)}>
              {t('res.customize')}
            </Button>
            <Button
              variant="outline"
              leading={<Share2 size={14} />}
              onClick={() => window.open(`/api/projects/${id}/report`, '_blank')}
            >
              {lang === 'zh' ? '查看完整报告' : 'Full report'}
            </Button>
            <Button
              variant="outline"
              leading={<Download size={14} />}
              onClick={() => { window.location.href = `/api/projects/${id}/report.pdf` }}
            >
              {lang === 'zh' ? '下载 PDF' : 'Download PDF'}
            </Button>
          </div>
          <div className={styles.coverViz}>
            <CoverFigure />
          </div>
        </header>

        {isOn('summary') && (
          <section id="summary" className={styles.section}>
            <h2 className={styles.sectionH}>{t('res.s1')}</h2>
            <div className={styles.prose}>
              <p>
                {lang === 'zh'
                  ? `本研究使用 GenFlow 自动流水线对肝脏 scRNA-seq 数据集进行端到端分析。经过质控后保留 ${SUM.total_cells.toLocaleString()} 个细胞 (${SUM.retained_pct}% 保留率)，经 Harmony 整合后于 30 PC 维度上以 resolution 0.6 进行 Louvain 聚类，得到 ${SUM.clusters} 个簇，注释为 ${SUM.cell_types} 种主要细胞类型。`
                  : `We ran the liver scRNA-seq samples end-to-end through the GenFlow pipeline. After QC, ${SUM.total_cells.toLocaleString()} cells were retained (${SUM.retained_pct}%); Harmony-integrated 30-PC embeddings were clustered with Louvain at resolution 0.6, yielding ${SUM.clusters} clusters annotated into ${SUM.cell_types} major cell types.`}
              </p>
              <p>
                {lang === 'zh'
                  ? '组间比较 (Normal vs Cirrhosis) 使用 Wilcoxon 检验识别差异基因，clusterProfiler 进行 GO/KEGG/Hallmark 富集；CellChat 识别细胞间信号通路，肝纤维化中 LSEC-Macrophage 之间的 CXCL/CCL/TNF 信号显著上调。'
                  : 'Between-group DEGs (Wilcoxon) and clusterProfiler enrichment (GO/KEGG/Hallmark) were computed; CellChat inferred cell-cell signalling, with CXCL/CCL/TNF axes strikingly upregulated between LSECs and macrophages in cirrhotic tissue.'}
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
            <ul className={styles.findings}>
              {MOCK_SUMMARY.major_findings[lang].map((f, i) => (
                <li key={i} className={styles.findingItem}>
                  <span className={styles.findingDot} />
                  <span>{f}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {isOn('atlas') && (
          <section id="atlas" className={styles.section}>
            <h2 className={styles.sectionH}>{t('res.s2')}</h2>
            <div className={styles.prose}>
              <p>{lang === 'zh'
                ? '基于 SCTransform 标准化与 Harmony 批次矫正后，识别出 11 个主要细胞类型。下图展示了所有细胞在 UMAP 二维空间的分布。'
                : 'After SCTransform normalization and Harmony correction, 11 major cell types were identified. UMAP below shows all cells in 2D.'}</p>
            </div>
            <div className={styles.figure}>
              <FigureImg src={FIGS.umap} alt="Cell type UMAP" height={420}
                fallback={<UMAP height={420} />} />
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
            <h2 className={styles.sectionH}>{t('res.s3')}</h2>
            <div className={styles.prose}>
              <p>{lang === 'zh'
                ? `FindAllMarkers (Wilcoxon, log2FC > 0.25, min.pct > 0.25) 识别每个簇的特征基因。下方 top marker 点图清晰显示各簇的独特表达谱；置信度较低的簇已转入人工审核流程。`
                : 'FindAllMarkers (Wilcoxon, log2FC > 0.25, min.pct > 0.25) yields a clean marker landscape — the dot plot below makes cell-type identities legible at a glance. Low-confidence clusters entered manual review.'}</p>
            </div>
            <div className={styles.figure}>
              <FigureImg src={FIGS.dotMarkers} alt="Marker dot plot" height={360}
                fallback={<MarkerDotPlot />} />
              <div className={styles.caption}>
                <strong>Figure 2.</strong>{' '}
                {lang === 'zh'
                  ? '每个细胞类型的 top marker 表达点图。点大小 = 表达细胞比例；颜色 = 平均表达水平。'
                  : 'Top-marker expression dot plot per cell type. Size = fraction of cells; colour = mean expression.'}
              </div>
            </div>
          </section>
        )}

        {isOn('deg') && (
          <section id="deg" className={styles.section}>
            <h2 className={styles.sectionH}>{t('res.s4')}</h2>
            <div className={styles.prose}>
              <p>{lang === 'zh'
                ? 'Wilcoxon 检验 (BH 校正, log₂FC ≥ 0.585, p_adj < 0.05) 鉴定出每个细胞类型在疾病 vs 对照间的差异表达基因。下图为 CD8+ T 细胞 volcano。'
                : 'Wilcoxon test (BH-corrected, log₂FC ≥ 0.585, p_adj < 0.05) identified DEGs per cell type, Disease vs Control. Below: CD8+ T cell volcano.'}</p>
            </div>
            <div className={styles.figure}>
              <Volcano height={300} />
              <div className={styles.caption}>
                <strong>Figure 3.</strong>{' '}
                {lang === 'zh'
                  ? 'Cirrhosis vs Normal 火山图。x 轴：log2 fold-change；y 轴：-log10(padj)。'
                  : 'Volcano plot of Cirrhosis vs Normal. x: log2FC; y: -log10(padj).'}
              </div>
            </div>
          </section>
        )}

        {isOn('pathway') && (
          <section id="pathway" className={styles.section}>
            <h2 className={styles.sectionH}>{t('res.s5')}</h2>
            <div className={styles.prose}>
              <p>{lang === 'zh'
                ? 'MSigDB Hallmark 通路富集 (clusterProfiler) 显示，干扰素响应、TNF/NFκB 信号、ECM 重塑在疾病组显著激活。'
                : 'MSigDB Hallmark enrichment (clusterProfiler) shows interferon response, TNF/NFκB signaling, and ECM remodeling significantly activated in Disease.'}</p>
            </div>
            <div className={styles.figure}>
              <FigureImg src={FIGS.keggMac} alt="KEGG Macrophage" height={340}
                fallback={<PathwayBars />} />
              <div className={styles.caption}>
                <strong>Figure 4.</strong>{' '}
                {lang === 'zh' ? 'Top 富集通路 (NES 归一化得分)。' : 'Top enriched pathways (NES-normalised score).'}
              </div>
            </div>
          </section>
        )}

        {isOn('comm') && (
          <section id="comm" className={styles.section}>
            <h2 className={styles.sectionH}>{t('res.s6')}</h2>
            <div className={styles.prose}>
              <p>{lang === 'zh'
                ? 'CellChat 推断了 8 个主要细胞类型间的配体-受体通讯网络。和弦图展示了交互强度。'
                : 'CellChat inferred ligand-receptor crosstalk among 8 major cell types. Chord diagram shows interaction strength.'}</p>
            </div>
            <div className={styles.figure}>
              <Chord height={320} />
              <div className={styles.caption}>
                <strong>Figure 5.</strong>{' '}
                {lang === 'zh'
                  ? '细胞间通讯弦图。边宽 = 通讯概率；颜色 = 源细胞类型。'
                  : 'Cell-cell communication chord. Edge width = probability; colour = source cell type.'}
              </div>
            </div>
          </section>
        )}

        {isOn('subtype') && (
          <section id="subtype" className={styles.section}>
            <h2 className={styles.sectionH}>{t('res.s7')}</h2>
            <div className={styles.prose}>
              <p>{lang === 'zh'
                ? 'EC、LSEC、Macrophage 三大类细胞分别进行二次聚类。LSEC 内出现明显的 zonation 梯度，Macrophage 分为 M1 样、M2 样、Kupffer 三大亚群。'
                : 'EC, LSEC, and macrophages were each re-clustered. LSECs show a clear zonation gradient; macrophages split into M1-like, M2-like, and Kupffer populations.'}</p>
            </div>
            <div className={styles.figure}>
              <div className={styles.subGrid}>
                {['EC', 'LSEC', 'Macrophage'].map((label, i) => (
                  <div key={label}>
                    <SubUmap seed={i + 7} />
                    <div className={styles.subCap}>{label} {lang === 'zh' ? '亚群' : 'subtypes'}</div>
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}

        {isOn('appendix') && (
          <section id="appendix" className={styles.section}>
            <h2 className={styles.sectionH}>{t('res.s8')}</h2>
            <div className={styles.prose}>
              <p>{lang === 'zh'
                ? '本次分析的中间产物与最终结果均可下载。建议保留 .rds 文件以便后续自定义分析。'
                : 'All intermediate and final artifacts are downloadable. Keep the .rds files if you intend to do further custom analyses.'}</p>
            </div>
            <div className={styles.fileList}>
              {[
                { name: 'seurat_object.rds', size: '2.1 GB' },
                { name: 'cellchat_object.rds', size: '480 MB' },
                { name: 'differential_genes.csv', size: '12 MB' },
                { name: 'enrichment_results.csv', size: '3.4 MB' },
                { name: 'parameters.json', size: '8 KB' },
                { name: 'session_info.txt', size: '4 KB' },
              ].map((f) => (
                <a key={f.name} className={styles.fileRow} href={`/api/projects/${id}/files/${f.name}`} target="_blank" rel="noreferrer">
                  <FileText size={16} color="var(--ink-mid)" />
                  <span className={styles.fileName}>{f.name}</span>
                  <span className={styles.fileSize}>{f.size}</span>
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
