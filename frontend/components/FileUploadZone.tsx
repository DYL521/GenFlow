'use client'
import { useState, useCallback, useRef, useEffect } from 'react'
import { Progress, message, Popconfirm } from 'antd'
import { InboxOutlined, CheckCircleFilled, LoadingOutlined, CloseCircleFilled, DeleteOutlined, CloseOutlined } from '@ant-design/icons'
import { presignUpload, uploadComplete, deleteSample } from '@/lib/api'

interface Props {
  projectId: string
  onUploaded: (sampleName: string, sampleId: string) => void
  onRemoved?: (sampleId: string) => void
  existingSamples?: { name: string; sampleId: string }[]
}

type SampleStatus = 'pending' | 'uploading' | 'done' | 'error'

interface SampleProgress {
  name: string
  sampleId: string   // track id for delete
  status: SampleStatus
  progress: number
  fileCount: number  // 0 = pre-loaded (show "已上传" instead of count)
}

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
  onProgress: (pct: number) => void,
  onXhr: (xhr: XMLHttpRequest) => void,
): Promise<string> {
  const { upload_url, oss_key } = await presignUpload(projectId, sampleName, file.name)
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    onXhr(xhr)
    xhr.upload.onprogress = e => {
      if (e.lengthComputable) onProgress(Math.round(e.loaded / e.total * 100))
    }
    xhr.onload  = () => xhr.status < 300 ? resolve() : reject(new Error(`HTTP ${xhr.status}`))
    xhr.onerror = () => reject(new Error('网络错误'))
    xhr.onabort = () => reject(new Error('已取消'))
    xhr.open('PUT', upload_url)
    xhr.setRequestHeader('Content-Type', 'application/octet-stream')
    xhr.send(file)
  })
  return oss_key
}

