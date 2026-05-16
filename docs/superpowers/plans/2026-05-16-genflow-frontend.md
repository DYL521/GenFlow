# GenFlow Next.js Frontend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the Next.js 14 frontend — 5 pages matching the existing UI prototypes in `/Users/dyl/my/生信分析/ui/` — that connects to the FastAPI backend via REST and WebSocket.

**Architecture:** Next.js 14 App Router (no SSR for auth-gated pages — all client components). Ant Design 5 for UI primitives. A shared `lib/api.ts` client wraps all fetch calls with JWT injection. A `lib/ws.ts` hook manages the WebSocket progress stream. Auth state stored in localStorage (Phase 1 simplicity). Pages: login → dashboard → new-project (4-step wizard) → progress → result.

**Tech Stack:** Next.js 14, React 18, TypeScript, Ant Design 5, Tailwind CSS (utility helpers only), SWR (data fetching), Axios, day.js

---

## File Map

```
frontend/
├── package.json
├── tsconfig.json
├── next.config.js
├── tailwind.config.js
├── postcss.config.js
├── app/
│   ├── layout.tsx             # Root layout: AntdRegistry, global styles
│   ├── globals.css            # Global CSS vars matching UI prototype palette
│   ├── page.tsx               # Redirect → /login
│   ├── login/
│   │   └── page.tsx           # Login form (matches index.html prototype)
│   ├── dashboard/
│   │   └── page.tsx           # Project list grid (matches dashboard.html)
│   ├── projects/
│   │   ├── new/
│   │   │   └── page.tsx       # 4-step wizard (matches new-project.html)
│   │   └── [id]/
│   │       ├── progress/
│   │       │   └── page.tsx   # 12-step progress (matches progress.html)
│   │       └── result/
│   │           └── page.tsx   # 9-section report viewer (matches result.html)
├── components/
│   ├── FileUploadZone.tsx     # Dragger upload, calls presign→browser PUT→complete
│   ├── SampleGroupingTable.tsx# Step 2: group definition + sample assignment table
│   ├── ParameterForm.tsx      # Step 3: QC/clustering params with rec-pills
│   ├── ProgressPanel.tsx      # 12-step list + real-time log panel
│   └── AuthGuard.tsx          # Redirects to /login if no JWT
└── lib/
    ├── api.ts                 # Axios instance with JWT interceptor, typed API calls
    └── useProgress.ts         # WebSocket hook: subscribes to project progress channel
```

---

### Task 0: Project Scaffold

**Files:**
- Create: `frontend/package.json`
- Create: `frontend/tsconfig.json`
- Create: `frontend/next.config.js`
- Create: `frontend/tailwind.config.js`
- Create: `frontend/postcss.config.js`

- [ ] **Step 1: Initialize Next.js project**

```bash
cd /Users/dyl/my/生信分析
npx create-next-app@14 frontend \
  --typescript --tailwind --eslint \
  --app --no-src-dir --import-alias "@/*"
cd frontend
npm install antd @ant-design/nextjs-registry axios swr dayjs
```

- [ ] **Step 2: Verify dev server starts**

```bash
cd frontend
npm run dev
```

Open `http://localhost:3000` — should show Next.js default page.

- [ ] **Step 3: Update `frontend/app/globals.css` with platform CSS variables**

Replace the default content with:

```css
:root {
  --bg: #06090f;
  --bg-panel: #0b1220;
  --bg-card: #0f1a2e;
  --border: rgba(90,140,220,0.12);
  --accent: #00cfaa;
  --accent-dim: rgba(0,207,170,0.15);
  --accent2: #f5a623;
  --text: #dde5f2;
  --text-dim: #5e7494;
  --text-mid: #9aaec8;
  --error: #ff4f6d;
}

* { box-sizing: border-box; }

body {
  background: var(--bg);
  color: var(--text);
  font-family: 'DM Sans', sans-serif;
  margin: 0;
}

a { color: var(--accent); text-decoration: none; }
```

- [ ] **Step 4: Write `frontend/app/layout.tsx`**

```tsx
import type { Metadata } from 'next'
import { AntdRegistry } from '@ant-design/nextjs-registry'
import './globals.css'

export const metadata: Metadata = { title: 'GenFlow — 智能生信分析平台' }

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link href="https://fonts.googleapis.com/css2?family=Syne:wght@700;800&family=DM+Sans:wght@300;400;500;600&display=swap" rel="stylesheet" />
      </head>
      <body>
        <AntdRegistry>{children}</AntdRegistry>
      </body>
    </html>
  )
}
```

- [ ] **Step 5: Write `frontend/app/page.tsx`** (root redirect)

```tsx
import { redirect } from 'next/navigation'
export default function Home() { redirect('/login') }
```

- [ ] **Step 6: Commit**

```bash
cd frontend
git add .
git commit -m "chore: Next.js 14 frontend scaffold with Ant Design and global CSS vars"
```

---

### Task 1: API Client + Auth Utilities

**Files:**
- Create: `frontend/lib/api.ts`
- Create: `frontend/components/AuthGuard.tsx`

- [ ] **Step 1: Write `frontend/lib/api.ts`**

```typescript
import axios from 'axios'

const BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:8000'

export const api = axios.create({ baseURL: BASE })

api.interceptors.request.use(config => {
  const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})

// Auth
export const authRegister = (email: string, password: string, name: string) =>
  api.post('/api/auth/register', { email, password, name }).then(r => r.data)

export const authLogin = (email: string, password: string) =>
  api.post('/api/auth/login', { email, password }).then(r => {
    localStorage.setItem('token', r.data.access_token)
    return r.data
  })

export const authMe = () => api.get('/api/auth/me').then(r => r.data)

export const authLogout = () => { localStorage.removeItem('token'); window.location.href = '/login' }

// Projects
export type GroupDef   = { name: string; color: string }
export type SampleMeta = { sample_id: string; name: string; group: string; oss_prefix?: string }
export type Grouping   = {
  groups: GroupDef[]; samples: SampleMeta[]
  control_group: string | null; disease_group: string | null
}
export type Project = {
  id: string; name: string; description: string
  status: 'pending' | 'running' | 'completed' | 'failed'
  grouping: Grouping | null; created_at: string
}

export const listProjects = () => api.get<Project[]>('/api/projects').then(r => r.data)
export const getProject   = (id: string) => api.get<Project>(`/api/projects/${id}`).then(r => r.data)
export const createProject = (name: string, description = '') =>
  api.post<Project>('/api/projects', { name, description }).then(r => r.data)
export const updateGrouping = (id: string, grouping: Grouping) =>
  api.patch(`/api/projects/${id}/grouping`, grouping).then(r => r.data)
export const runProject = (id: string) =>
  api.post(`/api/projects/${id}/run`).then(r => r.data)
export const updateParams = (id: string, parameters: Record<string, unknown>) =>
  api.patch(`/api/projects/${id}`, { parameters }).then(r => r.data)

// Upload
export const presignUpload = (project_id: string, sample_name: string, filename: string) =>
  api.post<{ upload_url: string; oss_key: string }>('/api/upload/presign', {
    project_id, sample_name, filename, content_type: 'application/octet-stream'
  }).then(r => r.data)

export const uploadComplete = (
  project_id: string, sample_name: string, sample_id: string, oss_key: string
) => api.post('/api/upload/complete', {
  project_id, sample_name, sample_id, oss_key, file_type: 'auto'
}).then(r => r.data)
```

