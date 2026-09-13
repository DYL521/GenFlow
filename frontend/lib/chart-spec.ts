// Data-driven chart layer. A ChartSpec describes a chart declaratively — type +
// data columns + editable labels + options — so one renderer draws any of them
// and users can re-label / re-angle without re-running R. `specToEChartsOption`
// is pure (spec + rows → ECharts option), unit-tested without a DOM. Adding a
// new chart is a new spec (see lib/report-charts.ts), not new rendering code.

export type ChartType = 'volcano' | 'barh' | 'barGrouped' | 'bubble' | 'line' | 'scatter'
export type Row = Record<string, string | number>

export interface ChartSpec {
  type: ChartType
  x: string
  y: string
  /** Column to split series by (barGrouped). */
  series?: string
  labels: { title?: string; xTitle?: string; yTitle?: string }
  options?: {
    lfc?: number
    p?: number
    topN?: number
    sortBy?: string
    ascending?: boolean
    transform?: 'neglog10' | 'none'
    color?: string        // single-series bar/line/bubble color
    upColor?: string      // volcano up
    downColor?: string    // volcano down
    palette?: string[]    // categorical palette (grouped series color cycle)
    stack?: boolean       // grouped bar → stacked
    sizeBy?: string       // bubble point size column
  }
}

function num(v: unknown): number {
  const n = typeof v === 'number' ? v : parseFloat(String(v))
  return Number.isFinite(n) ? n : NaN
}
function uniq(xs: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const x of xs) if (!seen.has(x)) { seen.add(x); out.push(x) }
  return out
}
const neglog10 = (p: number) => -Math.log10(Math.max(p, 1e-300))

const AXIS_V = (name?: string, gap = 28) => ({ type: 'value', name, nameLocation: 'middle', nameGap: gap })

