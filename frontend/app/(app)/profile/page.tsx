'use client'
import { useEffect, useMemo, useState } from 'react'
import useSWR from 'swr'
import {
  ArrowLeft,
  Check,
  Eye,
  EyeOff,
  FolderKanban,
  Globe,
  HardDrive,
  KeyRound,
  LogOut,
  Mail,
  Monitor,
  Moon,
  Phone,
  ShieldCheck,
  Sun,
  User as UserIcon,
} from 'lucide-react'
import { Button } from '@/components/primitives/Button'
import { Input } from '@/components/primitives/Input'
import {
  apiErrorMessage,
  authLogout,
  authMe,
  changePassword,
  listProjects,
  updateProfile,
  type Project,
  type UserAccount,
} from '@/lib/api'
import { clearProtectedAssetCache } from '@/lib/protected-assets'
import { toastBus } from '@/lib/toast-bus'
import { useLang } from '@/lib/i18n'
import { useTheme, type ThemeMode } from '@/lib/theme'
import styles from './styles.module.css'

type SectionId = 'profile' | 'security' | 'preferences' | 'session'

function initialsFor(name?: string, fallback?: string): string {
  const src = (name || fallback || 'U').trim()
  if (!src) return 'U'
  const parts = src.split(/\s+/).filter(Boolean)
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase()
  return src.slice(0, 2).toUpperCase()
}

function passwordScore(pw: string): { level: number; labelZh: string; labelEn: string; color: string } {
  if (!pw) return { level: 0, labelZh: '', labelEn: '', color: 'var(--border)' }
  let score = 0
  if (pw.length >= 6) score += 1
  if (pw.length >= 10) score += 1
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score += 1
  if (/\d/.test(pw) && /[^A-Za-z0-9]/.test(pw)) score += 1
  const clamped = Math.max(1, Math.min(4, score))
  const map = [
    { level: 1, labelZh: '较弱', labelEn: 'Weak', color: 'var(--error)' },
    { level: 2, labelZh: '一般', labelEn: 'Fair', color: 'var(--warning)' },
    { level: 3, labelZh: '良好', labelEn: 'Good', color: 'var(--primary)' },
    { level: 4, labelZh: '强', labelEn: 'Strong', color: 'var(--success, var(--primary))' },
  ]
  return map[clamped - 1]
}

function formatDate(iso?: string | null, zh?: boolean): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleDateString(zh ? 'zh-CN' : 'en-US', { year: 'numeric', month: 'short', day: 'numeric' })
}

