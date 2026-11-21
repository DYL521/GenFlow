export type GroupKind = 'control' | 'disease' | 'exclude'

export interface DraftSample {
  id: string
  name: string
  size: string
  tissue: string
  estCells: number
  group: GroupKind | null
  /** Upload lifecycle for real (non-mock) samples. Absent ⇒ treated as ready. */
  status?: 'uploading' | 'done' | 'error'
}

/** Heuristic control/disease assignment from a sample name (e.g. GEO accession). */
export function guessGroup(sampleName: string): GroupKind {
  const n = sampleName.toLowerCase()
  if (/(healthy|normal|control|ctrl|wt|sham)/.test(n)) return 'control'
  if (/(cirrhot|tumou?r|disease|patient|cancer|lc|fibro|treated)/.test(n)) return 'disease'
  return 'control'
}

const TISSUES = ['Liver', 'PBMC', 'Lung', 'Tumor']

export function genMockSamples(n = 4): DraftSample[] {
  const stems = ['donor', 'patient', 'control', 'sample']
  return Array.from({ length: n }, (_, i) => ({
    id: `s${i + 1}`,
    name: `${stems[i % stems.length]}_${String(i + 1).padStart(2, '0')}.h5`,
    size: `${(1.2 + Math.random() * 2).toFixed(1)} GB`,
    tissue: TISSUES[i % TISSUES.length],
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
