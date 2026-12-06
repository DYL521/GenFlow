'use client'
import { useState } from 'react'
import { Search, Dna, Download } from 'lucide-react'
import { Button } from '@/components/primitives/Button'
import { Pill } from '@/components/primitives/Pill'
import { apiErrorMessage, queryProjectGenes, type GeneQueryResult } from '@/lib/api'
import type { Lang } from '@/lib/i18n-strings'
import styles from './styles.module.css'

const PRESET_GENES = ['PECAM1', 'VWF', 'CLEC4G', 'CD68', 'ALB', 'CD3D', 'COL1A1', 'KRT19']
const LINEAGE_PANELS: Array<{ zh: string; en: string; genes: string }> = [
  { zh: '内皮/LSEC 组', en: 'EC / LSEC panel', genes: 'PECAM1, VWF, CLEC4G, STAB2' },
  { zh: '免疫谱系组', en: 'Immune panel', genes: 'CD68, CD3D, MS4A1, NKG7' },
  { zh: '实质/纤维化组', en: 'Parenchymal / Fibrosis', genes: 'ALB, KRT19, COL1A1, ACTA2' },
]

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

export function GeneExplorer({ projectId, lang }: { projectId: string; lang: Lang }) {
  const zh = lang === 'zh'
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<GeneQueryResult | null>(null)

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
            placeholder={zh ? '例如：PECAM1, VWF, CD68, ALB' : 'e.g. PECAM1, VWF, CD68, ALB'}
          />
          <Button type="submit" size="sm" leading={<Search size={13} />} loading={loading} disabled={!query.trim()}>
            {zh ? '查询基因' : 'Query'}
          </Button>
        </form>
        <div className={styles.chips}>
          <span className={styles.chipLabel}>{zh ? '快捷示例：' : 'Quick lookup:'}</span>
          {LINEAGE_PANELS.map((p) => (
            <button
              key={p.en}
              type="button"
              className={styles.chip}
              onClick={() => void runQuery(p.genes)}
            >
              {zh ? p.zh : p.en}
            </button>
          ))}
          {PRESET_GENES.map((g) => (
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
              {zh ? '未找到匹配记录，请尝试其他 HGNC 基因符号（如 PECAM1、CD68、ALB）。' : 'No matching records found. Try another HGNC gene symbol (e.g. PECAM1, CD68, ALB).'}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