function formatStorage(bytes?: number | null): string {
  if (bytes == null || bytes < 0) return '—'
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${bytes} B`
}

const VALID_SECTIONS: SectionId[] = ['profile', 'security', 'preferences', 'session']

export default function ProfilePage() {
  const { lang, setLang } = useLang()
  const { mode, setMode } = useTheme()
  const zh = lang === 'zh'

  const { data: user, error, isLoading, mutate } = useSWR<UserAccount>('/account', authMe)
  const { data: projects } = useSWR<Project[]>('/projects-profile-summary', listProjects)
  const [active, setActive] = useState<SectionId>('profile')

  useEffect(() => {
    const syncFromHash = () => {
      const h = window.location.hash.replace('#', '') as SectionId
      if (VALID_SECTIONS.includes(h)) setActive(h)
    }
    syncFromHash()
    window.addEventListener('hashchange', syncFromHash)
    return () => window.removeEventListener('hashchange', syncFromHash)
  }, [])

  const selectSection = (id: SectionId) => {
    setActive(id)
    if (typeof window !== 'undefined' && window.location.hash !== `#${id}`) {
      window.history.replaceState(null, '', `#${id}`)
    }
  }

  const quotaGb = user?.quota_gb ?? 10
  const usedBytes = user?.used_bytes
  const usedPct = usedBytes != null && quotaGb > 0
    ? Math.min(100, Math.round((usedBytes / (quotaGb * 1024 ** 3)) * 100))
    : null
  const storageColor = usedPct != null && usedPct >= 95
    ? 'var(--error)'
    : usedPct != null && usedPct >= 80
      ? 'var(--warning)'
      : 'var(--primary)'

  const stats = useMemo(() => {
    const list = projects ?? []
    const completed = list.filter((p) => (p.display_status || p.pipeline_status) === 'completed').length
    const running = list.filter((p) => (p.display_status || p.pipeline_status) === 'running').length
    return { total: list.length, completed, running }
  }, [projects])

  const navItems: { id: SectionId; label: string; icon: React.ReactNode; danger?: boolean }[] = [
    { id: 'profile', label: zh ? '个人资料' : 'Profile', icon: <UserIcon size={15} /> },
    { id: 'security', label: zh ? '登录安全' : 'Security', icon: <ShieldCheck size={15} /> },
    { id: 'preferences', label: zh ? '显示偏好' : 'Preferences', icon: <Globe size={15} /> },
    { id: 'session', label: zh ? '会话与退出' : 'Session', icon: <LogOut size={15} />, danger: true },
  ]

  const primaryIdentifier = user?.email || user?.phone || '—'

  return (
    <div className={styles.wrap}>
      <header className={styles.hero}>
        <div className={styles.heroTop}>
          <Button variant="ghost" leading={<ArrowLeft size={14} />} href="/bench">
            {zh ? '返回工作台' : 'Back to workbench'}
          </Button>
          <span className={styles.eyebrow}>{zh ? '账号与工作区设置' : 'ACCOUNT & WORKSPACE'}</span>
        </div>

        <div className={styles.identityCard}>
          <div className={styles.identityMain}>
            <div className={styles.avatar} aria-hidden="true">
              {initialsFor(user?.name, user?.phone || user?.email || undefined)}
            </div>
            <div className={styles.identityText}>
              <div className={styles.nameRow}>
                <h1 className={styles.idName}>{user?.name || (isLoading ? (zh ? '加载中…' : 'Loading…') : '—')}</h1>
                {!isLoading && user && (
                  <span className={`${styles.badge} ${user.has_password ? styles.badgeOk : styles.badgeWarn}`}>
                    <KeyRound size={11} />
                    {user.has_password
                      ? (zh ? '已设密码' : 'Password set')
                      : (zh ? '仅验证码登录' : 'OTP only')}
                  </span>
                )}
              </div>
              <div className={styles.idMeta}>
                <span>{primaryIdentifier}</span>
                {user?.created_at && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{zh ? `加入于 ${formatDate(user.created_at, true)}` : `Joined ${formatDate(user.created_at, false)}`}</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className={styles.metrics}>
            <div className={styles.metric}>
              <span className={styles.metricLabel}><FolderKanban size={13} />{zh ? '分析项目' : 'Projects'}</span>
              <strong className={styles.metricValue}>{projects ? stats.total : '—'}</strong>
              <span className={styles.metricSub}>
                {projects
                  ? (zh ? `${stats.completed} 已完成 · ${stats.running} 运行中` : `${stats.completed} done · ${stats.running} running`)
                  : (zh ? '加载中…' : 'Loading…')}
              </span>
            </div>
            <div className={styles.metric}>
              <span className={styles.metricLabel}><HardDrive size={13} />{zh ? '存储空间' : 'Storage'}</span>
              <strong className={styles.metricValue}>
                {usedBytes != null ? formatStorage(usedBytes) : (user ? `${quotaGb} GB` : '—')}
              </strong>
              {usedPct != null ? (
                <>
                  <div className={styles.storageBar} aria-label={zh ? `已使用 ${usedPct}%` : `${usedPct}% used`}>
                    <span style={{ width: `${Math.max(usedPct, usedBytes ? 2 : 0)}%`, background: storageColor }} />
                  </div>
                  <span className={styles.metricSub}>
                    {zh ? `配额 ${quotaGb} GB · 已用 ${usedPct}%` : `${quotaGb} GB quota · ${usedPct}% used`}
                  </span>
                </>
              ) : (
                <span className={styles.metricSub}>{zh ? '单账号本地存储上限' : 'Per-account storage limit'}</span>
              )}
            </div>
          </div>
        </div>
      </header>

      {error ? (
        <div className={styles.errorBox} role="alert">
          <p>{zh ? '账号信息加载失败，请检查网络或重新登录后重试。' : 'Account information could not be loaded. Check your connection and retry.'}</p>
          <Button onClick={() => void mutate()}>{zh ? '重试加载' : 'Retry'}</Button>
        </div>
      ) : (
        <div className={styles.page}>
          <aside className={styles.side} aria-label={zh ? '账号设置导航' : 'Account settings navigation'}>
            <nav className={styles.tabs} role="tablist" aria-orientation="vertical">
              {navItems.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  id={`profile-tab-${item.id}`}
                  aria-selected={active === item.id}
                  aria-controls={`profile-panel-${item.id}`}
                  tabIndex={active === item.id ? 0 : -1}
                  className={`${styles.tab} ${active === item.id ? styles.active : ''} ${item.danger ? styles.tabDanger : ''}`}
                  onClick={() => selectSection(item.id)}
                  onKeyDown={(e) => {
                    let nextIdx = idx
                    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') nextIdx = (idx + 1) % navItems.length
                    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') nextIdx = (idx - 1 + navItems.length) % navItems.length
                    else if (e.key === 'Home') nextIdx = 0
                    else if (e.key === 'End') nextIdx = navItems.length - 1
                    else return
                    e.preventDefault()
                    const nextItem = navItems[nextIdx]
                    selectSection(nextItem.id)
                    document.getElementById(`profile-tab-${nextItem.id}`)?.focus()
                  }}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              ))}
            </nav>
          </aside>

          <main className={styles.panel} role="tabpanel" id={`profile-panel-${active}`} aria-labelledby={`profile-tab-${active}`}>
            {active === 'profile' && (
              <ProfileSection user={user} isLoading={isLoading} zh={zh} onSaved={(updated) => void mutate(updated, false)} />
            )}
            {active === 'security' && (
              <SecuritySection user={user} isLoading={isLoading} zh={zh} onChanged={() => void mutate()} onEditProfile={() => selectSection('profile')} />
            )}
            {active === 'preferences' && (
              <PreferencesSection lang={lang} setLang={setLang} mode={mode} setMode={setMode} zh={zh} />
            )}
            {active === 'session' && (
              <SessionSection user={user} zh={zh} />
            )}
          </main>
        </div>
      )}
    </div>
  )
}

