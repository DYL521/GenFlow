'use client'
import { useEffect, useRef, useState } from 'react'
import { BarChart3, Download, Image as ImageIcon, RotateCcw } from 'lucide-react'
import { ResultImage } from '@/components/business/ResultImage'
import { DataChart } from '@/components/business/DataChart'
import { getProjectTable } from '@/lib/api'
import type { ChartSpec, Row } from '@/lib/chart-spec'
import { CHART_BUILDERS, CHART_VIEWS, type ChartKind, type ChartOverride } from '@/lib/report-charts'

// Interactive core: fetch a figure's backing CSV and render it as an editable
// ECharts chart. Edits (axis/title labels, volcano/top-N thresholds) are lifted
// to `onOverrideChange` when provided (report config → travels with download and
// cloud), else fall back to localStorage. Used inline in ReportFigure and
// standalone via ReportChart.
export function InlineChart({
  projectId, file, kind, height = 360, lang = 'zh', override, onOverrideChange, palette, baseX,
}: {
  projectId: string
  file: string
  kind: ChartKind
  height?: number
  lang?: 'zh' | 'en'
  override?: ChartOverride
  onOverrideChange?: (o: ChartOverride) => void
  palette?: string[]
  baseX?: string  // figure-specific category column (e.g. subtype proportions)
}) {
  const controlled = !!onOverrideChange
  const storageKey = `gf.chart.${projectId}.${file}`
  const build = (over?: Partial<ChartSpec>) => {
    const o: Partial<ChartSpec> = { ...over }
    if (baseX && !o.x) o.x = baseX
    return CHART_BUILDERS[kind](o)
  }
  const [rows, setRows] = useState<Row[] | null>(null)
  const [error, setError] = useState('')
  const [spec, setSpec] = useState<ChartSpec>(() => {
    if (override) return build(override)
    try {
      const raw = localStorage.getItem(storageKey)
      if (raw) return build(JSON.parse(raw))
    } catch { /* fall back to default */ }
    return build()
  })
  const views = CHART_VIEWS[kind]

  useEffect(() => {
    let alive = true
    setError('')
    setRows(null)
    ;(async () => {
      try {
        const acc: Row[] = []
        for (let offset = 0; offset < 20000; offset += 300) {
          const t = await getProjectTable(projectId, file, 300, offset)
          acc.push(...(t.rows as unknown as Row[]))
          if (!t.rows.length || acc.length >= (t.filtered_rows ?? t.total_rows ?? acc.length)) break
        }
        if (alive) setRows(acc)
      } catch (e) {
        if (alive) setError((e as Error).message || 'unknown error')
      }
    })()
    return () => { alive = false }
  }, [projectId, file])

  // Persist edits: to the report config (controlled) or localStorage (fallback).
  const persist = (s: ChartSpec) => {
    const o: ChartOverride = { type: s.type, x: s.x, labels: s.labels, options: s.options }
    if (controlled) onOverrideChange!(o)
    else { try { localStorage.setItem(storageKey, JSON.stringify(o)) } catch { /* ignore */ } }
  }
  const update = (fn: (s: ChartSpec) => ChartSpec) => setSpec((s) => { const n = fn(s); persist(n); return n })
  const setLabel = (k: 'title' | 'xTitle' | 'yTitle', v: string) => update((s) => ({ ...s, labels: { ...s.labels, [k]: v } }))
  const setColor = (k: 'color' | 'upColor' | 'downColor', v: string) => update((s) => ({ ...s, options: { ...s.options, [k]: v } }))
  // Current alternative view + switcher (e.g. enrichment bar↔bubble, grouped↔stacked).
  const currentView = views?.find((v) => v.type === spec.type && (v.options?.stack ?? false) === (spec.options?.stack ?? false))?.id ?? views?.[0]?.id
  const pickView = (id: string) => {
    const v = views?.find((x) => x.id === id); if (!v) return
    update((s) => ({ ...s, type: v.type, x: v.x ?? s.x, options: { ...s.options, ...v.options } }))
  }
  // Inject the global palette (per-chart color overrides in spec.options win).
  const renderSpec: ChartSpec = { ...spec, options: { ...spec.options, palette } }
  const chartWrapRef = useRef<HTMLDivElement>(null)
  const reset = () => {
    if (controlled) onOverrideChange!({})
    else { try { localStorage.removeItem(storageKey) } catch { /* ignore */ } }
    setSpec(build())
  }
  const exportSvg = () => {
    const svg = chartWrapRef.current?.querySelector('svg')
    if (!svg) return
    const serialized = new XMLSerializer().serializeToString(svg)
    const blob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${file.replace(/\.csv$/i, '')}_${spec.type}.svg`
    a.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  if (error) return <p role="alert" style={{ fontSize: 13 }}>{(lang === 'zh' ? '数据加载失败：' : 'Data load failed: ') + error}</p>
  if (!rows) return <p role="status" style={{ fontSize: 13, color: 'var(--ink-dim)' }}>{lang === 'zh' ? '加载数据…' : 'Loading data…'}</p>
  return (
    <>
      <div data-chart-ui style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 8 }}>
        {views && views.length > 1 && (
          <label style={{ fontSize: 11, color: 'var(--ink-dim)', display: 'flex', flexDirection: 'column', gap: 2 }}>
            {lang === 'zh' ? '视角' : 'View'}
            <select value={currentView} onChange={(e) => pickView(e.target.value)} style={{ fontSize: 13, padding: '4px 6px', border: '1px solid var(--hairline)', borderRadius: 6, background: 'var(--surface)', color: 'var(--ink)' }}>
              {views.map((v) => <option key={v.id} value={v.id}>{v.label[lang]}</option>)}
            </select>
          </label>
        )}
        <LabelInput label={lang === 'zh' ? '标题' : 'Title'} value={spec.labels.title ?? ''} onChange={(v) => setLabel('title', v)} />
        <LabelInput label={lang === 'zh' ? 'X 轴' : 'X axis'} value={spec.labels.xTitle ?? ''} onChange={(v) => setLabel('xTitle', v)} />
        <LabelInput label={lang === 'zh' ? 'Y 轴' : 'Y axis'} value={spec.labels.yTitle ?? ''} onChange={(v) => setLabel('yTitle', v)} />
        {spec.type === 'volcano' && (
          <label style={{ fontSize: 12, color: 'var(--ink-dim)' }}>
            |log2FC| ≥ {spec.options?.lfc}
            <input type="range" min={0} max={3} step={0.1} value={spec.options?.lfc ?? 1}
              onChange={(e) => update((s) => ({ ...s, options: { ...s.options, lfc: parseFloat(e.target.value) } }))} />
          </label>
        )}
        {spec.type === 'barh' && (
          <label style={{ fontSize: 12, color: 'var(--ink-dim)' }}>
            Top {spec.options?.topN}
            <input type="range" min={5} max={30} step={1} value={spec.options?.topN ?? 15}
              onChange={(e) => update((s) => ({ ...s, options: { ...s.options, topN: parseInt(e.target.value, 10) } }))} />
          </label>
        )}
        {spec.type === 'volcano' ? (
          <>
            <ColorInput label={lang === 'zh' ? '上调' : 'Up'} value={spec.options?.upColor ?? palette?.[0] ?? '#d62728'} onChange={(v) => setColor('upColor', v)} />
            <ColorInput label={lang === 'zh' ? '下调' : 'Down'} value={spec.options?.downColor ?? palette?.[1] ?? '#1f77b4'} onChange={(v) => setColor('downColor', v)} />
          </>
        ) : spec.type !== 'barGrouped' && (
          <ColorInput label={lang === 'zh' ? '颜色' : 'Color'} value={spec.options?.color ?? palette?.[0] ?? '#4c78a8'} onChange={(v) => setColor('color', v)} />
        )}
        <button type="button" onClick={exportSvg} style={resetBtnStyle} title={lang === 'zh' ? '导出矢量 SVG（适合论文排版）' : 'Export vector SVG'}>
          <Download size={12} /> {lang === 'zh' ? '导出 SVG' : 'SVG'}
        </button>
        <button type="button" onClick={reset} style={resetBtnStyle} title={lang === 'zh' ? '恢复默认' : 'Reset'}>
          <RotateCcw size={12} /> {lang === 'zh' ? '重置' : 'Reset'}
        </button>
      </div>
      <div ref={chartWrapRef}>
        <DataChart spec={renderSpec} rows={rows} height={height} />
      </div>
    </>
  )
}

// Standalone figure: static R PNG (default) with a toggle to the interactive
// view. Used by the demo route and anywhere without the report's ReportFigure.
export function ReportChart({
  projectId, file, kind, pngSrc, caption, height = 360, lang = 'zh',
}: {
  projectId: string; file: string; kind: ChartKind; pngSrc: string
  caption?: string; height?: number; lang?: 'zh' | 'en'
}) {
  const [mode, setMode] = useState<'png' | 'chart'>('png')
  return (
    <div>
      <ChartToggle mode={mode} setMode={setMode} lang={lang} />
      {mode === 'png'
        ? <ResultImage src={pngSrc} alt={caption || file} height={height} />
        : <InlineChart projectId={projectId} file={file} kind={kind} height={height} lang={lang} />}
      {caption && <div style={{ fontSize: 12, color: 'var(--ink-dim)', marginTop: 6 }}>{caption}</div>}
    </div>
  )
}

export function ChartToggle({ mode, setMode, lang = 'zh' }: { mode: 'png' | 'chart'; setMode: (m: 'png' | 'chart') => void; lang?: 'zh' | 'en' }) {
  return (
    <div data-chart-ui style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', marginBottom: 6 }}>
      <ToggleBtn active={mode === 'png'} onClick={() => setMode('png')} icon={<ImageIcon size={13} />} label={lang === 'zh' ? '原图' : 'Figure'} />
      <ToggleBtn active={mode === 'chart'} onClick={() => setMode('chart')} icon={<BarChart3 size={13} />} label={lang === 'zh' ? '交互图' : 'Interactive'} />
    </div>
  )
}

const resetBtnStyle: React.CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, padding: '4px 8px',
  border: '1px solid var(--hairline)', borderRadius: 'var(--r-pill)', background: 'var(--surface)',
  color: 'var(--ink-mid)', cursor: 'pointer',
}

function ToggleBtn({ active, onClick, icon, label }: { active: boolean; onClick: () => void; icon: React.ReactNode; label: string }) {
  return (
    <button type="button" aria-pressed={active} onClick={onClick} style={{
      display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, padding: '4px 10px',
      borderRadius: 'var(--r-pill)', cursor: 'pointer', border: '1px solid var(--hairline)',
      background: active ? 'var(--ink)' : 'var(--surface)', color: active ? 'var(--bg)' : 'var(--ink-mid)',
    }}>{icon}{label}</button>
  )
}

function ColorInput({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label style={{ fontSize: 11, color: 'var(--ink-dim)', display: 'flex', flexDirection: 'column', gap: 2, alignItems: 'center' }}>
      {label}
      <input type="color" value={value} onChange={(e) => onChange(e.target.value)}
        style={{ width: 32, height: 26, padding: 0, border: '1px solid var(--hairline)', borderRadius: 6, background: 'none', cursor: 'pointer' }} />
    </label>
  )
}

function LabelInput({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label style={{ fontSize: 11, color: 'var(--ink-dim)', display: 'flex', flexDirection: 'column', gap: 2 }}>
      {label}
      <input value={value} onChange={(e) => onChange(e.target.value)} style={{
        fontSize: 13, padding: '4px 8px', border: '1px solid var(--hairline)', borderRadius: 6,
        background: 'var(--surface)', color: 'var(--ink)', minWidth: 140,
      }} />
    </label>
  )
}
