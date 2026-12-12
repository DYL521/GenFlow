// Registry of interactive report charts. Each builder returns a default
// ChartSpec for a kind of report figure, wired to the real CSV column names the
// R pipeline emits. The result page passes the concrete CSV filename; the spec
// says how to draw it. Adding an interactive chart = add a builder here.
import type { ChartSpec } from './chart-spec'

const merge = (base: ChartSpec, over?: Partial<ChartSpec>): ChartSpec => ({
  ...base,
  ...over,
  labels: { ...base.labels, ...(over?.labels || {}) },
  options: { ...base.options, ...(over?.options || {}) },
})

/** DEG volcano — 08_deg_*.csv (avg_log2FC, p_val_adj). */
export function volcanoSpec(over?: Partial<ChartSpec>): ChartSpec {
  return merge({
    type: 'volcano', x: 'avg_log2FC', y: 'p_val_adj',
    labels: { title: 'Volcano', xTitle: 'log2 fold change', yTitle: '-log10 adj. p' },
    options: { lfc: 1, p: 0.05 },
  }, over)
}

/** GO/KEGG over-representation — 08_go_*.csv / 08_kegg_*.csv (Description, p.adjust, Count). */
export function enrichBarSpec(over?: Partial<ChartSpec>): ChartSpec {
  return merge({
    type: 'barh', x: 'p.adjust', y: 'Description',
    labels: { title: 'Enriched terms', xTitle: '-log10 adj. p', yTitle: '' },
    options: { topN: 15, sortBy: 'p.adjust', ascending: true, transform: 'neglog10', sizeBy: 'Count', color: '#4c78a8' },
  }, over)
}

/** GSEA — 08_gsea_go_*.csv (Description, NES). Top by |NES|. */
export function gseaBarSpec(over?: Partial<ChartSpec>): ChartSpec {
  return merge({
    type: 'barh', x: 'NES', y: 'Description',
    labels: { title: 'GSEA (NES)', xTitle: 'NES', yTitle: '' },
    options: { topN: 15, sortBy: 'NES', ascending: false, transform: 'none', color: '#e45756' },
  }, over)
}

/** Cell-type proportions by group — 06_celltype_proportion.csv (group, cell_type, pct). */
export function proportionSpec(over?: Partial<ChartSpec>): ChartSpec {
  return merge({
    type: 'barGrouped', x: 'cell_type', y: 'pct', series: 'group',
    labels: { title: 'Cell-type proportions', xTitle: '', yTitle: '% of cells' },
  }, over)
}

/** PCA scree/elbow — 04_pca_variance.csv (PC, pct_variance). */
export function screeSpec(over?: Partial<ChartSpec>): ChartSpec {
  return merge({
    type: 'line', x: 'PC', y: 'pct_variance',
    labels: { title: 'PCA variance', xTitle: 'PC', yTitle: '% variance' },
  }, over)
}

export type ChartKind = 'volcano' | 'enrich' | 'gsea' | 'proportion' | 'scree'

// User's per-chart customization (labels + thresholds), stored on the report
// config keyed by CSV filename — so it travels with the report (download) and
// persists with the rest of the report settings.
export type ChartOverride = { type?: ChartSpec['type']; x?: string; labels?: ChartSpec['labels']; options?: ChartSpec['options'] }

// Global categorical palettes selectable for the whole report (Publication Figure Studio, v2.0).
export const CHART_PALETTES: { id: string; name: { zh: string; en: string }; colors: string[] }[] = [
  { id: 'classic', name: { zh: '经典', en: 'Classic' }, colors: ['#4c78a8', '#f58518', '#54a24b', '#e45756', '#72b7b2', '#ff9da6', '#9d755d', '#bab0ac'] },
  { id: 'colorblind', name: { zh: '色盲友好 (Okabe-Ito)', en: 'Colorblind-safe (Okabe-Ito)' }, colors: ['#0072B2', '#E69F00', '#009E73', '#D55E00', '#CC79A7', '#56B4E9', '#F0E442', '#999999'] },
  { id: 'npg', name: { zh: 'Nature (NPG)', en: 'Nature (NPG)' }, colors: ['#E64B35', '#4DBBD5', '#00A087', '#3C5488', '#F39B7F', '#8491B4', '#91D1C2', '#DC0000'] },
  { id: 'aaas', name: { zh: 'Science (AAAS)', en: 'Science (AAAS)' }, colors: ['#3B4992', '#EE0000', '#008B45', '#631879', '#008280', '#BB0021', '#5F559B', '#A20056'] },
  { id: 'lancet', name: { zh: 'Lancet', en: 'Lancet' }, colors: ['#00468B', '#ED0000', '#42B540', '#0099B4', '#925E9F', '#FDAF91', '#AD002A', '#ADB6B6'] },
  { id: 'jco', name: { zh: 'JCO 肿瘤学', en: 'JCO Oncology' }, colors: ['#0073C2', '#EFC000', '#868686', '#CD534C', '#7AA6DC', '#003C67', '#8F7700', '#3B3B3B'] },
  { id: 'pastel', name: { zh: '柔和', en: 'Pastel' }, colors: ['#a1c9f4', '#ffb482', '#8de5a1', '#ff9f9b', '#d0bbff', '#debb9b', '#fab0e4', '#cfcfcf'] },
]
export const DEFAULT_PALETTE = CHART_PALETTES[0].colors