function ProfileSection({
  user,
  isLoading,
  zh,
  onSaved,
}: {
  user?: UserAccount
  isLoading: boolean
  zh: boolean
  onSaved: (updated: UserAccount) => void
}) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState('')

  useEffect(() => {
    if (!user) return
    setName(user.name ?? '')
    setEmail(user.email ?? '')
    setPhone(user.phone ?? '')
    setFormError('')
  }, [user])

  const dirty = Boolean(
    user && (
      name.trim() !== (user.name ?? '') ||
      email.trim() !== (user.email ?? '') ||
      phone.trim() !== (user.phone ?? '')
    )
  )

  const reset = () => {
    if (!user) return
    setName(user.name ?? '')
    setEmail(user.email ?? '')
    setPhone(user.phone ?? '')
    setFormError('')
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setFormError('')
    const trimmedName = name.trim()
    const trimmedEmail = email.trim()
    const trimmedPhone = phone.trim()

    if (!trimmedName || trimmedName.length > 60) {
      setFormError(zh ? '姓名不能为空且不超过 60 个字符' : 'Display name must be 1–60 characters')
      return
    }
    if (!trimmedEmail && !trimmedPhone) {
      setFormError(zh ? '手机号与邮箱至少保留一项作为登录账号' : 'Keep at least one email or phone number to sign in')
      return
    }
    if (trimmedPhone && (!/^\d{11}$/.test(trimmedPhone))) {
      setFormError(zh ? '请输入 11 位数字手机号' : 'Phone number must be 11 digits')
      return
    }

    setSaving(true)
    try {
      const updated = await updateProfile({
        name: trimmedName,
        email: trimmedEmail,
        phone: trimmedPhone,
      })
      onSaved(updated)
      toastBus.emit({ type: 'success', message: zh ? '个人资料已更新' : 'Profile updated' })
    } catch (err) {
      const msg = apiErrorMessage(err, zh ? '资料保存失败' : 'Failed to update profile')
      setFormError(msg)
      toastBus.emit({ type: 'error', message: msg })
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className={styles.psection}>
      <div className={styles.psectionHead}>
        <div>
          <h2 className={styles.psectionTitle}>{zh ? '个人资料' : 'Personal information'}</h2>
          <p className={styles.psectionHint}>
            {zh
              ? '更新显示名称以及用于登录的邮箱或手机号。手机号与邮箱至少保留一项。'
              : 'Update your display name and login identifiers. At least one email or phone number must remain bound.'}
          </p>
        </div>
        {dirty && <span className={styles.dirtyPill}>{zh ? '有未保存更改' : 'Unsaved changes'}</span>}
      </div>

      {isLoading ? (
        <div className={styles.psectionPad} role="status">{zh ? '正在加载账号资料…' : 'Loading account details…'}</div>
      ) : (
        <form className={styles.formBody} onSubmit={submit}>
          <div className={styles.fieldGrid}>
            <Input
              label={zh ? '显示名称' : 'Display name'}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={zh ? '如：林博士 / 课题组账号' : 'e.g. Dr. Lin'}
              maxLength={60}
              required
            />
            <Input
              label={zh ? '登录邮箱' : 'Email address'}
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={zh ? 'name@institution.edu（可选）' : 'name@institution.edu (optional)'}
              autoComplete="email"
            />
            <Input
              label={zh ? '手机号' : 'Phone number'}
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder={zh ? '11 位手机号（可选）' : '11-digit mobile number (optional)'}
              autoComplete="tel"
            />
          </div>

          {formError && <p className={styles.errText} role="alert">{formError}</p>}

          <div className={styles.formFooter}>
            <span className={styles.footerNote}>
              {zh ? '修改手机号或邮箱后，下次登录请使用新账号标识。' : 'Use the updated email or phone on your next sign-in.'}
            </span>
            <div className={styles.formActions}>
              <Button type="button" variant="ghost" disabled={!dirty || saving} onClick={reset}>
                {zh ? '重置' : 'Reset'}
              </Button>
              <Button type="submit" loading={saving} disabled={!dirty}>
                {zh ? '保存更改' : 'Save changes'}
              </Button>
            </div>
          </div>
        </form>
      )}
    </section>
  )
}

