export interface DraftSample {
  id: string
  name: string
  size: string
  estCells: number
  group: 'control' | 'disease' | 'exclude' | null
}

export function genMockSamples(n = 4): DraftSample[] {
  const stems = ['donor', 'patient', 'control', 'sample']
  return Array.from({ length: n }, (_, i) => ({
    id: `s${i + 1}`,
    name: `${stems[i % stems.length]}_${String(i + 1).padStart(2, '0')}.h5`,
    size: `${(1.2 + Math.random() * 2).toFixed(1)} GB`,
    estCells: Math.round(3000 + Math.random() * 8000),
    group: i < n / 2 ? 'control' : 'disease',
  }))
}

export interface DraftPayload {
  name: string
  description: string
  samples: DraftSample[]
  params: Record<string, Record<string, unknown>>
  learnMode: boolean
}
