'use client'
import { useEffect, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { User, Lock, Bell, Settings, Key, HardDrive, AlertTriangle, ArrowLeft, Upload, Download, Monitor, LogOut } from 'lucide-react'
import { Button } from '@/components/primitives/Button'
import { Input } from '@/components/primitives/Input'
import { Switch } from '@/components/primitives/Switch'
import { Select } from '@/components/primitives/Select'
import { Pill } from '@/components/primitives/Pill'
import { Modal } from '@/components/primitives/Modal'
import { useLang, useT } from '@/lib/i18n'
import { useTheme } from '@/lib/theme'
import { authMe, authLogout } from '@/lib/api'
import { toastBus } from '@/lib/toast-bus'
import styles from './styles.module.css'

const TABS = [
  { id: 'info', icon: User },
  { id: 'security', icon: Lock },
  { id: 'notif', icon: Bell },
  { id: 'pref', icon: Settings },
  { id: 'tokens', icon: Key },
  { id: 'storage', icon: HardDrive },
  { id: 'danger', icon: AlertTriangle },
] as const

type TabId = (typeof TABS)[number]['id']

const TOKEN_SCOPES = ['projects:read', 'projects:write', 'runs:trigger', 'files:download'] as const

function pwStrength(pw: string): number {
  let s = 0
  if (pw.length >= 8) s++
  if (pw.length >= 12) s++
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) s++
  if (/\d/.test(pw)) s++
  if (/[^A-Za-z0-9]/.test(pw)) s++
  return Math.min(s, 4)
}

