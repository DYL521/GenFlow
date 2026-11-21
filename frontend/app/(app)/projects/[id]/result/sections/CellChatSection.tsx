// Step 7 of the result page: CellChat cell-cell communication.
'use client'
import { useContext } from 'react'
import type { Lang } from '@/lib/i18n-strings'
import type { ReportConfig } from '@/components/business/CustomizePanel'
import { Microscope } from 'lucide-react'
import { DataTable, ReportFigure, ReportNavContext, SubSection } from '../report-blocks'
import { captionForCellChat } from '../report-format'
import styles from '../styles.module.css'

export interface CellChatFigures {
  compare: string[]
  diff: string[]
  pathway: string[]
  bubble: string[]
  bubbleFull: string[]
}

export function CellChatSection({ id, lang, config, fig, cellchatSkipped, cellchatFigures, primaryCellchatComparison }: {
  id: string
  lang: Lang
  config: ReportConfig
  fig: (name: string) => string
  cellchatSkipped: boolean
  cellchatFigures: CellChatFigures
  primaryCellchatComparison: string
}) {
  const { sectionNum, t } = useContext(ReportNavContext)
  return (
      <section id="step7" className={styles.section}>
        <div className={styles.sectionNum}>§ {sectionNum('step7')} · Step 07</div>
        <h2 className={styles.sectionH}>{sectionNum('step7')} · {t('res.step7')}</h2>
        <div className={styles.prose}>
          <p>{lang === 'zh'
            ? 'CellChat 基于细胞类型表达谱和配体-受体先验数据库估计通讯概率，并用于比较不同分组中的候选信号轴。气泡图用于定位 source-target 与配体-受体对；这些结果代表转录层面的推断，不能直接等同于蛋白互作或功能验证。'
            : 'CellChat estimates communication probabilities from cell-type expression profiles and prior ligand-receptor databases, then compares candidate signaling axes across groups. Bubble plots localize source-target ligand-receptor pairs; these are transcriptomic inferences and should not be read as direct protein interaction or functional validation.'}</p>
        </div>
        {cellchatSkipped ? (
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
  )
}
