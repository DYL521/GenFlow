'use client'
import { useState } from 'react'
import { Upload, Progress, message } from 'antd'
import { InboxOutlined } from '@ant-design/icons'
import { presignUpload, uploadComplete } from '@/lib/api'

const { Dragger } = Upload

interface Props {
  projectId: string
  onUploaded: (sampleName: string, sampleId: string) => void
}

export default function FileUploadZone({ projectId, onUploaded }: Props) {
  const [uploading, setUploading] = useState(false)
  const [progress, setProgress] = useState(0)
  const [currentFile, setCurrentFile] = useState('')

  const handleUpload = async (file: File) => {
    setUploading(true)
    setProgress(0)
    setCurrentFile(file.name)
    try {
      const sampleName = file.name.replace(/\.(h5|h5ad|rds|gz|tar\.gz)$/, '')
      const { upload_url, oss_key } = await presignUpload(projectId, sampleName, file.name)
      const xhr = new XMLHttpRequest()
      await new Promise<void>((resolve, reject) => {
        xhr.upload.onprogress = e => {
          if (e.lengthComputable) setProgress(Math.round(e.loaded / e.total * 100))
        }
        xhr.onload = () => xhr.status < 300 ? resolve() : reject(new Error(`HTTP ${xhr.status}`))
        xhr.onerror = () => reject(new Error('Network error'))
        xhr.open('PUT', upload_url)
        xhr.setRequestHeader('Content-Type', 'application/octet-stream')
        xhr.send(file)
      })
      await uploadComplete(projectId, sampleName, sampleName, oss_key)
      onUploaded(sampleName, sampleName)
      message.success(`${file.name} 上传成功`)
    } catch (err) {
      message.error(`上传失败: ${(err as Error).message}`)
    } finally {
      setUploading(false)
      setProgress(0)
      setCurrentFile('')
    }
    return false
  }

  return (
    <div>
      <Dragger
        multiple
        beforeUpload={file => { handleUpload(file); return false }}
        showUploadList={false}
        style={{ background: 'var(--bg-card)', border: '2px dashed var(--accent)',
                 borderRadius: 12, padding: 40 }}
      >
        <p style={{ fontSize: 40, color: 'var(--accent)', margin: 0 }}><InboxOutlined /></p>
        <p style={{ fontSize: 16, fontWeight: 600, marginTop: 12 }}>拖拽文件到此处，或点击选择</p>
        <p style={{ color: 'var(--text-dim)', fontSize: 13 }}>
          支持 10x 三文件格式（barcodes.tsv.gz / features.tsv.gz / matrix.mtx.gz）
          <br />或单文件格式（.h5 / .h5ad / .rds）
        </p>
      </Dragger>
      {uploading && (
        <div style={{ marginTop: 16 }}>
          <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 6 }}>
            正在上传 {currentFile}...
          </div>
          <Progress percent={progress} strokeColor="var(--accent)" />
        </div>
      )}
    </div>
  )
}
