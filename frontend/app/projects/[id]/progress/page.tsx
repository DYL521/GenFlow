'use client'
import { useEffect, useState, useCallback } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { Button } from 'antd'
import AuthGuard from '@/components/AuthGuard'
import ProgressPanel from '@/components/ProgressPanel'
import { useProgress } from '@/lib/useProgress'
import { getProject, type Project } from '@/lib/api'

export default function ProgressPage() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const { steps, logs, connected } = useProgress(id)
  const [project, setProject] = useState<Project | null>(null)

  const fetchProject = useCallback(() => {
    getProject(id).then(setProject).catch(() => {})
  }, [id])

  useEffect(() => {
    fetchProject()
    // Poll every 10s for status updates
    const interval = setInterval(fetchProject, 10000)
    return () => clearInterval(interval)
  }, [fetchProject])

  useEffect(() => {
    if (project?.status === 'completed') {
      setTimeout(() => router.push(`/projects/${id}/result`), 1500)
    }
  }, [project?.status, id, router])

  const doneCount = Object.values(steps).filter(s => s.status === 'done').length
  const totalPct  = Math.round(doneCount / 12 * 100)
  const currentStep = Object.values(steps).find(s => s.status === 'running')

  return (
    <AuthGuard>
      <div style={{ minHeight: '100vh', background: 'var(--bg)', padding: '32px 40px' }}>
        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 32 }}>
          <div>
            <div style={{ fontFamily: 'Syne, sans-serif', fontSize: 22, fontWeight: 800, marginBottom: 6 }}>
              {project?.name ?? '分析中...'}
            </div>
            {project?.grouping && (
              <div style={{ fontSize: 13, color: 'var(--text-dim)' }}>
                <span style={{ color: '#f5a623', fontWeight: 600 }}>{project.grouping.disease_group}</span>
                {' vs '}
                <span style={{ color: '#00cfaa', fontWeight: 600 }}>{project.grouping.control_group}</span>
                {' · '}{project.grouping.samples.length} 个样本
              </div>
            )}
            {currentStep && (
              <div style={{ marginTop: 8, fontSize: 12, color: '#4d88ff' }}>
                正在执行: Step {currentStep.step} · {currentStep.step_name}
              </div>
            )}
            {project?.status === 'completed' && (
              <div style={{ marginTop: 8, fontSize: 13, color: 'var(--accent)' }}>
                ✓ 分析完成，正在跳转结果页...
              </div>
            )}
            {project?.status === 'failed' && (
              <div style={{ marginTop: 8, fontSize: 13, color: '#ff4f6d' }}>
                ✗ 分析失败: {project.error_message}
              </div>
            )}
          </div>

          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: 36, fontWeight: 800, color: 'var(--accent)', lineHeight: 1 }}>
              {totalPct}%
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-dim)', marginTop: 4 }}>
              {doneCount}/12 步完成
            </div>
            <div style={{ fontSize: 11, color: connected ? 'var(--accent)' : 'var(--text-dim)', marginTop: 6 }}>
              {connected ? '● 实时连接' : '○ 连接中...'}
            </div>
          </div>
        </div>

        <ProgressPanel steps={steps} logs={logs} />

        <div style={{ marginTop: 24 }}>
          <Button onClick={() => router.push('/dashboard')}
            style={{ color: 'var(--text-dim)', border: '1px solid var(--border)', background: 'transparent' }}>
            ← 返回项目列表
          </Button>
        </div>
      </div>
    </AuthGuard>
  )
}
