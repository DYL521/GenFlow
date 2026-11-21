'use client'
import { useState } from 'react'
import useSWR from 'swr'
import { Button } from '@/components/primitives/Button'
import { Input } from '@/components/primitives/Input'
import { authMe, authLogout, changePassword, apiErrorMessage } from '@/lib/api'
import { toastBus } from '@/lib/toast-bus'
import { useLang } from '@/lib/i18n'
import { useTheme, type ThemeMode } from '@/lib/theme'
import styles from './styles.module.css'

type Account = { name?: string; email?: string; phone?: string; has_password?: boolean }

export default function ProfilePage() {
  const { lang, setLang } = useLang()
  const { mode, setMode } = useTheme()
  const { data: user, error, isLoading, mutate } = useSWR<Account>('/account', authMe)
  const zh = lang === 'zh'
  return <div className={styles.wrap}>
    <Button variant="ghost" href="/bench">{zh ? '返回工作台' : 'Back to workbench'}</Button>
    <h1>{zh ? '账号与偏好' : 'Account & preferences'}</h1>
    {error ? <div role="alert"><p>{zh ? '账号信息加载失败。' : 'Account information could not be loaded.'}</p><Button onClick={() => void mutate()}>{zh ? '重试' : 'Retry'}</Button></div> :
      isLoading ? <p role="status">{zh ? '正在加载…' : 'Loading…'}</p> :
      <dl><dt>{zh ? '姓名' : 'Name'}</dt><dd>{user?.name || '—'}</dd><dt>{zh ? '邮箱' : 'Email'}</dt><dd>{user?.email || (zh ? '未设置' : 'Not set')}</dd><dt>{zh ? '手机号' : 'Phone'}</dt><dd>{user?.phone || (zh ? '未设置' : 'Not set')}</dd></dl>}

    {!isLoading && !error && <PasswordSection hasPassword={!!user?.has_password} zh={zh} onChanged={() => void mutate()} />}

    <section className={styles.panel}>
      <h2>{zh ? '此浏览器的显示偏好' : 'Display preferences for this browser'}</h2>
      <label>{zh ? '语言' : 'Language'} <select value={lang} onChange={e => setLang(e.target.value as 'zh' | 'en')}><option value="zh">中文</option><option value="en">English</option></select></label>
      <label>{zh ? '主题' : 'Theme'} <select value={mode} onChange={e => setMode(e.target.value as ThemeMode)}><option value="system">{zh ? '跟随系统' : 'System'}</option><option value="light">{zh ? '浅色' : 'Light'}</option><option value="dark">{zh ? '深色' : 'Dark'}</option></select></label>
      <p>{zh ? '显示偏好自动保存在当前浏览器。双重验证、通知订阅与 API Token 管理暂未开放。' : 'Display preferences are saved in this browser. Two-factor authentication, notification subscriptions and API token management are not available yet.'}</p>
    </section>
    <Button variant="outline" onClick={authLogout}>{zh ? '退出登录' : 'Sign out'}</Button>
  </div>
}

function PasswordSection({ hasPassword, zh, onChanged }: { hasPassword: boolean; zh: boolean; onChanged: () => void }) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [saving, setSaving] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (next.length < 6) { toastBus.emit({ type: 'warning', message: zh ? '新密码至少 6 位' : 'New password must be at least 6 characters' }); return }
    if (next !== confirm) { toastBus.emit({ type: 'warning', message: zh ? '两次输入的新密码不一致' : 'The new passwords do not match' }); return }
    setSaving(true)
    try {
      await changePassword(next, hasPassword ? current : undefined)
      toastBus.emit({ type: 'success', message: zh ? (hasPassword ? '密码已修改' : '密码已设置') : (hasPassword ? 'Password changed' : 'Password set') })
      setCurrent(''); setNext(''); setConfirm('')
      onChanged()
    } catch (e) {
      toastBus.emit({ type: 'error', message: apiErrorMessage(e, zh ? '修改失败' : 'Failed to update password') })
    } finally { setSaving(false) }
  }

  return (
    <section className={styles.panel}>
      <h2>{hasPassword ? (zh ? '修改登录密码' : 'Change password') : (zh ? '设置登录密码' : 'Set a password')}</h2>
      {!hasPassword && <p>{zh ? '你的账号通过短信验证码登录，设置密码后即可用密码登录。' : 'Your account signs in via SMS code. Set a password to also sign in with one.'}</p>}
      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 360 }}>
        {hasPassword && <Input label={zh ? '当前密码' : 'Current password'} type="password" value={current} autoComplete="current-password" onChange={e => setCurrent(e.target.value)} required />}
        <Input label={zh ? '新密码' : 'New password'} type="password" value={next} autoComplete="new-password" onChange={e => setNext(e.target.value)} required />
        <Input label={zh ? '确认新密码' : 'Confirm new password'} type="password" value={confirm} autoComplete="new-password" onChange={e => setConfirm(e.target.value)} required />
        <Button type="submit" loading={saving}>{hasPassword ? (zh ? '修改密码' : 'Change password') : (zh ? '设置密码' : 'Set password')}</Button>
      </form>
    </section>
  )
}
