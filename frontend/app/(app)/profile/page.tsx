'use client'
import { useState } from 'react'
import { User, Lock, Bell, Settings, Key, HardDrive, AlertTriangle } from 'lucide-react'
import { Button } from '@/components/primitives/Button'
import { Input } from '@/components/primitives/Input'
import { Switch } from '@/components/primitives/Switch'
import { Select } from '@/components/primitives/Select'
import { Modal } from '@/components/primitives/Modal'
import { useLang, useT } from '@/lib/i18n'
import { useTheme } from '@/lib/theme'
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

export default function ProfilePage() {
  const t = useT()
  const { lang, setLang } = useLang()
  const { mode, setMode } = useTheme()
  const [tab, setTab] = useState<TabId>('info')

  // info
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [org, setOrg] = useState('')

  // security
  const [cur, setCur] = useState('')
  const [pw1, setPw1] = useState('')
  const [pw2, setPw2] = useState('')

  // notifications
  const [n1, setN1] = useState(true)
  const [n2, setN2] = useState(true)
  const [n3, setN3] = useState(false)

  // tokens
  const [tokens, setTokens] = useState<{ id: string; name: string; createdAt: number }[]>([])
  const [showTokenModal, setShowTokenModal] = useState(false)
  const [tokenName, setTokenName] = useState('')
  const [showDanger, setShowDanger] = useState(false)

  const saveMock = (msg: string) => {
    toastBus.emit({ type: 'success', message: `${msg}${lang === 'zh' ? '（mock）' : ' (mock)'}` })
  }

  return (
    <div className={styles.page}>
      <aside className={styles.side}>
        <h1 className={styles.title}>{t('profile.title')}</h1>
        <nav className={styles.tabs}>
          {TABS.map(({ id, icon: Icon }) => (
            <button
              key={id}
              type="button"
              className={`${styles.tab} ${tab === id ? styles.active : ''}`}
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
            <h2 className={styles.panelH}>{t('profile.tab.info')}</h2>
            <div className={styles.row}>
              <Input label={t('reg.name')} value={name} onChange={(e) => setName(e.target.value)} />
              <Input label={t('reg.email')} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
              <Input label={lang === 'zh' ? '机构 / 实验室' : 'Institution / lab'} value={org} onChange={(e) => setOrg(e.target.value)} />
              <div>
                <Button onClick={() => saveMock(lang === 'zh' ? '已保存' : 'Saved')}>{t('common.save')}</Button>
              </div>
            </div>
          </>
        )}

        {tab === 'security' && (
          <>
            <h2 className={styles.panelH}>{t('profile.tab.security')}</h2>
            <p className={styles.panelSub}>
              {lang === 'zh'
                ? '更新密码后所有设备将被强制重新登录。'
                : 'Changing your password will sign you out from all devices.'}
            </p>
            <div className={styles.row}>
              <Input label={t('profile.security.current')} type="password" value={cur} onChange={(e) => setCur(e.target.value)} />
              <Input label={t('profile.security.new')} type="password" value={pw1} onChange={(e) => setPw1(e.target.value)} />
              <Input label={t('profile.security.confirm')} type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} />
              <div>
                <Button
                  onClick={() => {
                    if (pw1 !== pw2) {
                      toastBus.emit({ type: 'error', message: t('reg.password_mismatch') })
                      return
                    }
                    saveMock(t('profile.security.change'))
                  }}
                >
                  {t('profile.security.change')}
                </Button>
              </div>
            </div>
          </>
        )}

        {tab === 'notif' && (
          <>
            <h2 className={styles.panelH}>{t('profile.tab.notif')}</h2>
            <div className={styles.row}>
              <Switch checked={n1} onChange={setN1} label={lang === 'zh' ? '分析完成时邮件通知' : 'Email me on run complete'} />
              <Switch checked={n2} onChange={setN2} label={lang === 'zh' ? '分析失败时邮件通知' : 'Email me on run failure'} />
              <Switch checked={n3} onChange={setN3} label={lang === 'zh' ? '每周分析摘要' : 'Weekly summary digest'} />
              <div>
                <Button onClick={() => saveMock(lang === 'zh' ? '已保存' : 'Saved')}>{t('common.save')}</Button>
              </div>
            </div>
          </>
        )}

        {tab === 'pref' && (
          <>
            <h2 className={styles.panelH}>{t('profile.tab.pref')}</h2>
            <div className={styles.row}>
              <div>
                <label style={{ fontSize: 13, color: 'var(--ink-mid)', display: 'block', marginBottom: 8 }}>
                  {lang === 'zh' ? '默认语言' : 'Default language'}
                </label>
                <Select
                  value={lang}
                  onChange={(v) => setLang(v as 'zh' | 'en')}
                  options={[
                    { value: 'zh', label: '中文' },
                    { value: 'en', label: 'English' },
                  ]}
                />
              </div>
              <div>
                <label style={{ fontSize: 13, color: 'var(--ink-mid)', display: 'block', marginBottom: 8 }}>
                  {lang === 'zh' ? '主题' : 'Theme'}
                </label>
                <Select
                  value={mode}
                  onChange={(v) => setMode(v as 'light' | 'dark' | 'system')}
                  options={[
                    { value: 'light', label: t('editor.theme.light') },
                    { value: 'dark', label: t('editor.theme.dark') },
                    { value: 'system', label: lang === 'zh' ? '跟随系统' : 'System' },
                  ]}
                />
              </div>
            </div>
          </>
        )}

        {tab === 'tokens' && (
          <>
            <h2 className={styles.panelH}>{t('profile.tab.tokens')}</h2>
            <p className={styles.panelSub}>
              {lang === 'zh' ? '用于程序化访问 GenFlow API。' : 'Use for programmatic access to the GenFlow API.'}
            </p>
            <div className={styles.row}>
              {tokens.length === 0 ? (
                <p style={{ color: 'var(--ink-dim)', fontSize: 13, fontStyle: 'italic' }}>
                  {lang === 'zh' ? '还没有 token。' : 'No tokens yet.'}
                </p>
              ) : (
                tokens.map((tk) => (
                  <div key={tk.id} className={styles.token}>
                    <div>
                      <div style={{ color: 'var(--ink)' }}>{tk.name}</div>
                      <div style={{ color: 'var(--ink-dim)', fontSize: 11 }}>
                        gf_*****{tk.id.slice(-6)} · {new Date(tk.createdAt).toLocaleString()}
                      </div>
                    </div>
                    <Button variant="ghost" size="sm" onClick={() => setTokens((p) => p.filter((x) => x.id !== tk.id))}>
                      {lang === 'zh' ? '撤销' : 'Revoke'}
                    </Button>
                  </div>
                ))
              )}
              <div>
                <Button onClick={() => setShowTokenModal(true)}>
                  {lang === 'zh' ? '生成新 Token' : 'Generate new token'}
                </Button>
              </div>
            </div>
          </>
        )}

        {tab === 'storage' && (
          <>
            <h2 className={styles.panelH}>{t('profile.tab.storage')}</h2>
            <p className={styles.panelSub}>
              {lang === 'zh' ? '存储使用情况（mock 数据）' : 'Storage usage (mock data)'}
            </p>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontFamily: 'var(--ff-mono)', fontSize: 13, marginBottom: 8 }}>
                <span>34.2 GB used</span>
                <span style={{ color: 'var(--ink-dim)' }}>/ 100 GB</span>
              </div>
              <div className={styles.bar}><div className={styles.barFill} style={{ width: '34%' }} /></div>
            </div>
            <div className={styles.row}>
              {['Datasets (12.4 GB)', 'Results (18.6 GB)', 'Intermediates (3.2 GB)'].map((s) => (
                <div key={s} className={styles.token}>{s}</div>
              ))}
            </div>
          </>
        )}

        {tab === 'danger' && (
          <>
            <h2 className={styles.panelH}>{t('profile.tab.danger')}</h2>
            <div className={styles.dangerBox}>
              <div>
                <div style={{ fontWeight: 600, color: 'var(--ink)' }}>
                  {lang === 'zh' ? '注销账号' : 'Delete account'}
                </div>
                <div style={{ color: 'var(--ink-mid)', fontSize: 12 }}>
                  {lang === 'zh' ? '此操作不可恢复。所有项目与数据将被删除。' : 'Irreversible. All projects and data will be deleted.'}
                </div>
              </div>
              <Button variant="danger" onClick={() => setShowDanger(true)}>
                {lang === 'zh' ? '注销账号' : 'Delete account'}
              </Button>
            </div>
          </>
        )}
      </section>

      <Modal
        open={showTokenModal}
        onClose={() => setShowTokenModal(false)}
        title={lang === 'zh' ? '生成新 Token' : 'Generate new token'}
        footer={
          <>
            <Button variant="ghost" onClick={() => setShowTokenModal(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              onClick={() => {
                const id = `tok_${Date.now().toString(36)}`
                setTokens((p) => [...p, { id, name: tokenName || 'unnamed', createdAt: Date.now() }])
                setShowTokenModal(false)
                setTokenName('')
                toastBus.emit({ type: 'success', message: lang === 'zh' ? '已生成（mock）' : 'Generated (mock)' })
              }}
            >
              {t('common.confirm')}
            </Button>
          </>
        }
      >
        <Input
          label={lang === 'zh' ? 'Token 名称' : 'Token name'}
          value={tokenName}
          onChange={(e) => setTokenName(e.target.value)}
          placeholder={lang === 'zh' ? '例如 ci-pipeline' : 'e.g. ci-pipeline'}
        />
      </Modal>

      <Modal
        open={showDanger}
        onClose={() => setShowDanger(false)}
        title={lang === 'zh' ? '确认注销账号？' : 'Confirm account deletion?'}
        footer={
          <>
            <Button variant="ghost" onClick={() => setShowDanger(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                setShowDanger(false)
                toastBus.emit({ type: 'info', message: lang === 'zh' ? 'mock，未实际执行' : 'mock — ignored' })
              }}
            >
              {lang === 'zh' ? '确认注销' : 'Confirm delete'}
            </Button>
          </>
        }
      >
        <p style={{ margin: 0, color: 'var(--ink-mid)', fontSize: 14 }}>
          {lang === 'zh'
            ? '此操作不可恢复。所有项目、数据、token 将永久删除。'
            : 'This is irreversible. All projects, data, and tokens will be permanently deleted.'}
        </p>
      </Modal>
    </div>
  )
}
