'use client'
import { useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Activity, ClipboardCheck, FileText, FlaskConical, Menu, Plus } from 'lucide-react'
import { Logo } from '@/components/brand/Logo'
import { ThemeToggle } from '@/components/nav/ThemeToggle'
import { LangToggle } from '@/components/nav/LangToggle'
import { UserMenu } from '@/components/nav/UserMenu'
import { useLang } from '@/lib/i18n'
import styles from './styles.module.css'

const ITEMS = [
  { href: '/bench', key: '实验台', en: 'Bench', icon: FlaskConical },
  { href: '/new', key: '新建分析', en: 'New analysis', icon: Plus },
  { href: '/projects', key: '运行中', en: 'Runs', icon: Activity },
  { href: '/annotation', key: '注释审核', en: 'Review', icon: ClipboardCheck },
  { href: '/profile', key: '账号', en: 'Account', icon: FileText },
]

export function TopNav() {
  const pathname = usePathname()
  const { lang } = useLang()
  const [mobileOpen, setMobileOpen] = useState(false)

  const isActive = (href: string) => {
    if (href === '/projects') return pathname.includes('/progress')
    if (href === '/annotation') return pathname.includes('/annotation')
    return pathname === href || pathname.startsWith(href + '/')
  }

  return (
    <header className={styles.bar}>
      <div className={styles.left}>
        <Link href="/bench" aria-label="GenFlow home">
          <Logo size={22} />
        </Link>
        <nav className={styles.links}>
          {ITEMS.map((it) => {
            const Icon = it.icon
            const href = it.href === '/projects' ? '/bench?status=running' : it.href === '/annotation' ? '/bench?status=awaiting_review' : it.href
            return (
            <a
              key={it.href}
              href={href}
              className={`${styles.link} ${isActive(it.href) ? styles.active : ''}`}
            >
              <Icon size={14} />
              <span>{lang === 'zh' ? it.key : it.en}</span>
            </a>
            )
          })}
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
        {ITEMS.map((it) => {
          const Icon = it.icon
          const href = it.href === '/projects' || it.href === '/annotation' ? '/bench' : it.href
          return (
          <a
            key={it.href}
            href={href}
            className={`${styles.link} ${isActive(it.href) ? styles.active : ''}`}
            onClick={() => setMobileOpen(false)}
          >
            <Icon size={14} />
            <span>{lang === 'zh' ? it.key : it.en}</span>
          </a>
          )
        })}
      </div>
    </header>
  )
}