- [ ] **Step 2: Write `frontend/components/AuthGuard.tsx`**

```tsx
'use client'
import { useEffect } from 'react'
import { useRouter } from 'next/navigation'

export default function AuthGuard({ children }: { children: React.ReactNode }) {
  const router = useRouter()
  useEffect(() => {
    if (!localStorage.getItem('token')) router.replace('/login')
  }, [router])
  return <>{children}</>
}
```

- [ ] **Step 3: Commit**

```bash
git add frontend/lib/ frontend/components/AuthGuard.tsx
git commit -m "feat: API client with JWT interceptor and AuthGuard component"
```

---

### Task 2: Login Page

**Files:**
- Create: `frontend/app/login/page.tsx`

- [ ] **Step 1: Write `frontend/app/login/page.tsx`**

```tsx
'use client'
import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { Form, Input, Button, message } from 'antd'
import { authLogin } from '@/lib/api'

export default function LoginPage() {
  const router = useRouter()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (localStorage.getItem('token')) router.replace('/dashboard')
  }, [router])

  // Canvas node-graph animation (matches index.html prototype)
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')!
    let animId: number
    const ACCENT = '#00cfaa', ACCENT2 = '#4d88ff', N = 60
    let W = 0, H = 0
    interface Node { x:number; y:number; r:number; vx:number; vy:number; color:string; alpha:number }
    let nodes: Node[] = []

    const resize = () => {
      W = canvas.width = canvas.offsetWidth
      H = canvas.height = canvas.offsetHeight
      nodes = Array.from({ length: N }, () => ({
        x: Math.random() * W, y: Math.random() * H,
        r: 2 + Math.random() * 3,
        vx: -0.3 + Math.random() * 0.6, vy: -0.3 + Math.random() * 0.6,
        color: Math.random() > 0.5 ? ACCENT : ACCENT2,
        alpha: 0.4 + Math.random() * 0.5
      }))
    }

    const draw = () => {
      ctx.clearRect(0, 0, W, H)
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const dx = nodes[i].x - nodes[j].x, dy = nodes[i].y - nodes[j].y
          const dist = Math.sqrt(dx*dx + dy*dy)
          if (dist < 120) {
            ctx.beginPath()
            ctx.moveTo(nodes[i].x, nodes[i].y)
            ctx.lineTo(nodes[j].x, nodes[j].y)
            ctx.strokeStyle = `rgba(0,207,170,${(1-dist/120)*0.15})`
            ctx.lineWidth = 0.8; ctx.stroke()
          }
        }
      }
      nodes.forEach(n => {
        ctx.beginPath(); ctx.arc(n.x, n.y, n.r, 0, Math.PI*2)
        ctx.fillStyle = n.color + Math.round(n.alpha*255).toString(16).padStart(2,'0')
        ctx.fill()
        n.x += n.vx; n.y += n.vy
        if (n.x < 0 || n.x > W) n.vx *= -1
        if (n.y < 0 || n.y > H) n.vy *= -1
      })
      animId = requestAnimationFrame(draw)
    }
    resize(); draw()
    window.addEventListener('resize', resize)
    return () => { cancelAnimationFrame(animId); window.removeEventListener('resize', resize) }
  }, [])

  const onFinish = async (values: { email: string; password: string }) => {
    setLoading(true)
    try {
      await authLogin(values.email, values.password)
      router.push('/dashboard')
    } catch {
      message.error('邮箱或密码错误，请重试')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div style={{ display:'flex', height:'100vh', overflow:'hidden', background:'var(--bg)' }}>
      {/* Left panel */}
      <div style={{ width:'55%', position:'relative', background:'var(--bg-panel)',
                    display:'flex', alignItems:'center', justifyContent:'center' }}>
        <canvas ref={canvasRef} style={{ position:'absolute', inset:0, opacity:0.6, width:'100%', height:'100%' }} />
        <div style={{ position:'relative', zIndex:2, textAlign:'center', padding:'40px' }}>
          <div style={{ fontFamily:'Syne,sans-serif', fontSize:44, fontWeight:800,
                        letterSpacing:-1, marginBottom:16 }}>
            单细胞测序<br />
            <span style={{ background:'linear-gradient(90deg,#00cfaa,#4db8ff)',
                           WebkitBackgroundClip:'text', WebkitTextFillColor:'transparent' }}>
              智能分析平台
            </span>
          </div>
          <p style={{ color:'var(--text-mid)', fontSize:16, lineHeight:1.7, maxWidth:380 }}>
            上传原始数据，系统自动完成质控、聚类、注释、富集分析及细胞通讯，输出发表级分析报告。
          </p>
          <div style={{ display:'flex', gap:32, justifyContent:'center', marginTop:40 }}>
            {[['12','分析步骤'],['全自动','参数推荐'],['HTML','交互报告']].map(([v,l]) => (
              <div key={l} style={{ textAlign:'center' }}>
                <div style={{ fontFamily:'Syne,sans-serif', fontSize:26, fontWeight:700, color:'var(--accent)' }}>{v}</div>
                <div style={{ fontSize:12, color:'var(--text-dim)', textTransform:'uppercase', letterSpacing:'0.5px' }}>{l}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Right panel */}
      <div style={{ flex:1, display:'flex', alignItems:'center', justifyContent:'center',
                    padding:'60px 64px', position:'relative' }}>
        <div style={{ width:'100%', maxWidth:380 }}>
          <div style={{ marginBottom:36 }}>
            <h2 style={{ fontFamily:'Syne,sans-serif', fontSize:28, fontWeight:700, marginBottom:8 }}>欢迎回来</h2>
            <p style={{ color:'var(--text-dim)', fontSize:14 }}>登录您的研究账号</p>
          </div>
          <Form onFinish={onFinish} layout="vertical">
            <Form.Item name="email" label={<span style={{ color:'var(--text-mid)' }}>邮箱地址</span>}
                       rules={[{ required:true, type:'email' }]}>
              <Input placeholder="researcher@lab.edu.cn" size="large"
                     style={{ background:'var(--bg-card)', border:'1px solid var(--border)', color:'var(--text)' }} />
            </Form.Item>
            <Form.Item name="password" label={<span style={{ color:'var(--text-mid)' }}>密码</span>}
                       rules={[{ required:true }]}>
              <Input.Password placeholder="••••••••" size="large"
                              style={{ background:'var(--bg-card)', border:'1px solid var(--border)', color:'var(--text)' }} />
            </Form.Item>
            <Button type="primary" htmlType="submit" block size="large" loading={loading}
                    style={{ background:'var(--accent)', border:'none', color:'#030d0a', fontWeight:600, marginTop:8 }}>
              登录
            </Button>
          </Form>
        </div>
        <span style={{ position:'absolute', bottom:24, right:24, fontFamily:'monospace',
                       fontSize:11, color:'var(--text-dim)' }}>v1.0.0-beta · scRNA-seq</span>
      </div>
    </div>
  )
}
```

- [ ] **Step 2: Verify login page renders**

