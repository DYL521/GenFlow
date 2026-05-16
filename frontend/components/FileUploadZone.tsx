'use client'
import { useState, useCallback } from 'react'
import { Progress, message } from 'antd'
import { InboxOutlined, CheckCircleFilled, LoadingOutlined, CloseCircleFilled } from '@ant-design/icons'
import { presignUpload, uploadComplete } from '@/lib/api'

interface Props {
  projectId: string
  onUploaded: (sampleName: string, sampleId: string) => void
}

type SampleStatus = 'pending' | 'uploading' | 'done' | 'error'

interface SampleProgress {
  name: string
  status: SampleStatus
  progress: number
  fileCount: number
  doneCount: number
}

// Extract sample name by stripping known 10x / single-file suffixes
function extractSampleName(filename: string): string {
  return filename
    .replace(/_barcodes\.tsv(\.gz)?$/i, '')
    .replace(/_genes\.tsv(\.gz)?$/i, '')
    .replace(/_features\.tsv(\.gz)?$/i, '')
    .replace(/_matrix\.mtx(\.gz)?$/i, '')
    .replace(/\.(h5|h5ad|rds)$/i, '')
    .replace(/\.tar\.gz$/i, '')
    .replace(/\.gz$/i, '')
}

async function uploadOneFile(
  projectId: string,
  sampleName: string,
  file: File,
  onProgress: (pct: number) => void
): Promise<string> {
  const { upload_url, oss_key } = await presignUpload(projectId, sampleName, file.name)
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.upload.onprogress = e => {
      if (e.lengthComputable) onProgress(Math.round(e.loaded / e.total * 100))
    }
    xhr.onload = () => xhr.status < 300 ? resolve() : reject(new Error(`HTTP ${xhr.status}`))
    xhr.onerror = () => reject(new Error('网络错误'))
    xhr.open('PUT', upload_url)
    xhr.setRequestHeader('Content-Type', 'application/octet-stream')
    xhr.send(file)
  })
  return oss_key
}

export default function FileUploadZone({ projectId, onUploaded }: Props) {
  const [samples, setSamples] = useState<SampleProgress[]>([])
  const [dragging, setDragging] = useState(false)

  const processFiles = useCallback(async (files: File[]) => {
    if (!files.length) return

    // Group files by sample name
    const groups = new Map<string, File[]>()
    for (const file of files) {
      const sampleName = extractSampleName(file.name)
      if (!groups.has(sampleName)) groups.set(sampleName, [])
      groups.get(sampleName)!.push(file)
    }

    // Initialize progress state
    const newSamples: SampleProgress[] = Array.from(groups.keys()).map(name => ({
      name, status: 'pending', progress: 0,
      fileCount: groups.get(name)!.length, doneCount: 0,
    }))
    setSamples(prev => {
      const existing = new Set(prev.map(s => s.name))
      return [...prev, ...newSamples.filter(s => !existing.has(s.name))]
    })

    // Upload each sample's files
    for (const [sampleName, sampleFiles] of Array.from(groups.entries())) {
      setSamples(prev => prev.map(s => s.name === sampleName ? { ...s, status: 'uploading' } : s))

      try {
        let totalProgress = 0
        const perFilePct = new Array(sampleFiles.length).fill(0)

        const uploads = sampleFiles.map((file, idx) =>
          uploadOneFile(projectId, sampleName, file, pct => {
            perFilePct[idx] = pct
            totalProgress = Math.round(perFilePct.reduce((a, b) => a + b, 0) / sampleFiles.length)
            setSamples(prev => prev.map(s =>
              s.name === sampleName ? { ...s, progress: totalProgress } : s
            ))
          })
        )
        await Promise.all(uploads)

        // Register sample complete
        await uploadComplete(
          projectId, sampleName, sampleName,
          `projects/${projectId}/input/${sampleName}/${sampleFiles[0].name}`
        )

        setSamples(prev => prev.map(s =>
          s.name === sampleName ? { ...s, status: 'done', progress: 100, doneCount: sampleFiles.length } : s
        ))
        onUploaded(sampleName, sampleName)
        message.success(`${sampleName} 上传完成（${sampleFiles.length} 个文件）`)
      } catch (err) {
        setSamples(prev => prev.map(s =>
          s.name === sampleName ? { ...s, status: 'error' } : s
        ))
        message.error(`${sampleName} 上传失败: ${(err as Error).message}`)
      }
    }
  }, [projectId, onUploaded])

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    setDragging(false)
    const files = Array.from(e.dataTransfer.files)
    processFiles(files)
  }, [processFiles])

  const handleFileInput = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    processFiles(files)
    e.target.value = ''
  }, [processFiles])

  const statusIcon = (s: SampleStatus) => {
    if (s === 'done')     return <CheckCircleFilled style={{ color: 'var(--accent)' }} />
    if (s === 'uploading') return <LoadingOutlined spin style={{ color: '#4d88ff' }} />
    if (s === 'error')    return <CloseCircleFilled style={{ color: '#ff4d4f' }} />
    return <span style={{ width: 14, display: 'inline-block' }}>–</span>
  }

  return (
    <div>
      {/* Drop zone */}
      <div
        onDragOver={e => { e.preventDefault(); setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        style={{
          background: dragging ? 'rgba(0,207,170,0.08)' : 'var(--bg-card)',
          border: `2px dashed ${dragging ? 'var(--accent)' : 'var(--border)'}`,
          borderRadius: 12, padding: '36px 24px', textAlign: 'center',
          transition: 'all 0.15s', cursor: 'pointer',
        }}
        onClick={() => document.getElementById('file-input-zone')?.click()}
      >
        <input
          id="file-input-zone"
          type="file"
          multiple
          style={{ display: 'none' }}
          onChange={handleFileInput}
          accept=".gz,.h5,.h5ad,.rds,.mtx,.tsv"
        />
        <div style={{ fontSize: 36, color: 'var(--accent)', marginBottom: 12 }}>
          <InboxOutlined />
        </div>
        <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 6 }}>
          拖拽文件到此处，或点击选择
        </div>
        <div style={{ color: 'var(--text-dim)', fontSize: 12, lineHeight: 1.8 }}>
          10x 三文件格式：barcodes.tsv.gz + genes.tsv.gz + matrix.mtx.gz<br />
          单文件格式：.h5 / .h5ad / .rds<br />
          可一次选择多个样本的全部文件，系统自动按前缀分组
        </div>
      </div>

      {/* Per-sample progress */}
      {samples.length > 0 && (
        <div style={{ marginTop: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {samples.map(s => (
            <div key={s.name} style={{
              background: 'var(--bg-card)', border: '1px solid var(--border)',
              borderRadius: 8, padding: '10px 14px',
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: s.status === 'uploading' ? 6 : 0 }}>
                {statusIcon(s.status)}
                <span style={{ fontSize: 13, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {s.name}
                </span>
                <span style={{ fontSize: 11, color: 'var(--text-dim)', flexShrink: 0 }}>
                  {s.fileCount} 个文件
                </span>
              </div>
              {s.status === 'uploading' && (
                <Progress percent={s.progress} size="small" strokeColor="var(--accent)" showInfo={false} />
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
