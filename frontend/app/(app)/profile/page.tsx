'use client'
import useSWR from 'swr'
import { Button } from '@/components/primitives/Button'
import { authMe, authLogout } from '@/lib/api'
import { useLang } from '@/lib/i18n'
import { useTheme, type ThemeMode } from '@/lib/theme'
import styles from './styles.module.css'

type Account = { name?: string; email?: string; phone?: string }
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
    <section className={styles.panel}>
      <h2>{zh ? '此浏览器的显示偏好' : 'Display preferences for this browser'}</h2>
      <label>{zh ? '语言' : 'Language'} <select value={lang} onChange={e => setLang(e.target.value as 'zh' | 'en')}><option value="zh">中文</option><option value="en">English</option></select></label>
      <label>{zh ? '主题' : 'Theme'} <select value={mode} onChange={e => setMode(e.target.value as ThemeMode)}><option value="system">{zh ? '跟随系统' : 'System'}</option><option value="light">{zh ? '浅色' : 'Light'}</option><option value="dark">{zh ? '深色' : 'Dark'}</option></select></label>
      <p>{zh ? '显示偏好自动保存在当前浏览器。密码修改、双重验证、通知订阅与 API Token 管理暂未开放。' : 'Display preferences are saved in this browser. Password changes, two-factor authentication, notification subscriptions and API token management are not available yet.'}</p>
    </section>
    <Button variant="outline" onClick={authLogout}>{zh ? '退出登录' : 'Sign out'}</Button>
  </div>
}