/** Pure: build an ECharts option object from a spec + data rows. */
export function specToEChartsOption(spec: ChartSpec, rows: Row[]): Record<string, unknown> {
  const title = spec.labels.title ? { text: spec.labels.title, left: 'center' } : undefined
  const grid = { containLabel: true }
  const palette = spec.options?.palette
  // Global palette drives the categorical series color cycle (grouped bars);
  // per-chart color overrides always win.
  const color = palette && palette.length ? { color: palette } : {}

  if (spec.type === 'volcano') {
    const lfc = spec.options?.lfc ?? 1
    const pcut = spec.options?.p ?? 0.05
    const up = spec.options?.upColor ?? palette?.[0] ?? '#d62728'
    const down = spec.options?.downColor ?? palette?.[1] ?? '#1f77b4'
    const b: Record<'Up' | 'Down' | 'NS', number[][]> = { Up: [], Down: [], NS: [] }
    for (const r of rows) {
      const x = num(r[spec.x]); const padj = num(r[spec.y])
      if (!Number.isFinite(x) || !Number.isFinite(padj)) continue
      const cat = padj < pcut && Math.abs(x) >= lfc ? (x > 0 ? 'Up' : 'Down') : 'NS'
      b[cat].push([x, neglog10(padj)])
    }
    return {
      title, tooltip: { trigger: 'item' }, legend: { top: title ? 26 : 6 }, grid,
      xAxis: AXIS_V(spec.labels.xTitle), yAxis: AXIS_V(spec.labels.yTitle, 44),
      series: [
        { name: 'Up', type: 'scatter', large: true, symbolSize: 5, itemStyle: { color: up }, data: b.Up },
        { name: 'Down', type: 'scatter', large: true, symbolSize: 5, itemStyle: { color: down }, data: b.Down },
        { name: 'NS', type: 'scatter', large: true, symbolSize: 4, itemStyle: { color: '#c8c8c8' }, data: b.NS },
      ],
    }
  }

  // Horizontal bar — enrichment (GO/KEGG top terms) / GSEA. y=category column,
  // x=value column (optionally -log10 transformed). Sorted, top-N, top on top.
  if (spec.type === 'barh') {
    const topN = spec.options?.topN ?? 15
    const sortBy = spec.options?.sortBy ?? spec.x
    const asc = spec.options?.ascending ?? false
    const sorted = [...rows].sort((a, z) => (num(a[sortBy]) - num(z[sortBy])) * (asc ? 1 : -1)).slice(0, topN)
    const tx = spec.options?.transform === 'neglog10' ? neglog10 : (v: number) => v
    const cats = sorted.map((r) => String(r[spec.y]))
    const vals = sorted.map((r) => tx(num(r[spec.x])))
    return {
      title, tooltip: { trigger: 'item' }, grid: { ...grid, left: 8 },
      xAxis: AXIS_V(spec.labels.xTitle),
      yAxis: { type: 'category', data: cats.slice().reverse(), name: spec.labels.yTitle },
      series: [{ type: 'bar', data: vals.slice().reverse(), itemStyle: { color: spec.options?.color ?? palette?.[0] ?? '#4c78a8' } }],
    }
  }

  // Bubble / dotplot — enrichment: y=term (top-N), x=value, point size ∝ a count
  // column. A common alternative "angle" for GO/KEGG.
  if (spec.type === 'bubble') {
    const topN = spec.options?.topN ?? 15
    const sortBy = spec.options?.sortBy ?? spec.x
    const asc = spec.options?.ascending ?? false
    const sorted = [...rows].sort((a, z) => (num(a[sortBy]) - num(z[sortBy])) * (asc ? 1 : -1)).slice(0, topN)
    const tx = spec.options?.transform === 'neglog10' ? neglog10 : (v: number) => v
    const sizeCol = spec.options?.sizeBy
    const sizes = sizeCol ? sorted.map((r) => num(r[sizeCol])).filter(Number.isFinite) : []
    const maxSize = Math.max(1, ...sizes)
    const data = sorted.map((r) => ({
      value: [tx(num(r[spec.x])), String(r[spec.y])] as [number, string],
      symbolSize: sizeCol ? 8 + (num(r[sizeCol]) / maxSize) * 26 : 12,
    }))
    return {
      title, tooltip: { trigger: 'item' }, grid: { ...grid, left: 8 },
      xAxis: AXIS_V(spec.labels.xTitle),
      yAxis: { type: 'category', data: sorted.map((r) => String(r[spec.y])).reverse(), name: spec.labels.yTitle },
      series: [{ type: 'scatter', data, itemStyle: { color: spec.options?.color ?? palette?.[0] ?? '#4c78a8' } }],
    }
  }

  // Grouped bar — proportions: category = x (e.g. cell_type), one series per
  // distinct `series` value (e.g. group), value = y (e.g. pct).
  if (spec.type === 'barGrouped') {
    const cats = uniq(rows.map((r) => String(r[spec.x])))
    const groups = spec.series ? uniq(rows.map((r) => String(r[spec.series!]))) : ['value']
    const lookup: Record<string, Record<string, number>> = {}
    for (const r of rows) {
      const c = String(r[spec.x]); const g = spec.series ? String(r[spec.series]) : 'value'
      ;(lookup[c] ??= {})[g] = num(r[spec.y])
    }
    return {
      title, ...color, tooltip: { trigger: 'axis' }, legend: { top: title ? 26 : 6 }, grid,
      xAxis: { type: 'category', data: cats, name: spec.labels.xTitle, axisLabel: { rotate: cats.length > 6 ? 30 : 0 } },
      yAxis: AXIS_V(spec.labels.yTitle, 44),
      series: groups.map((g) => ({ name: g, type: 'bar', stack: spec.options?.stack ? 'total' : undefined, data: cats.map((c) => lookup[c]?.[g] ?? 0) })),
    }
  }

  if (spec.type === 'line') {
    const sorted = [...rows].sort((a, z) => num(a[spec.x]) - num(z[spec.x]))
    return {
      title, tooltip: { trigger: 'axis' }, grid,
      xAxis: { type: 'category', data: sorted.map((r) => String(r[spec.x])), name: spec.labels.xTitle },
      yAxis: AXIS_V(spec.labels.yTitle, 44),
      series: [{ type: 'line', smooth: true, showSymbol: false, itemStyle: { color: spec.options?.color ?? palette?.[0] ?? '#4c78a8' }, data: sorted.map((r) => num(r[spec.y])) }],
    }
  }

  return {
    title, ...color, tooltip: { trigger: 'item' }, grid,
    xAxis: AXIS_V(spec.labels.xTitle), yAxis: AXIS_V(spec.labels.yTitle, 44),
    series: [{ type: 'scatter', large: true, symbolSize: 5, data: rows.map((r) => [num(r[spec.x]), num(r[spec.y])]) }],
  }
}