export const PUBLICATION_EXPORT_PRESETS = [
  { id: 'nature_single', label: { zh: 'Nature 单栏 (89mm · 300 DPI)', en: 'Nature Single-Col (89mm · 300 DPI)' }, widthPx: 1051, heightPx: 788, dpi: 300 },
  { id: 'nature_double', label: { zh: 'Nature 双栏 (183mm · 300 DPI)', en: 'Nature Double-Col (183mm · 300 DPI)' }, widthPx: 2161, heightPx: 1440, dpi: 300 },
  { id: 'high_res_600',  label: { zh: '高精印刷 (600 DPI)', en: 'High-Res Print (600 DPI)' }, widthPx: 3200, heightPx: 2200, dpi: 600 },
] as const

export const CHART_BUILDERS: Record<ChartKind, (over?: Partial<ChartSpec>) => ChartSpec> = {
  volcano: volcanoSpec,
  enrich: enrichBarSpec,
  gsea: gseaBarSpec,
  proportion: proportionSpec,
  scree: screeSpec,
}

// Map a report figure PNG basename to its interactive chart (kind + backing
// CSV), or null when the figure has no data-driven equivalent (UMAP, heatmap,
// CellChat network, …). The report shows a PNG↔interactive toggle only when
// this returns a mapping.
export function chartForFigure(fig: string): { kind: ChartKind; csv: string; x?: string } | null {
  const base = fig.replace(/^.*\//, '')
  if (/^08_volcano_/.test(base)) return { kind: 'volcano', csv: base.replace('volcano', 'deg').replace('.png', '.csv') }
  if (/^08_gsea_go_/.test(base)) return { kind: 'gsea', csv: base.replace('.png', '.csv') }
  if (/^08_(go|kegg)_/.test(base)) return { kind: 'enrich', csv: base.replace('.png', '.csv') }
  if (/^06_celltype_proportion\.png/.test(base)) return { kind: 'proportion', csv: '06_celltype_proportion.csv', x: 'cell_type' }
  if (/^09_ec_proportion/.test(base)) return { kind: 'proportion', csv: '09_ec_proportion.csv', x: 'ec_subtype' }
  if (/^10_lsec_proportion/.test(base)) return { kind: 'proportion', csv: '10_lsec_proportion.csv', x: 'lsec_subtype' }
  if (/^11_mac_proportion/.test(base)) return { kind: 'proportion', csv: '11_mac_proportion.csv', x: 'mac_subtype' }
  if (/^04_elbow_plot\.png/.test(base)) return { kind: 'scree', csv: '04_pca_variance.csv' }
  return null
}

// Alternative "angles" per chart kind — the report shows a view selector when a
// kind has more than one. Picking one patches the spec's type/x/options.
export const CHART_VIEWS: Partial<Record<ChartKind, { id: string; label: { zh: string; en: string }; type: ChartSpec['type']; x?: string; options?: ChartSpec['options'] }[]>> = {
  enrich: [
    { id: 'bar', label: { zh: '条形', en: 'Bar' }, type: 'barh', x: 'p.adjust', options: { transform: 'neglog10' } },
    { id: 'bubble', label: { zh: '气泡点图', en: 'Bubble' }, type: 'bubble', x: 'FoldEnrichment', options: { transform: 'none', sizeBy: 'Count' } },
  ],
  proportion: [
    { id: 'grouped', label: { zh: '分组柱', en: 'Grouped' }, type: 'barGrouped', options: { stack: false } },
    { id: 'stacked', label: { zh: '堆叠柱', en: 'Stacked' }, type: 'barGrouped', options: { stack: true } },
  ],
}
