'use client'
import { useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import useSWR from 'swr'
import { Sliders, Share2, Download } from 'lucide-react'
import { Button } from '@/components/primitives/Button'
import { Spinner } from '@/components/primitives/Spinner'
import { UMAP } from '@/components/business/figures/UMAP'
import { Volcano } from '@/components/business/figures/Volcano'
import { PathwayBars } from '@/components/business/figures/PathwayBars'
import { Chord } from '@/components/business/figures/Chord'
import { CustomizePanel, DEFAULT_REPORT_CONFIG, type ReportConfig, type AccentName } from '@/components/business/CustomizePanel'
import { useLang, useT } from '@/lib/i18n'
import { getProject, type Project } from '@/lib/api'
import { RESULT_SECTIONS, MOCK_SUMMARY } from '@/lib/mock/results'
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

  if (!project) {
    return <div style={{ display: 'grid', placeItems: 'center', padding: 80 }}><Spinner size={24} /></div>
  }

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
        data-theme={config.theme}
        data-font={config.font}
        data-density={config.density}
        style={{ ['--primary' as never]: accentColor, ['--primary-soft' as never]: `${accentColor.replace(')', ', 0.12)').replace('var(', 'color-mix(in srgb, var(')} ` }}
      >
        <header className={styles.head}>
          <div className={styles.eyebrow}>GenFlow Report</div>
          <h1 className={styles.title}>{project.name}</h1>
          <div className={styles.meta}>
            <span>{t('res.published')}: {new Date(project.updated_at).toLocaleDateString()}</span>
            <span>{lang === 'zh' ? '细胞总数' : 'Cells'}: {MOCK_SUMMARY.total_cells.toLocaleString()}</span>
            <span>{t('new.block.samples')}: {MOCK_SUMMARY.samples}</span>
          </div>
          <div className={styles.actions}>
            <Button leading={<Sliders size={14} />} onClick={() => setOpenCustomize(true)}>
              {t('res.customize')}
            </Button>
            <Button variant="outline" leading={<Share2 size={14} />}>
              {t('res.share')}
            </Button>
            <Button variant="outline" leading={<Download size={14} />}>
              {t('res.export')}
            </Button>
          </div>
        </header>

        {isOn('summary') && (
          <section id="summary" className={styles.section}>
            <h2 className={styles.sectionH}>{t('res.s1')}</h2>
            <div className={styles.metrics}>
              <div className={styles.metric}>
                <span className={styles.metricVal}>{MOCK_SUMMARY.total_cells.toLocaleString()}</span>
                <span className={styles.metricLabel}>{t('home.metric.cells')}</span>
              </div>
              <div className={styles.metric}>
                <span className={styles.metricVal}>{MOCK_SUMMARY.cell_types}</span>
                <span className={styles.metricLabel}>{t('home.metric.types')}</span>
              </div>
              <div className={styles.metric}>
                <span className={styles.metricVal}>{MOCK_SUMMARY.significant_pathways}</span>
                <span className={styles.metricLabel}>{lang === 'zh' ? '显著通路' : 'pathways'}</span>
              </div>
            </div>
            <div className={styles.prose}>
              <ul style={{ paddingLeft: 18, margin: 0 }}>
                {MOCK_SUMMARY.major_findings[lang].map((f, i) => (
                  <li key={i} style={{ marginBottom: 8, fontSize: 15, lineHeight: 1.7 }}>{f}</li>
                ))}
              </ul>
            </div>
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
              <UMAP height={420} />
            </div>
          </section>
        )}

        {isOn('clusters') && (
          <section id="clusters" className={styles.section}>
            <h2 className={styles.sectionH}>{t('res.s3')}</h2>
            <div className={styles.prose}>
              <p>{lang === 'zh'
                ? 'Louvain 聚类（resolution = 0.6）产生 12 个簇，其中 9 个簇置信度 > 0.7，3 个簇 (c5, c7, c11) 已转入人工审核流程。'
                : 'Louvain clustering (resolution 0.6) yielded 12 clusters; 9 had confidence > 0.7. Three clusters (c5, c7, c11) entered manual review.'}</p>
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
              <PathwayBars />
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
            </div>
          </section>
        )}

        {isOn('subtype') && (
          <section id="subtype" className={styles.section}>
            <h2 className={styles.sectionH}>{t('res.s7')}</h2>
            <div className={styles.prose}>
              <p>{lang === 'zh'
                ? '巨噬细胞二次聚类发现 4 个亚群：M1 主导（炎症）、M2 主导（修复）、Kupffer 样、增殖中。'
                : 'Macrophage sub-clustering revealed 4 subsets: M1-dominant (inflammatory), M2-dominant (reparative), Kupffer-like, and proliferating.'}</p>
            </div>
          </section>
        )}

        {isOn('appendix') && (
          <section id="appendix" className={styles.section}>
            <h2 className={styles.sectionH}>{t('res.s8')}</h2>
            <div className={styles.prose}>
              <p>{lang === 'zh'
                ? '本报告生成所用的 Seurat object、参数 JSON、所有 PDF 图均可在下方下载。'
                : 'Seurat object, parameter JSON, and all PDF figures used to generate this report are downloadable below.'}</p>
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
