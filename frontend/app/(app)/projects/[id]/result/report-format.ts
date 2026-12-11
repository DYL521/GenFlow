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
  retained_pct?: number | null
  clusters?: number | null
  cell_types?: number | null
  cellchat_skipped?: boolean
  step_params?: Array<{ step: number; params?: Record<string, unknown>; source?: string }>
  gene_harmonization?: { harmonized?: boolean; n_symbols_remapped?: number; n_genes_common?: number } | null
}

/**
 * Assemble publication-ready Materials & Methods prose strictly from recorded
 * audit parameters and summary statistics (never inventing default values).
 */
export function generateMaterialsMethods(summary: MethodsSummaryInput | undefined, lang: 'zh' | 'en'): string {
  if (!summary) return ''
  const byStep = new Map<number, Record<string, unknown>>()
  for (const entry of summary.step_params ?? []) {
    if (entry.params && Object.keys(entry.params).length > 0) {
      byStep.set(entry.step, entry.params)
    }
  }
  const p2 = byStep.get(2)
  const p3 = byStep.get(3)
  const p4 = byStep.get(4)
  const p5 = byStep.get(5)
  const p6 = byStep.get(6)
  const p7 = byStep.get(7)
  const p8 = byStep.get(8)
  const subtypeParams = [byStep.get(9), byStep.get(10), byStep.get(11)].filter(Boolean) as Record<string, unknown>[]
  const anyUcell = subtypeParams.some((p) => p.module_score_method === 'ucell')
  const anySlingshot = subtypeParams.some((p) => p.trajectory_enable === true)

  const parts: string[] = []
  if (lang === 'zh') {
    const qcBits: string[] = []
    if (summary.samples != null) qcBits.push(`共纳入 ${summary.samples} 个样本`)
    if (p2?.min_genes != null && p2?.max_genes != null) qcBits.push(`保留检测基因数在 ${p2.min_genes}–${p2.max_genes} 范围内的细胞`)
    if (p2?.max_mt_pct != null) qcBits.push(`过滤线粒体基因占比高于 ${p2.max_mt_pct}% 的细胞`)
    if (p2?.doublet_removal) qcBits.push('使用 scDblFinder 识别并去除双细胞')
    if (p2?.ambient_rna_removal) qcBits.push('使用 decontX 校正环境游离 RNA 污染')
    if (p2?.qc_method === 'scater_mad') qcBits.push('使用 scater 多维 MAD 算法按样本自动识别离群细胞')
    if (p2?.dissociation_score === true) qcBits.push('计算 FOS/JUN/HSP 解离应激转录本占比以监控消化伪影')
    if (summary.gene_harmonization?.harmonized) {
      qcBits.push(`跨样本基因矩阵经 Ensembl ID 统一映射（共 ${summary.gene_harmonization.n_genes_common?.toLocaleString() ?? '—'} 个共同基因）`)
    }
    if (summary.total_cells != null) {
      const ret = summary.retained_pct != null ? `（整体留存率 ${summary.retained_pct.toFixed(1)}%）` : ''
      qcBits.push(`质控后最终保留 ${summary.total_cells.toLocaleString()} 个高质量细胞${ret}`)
    }
    if (qcBits.length) parts.push(`单细胞质量控制与预处理：${qcBits.join('；')}。`)

    const normBits: string[] = []
    if (p3?.method) normBits.push(`采用 Seurat ${String(p3.method)} 进行表达矩阵标准化`)
    if (p3?.n_variable_features != null) normBits.push(`筛选前 ${p3.n_variable_features} 个高变基因用于主成分分析`)
    if (p4?.integration_method === 'fastmnn') {
      normBits.push('利用 batchelor::fastMNN 互近邻算法消除样本间批次效应')
    } else if (p4?.enable_harmony || p4?.integration_method === 'harmony') {
      const theta = p4.theta != null ? `（theta = ${p4.theta}）` : ''
      normBits.push(`利用 Harmony${theta} 消除样本间批次效应`)
    }
    if (p4?.compute_lisi === true) {
      normBits.push('通过整合前后 iLISI / cLISI 指标定量评估批次混合度与生物学结构保持度')
    }
    if (p5?.n_pcs != null) normBits.push(`基于前 ${p5.n_pcs} 个主成分构建近邻图并进行 UMAP 降维`)
    if (p5?.resolution != null) {
      const algo = p5.cluster_algo ? `${String(p5.cluster_algo)} ` : ''
      normBits.push(`采用 ${algo}图聚类算法（resolution = ${p5.resolution}）划分细胞簇`)
    }
    if (summary.clusters != null) normBits.push(`共识别 ${summary.clusters} 个细胞簇`)
    if (normBits.length) parts.push(`标准化、去批次与聚类：${normBits.join('；')}。`)

    const annBits: string[] = []
    if (summary.cell_types != null) annBits.push(`结合经典标志基因打分与人工复核，共注释出 ${summary.cell_types} 种主要细胞类型`)
    if (p6?.min_pct != null && p6?.min_logfc != null) {
      annBits.push(`差异标志基因筛选阈值为 min.pct = ${p6.min_pct}、avg_log2FC ≥ ${p6.min_logfc}`)
    }
    annBits.push('组间细胞比例变化采用 speckle::propeller（arcsin 平方根变换）进行统计检验')
    if (p6?.milo_enable === true) {
      annBits.push('同步使用 miloR 在 kNN 邻域图上以供体为生物学重复执行无聚类偏差差异丰度检验（SpatialFDR 校正）')
    }
    parts.push(`细胞类型注释与比例分析：${annBits.join('；')}。`)

    const degBits: string[] = []
    degBits.push('组间差异表达优先以供体/样本为单元构建 pseudobulk 计数矩阵并使用 edgeR 准似然 F 检验（样本数不足时回退至 Wilcoxon 秩和检验）')
    if (p8?.pvalue_cutoff != null || p8?.qvalue_cutoff != null) {
      const pCut = p8?.pvalue_cutoff != null ? `p < ${p8.pvalue_cutoff}` : ''
      const qCut = p8?.qvalue_cutoff != null ? `q < ${p8.qvalue_cutoff}` : ''
      const adj = p8?.p_adj_method ? `（${String(p8.p_adj_method)} 校正）` : ''
      degBits.push(`使用 clusterProfiler 执行 GO-BP、KEGG 与 GSEA 富集分析，显著性阈值设为 ${[pCut, qCut].filter(Boolean).join('、')}${adj}`)
    }
    if (!summary.cellchat_skipped) {
      const db = p7?.database ? `（${String(p7.database)} 数据库）` : ''
      degBits.push(`细胞间配体-受体通讯推断采用 CellChat${db}`)
    }
    if (anyUcell) {
      degBits.push('亚群功能模块活性采用无数据集依赖的 UCell 秩统计打分')
    }
    if (anySlingshot) {
      degBits.push('亚群演化轨迹与动态基因采用 slingshot 拟时序主曲线推断')
    }
    parts.push(`差异表达、通路富集与细胞通讯：${degBits.join('；')}。`)
  } else {
    const qcBits: string[] = []
    if (summary.samples != null) qcBits.push(`A total of ${summary.samples} samples were processed`)
    if (p2?.min_genes != null && p2?.max_genes != null) qcBits.push(`cells expressing ${p2.min_genes}–${p2.max_genes} genes were retained`)
    if (p2?.max_mt_pct != null) qcBits.push(`cells with >${p2.max_mt_pct}% mitochondrial transcripts were excluded`)
    if (p2?.doublet_removal) qcBits.push('doublets were removed with scDblFinder')
    if (p2?.ambient_rna_removal) qcBits.push('ambient RNA contamination was corrected using decontX')
    if (p2?.qc_method === 'scater_mad') qcBits.push('per-sample multivariate MAD outliers were detected with scater')
    if (p2?.dissociation_score === true) qcBits.push('FOS/JUN/HSP dissociation stress scores were quantified per sample')
    if (summary.gene_harmonization?.harmonized) {
      qcBits.push(`cross-sample feature matrices were harmonized by Ensembl gene ID (${summary.gene_harmonization.n_genes_common?.toLocaleString() ?? '—'} shared genes)`)
    }
    if (summary.total_cells != null) {
      const ret = summary.retained_pct != null ? ` (${summary.retained_pct.toFixed(1)}% retention)` : ''
      qcBits.push(`yielding ${summary.total_cells.toLocaleString()} high-quality cells${ret}`)
    }
    if (qcBits.length) parts.push(`Quality control and preprocessing. ${qcBits.join('; ')}.`)

    const normBits: string[] = []
    if (p3?.method) normBits.push(`Counts were normalized using Seurat ${String(p3.method)}`)
    if (p3?.n_variable_features != null) normBits.push(`top ${p3.n_variable_features} highly variable genes were selected for PCA`)
    if (p4?.integration_method === 'fastmnn') {
      normBits.push('batch effects across samples were corrected with batchelor::fastMNN')
    } else if (p4?.enable_harmony || p4?.integration_method === 'harmony') {
      const theta = p4.theta != null ? ` (theta = ${p4.theta})` : ''
      normBits.push(`batch effects across samples were corrected with Harmony${theta}`)
    }
    if (p4?.compute_lisi === true) {
      normBits.push('integration quality was quantified before and after correction using iLISI and cLISI')
    }
    if (p5?.n_pcs != null) normBits.push(`the top ${p5.n_pcs} principal components were used for neighbor graph construction and UMAP embedding`)
    if (p5?.resolution != null) {
      const algo = p5.cluster_algo ? `${String(p5.cluster_algo)} ` : ''
      normBits.push(`${algo}graph-based clustering was performed at resolution ${p5.resolution}`)
    }
    if (summary.clusters != null) normBits.push(`identifying ${summary.clusters} clusters`)
    if (normBits.length) parts.push(`Normalization, integration, and clustering. ${normBits.join('; ')}.`)

    const annBits: string[] = []
    if (summary.cell_types != null) annBits.push(`Canonical marker module scoring with manual curation resolved ${summary.cell_types} major cell types`)
    if (p6?.min_pct != null && p6?.min_logfc != null) {
      annBits.push(`cluster markers were identified with min.pct = ${p6.min_pct} and avg_log2FC >= ${p6.min_logfc}`)
    }
    if (p6?.singler_enable === true) {
      const refName = p6.singler_ref ? ` (${String(p6.singler_ref)})` : ''
      annBits.push(`cluster identities were cross-checked against a celldex reference atlas using SingleR${refName}`)
    }
    annBits.push('cell-type proportion shifts across groups were tested using speckle::propeller with arcsin square-root transformation')
    if (p6?.milo_enable === true) {
      annBits.push('cluster-free kNN neighborhood differential abundance was tested across donors with miloR (SpatialFDR-adjusted)')
    }
    parts.push(`Cell-type annotation and composition testing. ${annBits.join('; ')}.`)

    const degBits: string[] = []
    degBits.push('Differential expression was performed via donor/sample-level pseudobulk aggregation with edgeR quasi-likelihood F-tests (falling back to Wilcoxon rank-sum testing when biological replicates were insufficient)')
    if (p8?.pvalue_cutoff != null || p8?.qvalue_cutoff != null) {
      const pCut = p8?.pvalue_cutoff != null ? `p < ${p8.pvalue_cutoff}` : ''
      const qCut = p8?.qvalue_cutoff != null ? `q < ${p8.qvalue_cutoff}` : ''
      const adj = p8?.p_adj_method ? ` (${String(p8.p_adj_method)} adjustment)` : ''
      degBits.push(`GO Biological Process, KEGG, and GSEA enrichment analyses were performed with clusterProfiler at ${[pCut, qCut].filter(Boolean).join(', ')}${adj}`)
    }
    if (p8?.decoupler_enable === true) {
      degBits.push('upstream PROGENy signaling pathway and CollecTRI transcription factor activities were inferred with decoupleR')
    }
    if (!summary.cellchat_skipped) {
      const db = p7?.database ? ` (${String(p7.database)} database)` : ''
      degBits.push(`intercellular ligand-receptor signaling was inferred using CellChat${db}`)
    }
    if (anyUcell) {
      degBits.push('subtype functional module scores were computed with rank-based UCell')
    }
    if (anySlingshot) {
      degBits.push('subtype pseudotime trajectories and dynamic genes were inferred using slingshot')
    }
    parts.push(`Differential expression, enrichment, and cell-cell communication. ${degBits.join('; ')}.`)
  }
  return parts.join('\n\n')
}

