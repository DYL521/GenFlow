// Step 8 of the result page: differential expression and GO / KEGG / GSEA enrichment.
'use client'
import { useContext, useMemo, useState } from 'react'
import type { Lang } from '@/lib/i18n-strings'
import type { ReportConfig } from '@/components/business/CustomizePanel'
import { DataTable, MethodBox, ReportFigure, ReportNavContext, StepParams, SubSection, type RealSummary } from '../report-blocks'
import { captionForFigure, captionForTable } from '../report-format'
import styles from '../styles.module.css'

export interface DegEnrichmentAssets {
  volcanoFigures: string[]
  degTables: string[]
  goFigures: string[]
  goTables: string[]
  keggFigures: string[]
  keggTables: string[]
  reactomeFigures?: string[]
  reactomeTables?: string[]
  gseaFigures: string[]
  gseaTables: string[]
  progenyFigures?: string[]
  progenyTables?: string[]
  tfFigures?: string[]
  tfTables?: string[]
}

export function extractComparisonKey(filename: string): string | null {
  const m = filename.match(/_([^_]+_vs_[^_]+)\.(?:png|csv)$/)
  return m ? m[1] : null
}

function formatComparisonLabel(key: string): string {
  return key.replace('_vs_', ' vs ')
}

export function DegEnrichmentSection({ id, lang, config, enrichmentConfig, fig, realSummary, assets }: {
  id: string
  lang: Lang
  config: ReportConfig
  enrichmentConfig: ReportConfig['enrichment']
  fig: (name: string) => string
  realSummary?: RealSummary
  assets: DegEnrichmentAssets
}) {
  const { sectionNum, t } = useContext(ReportNavContext)
  const {
    volcanoFigures, degTables, goFigures, goTables,
    keggFigures, keggTables, reactomeFigures = [], reactomeTables = [],
    gseaFigures, gseaTables,
    progenyFigures = [], progenyTables = [],
    tfFigures = [], tfTables = [],
  } = assets
  const [selectedComp, setSelectedComp] = useState<string>('all')

  const comparisons = useMemo(() => {
    const seen = new Set<string>()
    const all = [
      ...volcanoFigures, ...degTables, ...goFigures, ...goTables,
      ...keggFigures, ...keggTables, ...reactomeFigures, ...reactomeTables,
      ...gseaFigures, ...gseaTables,
      ...progenyFigures, ...progenyTables, ...tfFigures, ...tfTables,
    ]
    for (const f of all) {
      const key = extractComparisonKey(f)
      if (key) seen.add(key)
    }
    return Array.from(seen)
  }, [volcanoFigures, degTables, goFigures, goTables, keggFigures, keggTables, reactomeFigures, reactomeTables, gseaFigures, gseaTables, progenyFigures, progenyTables, tfFigures, tfTables])

  const activeComp = selectedComp === 'all' || comparisons.includes(selectedComp) ? selectedComp : 'all'
  const matchComp = (name: string) => activeComp === 'all' || extractComparisonKey(name) === activeComp

  const fVolcano = volcanoFigures.filter(matchComp)
  const fDeg = degTables.filter(matchComp)
  const fGoFig = goFigures.filter(matchComp)
  const fGoTab = goTables.filter(matchComp)
  const fKeggFig = keggFigures.filter(matchComp)
  const fKeggTab = keggTables.filter(matchComp)
  const fReactFig = reactomeFigures.filter(matchComp)
  const fReactTab = reactomeTables.filter(matchComp)
  const fGseaFig = gseaFigures.filter(matchComp)
  const fGseaTab = gseaTables.filter(matchComp)
  const fProgFig = progenyFigures.filter(matchComp)
  const fProgTab = progenyTables.filter(matchComp)
  const fTfFig = tfFigures.filter(matchComp)
  const fTfTab = tfTables.filter(matchComp)

  return (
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

        {comparisons.length > 1 && (
          <div className={styles.compSwitcher} role="group" aria-label={lang === 'zh' ? '切换比较组' : 'Filter by group comparison'}>
            <span className={styles.compLabel}>{lang === 'zh' ? '比较组' : 'Comparison'}</span>
            <button
              type="button"
              className={`${styles.compTab} ${activeComp === 'all' ? styles.compTabActive : ''}`}
              aria-pressed={activeComp === 'all'}
              onClick={() => setSelectedComp('all')}
            >
              {lang === 'zh' ? `全部 (${comparisons.length})` : `All (${comparisons.length})`}
            </button>
            {comparisons.map((comp) => (
              <button
                key={comp}
                type="button"
                className={`${styles.compTab} ${activeComp === comp ? styles.compTabActive : ''}`}
                aria-pressed={activeComp === comp}
                onClick={() => setSelectedComp(comp)}
              >
                {formatComparisonLabel(comp)}
              </button>
            ))}
          </div>
        )}

        <SubSection stepId="step8" subId="deg" labelKey="res.sub.deg">
          <div className={styles.prose}>
            <p>{lang === 'zh'
              ? '差异表达分析以样本为单位进行聚合建模；当样本数不满足 pseudobulk 设计要求时，流水线回退到逐细胞 Wilcoxon 检验。火山图展示各比较中的效应量与显著性，表格保留完整统计列，便于复核阈值与排序。'
              : 'Differential expression is modeled at sample level when possible, with a cell-level Wilcoxon fallback when the design is underpowered. Volcano plots show effect size and significance; tables retain the generated statistical columns for review.'}</p>
          </div>
          <div className={styles.figureGrid2}>
            {!fVolcano.length && <p>{lang === 'zh' ? '当前选择下暂无可用图件。' : 'No figures available for this selection.'}</p>}
            {fVolcano.map((name) => (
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
            {fDeg.map((name) => (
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
              {!fGoFig.length && <p>{lang === 'zh' ? '当前选择下暂无可用图件。' : 'No figures available for this selection.'}</p>}
              {fGoFig.filter((name) =>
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
              {fGoTab.filter((name) =>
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
              {!fKeggFig.length && <p>{lang === 'zh' ? '当前选择下暂无可用图件。' : 'No figures available for this selection.'}</p>}
              {fKeggFig.filter((name) =>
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
              {fKeggTab.filter((name) =>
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

        {(fReactFig.length > 0 || fReactTab.length > 0) && (
          <SubSection stepId="step8" subId="reactome" labelKey="res.sub.reactome">
            <div className={styles.figureGrid2}>
              {fReactFig.filter((name) =>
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
              {fReactTab.filter((name) =>
                enrichmentConfig.ec !== false || !name.includes('_EC')
              ).filter((name) =>
                enrichmentConfig.macrophage !== false || !name.includes('_Macrophage')
              ).map((name) => (
                <DataTable
                  key={name}
                  projectId={id}
                  filename={name}
                  title={captionForTable(name, lang)}
                  description={lang === 'zh' ? 'Reactome 机制通路富集表（基因符号已可读化）。' : 'Reactome pathway enrichment table with readable gene symbols.'}
                  limit={config.tablePageSize}
                />
              ))}
            </div>
          </SubSection>
        )}

        {enrichmentConfig.gsea !== false && (
          <SubSection stepId="step8" subId="gsea" labelKey="res.sub.gsea">
            <div className={styles.figureGrid2}>
              {!fGseaFig.length && <p>{lang === 'zh' ? '当前选择下暂无可用图件。' : 'No figures available for this selection.'}</p>}
              {fGseaFig.filter((name) =>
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
              {fGseaTab.filter((name) =>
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

        {(fProgFig.length > 0 || fTfFig.length > 0 || fProgTab.length > 0 || fTfTab.length > 0) && (
          <SubSection stepId="step8" subId="decoupler" labelKey="res.sub.decoupler">
            <div className={styles.prose}>
              <p>{lang === 'zh'
                ? '使用 decoupleR 基于完整差异统计量推断 PROGENy 核心信号通路活性（MLM）与 CollecTRI 上游转录因子活性（ULM），正值表示激活、负值表示抑制。'
                : 'PROGENy signaling pathway activities (MLM) and CollecTRI upstream transcription factor activities (ULM) inferred via decoupleR from full DEG statistics; positive scores indicate activation and negative scores indicate repression.'}</p>
            </div>
            <div className={styles.figureGrid2}>
              {[...fProgFig, ...fTfFig].map((name) => (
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
              {[...fProgTab, ...fTfTab].map((name) => (
                <DataTable
                  key={name}
                  projectId={id}
                  filename={name}
                  title={captionForTable(name, lang)}
                  description={lang === 'zh' ? 'decoupleR 活性推断结果表（含 score 与 p_value）。' : 'decoupleR activity inference table with activity score and p_value.'}
                  limit={config.tablePageSize}
                />
              ))}
            </div>
          </SubSection>
        )}
      </section>
  )
}