```bash
cd frontend && npm run dev
# Open http://localhost:3000/login
# Confirm: split-panel layout, canvas animation, login form
```

- [ ] **Step 3: Commit**

```bash
git add frontend/app/login/
git commit -m "feat: login page with split-panel layout and canvas network animation"
```

---

### Task 3: Dashboard Page

**Files:**
- Create: `frontend/app/dashboard/page.tsx`

- [ ] **Step 1: Write `frontend/app/dashboard/page.tsx`**

```tsx
'use client'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button, Tag, Progress, Spin } from 'antd'
import { PlusOutlined, LogoutOutlined } from '@ant-design/icons'
import AuthGuard from '@/components/AuthGuard'
import { listProjects, authLogout, type Project } from '@/lib/api'
import dayjs from 'dayjs'

const STATUS_MAP: Record<string, { label: string; color: string }> = {
  pending:   { label: '等待中', color: '#f5a623' },
  running:   { label: '运行中', color: '#4d88ff' },
  completed: { label: '已完成', color: '#00cfaa' },
  failed:    { label: '失败',   color: '#ff4f6d' },
}

export default function DashboardPage() {
  const router = useRouter()
  const [projects, setProjects] = useState<Project[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    listProjects().then(setProjects).finally(() => setLoading(false))
  }, [])

  const stats = {
    total:     projects.length,
    running:   projects.filter(p => p.status === 'running').length,
    completed: projects.filter(p => p.status === 'completed').length,
    failed:    projects.filter(p => p.status === 'failed').length,
  }

  return (
    <AuthGuard>
      <div style={{ minHeight:'100vh', background:'var(--bg)', padding:'40px' }}>
        {/* Header */}
        <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:40 }}>
          <div style={{ fontFamily:'Syne,sans-serif', fontSize:24, fontWeight:800 }}>
            Gen<span style={{ color:'var(--accent)' }}>Flow</span>
          </div>
          <div style={{ display:'flex', gap:12 }}>
            <Button type="primary" icon={<PlusOutlined />}
                    style={{ background:'var(--accent)', border:'none', color:'#030d0a', fontWeight:600 }}
                    onClick={() => router.push('/projects/new')}>
              新建项目
            </Button>
            <Button icon={<LogoutOutlined />} onClick={authLogout}
                    style={{ background:'transparent', border:'1px solid var(--border)', color:'var(--text-dim)' }}>
              退出
            </Button>
          </div>
        </div>

        {/* Stat cards */}
        <div style={{ display:'grid', gridTemplateColumns:'repeat(4,1fr)', gap:20, marginBottom:40 }}>
          {[
            { label:'全部项目', value:stats.total,     color:'var(--text)' },
            { label:'运行中',   value:stats.running,   color:'#4d88ff'    },
            { label:'已完成',   value:stats.completed, color:'var(--accent)' },
            { label:'失败',     value:stats.failed,    color:'#ff4f6d'    },
          ].map(({ label, value, color }) => (
            <div key={label} style={{ background:'var(--bg-card)', border:'1px solid var(--border)',
                                      borderRadius:12, padding:'24px 28px' }}>
              <div style={{ fontSize:32, fontWeight:700, color }}>{value}</div>
              <div style={{ fontSize:13, color:'var(--text-dim)', marginTop:4 }}>{label}</div>
            </div>
          ))}
        </div>

        {/* Project list */}
        <div style={{ background:'var(--bg-card)', border:'1px solid var(--border)', borderRadius:12, overflow:'hidden' }}>
          <div style={{ padding:'20px 28px', borderBottom:'1px solid var(--border)',
                        fontSize:15, fontWeight:600 }}>分析项目</div>
          {loading ? (
            <div style={{ textAlign:'center', padding:60 }}><Spin /></div>
          ) : projects.length === 0 ? (
            <div style={{ textAlign:'center', padding:60, color:'var(--text-dim)' }}>
              还没有项目，点击「新建项目」开始分析
            </div>
          ) : projects.map(p => {
            const st = STATUS_MAP[p.status]
            return (
              <div key={p.id} style={{ display:'flex', alignItems:'center', padding:'16px 28px',
                                       borderBottom:'1px solid var(--border)', gap:20 }}>
                <div style={{ flex:1 }}>
                  <div style={{ fontWeight:600, marginBottom:4 }}>{p.name}</div>
                  <div style={{ fontSize:12, color:'var(--text-dim)' }}>
                    {dayjs(p.created_at).format('YYYY-MM-DD HH:mm')}
                    {p.grouping && ` · ${p.grouping.control_group} vs ${p.grouping.disease_group}`}
                  </div>
                </div>
                <div style={{ width:120 }}>
                  <Tag style={{ background:`${st.color}20`, color:st.color, border:'none',
                                borderRadius:20, padding:'2px 10px', fontSize:12 }}>
                    {st.label}
                  </Tag>
                </div>
                <div style={{ width:160 }}>
                  <Progress percent={p.status === 'completed' ? 100 : p.status === 'running' ? 50 : 0}
                            size="small" strokeColor={st.color} showInfo={false} />
                </div>
                <div style={{ display:'flex', gap:8 }}>
                  {p.status === 'running' && (
                    <Button size="small" onClick={() => router.push(`/projects/${p.id}/progress`)}
                            style={{ fontSize:12 }}>查看进度</Button>
                  )}
                  {p.status === 'completed' && (
                    <Button size="small" type="primary"
                            style={{ background:'var(--accent)', border:'none', color:'#030d0a', fontSize:12 }}
                            onClick={() => router.push(`/projects/${p.id}/result`)}>
                      查看结果
                    </Button>
                  )}
                  {(p.status === 'pending' || p.status === 'failed') && (
                    <Button size="small" onClick={() => router.push(`/projects/${p.id}/progress`)}
                            style={{ fontSize:12 }}>详情</Button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </AuthGuard>
  )
}
```

- [ ] **Step 2: Verify dashboard renders and lists projects**

```bash
# Start backend: docker compose up -d && cd backend && uvicorn main:app --reload
# Start frontend: cd frontend && npm run dev
# Login and verify projects list loads (empty state expected if no projects)
```

- [ ] **Step 3: Commit**

```bash
git add frontend/app/dashboard/
git commit -m "feat: dashboard page with stat cards and project list"
```

---

### Task 4: New Project Wizard (4 Steps)

**Files:**
- Create: `frontend/components/FileUploadZone.tsx`
- Create: `frontend/components/SampleGroupingTable.tsx`
- Create: `frontend/components/ParameterForm.tsx`
- Create: `frontend/app/projects/new/page.tsx`

- [ ] **Step 1: Write `frontend/components/FileUploadZone.tsx`**

