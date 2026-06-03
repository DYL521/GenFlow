export interface SectionContent {
  id: 'summary' | 'atlas' | 'clusters' | 'deg' | 'pathway' | 'comm' | 'subtype' | 'appendix'
  titleKey: string
}

export const RESULT_SECTIONS: SectionContent[] = [
  { id: 'summary', titleKey: 'res.s1' },
  { id: 'atlas', titleKey: 'res.s2' },
  { id: 'clusters', titleKey: 'res.s3' },
  { id: 'deg', titleKey: 'res.s4' },
  { id: 'pathway', titleKey: 'res.s5' },
  { id: 'comm', titleKey: 'res.s6' },
  { id: 'subtype', titleKey: 'res.s7' },
  { id: 'appendix', titleKey: 'res.s8' },
]

export const MOCK_SUMMARY = {
  total_cells: 8485,
  samples: 6,
  cell_types: 11,
  clusters: 17,
  total_degs: 247,
  lr_pairs: 24,
  retained_pct: 79.2,
  significant_pathways: 38,
  duration: '2h 41min',
  major_findings: {
    zh: [
      'CD8+ T 细胞中检测到 247 个差异表达基因（疾病 vs 对照），主要富集于干扰素响应通路。',
      '巨噬细胞极化向 M1 方向偏移，M1/M2 评分从 1.2 升至 2.4。',
      'CXCL12-CXCR4 信号通路在内皮-免疫互作中显著增强（疾病组 p < 0.001）。',
    ],
    en: [
      '247 DEGs detected in CD8+ T cells (Disease vs Control), enriched in interferon response.',
      'Macrophage polarization shifted toward M1 (M1/M2 score 1.2 → 2.4).',
      'CXCL12-CXCR4 axis significantly upregulated in endothelial-immune crosstalk (p < 0.001 in Disease).',
    ],
  },
}
