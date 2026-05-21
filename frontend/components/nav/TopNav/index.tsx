'use client'
import { useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Menu } from 'lucide-react'
import { Logo } from '@/components/brand/Logo'
import { ThemeToggle } from '@/components/nav/ThemeToggle'
import { LangToggle } from '@/components/nav/LangToggle'
import { UserMenu } from '@/components/nav/UserMenu'
import { useT } from '@/lib/i18n'
import styles from './styles.module.css'

const ITEMS = [
  { href: '/bench', key: 'nav.home' },
  { href: '/new', key: 'nav.new' },
  { href: '/profile', key: 'nav.account' },
]

export function TopNav() {
  const pathname = usePathname()
  const t = useT()
  const [mobileOpen, setMobileOpen] = useState(false)

  const isActive = (href: string) => pathname === href || pathname.startsWith(href + '/')

  return (
    <header className={styles.bar}>
      <div className={styles.left}>
        <Link href="/bench" aria-label="GenFlow home">
          <Logo size={22} />
        </Link>
        <nav className={styles.links}>
          {ITEMS.map((it) => (
            <Link
              key={it.href}
              href={it.href}
              className={`${styles.link} ${isActive(it.href) ? styles.active : ''}`}
            >
              {t(it.key)}
            </Link>
          ))}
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
        >
          <Menu size={18} />
        </button>
      </div>
      <div className={`${styles.mobileMenu} ${mobileOpen ? styles.open : ''}`}>
        {ITEMS.map((it) => (
          <Link
            key={it.href}
            href={it.href}
            className={`${styles.link} ${isActive(it.href) ? styles.active : ''}`}
            onClick={() => setMobileOpen(false)}
          >
            {t(it.key)}
          </Link>
        ))}
      </div>
    </header>
  )
}
