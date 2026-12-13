// Pure helpers for the result page: captions, provenance, table formatting.

export function preferredColumns(filename: string, columns: string[]) {
  if (!columns.length) return ['']
  const geneCol = columns[0] === '' ? [''] : []
  if (filename.startsWith('08_deg_')) {
    return [...geneCol, 'avg_log2FC', 'pct.1', 'pct.2', 'p_val_adj'].filter((c) => columns.includes(c))
  }
  if (filename.startsWith('08_go_') || filename.startsWith('08_kegg_') || filename.startsWith('08_reactome_')) {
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
  if (base.startsWith('08_go_') || base.startsWith('08_kegg_') || base.startsWith('08_reactome_') || base.startsWith('08_gsea_go_')) {
    const kind = base.startsWith('08_go_')
      ? 'GO Biological Process ORA'
      : base.startsWith('08_kegg_')
        ? 'KEGG ORA'
        : base.startsWith('08_reactome_')
          ? 'Reactome Pathway ORA'
          : 'GSEA GO Biological Process'
    const cell = base.replace(/^08_(go|kegg|reactome|gsea_go)_/, '').split('_')[0]
    const comp = base.replace(/^08_(go|kegg|reactome|gsea_go)_[^_]+_?/, '').replaceAll('_', ' ')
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
  if (base.startsWith('08_reactome_')) return lang === 'zh' ? `${clean} Reactome 通路富集表` : `${clean} Reactome pathway table`
  if (base.startsWith('08_gsea_go_')) return lang === 'zh' ? `${clean} GSEA GO-BP 结果表` : `${clean} GSEA GO-BP table`
  if (base.startsWith('08_progeny_')) return lang === 'zh' ? `${clean} PROGENy 信号通路活性表` : `${clean} PROGENy pathway activity table`
  if (base.startsWith('08_tf_activity_')) return lang === 'zh' ? `${clean} CollecTRI 转录因子活性表` : `${clean} CollecTRI TF activity table`
  if (base === '02_dissociation_summary') return lang === 'zh' ? '各样本解离应激汇总表' : 'Per-sample dissociation stress summary'
  if (base === '05_cluster_quality') return lang === 'zh' ? '聚类轮廓系数与纯度质量表' : 'Cluster silhouette & purity quality table'
  if (base === '06_singler_scores') return lang === 'zh' ? 'SingleR 参考图谱交叉验证表' : 'SingleR reference cross-check table'
  if (base === '06_milo_da_results') return lang === 'zh' ? 'miloR 邻域差异丰度检验表' : 'miloR neighborhood differential abundance table'
  if (base === '06_all_markers_wilcox') return lang === 'zh' ? '全部聚类 Marker 基因表' : 'All cluster marker genes'
  if (base.endsWith('_trajectory_genes')) return lang === 'zh' ? `${base.replaceAll('_', ' ')} 拟时序动态基因表` : `${base.replaceAll('_', ' ')} trajectory dynamic genes`
  if (base.endsWith('_pseudotime_summary')) return lang === 'zh' ? `${base.replaceAll('_', ' ')} 拟时序汇总表` : `${base.replaceAll('_', ' ')} pseudotime summary`
  if (base.endsWith('_modules')) return lang === 'zh' ? `${base.replaceAll('_', ' ')} 功能模块评分表` : `${base.replaceAll('_', ' ')} functional module scores`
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

export interface MethodsSummaryInput {
  samples?: number | null
  total_cells?: number | null
  input_cells?: number | null
  qc_cells?: number | null
  reviewed_cells?: number | null
  retained_pct?: number | null
  clusters?: number | null
  cell_types?: number | null
  cellchat_skipped?: boolean
  lr_pairs?: number | null
  step_params?: Array<{ step: number; params?: Record<string, unknown>; source?: string }>
  gene_harmonization?: { harmonized?: boolean; n_symbols_remapped?: number; n_genes_common?: number } | null
}

export function cellSummary(summary: MethodsSummaryInput | undefined, lang: 'zh' | 'en') {
  const zh = lang === 'zh'
  const stages = [
    { label: zh ? '输入细胞' : 'Input cells', count: summary?.input_cells },
    { label: zh ? '质控后细胞' : 'After QC', count: summary?.qc_cells },
    { label: zh ? '注释确认后细胞' : 'After review', count: summary?.reviewed_cells },
  ]
  const available = stages.filter(stage => stage.count != null)
  const headline = available.at(-1) ?? {
    label: zh ? '细胞数（摘要）' : 'Cells (summary)', count: summary?.total_cells,
  }
  return { stages, headline, hasStages: available.length > 0 }
}

// Only cite tools explicitly represented in the audited settings. A recorded
// setting is not proof of successful execution, a fallback, or human review.
type CitationKey = keyof typeof bibliography

function methodEvidence(summary: MethodsSummaryInput, lang: 'zh' | 'en') {
  const zh = lang === 'zh'
  const sections: string[] = []
  const citations = new Set<CitationKey>()
  const missing: number[] = []
  const steps = Array.isArray(summary.step_params) ? summary.step_params : []
  for (let step = 1; step <= 11; step++) {
    if (step === 7 && summary.cellchat_skipped === true) continue
    const matches = steps.filter(e => e?.step === step)
    const entry = matches.length === 1 ? matches[0] : undefined
    const p = entry?.params
    if (entry?.source !== 'audit' || !p || typeof p !== 'object' || Array.isArray(p) || !Object.keys(p).length) {
      missing.push(step)
      continue
    }
    const items: string[] = []
    const add = (text: string, key?: CitationKey) => {
      items.push(text)
      if (key) citations.add(key)
    }
    const fields = (...keys: string[]) => {
      for (const key of keys) {
        const value = p[key]
        if ((typeof value === 'number' && Number.isFinite(value)) ||
            (typeof value === 'string' && value.trim())) add(`${key} = ${value}`)
      }
    }
    if (p.enabled === false) {
      add(zh ? '配置为关闭' : 'Disabled in settings')
    } else if (step === 2) {
      fields('min_genes', 'max_genes', 'max_mt_pct')
      if (p.doublet_removal === true) add('doublet_removal = true')
      if (p.ambient_rna_removal === true) add('ambient_rna_removal = true')
      if (p.qc_method === 'scater_mad') add('scater MAD', 'mccarthy2017scater')
      if (p.dissociation_score === true) add(zh ? '解离应激评分' : 'dissociation stress score')
    } else if (step === 3) {
      fields('method', 'n_variable_features')
    } else if (step === 4) {
      if (p.integration_method === 'fastmnn') add('fastMNN', 'haghverdi2018fastmnn')
      else if (p.integration_method === 'harmony' || (p.integration_method == null && p.enable_harmony === true)) {
        add('Harmony' + (typeof p.theta === 'number' ? ` (theta = ${p.theta})` : ''), 'korsunsky2019harmony')
      }
      if (p.compute_lisi === true) add(zh ? 'iLISI 与 cLISI' : 'iLISI and cLISI')
    } else if (step === 5) {
      fields('n_pcs', 'cluster_algo', 'resolution')
    } else if (step === 6) {
      fields('min_pct', 'min_logfc')
      if (p.singler_enable === true) add('SingleR' + (p.singler_ref ? ` (${p.singler_ref})` : ''), 'aran2019singler')
      if (p.milo_enable === true) add('miloR', 'dann2022milor')
    } else if (step === 7) {
      fields('database')
      if (summary.cellchat_skipped === false && typeof summary.lr_pairs === 'number' && summary.lr_pairs > 0) {
        add('CellChat', 'jin2021cellchat')
      }
    } else if (step === 8) {
      fields('pvalue_cutoff', 'qvalue_cutoff', 'p_adj_method')
      if (p.decoupler_enable === true) add('decoupleR', 'badiaimompel2022decoupler')
    } else if (step >= 9) {
      if (p.module_score_method === 'ucell') add('UCell', 'andreatta2021ucell')
      if (p.trajectory_enable === true) add('slingshot', 'street2018slingshot')
    }
    if (items.length) sections.push((zh ? `步骤 ${step} · ` : `Step ${step} · `) + items.join(' · '))
  }
  return { sections, citations, missing }
}

export function generateMaterialsMethods(summary: MethodsSummaryInput | undefined, lang: 'zh' | 'en'): string {
  if (!summary) return ''
  const zh = lang === 'zh'
  const { sections, missing } = methodEvidence(summary, lang)
  const lines = [zh
    ? '方法核对清单（非定稿）。审计参数不能证明执行成功或已完成人工复核，引用前请核对运行记录。'
    : 'Methods checklist for review. Audited settings do not confirm execution or human review. Verify the run before citing.']
  const stats: string[] = []
  const { stages, headline, hasStages } = cellSummary(summary, lang)
  for (const { label, count } of hasStages ? stages : [headline]) {
    if (count != null) stats.push(`${label} ${count.toLocaleString('en-US')}`)
  }
  for (const [key, label] of [
    ['samples', zh ? '样本' : 'Samples'], ['total_cells', zh ? '细胞（摘要值）' : 'Cells (summary)'],
    ['clusters', zh ? '聚类' : 'Clusters'], ['cell_types', zh ? '细胞类型' : 'Cell types'],
  ] as const) {
    const value = summary[key]
    if (typeof value === 'number' && Number.isFinite(value)) stats.push(`${label} ${value.toLocaleString('en-US')}`)
  }
  if (summary.retained_pct != null) stats.push(`${zh ? '保留率' : 'Retention'} ${summary.retained_pct}%`)
  if (stats.length) lines.push(stats.join(' · '))
  if (summary.gene_harmonization?.harmonized === true) {
    const n = summary.gene_harmonization.n_genes_common
    lines.push((zh ? '基因对齐记录' : 'Gene harmonization record') + (n != null ? ` · ${zh ? '共同基因' : 'Common genes'} ${n.toLocaleString('en-US')}` : ''))
  }
  if (summary.cellchat_skipped === true) lines.push(zh ? '步骤 7 · 已跳过' : 'Step 7 · Skipped')
  if (sections.length) lines.push((zh ? '审计参数摘录' : 'Selected audited settings') + '\n' + sections.join('\n'))
  else lines.push(zh ? '没有可摘录的审计参数，无法核验具体方法。' : 'No reportable audited settings. Methods cannot be verified.')
  if (sections.length && missing.length) lines.push((zh ? '缺少可核验参数的步骤（可能未运行）' : 'Steps without verifiable settings (may not have run)') + ' · ' + missing.join(', '))
  return lines.join('\n\n')
}

export function generateBibtexCitations(summary?: MethodsSummaryInput): string {
  if (!summary) return ''
  const { citations } = methodEvidence(summary, 'en')
  if (!citations.size) return ''
  return '% Candidate references from recorded settings. Verify execution before citing.\n' +
    Array.from(citations, key => bibliography[key]).join('\n\n') + '\n'
}

const bibliography = {
  korsunsky2019harmony: `@article{korsunsky2019harmony,
  title   = {Fast, sensitive and accurate integration of single-cell data with Harmony},
  author  = {Korsunsky, Ilya and Millard, Nghia and Fan, Jean and Slowikowski, Kamil and Zhang, Fan and Wei, Kevin and Baglaenko, Yuriy and Brenner, Michael and Loh, Po-ru and Raychaudhuri, Soumya},
  journal = {Nature Methods},
  year    = {2019},
  volume  = {16},
  pages   = {1289--1296}
}`,
  jin2021cellchat: `@article{jin2021cellchat,
  title   = {Inference and analysis of cell-cell communication using CellChat},
  author  = {Jin, Suoqin and Guerrero-Juarez, Christian F. and Zhang, Lihua and Chang, Ivan and Ramos, Raul and Kuan, Chen-Hsiang and Myung, Peggy and Plikus, Maksim V. and Nie, Qing},
  journal = {Nature Communications},
  year    = {2021},
  volume  = {12},
  pages   = {1088}
}`,
  mccarthy2017scater: `@article{mccarthy2017scater,
  title   = {Scater: pre-processing, quality control, normalization and visualization of single-cell RNA-seq data in R},
  author  = {McCarthy, Davis J. and Campbell, Kieran R. and Lun, Aaron T. L. and Wills, Quin F.},
  journal = {Bioinformatics},
  year    = {2017},
  volume  = {33},
  pages   = {1179--1186}
}`,
  haghverdi2018fastmnn: `@article{haghverdi2018fastmnn,
  title   = {Batch effects in single-cell RNA-sequencing data are corrected by matching mutual nearest neighbors},
  author  = {Haghverdi, Laleh and Lun, Aaron T. L. and Morgan, Michael D. and Marioni, John C.},
  journal = {Nature Biotechnology},
  year    = {2018},
  volume  = {36},
  pages   = {421--427}
}`,
  aran2019singler: `@article{aran2019singler,
  title   = {Reference-based analysis of lung single-cell sequencing reveals a transitional profibrotic macrophage},
  author  = {Aran, Dvir and Looney, Agnieszka P. and Liu, Leqian and Wu, Esther and Fong, Valerie and Hsu, Austin and Chak, Suzanna and Naikawadi, Ram P. and Wolters, Paul J. and Abate, Adam R. and Butte, Atul J. and Bhattacharya, Mallar},
  journal = {Nature Immunology},
  year    = {2019},
  volume  = {20},
  pages   = {163--172}
}`,
  dann2022milor: `@article{dann2022milor,
  title   = {Differential abundance testing on single-cell data using k-nearest neighbor graphs},
  author  = {Dann, Emma and Henderson, Neil C. and Teichmann, Sarah A. and Morgan, Michael D. and Marioni, John C.},
  journal = {Nature Biotechnology},
  year    = {2022},
  volume  = {40},
  pages   = {245--253}
}`,
  badiaimompel2022decoupler: `@article{badiaimompel2022decoupler,
  title   = {decoupleR: ensemble of computational methods to infer biological activities from omics data},
  author  = {Badia-i-Mompel, Pau and Velez Santiago, Jesus and Braunger, Jana and Geiss, Celina and Dimitrov, Daniel and Muller-Dott, Sophia and Taus, Petr and Dugourd, Aurelien and Holland, Christian H. and Ramirez Flores, Ricardo O. and Saez-Rodriguez, Julio},
  journal = {Bioinformatics Advances},
  year    = {2022},
  volume  = {2},
  pages   = {vbac016}
}`,
  andreatta2021ucell: `@article{andreatta2021ucell,
  title   = {UCell: Robust and scalable single-cell gene signature scoring},
  author  = {Andreatta, Massimo and Carmona, Santiago J.},
  journal = {Computational and Structural Biotechnology Journal},
  year    = {2021},
  volume  = {19},
  pages   = {3796--3798}
}`,
  street2018slingshot: `@article{street2018slingshot,
  title   = {Slingshot: cell lineage and pseudotime inference for single-cell transcriptomics},
  author  = {Street, Kelly and Risso, Davide and Fletcher, Russell B. and Das, Diya and Ngai, John and Yosef, Nir and Purdom, Elizabeth and Dudoit, Sandrine},
  journal = {BMC Genomics},
  year    = {2018},
  volume  = {19},
  pages   = {477}
}`,
}

export function evidenceTime(value: string | null | undefined, zh: boolean) {
  if (!value || !/(Z|[+-]\d\d:\d\d)$/.test(value) || !Number.isFinite(Date.parse(value))) {
    return zh ? '未记录' : 'Not recorded'
  }
  return new Date(value).toISOString().slice(0, 19).replace('T', ' ') + ' UTC'
}

// Mirror step 08's filename escaping. Match the entire name to avoid splitting
// cell types and groups on underscores or silently resolving collisions.
export function comparisonEvidence(tables: string[], groups: string[], types: string[]) {
  const safe = (name: string) => name.replace(/[^A-Za-z0-9_-]/gu, '_')
  const files = tables.filter(f => /^08_deg_.+\.csv$/.test(f)).sort()
  const candidates = new Map<string, Set<string>>(files.map(f => [f, new Set<string>()]))
  for (const type of types) {
    const prefix = '08_deg_' + type.replace(/ /g, '_')
    for (const left of groups) {
      for (const right of groups) {
        if (left === right) continue
        candidates.get(prefix + '_' + safe(left) + '_vs_' + safe(right) + '.csv')?.add(left + ' vs ' + right)
      }
    }
  }
  const rows = new Map<string, string[]>()
  for (const [file, matches] of candidates) {
    const label = matches.size === 1 ? [...matches][0] : ''
    if (!rows.has(label)) rows.set(label, [])
    rows.get(label)!.push(file)
  }
  return Array.from(rows, ([label, files]) => ({ label, files }))
}

export function tableScope(matches: number, total: number, zh: boolean) {
  return zh
    ? `匹配 ${matches} 行，共 ${total} 行。下载包含全部 ${total} 行。`
    : `${matches} of ${total} rows match. Download includes all ${total} rows.`
}

export function matchesChapter(item: { label: string; num: string }, query: string) {
  const text = (item.num + ' ' + item.label).normalize('NFKC').toLowerCase()
  return query.normalize('NFKC').trim().toLowerCase().split(/\s+/).every(term => text.includes(term))
}
