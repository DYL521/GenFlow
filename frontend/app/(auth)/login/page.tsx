'use client'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { Logo } from '@/components/brand/Logo'
import { SpecimenViz } from '@/components/business/SpecimenViz'
import { Button } from '@/components/primitives/Button'
import { Input } from '@/components/primitives/Input'
import { Tabs } from '@/components/primitives/Tabs'
import { LangToggle } from '@/components/nav/LangToggle'
import { ThemeToggle } from '@/components/nav/ThemeToggle'
import { useT } from '@/lib/i18n'
import { authLogin, authLoginOtp, authSendOtp, apiErrorMessage } from '@/lib/api'
import { toastBus } from '@/lib/toast-bus'
import { safeReturnPath } from '@/lib/auth-navigation'
import { useAuthConfig } from '@/lib/auth-config'
import styles from './styles.module.css'

export default function LoginPage() {
  const t = useT()
  const router = useRouter()
  const [tab, setTab] = useState<'pw' | 'otp'>('pw')
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [loading, setLoading] = useState(false)
  const [cooldown, setCooldown] = useState(0)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const { registrationEnabled, smsLoginEnabled } = useAuthConfig()
  const nextPath = () => safeReturnPath(new URLSearchParams(window.location.search).get('next'))

  useEffect(() => {
    if (typeof window !== 'undefined' && localStorage.getItem('token')) router.replace(nextPath())
  }, [router])

  useEffect(() => {
    if (cooldown <= 0) return
    const id = window.setTimeout(() => setCooldown((c) => c - 1), 1000)
    return () => window.clearTimeout(id)
  }, [cooldown])

  const onPwLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError('')
    try {
      await authLogin(identifier, password)
      router.push(nextPath())
    } catch (e) {
      setError(apiErrorMessage(e, '登录失败，请检查网络后重试 / Sign-in failed; check your connection and retry'))
    } finally {
      setLoading(false)
    }
  }

  const sendCode = async () => {
    if (!/^1\d{10}$/.test(phone)) {
      toastBus.emit({ type: 'warning', message: t('login.phone_ph') })
      return
    }
    setSending(true)
    try {
      const r = await authSendOtp(phone)
      setCooldown(60)
      if (r.mock_code) toastBus.emit({ type: 'info', message: `验证码：${r.mock_code}`, duration: 10000 })
    } catch (e) {
      toastBus.emit({ type: 'error', message: apiErrorMessage(e, '发送失败') })
    } finally {
      setSending(false)
    }
  }

  const onOtpLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!phone || !code) return
    setLoading(true)
    try {
      await authLoginOtp(phone, code)
      router.push(nextPath())
    } catch (e) {
      setError(apiErrorMessage(e, '登录失败，请检查网络后重试 / Sign-in failed; check your connection and retry'))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className={styles.page}>
      <section className={styles.hero}>
        <div className={styles.heroInner}>
          <div style={{ marginBottom: 32 }}>
            <Logo size={26} />
          </div>
          <div className={styles.eyebrow}>{t('login.eyebrow')}</div>
          <h1 className={styles.headline}>
            {t('login.headline').split('\n').map((line, i) => (
              <span key={i}>
                {i === 0 ? line : <span className={styles.accent}>{line}</span>}
                <br />
              </span>
            ))}
          </h1>
          <p className={styles.sub}>{t('login.sub')}</p>
          <div className={styles.heroRow}>
            <div className={styles.stats}>
              <div className={styles.stat}>
                <div className="num">12</div>
                <div className="label">{t('login.stat.steps')}</div>
              </div>
              <div className={styles.stat}>
                <div className="num">Auto</div>
                <div className="label">{t('login.stat.auto')}</div>
              </div>
              <div className={styles.stat}>
                <div className="num">HTML</div>
                <div className="label">{t('login.stat.report')}</div>
              </div>
            </div>
            <div className={styles.specimen}>
              <SpecimenViz progress={0.72} />
            </div>
          </div>
          <div className={styles.heroFooter}>v2.0.0-beta · scRNA-seq · Single-cell RNA sequencing platform</div>
        </div>
      </section>

      <section className={styles.form}>
        <div style={{ position: 'absolute', top: 16, right: 16, display: 'flex', gap: 8 }}>
          <LangToggle />
          <ThemeToggle />
        </div>
        <div className={styles.card}>
          <h2 className={styles.welcome}>{t('login.welcome')}</h2>
          <p className={styles.welcomeSub}>{t('login.welcome_sub')}</p>
          {error && <p role="alert">{error}</p>}
          {smsLoginEnabled && (
            <Tabs
              value={tab}
              onChange={(v) => setTab(v as 'pw' | 'otp')}
              items={[
                { value: 'pw', label: t('login.tab_pw') },
                { value: 'otp', label: t('login.tab_otp') },
              ]}
            />
          )}
          {tab === 'pw' || !smsLoginEnabled ? (
            <form className={styles.fields} onSubmit={onPwLogin}>
              <Input
                label={t('login.identifier')}
                placeholder={t('login.identifier_ph')}
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                size="lg"
                autoComplete="username"
                required
              />
              <Input
                label={t('login.password')}
                placeholder={t('login.password_ph')}
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                size="lg"
                autoComplete="current-password"
                required
              />
              <Button size="lg" block loading={loading} type="submit" trailing={<ArrowRight size={16} />}>
                {t('login.submit')}
              </Button>
            </form>
          ) : (
            <form className={styles.fields} onSubmit={onOtpLogin}>
              <Input
                label={t('login.phone')}
                placeholder={t('login.phone_ph')}
                value={phone}
                onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 11))}
                size="lg"
                inputMode="numeric"
                required
              />
              <div>
                <span style={{ fontSize: 13, color: 'var(--ink-mid)', fontWeight: 500, display: 'block', marginBottom: 8 }}>
                  {t('login.code')}
                </span>
                <div className={styles.row}>
                  <Input
                    aria-label={t('login.code')}
                    autoComplete="one-time-code"
                    placeholder={t('login.code_ph')}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    size="lg"
                    inputMode="numeric"
                    required
                  />
                  <Button
                    variant="outline"
                    size="lg"
                    onClick={sendCode}
                    loading={sending}
                    disabled={cooldown > 0}
                    type="button"
                  >
                    {cooldown > 0 ? `${cooldown}s` : t('login.send_code')}
                  </Button>
                </div>
              </div>
              <Button size="lg" block loading={loading} type="submit" trailing={<ArrowRight size={16} />}>
                {t('login.submit_otp')}
              </Button>
            </form>
          )}
          {registrationEnabled ? (
            <p className={styles.footer}>
              {t('login.no_account')}{' '}
              <Link href="/register" className={styles.link}>
                {t('login.register')}
              </Link>
            </p>
          ) : (
            <p className={styles.footer}>{t('login.registration_closed')}</p>
          )}
        </div>
      </section>
    </div>
  )
}
