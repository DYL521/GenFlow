'use client'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button, Tag, Progress, Spin } from 'antd'
import { PlusOutlined, LogoutOutlined } from '@ant-design/icons'
import AuthGuard from '@/components/AuthGuard'
import ThemeToggle from '@/components/ThemeToggle'
import { listProjects, authLogout, type Project } from '@/lib/api'
import Link from 'next/link'
import dayjs from 'dayjs'

const STATUS_MAP: Record<string, { label: string; color: string }> = {
  idle:      { label: '未开始', color: '#888' },
  running:   { label: '运行中', color: '#4d88ff' },
  completed: { label: '已完成', color: '#00cfaa' },
  failed:    { label: '失败',   color: '#ff4f6d' },
  stale:     { label: '需重跑', color: '#f5a623' },
  partial:   { label: '进行中', color: '#4d88ff' },
}

export default function DashboardPage() {
  const router = useRouter()
  const [projects, setProjects] = useState<Project[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    listProjects().then(setProjects).catch(() => {}).finally(() => setLoading(false))
  }, [])

  const stats = {
    total:     projects.length,
    running:   projects.filter(p => p.display_status === 'running').length,
    completed: projects.filter(p => p.display_status === 'completed').length,
    failed:    projects.filter(p => p.display_status === 'failed').length,
  }

  return (
    <AuthGuard>
      <div style={{ minHeight: '100vh', background: 'var(--bg)' }}>
        {/* Header */}
        <div style={{
          position: 'sticky', top: 0, zIndex: 10,
          background: 'var(--bg-panel)',
          borderBottom: '1px solid var(--border)',
          padding: '0 clamp(16px, 4vw, 40px)',
          height: 60,
          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          backdropFilter: 'blur(8px)',
        }}>
          <div style={{ fontFamily: 'Syne, sans-serif', fontSize: 22, fontWeight: 800 }}>
            Gen<span style={{ color: 'var(--accent)' }}>Flow</span>
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <ThemeToggle />
            <Button type="primary" icon={<PlusOutlined />}
              style={{ background: 'var(--accent)', border: 'none', color: '#030d0a', fontWeight: 600 }}
              onClick={() => router.push('/projects/new')}>
              <span className="hide-mobile">新建项目</span>
              <span className="show-mobile" style={{ display: 'none' }}>新建</span>
            </Button>
            <Link href="http://localhost:4200" target="_blank"
              style={{ fontSize: 12, color: 'var(--text-dim)', border: '1px solid var(--border)',
                       borderRadius: 6, padding: '4px 10px', textDecoration: 'none' }}>
              Prefect 监控
            </Link>
            <Button icon={<LogoutOutlined />} onClick={authLogout}
              style={{ background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-dim)' }}>
              <span className="hide-mobile">退出</span>
            </Button>
          </div>
        </div>

        <div style={{ padding: 'clamp(20px, 4vw, 40px)' }}>
          {/* Stat cards */}
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
            gap: 16,
            marginBottom: 32,
          }}>
            {[
              { label: '全部项目', value: stats.total,     color: 'var(--text)' },
              { label: '运行中',   value: stats.running,   color: '#4d88ff' },
              { label: '已完成',   value: stats.completed, color: 'var(--accent)' },
              { label: '失败',     value: stats.failed,    color: '#ff4f6d' },
            ].map(({ label, value, color }) => (
              <div key={label} style={{ background: 'var(--bg-card)', border: '1px solid var(--border)',
                                        borderRadius: 12, padding: '20px 24px' }}>
                <div style={{ fontSize: 30, fontWeight: 700, color }}>{value}</div>
                <div style={{ fontSize: 13, color: 'var(--text-dim)', marginTop: 4 }}>{label}</div>
              </div>
            ))}
          </div>

          {/* Project list */}
          <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 12, overflow: 'hidden' }}>
            <div style={{ padding: '18px 24px', borderBottom: '1px solid var(--border)',
                          fontSize: 15, fontWeight: 600 }}>分析项目</div>
            {loading ? (
              <div style={{ textAlign: 'center', padding: 60 }}><Spin /></div>
            ) : projects.length === 0 ? (
              <div style={{ textAlign: 'center', padding: 60, color: 'var(--text-dim)' }}>
                还没有项目，点击「新建项目」开始分析
              </div>
            ) : projects.map(p => {
              const st = STATUS_MAP[p.display_status] ?? STATUS_MAP.idle
              const total = p.steps_total || 12
              const pct = p.display_status === 'completed' ? 100
                : p.steps_total > 0 ? Math.round(p.steps_done / total * 100)
                : 0
              return (
                <div key={p.id} style={{
                  display: 'flex', flexWrap: 'wrap', alignItems: 'center',
                  padding: '14px 24px', borderBottom: '1px solid var(--border)', gap: 12,
                }}>
                  <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                    <div style={{ fontWeight: 600, marginBottom: 3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</div>
                    <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>
                      {dayjs(p.created_at).format('YYYY-MM-DD HH:mm')}
                      {p.grouping?.control_group && ` · ${p.grouping.disease_group} vs ${p.grouping.control_group}`}
                    </div>
                  </div>
                  <Tag style={{ background: `${st.color}20`, color: st.color, border: 'none',
                                borderRadius: 20, padding: '2px 10px', fontSize: 12, flexShrink: 0 }}>
                    {st.label}
                  </Tag>
                  <div style={{ flex: '1 1 120px', minWidth: 100 }}>
                    <Progress percent={pct} size="small" strokeColor={st.color} showInfo={false} />
                    {p.steps_total > 0 && (
                      <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 2 }}>
                        {p.steps_done}/{p.steps_total} 步骤
                      </div>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
                    {p.display_status === 'running' && (
                      <Button size="small" onClick={() => router.push(`/projects/${p.id}/progress`)}
                        style={{ fontSize: 12 }}>查看进度</Button>
                    )}
                    {p.display_status === 'completed' && (
                      <Button size="small" type="primary"
                        style={{ background: 'var(--accent)', border: 'none', color: '#030d0a', fontSize: 12 }}
                        onClick={() => router.push(`/projects/${p.id}/result`)}>
                        查看结果
                      </Button>
                    )}
                    {(p.display_status === 'idle' || p.display_status === 'failed' || p.display_status === 'stale' || p.display_status === 'partial') && (
                      <Button size="small" onClick={() => router.push(`/projects/${p.id}/progress`)}
                        style={{ fontSize: 12 }}>详情</Button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </AuthGuard>
  )
}
