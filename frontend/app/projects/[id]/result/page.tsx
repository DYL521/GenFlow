'use client'
import { useEffect, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { Button, Spin } from 'antd'
import { DownloadOutlined, ArrowLeftOutlined } from '@ant-design/icons'
import AuthGuard from '@/components/AuthGuard'
import { getProject, type Project } from '@/lib/api'

const OSS_BASE = process.env.NEXT_PUBLIC_OSS_BASE ?? ''

async function downloadPdf(url: string, filename: string) {
  const res = await fetch(url)
  const blob = await res.blob()
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = filename
  a.click()
  URL.revokeObjectURL(a.href)
}

export default function ResultPage() {
  const { id } = useParams<{ id: string }>()
  const router  = useRouter()
  const [project, setProject] = useState<Project | null>(null)
  const [loading, setLoading] = useState(true)
  const [pdfLoading, setPdfLoading] = useState(false)

  useEffect(() => {
    getProject(id).then(setProject).catch(() => {}).finally(() => setLoading(false))
  }, [id])

  const reportUrl = project?.result_url
    ? OSS_BASE
      ? `${OSS_BASE}/${project.result_url}`
      : `/api/projects/${id}/report`
    : null

  return (
    <AuthGuard>
      <div style={{ height: '100vh', background: 'var(--bg)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        {/* Topbar */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                      padding: '14px 32px', background: 'var(--bg-panel)',
                      borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <Button icon={<ArrowLeftOutlined />} onClick={() => router.push('/dashboard')}
              style={{ background: 'transparent', border: '1px solid var(--border)',
                       color: 'var(--text-dim)' }} />
            <div>
              <span style={{ fontWeight: 600 }}>{project?.name ?? '分析结果'}</span>
              {project?.grouping && (
                <span style={{ marginLeft: 12, fontSize: 12, color: 'var(--text-dim)' }}>
                  {project.grouping.disease_group} vs {project.grouping.control_group}
                </span>
              )}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 10 }}>
            {reportUrl && (
              <Button icon={<DownloadOutlined />}
                href={reportUrl} target="_blank" rel="noreferrer"
                style={{ background: 'var(--accent)', border: 'none', color: '#030d0a', fontWeight: 600 }}>
                下载 HTML 报告
              </Button>
            )}
            {project?.result_url && (
              <Button icon={<DownloadOutlined />}
                loading={pdfLoading}
                onClick={async () => {
                  setPdfLoading(true)
                  await downloadPdf(`/api/projects/${id}/report.pdf`, `GenFlow_report_${id.slice(0,8)}.pdf`)
                  setPdfLoading(false)
                }}
                style={{ background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-dim)' }}>
                下载 PDF
              </Button>
            )}
          </div>
        </div>

        {/* Content */}
        <div style={{ flex: 1, position: 'relative', minHeight: 0 }}>
          {loading ? (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%' }}>
              <Spin size="large" />
            </div>
          ) : reportUrl ? (
            <iframe
              src={reportUrl}
              style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', border: 'none', display: 'block' }}
              title="Analysis Report"
            />
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center',
                          height: '100%', flexDirection: 'column', gap: 16 }}>
              {project?.status === 'failed' ? (
                <>
                  <div style={{ fontSize: 48 }}>✗</div>
                  <div style={{ fontSize: 20, color: '#ff4f6d', fontWeight: 600 }}>分析失败</div>
                  <div style={{ fontSize: 13, color: 'var(--text-dim)', maxWidth: 500, textAlign: 'center' }}>
                    {project.error_message ?? '未知错误'}
                  </div>
                  <Button onClick={() => router.push('/dashboard')}>返回项目列表</Button>
                </>
              ) : (
                <>
                  <Spin size="large" />
                  <div style={{ color: 'var(--text-dim)', fontSize: 14 }}>报告生成中，请稍候...</div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </AuthGuard>
  )
}
