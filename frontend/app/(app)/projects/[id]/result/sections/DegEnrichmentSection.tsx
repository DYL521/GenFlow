// Step 8 of the result page: differential expression and GO / KEGG / GSEA enrichment.
'use client'
import { useContext } from 'react'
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
  gseaFigures: string[]
  gseaTables: string[]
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
  const { volcanoFigures, degTables, goFigures, goTables, keggFigures, keggTables, gseaFigures, gseaTables } = assets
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
  )
}
