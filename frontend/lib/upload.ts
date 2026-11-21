// Real 10x upload pipeline: group selected files into samples, then for each
// file run presign → PUT bytes → complete. Replaces the mock sample generator
// that the GenFlow v2 prototype shipped with.
import { assetUrl, presignUpload, uploadComplete } from './api'

// e.g. GSM4041150_healthy1_cd45+_barcodes.tsv.gz → stem "GSM4041150_healthy1_cd45+"
const TENX_SUFFIX = /(?:^|_)(barcodes|features|genes|matrix)\.(tsv|mtx)(\.gz)?$/i
const SINGLE_FILE = /\.(h5|h5ad|rds)$/i

/** Derive the sample name a file belongs to (its 10x triplet stem, or its own base name). */
export function sampleNameOf(filename: string): string {
  const m = filename.match(TENX_SUFFIX)
  if (m && m.index !== undefined) return filename.slice(0, m.index) || 'sample'
  return filename.replace(SINGLE_FILE, '')
}

/** Map a filename to the backend file_type tag. */
export function fileTypeOf(filename: string): string {
  const l = filename.toLowerCase()
  if (/(?:^|_)barcodes\.tsv(\.gz)?$/.test(l)) return 'barcodes'
  if (/(?:^|_)(features|genes)\.tsv(\.gz)?$/.test(l)) return 'features'
  if (/(?:^|_)matrix\.mtx(\.gz)?$/.test(l)) return 'matrix'
  if (l.endsWith('.h5ad')) return 'h5ad'
  if (l.endsWith('.h5')) return 'h5'
  if (l.endsWith('.rds')) return 'rds'
  return 'auto'
}

export interface FileGroup {
  sampleName: string
  files: File[]
}

/** Group a flat FileList into per-sample buckets. */
export function groupFiles(files: File[]): FileGroup[] {
  const buckets = new Map<string, File[]>()
  for (const f of files) {
    const folder = f.webkitRelativePath?.split('/').slice(0, -1).join('_')
    const name = folder || sampleNameOf(f.name)
    const arr = buckets.get(name) ?? []
    arr.push(f)
    buckets.set(name, arr)
  }
  return Array.from(buckets, ([sampleName, files]) => ({ sampleName, files }))
}

/** A 10x sample needs all three matrix-market files; .h5/.h5ad/.rds stand alone. */
export function isCompleteSample(files: File[]): boolean {
  if (files.length === 1 && SINGLE_FILE.test(files[0].name)) return true
  const types = files.map((f) => fileTypeOf(f.name))
  return files.length === 3 && new Set(types).size === 3 &&
    types.includes('barcodes') && types.includes('features') && types.includes('matrix')
}

async function uploadOneFile(projectId: string, sampleName: string, sampleId: string, file: File) {
  const { upload_url, oss_key } = await presignUpload(projectId, sampleName, file.name)
  const put = await fetch(assetUrl(upload_url), { method: 'PUT', body: file })
  if (!put.ok) throw new Error(`PUT ${file.name} → ${put.status}`)
  await uploadComplete(projectId, sampleName, sampleId, oss_key, fileTypeOf(file.name))
}

/** Upload every file of one sample (its files run in parallel). */
export async function uploadSample(projectId: string, sampleName: string, sampleId: string, files: File[]) {
  const outcomes = await Promise.allSettled(files.map((f) => uploadOneFile(projectId, sampleName, sampleId, f)))
  const failed = outcomes.find((r): r is PromiseRejectedResult => r.status === 'rejected')
  if (failed) throw failed.reason
}

/** Run async tasks with a bounded concurrency pool. */
export async function withConcurrency<T>(items: T[], limit: number, fn: (item: T) => Promise<void>) {
  let i = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++
      await fn(items[idx])
    }
  })
  await Promise.all(workers)
}
