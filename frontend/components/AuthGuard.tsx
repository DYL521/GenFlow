'use client'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Spinner } from '@/components/primitives/Spinner'
import { createLocalSession, getSystemConfig } from '@/lib/api'

export function AuthGuard({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false)
  const router = useRouter()

  useEffect(() => {
    let alive = true
    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null
    if (token) {
      setReady(true)
      return
    }
    getSystemConfig()
      .then(async (cfg) => {
        if (!alive) return
        if (cfg.auth_mode === 'local_single_user') {
          const sess = await createLocalSession()
          if (!alive) return
          localStorage.setItem('token', sess.access_token)
          setReady(true)
          return
        }
        router.replace('/login?next=' + encodeURIComponent(window.location.pathname + window.location.search))
      })
      .catch(() => {
        if (alive) {
          router.replace('/login?next=' + encodeURIComponent(window.location.pathname + window.location.search))
        }
      })
    return () => { alive = false }
  }, [router])

  if (!ready) {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center' }}>
        <Spinner size={24} />
      </div>
    )
  }
  return <>{children}</>
}
