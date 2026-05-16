'use client'
import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { Form, Input, Button, message, Tabs } from 'antd'
import { authLogin, authSendOtp, authLoginOtp } from '@/lib/api'

const INPUT_STYLE = {
  background: 'var(--bg-card)',
  border: '1px solid var(--border)',
  color: 'var(--text)',
}

export default function LoginPage() {
  const router = useRouter()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [loading, setLoading] = useState(false)
  const [tab, setTab] = useState<'password' | 'otp'>('password')

  // OTP state
  const [otpPhone, setOtpPhone] = useState('')
  const [otpCode, setOtpCode] = useState('')
  const [cooldown, setCooldown] = useState(0)
  const [sending, setSending] = useState(false)

  useEffect(() => {
    if (localStorage.getItem('token')) router.replace('/dashboard')
  }, [router])

  // Countdown timer for OTP cooldown
  useEffect(() => {
    if (cooldown <= 0) return
    const t = setTimeout(() => setCooldown(c => c - 1), 1000)
    return () => clearTimeout(t)
  }, [cooldown])

  // Canvas background animation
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
        alpha: 0.4 + Math.random() * 0.5,
      }))
    }
    const draw = () => {
      ctx.clearRect(0, 0, W, H)
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const dx = nodes[i].x - nodes[j].x, dy = nodes[i].y - nodes[j].y
          const dist = Math.sqrt(dx * dx + dy * dy)
          if (dist < 120) {
            ctx.beginPath()
            ctx.moveTo(nodes[i].x, nodes[i].y)
            ctx.lineTo(nodes[j].x, nodes[j].y)
            ctx.strokeStyle = `rgba(0,207,170,${(1 - dist / 120) * 0.15})`
            ctx.lineWidth = 0.8; ctx.stroke()
          }
        }
      }
      nodes.forEach(n => {
        ctx.beginPath(); ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2)
        ctx.fillStyle = n.color + Math.round(n.alpha * 255).toString(16).padStart(2, '0')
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

  // Password login
  const onPasswordLogin = async (values: { identifier: string; password: string }) => {
    setLoading(true)
    try {
      await authLogin(values.identifier, values.password)
      router.push('/dashboard')
    } catch {
      message.error('账号或密码错误，请重试')
    } finally {
      setLoading(false)
    }
  }

  // Send OTP
  const handleSendOtp = async () => {
    if (!otpPhone || otpPhone.length !== 11) {
      message.warning('请输入 11 位手机号')
      return
    }
    setSending(true)
    try {
      const res = await authSendOtp(otpPhone)
      setCooldown(60)
      if (res.mock_code) {
        message.info(`【开发模式】验证码：${res.mock_code}`, 10)
      } else {
        message.success('验证码已发送')
      }
    } catch (e: unknown) {
      const detail = (e as { response?: { data?: { detail?: string } } })?.response?.data?.detail
      message.error(detail || '发送失败，请重试')
    } finally {
      setSending(false)
    }
  }

  // OTP login
  const onOtpLogin = async () => {
    if (!otpPhone || !otpCode) {
      message.warning('请输入手机号和验证码')
      return
    }
    setLoading(true)
    try {
      await authLoginOtp(otpPhone, otpCode)
      router.push('/dashboard')
    } catch {
      message.error('验证码错误或已过期，请重试')
    } finally {
      setLoading(false)
    }
  }

  const labelStyle = { color: 'var(--text-mid)' }

  return (
    <div style={{ display: 'flex', minHeight: '100vh', background: 'var(--bg)' }}>
      {/* Left panel — hidden on mobile */}
      <div className="hide-mobile" style={{ width: '55%', position: 'relative', background: 'var(--bg-panel)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <canvas ref={canvasRef}
          style={{ position: 'absolute', inset: 0, opacity: 0.6, width: '100%', height: '100%' }} />
        <div style={{ position: 'relative', zIndex: 2, textAlign: 'center', padding: '40px' }}>
          <div style={{ fontFamily: 'Syne, sans-serif', fontSize: 44, fontWeight: 800,
                        letterSpacing: -1, marginBottom: 16 }}>
            单细胞测序<br />
            <span style={{ background: 'linear-gradient(90deg,#00cfaa,#4db8ff)',
                           WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent',
                           backgroundClip: 'text' }}>
              智能分析平台
            </span>
          </div>
          <p style={{ color: 'var(--text-mid)', fontSize: 16, lineHeight: 1.7, maxWidth: 380 }}>
            上传原始数据，系统自动完成质控、聚类、注释、富集分析及细胞通讯，输出发表级分析报告。
          </p>
          <div style={{ display: 'flex', gap: 32, justifyContent: 'center', marginTop: 40 }}>
            {[['12', '分析步骤'], ['全自动', '参数推荐'], ['HTML', '交互报告']].map(([v, l]) => (
              <div key={l} style={{ textAlign: 'center' }}>
                <div style={{ fontFamily: 'Syne, sans-serif', fontSize: 26, fontWeight: 700,
                              color: 'var(--accent)' }}>{v}</div>
                <div style={{ fontSize: 12, color: 'var(--text-dim)', textTransform: 'uppercase',
                              letterSpacing: '0.5px' }}>{l}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Right panel */}
      <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center',
                    padding: 'clamp(32px, 8vw, 64px) clamp(20px, 6vw, 64px)', position: 'relative' }}>
        <div style={{ width: '100%', maxWidth: 380 }}>
          <div style={{ marginBottom: 28 }}>
            <h2 style={{ fontFamily: 'Syne, sans-serif', fontSize: 28, fontWeight: 700, marginBottom: 6 }}>
              欢迎回来
            </h2>
            <p style={{ color: 'var(--text-dim)', fontSize: 14 }}>登录您的研究账号</p>
          </div>

          <Tabs
            activeKey={tab}
            onChange={k => setTab(k as 'password' | 'otp')}
            items={[
              { key: 'password', label: '账号密码登录' },
              { key: 'otp',      label: '手机验证码登录' },
            ]}
            style={{ marginBottom: 20 }}
          />

          {/* ── Password login ── */}
          {tab === 'password' && (
            <Form onFinish={onPasswordLogin} layout="vertical">
              <Form.Item name="identifier" label={<span style={labelStyle}>手机号 / 邮箱</span>}
                rules={[{ required: true, message: '请输入手机号或邮箱' }]}>
                <Input placeholder="13800138000 或 user@lab.edu.cn" size="large" style={INPUT_STYLE} />
              </Form.Item>
              <Form.Item name="password" label={<span style={labelStyle}>密码</span>}
                rules={[{ required: true, message: '请输入密码' }]}>
                <Input.Password placeholder="••••••••" size="large" style={INPUT_STYLE} />
              </Form.Item>
              <Button type="primary" htmlType="submit" block size="large" loading={loading}
                style={{ background: 'var(--accent)', border: 'none', color: '#030d0a',
                         fontWeight: 600, marginTop: 4 }}>
                登录
              </Button>
            </Form>
          )}

          {/* ── OTP login ── */}
          {tab === 'otp' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div>
                <label style={{ ...labelStyle, display: 'block', marginBottom: 6, fontSize: 14 }}>手机号</label>
                <Input
                  placeholder="请输入 11 位手机号"
                  size="large"
                  maxLength={11}
                  value={otpPhone}
                  onChange={e => setOtpPhone(e.target.value.replace(/\D/g, ''))}
                  style={INPUT_STYLE}
                />
              </div>
              <div>
                <label style={{ ...labelStyle, display: 'block', marginBottom: 6, fontSize: 14 }}>验证码</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <Input
                    placeholder="6 位验证码"
                    size="large"
                    maxLength={6}
                    value={otpCode}
                    onChange={e => setOtpCode(e.target.value.replace(/\D/g, ''))}
                    style={{ ...INPUT_STYLE, flex: 1 }}
                  />
                  <Button size="large" onClick={handleSendOtp} loading={sending}
                    disabled={cooldown > 0}
                    style={{ minWidth: 112, borderColor: 'var(--accent)', color: 'var(--accent)' }}>
                    {cooldown > 0 ? `${cooldown}s 后重试` : '获取验证码'}
                  </Button>
                </div>
              </div>
              <Button type="primary" block size="large" loading={loading} onClick={onOtpLogin}
                style={{ background: 'var(--accent)', border: 'none', color: '#030d0a', fontWeight: 600 }}>
                登录 / 注册
              </Button>
              <p style={{ fontSize: 12, color: 'var(--text-dim)', textAlign: 'center', margin: 0 }}>
                验证码登录：手机号未注册时自动创建账号
              </p>
            </div>
          )}

          {/* Register link */}
          <div style={{ marginTop: 28, textAlign: 'center', fontSize: 14, color: 'var(--text-dim)' }}>
            没有账号？{' '}
            <Link href="/register"
              style={{ color: 'var(--accent)', textDecoration: 'none', fontWeight: 500 }}>
              立即注册
            </Link>
          </div>
        </div>

        <span style={{ position: 'absolute', bottom: 24, right: 24, fontFamily: 'monospace',
                       fontSize: 11, color: 'var(--text-dim)' }}>
          v1.0.0-beta · scRNA-seq
        </span>
      </div>
    </div>
  )
}