export function generateBibtexCitations(summary?: MethodsSummaryInput): string {
  const entries: string[] = [
    `@article{hao2024seurat,
  title   = {Dictionary learning for integrative, multimodal and scalable single-cell analysis},
  author  = {Hao, Yuhan and Stuart, Tim and Kowalski, Madeline H. and Choudhary, Saket and Hoffman, Paul and Hartman, Austin and Srivastava, Avi and Molla, Gesmira and Madad, Shaista and Fernandez-Granda, Carlos and Satija, Rahul},
  journal = {Nature Biotechnology},
  year    = {2024},
  volume  = {42},
  pages   = {293--304}
}`,
    `@article{korsunsky2019harmony,
  title   = {Fast, sensitive and accurate integration of single-cell data with Harmony},
  author  = {Korsunsky, Ilya and Millard, Nghia and Fan, Jean and Slowikowski, Kamil and Zhang, Fan and Wei, Kevin and Baglaenko, Yuriy and Brenner, Michael and Loh, Po-ru and Raychaudhuri, Soumya},
  journal = {Nature Methods},
  year    = {2019},
  volume  = {16},
  pages   = {1289--1296}
}`,
    `@article{phipson2022propeller,
  title   = {propeller: testing for differences in cell type proportions in single cell data},
  author  = {Phipson, Belinda and Sim, Choon Boon and Porrello, Enzo R. and Hewitt, Alex W. and Powell, Joseph and Oshlack, Alicia},
  journal = {Bioinformatics},
  year    = {2022},
  volume  = {38},
  pages   = {4720--4726}
}`,
    `@article{robinson2010edger,
  title   = {edgeR: a Bioconductor package for differential expression analysis of digital gene expression data},
  author  = {Robinson, Mark D. and McCarthy, Davis J. and Smyth, Gordon K.},
  journal = {Bioinformatics},
  year    = {2010},
  volume  = {26},
  pages   = {139--140}
}`,
    `@article{yu2012clusterprofiler,
  title   = {clusterProfiler: an R package for comparing biological themes among gene clusters},
  author  = {Yu, Guangchuang and Wang, Li-Gen and Han, Yanyan and He, Qing-Yu},
  journal = {OMICS},
  year    = {2012},
  volume  = {16},
  pages   = {284--287}
}`,
  ]
  if (!summary?.cellchat_skipped) {
    entries.push(`@article{jin2021cellchat,
  title   = {Inference and analysis of cell-cell communication using CellChat},
  author  = {Jin, Suoqin and Guerrero-Juarez, Christian F. and Zhang, Lihua and Chang, Ivan and Ramos, Raul and Kuan, Chen-Hsiang and Myung, Peggy and Plikus, Maksim V. and Nie, Qing},
  journal = {Nature Communications},
  year    = {2021},
  volume  = {12},
  pages   = {1088}
}`)
  }
  const p2 = summary?.step_params?.find((s) => s.step === 2)?.params
  const p4 = summary?.step_params?.find((s) => s.step === 4)?.params
  const p6 = summary?.step_params?.find((s) => s.step === 6)?.params
  const p8 = summary?.step_params?.find((s) => s.step === 8)?.params
  const subP = [9, 10, 11]
    .map((n) => summary?.step_params?.find((s) => s.step === n)?.params)
    .filter(Boolean) as Record<string, unknown>[]
  if (p2?.qc_method === 'scater_mad') {
    entries.push(`@article{mccarthy2017scater,
  title   = {Scater: pre-processing, quality control, normalization and visualization of single-cell RNA-seq data in R},
  author  = {McCarthy, Davis J. and Campbell, Kieran R. and Lun, Aaron T. L. and Wills, Quin F.},
  journal = {Bioinformatics},
  year    = {2017},
  volume  = {33},
  pages   = {1179--1186}
}`)
  }
  if (p4?.integration_method === 'fastmnn') {
    entries.push(`@article{haghverdi2018fastmnn,
  title   = {Batch effects in single-cell RNA-sequencing data are corrected by matching mutual nearest neighbors},
  author  = {Haghverdi, Laleh and Lun, Aaron T. L. and Morgan, Michael D. and Marioni, John C.},
  journal = {Nature Biotechnology},
  year    = {2018},
  volume  = {36},
  pages   = {421--427}
}`)
  }
  if (p6?.singler_enable === true) {
    entries.push(`@article{aran2019singler,
  title   = {Reference-based analysis of lung single-cell sequencing reveals a transitional profibrotic macrophage},
  author  = {Aran, Dvir and Looney, Agnieszka P. and Liu, Leqian and Wu, Esther and Fong, Valerie and Hsu, Austin and Chak, Suzanna and Naikawadi, Ram P. and Wolters, Paul J. and Abate, Adam R. and Butte, Atul J. and Bhattacharya, Mallar},
  journal = {Nature Immunology},
  year    = {2019},
  volume  = {20},
  pages   = {163--172}
}`)
  }
  if (p6?.milo_enable === true) {
    entries.push(`@article{dann2022milor,
  title   = {Differential abundance testing on single-cell data using k-nearest neighbor graphs},
  author  = {Dann, Emma and Henderson, Neil C. and Teichmann, Sarah A. and Morgan, Michael D. and Marioni, John C.},
  journal = {Nature Biotechnology},
  year    = {2022},
  volume  = {40},
  pages   = {245--253}
}`)
  }
  if (p8?.decoupler_enable === true) {
    entries.push(`@article{badiaimompel2022decoupler,
  title   = {decoupleR: ensemble of computational methods to infer biological activities from omics data},
  author  = {Badia-i-Mompel, Pau and Velez Santiago, Jesus and Braunger, Jana and Geiss, Celina and Dimitrov, Daniel and Muller-Dott, Sophia and Taus, Petr and Dugourd, Aurelien and Holland, Christian H. and Ramirez Flores, Ricardo O. and Saez-Rodriguez, Julio},
  journal = {Bioinformatics Advances},
  year    = {2022},
  volume  = {2},
  pages   = {vbac016}
}`)
  }
  if (subP.some((p) => p.module_score_method === 'ucell')) {
    entries.push(`@article{andreatta2021ucell,
  title   = {UCell: Robust and scalable single-cell gene signature scoring},
  author  = {Andreatta, Massimo and Carmona, Santiago J.},
  journal = {Computational and Structural Biotechnology Journal},
  year    = {2021},
  volume  = {19},
  pages   = {3796--3798}
}`)
  }
  if (subP.some((p) => p.trajectory_enable === true)) {
    entries.push(`@article{street2018slingshot,
  title   = {Slingshot: cell lineage and pseudotime inference for single-cell transcriptomics},
  author  = {Street, Kelly and Risso, Davide and Fletcher, Russell B. and Das, Diya and Ngai, John and Yosef, Nir and Purdom, Elizabeth and Dudoit, Sandrine},
  journal = {BMC Genomics},
  year    = {2018},
  volume  = {19},
  pages   = {477}
}`)
  }
  return entries.join('\n\n') + '\n'
}
