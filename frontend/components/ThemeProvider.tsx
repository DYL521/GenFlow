'use client'
import { createContext, useContext, useEffect, useState, ReactNode } from 'react'
import { ConfigProvider, theme as antTheme } from 'antd'

type ThemeMode = 'dark' | 'light' | 'system'

interface ThemeCtx {
  mode: ThemeMode
  setMode: (m: ThemeMode) => void
  resolved: 'dark' | 'light'
}

const Ctx = createContext<ThemeCtx>({ mode: 'dark', setMode: () => {}, resolved: 'dark' })

export const useTheme = () => useContext(Ctx)

export default function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>('dark')
  const [systemDark, setSystemDark] = useState(true)

  // Load persisted preference
  useEffect(() => {
    const saved = localStorage.getItem('theme') as ThemeMode | null
    if (saved) setModeState(saved)
  }, [])

  // Track system preference
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    setSystemDark(mq.matches)
    const handler = (e: MediaQueryListEvent) => setSystemDark(e.matches)
    mq.addEventListener('change', handler)
    return () => mq.removeEventListener('change', handler)
  }, [])

  const resolved: 'dark' | 'light' = mode === 'system' ? (systemDark ? 'dark' : 'light') : mode

  // Apply CSS vars on <html>
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', resolved)
  }, [resolved])

  const setMode = (m: ThemeMode) => {
    setModeState(m)
    localStorage.setItem('theme', m)
  }

  const antAlgorithm = resolved === 'dark' ? antTheme.darkAlgorithm : antTheme.defaultAlgorithm

  return (
    <Ctx.Provider value={{ mode, setMode, resolved }}>
      <ConfigProvider
        theme={{
          algorithm: antAlgorithm,
          token: {
            colorPrimary: '#00cfaa',
            borderRadius: 8,
            fontFamily: "'DM Sans', sans-serif",
          },
        }}
      >
        {children}
      </ConfigProvider>
    </Ctx.Provider>
  )
}
