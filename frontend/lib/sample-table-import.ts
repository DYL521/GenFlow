import type { DraftSample, GroupKind } from '@/lib/samples'

export interface ImportedSampleRow {
  sample: string
  group?: GroupKind
  donorId?: string
  batch?: string
}

export interface SampleImportPreview {
  matched: Array<{ sampleId: string; sampleName: string; patch: Partial<Pick<DraftSample, 'group' | 'donorId' | 'batch'>> }>
  unmatched: string[]
  totalRows: number
}

function splitDelimitedLine(line: string, delimiter: ',' | '\t'): string[] {
  const out: string[] = []
  let cur = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"'
          i += 1
        } else {
          inQuotes = false
        }
      } else {
        cur += ch
      }
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === delimiter) {
      out.push(cur.trim())
      cur = ''
    } else {
      cur += ch
    }
  }
  out.push(cur.trim())
  return out
}

function normalizeHeader(h: string): string {
  return h.replace(/^\uFEFF/, '').trim().toLowerCase().replace(/[\s-]+/g, '_')
}

export function normalizeGroupKind(raw: string): GroupKind | undefined {
  const v = raw.trim().toLowerCase()
  if (!v) return undefined
  if (['control', 'ctrl', 'normal', 'healthy', 'hc', 'wt', '对照', '对照组', '正常'].includes(v)) {
    return 'control'
  }
  if (['disease', 'case', 'treat', 'treated', 'tumor', 'cirrhosis', 'lc', 'psvd', '疾病', '疾病组', '实验组', '处理组'].includes(v)) {
    return 'disease'
  }
  if (['exclude', 'excluded', 'drop', 'skip', '排除', '剔除'].includes(v)) {
    return 'exclude'
  }
  return undefined
}

function stripSampleExt(name: string): string {
  return name.trim().replace(/\.(h5ad|h5|rds|mtx\.gz|tsv\.gz|csv|tsv)$/i, '').toLowerCase()
}

export function parseSampleTable(text: string): ImportedSampleRow[] {
  const cleaned = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const lines = cleaned.split('\n').map((l) => l.trim()).filter(Boolean)
  if (lines.length < 2) return []

  const first = lines[0]
  const delimiter: ',' | '\t' = first.includes('\t') ? '\t' : ','
  const headers = splitDelimitedLine(first, delimiter).map(normalizeHeader)

  const idxSample = headers.findIndex((h) => ['sample', 'sample_id', 'sample_name', 'name', '样本', '样本名'].includes(h))
  if (idxSample < 0) return []
  const idxGroup = headers.findIndex((h) => ['group', 'condition', 'status', '分组'].includes(h))
  const idxDonor = headers.findIndex((h) => ['donor_id', 'donor', 'patient', 'patient_id', 'subject', '供体', '供体id'].includes(h))
  const idxBatch = headers.findIndex((h) => ['batch', 'batch_id', 'center', 'lane', '批次'].includes(h))

  const rows: ImportedSampleRow[] = []
  for (let i = 1; i < lines.length; i += 1) {
    const cols = splitDelimitedLine(lines[i], delimiter)
    const sample = (cols[idxSample] ?? '').trim()
    if (!sample) continue
    const row: ImportedSampleRow = { sample }
    if (idxGroup >= 0 && cols[idxGroup] !== undefined) {
      const g = normalizeGroupKind(cols[idxGroup])
      if (g) row.group = g
    }
    if (idxDonor >= 0 && cols[idxDonor] !== undefined) {
      row.donorId = cols[idxDonor].trim()
    }
    if (idxBatch >= 0 && cols[idxBatch] !== undefined) {
      row.batch = cols[idxBatch].trim()
    }
    rows.push(row)
  }
  return rows
}

export function previewSampleImport(text: string, samples: DraftSample[]): SampleImportPreview {
  const rows = parseSampleTable(text)
  const byExact = new Map<string, DraftSample>()
  const byStem = new Map<string, DraftSample>()
  for (const s of samples) {
    byExact.set(s.name.trim().toLowerCase(), s)
    byExact.set(s.id.trim().toLowerCase(), s)
    byStem.set(stripSampleExt(s.name), s)
  }

  const matched: SampleImportPreview['matched'] = []
  const unmatched: string[] = []
  const seenIds = new Set<string>()

  for (const r of rows) {
    const key = r.sample.trim().toLowerCase()
    const target = byExact.get(key) ?? byStem.get(stripSampleExt(r.sample))
    if (!target) {
      unmatched.push(r.sample)
      continue
    }
    if (seenIds.has(target.id)) continue
    seenIds.add(target.id)
    const patch: Partial<Pick<DraftSample, 'group' | 'donorId' | 'batch'>> = {}
    if (r.group) patch.group = r.group
    if (r.donorId !== undefined) patch.donorId = r.donorId
    if (r.batch !== undefined) patch.batch = r.batch
    matched.push({ sampleId: target.id, sampleName: target.name, patch })
  }

  return { matched, unmatched, totalRows: rows.length }
}

export function buildSampleTableTemplate(samples: DraftSample[]): string {
  const header = 'sample,group,donor_id,batch'
  if (samples.length === 0) {
    return `${header}\nSample_Ctrl_1,control,Donor1,B1\nSample_Dis_1,disease,Donor2,B1\n`
  }
  const rows = samples.map((s) =>
    [s.name, s.group ?? 'control', s.donorId ?? '', s.batch ?? ''].join(',')
  )
  return `${header}\n${rows.join('\n')}\n`
}