function SecuritySection({
  user,
  isLoading,
  zh,
  onChanged,
  onEditProfile,
}: {
  user?: UserAccount
  isLoading: boolean
  zh: boolean
  onChanged: () => void
  onEditProfile: () => void
}) {
  const hasPassword = Boolean(user?.has_password)
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [showPw, setShowPw] = useState(false)
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState('')

  const strength = passwordScore(next)
  const mismatch = confirm.length > 0 && next !== confirm

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErr('')
    if (next.length < 6) {
      setErr(zh ? '新密码至少 6 位' : 'New password must be at least 6 characters')
      return
    }
    if (next !== confirm) {
      setErr(zh ? '两次输入的新密码不一致' : 'The new passwords do not match')
      return
    }
    setSaving(true)
    try {
      await changePassword(next, hasPassword ? current : undefined)
      toastBus.emit({
        type: 'success',
        message: zh ? (hasPassword ? '登录密码已修改' : '登录密码已设置') : (hasPassword ? 'Password updated' : 'Password set'),
      })
      setCurrent('')
      setNext('')
      setConfirm('')
      onChanged()
    } catch (e) {
      const msg = apiErrorMessage(e, zh ? '密码更新失败' : 'Failed to update password')
      setErr(msg)
      toastBus.emit({ type: 'error', message: msg })
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <section className={styles.psection}>
        <div className={styles.psectionHead}>
          <div>
            <h2 className={styles.psectionTitle}>{zh ? '登录凭据概览' : 'Sign-in identifiers'}</h2>
            <p className={styles.psectionHint}>{zh ? '当前账号可用于登录的凭据与安全状态。' : 'Active credentials bound to this account.'}</p>
          </div>
        </div>
        <div className={styles.psectionBody}>
          <div className={styles.prow}>
            <div>
              <div className={styles.prowLabel}><Mail size={13} />{zh ? '邮箱登录' : 'Email sign-in'}</div>
              <div className={styles.prowValue}>{user?.email || (zh ? '未绑定' : 'Not bound')}</div>
            </div>
            <div className={styles.rowRight}>
              <span className={`${styles.badge} ${user?.email ? styles.badgeOk : styles.badgeMuted}`}>
                {user?.email ? (zh ? '已绑定' : 'Bound') : (zh ? '未绑定' : 'Unbound')}
              </span>
              <button type="button" className={styles.inlineLink} onClick={onEditProfile}>
                {user?.email ? (zh ? '修改' : 'Edit') : (zh ? '去绑定' : 'Bind')}
              </button>
            </div>
          </div>
          <div className={`${styles.prow} ${styles.prowLast}`}>
            <div>
              <div className={styles.prowLabel}><Phone size={13} />{zh ? '手机号登录' : 'Phone sign-in'}</div>
              <div className={styles.prowValue}>{user?.phone || (zh ? '未绑定' : 'Not bound')}</div>
            </div>
            <div className={styles.rowRight}>
              <span className={`${styles.badge} ${user?.phone ? styles.badgeOk : styles.badgeMuted}`}>
                {user?.phone ? (zh ? '已绑定' : 'Bound') : (zh ? '未绑定' : 'Unbound')}
              </span>
              <button type="button" className={styles.inlineLink} onClick={onEditProfile}>
                {user?.phone ? (zh ? '修改' : 'Edit') : (zh ? '去绑定' : 'Bind')}
              </button>
            </div>
          </div>
        </div>
      </section>

      <section className={styles.psection}>
        <div className={styles.psectionHead}>
          <div>
            <h2 className={styles.psectionTitle}>
              {hasPassword ? (zh ? '修改登录密码' : 'Change password') : (zh ? '设置登录密码' : 'Set a password')}
            </h2>
            <p className={styles.psectionHint}>
              {hasPassword
                ? (zh ? '建议使用 10 位以上包含大小写字母、数字与符号的强密码。' : 'Use at least 10 characters mixing uppercase, lowercase, digits, and symbols.')
                : (zh ? '你的账号目前通过验证码登录，设置密码后可直接用账号密码登录。' : 'Your account signs in via OTP. Set a password to enable password login.')}
            </p>
          </div>
          <button
            type="button"
            className={styles.pwToggle}
            onClick={() => setShowPw((v) => !v)}
            aria-label={showPw ? (zh ? '隐藏密码' : 'Hide password') : (zh ? '显示密码' : 'Show password')}
          >
            {showPw ? <EyeOff size={14} /> : <Eye size={14} />}
            <span>{showPw ? (zh ? '隐藏' : 'Hide') : (zh ? '显示' : 'Show')}</span>
          </button>
        </div>

        {isLoading ? (
          <div className={styles.psectionPad} role="status">{zh ? '加载中…' : 'Loading…'}</div>
        ) : (
          <form className={styles.formBody} onSubmit={submit}>
            <div className={styles.pwStack}>
              {hasPassword && (
                <Input
                  label={zh ? '当前密码' : 'Current password'}
                  type={showPw ? 'text' : 'password'}
                  value={current}
                  autoComplete="current-password"
                  onChange={(e) => setCurrent(e.target.value)}
                  required
                />
              )}
              <div>
                <Input
                  label={zh ? '新密码' : 'New password'}
                  type={showPw ? 'text' : 'password'}
                  value={next}
                  autoComplete="new-password"
                  onChange={(e) => setNext(e.target.value)}
                  required
                />
                {next.length > 0 && (
                  <div className={styles.strength} aria-live="polite">
                    <div className={styles.strengthBars}>
                      {[1, 2, 3, 4].map((bar) => (
                        <span
                          key={bar}
                          className={styles.strengthBar}
                          style={{ background: bar <= strength.level ? strength.color : 'var(--border)' }}
                        />
                      ))}
                    </div>
                    <span className={styles.strengthLabel} style={{ color: strength.color }}>
                      {zh ? strength.labelZh : strength.labelEn}
                    </span>
                  </div>
                )}
              </div>
              <Input
                label={zh ? '确认新密码' : 'Confirm new password'}
                type={showPw ? 'text' : 'password'}
                value={confirm}
                autoComplete="new-password"
                onChange={(e) => setConfirm(e.target.value)}
                required
              />
            </div>

            {(mismatch || err) && (
              <p className={styles.errText} role="alert">
                {err || (zh ? '两次输入的新密码不一致' : 'The new passwords do not match')}
              </p>
            )}

            <div className={styles.formFooter}>
              <span className={styles.footerNote}>
                {zh ? '密码至少 6 位，修改后立即生效。' : 'Minimum 6 characters. Takes effect immediately.'}
              </span>
              <div className={styles.formActions}>
                <Button type="submit" loading={saving} disabled={mismatch || !next || !confirm || (hasPassword && !current)}>
                  {hasPassword ? (zh ? '更新密码' : 'Update password') : (zh ? '设置密码' : 'Set password')}
                </Button>
              </div>
            </div>
          </form>
        )}
      </section>
    </>
  )
}

