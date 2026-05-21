export interface Cluster {
  id: string
  label: string
  cellCount: number
  confidence: number
  suggestedType: string
  topMarkers: string[]
  status: 'unreviewed' | 'confirmed' | 'merged' | 'skipped'
  mergedInto?: string
}

export const MOCK_CLUSTERS: Cluster[] = [
  { id: 'c0', label: 'Cluster 0', cellCount: 2_410, confidence: 0.94, suggestedType: 'CD4+ T cell', topMarkers: ['CD4', 'IL7R', 'CCR7', 'LEF1'], status: 'unreviewed' },
  { id: 'c1', label: 'Cluster 1', cellCount: 1_870, confidence: 0.91, suggestedType: 'CD8+ T cell', topMarkers: ['CD8A', 'GZMK', 'NKG7', 'PRF1'], status: 'unreviewed' },
  { id: 'c2', label: 'Cluster 2', cellCount: 1_220, confidence: 0.87, suggestedType: 'B cell', topMarkers: ['MS4A1', 'CD19', 'CD79A', 'IGHM'], status: 'unreviewed' },
  { id: 'c3', label: 'Cluster 3', cellCount: 980, confidence: 0.82, suggestedType: 'CD14+ Monocyte', topMarkers: ['CD14', 'LYZ', 'S100A9', 'VCAN'], status: 'unreviewed' },
  { id: 'c4', label: 'Cluster 4', cellCount: 540, confidence: 0.78, suggestedType: 'CD16+ Monocyte', topMarkers: ['FCGR3A', 'MS4A7', 'CDKN1C'], status: 'unreviewed' },
  { id: 'c5', label: 'Cluster 5', cellCount: 410, confidence: 0.41, suggestedType: 'Unknown — review needed', topMarkers: ['HBA1', 'HBA2', 'HBB'], status: 'unreviewed' },
  { id: 'c6', label: 'Cluster 6', cellCount: 320, confidence: 0.88, suggestedType: 'NK cell', topMarkers: ['NCAM1', 'NKG7', 'GNLY', 'KLRF1'], status: 'unreviewed' },
  { id: 'c7', label: 'Cluster 7', cellCount: 260, confidence: 0.36, suggestedType: 'Doublet?', topMarkers: ['CD3D', 'MS4A1', 'CD79A'], status: 'unreviewed' },
  { id: 'c8', label: 'Cluster 8', cellCount: 180, confidence: 0.74, suggestedType: 'pDC', topMarkers: ['IL3RA', 'CLEC4C', 'LILRA4'], status: 'unreviewed' },
  { id: 'c9', label: 'Cluster 9', cellCount: 140, confidence: 0.71, suggestedType: 'Platelet', topMarkers: ['PPBP', 'PF4', 'GP9'], status: 'unreviewed' },
  { id: 'c10', label: 'Cluster 10', cellCount: 95, confidence: 0.52, suggestedType: 'Unknown — review needed', topMarkers: ['MKI67', 'TOP2A', 'CDK1'], status: 'unreviewed' },
  { id: 'c11', label: 'Cluster 11', cellCount: 60, confidence: 0.39, suggestedType: 'Stressed cells?', topMarkers: ['HSPA1A', 'HSPA1B', 'DNAJB1'], status: 'unreviewed' },
]

// 2-D coords on UMAP grid (0..100 each) — deterministic.
export const MOCK_UMAP: Record<string, { x: number; y: number; n: number; color: string }> = {
  c0: { x: 32, y: 28, n: 200, color: 'var(--stain-jade)' },
  c1: { x: 38, y: 42, n: 180, color: 'var(--stain-magenta)' },
  c2: { x: 65, y: 35, n: 120, color: 'var(--stain-indigo)' },
  c3: { x: 70, y: 60, n: 100, color: 'var(--stain-amber)' },
  c4: { x: 78, y: 70, n: 60, color: 'var(--stain-coral)' },
  c5: { x: 25, y: 70, n: 50, color: 'var(--stain-rose)' },
  c6: { x: 50, y: 25, n: 60, color: 'var(--stain-jade-2)' },
  c7: { x: 55, y: 55, n: 40, color: 'var(--stain-rose)' },
  c8: { x: 18, y: 50, n: 25, color: 'var(--stain-indigo)' },
  c9: { x: 85, y: 30, n: 20, color: 'var(--stain-amber)' },
  c10: { x: 42, y: 78, n: 18, color: 'var(--stain-rose)' },
  c11: { x: 60, y: 85, n: 12, color: 'var(--stain-rose)' },
}
