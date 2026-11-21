'use client'
import { Sun, Moon, Monitor } from 'lucide-react'
import { useTheme, type ThemeMode } from '@/lib/theme'
import styles from './styles.module.css'

const ORDER: ThemeMode[] = ['light', 'dark', 'system']

export function ThemeToggle() {
  const { mode, setMode } = useTheme()
  const next = () => setMode(ORDER[(ORDER.indexOf(mode) + 1) % ORDER.length])
  const Icon = mode === 'light' ? Sun : mode === 'dark' ? Moon : Monitor
  return (
    <button type="button" className={styles.btn} onClick={next} aria-label={`theme: ${mode}`} title={`theme: ${mode}`}>
      <Icon size={16} />
    </button>
  )
}
