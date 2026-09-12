'use client'
import { useState } from 'react'
import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import { Activity, ClipboardCheck, FileText, FlaskConical, Menu, Plus } from 'lucide-react'
import { Logo } from '@/components/brand/Logo'
import { ThemeToggle } from '@/components/nav/ThemeToggle'
import { LangToggle } from '@/components/nav/LangToggle'
import { UserMenu } from '@/components/nav/UserMenu'
import { useLang } from '@/lib/i18n'
import styles from './styles.module.css'

// `id` is the logical destination; `href` is where it actually links (Runs and
// Review are filtered Bench views, not standalone pages — the same href is used
// on desktop and mobile so the filter is never dropped).
const ITEMS = [
  { id: 'bench', href: '/bench', key: '实验台', en: 'Bench', icon: FlaskConical },
  { id: 'new', href: '/new', key: '新建分析', en: 'New analysis', icon: Plus },
  { id: 'runs', href: '/bench?status=running', key: '运行中', en: 'Runs', icon: Activity },
  { id: 'review', href: '/bench?status=awaiting_review', key: '注释审核', en: 'Review', icon: ClipboardCheck },
  { id: 'profile', href: '/profile', key: '账号', en: 'Account', icon: FileText },
]

export function TopNav() {
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const status = searchParams.get('status')
  const { lang } = useLang()
  const [mobileOpen, setMobileOpen] = useState(false)

  const onBench = pathname === '/bench'
  const isActive = (id: string) => {
    switch (id) {
      case 'runs': return (onBench && status === 'running') || pathname.includes('/progress')
      case 'review': return (onBench && status === 'awaiting_review') || pathname.includes('/annotation')
      case 'bench': return onBench && !status
      default: {
        const href = ITEMS.find((i) => i.id === id)!.href
        return pathname === href || pathname.startsWith(href + '/')
      }
    }
  }

  const renderLink = (it: (typeof ITEMS)[number], onClick?: () => void) => {
    const Icon = it.icon
    return (
      <a
        key={it.id}
        href={it.href}
        className={`${styles.link} ${isActive(it.id) ? styles.active : ''}`}
        onClick={onClick}
      >
        <Icon size={14} />
        <span>{lang === 'zh' ? it.key : it.en}</span>
      </a>
    )
  }

  return (
    <header className={styles.bar}>
      <div className={styles.left}>
        <Link href="/bench" aria-label="GenFlow home">
          <Logo size={22} />
        </Link>
        <nav className={styles.links}>
          {ITEMS.map((it) => renderLink(it))}
        </nav>
      </div>
      <div className={styles.spacer} />
      <div className={styles.right}>
        <LangToggle />
        <ThemeToggle />
        <UserMenu />
        <button
          type="button"
          className={styles.hamburger}
          onClick={() => setMobileOpen((o) => !o)}
          aria-label="menu"
          aria-expanded={mobileOpen}
        >
          <Menu size={18} />
        </button>
      </div>
      <div className={`${styles.mobileMenu} ${mobileOpen ? styles.open : ''}`}>
        {ITEMS.map((it) => renderLink(it, () => setMobileOpen(false)))}
      </div>
    </header>
  )
}
