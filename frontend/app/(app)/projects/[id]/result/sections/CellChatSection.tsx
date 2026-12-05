// Step 7 of the result page: CellChat cell-cell communication.
'use client'
import { useContext, useMemo, useState } from 'react'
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

function cellchatComparisonKey(filename: string, primary: string): string {
  const suffix = filename
    .replace(/^07_cellchat_(compare_count|diff_network|pathway_scatter|bubble_full|bubble)/, '')
    .replace(/\.png$/, '')
    .replace(/^_/, '')
  return suffix ? suffix.split('_vs_').reverse().join(' vs ') : primary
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
  const [selectedComp, setSelectedComp] = useState<string>('all')

  const comparisons = useMemo(() => {
    const seen = new Set<string>()
    const all = [
      ...cellchatFigures.compare,
      ...cellchatFigures.diff,
      ...cellchatFigures.pathway,
      ...cellchatFigures.bubble,
      ...cellchatFigures.bubbleFull,
    ]
    for (const f of all) {
      seen.add(cellchatComparisonKey(f, primaryCellchatComparison))
    }
    return Array.from(seen)
  }, [cellchatFigures, primaryCellchatComparison])

  const activeComp = selectedComp === 'all' || comparisons.includes(selectedComp) ? selectedComp : 'all'
  const matchComp = (name: string) => activeComp === 'all' || cellchatComparisonKey(name, primaryCellchatComparison) === activeComp

  const fCompare = cellchatFigures.compare.filter(matchComp)
  const fDiff = cellchatFigures.diff.filter(matchComp)
  const fPathway = cellchatFigures.pathway.filter(matchComp)
  const fBubble = cellchatFigures.bubble.filter(matchComp)
  const fBubbleFull = cellchatFigures.bubbleFull.filter(matchComp)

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
            {comparisons.length > 1 && (
              <div className={styles.compSwitcher} role="group" aria-label={lang === 'zh' ? '切换 CellChat 比较组' : 'Filter CellChat comparisons'}>
                <span className={styles.compLabel}>{lang === 'zh' ? '通讯比较组' : 'Comparison'}</span>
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
                    {comp}
                  </button>
                ))}
              </div>
            )}

            <SubSection stepId="step7" subId="compare" labelKey="res.sub.cellchat_compare">
              <div className={styles.figureGrid2}>
                {fCompare.map((name) => (
                  <ReportFigure key={name} src={fig(name)} alt={captionForCellChat(name, lang, primaryCellchatComparison)} caption={captionForCellChat(name, lang, primaryCellchatComparison)} height={340} />
                ))}
              </div>
            </SubSection>

            <SubSection stepId="step7" subId="diff" labelKey="res.sub.cellchat_diff">
              <div className={styles.figureGrid2}>
                {fDiff.map((name) => (
                  <ReportFigure key={name} src={fig(name)} alt={captionForCellChat(name, lang, primaryCellchatComparison)} caption={captionForCellChat(name, lang, primaryCellchatComparison)} height={340} />
                ))}
              </div>
            </SubSection>

            <SubSection stepId="step7" subId="pathway" labelKey="res.sub.cellchat_pathway">
              <div className={styles.figureGrid2}>
                {fPathway.map((name) => (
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
              {fBubble.map((name) => (
                <ReportFigure key={name} src={fig(name)} alt={captionForCellChat(name, lang, primaryCellchatComparison)} caption={captionForCellChat(name, lang, primaryCellchatComparison)} height={500} wide />
              ))}
              {fBubbleFull.map((name) => (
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
