'use client'
import { useState } from 'react'
import { Button } from '@/components/primitives/Button'
import { Input } from '@/components/primitives/Input'
import { DataChart } from '@/components/business/DataChart'
import { getProjectTable } from '@/lib/api'
import type { ChartSpec, Row } from '@/lib/chart-spec'
import { volcanoSpec } from '@/lib/report-charts'

// POC: proves the data → configurable ECharts → live re-label chain for the
// report's charts. Standalone route so it doesn't touch the in-flight result
// page. Point it at a completed project + a DEG CSV (08_deg_*.csv).
export default function ChartDemoPage() {
  const [projectId, setProjectId] = useState('6aa4042dbc2f1a152ad2d9d8')
  const [file, setFile] = useState('08_deg_EC_disease_vs_control.csv')
  const [rows, setRows] = useState<Row[]>([])
  const [spec, setSpec] = useState<ChartSpec>(() => volcanoSpec())
  const [status, setStatus] = useState('')
  const [loading, setLoading] = useState(false)

  const load = async () => {
    setLoading(true); setStatus(''); setRows([])
    try {
      const acc: Row[] = []
      for (let offset = 0; offset < 20000; offset += 300) {
        const t = await getProjectTable(projectId, file, 300, offset)
        acc.push(...(t.rows as unknown as Row[]))
        if (acc.length >= (t.filtered_rows ?? t.total_rows ?? acc.length)) break
        if (!t.rows.length) break
      }
      setRows(acc)
      setStatus(`${acc.length} rows loaded`)
    } catch (e) {
      setStatus('Load failed — check project id / filename. ' + (e as Error).message)
    } finally { setLoading(false) }
  }

  const patchLabel = (k: 'title' | 'xTitle' | 'yTitle', v: string) =>
    setSpec((s) => ({ ...s, labels: { ...s.labels, [k]: v } }))

  return (
    <div style={{ maxWidth: 900, display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div>
        <h1>Chart POC — volcano (ECharts + ChartSpec)</h1>
        <p style={{ color: 'var(--ink-dim)', fontSize: 13 }}>
          Loads a DEG CSV and renders it client-side. Edit the labels/threshold below — the chart re-renders live,
          proving charts are data-driven and re-labelable without re-running R.
        </p>
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <Input label="Project ID" value={projectId} onChange={(e) => setProjectId(e.target.value)} />
        <Input label="DEG CSV" value={file} onChange={(e) => setFile(e.target.value)} style={{ minWidth: 320 }} />
        <Button onClick={load} loading={loading}>Load data</Button>
      </div>
      {status && <p role="status" style={{ fontSize: 13 }}>{status}</p>}

      {rows.length > 0 && (
        <>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <Input label="Title" value={spec.labels.title ?? ''} onChange={(e) => patchLabel('title', e.target.value)} />
            <Input label="X axis" value={spec.labels.xTitle ?? ''} onChange={(e) => patchLabel('xTitle', e.target.value)} />
            <Input label="Y axis" value={spec.labels.yTitle ?? ''} onChange={(e) => patchLabel('yTitle', e.target.value)} />
            <label style={{ fontSize: 13 }}>
              |log2FC| ≥ {spec.options?.lfc}
              <input type="range" min={0} max={3} step={0.1} value={spec.options?.lfc ?? 1}
                onChange={(e) => setSpec((s) => ({ ...s, options: { ...s.options, lfc: parseFloat(e.target.value) } }))} />
            </label>
          </div>
          <DataChart spec={spec} rows={rows} height={460} />
        </>
      )}
    </div>
  )
}
