'use client'
import Link from 'next/link'
import { ClipboardCheck, AlertTriangle, Activity, ChevronRight } from 'lucide-react'
import { useLang } from '@/lib/i18n'
import type { AttentionItem } from '@/lib/mock/bench'
import styles from './styles.module.css'

const ICONS = {
  review: ClipboardCheck,
  failed: AlertTriangle,
  warning: Activity,
} as const

export function AttentionCard({ item }: { item: AttentionItem }) {
  const { lang } = useLang()
  const Icon = ICONS[item.kind]
  return (
    <Link href={item.href} className={`${styles.card} ${styles[item.kind]}`}>
      <span className={styles.icon}><Icon size={18} /></span>
      <div className={styles.body}>
        <p className={styles.title}>{item.title[lang]}</p>
        <p className={styles.sub}>{item.subtitle[lang]}</p>
      </div>
      <span className={styles.cta}>
        {item.cta[lang]} <ChevronRight size={14} style={{ verticalAlign: 'middle' }} />
      </span>
    </Link>
  )
}
