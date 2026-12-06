export type GroupKind = 'control' | 'disease' | 'exclude'

export interface DraftSample {
  id: string
  name: string
  size: string
  tissue: string
  estCells: number
  group: GroupKind | null
  /** Optional biological donor ID for aggregating technical replicates. */
  donorId?: string
  /** Optional batch/center ID for Step 08 pseudobulk covariate adjustment (~ batch + group). */
  batch?: string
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


export interface DraftPayload {
  name: string
  description: string
  samples: DraftSample[]
  params: Record<string, Record<string, unknown>>
  learnMode: boolean
}