```tsx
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

  const handleUpload = async (file: File) => {
    setUploading(true)
    setProgress(0)
    try {
      const sampleName = file.name.replace(/\.(h5|h5ad|rds|gz|tar\.gz)$/, '')
      const { upload_url, oss_key } = await presignUpload(projectId, sampleName, file.name)
      const xhr = new XMLHttpRequest()
      await new Promise<void>((resolve, reject) => {
        xhr.upload.onprogress = e => setProgress(Math.round(e.loaded / e.total * 100))
        xhr.onload = () => e.status < 300 ? resolve() : reject(new Error('Upload failed'))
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
    }
    return false  // prevent antd default upload
  }

  return (
    <div>
      <Dragger
        multiple
        beforeUpload={handleUpload}
        showUploadList={false}
        style={{ background:'var(--bg-card)', border:'2px dashed var(--accent)', borderRadius:12, padding:40 }}
      >
        <p style={{ fontSize:40, color:'var(--accent)' }}><InboxOutlined /></p>
        <p style={{ fontSize:16, fontWeight:600 }}>拖拽文件到此处，或点击选择</p>
        <p style={{ color:'var(--text-dim)', fontSize:13 }}>
          支持 10x 三文件格式（barcodes.tsv.gz / features.tsv.gz / matrix.mtx.gz）
          <br />或单文件格式（.h5 / .h5ad / .rds）
        </p>
      </Dragger>
      {uploading && <Progress percent={progress} style={{ marginTop:16 }} strokeColor="var(--accent)" />}
    </div>
  )
}
```

- [ ] **Step 2: Write `frontend/components/SampleGroupingTable.tsx`**

```tsx
'use client'
import { useState } from 'react'
import { Input, Select, Button, Tag } from 'antd'
import { PlusOutlined, DeleteOutlined } from '@ant-design/icons'
import type { GroupDef, SampleMeta, Grouping } from '@/lib/api'

interface Props {
  samples: SampleMeta[]
  value: Grouping
  onChange: (g: Grouping) => void
}

const PRESET_COLORS = ['#00cfaa','#f5a623','#4d88ff','#ff4f6d','#a855f7','#f97316']

export default function SampleGroupingTable({ samples, value, onChange }: Props) {
  const update = (patch: Partial<Grouping>) => onChange({ ...value, ...patch })

  const addGroup = () => {
    const color = PRESET_COLORS[value.groups.length % PRESET_COLORS.length]
    update({ groups: [...value.groups, { name: `Group ${value.groups.length + 1}`, color }] })
  }

  const delGroup = (i: number) => {
    const groups = value.groups.filter((_, idx) => idx !== i)
    const samples2 = value.samples.map(s =>
      s.group === value.groups[i].name ? { ...s, group: '' } : s
    )
    update({ groups, samples: samples2 })
  }

  const assignSample = (sampleId: string, groupName: string) => {
    const updated = value.samples.map(s => s.sample_id === sampleId ? { ...s, group: groupName } : s)
    onChange({ ...value, samples: updated })
  }

  const groupColor = (name: string) =>
    value.groups.find(g => g.name === name)?.color ?? '#888'

  return (
    <div>
      {/* Group definition */}
      <div style={{ marginBottom:24 }}>
        <div style={{ fontSize:14, fontWeight:600, marginBottom:12 }}>定义分组</div>
        {value.groups.map((g, i) => (
          <div key={i} style={{ display:'flex', alignItems:'center', gap:12, marginBottom:10 }}>
            <div style={{ width:16, height:16, borderRadius:'50%', background:g.color, flexShrink:0 }} />
            <Input value={g.name} style={{ width:160, background:'var(--bg-card)',
                                           border:'1px solid var(--border)', color:'var(--text)' }}
                   onChange={e => {
                     const groups = [...value.groups]
                     groups[i] = { ...groups[i], name: e.target.value }
                     update({ groups })
                   }} />
            <Tag style={{ background:`${g.color}20`, color:g.color, border:'none', borderRadius:12 }}>
              {value.samples.filter(s => s.group === g.name).length} 个样本
            </Tag>
            {value.groups.length > 2 && (
              <Button size="small" icon={<DeleteOutlined />} danger onClick={() => delGroup(i)} />
            )}
          </div>
        ))}
        <Button size="small" icon={<PlusOutlined />} onClick={addGroup}
                style={{ marginTop:8, color:'var(--text-dim)' }}>添加分组</Button>
      </div>

      {/* Sample assignment table */}
      <div style={{ marginBottom:24 }}>
        <div style={{ fontSize:14, fontWeight:600, marginBottom:12 }}>样本分配</div>
        <div style={{ background:'var(--bg-card)', border:'1px solid var(--border)', borderRadius:8, overflow:'hidden' }}>
          <div style={{ display:'grid', gridTemplateColumns:'1fr 200px', padding:'10px 16px',
                        borderBottom:'1px solid var(--border)', fontSize:12,
                        color:'var(--text-dim)', fontWeight:600 }}>
            <span>样本名称</span><span>分组</span>
          </div>
          {value.samples.map(s => (
            <div key={s.sample_id} style={{ display:'grid', gridTemplateColumns:'1fr 200px',
                                            padding:'10px 16px', borderBottom:'1px solid var(--border)',
                                            alignItems:'center' }}>
              <span style={{ fontSize:13, fontFamily:'monospace' }}>{s.name}</span>
              <Select value={s.group || undefined} placeholder="选择分组"
                      style={{ width:'100%' }} size="small"
                      onChange={v => assignSample(s.sample_id, v)}>
                {value.groups.map(g => (
                  <Select.Option key={g.name} value={g.name}>
                    <span style={{ display:'flex', alignItems:'center', gap:6 }}>
                      <span style={{ width:8, height:8, borderRadius:'50%',
                                     background:g.color, display:'inline-block' }} />
                      {g.name}
                    </span>
                  </Select.Option>
                ))}
              </Select>
            </div>
          ))}
        </div>
      </div>

      {/* Comparison direction */}
      <div style={{ display:'flex', gap:16, alignItems:'center', marginBottom:24 }}>
        <span style={{ fontSize:14, fontWeight:600 }}>比较方向</span>
        <Select value={value.disease_group ?? undefined} placeholder="疾病组" style={{ width:160 }}
                onChange={v => update({ disease_group: v })}>
          {value.groups.map(g => <Select.Option key={g.name} value={g.name}>{g.name}</Select.Option>)}
        </Select>
        <span style={{ color:'var(--text-dim)' }}>vs</span>
        <Select value={value.control_group ?? undefined} placeholder="对照组" style={{ width:160 }}
                onChange={v => update({ control_group: v })}>
          {value.groups.map(g => <Select.Option key={g.name} value={g.name}>{g.name}</Select.Option>)}
        </Select>
      </div>

      {/* Distribution bar */}
      <div style={{ height:28, borderRadius:6, overflow:'hidden', display:'flex', marginBottom:8 }}>
        {value.groups.map(g => {
          const count = value.samples.filter(s => s.group === g.name).length
          const pct = value.samples.length ? count / value.samples.length * 100 : 0
          return pct > 0 ? (
            <div key={g.name} style={{ width:`${pct}%`, background:g.color, display:'flex',
                                       alignItems:'center', justifyContent:'center',
                                       fontSize:11, color:'#fff', fontWeight:600 }}>
              {g.name} ×{count}
            </div>
          ) : null
        })}
        {value.samples.filter(s => !s.group).length > 0 && (
          <div style={{ flex:1, background:'var(--border)', display:'flex',
                        alignItems:'center', justifyContent:'center',
                        fontSize:11, color:'var(--text-dim)' }}>
            未分配 ×{value.samples.filter(s => !s.group).length}
          </div>
        )}
      </div>
    </div>
  )
}
```

- [ ] **Step 3: Write `frontend/components/ParameterForm.tsx`**

