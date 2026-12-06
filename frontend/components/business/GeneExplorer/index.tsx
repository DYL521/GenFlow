'use client'
import { useEffect, useMemo, useRef, useState } from 'react'
import * as echarts from 'echarts'
import { Search, Dna, Download, ImageDown } from 'lucide-react'
import { Button } from '@/components/primitives/Button'
import { Pill } from '@/components/primitives/Pill'
import { apiErrorMessage, queryProjectGenes, type GeneQueryRecord, type GeneQueryResult } from '@/lib/api'
import type { Lang } from '@/lib/i18n-strings'
import styles from './styles.module.css'

type PresetKey = 'liver' | 'pbmc' | 'generic'

interface LineagePanel {
  zh: string
  en: string
  genes: string[]
}

const TISSUE_GENE_PRESETS: Record<PresetKey, { genes: string[]; panels: LineagePanel[] }> = {
  liver: {
    genes: ['PECAM1', 'VWF', 'CLEC4G', 'CD68', 'ALB', 'CD3D', 'COL1A1', 'KRT19'],
    panels: [
      { zh: '内皮/LSEC 组', en: 'EC / LSEC panel', genes: ['PECAM1', 'VWF', 'CLEC4G', 'STAB2'] },
      { zh: '免疫谱系组', en: 'Immune panel', genes: ['CD68', 'CD3D', 'MS4A1', 'NKG7'] },
      { zh: '实质/纤维化组', en: 'Parenchymal / Fibrosis', genes: ['ALB', 'KRT19', 'COL1A1', 'ACTA2'] },
    ],
  },
  pbmc: {
    genes: ['CD3D', 'CD8A', 'MS4A1', 'NKG7', 'LYZ', 'CD14', 'FCGR3A', 'PPBP'],
    panels: [
      { zh: 'T / NK 淋巴细胞', en: 'T / NK cells', genes: ['CD3D', 'CD4', 'CD8A', 'NKG7'] },
      { zh: 'B / 浆细胞', en: 'B / Plasma cells', genes: ['MS4A1', 'CD79A', 'MZB1', 'JCHAIN'] },
      { zh: '髓系 / 血小板', en: 'Myeloid / Platelets', genes: ['LYZ', 'CD14', 'FCGR3A', 'PPBP'] },
    ],
  },
  generic: {
    genes: ['EPCAM', 'PECAM1', 'COL1A1', 'PTPRC', 'CD3D', 'CD68', 'MS4A1', 'MKI67'],
    panels: [
      { zh: '上皮/内皮/基质', en: 'Epi / Endo / Stroma', genes: ['EPCAM', 'PECAM1', 'COL1A1', 'ACTA2'] },
      { zh: '免疫谱系', en: 'Immune lineages', genes: ['PTPRC', 'CD3D', 'CD68', 'MS4A1'] },
      { zh: '增殖/应激', en: 'Proliferation', genes: ['MKI67', 'TOP2A', 'PCNA', 'STMN1'] },
    ],
  },
}

function adaptGeneSymbol(symbol: string, organism?: string): string {
  if ((organism || '').toLowerCase() !== 'mouse') return symbol
  if (!symbol) return symbol
  return symbol[0].toUpperCase() + symbol.slice(1).toLowerCase()
}

function resolvePresetKey(tissuePreset?: string): PresetKey {
  if (tissuePreset === 'pbmc') return 'pbmc'
  if (tissuePreset === 'generic') return 'generic'
  return 'liver'
}

function fmtNum(v: number | null | undefined, digits = 2): string {
  if (v == null || !Number.isFinite(v)) return '—'
  if (Math.abs(v) > 0 && Math.abs(v) < 0.001) return v.toExponential(2)
  return v.toFixed(digits)
}

function csvCell(v: unknown): string {
  const s = v == null ? '' : String(v)
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s
}