export default function FileUploadZone({ projectId, onUploaded, onRemoved, existingSamples }: Props) {
  const [samples, setSamples] = useState<SampleProgress[]>([])
  const [dragging, setDragging] = useState(false)
  const [deleting, setDeleting] = useState<Set<string>>(new Set())
  const xhrMap = useRef<Map<string, XMLHttpRequest[]>>(new Map())

  // Pre-populate already-uploaded samples on mount / when prop changes
  useEffect(() => {
    if (!existingSamples?.length) return
    setSamples(prev => {
      const existingNames = new Set(prev.map(s => s.name))
      const toAdd = existingSamples
        .filter(s => !existingNames.has(s.name))
        .map(s => ({ name: s.name, sampleId: s.sampleId, status: 'done' as SampleStatus, progress: 100, fileCount: 0 }))
      return [...toAdd, ...prev]  // existing samples first
    })
  }, [existingSamples])

  const processFiles = useCallback(async (files: File[]) => {
    if (!files.length) return

    const groups = new Map<string, File[]>()
    for (const file of files) {
      const sampleName = extractSampleName(file.name)
      if (!groups.has(sampleName)) groups.set(sampleName, [])
      groups.get(sampleName)!.push(file)
    }

    const newSamples: SampleProgress[] = Array.from(groups.keys()).map(name => ({
      name, sampleId: name, status: 'pending', progress: 0, fileCount: groups.get(name)!.length,
    }))
    setSamples(prev => {
      const existing = new Set(prev.map(s => s.name))
      return [...prev, ...newSamples.filter(s => !existing.has(s.name))]
    })

    for (const [sampleName, sampleFiles] of Array.from(groups.entries())) {
      setSamples(prev => prev.map(s => s.name === sampleName ? { ...s, status: 'uploading' } : s))
      xhrMap.current.set(sampleName, [])

      try {
        const perFilePct = new Array(sampleFiles.length).fill(0)
        const uploads = sampleFiles.map((file, idx) =>
          uploadOneFile(projectId, sampleName, file,
            pct => {
              perFilePct[idx] = pct
              const total = Math.round(perFilePct.reduce((a, b) => a + b, 0) / sampleFiles.length)
              setSamples(prev => prev.map(s => s.name === sampleName ? { ...s, progress: total } : s))
            },
            xhr => { xhrMap.current.get(sampleName)?.push(xhr) }
          )
        )
        await Promise.all(uploads)

        await uploadComplete(
          projectId, sampleName, sampleName,
          `projects/${projectId}/input/${sampleName}/${sampleFiles[0].name}`
        )

        setSamples(prev => prev.map(s =>
          s.name === sampleName ? { ...s, status: 'done', progress: 100 } : s
        ))
        onUploaded(sampleName, sampleName)
        message.success(`${sampleName} 上传完成（${sampleFiles.length} 个文件）`)
      } catch (err) {
        const msg = (err as Error).message
        if (msg === '已取消') {
          setSamples(prev => prev.filter(s => s.name !== sampleName))
        } else {
          setSamples(prev => prev.map(s => s.name === sampleName ? { ...s, status: 'error' } : s))
          message.error(`${sampleName} 上传失败: ${msg}`)
        }
      } finally {
        xhrMap.current.delete(sampleName)
      }
    }
  }, [projectId, onUploaded])

  const handleCancel = (sampleName: string) => {
    xhrMap.current.get(sampleName)?.forEach(xhr => xhr.abort())
  }

  const handleDelete = async (s: SampleProgress) => {
    setDeleting(prev => new Set(prev).add(s.sampleId))
    try {
      await deleteSample(projectId, s.sampleId)
      setSamples(prev => prev.filter(p => p.sampleId !== s.sampleId))
      onRemoved?.(s.sampleId)
      message.success(`已删除样本 ${s.name}`)
    } catch {
      message.error('删除失败，请重试')
    } finally {
      setDeleting(prev => { const n = new Set(prev); n.delete(s.sampleId); return n })
    }
  }

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault(); setDragging(false)
    processFiles(Array.from(e.dataTransfer.files))
  }, [processFiles])

  const handleFileInput = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    processFiles(Array.from(e.target.files ?? []))
    e.target.value = ''
  }, [processFiles])

  return (
    <div>
      <div
        onDragOver={e => { e.preventDefault(); setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        onClick={() => document.getElementById('file-input-zone')?.click()}
        style={{
          background: dragging ? 'rgba(0,207,170,0.08)' : 'var(--bg-card)',
          border: `2px dashed ${dragging ? 'var(--accent)' : 'var(--border)'}`,
          borderRadius: 12, padding: '36px 24px', textAlign: 'center',
          transition: 'all 0.15s', cursor: 'pointer',
        }}
      >
        <input id="file-input-zone" type="file" multiple style={{ display: 'none' }}
          onChange={handleFileInput} accept=".gz,.h5,.h5ad,.rds,.mtx,.tsv" />
        <div style={{ fontSize: 36, color: 'var(--accent)', marginBottom: 12 }}><InboxOutlined /></div>
        <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 6 }}>拖拽文件到此处，或点击选择</div>
        <div style={{ color: 'var(--text-dim)', fontSize: 12, lineHeight: 1.8 }}>
          10x 三文件格式：barcodes.tsv.gz + genes.tsv.gz + matrix.mtx.gz<br />
          单文件格式：.h5 / .h5ad / .rds<br />
          可一次选择多个样本的全部文件，系统自动按前缀分组
        </div>
      </div>

      {samples.length > 0 && (
        <div style={{ marginTop: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {samples.map(s => (
            <div key={s.name} style={{
              background: 'var(--bg-card)', border: '1px solid var(--border)',
              borderRadius: 8, padding: '10px 14px',
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: s.status === 'uploading' ? 6 : 0 }}>
                {s.status === 'done'     && <CheckCircleFilled style={{ color: 'var(--accent)', flexShrink: 0 }} />}
                {s.status === 'uploading'&& <LoadingOutlined spin style={{ color: '#4d88ff', flexShrink: 0 }} />}
                {s.status === 'error'    && <CloseCircleFilled style={{ color: '#ff4d4f', flexShrink: 0 }} />}
                {s.status === 'pending'  && <span style={{ width: 14, flexShrink: 0 }}>–</span>}

                <span style={{ fontSize: 13, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {s.name}
                </span>
                <span style={{ fontSize: 11, color: 'var(--text-dim)', flexShrink: 0, marginRight: 4 }}>
                  {s.fileCount === 0 ? '已上传' : `${s.fileCount} 个文件`}
                </span>

                {s.status === 'uploading' && (
                  <button onClick={e => { e.stopPropagation(); handleCancel(s.name) }}
                    title="取消上传"
                    style={{ background: 'none', border: 'none', cursor: 'pointer',
                             color: 'var(--text-dim)', padding: '0 4px', flexShrink: 0, lineHeight: 1 }}>
                    <CloseOutlined />
                  </button>
                )}
                {s.status === 'done' && (
                  <Popconfirm
                    title={`删除样本 "${s.name}"？`}
                    description="将从项目中移除该样本的所有文件"
                    onConfirm={() => handleDelete(s)}
                    okText="删除" cancelText="取消" okButtonProps={{ danger: true }}
                  >
                    <button
                      disabled={deleting.has(s.sampleId)}
                      title="删除样本"
                      style={{ background: 'none', border: 'none', cursor: deleting.has(s.name) ? 'default' : 'pointer',
                               color: '#ff4d4f', padding: '0 4px', flexShrink: 0,
                               opacity: deleting.has(s.sampleId) ? 0.4 : 1, lineHeight: 1 }}>
                      <DeleteOutlined />
                    </button>
                  </Popconfirm>
                )}
                {s.status === 'error' && (
                  <button onClick={() => setSamples(prev => prev.filter(p => p.name !== s.name))}
                    title="移除"
                    style={{ background: 'none', border: 'none', cursor: 'pointer',
                             color: 'var(--text-dim)', padding: '0 4px', flexShrink: 0, lineHeight: 1 }}>
                    <CloseOutlined />
                  </button>
                )}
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
