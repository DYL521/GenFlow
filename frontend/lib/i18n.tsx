'use client'
import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { STRINGS, type Lang } from './i18n-strings'

interface Ctx {
  lang: Lang
  setLang: (l: Lang) => void
}

const LangCtx = createContext<Ctx>({ lang: 'zh', setLang: () => {} })

export function LangProvider({ children }: { children: React.ReactNode }) {
  const [lang, _setLang] = useState<Lang>('zh')

  useEffect(() => {
    const stored = localStorage.getItem('gf.lang') as Lang | null
    if (stored === 'en' || stored === 'zh') {
      _setLang(stored)
    } else if (navigator.language && !navigator.language.startsWith('zh')) {
      _setLang('en')
    }
  }, [])

  useEffect(() => {
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en'
  }, [lang])

  const setLang = (l: Lang) => {
    _setLang(l)
    localStorage.setItem('gf.lang', l)
  }

  return <LangCtx.Provider value={{ lang, setLang }}>{children}</LangCtx.Provider>
}

export const useLang = () => useContext(LangCtx)

export function useT() {
  const { lang } = useLang()
  return useCallback(
    (key: string, vars?: Record<string, string | number>) => {
      const entry = STRINGS[key]
      if (!entry) return key
      let s = entry[lang] ?? entry.zh ?? key
      if (vars) for (const [k, v] of Object.entries(vars)) s = s.replace(`{${k}}`, String(v))
      return s
    },
    [lang]
  )
}

export type { Lang }
