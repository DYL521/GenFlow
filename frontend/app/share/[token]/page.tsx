'use client'
import { useEffect, useState } from 'react'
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

export default function SharedReviewPage() {
  const params = useParams()
  const token = typeof params.token === 'string' ? params.token : ''
  const [lang, setLang] = useState<'zh' | 'en'>('zh')
  const [data, setData] = useState<SharedSummaryResp | null>(null)
  const [assets, setAssets] = useState<SharedAssetsResp | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [selectedTable, setSelectedTable] = useState<string>('')
  const [tableData, setTableData] = useState<TablePreview | null>(null)

  useEffect(() => {
    if (!token) return
    let alive = true
    Promise.all([
      fetch(`/api/share/${encodeURIComponent(token)}/summary`).then(async (r) => {
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || 'Link unavailable')
        return r.json() as Promise<SharedSummaryResp>
      }),
      fetch(`/api/share/${encodeURIComponent(token)}/assets`).then((r) => (r.ok ? r.json() as Promise<SharedAssetsResp> : { figures: [], tables: [] })),
    ])
      .then(([sumResp, assetResp]) => {
        if (!alive) return
        setData(sumResp)
        setAssets(assetResp)
        if (assetResp.tables.length > 0) setSelectedTable(assetResp.tables[0])
      })
      .catch((e: Error) => {
        if (alive) setError(e.message)
      })
    return () => { alive = false }
  }, [token])

  useEffect(() => {
    if (!token || !selectedTable) return
    let alive = true
    fetch(`/api/share/${encodeURIComponent(token)}/tables/${encodeURIComponent(selectedTable)}?limit=30`)
      .then((r) => (r.ok ? r.json() as Promise<TablePreview> : null))
      .then((d) => { if (alive) setTableData(d) })
      .catch(() => { if (alive) setTableData(null) })
    return () => { alive = false }
  }, [token, selectedTable])

  if (error) {
    return (
      <main style={{ maxWidth: 680, margin: '80px auto', padding: 24, textAlign: 'center' }}>
        <h1 style={{ fontSize: 22, marginBottom: 10 }}>GenFlow · 只读审稿链接不可用</h1>
        <p style={{ color: 'var(--ink-mid)' }}>{error}</p>
      </main>
    )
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
  const zh = lang === 'zh'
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
          <button
            type="button"
            onClick={() => setLang(zh ? 'en' : 'zh')}
            style={{ padding: '5px 10px', borderRadius: 6, border: '1px solid var(--border-strong)', background: 'transparent', cursor: 'pointer', fontSize: 12 }}
          >
            {zh ? 'EN' : '中文'}
          </button>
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
              onChange={(e) => setSelectedTable(e.target.value)}
              style={{ padding: '6px 10px', borderRadius: 8, border: '1px solid var(--border-strong)', fontSize: 13 }}
            >
              {assets!.tables.map((t) => (
                <option key={t} value={t}>{captionForTable(t, lang)} ({t})</option>
              ))}
            </select>
          </div>
          {tableData && (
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