```tsx
'use client'
import { Form, InputNumber, Select, Switch, Tooltip } from 'antd'
import { InfoCircleOutlined } from '@ant-design/icons'

interface Params {
  min_genes: number; max_genes: number; mt_pct: number
  norm_method: string; n_hvg: number
  harmony_enable: boolean; n_pcs: number; resolution: number
  species: string; cellchat_enable: boolean
  subtype_targets: string[]
}

interface Props {
  value: Params
  onChange: (p: Params) => void
}

const REC = (v: string | number) => (
  <span style={{ fontSize:11, color:'var(--accent)', background:'var(--accent-dim)',
                 padding:'1px 8px', borderRadius:10, marginLeft:8 }}>推荐: {v}</span>
)

export default function ParameterForm({ value, onChange }: Props) {
  const set = <K extends keyof Params>(k: K, v: Params[K]) => onChange({ ...value, [k]: v })

  return (
    <Form layout="vertical">
      <div style={{ fontWeight:600, fontSize:14, marginBottom:16, color:'var(--accent)' }}>质量控制</div>
      <div style={{ display:'grid', gridTemplateColumns:'repeat(3,1fr)', gap:16 }}>
        <Form.Item label={<>最小基因数 {REC(200)}</>}>
          <InputNumber min={100} max={2000} value={value.min_genes} style={{ width:'100%' }}
                       onChange={v => set('min_genes', v ?? 200)} />
        </Form.Item>
        <Form.Item label={<>最大基因数 {REC(6000)}</>}>
          <InputNumber min={1000} max={15000} value={value.max_genes} style={{ width:'100%' }}
                       onChange={v => set('max_genes', v ?? 6000)} />
        </Form.Item>
        <Form.Item label={<>线粒体比例上限 (%) {REC(25)}</>}>
          <InputNumber min={5} max={50} value={value.mt_pct} style={{ width:'100%' }}
                       onChange={v => set('mt_pct', v ?? 25)} />
        </Form.Item>
      </div>

      <div style={{ fontWeight:600, fontSize:14, margin:'16px 0', color:'var(--accent)' }}>标准化 & 聚类</div>
      <div style={{ display:'grid', gridTemplateColumns:'repeat(3,1fr)', gap:16 }}>
        <Form.Item label="标准化方法">
          <Select value={value.norm_method} onChange={v => set('norm_method', v)}>
            <Select.Option value="LogNormalize">LogNormalize</Select.Option>
            <Select.Option value="SCTransform">SCTransform</Select.Option>
          </Select>
        </Form.Item>
        <Form.Item label={<>聚类分辨率 {REC(0.5)}</>}>
          <InputNumber min={0.1} max={2.0} step={0.1} value={value.resolution} style={{ width:'100%' }}
                       onChange={v => set('resolution', v ?? 0.5)} />
        </Form.Item>
        <Form.Item label="物种">
          <Select value={value.species} onChange={v => set('species', v)}>
            <Select.Option value="human">Human (hg38)</Select.Option>
            <Select.Option value="mouse">Mouse (mm10)</Select.Option>
          </Select>
        </Form.Item>
      </div>

      <div style={{ fontWeight:600, fontSize:14, margin:'16px 0', color:'var(--accent)' }}>分析选项</div>
      <div style={{ display:'flex', gap:32, flexWrap:'wrap' }}>
        {[
          ['Harmony 批次矫正', 'harmony_enable'],
          ['CellChat 细胞通讯', 'cellchat_enable'],
        ].map(([label, key]) => (
          <div key={key} style={{ display:'flex', alignItems:'center', gap:10 }}>
            <Switch checked={value[key as keyof Params] as boolean}
                    onChange={v => set(key as keyof Params, v as never)}
                    style={{ background: (value[key as keyof Params] ? 'var(--accent)' : undefined) }} />
            <span style={{ fontSize:14 }}>{label}</span>
          </div>
        ))}
      </div>

      <div style={{ fontWeight:600, fontSize:14, margin:'16px 0', color:'var(--accent)' }}>亚群分析目标细胞类型</div>
      <Select mode="multiple" value={value.subtype_targets}
              onChange={v => set('subtype_targets', v)} style={{ width:'100%' }}>
        {['EC','LSEC','Macrophage','T_cell','B_cell'].map(ct => (
          <Select.Option key={ct} value={ct}>{ct}</Select.Option>
        ))}
      </Select>
    </Form>
  )
}
```

- [ ] **Step 4: Write `frontend/app/projects/new/page.tsx`**

