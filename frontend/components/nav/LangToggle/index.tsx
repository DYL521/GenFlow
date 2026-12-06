'use client'
import { useLang } from '@/lib/i18n'
import styles from './styles.module.css'

export function LangToggle() {
  const { lang, setLang } = useLang()
  return (
    <button
      type="button"
      className={styles.btn}
      onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')}
      aria-label={`language: ${lang}`}
    >
      <span className={lang === 'en' ? styles.active : undefined}>EN</span>
      <span className={styles.sep}>/</span>
      <span className={lang === 'zh' ? styles.active : undefined}>中</span>
    </button>
  )
}
