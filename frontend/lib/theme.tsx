'use client'
import { createContext, useContext, useEffect, useState } from 'react'

export type ThemeMode = 'light' | 'dark' | 'system'
export type Effective = 'light' | 'dark'

interface Ctx {
  mode: ThemeMode
  effective: Effective
  setMode: (m: ThemeMode) => void
}

const ThemeCtx = createContext<Ctx>({ mode: 'system', effective: 'light', setMode: () => {} })

function resolve(mode: ThemeMode): Effective {
  if (typeof window === 'undefined') return 'light'
  if (mode === 'system') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  }
  return mode
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [mode, _setMode] = useState<ThemeMode>('system')
  const [effective, setEffective] = useState<Effective>('light')

  useEffect(() => {
    const stored = (localStorage.getItem('gf.theme') as ThemeMode | null) ?? 'system'
    _setMode(stored)
    setEffective(resolve(stored))
  }, [])

  useEffect(() => {
    document.documentElement.dataset.theme = effective
  }, [effective])

  useEffect(() => {
    if (mode !== 'system') return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => setEffective(resolve('system'))
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [mode])

  const setMode = (m: ThemeMode) => {
    _setMode(m)
    localStorage.setItem('gf.theme', m)
    setEffective(resolve(m))
  }

  return <ThemeCtx.Provider value={{ mode, effective, setMode }}>{children}</ThemeCtx.Provider>
}

export const useTheme = () => useContext(ThemeCtx)