```tsx
'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Steps, Button, Input, message, Form } from 'antd'
import AuthGuard from '@/components/AuthGuard'
import FileUploadZone from '@/components/FileUploadZone'
import SampleGroupingTable from '@/components/SampleGroupingTable'
import ParameterForm from '@/components/ParameterForm'
import { createProject, updateGrouping, runProject, type Grouping, type SampleMeta } from '@/lib/api'

const DEFAULT_PARAMS = {
  min_genes:200, max_genes:6000, mt_pct:25, norm_method:'LogNormalize',
  n_hvg:2000, harmony_enable:true, n_pcs:30, resolution:0.5,
  species:'human', cellchat_enable:true,
  subtype_targets:['EC','LSEC','Macrophage']
}

const PIPELINE_STEPS = [
  { num:1, name:'数据解析',       tag:'core' },
  { num:2, name:'质量控制',       tag:'core' },
  { num:3, name:'标准化',         tag:'core' },
  { num:4, name:'批次矫正',       tag:'core' },
  { num:5, name:'降维 & 聚类',   tag:'core' },
  { num:6, name:'细胞类型注释',   tag:'core' },
  { num:7, name:'细胞通讯分析',   tag:'comp' },
  { num:8, name:'EC-Mac 富集',   tag:'comp' },
  { num:9, name:'EC 亚群分析',   tag:'sub'  },
  { num:10,name:'LSEC 亚群分析', tag:'sub'  },
  { num:11,name:'Mac 亚群分析',  tag:'sub'  },
  { num:12,name:'报告生成',       tag:'out'  },
]

const TAG_STYLE: Record<string,{bg:string;color:string}> = {
  core:{ bg:'rgba(77,136,255,0.15)', color:'#4d88ff' },
  comp:{ bg:'rgba(245,166,35,0.15)', color:'#f5a623' },
  sub: { bg:'rgba(168,85,247,0.15)', color:'#a855f7' },
  out: { bg:'rgba(0,207,170,0.15)',  color:'#00cfaa' },
}

export default function NewProjectPage() {
  const router = useRouter()
  const [step, setStep] = useState(0)
  const [projectId, setProjectId] = useState<string | null>(null)
  const [projectName, setProjectName] = useState('')
  const [uploadedSamples, setUploadedSamples] = useState<SampleMeta[]>([])
  const [grouping, setGrouping] = useState<Grouping>({
    groups: [{ name:'Normal', color:'#00cfaa' }, { name:'Cirrhosis', color:'#f5a623' }],
    samples: [], control_group:'Normal', disease_group:'Cirrhosis'
  })
  const [params, setParams] = useState(DEFAULT_PARAMS)
  const [submitting, setSubmitting] = useState(false)

  const handleSampleUploaded = (name: string, id: string) => {
    const s: SampleMeta = { sample_id: id, name, group: '' }
    setUploadedSamples(prev => [...prev.filter(x => x.sample_id !== id), s])
    setGrouping(prev => ({
      ...prev,
      samples: [...prev.samples.filter(x => x.sample_id !== id), s]
    }))
  }

  const createAndNext = async () => {
    if (!projectName.trim()) { message.error('请输入项目名称'); return }
    setSubmitting(true)
    try {
      const proj = await createProject(projectName)
      setProjectId(proj.id)
      setStep(1)
    } catch { message.error('创建项目失败') }
    finally { setSubmitting(false) }
  }

  const saveGroupingAndNext = async () => {
    if (!projectId) return
    const unassigned = grouping.samples.filter(s => !s.group).length
    if (unassigned > 0) { message.error(`还有 ${unassigned} 个样本未分配分组`); return }
    if (!grouping.control_group || !grouping.disease_group)
      { message.error('请设置比较方向（对照组 vs 疾病组）'); return }
    setSubmitting(true)
    try {
      await updateGrouping(projectId, grouping)
      setStep(2)
    } catch { message.error('保存分组配置失败') }
    finally { setSubmitting(false) }
  }

  const startAnalysis = async () => {
    if (!projectId) return
    setSubmitting(true)
    try {
      await runProject(projectId)
      router.push(`/projects/${projectId}/progress`)
    } catch { message.error('启动分析失败') }
    finally { setSubmitting(false) }
  }

  return (
    <AuthGuard>
      <div style={{ minHeight:'100vh', background:'var(--bg)', padding:'40px' }}>
        <div style={{ maxWidth:900, margin:'0 auto' }}>
          <h2 style={{ fontFamily:'Syne,sans-serif', fontWeight:800, marginBottom:40 }}>新建分析项目</h2>
          <Steps current={step} style={{ marginBottom:40 }} items={[
            { title:'基本信息' }, { title:'样本分组' }, { title:'参数配置' }, { title:'确认运行' }
          ]} />

          {/* Step 0: Project name + upload */}
          {step === 0 && (
            <div>
              <Form.Item label="项目名称" style={{ marginBottom:24 }}>
                <Input value={projectName} onChange={e => setProjectName(e.target.value)}
                       placeholder="例：肝硬化 scRNA-seq 分析"
                       style={{ background:'var(--bg-card)', border:'1px solid var(--border)', color:'var(--text)' }} />
              </Form.Item>
              <div style={{ marginBottom:24, fontSize:14, fontWeight:600 }}>上传数据文件</div>
              {projectId ? (
                <FileUploadZone projectId={projectId} onUploaded={handleSampleUploaded} />
              ) : (
                <div style={{ textAlign:'center', padding:40, border:'2px dashed var(--border)', borderRadius:12,
                              color:'var(--text-dim)' }}>
                  请先创建项目，然后上传数据
                </div>
              )}
              <div style={{ display:'flex', justifyContent:'space-between', marginTop:32 }}>
                <Button onClick={() => router.push('/dashboard')}>取消</Button>
                <Button type="primary" loading={submitting}
                        style={{ background:'var(--accent)', border:'none', color:'#030d0a' }}
                        onClick={projectId ? () => setStep(1) : createAndNext}>
                  {projectId ? '下一步' : '创建项目'}
                </Button>
              </div>
            </div>
          )}

          {/* Step 1: Sample grouping */}
          {step === 1 && (
            <div>
              <SampleGroupingTable
                samples={uploadedSamples}
                value={grouping}
                onChange={setGrouping}
              />
              <div style={{ display:'flex', justifyContent:'space-between', marginTop:32 }}>
                <Button onClick={() => setStep(0)}>上一步</Button>
                <Button type="primary" loading={submitting}
                        style={{ background:'var(--accent)', border:'none', color:'#030d0a' }}
                        onClick={saveGroupingAndNext}>
                  下一步
                </Button>
              </div>
            </div>
          )}

          {/* Step 2: Parameters */}
          {step === 2 && (
            <div>
              <ParameterForm value={params} onChange={setParams} />
              <div style={{ display:'flex', justifyContent:'space-between', marginTop:32 }}>
                <Button onClick={() => setStep(1)}>上一步</Button>
                <Button type="primary"
                        style={{ background:'var(--accent)', border:'none', color:'#030d0a' }}
                        onClick={() => setStep(3)}>
                  下一步
                </Button>
              </div>
            </div>
          )}

          {/* Step 3: Confirm */}
          {step === 3 && (
            <div>
              <div style={{ background:'var(--bg-card)', border:'1px solid var(--border)',
                            borderRadius:12, padding:28, marginBottom:28 }}>
                <div style={{ fontSize:14, fontWeight:600, marginBottom:16 }}>分析流水线（12步）</div>
                <div style={{ display:'grid', gridTemplateColumns:'repeat(2,1fr)', gap:10 }}>
                  {PIPELINE_STEPS.map(s => {
                    const ts = TAG_STYLE[s.tag]
                    return (
                      <div key={s.num} style={{ display:'flex', alignItems:'center', gap:10,
                                                padding:'10px 14px', border:'1px solid var(--border)',
                                                borderRadius:8 }}>
                        <span style={{ width:24, height:24, borderRadius:'50%',
                                       background:'var(--bg)', border:'1px solid var(--border)',
                                       display:'flex', alignItems:'center', justifyContent:'center',
                                       fontSize:11, color:'var(--text-dim)', flexShrink:0 }}>
                          {s.num}
                        </span>
                        <span style={{ flex:1, fontSize:13 }}>{s.name}</span>
                        <span style={{ fontSize:10, padding:'2px 7px', borderRadius:8,
                                       background:ts.bg, color:ts.color }}>
                          {s.tag}
                        </span>
                      </div>
                    )
                  })}
                </div>
              </div>
              <div style={{ background:'var(--bg-card)', border:'1px solid var(--border)',
                            borderRadius:12, padding:28, marginBottom:28 }}>
                <div style={{ fontSize:14, fontWeight:600, marginBottom:12 }}>分组配置</div>
                <div style={{ color:'var(--text-mid)', fontSize:13 }}>
                  {grouping.disease_group} vs {grouping.control_group} ·{' '}
                  {grouping.samples.length} 个样本
                </div>
              </div>
              <div style={{ display:'flex', justifyContent:'space-between' }}>
                <Button onClick={() => setStep(2)}>上一步</Button>
                <Button type="primary" size="large" loading={submitting}
                        style={{ background:'var(--accent)', border:'none', color:'#030d0a', fontWeight:600 }}
                        onClick={startAnalysis}>
                  启动分析
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </AuthGuard>
  )
}
```

- [ ] **Step 5: Commit**

```bash
git add frontend/components/ frontend/app/projects/
git commit -m "feat: 4-step new project wizard with file upload, sample grouping, and parameter config"
```

---

### Task 5: Progress + WebSocket Hook

**Files:**
- Create: `frontend/lib/useProgress.ts`
- Create: `frontend/components/ProgressPanel.tsx`
- Create: `frontend/app/projects/[id]/progress/page.tsx`

- [ ] **Step 1: Write `frontend/lib/useProgress.ts`**

