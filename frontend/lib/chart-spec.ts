// Data-driven chart layer (POC). A ChartSpec describes a chart declaratively —
// type + which data columns + editable labels + options — so a single renderer
// can draw any of them and users can re-label / re-angle without re-running R.
// `specToEChartsOption` is pure (spec + rows → ECharts option) so it's unit
// testable without a DOM. This is the "generic framework" seed: a new chart is a
// new spec, not new rendering code.

export type ChartType = 'volcano' | 'scatter' | 'bar'
export type Row = Record<string, string | number>

export interface ChartSpec {
  type: ChartType
  x: string
  y: string
  labels: { title?: string; xTitle?: string; yTitle?: string }
  options?: { lfc?: number; p?: number; category?: string; value?: string }
}

function num(v: unknown): number {
  const n = typeof v === 'number' ? v : parseFloat(String(v))
  return Number.isFinite(n) ? n : NaN
}

/** Default volcano spec for a DEG table (08_deg_*.csv). */
export function volcanoSpec(over: Partial<ChartSpec> = {}): ChartSpec {
  return {
    type: 'volcano',
    x: over.x ?? 'avg_log2FC',
    y: over.y ?? 'p_val_adj',
    labels: { title: 'Volcano', xTitle: 'log2 fold change', yTitle: '-log10 adj. p', ...(over.labels || {}) },
    options: { lfc: 1, p: 0.05, ...(over.options || {}) },
  }
}

/** Pure: build an ECharts option object from a spec + data rows. */
export function specToEChartsOption(spec: ChartSpec, rows: Row[]): Record<string, unknown> {
  const title = spec.labels.title ? { text: spec.labels.title, left: 'center' } : undefined

  if (spec.type === 'volcano') {
    const lfc = spec.options?.lfc ?? 1
    const pcut = spec.options?.p ?? 0.05
    const buckets: Record<'Up' | 'Down' | 'NS', number[][]> = { Up: [], Down: [], NS: [] }
    for (const r of rows) {
      const x = num(r[spec.x])
      const padj = num(r[spec.y])
      if (!Number.isFinite(x) || !Number.isFinite(padj)) continue
      const y = -Math.log10(Math.max(padj, 1e-300))
      const cat = padj < pcut && Math.abs(x) >= lfc ? (x > 0 ? 'Up' : 'Down') : 'NS'
      buckets[cat].push([x, y])
    }
    return {
      title,
      tooltip: { trigger: 'item' },
      legend: { top: spec.labels.title ? 26 : 6 },
      grid: { containLabel: true },
      xAxis: { type: 'value', name: spec.labels.xTitle, nameLocation: 'middle', nameGap: 28 },
      yAxis: { type: 'value', name: spec.labels.yTitle, nameLocation: 'middle', nameGap: 44 },
      series: [
        { name: 'Up', type: 'scatter', large: true, symbolSize: 5, itemStyle: { color: '#d62728' }, data: buckets.Up },
        { name: 'Down', type: 'scatter', large: true, symbolSize: 5, itemStyle: { color: '#1f77b4' }, data: buckets.Down },
        { name: 'NS', type: 'scatter', large: true, symbolSize: 4, itemStyle: { color: '#c8c8c8' }, data: buckets.NS },
      ],
    }
  }

  if (spec.type === 'bar') {
    const cat = spec.options?.category ?? spec.x
    const val = spec.options?.value ?? spec.y
    return {
      title,
      tooltip: {},
      grid: { containLabel: true },
      xAxis: { type: 'value', name: spec.labels.xTitle },
      yAxis: { type: 'category', name: spec.labels.yTitle, data: rows.map((r) => String(r[cat])) },
      series: [{ type: 'bar', data: rows.map((r) => num(r[val])) }],
    }
  }

  return {
    title,
    tooltip: { trigger: 'item' },
    grid: { containLabel: true },
    xAxis: { type: 'value', name: spec.labels.xTitle, nameLocation: 'middle', nameGap: 28 },
    yAxis: { type: 'value', name: spec.labels.yTitle, nameLocation: 'middle', nameGap: 44 },
    series: [{ type: 'scatter', large: true, symbolSize: 5, data: rows.map((r) => [num(r[spec.x]), num(r[spec.y])]) }],
  }
}
