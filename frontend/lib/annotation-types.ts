export interface Cluster {
  id: string
  label: string
  cellCount: number
  confidence: number
  suggestedType: string
  topMarkers: string[]
  status: 'unreviewed' | 'confirmed' | 'merged' | 'skipped'
  mergedInto?: string
  singlerLabel?: string
  singlerScore?: number
  consensusStatus?: 'agree' | 'conflict' | 'unmapped'
}
