'use client'
import { useState } from 'react'
import { reviewFailure, useReviewResource } from './resource'
import styles from './states.module.css'
import { useParams } from 'next/navigation'
import { Download, Eye, FileSpreadsheet, ClipboardList } from 'lucide-react'
import { cellSummary, generateMaterialsMethods, captionForTable, formatCell } from '@/app/(app)/projects/[id]/result/report-format'

type SharedSummaryResp = {
  project_name: string
  description: string
  tissue_preset: string
  share_label: string
  expires_at: string
  summary: {
    samples?: number | null
    total_cells?: number | null
    input_cells?: number | null
    qc_cells?: number | null
    reviewed_cells?: number | null
    retained_pct?: number | null
    clusters?: number | null
    cell_types?: number | null
    total_degs?: number | null
    significant_pathways?: number | null
    lr_pairs?: number | null
    cellchat_skipped?: boolean
    step_params?: Array<{ step: number; params?: Record<string, unknown>; source?: string }>
  }
}

type SharedAssetsResp = {
  figures: string[]
  tables: string[]
  has_h5ad?: boolean
}

type TablePreview = {
  filename: string
  columns: string[]
  rows: string[][]
  total_rows: number
}

function Failure({ title, status, zh, retry }: { title: string; status: number; zh: boolean; retry: () => void }) {
  return <div className={styles.notice} role="alert">
    <strong>{title}</strong>
    <span>{reviewFailure(status, zh)}</span>
    <button type="button" onClick={retry}>{zh ? '重试' : 'Retry'}</button>
  </div>
}

export default function SharedReviewPage() {
  const params = useParams()
  const token = typeof params.token === 'string' ? params.token : ''
  return <Review key={token} token={token} />
}