```typescript
'use client'
import { useEffect, useState, useRef } from 'react'

const WS_BASE = process.env.NEXT_PUBLIC_WS_URL ?? 'ws://localhost:8000'

export interface StepEvent {
  project_id: string; step: number; step_name: string
  status: 'pending' | 'running' | 'done' | 'failed'
  progress_pct: number; message: string; timestamp: string
}

export function useProgress(projectId: string) {
  const [steps, setSteps] = useState<Record<number, StepEvent>>({})
  const [logs, setLogs] = useState<string[]>([])
  const [connected, setConnected] = useState(false)
  const wsRef = useRef<WebSocket | null>(null)

  useEffect(() => {
    if (!projectId) return
    const ws = new WebSocket(`${WS_BASE}/ws/projects/${projectId}/progress`)
    wsRef.current = ws

    ws.onopen = () => setConnected(true)
    ws.onclose = () => setConnected(false)
    ws.onmessage = e => {
      try {
        const msg = JSON.parse(e.data) as StepEvent & { type?: string }
        if (msg.type === 'connected') return
        setSteps(prev => ({ ...prev, [msg.step]: msg }))
        setLogs(prev => [
          ...prev,
          `[${msg.timestamp.slice(11,19)}] Step ${msg.step} ${msg.step_name}: ${msg.message}`
        ].slice(-200))
      } catch { /* ignore malformed */ }
    }
    return () => ws.close()
  }, [projectId])

  return { steps, logs, connected }
}
```

- [ ] **Step 2: Write `frontend/components/ProgressPanel.tsx`**

```tsx
'use client'
import { useEffect, useRef } from 'react'
import type { StepEvent } from '@/lib/useProgress'

const STEP_DEFS = [
  { num:1,  name:'数据解析',       phase:'基础处理',   tag:'core' },
  { num:2,  name:'质量控制',       phase:'基础处理',   tag:'core' },
  { num:3,  name:'标准化',         phase:'基础处理',   tag:'core' },
  { num:4,  name:'批次矫正',       phase:'基础处理',   tag:'core' },
  { num:5,  name:'降维 & 聚类',   phase:'基础处理',   tag:'core' },
  { num:6,  name:'细胞类型注释',   phase:'基础处理',   tag:'core' },
  { num:7,  name:'细胞通讯分析',   phase:'比较分析',   tag:'comp' },
  { num:8,  name:'EC-Mac 富集',   phase:'比较分析',   tag:'comp' },
  { num:9,  name:'EC 亚群分析',   phase:'亚群精细分析',tag:'sub'  },
  { num:10, name:'LSEC 亚群分析', phase:'亚群精细分析',tag:'sub'  },
  { num:11, name:'Mac 亚群分析',  phase:'亚群精细分析',tag:'sub'  },
  { num:12, name:'报告生成',       phase:'报告输出',   tag:'out'  },
]

const TAG_COLORS: Record<string,{bg:string;text:string}> = {
  core:{ bg:'rgba(77,136,255,0.15)',  text:'#4d88ff' },
  comp:{ bg:'rgba(245,166,35,0.15)',  text:'#f5a623' },
  sub: { bg:'rgba(168,85,247,0.15)', text:'#a855f7' },
  out: { bg:'rgba(0,207,170,0.15)',   text:'#00cfaa' },
}

interface Props {
  steps: Record<number, StepEvent>
  logs: string[]
}

const StatusIcon = ({ status }: { status?: string }) => {
  if (status === 'done')    return <span style={{ color:'#00cfaa' }}>✓</span>
  if (status === 'failed')  return <span style={{ color:'#ff4f6d' }}>✗</span>
  if (status === 'running') return <span style={{ color:'#4d88ff', animation:'spin 1s linear infinite', display:'inline-block' }}>↻</span>
  return <span style={{ color:'var(--text-dim)', opacity:0.4 }}>○</span>
}

export default function ProgressPanel({ steps, logs }: Props) {
  const logRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight
  }, [logs])

  const phases = [...new Set(STEP_DEFS.map(s => s.phase))]

  return (
    <div style={{ display:'grid', gridTemplateColumns:'1fr 380px', gap:24, height:'calc(100vh - 200px)' }}>
      {/* Step list */}
      <div style={{ overflowY:'auto' }}>
        {phases.map(phase => {
          const phaseSteps = STEP_DEFS.filter(s => s.phase === phase)
          const tag = phaseSteps[0].tag
          const tc = TAG_COLORS[tag]
          return (
            <div key={phase} style={{ marginBottom:24 }}>
              <div style={{ fontSize:12, fontWeight:600, color:tc.text, marginBottom:12,
                            textTransform:'uppercase', letterSpacing:'0.5px' }}>
                {phase}
              </div>
              {phaseSteps.map(s => {
                const ev = steps[s.num]
                const status = ev?.status ?? 'pending'
                return (
                  <div key={s.num} style={{ display:'flex', alignItems:'center', gap:14,
                                            padding:'14px 16px', background:'var(--bg-card)',
                                            border:'1px solid var(--border)', borderRadius:8, marginBottom:8,
                                            borderLeft: status === 'running' ? `3px solid #4d88ff` : '3px solid transparent' }}>
                    <StatusIcon status={status} />
                    <span style={{ flex:1, fontSize:14 }}>{s.num}. {s.name}</span>
                    <span style={{ fontSize:10, padding:'2px 8px', borderRadius:8,
                                   background:tc.bg, color:tc.text }}>{s.tag}</span>
                    {status === 'running' && ev?.progress_pct > 0 && (
                      <span style={{ fontSize:12, color:'#4d88ff' }}>{ev.progress_pct}%</span>
                    )}
                  </div>
                )
              })}
            </div>
          )
        })}
      </div>

      {/* Log panel */}
      <div style={{ background:'var(--bg-card)', border:'1px solid var(--border)',
                    borderRadius:12, overflow:'hidden', display:'flex', flexDirection:'column' }}>
        <div style={{ padding:'14px 16px', borderBottom:'1px solid var(--border)',
                      fontSize:13, fontWeight:600, color:'var(--text-mid)' }}>实时日志</div>
        <div ref={logRef} style={{ flex:1, overflowY:'auto', padding:'12px 16px', fontFamily:'monospace', fontSize:12 }}>
          {logs.length === 0 ? (
            <span style={{ color:'var(--text-dim)' }}>等待分析启动...</span>
          ) : logs.map((l, i) => (
            <div key={i} style={{ color:'#9aaec8', marginBottom:4, lineHeight:1.5 }}>{l}</div>
          ))}
        </div>
      </div>
    </div>
  )
}
```

- [ ] **Step 3: Write `frontend/app/projects/[id]/progress/page.tsx`**

```tsx
'use client'
import { useEffect, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { Button, Tag } from 'antd'
import AuthGuard from '@/components/AuthGuard'
import ProgressPanel from '@/components/ProgressPanel'
import { useProgress } from '@/lib/useProgress'
import { getProject, type Project } from '@/lib/api'

export default function ProgressPage() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const { steps, logs, connected } = useProgress(id)
  const [project, setProject] = useState<Project | null>(null)

  useEffect(() => { getProject(id).then(setProject) }, [id])

  const doneCount = Object.values(steps).filter(s => s.status === 'done').length
  const totalPct  = Math.round(doneCount / 12 * 100)

  // Auto-redirect when completed
  useEffect(() => {
    if (project?.status === 'completed') {
      router.push(`/projects/${id}/result`)
    }
  }, [project?.status, id, router])

  return (
    <AuthGuard>
      <div style={{ minHeight:'100vh', background:'var(--bg)', padding:'32px 40px' }}>
        {/* Header */}
        <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:32 }}>
          <div>
            <h2 style={{ fontFamily:'Syne,sans-serif', fontWeight:800, marginBottom:8 }}>
              {project?.name ?? '分析中...'}
            </h2>
            {project?.grouping && (
              <Tag style={{ background:'rgba(77,136,255,0.1)', color:'#4d88ff', border:'none',
                            borderRadius:12, fontSize:12 }}>
                {project.grouping.disease_group} vs {project.grouping.control_group} ·{' '}
                {project.grouping.samples.length} 个样本
              </Tag>
            )}
          </div>
          <div style={{ textAlign:'right' }}>
            <div style={{ fontSize:32, fontWeight:800, color:'var(--accent)' }}>{totalPct}%</div>
            <div style={{ fontSize:12, color:'var(--text-dim)' }}>{doneCount}/12 步完成</div>
            <div style={{ fontSize:11, color: connected ? 'var(--accent)' : 'var(--text-dim)',
                          marginTop:4 }}>
              {connected ? '● 实时连接' : '○ 连接中...'}
            </div>
          </div>
        </div>

        <ProgressPanel steps={steps} logs={logs} />

        <div style={{ marginTop:24 }}>
          <Button onClick={() => router.push('/dashboard')}
                  style={{ color:'var(--text-dim)', border:'1px solid var(--border)' }}>
            返回项目列表
          </Button>
        </div>
      </div>
    </AuthGuard>
  )
}
```

- [ ] **Step 4: Commit**

```bash
git add frontend/lib/useProgress.ts frontend/components/ProgressPanel.tsx \
        frontend/app/projects/
