'use client'
import { useState, useCallback, useRef, useEffect } from 'react'
import { Progress, message, Popconfirm, Checkbox, Button, Input } from 'antd'
import { InboxOutlined, LoadingOutlined, CloseCircleFilled, DeleteOutlined, CloseOutlined, SearchOutlined, SwapOutlined } from '@ant-design/icons'
import { presignUpload, uploadComplete, deleteSample, getSystemConfig, SystemConfig } from '@/lib/api'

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
  const [sysConfig, setSysConfig] = useState<SystemConfig>({ max_file_size_gb: 5, max_samples_per_project: 50, max_files_per_upload: 300 })
  const [samples, setSamples] = useState<SampleProgress[]>([])
  const [dragging, setDragging] = useState(false)
  const [deleting, setDeleting] = useState<Set<string>>(new Set())
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [batchDeleting, setBatchDeleting] = useState(false)
  const [search, setSearch] = useState('')
  const xhrMap     = useRef<Map<string, XMLHttpRequest[]>>(new Map())
  const samplesRef = useRef<SampleProgress[]>([])

  useEffect(() => { samplesRef.current = samples }, [samples])

  useEffect(() => {
    getSystemConfig().then(setSysConfig).catch(() => {/* use defaults */})
  }, [])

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

    const MAX_FILE_SIZE = sysConfig.max_file_size_gb * 1024 * 1024 * 1024
    const MAX_SAMPLES   = sysConfig.max_samples_per_project
    const MAX_FILES_SEL = sysConfig.max_files_per_upload

    // ── Guard: selection too large ────────────────────────────────────────
    if (files.length > MAX_FILES_SEL) {
      message.error(`单次最多选择 ${MAX_FILES_SEL} 个文件，当前选了 ${files.length} 个，请分批上传`)
      return
    }

    // ── Guard: oversized files ────────────────────────────────────────────
    const oversized = files.filter(f => f.size > MAX_FILE_SIZE)
    if (oversized.length > 0) {
      message.error({
        content: (
          <span>
            以下 {oversized.length} 个文件超过单文件 5 GB 限制，已跳过：<br />
            {oversized.map(f => f.name).join('、')}
          </span>
        ),
        duration: 6,
      })
    }
    const validFiles = files.filter(f => f.size <= MAX_FILE_SIZE)
    if (!validFiles.length) return

    // ── Group by sample name ──────────────────────────────────────────────
    const groups = new Map<string, File[]>()
    for (const file of validFiles) {
      const sampleName = extractSampleName(file.name)
      if (!groups.has(sampleName)) groups.set(sampleName, [])
      groups.get(sampleName)!.push(file)
    }

    // ── Guard: duplicate sample names ─────────────────────────────────────
    const currentNames = new Set(samplesRef.current.map(s => s.name))
    const duplicates = Array.from(groups.keys()).filter(n => currentNames.has(n))
    if (duplicates.length > 0) {
      message.warning(`以下样本已存在，已跳过（如需替换请先删除）：${duplicates.join('、')}`)
      duplicates.forEach(n => groups.delete(n))
    }
    if (!groups.size) return

    // ── Guard: max samples per project ────────────────────────────────────
    const currentDone = samplesRef.current.filter(s => s.status !== 'error').length
    const slotsLeft   = MAX_SAMPLES - currentDone
    if (slotsLeft <= 0) {
      message.error(`项目已达样本上限（${MAX_SAMPLES} 个），无法继续上传`)
      return
    }
    if (groups.size > slotsLeft) {
      const keys    = Array.from(groups.keys())
      const skipped = keys.slice(slotsLeft)
      message.warning(
        `项目最多允许 ${MAX_SAMPLES} 个样本，还剩 ${slotsLeft} 个空位，` +
        `以下 ${skipped.length} 个样本已跳过：${skipped.join('、')}`
      )
      skipped.forEach(n => groups.delete(n))
    }

    const newSamples: SampleProgress[] = Array.from(groups.keys()).map(name => ({
      name, sampleId: name, status: 'pending', progress: 0, fileCount: groups.get(name)!.length,
    }))
    setSamples(prev => {
      const existing = new Set(prev.map(s => s.name))
      return [...prev, ...newSamples.filter(s => !existing.has(s.name))]
    })

    let successCount = 0
    const failedNames: string[] = []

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
        successCount++
      } catch (err) {
        const msg = (err as Error).message
        if (msg === '已取消') {
          setSamples(prev => prev.filter(s => s.name !== sampleName))
        } else {
          setSamples(prev => prev.map(s => s.name === sampleName ? { ...s, status: 'error' } : s))
          failedNames.push(sampleName)
        }
      } finally {
        xhrMap.current.delete(sampleName)
      }
    }

    // Single summary toast after all samples in this batch finish
    if (successCount > 0) {
      message.success(
        successCount === 1
          ? `${Array.from(groups.keys())[0]} 上传完成`
          : `${successCount} 个样本上传完成`
      )
    }
    if (failedNames.length > 0) {
      message.error(`${failedNames.length} 个样本上传失败：${failedNames.join('、')}`)
    }
  }, [projectId, onUploaded, sysConfig])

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

  const keyword = search.trim().toLowerCase()
  const visibleSamples = keyword ? samples.filter(s => s.name.toLowerCase().includes(keyword)) : samples
  const doneSamples = samples.filter(s => s.status === 'done')
  const visibleDone  = visibleSamples.filter(s => s.status === 'done')
  const allSelected  = visibleDone.length > 0 && visibleDone.every(s => selected.has(s.sampleId))
  const someSelected = doneSamples.some(s => selected.has(s.sampleId))

  const toggleSelect = (sampleId: string) => {
    setSelected(prev => {
      const n = new Set(prev)
      if (n.has(sampleId)) { n.delete(sampleId) } else { n.add(sampleId) }
      return n
    })
  }

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelected(prev => { const n = new Set(prev); visibleDone.forEach(s => n.delete(s.sampleId)); return n })
    } else {
      setSelected(prev => { const n = new Set(prev); visibleDone.forEach(s => n.add(s.sampleId)); return n })
    }
  }

  const invertSelection = () => {
    setSelected(new Set(visibleDone.filter(s => !selected.has(s.sampleId)).map(s => s.sampleId)))
  }

  const handleBatchDelete = async () => {
    const toDelete = samples.filter(s => selected.has(s.sampleId))
    setBatchDeleting(true)
    setDeleting(new Set(toDelete.map(s => s.sampleId)))
    const results = await Promise.allSettled(
      toDelete.map(s => deleteSample(projectId, s.sampleId).then(() => s))
    )
    const succeeded = results.filter(r => r.status === 'fulfilled').map(r => (r as PromiseFulfilledResult<SampleProgress>).value)
    const failCount  = results.filter(r => r.status === 'rejected').length
    if (succeeded.length) {
      const ids = new Set(succeeded.map(s => s.sampleId))
      setSamples(prev => prev.filter(p => !ids.has(p.sampleId)))
      setSelected(prev => { const n = new Set(prev); ids.forEach(id => n.delete(id)); return n })
      succeeded.forEach(s => onRemoved?.(s.sampleId))
    }
    if (failCount) message.error(`${failCount} 个样本删除失败`)
    else message.success(`已删除 ${succeeded.length} 个样本`)
    setDeleting(new Set())
    setBatchDeleting(false)
  }

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault(); setDragging(false)
    processFiles(Array.from(e.dataTransfer.files))
  }, [processFiles])

  const handleFileInput = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    processFiles(Array.from(e.target.files ?? []))
    e.target.value = ''
  }, [processFiles])

  const MAX_SAMPLES = sysConfig.max_samples_per_project
  const atCapacity = samples.filter(s => s.status !== 'error').length >= MAX_SAMPLES

  return (
    <div>
      <div
        onDragOver={e => { e.preventDefault(); if (!atCapacity) setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={atCapacity ? e => e.preventDefault() : handleDrop}
        onClick={() => { if (!atCapacity) document.getElementById('file-input-zone')?.click() }}
        style={{
          background: atCapacity ? 'var(--bg-card)' : dragging ? 'rgba(0,207,170,0.08)' : 'var(--bg-card)',
          border: `2px dashed ${atCapacity ? '#444' : dragging ? 'var(--accent)' : 'var(--border)'}`,
          borderRadius: 12, padding: '36px 24px', textAlign: 'center',
          transition: 'all 0.15s', cursor: atCapacity ? 'not-allowed' : 'pointer',
          opacity: atCapacity ? 0.6 : 1,
        }}
      >
        <input id="file-input-zone" type="file" multiple style={{ display: 'none' }}
          onChange={handleFileInput} accept=".gz,.h5,.h5ad,.rds,.mtx,.tsv" />
        <div style={{ fontSize: 36, color: 'var(--accent)', marginBottom: 12 }}><InboxOutlined /></div>
        <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 6 }}>拖拽文件到此处，或点击选择</div>
        <div style={{ color: 'var(--text-dim)', fontSize: 12, lineHeight: 1.8 }}>
          10x 三文件格式：barcodes.tsv.gz + genes.tsv.gz + matrix.mtx.gz<br />
          单文件格式：.h5 / .h5ad / .rds · 可一次选择多个样本的全部文件，系统自动按前缀分组<br />
          <span style={{ color: 'var(--text-dim)', opacity: 0.7 }}>
            单文件 ≤ 5 GB · 项目最多 {MAX_SAMPLES} 个样本
            {samples.filter(s => s.status !== 'error').length > 0 &&
              `（已用 ${samples.filter(s => s.status !== 'error').length} / ${MAX_SAMPLES}）`}
          </span>
        </div>
      </div>

      {samples.length > 0 && (
        <div style={{ marginTop: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>

          {/* Search + batch toolbar */}
          {doneSamples.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {/* Search row */}
              {samples.length >= 5 && (
                <Input
                  prefix={<SearchOutlined style={{ color: 'var(--text-dim)' }} />}
                  placeholder="搜索样本名…"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  allowClear
                  size="small"
                  style={{ background: 'var(--bg-card)', border: '1px solid var(--border)',
                            color: 'var(--text)', borderRadius: 8 }}
                />
              )}
              {/* Select-all / invert / batch-delete row */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 14px',
                            background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 8 }}>
                <Checkbox
                  indeterminate={someSelected && !allSelected}
                  checked={allSelected}
                  onChange={toggleSelectAll}
                >
                  <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>
                    {someSelected
                      ? `已选 ${selected.size} / ${doneSamples.length} 个`
                      : keyword
                        ? `全选当前筛选（${visibleDone.length} 个）`
                        : `全选（${doneSamples.length} 个样本）`}
                  </span>
                </Checkbox>
                {someSelected && (
                  <Button
                    size="small" icon={<SwapOutlined />}
                    onClick={invertSelection}
                    style={{ fontSize: 12, color: 'var(--text-dim)', border: '1px solid var(--border)',
                             background: 'transparent' }}
                  >
                    反选
                  </Button>
                )}
                {someSelected && (
                  <Popconfirm
                    title={`删除选中的 ${selected.size} 个样本？`}
                    description="将从项目中移除这些样本的所有文件，不可恢复"
                    onConfirm={handleBatchDelete}
                    okText="删除" cancelText="取消" okButtonProps={{ danger: true }}
                  >
                    <Button
                      danger size="small" icon={<DeleteOutlined />}
                      loading={batchDeleting}
                      style={{ marginLeft: someSelected ? 0 : 'auto', fontSize: 12 }}
                    >
                      批量删除
                    </Button>
                  </Popconfirm>
                )}
              </div>
            </div>
          )}

          {visibleSamples.length === 0 && keyword && (
            <div style={{ textAlign: 'center', padding: '20px 0', color: 'var(--text-dim)', fontSize: 13 }}>
              未找到匹配 &ldquo;{keyword}&rdquo; 的样本
            </div>
          )}

          {visibleSamples.map(s => (
            <div key={s.name} style={{
              background: 'var(--bg-card)', border: `1px solid ${selected.has(s.sampleId) ? 'var(--accent)' : 'var(--border)'}`,
              borderRadius: 8, padding: '10px 14px',
              transition: 'border-color 0.15s',
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: s.status === 'uploading' ? 6 : 0 }}>
                {s.status === 'done' ? (
                  <Checkbox
                    checked={selected.has(s.sampleId)}
                    onChange={() => toggleSelect(s.sampleId)}
                    style={{ flexShrink: 0 }}
                  />
                ) : s.status === 'uploading' ? (
                  <LoadingOutlined spin style={{ color: '#4d88ff', flexShrink: 0 }} />
                ) : s.status === 'error' ? (
                  <CloseCircleFilled style={{ color: '#ff4d4f', flexShrink: 0 }} />
                ) : (
                  <span style={{ width: 14, flexShrink: 0 }}>–</span>
                )}


                <span style={{ fontSize: 13, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {s.name}
                </span>
                <span style={{ fontSize: 11, color: 'var(--text-dim)', flexShrink: 0, marginRight: 4 }}>
                  {s.status === 'done' ? '已上传' : `${s.fileCount} 个文件`}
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
                      style={{ background: 'none', border: 'none', cursor: deleting.has(s.sampleId) ? 'default' : 'pointer',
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