function Review({ token }: { token: string }) {
  const [lang, setLang] = useState<'zh' | 'en'>('zh')
  const zh = lang === 'zh'
  const base = '/api/share/' + encodeURIComponent(token)
  const summary = useReviewResource<SharedSummaryResp>(base + '/summary')
  const data = summary.data
  const inventory = useReviewResource<SharedAssetsResp>(data ? base + '/assets' : null)
  const assets = inventory.data
  const [choice, setChoice] = useState('')
  const selectedTable = assets?.tables.includes(choice) ? choice : assets?.tables[0] ?? ''
  const preview = useReviewResource<TablePreview>(selectedTable
    ? base + '/tables/' + encodeURIComponent(selectedTable) + '?limit=30' : null)
  const tableData = preview.data
  const toggle = <button type="button" className={styles.selector} onClick={() => setLang(zh ? 'en' : 'zh')}>{zh ? 'EN' : '中文'}</button>

  if (summary.error !== undefined) {
    return <main style={{ maxWidth: 680, margin: '80px auto', padding: 24 }}>
      {toggle}
      <Failure title={zh ? '无法加载审稿报告' : 'Review unavailable'} status={summary.error} zh={zh} retry={summary.retry} />
    </main>
  }

  if (!data) {
    return (
      <main style={{ maxWidth: 960, margin: '64px auto', padding: 24, color: 'var(--ink-mid)' }}>
        正在加载只读审稿报告… / Loading read-only review report…
      </main>
    )
  }

  const s = data.summary || {}
  const methodsText = generateMaterialsMethods(s, lang)
  const { stages, headline, hasStages } = cellSummary(s, lang)

  return (
    <main style={{ maxWidth: 1120, margin: '0 auto', padding: '24px 20px 64px', overflowWrap: 'anywhere', fontFamily: 'var(--ff-sans)' }}>
      <div
        style={{
          display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12,
          padding: '10px 16px', borderRadius: 10, marginBottom: 20,
          background: 'rgba(99, 102, 241, 0.08)', border: '1px solid rgba(99, 102, 241, 0.28)',
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, fontSize: 13 }}>
          <Eye size={15} />
          <strong>{zh ? 'GenFlow 只读审稿视图' : 'GenFlow Read-Only Review View'}</strong>
          <span>· {data.share_label}</span>
          <span style={{ color: 'var(--ink-mid)' }}>{zh ? '有效期至' : 'Expires'} {data.expires_at.slice(0, 10)}</span>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          {toggle}
          <a
            href={`/api/share/${encodeURIComponent(token)}/result.zip`}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px',
              borderRadius: 8, background: '#0f172a', color: '#fff', textDecoration: 'none', fontSize: 12, fontWeight: 600,
            }}
          >
            <Download size={13} />
            {zh ? '下载完整归档 (SHA-256)' : 'Download Archive (SHA-256)'}
          </a>
          {assets?.has_h5ad && (
            <a
              href={`/api/share/${encodeURIComponent(token)}/export/h5ad`}
              style={{
                display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px',
                borderRadius: 8, border: '1px solid var(--border-strong)', color: 'inherit', textDecoration: 'none', fontSize: 12, fontWeight: 600,
              }}
            >
              <Download size={13} />
              .h5ad
            </a>
          )}
        </div>
      </div>

      <h1 style={{ fontSize: 28, margin: '0 0 6px' }}>{data.project_name}</h1>
      {data.description && <p style={{ color: 'var(--ink-mid)', margin: '0 0 18px' }}>{data.description}</p>}

      <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12, marginBottom: 28 }}>
        {[
          { k: zh ? '样本数' : 'Samples', v: s.samples ?? '—' },
          ...(hasStages ? stages : [headline]).map(({ label, count }) => ({ k: label, v: count?.toLocaleString() ?? '—' })),
          { k: zh ? '留存率' : 'Retention', v: s.retained_pct != null ? `${s.retained_pct.toFixed(1)}%` : '—' },
          { k: zh ? '聚类 / 细胞类型' : 'Clusters / Types', v: `${s.clusters ?? '—'} / ${s.cell_types ?? '—'}` },
          { k: zh ? '差异基因记录' : 'DEG records', v: s.total_degs != null ? s.total_degs.toLocaleString() : '—' },
        ].map((card) => (
          <div key={card.k} style={{ padding: 14, borderRadius: 10, border: '1px solid var(--border)' }}>
            <div style={{ fontSize: 12, color: 'var(--ink-mid)', marginBottom: 4 }}>{card.k}</div>
            <div style={{ fontSize: 20, fontWeight: 700 }}>{card.v}</div>
          </div>
        ))}
      </section>

      {methodsText && (
        <section style={{ marginBottom: 28, padding: 16, borderRadius: 10, border: '1px solid var(--border)' }}>
          <h2 style={{ fontSize: 16, margin: '0 0 10px', display: 'flex', alignItems: 'center', gap: 6 }}>
            <ClipboardList size={16} />
            {zh ? '方法与证据核对' : 'Methods and evidence review'}
          </h2>
          <p style={{ whiteSpace: 'pre-wrap', fontSize: 13.5, lineHeight: 1.7, margin: 0 }}>{methodsText}</p>
        </section>
      )}

      {inventory.error !== undefined
        ? <Failure title={zh ? '无法加载图表清单' : 'File list unavailable'} status={inventory.error} retry={inventory.retry} zh={zh} />
        : !assets ? <p role="status">{zh ? '正在读取图表清单…' : 'Loading file list…'}</p>
        : !assets.figures.length && !assets.tables.length && (
          <p className={styles.notice} role="status">{zh ? '分享清单中没有图件或表格。' : 'No figures or tables are listed in this share.'}</p>
        )}

      {(assets?.figures.length ?? 0) > 0 && (
        <section style={{ marginBottom: 32 }}>
          <h2 style={{ fontSize: 18, marginBottom: 14 }}>
            {zh ? `分析图件（${assets!.figures.length}）` : `Analysis Figures (${assets!.figures.length})`}
          </h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 360px), 1fr))', gap: 16 }}>
            {assets!.figures.map((fn) => (
              <figure key={fn} style={{ margin: 0, padding: 12, borderRadius: 10, border: '1px solid var(--border)' }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`/api/share/${encodeURIComponent(token)}/figures/${encodeURIComponent(fn)}`}
                  alt={fn}
                  loading="lazy"
                  style={{ width: '100%', height: 280, objectFit: 'contain', display: 'block' }}
                />
                <figcaption style={{ marginTop: 8, fontSize: 12, color: 'var(--ink-mid)' }}>{fn}</figcaption>
              </figure>
            ))}
          </div>
        </section>
      )}

      {(assets?.tables.length ?? 0) > 0 && (
        <section>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
            <h2 style={{ fontSize: 18, margin: 0, display: 'flex', alignItems: 'center', gap: 6 }}>
              <FileSpreadsheet size={18} />
              {zh ? '结果数据表预览' : 'Result Table Preview'}
            </h2>
            <select
              value={selectedTable}
              onChange={(e) => setChoice(e.target.value)}
              className={styles.selector}
              aria-label={zh ? '选择结果表' : 'Choose result table'}
            >
              {assets!.tables.map((t) => (
                <option key={t} value={t}>{captionForTable(t, lang)} ({t})</option>
              ))}
            </select>
          </div>
          {preview.error !== undefined
            ? <Failure title={zh ? '无法加载表格预览' : 'Table preview unavailable'} status={preview.error} retry={preview.retry} zh={zh} />
            : !tableData ? <p role="status">{zh ? '正在加载表格…' : 'Loading table…'}</p>
            : <p role="status">{tableData.total_rows === 0
              ? (zh ? '该表没有数据行。' : 'This table has no rows.')
              : (zh ? `预览前 ${tableData.rows.length} 行，共 ${tableData.total_rows} 行` : `Showing first ${tableData.rows.length} of ${tableData.total_rows} rows`)}</p>}
          {tableData && tableData.rows.length > 0 && (
            <div style={{ overflowX: 'auto', border: '1px solid var(--border)', borderRadius: 10 }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                <thead>
                  <tr style={{ background: 'var(--surface-2)' }}>
                    {tableData.columns.map((c) => (
                      <th key={c} style={{ textAlign: 'left', padding: '8px 10px', borderBottom: '1px solid var(--border)', whiteSpace: 'nowrap' }}>{c}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {tableData.rows.map((row, idx) => (
                    <tr key={idx}>
                      {row.map((cell, ci) => (
                        <td key={ci} style={{ padding: '6px 10px', borderBottom: '1px solid var(--hairline)', whiteSpace: 'nowrap' }}>{formatCell(cell)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </main>
  )
}