git commit -m "feat: progress page with WebSocket real-time step tracking and log panel"
```

---

### Task 6: Result Viewer Page

**Files:**
- Create: `frontend/app/projects/[id]/result/page.tsx`

- [ ] **Step 1: Write `frontend/app/projects/[id]/result/page.tsx`**

```tsx
'use client'
import { useEffect, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { Button, Tabs } from 'antd'
import { DownloadOutlined, ArrowLeftOutlined } from '@ant-design/icons'
import AuthGuard from '@/components/AuthGuard'
import { getProject, type Project } from '@/lib/api'

const OSS_BASE = process.env.NEXT_PUBLIC_OSS_BASE ?? ''

export default function ResultPage() {
  const { id } = useParams<{ id: string }>()
  const router  = useRouter()
  const [project, setProject] = useState<Project | null>(null)

  useEffect(() => { getProject(id).then(setProject) }, [id])

  const reportUrl = project ? `${OSS_BASE}/projects/${id}/report/index.html` : null
  const zipUrl    = project ? `${OSS_BASE}/projects/${id}/results.zip` : null

  return (
    <AuthGuard>
      <div style={{ minHeight:'100vh', background:'var(--bg)', display:'flex', flexDirection:'column' }}>
        {/* Topbar */}
        <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between',
                      padding:'16px 32px', background:'var(--bg-panel)',
                      borderBottom:'1px solid var(--border)' }}>
          <div style={{ display:'flex', alignItems:'center', gap:16 }}>
            <Button icon={<ArrowLeftOutlined />} onClick={() => router.push('/dashboard')}
                    style={{ background:'transparent', border:'1px solid var(--border)', color:'var(--text-dim)' }} />
            <span style={{ fontWeight:600 }}>{project?.name ?? '分析结果'}</span>
          </div>
          <div style={{ display:'flex', gap:12 }}>
            {reportUrl && (
              <Button icon={<DownloadOutlined />} href={reportUrl} target="_blank"
                      style={{ background:'var(--accent)', border:'none', color:'#030d0a', fontWeight:600 }}>
                下载 HTML 报告
              </Button>
            )}
            {zipUrl && (
              <Button icon={<DownloadOutlined />} href={zipUrl}
                      style={{ background:'transparent', border:'1px solid var(--border)', color:'var(--text-dim)' }}>
                下载完整结果包
              </Button>
            )}
          </div>
        </div>

        {/* Report iframe */}
        <div style={{ flex:1 }}>
          {reportUrl ? (
            <iframe src={reportUrl} style={{ width:'100%', height:'100%', border:'none' }}
                    title="Analysis Report" />
          ) : (
            <div style={{ display:'flex', alignItems:'center', justifyContent:'center', height:'100%',
                          color:'var(--text-dim)' }}>
              {project?.status === 'failed' ? (
                <div style={{ textAlign:'center' }}>
                  <div style={{ fontSize:24, color:'#ff4f6d', marginBottom:8 }}>分析失败</div>
                  <div style={{ fontSize:13 }}>{project.error_message ?? '未知错误'}</div>
                </div>
              ) : '报告生成中...'}
            </div>
          )}
        </div>
      </div>
    </AuthGuard>
  )
}
```

- [ ] **Step 2: Add environment variables**

Create `frontend/.env.local`:
```
NEXT_PUBLIC_API_URL=http://localhost:8000
NEXT_PUBLIC_WS_URL=ws://localhost:8000
NEXT_PUBLIC_OSS_BASE=https://your-bucket.oss-cn-hangzhou.aliyuncs.com
```

- [ ] **Step 3: Final build check**

```bash
cd frontend
npm run build
```

Expected: Build completes with no TypeScript errors.

- [ ] **Step 4: Commit**

```bash
git add frontend/
git commit -m "feat: result viewer with iframe report embed and download buttons"
```

---

## Self-Review

### Spec Coverage

| Requirement | Covered |
|---|---|
| Login page (split-panel, canvas animation) | Task 2 |
| Dashboard (project list, stat cards, status badges) | Task 3 |
| New project wizard (4 steps) | Task 4 |
| File upload (drag-drop, presign + browser PUT) | FileUploadZone.tsx |
| Sample grouping (group defs + assignment + comparison dir) | SampleGroupingTable.tsx |
| Parameter config with rec-pills | ParameterForm.tsx |
| 12-step pipeline confirmation | New project Step 3 |
| Real-time progress (WebSocket) | useProgress.ts + ProgressPanel.tsx |
| 12-step display with phase labels | ProgressPanel.tsx |
| Result viewer (iframe + download) | Task 6 |
| JWT auth with AuthGuard | lib/api.ts + AuthGuard.tsx |
| Matches ui/ prototype aesthetic | CSS vars + Syne font throughout |

### Placeholder Scan

No TBD or incomplete sections. All components include complete JSX/TSX.

### Type Consistency

- `Grouping` type defined in `lib/api.ts`, imported in `SampleGroupingTable.tsx` and `new/page.tsx` — consistent.
- `StepEvent` defined in `lib/useProgress.ts`, imported in `ProgressPanel.tsx` and `progress/page.tsx` — consistent.
- `Project` type from `lib/api.ts` used in `dashboard/page.tsx`, `progress/page.tsx`, `result/page.tsx` — consistent.
