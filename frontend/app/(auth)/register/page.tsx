'use client'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { Logo } from '@/components/brand/Logo'
import { Button } from '@/components/primitives/Button'
import { Input } from '@/components/primitives/Input'
import { Tabs } from '@/components/primitives/Tabs'
import { LangToggle } from '@/components/nav/LangToggle'
import { ThemeToggle } from '@/components/nav/ThemeToggle'
import { useT } from '@/lib/i18n'
import { authRegister, apiErrorMessage } from '@/lib/api'
import { toastBus } from '@/lib/toast-bus'
import { useAuthConfig } from '@/lib/auth-config'
import styles from './styles.module.css'

export default function RegisterPage() {
  const t = useT()
  const router = useRouter()
  const [tab, setTab] = useState<'phone' | 'email'>('phone')
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [loading, setLoading] = useState(false)
  const { registrationEnabled } = useAuthConfig()

  useEffect(() => {
    if (typeof window !== 'undefined' && localStorage.getItem('token')) router.replace('/bench')
  }, [router])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (password !== confirm) {
      toastBus.emit({ type: 'error', message: t('reg.password_mismatch') })
      return
    }
    setLoading(true)
    try {
      await authRegister({ name, password, ...(tab === 'phone' ? { phone } : { email }) })
      toastBus.emit({ type: 'success', message: t('reg.success') })
      router.push('/login')
    } catch (e) {
      toastBus.emit({ type: 'error', message: apiErrorMessage(e, '注册失败') })
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className={styles.page}>
      <div className={styles.toggles}>
        <LangToggle />
        <ThemeToggle />
      </div>
      <div className={styles.card}>
        <div className={styles.head}>
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 16 }}>
            <Logo size={22} />
          </div>
          <h1 className={styles.title}>{t('reg.title')}</h1>
          <p className={styles.sub}>{t('reg.sub')}</p>
        </div>
        {!registrationEnabled ? (
          <p className={styles.sub} role="status">{t('login.registration_closed')}</p>
        ) : (<>
        <Tabs
          value={tab}
          onChange={(v) => setTab(v as 'phone' | 'email')}
          items={[
            { value: 'phone', label: t('reg.tab_phone') },
            { value: 'email', label: t('reg.tab_email') },
          ]}
        />
        <form className={styles.fields} onSubmit={submit}>
          <Input label={t('reg.name')} value={name} onChange={(e) => setName(e.target.value)} size="lg" required />
          {tab === 'phone' ? (
            <Input
              label={t('login.phone')}
              placeholder={t('login.phone_ph')}
              value={phone}
              onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 11))}
              inputMode="numeric"
              size="lg"
              required
            />
          ) : (
            <Input
              label={t('reg.email')}
              placeholder="you@lab.edu.cn"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              size="lg"
              required
            />
          )}
          <Input
            label={t('login.password')}
            placeholder={t('login.password_ph')}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            size="lg"
            autoComplete="new-password"
            required
          />
          <Input
            label={t('reg.confirm')}
            type="password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            size="lg"
            autoComplete="new-password"
            required
          />
          <Button size="lg" block loading={loading} type="submit">
            {t('reg.submit')}
          </Button>
        </form>
        </>)}
        <p className={styles.footer}>
          {t('reg.has_account')}{' '}
          <Link href="/login" className={styles.link}>
            {t('reg.login')}
          </Link>
        </p>
      </div>
    </div>
  )
}
