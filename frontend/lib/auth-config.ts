'use client'
import { useEffect, useState } from 'react'
import { getSystemConfig } from './api'

export interface AuthConfig {
  registrationEnabled: boolean
  smsLoginEnabled: boolean
}

// Until the server answers, show only what works on every install: password
// login and the register link (the backend still enforces both switches).
const FALLBACK: AuthConfig = { registrationEnabled: true, smsLoginEnabled: false }

/** Auth features this server has enabled (see backend ALLOW_REGISTRATION / SMS settings). */
export function useAuthConfig(): AuthConfig {
  const [cfg, setCfg] = useState<AuthConfig>(FALLBACK)
  useEffect(() => {
    let alive = true
    getSystemConfig()
      .then((c) => {
        if (!alive) return
        setCfg({
          registrationEnabled: c.registration_enabled !== false,
          smsLoginEnabled: c.sms_login_enabled === true,
        })
      })
      .catch(() => { /* keep fallback */ })
    return () => { alive = false }
  }, [])
  return cfg
}
