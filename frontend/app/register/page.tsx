'use client'
import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { Form, Input, Button, message, Tabs, Divider } from 'antd'
import { authRegister, authSendOtp, authLoginOtp } from '@/lib/api'

const INPUT_STYLE = {
  background: 'var(--bg-card)',
  border: '1px solid var(--border)',
  color: 'var(--text)',
}

export default function RegisterPage() {
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  const [tab, setTab] = useState<'phone' | 'email'>('phone')

  // OTP state for phone-password register
  const [cooldown, setCooldown] = useState(0)
  const [sending, setSending] = useState(false)
  const [phoneForm] = Form.useForm()
  const [emailForm] = Form.useForm()

  useEffect(() => {
    if (localStorage.getItem('token')) router.replace('/dashboard')
  }, [router])

  useEffect(() => {
    if (cooldown <= 0) return
    const t = setTimeout(() => setCooldown(c => c - 1), 1000)
    return () => clearTimeout(t)
  }, [cooldown])

  const handleSendOtp = async () => {
    const phone = phoneForm.getFieldValue('phone')
    if (!phone || phone.length !== 11) {
      message.warning('请输入 11 位手机号')
      return
    }
    setSending(true)
    try {
      const res = await authSendOtp(phone)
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

  // Register with phone + password (OTP optional — just for UX, not required here)
  const onPhoneRegister = async (values: { name: string; phone: string; password: string; confirm: string }) => {
    if (values.password !== values.confirm) {
      message.error('两次密码不一致')
      return
    }
    setLoading(true)
    try {
      await authRegister({ name: values.name, phone: values.phone, password: values.password })
      message.success('注册成功，请登录')
      router.push('/login')
    } catch (e: unknown) {
      const detail = (e as { response?: { data?: { detail?: string } } })?.response?.data?.detail
      message.error(detail || '注册失败，请重试')
    } finally {
      setLoading(false)
    }
  }

  // Register with phone + OTP (auto-register path, redirect after)
  const onOtpRegister = async (values: { name: string; phone: string; otp: string }) => {
    setLoading(true)
    try {
      await authLoginOtp(values.phone, values.otp, values.name)
      router.push('/dashboard')
    } catch {
      message.error('验证码错误或已过期，请重试')
    } finally {
      setLoading(false)
    }
  }

  const onEmailRegister = async (values: { name: string; email: string; password: string; confirm: string }) => {
    if (values.password !== values.confirm) {
      message.error('两次密码不一致')
      return
    }
    setLoading(true)
    try {
      await authRegister({ name: values.name, email: values.email, password: values.password })
      message.success('注册成功，请登录')
      router.push('/login')
    } catch (e: unknown) {
      const detail = (e as { response?: { data?: { detail?: string } } })?.response?.data?.detail
      message.error(detail || '注册失败，请重试')
    } finally {
      setLoading(false)
    }
  }

  const labelStyle = { color: 'var(--text-mid)' }

  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center',
                  justifyContent: 'center', background: 'var(--bg)', padding: '40px 20px' }}>
      <div style={{ width: '100%', maxWidth: 440,
                    background: 'var(--bg-panel)',
                    borderRadius: 16,
                    border: '1px solid var(--border)',
                    padding: '40px 48px' }}>
        {/* Header */}
        <div style={{ textAlign: 'center', marginBottom: 32 }}>
          <div style={{ fontFamily: 'Syne, sans-serif', fontSize: 22, fontWeight: 800,
                        marginBottom: 6 }}>
            <span style={{ background: 'linear-gradient(90deg,#00cfaa,#4db8ff)',
                           WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent',
                           backgroundClip: 'text' }}>GenFlow</span>
          </div>
          <h2 style={{ fontFamily: 'Syne, sans-serif', fontSize: 24, fontWeight: 700, marginBottom: 4 }}>
            创建账号
          </h2>
          <p style={{ color: 'var(--text-dim)', fontSize: 13 }}>开始您的生信分析之旅</p>
        </div>

        <Tabs
          activeKey={tab}
          onChange={k => setTab(k as 'phone' | 'email')}
          centered
          items={[
            { key: 'phone', label: '手机号注册' },
            { key: 'email', label: '邮箱注册' },
          ]}
          style={{ marginBottom: 24 }}
        />

        {/* ── Phone register ── */}
        {tab === 'phone' && (
          <Tabs
            defaultActiveKey="password"
            size="small"
            items={[
              {
                key: 'password',
                label: '设置密码',
                children: (
                  <Form form={phoneForm} onFinish={onPhoneRegister} layout="vertical">
                    <Form.Item name="name" label={<span style={labelStyle}>姓名 / 昵称</span>}
                      rules={[{ required: true, message: '请输入姓名' }]}>
                      <Input placeholder="张三" size="large" style={INPUT_STYLE} />
                    </Form.Item>
                    <Form.Item name="phone" label={<span style={labelStyle}>手机号</span>}
                      rules={[
                        { required: true, message: '请输入手机号' },
                        { pattern: /^1\d{10}$/, message: '请输入有效的 11 位手机号' },
                      ]}>
                      <Input placeholder="13800138000" size="large" maxLength={11} style={INPUT_STYLE}
                        onChange={e => phoneForm.setFieldValue('phone', e.target.value.replace(/\D/g, ''))} />
                    </Form.Item>
                    <Form.Item name="password" label={<span style={labelStyle}>密码</span>}
                      rules={[{ required: true, min: 6, message: '密码至少 6 位' }]}>
                      <Input.Password placeholder="至少 6 位" size="large" style={INPUT_STYLE} />
                    </Form.Item>
                    <Form.Item name="confirm" label={<span style={labelStyle}>确认密码</span>}
                      rules={[{ required: true, message: '请确认密码' }]}>
                      <Input.Password placeholder="再次输入密码" size="large" style={INPUT_STYLE} />
                    </Form.Item>
                    <Button type="primary" htmlType="submit" block size="large" loading={loading}
                      style={{ background: 'var(--accent)', border: 'none', color: '#030d0a', fontWeight: 600, marginTop: 4 }}>
                      注册
                    </Button>
                  </Form>
                ),
              },
              {
                key: 'otp',
                label: '验证码注册',
                children: (
                  <Form onFinish={onOtpRegister} layout="vertical" form={phoneForm}>
                    <Form.Item name="name" label={<span style={labelStyle}>姓名 / 昵称</span>}
                      rules={[{ required: true, message: '请输入姓名' }]}>
                      <Input placeholder="张三" size="large" style={INPUT_STYLE} />
                    </Form.Item>
                    <Form.Item name="phone" label={<span style={labelStyle}>手机号</span>}
                      rules={[
                        { required: true, message: '请输入手机号' },
                        { pattern: /^1\d{10}$/, message: '请输入有效的 11 位手机号' },
                      ]}>
                      <Input placeholder="13800138000" size="large" maxLength={11} style={INPUT_STYLE}
                        onChange={e => phoneForm.setFieldValue('phone', e.target.value.replace(/\D/g, ''))} />
                    </Form.Item>
                    <Form.Item name="otp" label={<span style={labelStyle}>验证码</span>}
                      rules={[{ required: true, message: '请输入验证码' }]}>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <Input placeholder="6 位验证码" size="large" maxLength={6} style={{ ...INPUT_STYLE, flex: 1 }} />
                        <Button size="large" onClick={handleSendOtp} loading={sending}
                          disabled={cooldown > 0}
                          style={{ minWidth: 112, borderColor: 'var(--accent)', color: 'var(--accent)' }}>
                          {cooldown > 0 ? `${cooldown}s 后重试` : '获取验证码'}
                        </Button>
                      </div>
                    </Form.Item>
                    <Button type="primary" htmlType="submit" block size="large" loading={loading}
                      style={{ background: 'var(--accent)', border: 'none', color: '#030d0a', fontWeight: 600 }}>
                      注册并登录
                    </Button>
                  </Form>
                ),
              },
            ]}
          />
        )}

        {/* ── Email register ── */}
        {tab === 'email' && (
          <Form form={emailForm} onFinish={onEmailRegister} layout="vertical">
            <Form.Item name="name" label={<span style={labelStyle}>姓名 / 昵称</span>}
              rules={[{ required: true, message: '请输入姓名' }]}>
              <Input placeholder="张三" size="large" style={INPUT_STYLE} />
            </Form.Item>
            <Form.Item name="email" label={<span style={labelStyle}>邮箱地址</span>}
              rules={[{ required: true, type: 'email', message: '请输入有效邮箱' }]}>
              <Input placeholder="researcher@lab.edu.cn" size="large" style={INPUT_STYLE} />
            </Form.Item>
            <Form.Item name="password" label={<span style={labelStyle}>密码</span>}
              rules={[{ required: true, min: 6, message: '密码至少 6 位' }]}>
              <Input.Password placeholder="至少 6 位" size="large" style={INPUT_STYLE} />
            </Form.Item>
            <Form.Item name="confirm" label={<span style={labelStyle}>确认密码</span>}
              rules={[{ required: true, message: '请确认密码' }]}>
              <Input.Password placeholder="再次输入密码" size="large" style={INPUT_STYLE} />
            </Form.Item>
            <Button type="primary" htmlType="submit" block size="large" loading={loading}
              style={{ background: 'var(--accent)', border: 'none', color: '#030d0a', fontWeight: 600, marginTop: 4 }}>
              注册
            </Button>
          </Form>
        )}

        <Divider style={{ borderColor: 'var(--border)', margin: '24px 0' }} />
        <div style={{ textAlign: 'center', fontSize: 14, color: 'var(--text-dim)' }}>
          已有账号？{' '}
          <Link href="/login" style={{ color: 'var(--accent)', textDecoration: 'none', fontWeight: 500 }}>
            立即登录
          </Link>
        </div>
      </div>
    </div>
  )
}
