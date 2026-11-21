// Pure helpers for the result page: captions, provenance, table formatting.

export function preferredColumns(filename: string, columns: string[]) {
  if (!columns.length) return ['']
  const geneCol = columns[0] === '' ? [''] : []
  if (filename.startsWith('08_deg_')) {
    return [...geneCol, 'avg_log2FC', 'pct.1', 'pct.2', 'p_val_adj'].filter((c) => columns.includes(c))
  }
  if (filename.startsWith('08_go_') || filename.startsWith('08_kegg_')) {
    return ['Description', 'GeneRatio', 'BgRatio', 'p.adjust', 'qvalue', 'Count'].filter((c) => columns.includes(c))
  }
  if (filename.startsWith('07_cellchat_lr_pairs')) {
    return ['source', 'target', 'ligand', 'receptor', 'prob', 'pval', 'pathway_name', 'condition'].filter((c) => columns.includes(c))
  }
  if (filename.includes('proportion')) {
    return columns.filter((c) => c !== '').slice(0, 8)
  }
  return columns.filter((c) => c !== '').slice(0, 8)
}

export function columnLabel(filename: string, col: string) {
  if (col === '') return filename.startsWith('08_deg_') ? 'gene' : 'id'
  if (col === 'p_val_adj') return 'padj'
  if (col === 'p.adjust') return 'padj'
  return col
}

export function filenameFromSrc(src: string) {
  return decodeURIComponent(src.split('/').pop()?.split('?')[0] ?? '')
}

export function provenanceForFile(filename: string) {
  const step = filename.match(/^(\d{2})_/)?.[1]
  if (!step) return ''
  const scripts: Record<string, string> = {
    '02': '02_qc_filter.R',
    '03': '03_normalize.R',
    '04': '04_batch_correct.R',
    '05': '05_clustering.R',
    '06': '06_annotation.R',
    '07': '07_cellchat.R',
    '08': '08_enrichment_comp.R',
    '09': '09_ec_subtype.R',
    '10': '10_lsec_subtype.R',
    '11': '11_mac_subtype.R',
  }
  return `Source: Step ${step} · ${scripts[step] ?? `step ${step}`} · ${filename}`
}

export function captionForFigure(filename: string, lang: 'zh' | 'en') {
  const base = filename.replace(/\.png$/, '')
  const parts = base.split('_')
  if (base.startsWith('08_volcano_')) {
    const cell = parts[2]
    const comp = parts.slice(3).join(' ').replace(' vs ', ' vs ')
    return lang === 'zh'
      ? `${cell} 差异表达火山图${comp ? `（${comp}）` : ''}。横轴为 log2 fold change，纵轴为校正显著性，标注基因用于提示主要效应来源。`
      : `${cell} differential-expression volcano${comp ? ` (${comp})` : ''}. The x-axis shows log2 fold change and the y-axis summarizes adjusted statistical significance.`
  }
  if (base.startsWith('08_go_') || base.startsWith('08_kegg_') || base.startsWith('08_gsea_go_')) {
    const kind = base.startsWith('08_go_') ? 'GO Biological Process ORA' : base.startsWith('08_kegg_') ? 'KEGG ORA' : 'GSEA GO Biological Process'
    const cell = base.replace(/^08_(go|kegg|gsea_go)_/, '').split('_')[0]
    const comp = base.replace(/^08_(go|kegg|gsea_go)_[^_]+_?/, '').replaceAll('_', ' ')
    return lang === 'zh'
      ? `${cell} ${kind} 结果${comp ? `（${comp}）` : ''}。图中展示排序靠前的通路或基因集，颜色和点/条形大小对应富集显著性与基因数量或比例。`
      : `${cell} ${kind}${comp ? ` (${comp})` : ''}. Top-ranked pathways or gene sets are shown; color and mark size encode enrichment significance and gene count or ratio.`
  }
  return filename.replace(/_/g, ' ').replace(/\.png$/, '')
}