function PreferencesSection({
  lang,
  setLang,
  mode,
  setMode,
  zh,
}: {
  lang: 'zh' | 'en'
  setLang: (l: 'zh' | 'en') => void
  mode: ThemeMode
  setMode: (m: ThemeMode) => void
  zh: boolean
}) {
  const themes: { id: ThemeMode; label: string; desc: string; icon: React.ReactNode }[] = [
    { id: 'system', label: zh ? '跟随系统' : 'System', desc: zh ? '自动匹配操作系统外观' : 'Follow OS appearance', icon: <Monitor size={16} /> },
    { id: 'light', label: zh ? '浅色日间' : 'Light', desc: zh ? '明亮清晰的科研白底' : 'Crisp daylight canvas', icon: <Sun size={16} /> },
    { id: 'dark', label: zh ? '深色夜间' : 'Dark', desc: zh ? '低眩光深色阅读界面' : 'Low-glare dark workspace', icon: <Moon size={16} /> },
  ]

  return (
    <section className={styles.psection}>
      <div className={styles.psectionHead}>
        <div>
          <h2 className={styles.psectionTitle}>{zh ? '界面语言与主题' : 'Language & appearance'}</h2>
          <p className={styles.psectionHint}>
            {zh ? '显示偏好实时生效并自动保存在当前浏览器中。' : 'Display preferences apply immediately and persist in this browser.'}
          </p>
        </div>
      </div>

      <div className={styles.psectionBody}>
        <div className={styles.prefBlock}>
          <div className={styles.prefLabel}>{zh ? '界面语言' : 'Interface language'}</div>
          <div className={styles.segmented} role="radiogroup" aria-label={zh ? '界面语言' : 'Interface language'}>
            <button
              type="button"
              role="radio"
              aria-checked={lang === 'zh'}
              className={`${styles.segBtn} ${lang === 'zh' ? styles.segActive : ''}`}
              onClick={() => setLang('zh')}
            >
              简体中文
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={lang === 'en'}
              className={`${styles.segBtn} ${lang === 'en' ? styles.segActive : ''}`}
              onClick={() => setLang('en')}
            >
              English
            </button>
          </div>
        </div>

        <div className={`${styles.prefBlock} ${styles.prowLast}`}>
          <div className={styles.prefLabel}>{zh ? '外观主题' : 'Theme mode'}</div>
          <div className={styles.themeGrid} role="radiogroup" aria-label={zh ? '外观主题' : 'Theme mode'}>
            {themes.map((t) => {
              const selected = mode === t.id
              return (
                <button
                  key={t.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  className={`${styles.themeCard} ${selected ? styles.themeActive : ''}`}
                  onClick={() => setMode(t.id)}
                >
                  <div className={styles.themeTop}>
                    <span className={styles.themeIcon}>{t.icon}</span>
                    {selected && <span className={styles.themeCheck}><Check size={12} /></span>}
                  </div>
                  <strong>{t.label}</strong>
                  <span>{t.desc}</span>
                </button>
              )
            })}
          </div>
        </div>
      </div>
    </section>
  )
}

function SessionSection({ user, zh }: { user?: UserAccount; zh: boolean }) {
  const [confirming, setConfirming] = useState(false)

  const handleLogout = () => {
    clearProtectedAssetCache()
    authLogout()
  }

  return (
    <section className={styles.psection}>
      <div className={styles.psectionHead}>
        <div>
          <h2 className={styles.psectionTitle}>{zh ? '当前登录会话' : 'Current session'}</h2>
          <p className={styles.psectionHint}>
            {zh
              ? '退出登录后会清除本机登录令牌及受保护图件内存缓存，你的所有项目与分析结果安全保留在服务端。'
              : 'Signing out clears the local token and cached protected figures. Your projects and results remain safely stored on the server.'}
          </p>
        </div>
      </div>

      <div className={styles.psectionBody}>
        <div className={styles.prow}>
          <div>
            <div className={styles.prowLabel}>{zh ? '当前浏览器会话' : 'This browser session'}</div>
            <div className={styles.prowHint}>
              {user ? (user.email || user.phone || user.name) : '—'}
            </div>
          </div>
          <span className={`${styles.badge} ${styles.badgeOk}`}>{zh ? '已登录' : 'Active'}</span>
        </div>

        <div className={`${styles.prow} ${styles.prowLast}`}>
          <div>
            <div className={styles.prowLabel}>{zh ? '退出当前账号' : 'Sign out of this account'}</div>
            <div className={styles.prowHint}>
              {zh ? '在公共或共享电脑上使用后，请务必退出登录。' : 'Always sign out when using a shared workstation.'}
            </div>
          </div>
          <div className={styles.formActions}>
            {confirming ? (
              <>
                <Button variant="ghost" onClick={() => setConfirming(false)}>
                  {zh ? '取消' : 'Cancel'}
                </Button>
                <Button variant="danger" leading={<LogOut size={14} />} onClick={handleLogout}>
                  {zh ? '确认退出' : 'Confirm sign out'}
                </Button>
              </>
            ) : (
              <Button variant="outline" leading={<LogOut size={14} />} onClick={() => setConfirming(true)}>
                {zh ? '退出登录' : 'Sign out'}
              </Button>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