export default function ProfilePage() {
  const t = useT()
  const router = useRouter()
  const { lang, setLang } = useLang()
  const { mode, setMode } = useTheme()
  const [tab, setTab] = useState<TabId>('info')

  const [name, setName] = useState('')
  const [email, setEmail] = useState('')

  useEffect(() => {
    authMe()
      .then((u: { name?: string; email?: string }) => {
        if (u?.name) setName(u.name)
        if (u?.email) setEmail(u.email)
      })
      .catch(() => { /* not critical */ })
  }, [])

  const displayName = name || (lang === 'zh' ? '研究员' : 'Researcher')
  const initial = (name || 'G').slice(0, 1).toUpperCase()
  // Empty-state hint when the user signed up with phone only — was previously
  // a mock email "zhang.yan@pumc.edu.cn" that looked real to users.
  const displayEmail = email || (lang === 'zh' ? '未设置邮箱' : 'No email set')

  // security
  const [pwOpen, setPwOpen] = useState(false)
  const [cur, setCur] = useState('')
  const [pw1, setPw1] = useState('')
  const [pw2, setPw2] = useState('')
  const [totp, setTotp] = useState(false)
  const [sms2fa, setSms2fa] = useState(true)

  // notifications
  const [notif, setNotif] = useState({
    email_done: true, email_failed: true, email_weekly: false,
    sms_done: false, sms_failed: true,
    browser_progress: true, browser_collab: true,
  })
  const setN = (k: keyof typeof notif, v: boolean) => setNotif((s) => ({ ...s, [k]: v }))

  // prefs
  const [visibility, setVisibility] = useState('lab')

  // tokens
  const [tokens, setTokens] = useState<{ id: string; name: string; createdAt: number; scopes: string[] }[]>([])
  const [tokenFormOpen, setTokenFormOpen] = useState(false)
  const [tokenName, setTokenName] = useState('')
  const [tokenScopes, setTokenScopes] = useState<string[]>(['projects:read'])

  // storage
  const [retention, setRetention] = useState('90')

  const [showDanger, setShowDanger] = useState(false)

  const saveMock = (msg: string) => {
    toastBus.emit({ type: 'success', message: `${msg}${lang === 'zh' ? '（mock）' : ' (mock)'}` })
  }

  return (
    <div className={styles.wrap}>
      <header className={styles.identity}>
        <button className={styles.backLink} onClick={() => router.push('/bench')}>
          <ArrowLeft size={14} /> {lang === 'zh' ? '返回工作台' : 'Back to bench'}
        </button>
        <div className={styles.idRow}>
          <span className={styles.avatar}>{initial}</span>
          <div>
            <h1 className={styles.idName}>{displayName}</h1>
            <div className={styles.idTitle}>{lang === 'zh' ? '单细胞分析 · GenFlow' : 'Single-cell analysis · GenFlow'}</div>
            <div className={styles.idMeta}>{displayEmail}</div>
          </div>
        </div>
      </header>

      <div className={styles.page}>
        <aside className={styles.side}>
          <h2 className={styles.title}>{t('profile.title')}</h2>
          <nav className={styles.tabs}>
            {TABS.map(({ id, icon: Icon }) => (
              <button
                key={id}
                type="button"
                className={`${styles.tab} ${tab === id ? styles.active : ''} ${id === 'danger' ? styles.tabDanger : ''}`}
                onClick={() => setTab(id)}
              >
                <Icon size={14} />
                {t(`profile.tab.${id}`)}
              </button>
            ))}
          </nav>
        </aside>

        <section className={styles.panel}>
          {tab === 'info' && (
            <>
              <PanelSection title={lang === 'zh' ? '基本信息' : 'Basic info'} hint={lang === 'zh' ? '这些信息会显示在你创建的项目和报告中。' : 'These appear on projects and reports you create.'}>
                <FieldRow label={lang === 'zh' ? '姓名' : 'Name'}>
                  <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={displayName} />
                </FieldRow>
                <FieldRow label={lang === 'zh' ? '职称' : 'Title'}>
                  <Input defaultValue={lang === 'zh' ? '副研究员' : 'Associate Researcher'} />
                </FieldRow>
                <FieldRow label={lang === 'zh' ? '研究方向' : 'Research focus'}>
                  <Input defaultValue={lang === 'zh' ? '肝脏纤维化、单细胞转录组' : 'Liver fibrosis, single-cell transcriptomics'} />
                </FieldRow>
                <FieldRow label={lang === 'zh' ? '所在机构' : 'Affiliation'} last>
                  <Input defaultValue={lang === 'zh' ? '北京协和医学院 · 肝脏研究所' : 'PUMC · Liver Institute'} />
                </FieldRow>
              </PanelSection>

              <PanelSection title={lang === 'zh' ? '联系方式' : 'Contact'} hint={lang === 'zh' ? '用于登录与分析完成通知。' : 'Used for sign-in and run-complete alerts.'}>
                <Row label={lang === 'zh' ? '邮箱' : 'Email'} value={displayEmail}
                  action={<Pill tone="jade" soft dot>{lang === 'zh' ? '已验证' : 'Verified'}</Pill>} />
                <Row label={lang === 'zh' ? '手机号' : 'Phone'} value="+86 138 0013 8000" action={<EditLink lang={lang} onClick={() => saveMock(lang === 'zh' ? '已更新' : 'Updated')} />} />
                <Row label="ORCID" value="0000-0002-1825-0097" action={<EditLink lang={lang} onClick={() => saveMock(lang === 'zh' ? '已更新' : 'Updated')} />} last />
              </PanelSection>

              <div className={styles.saveBar}>
                <Button leading={<Upload size={14} />} variant="outline">{lang === 'zh' ? '上传头像' : 'Upload avatar'}</Button>
                <span style={{ flex: 1 }} />
                <Button onClick={() => saveMock(lang === 'zh' ? '已保存' : 'Saved')}>{t('common.save')}</Button>
              </div>
            </>
          )}

          {tab === 'security' && (
            <>
              <PanelSection title={lang === 'zh' ? '密码' : 'Password'} hint={lang === 'zh' ? '建议每 90 天更换一次，并启用两步验证。' : 'Rotate every 90 days; pair with 2FA for stronger protection.'}>
                {!pwOpen ? (
                  <Row label={lang === 'zh' ? '当前密码' : 'Current password'} value={lang === 'zh' ? '最后更新于 2025-12-04' : 'Last updated 2025-12-04'}
                    action={<Button variant="outline" size="sm" onClick={() => setPwOpen(true)}>{lang === 'zh' ? '修改密码' : 'Change password'}</Button>} last />
                ) : (
                  <div className={styles.pwForm}>
                    <FieldRow label={lang === 'zh' ? '当前密码' : 'Current password'}>
                      <Input type="password" value={cur} onChange={(e) => setCur(e.target.value)} placeholder="••••••••" />
                    </FieldRow>
                    <FieldRow label={lang === 'zh' ? '新密码' : 'New password'}>
                      <Input type="password" value={pw1} onChange={(e) => setPw1(e.target.value)} placeholder={lang === 'zh' ? '至少 12 位，含大小写与数字' : 'At least 12 chars, mixed case + numbers'} />
                      {pw1.length > 0 && <StrengthMeter strength={pwStrength(pw1)} lang={lang} />}
                    </FieldRow>
                    <FieldRow label={lang === 'zh' ? '再次确认' : 'Confirm'} last>
                      <Input type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} placeholder="••••••••" />
                      {pw2.length > 0 && pw2 !== pw1 && <div className={styles.errText}>{t('reg.password_mismatch')}</div>}
                    </FieldRow>
                    <div className={styles.formActions}>
                      <Button variant="ghost" onClick={() => setPwOpen(false)}>{t('common.cancel')}</Button>
                      <Button disabled={!cur || pw1.length < 12 || pw1 !== pw2} onClick={() => { setPwOpen(false); saveMock(t('profile.security.change')) }}>
                        {lang === 'zh' ? '保存新密码' : 'Save new password'}
                      </Button>
                    </div>
                  </div>
                )}
              </PanelSection>

              <PanelSection title={lang === 'zh' ? '两步验证' : 'Two-factor authentication'}>
                <Row label={lang === 'zh' ? 'TOTP 验证器' : 'TOTP authenticator'} hint={lang === 'zh' ? '通过 Authy / Google Authenticator 扫码生成 6 位代码。' : 'Scan with Authy / Google Authenticator for a 6-digit code.'}
                  action={<Switch checked={totp} onChange={setTotp} size="sm" />} />
                <Row label={lang === 'zh' ? '短信验证码' : 'SMS code'} hint={lang === 'zh' ? '发送至 +86 138...8000。' : 'Sent to +86 138...8000.'}
                  action={<Switch checked={sms2fa} onChange={setSms2fa} size="sm" />} />
                <Row label={lang === 'zh' ? '备份代码' : 'Backup codes'} hint={lang === 'zh' ? '10 个一次性代码，丢失主设备时备用。' : '10 one-time codes for use if you lose your device.'}
                  action={<Button variant="outline" size="sm" leading={<Download size={12} />} onClick={() => saveMock(lang === 'zh' ? '已生成' : 'Generated')}>{lang === 'zh' ? '生成并下载' : 'Generate'}</Button>} last />
              </PanelSection>

              <PanelSection title={lang === 'zh' ? '活动会话' : 'Active sessions'}
                action={<Button variant="ghost" size="sm" onClick={() => saveMock(lang === 'zh' ? '已注销其他会话' : 'Others signed out')}><span style={{ color: 'var(--stain-rose)' }}>{lang === 'zh' ? '注销其他会话' : 'Sign out others'}</span></Button>}>
                <SessionRow device="MacBook Pro · Chrome 142" location={lang === 'zh' ? '北京 · 当前会话' : 'Beijing · current'} current lang={lang} />
                <SessionRow device="iPhone 15 · Safari" location={lang === 'zh' ? '北京 · 2 小时前' : 'Beijing · 2h ago'} lang={lang} />
                <SessionRow device="Ubuntu · Firefox" location={lang === 'zh' ? '北京 · 昨天' : 'Beijing · yesterday'} last lang={lang} />
              </PanelSection>
            </>
          )}

          {tab === 'notif' && (
            <>
              <PanelSection title={lang === 'zh' ? '邮件通知' : 'Email'} hint={`${lang === 'zh' ? '发送至 ' : 'Sent to '}${displayEmail}`}>
                <Row label={lang === 'zh' ? '分析完成' : 'Run completed'} hint={lang === 'zh' ? '每次分析跑完后通知' : 'Notify when each run finishes.'} action={<Switch checked={notif.email_done} onChange={(v) => setN('email_done', v)} size="sm" />} />
                <Row label={lang === 'zh' ? '分析失败' : 'Run failed'} hint={lang === 'zh' ? '步骤报错或终止时' : 'When a step errors or aborts.'} action={<Switch checked={notif.email_failed} onChange={(v) => setN('email_failed', v)} size="sm" />} />
                <Row label={lang === 'zh' ? '每周摘要' : 'Weekly digest'} hint={lang === 'zh' ? '每周日推送过去 7 天摘要' : 'Sundays — the last 7 days summarised.'} action={<Switch checked={notif.email_weekly} onChange={(v) => setN('email_weekly', v)} size="sm" />} last />
              </PanelSection>
              <PanelSection title={lang === 'zh' ? '短信通知' : 'SMS'}>
                <Row label={lang === 'zh' ? '分析完成' : 'Run completed'} action={<Switch checked={notif.sms_done} onChange={(v) => setN('sms_done', v)} size="sm" />} />
                <Row label={lang === 'zh' ? '关键错误' : 'Critical errors'} action={<Switch checked={notif.sms_failed} onChange={(v) => setN('sms_failed', v)} size="sm" />} last />
              </PanelSection>
              <PanelSection title={lang === 'zh' ? '浏览器推送' : 'Browser push'}>
                <Row label={lang === 'zh' ? '进度更新' : 'Progress updates'} action={<Switch checked={notif.browser_progress} onChange={(v) => setN('browser_progress', v)} size="sm" />} />
                <Row label={lang === 'zh' ? '协作邀请' : 'Collaboration invites'} action={<Switch checked={notif.browser_collab} onChange={(v) => setN('browser_collab', v)} size="sm" />} last />
              </PanelSection>
            </>
          )}

          {tab === 'pref' && (
            <>
              <PanelSection title={lang === 'zh' ? '外观' : 'Appearance'}>
                <Row label={lang === 'zh' ? '默认主题' : 'Default theme'} hint={lang === 'zh' ? '可在顶部导航随时切换。' : 'Switchable any time from the top bar.'}
                  action={<div style={{ minWidth: 140 }}><Select value={mode} onChange={(v) => setMode(v as 'light' | 'dark' | 'system')} options={[{ value: 'light', label: t('editor.theme.light') }, { value: 'dark', label: t('editor.theme.dark') }, { value: 'system', label: lang === 'zh' ? '跟随系统' : 'System' }]} /></div>} />
                <Row label={lang === 'zh' ? '界面语言' : 'Interface language'}
                  action={<div style={{ minWidth: 140 }}><Select value={lang} onChange={(v) => setLang(v as 'zh' | 'en')} options={[{ value: 'zh', label: '中文' }, { value: 'en', label: 'English' }]} /></div>} last />
              </PanelSection>
              <PanelSection title={lang === 'zh' ? '分析默认值' : 'Analysis defaults'} hint={lang === 'zh' ? '新建项目时的初始参数将以这些为基准。' : 'These prefill parameters when you create a new project.'}>
                <Row label={lang === 'zh' ? '默认标准化方法' : 'Default normalization'} value="SCTransform" action={<EditLink lang={lang} onClick={() => saveMock(lang === 'zh' ? '已更新' : 'Updated')} />} />
                <Row label={lang === 'zh' ? '默认聚类分辨率' : 'Default cluster resolution'} value="0.6" action={<EditLink lang={lang} onClick={() => saveMock(lang === 'zh' ? '已更新' : 'Updated')} />} />
                <Row label={lang === 'zh' ? '默认 QC 阈值' : 'Default QC thresholds'} value="nFeature 200-5000 · mt% < 20" action={<EditLink lang={lang} onClick={() => saveMock(lang === 'zh' ? '已更新' : 'Updated')} />} />
                <Row label={lang === 'zh' ? '默认 DEG 检验' : 'Default DEG test'} value="Wilcoxon · padj < 0.05" action={<EditLink lang={lang} onClick={() => saveMock(lang === 'zh' ? '已更新' : 'Updated')} />} last />
              </PanelSection>
              <PanelSection title={lang === 'zh' ? '协作' : 'Collaboration'}>
                <Row label={lang === 'zh' ? '默认项目可见性' : 'Default project visibility'} hint={lang === 'zh' ? '影响新项目对实验室成员的可见性。' : 'Who else in your lab sees new projects.'}
                  action={<div style={{ minWidth: 140 }}><Select value={visibility} onChange={setVisibility} options={[{ value: 'private', label: lang === 'zh' ? '私有' : 'Private' }, { value: 'lab', label: lang === 'zh' ? '实验室' : 'Lab' }, { value: 'org', label: lang === 'zh' ? '机构' : 'Org' }]} /></div>} last />
              </PanelSection>
            </>
          )}

          {tab === 'tokens' && (
            <PanelSection title={t('profile.tab.tokens')} hint={lang === 'zh' ? '用于程序化访问 GenFlow API。' : 'For programmatic access to the GenFlow API.'}
              action={!tokenFormOpen ? <Button size="sm" onClick={() => setTokenFormOpen(true)}>{lang === 'zh' ? '生成新 Token' : 'New token'}</Button> : undefined}>
              {tokens.length === 0 && !tokenFormOpen ? (
                <Row label="" value={lang === 'zh' ? '还没有 token。' : 'No tokens yet.'} last />
              ) : (
                tokens.map((tk, i) => (
                  <div key={tk.id} className={styles.tokenRow} style={{ borderBottom: i === tokens.length - 1 && !tokenFormOpen ? 'none' : undefined }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className={styles.tokenName}>{tk.name}</div>
                      <div className={styles.tokenMeta}>gf_•••{tk.id.slice(-6)} · {new Date(tk.createdAt).toLocaleDateString()}</div>
                      <div className={styles.scopeChips}>
                        {tk.scopes.map((s) => <span key={s} className={styles.scopeChip}>{s}</span>)}
                      </div>
                    </div>
                    <Button variant="ghost" size="sm" onClick={() => setTokens((p) => p.filter((x) => x.id !== tk.id))}>
                      <span style={{ color: 'var(--stain-rose)' }}>{lang === 'zh' ? '撤销' : 'Revoke'}</span>
                    </Button>
                  </div>
                ))
              )}
              {tokenFormOpen && (
                <div className={styles.tokenForm}>
                  <FieldRow label={lang === 'zh' ? 'Token 名称' : 'Token name'}>
                    <Input value={tokenName} onChange={(e) => setTokenName(e.target.value)} placeholder={lang === 'zh' ? '例如 ci-pipeline' : 'e.g. ci-pipeline'} />
                  </FieldRow>
                  <div className={styles.fieldLabel}>{lang === 'zh' ? '权限范围' : 'Scopes'}</div>
                  <div className={styles.scopePicker}>
                    {TOKEN_SCOPES.map((s) => {
                      const on = tokenScopes.includes(s)
                      return (
                        <button key={s} type="button" className={`${styles.scopeToggle} ${on ? styles.scopeOn : ''}`}
                          onClick={() => setTokenScopes((p) => on ? p.filter((x) => x !== s) : [...p, s])}>
                          {s}
                        </button>
                      )
                    })}
                  </div>
                  <div className={styles.formActions}>
                    <Button variant="ghost" onClick={() => { setTokenFormOpen(false); setTokenName(''); setTokenScopes(['projects:read']) }}>{t('common.cancel')}</Button>
                    <Button onClick={() => {
                      const id = `tok_${Date.now().toString(36)}`
                      setTokens((p) => [...p, { id, name: tokenName || 'unnamed', createdAt: Date.now(), scopes: tokenScopes.length ? tokenScopes : ['projects:read'] }])
                      setTokenFormOpen(false); setTokenName(''); setTokenScopes(['projects:read'])
                      toastBus.emit({ type: 'success', message: lang === 'zh' ? '已生成（mock）' : 'Generated (mock)' })
                    }}>{lang === 'zh' ? '生成' : 'Generate'}</Button>
                  </div>
                </div>
              )}
            </PanelSection>
          )}

          {tab === 'storage' && (
            <>
              <PanelSection title={t('profile.tab.storage')} hint={lang === 'zh' ? '存储使用情况（mock 数据）。' : 'Storage usage (mock data).'}>
                <div style={{ padding: 'var(--s-4) var(--s-5)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontFamily: 'var(--ff-mono)', fontSize: 13, marginBottom: 8 }}>
                    <span>34.2 GB {lang === 'zh' ? '已用' : 'used'}</span>
                    <span style={{ color: 'var(--ink-dim)' }}>/ 100 GB · 34.2%</span>
                  </div>
                  <div className={styles.segBar}>
                    <span className={styles.seg} style={{ width: '12.4%', background: 'var(--stain-jade)' }} />
                    <span className={styles.seg} style={{ width: '18.6%', background: 'var(--stain-indigo)' }} />
                    <span className={styles.seg} style={{ width: '3.2%', background: 'var(--stain-amber)' }} />
                  </div>
                  <div className={styles.segLegend}>
                    <span className={styles.segItem}><span className={styles.segDot} style={{ background: 'var(--stain-jade)' }} />{lang === 'zh' ? '原始数据' : 'Raw data'} 12.4 GB</span>
                    <span className={styles.segItem}><span className={styles.segDot} style={{ background: 'var(--stain-indigo)' }} />{lang === 'zh' ? '结果' : 'Results'} 18.6 GB</span>
                    <span className={styles.segItem}><span className={styles.segDot} style={{ background: 'var(--stain-amber)' }} />{lang === 'zh' ? '中间产物' : 'Intermediates'} 3.2 GB</span>
                  </div>
                </div>
              </PanelSection>
              <PanelSection title={lang === 'zh' ? '保留策略' : 'Retention policy'} hint={lang === 'zh' ? '超过保留期的中间产物会被自动清理。' : 'Intermediates past the window are auto-cleaned.'}>
                <Row label={lang === 'zh' ? '中间产物保留' : 'Keep intermediates for'}
                  action={<div style={{ minWidth: 140 }}><Select value={retention} onChange={setRetention} options={[{ value: '30', label: lang === 'zh' ? '30 天' : '30 days' }, { value: '90', label: lang === 'zh' ? '90 天' : '90 days' }, { value: '0', label: lang === 'zh' ? '永久' : 'Forever' }]} /></div>} last />
              </PanelSection>
              <PanelSection title={lang === 'zh' ? '导出数据' : 'Export data'}>
                <Row label={lang === 'zh' ? '导出全部项目数据' : 'Export all project data'} hint={lang === 'zh' ? '打包为 .tar.gz，含 RDS / CSV / 报告。' : 'Bundled as .tar.gz (RDS / CSV / reports).'}
                  action={<Button variant="outline" size="sm" leading={<Download size={12} />} onClick={() => saveMock(lang === 'zh' ? '已开始导出' : 'Export started')}>{lang === 'zh' ? '导出' : 'Export'}</Button>} last />
              </PanelSection>
            </>
          )}

          {tab === 'danger' && (
            <>
              <PanelSection title={lang === 'zh' ? '退出登录' : 'Sign out'}>
                <Row label={lang === 'zh' ? '退出当前账号' : 'Sign out of this account'} hint={lang === 'zh' ? '将清除本设备的登录状态。' : 'Clears sign-in on this device.'}
                  action={<Button variant="outline" size="sm" leading={<LogOut size={12} />} onClick={() => authLogout()}>{lang === 'zh' ? '退出登录' : 'Sign out'}</Button>} last />
              </PanelSection>
              <PanelSection title={lang === 'zh' ? '危险操作' : 'Danger zone'}>
                <div className={styles.dangerBox}>
                  <div>
                    <div className={styles.dangerTitle}>{lang === 'zh' ? '删除所有项目数据' : 'Delete all project data'}</div>
                    <div className={styles.dangerSub}>{lang === 'zh' ? '保留账号，但永久删除全部项目、样本与结果。' : 'Keeps your account but permanently removes all projects, samples and results.'}</div>
                  </div>
                  <Button variant="danger" onClick={() => saveMock(lang === 'zh' ? '已请求删除' : 'Delete requested')}>{lang === 'zh' ? '删除数据' : 'Delete data'}</Button>
                </div>
                <div className={styles.dangerBox}>
                  <div>
                    <div className={styles.dangerTitle}>{lang === 'zh' ? '注销账号' : 'Close account'}</div>
                    <div className={styles.dangerSub}>{lang === 'zh' ? '此操作不可恢复。所有项目与数据将被删除。' : 'Irreversible. All projects and data will be deleted.'}</div>
                  </div>
                  <Button variant="danger" onClick={() => setShowDanger(true)}>{lang === 'zh' ? '注销账号' : 'Close account'}</Button>
                </div>
              </PanelSection>
            </>
          )}
        </section>
      </div>

      <Modal
        open={showDanger}
        onClose={() => setShowDanger(false)}
        title={lang === 'zh' ? '确认注销账号？' : 'Confirm account deletion?'}
        footer={
          <>
            <Button variant="ghost" onClick={() => setShowDanger(false)}>{t('common.cancel')}</Button>
            <Button variant="danger" onClick={() => { setShowDanger(false); toastBus.emit({ type: 'info', message: lang === 'zh' ? 'mock，未实际执行' : 'mock — ignored' }) }}>
              {lang === 'zh' ? '确认注销' : 'Confirm delete'}
            </Button>
          </>
        }
      >
        <p style={{ margin: 0, color: 'var(--ink-mid)', fontSize: 14 }}>
          {lang === 'zh' ? '此操作不可恢复。所有项目、数据、token 将永久删除。' : 'This is irreversible. All projects, data, and tokens will be permanently deleted.'}
        </p>
      </Modal>
    </div>
  )
}

function PanelSection({ title, hint, action, children }: { title: string; hint?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <div className={styles.psection}>
      <div className={styles.psectionHead}>
        <div>
          <div className={styles.psectionTitle}>{title}</div>
          {hint && <div className={styles.psectionHint}>{hint}</div>}
        </div>
        {action}
      </div>
      <div className={styles.psectionBody}>{children}</div>
    </div>
  )
}

function Row({ label, value, hint, action, last }: { label: string; value?: string; hint?: string; action?: ReactNode; last?: boolean }) {
  return (
    <div className={`${styles.prow} ${last ? styles.prowLast : ''}`}>
      <div style={{ minWidth: 0 }}>
        <div className={styles.prowLabel}>{label}</div>
        {value && <div className={styles.prowValue}>{value}</div>}
        {hint && <div className={styles.prowHint}>{hint}</div>}
      </div>
      {action}
    </div>
  )
}

function FieldRow({ label, children, last }: { label: string; children: ReactNode; last?: boolean }) {
  return (
    <div className={`${styles.prow} ${last ? styles.prowLast : ''}`} style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
      <div className={styles.fieldLabel}>{label}</div>
      {children}
    </div>
  )
}

function EditLink({ lang, onClick }: { lang: 'zh' | 'en'; onClick?: () => void }) {
  return (
    <Button variant="ghost" size="sm" onClick={onClick}>
      <span style={{ color: 'var(--ink-mid)' }}>{lang === 'zh' ? '编辑 →' : 'Edit →'}</span>
    </Button>
  )
}

function StrengthMeter({ strength, lang }: { strength: number; lang: 'zh' | 'en' }) {
  const labels = lang === 'zh' ? ['弱', '一般', '良好', '强', '非常强'] : ['Weak', 'Fair', 'Good', 'Strong', 'Excellent']
  const colors = ['var(--stain-rose)', 'var(--stain-amber)', 'var(--stain-amber)', 'var(--stain-jade-2)', 'var(--stain-jade-2)']
  return (
    <div className={styles.strength}>
      <div className={styles.strengthBars}>
        {[0, 1, 2, 3, 4].map((i) => (
          <span key={i} className={styles.strengthBar} style={{ background: i <= strength ? colors[strength] : 'var(--ink-overlay)' }} />
        ))}
      </div>
      <span className={styles.strengthLabel} style={{ color: colors[strength] }}>{labels[strength]}</span>
    </div>
  )
}

function SessionRow({ device, location, current, last, lang }: { device: string; location: string; current?: boolean; last?: boolean; lang: 'zh' | 'en' }) {
  return (
    <div className={`${styles.sessionRow} ${last ? styles.prowLast : ''}`}>
      <span className={styles.sessionIcon}><Monitor size={16} color="var(--ink-mid)" /></span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className={styles.sessionDevice}>
          {device}
          {current && <Pill tone="jade" soft dot>{lang === 'zh' ? '当前' : 'Current'}</Pill>}
        </div>
        <div className={styles.sessionLoc}>{location}</div>
      </div>
      {!current && <Button variant="ghost" size="sm"><span style={{ color: 'var(--ink-mid)' }}>{lang === 'zh' ? '注销' : 'Sign out'}</span></Button>}
    </div>
  )
}