export function captionForTable(filename: string, lang: 'zh' | 'en') {
  const base = filename.replace(/\.csv$/, '')
  const clean = base.replace(/^08_/, '').replaceAll('_', ' ')
  if (base.startsWith('08_deg_')) return lang === 'zh' ? `${clean} 差异表达结果表` : `${clean} differential-expression table`
  if (base.startsWith('08_go_')) return lang === 'zh' ? `${clean} GO 富集结果表` : `${clean} GO enrichment table`
  if (base.startsWith('08_kegg_')) return lang === 'zh' ? `${clean} KEGG 富集结果表` : `${clean} KEGG enrichment table`
  if (base.startsWith('08_gsea_go_')) return lang === 'zh' ? `${clean} GSEA GO-BP 结果表` : `${clean} GSEA GO-BP table`
  if (base === '06_all_markers_wilcox') return lang === 'zh' ? '全部聚类 Marker 基因表' : 'All cluster marker genes'
  if (base.includes('proportion')) return lang === 'zh' ? `${base.replaceAll('_', ' ')} 比例结果表` : `${base.replaceAll('_', ' ')} proportion table`
  if (base.includes('cellchat')) return lang === 'zh' ? `${base.replaceAll('_', ' ')} 通讯结果表` : `${base.replaceAll('_', ' ')} communication table`
  if (base.includes('markers')) return lang === 'zh' ? `${base.replaceAll('_', ' ')} marker 表` : `${base.replaceAll('_', ' ')} marker table`
  return base.replaceAll('_', ' ')
}

export function captionForCellChat(filename: string, lang: 'zh' | 'en', primaryComparison: string) {
  const suffix = filename
    .replace(/^07_cellchat_(compare_count|diff_network|pathway_scatter|bubble_full|bubble)/, '')
    .replace(/\.png$/, '')
    .replace(/^_/, '')
  const comparison = suffix
    ? suffix.split('_vs_').reverse().join(' vs ')
    : primaryComparison
  if (filename.includes('compare_count')) {
    return lang === 'zh' ? `CellChat 通讯数量与强度对比（${comparison}）。` : `CellChat interaction count and strength comparison (${comparison}).`
  }
  if (filename.includes('diff_network')) {
    return lang === 'zh' ? `CellChat 差异通讯网络（${comparison}）。边颜色表示相对增强方向，边宽表示差异强度。` : `CellChat differential communication network (${comparison}). Edge color marks direction of relative enrichment and edge width marks effect magnitude.`
  }
  if (filename.includes('pathway_scatter')) {
    return lang === 'zh' ? `CellChat 信号通路强度变化散点图（${comparison}）。` : `CellChat pathway-level signaling shift scatter plot (${comparison}).`
  }
  if (filename.includes('bubble_full')) {
    return lang === 'zh' ? `完整显著配体-受体对 Bubble Plot（${comparison}）。横向滚动用于保留 source-target 标签可读性。` : `Full significant ligand-receptor bubble plot (${comparison}); horizontal scrolling preserves source-target label readability.`
  }
  return lang === 'zh' ? `显著配体-受体对 Bubble Plot（${comparison}）。点大小表示通讯概率，颜色表示统计显著性。` : `Significant ligand-receptor bubble plot (${comparison}); point size encodes communication probability and color encodes statistical significance.`
}

export function formatCell(value: unknown) {
  if (value == null || value === '') return '—'
  const str = String(value)
  const n = Number(str)
  if (Number.isFinite(n) && str.trim() !== '') {
    if (Math.abs(n) > 0 && Math.abs(n) < 0.001) return n.toExponential(2)
    if (Math.abs(n) >= 1000) return n.toLocaleString(undefined, { maximumFractionDigits: 1 })
    return n.toLocaleString(undefined, { maximumSignificantDigits: 4 })
  }
  return str
}

export function formatBytes(bytes?: number | null) {
  if (!bytes) return '—'
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`
}

export function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[char] || char))
}