function downloadGeneCsv(result: GeneQueryResult) {
  const isMatrix = result.source === 'expression_matrix'
  const header = isMatrix
    ? ['gene', 'cell_type', 'group', 'pct_expr', 'avg_expr']
    : ['gene', 'scope', 'label', 'avg_log2FC', 'pct_1', 'pct_2', 'p_val_adj']
  const rows = result.records.map((r) =>
    isMatrix
      ? [r.gene, r.cell_type, r.group, r.pct_expr, r.avg_expr].map(csvCell).join(',')
      : [r.gene, r.scope, r.label, r.avg_log2FC, r.pct_1, r.pct_2, r.p_val_adj].map(csvCell).join(',')
  )
  const blob = new Blob([[header.join(','), ...rows].join('\n') + '\n'], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `genflow-genes-${result.matched.slice(0, 3).join('_') || 'query'}.csv`
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

function GeneDotPlot({
  records,
  matched,
  lang,
}: {
  records: GeneQueryRecord[]
  matched: string[]
  lang: Lang
}) {
  const zh = lang === 'zh'
  const elRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<echarts.ECharts | null>(null)
  const groups = useMemo(() => {
    const uniq = Array.from(new Set(records.map((r) => r.group).filter((g): g is string => Boolean(g))))
    return uniq
  }, [records])
  const [selectedGroup, setSelectedGroup] = useState<string>('ALL')

  const activeGroup = selectedGroup === 'ALL' || groups.includes(selectedGroup) ? selectedGroup : 'ALL'

  const { genes, cellTypes, points, maxExpr } = useMemo(() => {
    const filtered = activeGroup === 'ALL' ? records : records.filter((r) => r.group === activeGroup)
    const geneOrder = Array.from(new Set(filtered.map((r) => r.gene)))
    const cellOrder = Array.from(new Set(filtered.map((r) => r.cell_type).filter((c): c is string => Boolean(c))))
    const bucket = new Map<string, { pctSum: number; exprSum: number; count: number }>()
    for (const r of filtered) {
      if (!r.cell_type) continue
      const key = `${r.gene}__${r.cell_type}`
      const cur = bucket.get(key) ?? { pctSum: 0, exprSum: 0, count: 0 }
      cur.pctSum += r.pct_expr ?? 0
      cur.exprSum += r.avg_expr ?? 0
      cur.count += 1
      bucket.set(key, cur)
    }
    const pts: Array<[number, number, number, number]> = []
    let maxE = 0.01
    for (let gi = 0; gi < geneOrder.length; gi += 1) {
      for (let ci = 0; ci < cellOrder.length; ci += 1) {
        const cur = bucket.get(`${geneOrder[gi]}__${cellOrder[ci]}`)
        if (!cur || cur.count === 0) continue
        const pct = Math.max(0, Math.min(100, cur.pctSum / cur.count))
        const expr = Math.max(0, cur.exprSum / cur.count)
        if (expr > maxE) maxE = expr
        pts.push([gi, ci, pct, expr])
      }
    }
    return { genes: geneOrder, cellTypes: cellOrder, points: pts, maxExpr: maxE }
  }, [records, activeGroup])

  const chartHeight = Math.max(220, Math.min(520, cellTypes.length * 28 + 96))

  useEffect(() => {
    if (!elRef.current) return
    const chart = echarts.init(elRef.current, null, { renderer: 'svg' })
    chartRef.current = chart
    const ro = new ResizeObserver(() => chart.resize())
    ro.observe(elRef.current)
    return () => {
      ro.disconnect()
      chart.dispose()
      chartRef.current = null
    }
  }, [])

  useEffect(() => {
    if (!chartRef.current || !elRef.current || genes.length === 0 || cellTypes.length === 0) return
    const cs = getComputedStyle(elRef.current)
    const ink = cs.getPropertyValue('--ink').trim() || '#182230'
    const inkDim = cs.getPropertyValue('--ink-dim').trim() || '#64748b'
    const hairline = cs.getPropertyValue('--hairline').trim() || 'rgba(148,163,184,0.25)'
    const surface = cs.getPropertyValue('--surface').trim() || '#ffffff'

    chartRef.current.resize()
    chartRef.current.setOption(
      {
        animation: false,
        tooltip: {
          trigger: 'item',
          backgroundColor: surface,
          borderColor: hairline,
          textStyle: { color: ink, fontSize: 12 },
          formatter: (p: { value?: [number, number, number, number] }) => {
            const v = p.value
            if (!v) return ''
            const g = genes[v[0]] ?? ''
            const ct = cellTypes[v[1]] ?? ''
            return [
              `<strong>${g}</strong> · ${ct}`,
              `${zh ? '表达比例' : 'Pct expressed'}: ${fmtNum(v[2], 1)}%`,
              `${zh ? '平均表达' : 'Avg expr'}: ${fmtNum(v[3], 3)}`,
            ].join('<br/>')
          },
        },
        grid: { left: 132, right: 86, top: 20, bottom: 44, containLabel: false },
        xAxis: {
          type: 'category',
          data: genes,
          axisLine: { lineStyle: { color: hairline } },
          axisLabel: { color: ink, fontFamily: 'var(--ff-mono)', fontSize: 11, rotate: genes.length > 6 ? 25 : 0 },
          splitLine: { show: true, lineStyle: { color: hairline, type: 'dashed' } },
        },
        yAxis: {
          type: 'category',
          data: cellTypes,
          inverse: true,
          axisLine: { lineStyle: { color: hairline } },
          axisLabel: { color: ink, fontSize: 11 },
          splitLine: { show: true, lineStyle: { color: hairline, type: 'dashed' } },
        },
        visualMap: {
          min: 0,
          max: Number(maxExpr.toFixed(3)),
          dimension: 3,
          calculable: false,
          orient: 'vertical',
          right: 8,
          top: 'middle',
          itemWidth: 10,
          itemHeight: 110,
          text: [zh ? '高表达' : 'High', zh ? '低' : 'Low'],
          textStyle: { color: inkDim, fontSize: 10 },
          inRange: {
            color: ['#dbeafe', '#60a5fa', '#2563eb', '#7c3aed', '#e11d48'],
          },
        },
        series: [
          {
            type: 'scatter',
            data: points,
            symbolSize: (val: [number, number, number, number]) => {
              const pct = val[2] ?? 0
              return Math.max(4, Math.min(22, 4 + Math.sqrt(Math.max(0, pct) / 100) * 18))
            },
            itemStyle: {
              borderColor: surface,
              borderWidth: 1,
              opacity: 0.92,
            },
          },
        ],
      },
      true
    )
  }, [genes, cellTypes, points, maxExpr, zh])

  const exportSvg = () => {
    const svgEl = elRef.current?.querySelector('svg')
    if (!svgEl) return
    const serialized = new XMLSerializer().serializeToString(svgEl)
    const blob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `genflow-dotplot-${matched.slice(0, 3).join('_') || 'genes'}.svg`
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
  }

  if (genes.length === 0 || cellTypes.length === 0) return null

  return (
    <div className={styles.dotPlotCard}>
      <div className={styles.dotPlotBar}>
        <div className={styles.dotPlotMeta}>
          <span className={styles.dotPlotTitle}>
            {zh ? '交互式表达点图（DotPlot）' : 'Interactive expression DotPlot'}
          </span>
          <span className={styles.dotPlotHint}>
            {zh ? '点大小 = 表达细胞比例 (%) · 颜色 = 平均表达量' : 'Dot size = pct expressed (%) · Color = avg expression'}
          </span>
        </div>
        <div className={styles.dotPlotControls}>
          {groups.length > 1 && (
            <div className={styles.groupTabs} role="tablist" aria-label={zh ? '按分组筛选' : 'Filter by group'}>
              <button
                type="button"
                className={activeGroup === 'ALL' ? styles.groupTabActive : styles.groupTab}
                onClick={() => setSelectedGroup('ALL')}
              >
                {zh ? '全部均值' : 'All avg'}
              </button>
              {groups.map((g) => (
                <button
                  key={g}
                  type="button"
                  className={activeGroup === g ? styles.groupTabActive : styles.groupTab}
                  onClick={() => setSelectedGroup(g)}
                >
                  {g}
                </button>
              ))}
            </div>
          )}
          <Button size="sm" variant="ghost" leading={<ImageDown size={12} />} onClick={exportSvg}>
            {zh ? '导出 SVG' : 'Export SVG'}
          </Button>
        </div>
      </div>
      <div ref={elRef} style={{ width: '100%', height: chartHeight }} />
    </div>
  )
}

export function GeneExplorer({
  projectId,
  lang,
  tissuePreset,
  organism,
}: {
  projectId: string
  lang: Lang
  tissuePreset?: string
  organism?: string
}) {
  const zh = lang === 'zh'
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<GeneQueryResult | null>(null)

  const preset = useMemo(() => {
    const base = TISSUE_GENE_PRESETS[resolvePresetKey(tissuePreset)]
    return {
      genes: base.genes.map((g) => adaptGeneSymbol(g, organism)),
      panels: base.panels.map((p) => ({
        ...p,
        genesStr: p.genes.map((g) => adaptGeneSymbol(g, organism)).join(', '),
      })),
    }
  }, [tissuePreset, organism])

  const placeholderGenes = preset.genes.slice(0, 4).join(', ')

  const runQuery = async (raw?: string) => {
    const q = (raw ?? query).trim()
    if (!q) return
    if (raw !== undefined) setQuery(raw)
    setLoading(true)
    setError('')
    try {
      const data = await queryProjectGenes(projectId, q)
      setResult(data)
    } catch (e) {
      setError(apiErrorMessage(e, zh ? '基因查询失败' : 'Gene query failed'))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className={styles.card} id="step6-gene-explorer">
      <div className={styles.head}>
        <div className={styles.titleRow}>
          <div className={styles.title}>
            <Dna size={15} color="var(--primary)" />
            {zh ? '交互式基因表达与差异在线查询' : 'Interactive gene expression & marker explorer'}
          </div>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            {result?.source === 'expression_matrix' && (
              <Pill tone="jade" soft>{zh ? '全细胞类型表达矩阵' : 'Full expression matrix'}</Pill>
            )}
            {result?.source === 'marker_deg_index' && (
              <Pill tone="indigo" soft>{zh ? 'Marker & DEG 索引' : 'Marker & DEG index'}</Pill>
            )}
            {result && result.records.length > 0 && (
              <Button size="sm" variant="ghost" leading={<Download size={12} />} onClick={() => downloadGeneCsv(result)}>
                {zh ? '导出 CSV' : 'Export CSV'}
              </Button>
            )}
          </div>
        </div>
        <p className={styles.sub}>
          {zh
            ? '输入 1–10 个感兴趣基因（逗号或空格分隔），即时检索其在各细胞类型/聚类中的表达比例与组间差异统计。'
            : 'Enter 1–10 genes (comma or space separated) to inspect expression fractions and differential-expression statistics across cell types and clusters.'}
        </p>
        <form
          className={styles.searchRow}
          onSubmit={(e) => {
            e.preventDefault()
            void runQuery()
          }}
        >
          <input
            type="text"
            className={styles.input}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label={zh ? '查询基因符号' : 'Query gene symbols'}
            placeholder={zh ? `例如：${placeholderGenes}` : `e.g. ${placeholderGenes}`}
          />
          <Button type="submit" size="sm" leading={<Search size={13} />} loading={loading} disabled={!query.trim()}>
            {zh ? '查询基因' : 'Query'}
          </Button>
        </form>
        <div className={styles.chips}>
          <span className={styles.chipLabel}>{zh ? '快捷示例：' : 'Quick lookup:'}</span>
          {preset.panels.map((p) => (
            <button
              key={p.en}
              type="button"
              className={styles.chip}
              onClick={() => void runQuery(p.genesStr)}
            >
              {zh ? p.zh : p.en}
            </button>
          ))}
          {preset.genes.map((g) => (
            <button
              key={g}
              type="button"
              className={styles.chip}
              onClick={() => void runQuery(g)}
            >
              {g}
            </button>
          ))}
        </div>
      </div>

      {(error || result) && (
        <div className={styles.body}>
          {error && <p className={styles.error} role="alert">{error}</p>}
          {result && result.missing.length > 0 && (
            <p className={styles.missing}>
              {zh ? '未在当前产物中检索到：' : 'Not found in current artifacts: '}
              {result.missing.join(', ')}
            </p>
          )}
          {result && result.source === 'expression_matrix' && result.records.length > 0 && (
            <>
              <GeneDotPlot records={result.records} matched={result.matched} lang={lang} />
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>{zh ? '基因' : 'Gene'}</th>
                      <th>{zh ? '细胞类型' : 'Cell type'}</th>
                      <th>{zh ? '分组' : 'Group'}</th>
                      <th>{zh ? '表达比例 (%)' : 'Pct expressed'}</th>
                      <th>{zh ? '平均表达' : 'Avg expr'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.records.slice(0, 120).map((r, i) => {
                      const pct = Math.max(0, Math.min(100, r.pct_expr ?? 0))
                      const size = Math.max(4, Math.round((pct / 100) * 14))
                      return (
                        <tr key={`${r.gene}-${r.cell_type}-${r.group}-${i}`}>
                          <td className={styles.geneCell}>{r.gene}</td>
                          <td>{r.cell_type}</td>
                          <td>{r.group}</td>
                          <td>
                            <span className={styles.dotCell}>
                              <span className={styles.dot} style={{ width: size, height: size, opacity: 0.35 + (pct / 100) * 0.65 }} />
                              {fmtNum(r.pct_expr, 1)}%
                            </span>
                          </td>
                          <td>{fmtNum(r.avg_expr, 3)}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {result && result.source === 'marker_deg_index' && result.records.length > 0 && (
            <>
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>{zh ? '基因' : 'Gene'}</th>
                      <th>{zh ? '来源' : 'Scope'}</th>
                      <th>{zh ? '聚类 / 比较组' : 'Cluster / Comparison'}</th>
                      <th>avg_log2FC</th>
                      <th>pct.1</th>
                      <th>pct.2</th>
                      <th>padj</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.records.slice(0, 100).map((r, i) => {
                      const lfc = r.avg_log2FC ?? 0
                      return (
                        <tr key={`${r.gene}-${r.scope}-${r.label}-${i}`}>
                          <td className={styles.geneCell}>{r.gene}</td>
                          <td>{r.scope === 'deg' ? (zh ? '组间差异' : 'Group DEG') : (zh ? '聚类 Marker' : 'Cluster marker')}</td>
                          <td>{r.label}</td>
                          <td className={lfc > 0 ? styles.up : lfc < 0 ? styles.down : undefined}>
                            <span className={styles.dotCell}>
                              <span
                                className={styles.fcBar}
                                style={{
                                  width: Math.min(44, Math.max(4, Math.round(Math.abs(lfc) * 8))),
                                  background: lfc >= 0 ? 'var(--stain-coral)' : 'var(--stain-jade)',
                                }}
                              />
                              {lfc > 0 ? `+${fmtNum(lfc, 2)}` : fmtNum(lfc, 2)}
                            </span>
                          </td>
                          <td>{fmtNum(r.pct_1, 3)}</td>
                          <td>{fmtNum(r.pct_2, 3)}</td>
                          <td>{fmtNum(r.p_val_adj, 4)}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <p className={styles.note}>
                {zh
                  ? '当前结果来自已生成的 Marker 与差异表达表；后续新运行的 Step 06 将自动生成全细胞类型 × 分组表达矩阵索引。'
                  : 'Showing records from generated marker and DEG tables; new Step 06 runs automatically build the full cell-type × group expression matrix index.'}
              </p>
            </>
          )}
          {result && result.records.length === 0 && (
            <p className={styles.note}>
              {zh
                ? `未找到匹配记录，请尝试其他基因符号（如 ${placeholderGenes}）。`
                : `No matching records found. Try another gene symbol (e.g. ${placeholderGenes}).`}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
