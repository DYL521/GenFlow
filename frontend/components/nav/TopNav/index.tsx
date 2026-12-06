'use client'
import { useState } from 'react'
import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import { Activity, ArrowUpRight, BookOpen, ChevronRight, ClipboardCheck, Dna, FileChartColumn, FolderKanban, Menu, Plus, Settings2, X } from 'lucide-react'
import { ThemeToggle } from '@/components/nav/ThemeToggle'
import { LangToggle } from '@/components/nav/LangToggle'
import { UserMenu } from '@/components/nav/UserMenu'
import { useLang } from '@/lib/i18n'
import styles from './styles.module.css'

const ITEMS = [
  { id: 'bench', href: '/bench', zh: '研究项目', en: 'Projects', icon: FolderKanban },
  { id: 'runs', href: '/bench?status=running', zh: '运行任务', en: 'Analysis runs', icon: Activity },
  { id: 'review', href: '/bench?status=awaiting_review', zh: '注释审核', en: 'Annotation review', icon: ClipboardCheck },
  { id: 'results', href: '/bench?status=completed', zh: '结果与报告', en: 'Results & reports', icon: FileChartColumn },
]
export function TopNav() {
  const pathname = usePathname()
  const status = useSearchParams().get('status')
  const { lang } = useLang()
  const [mobileOpen, setMobileOpen] = useState(false)
  const zh = lang === 'zh'
  const isActive = (id: string) => {
    if (id === 'runs') return (pathname === '/bench' && status === 'running') || pathname.includes('/progress')
    if (id === 'review') return (pathname === '/bench' && status === 'awaiting_review') || /\/(annotation|markers)$/.test(pathname)
    if (id === 'results') return (pathname === '/bench' && status === 'completed') || pathname.includes('/result')
    return pathname === '/bench' && !['running', 'awaiting_review', 'completed'].includes(status ?? '')
  }
  const current = pathname.startsWith('/new') ? (zh ? '新建分析' : 'New analysis')
    : pathname === '/guide' ? (zh ? '分析指南' : 'Analysis guide')
    : pathname === '/profile' ? (zh ? '账号设置' : 'Account settings')
    : pathname.endsWith('/markers') ? (zh ? 'Marker 配置' : 'Marker configuration')
    : ITEMS.find(item => isActive(item.id))?.[zh ? 'zh' : 'en'] ?? (zh ? '项目工作区' : 'Project workspace')
  return (
    <>
      <a className={styles.skip} href="#workspace-main">{zh ? '跳至主内容' : 'Skip to content'}</a>
      <aside id="workspace-navigation" className={`${styles.sidebar} ${mobileOpen ? styles.open : ''}`}>
        <Link href="/bench" className={styles.brand} onClick={() => setMobileOpen(false)}>
          <span className={styles.brandMark}><Dna size={24} /></span><span>GenFlow<small>SINGLE-CELL ANALYTICS</small></span>
        </Link>
        <div className={styles.workspaceLabel}><span className={styles.workspaceIcon}>G</span><div>{zh ? '科研工作空间' : 'Research workspace'}<small>scRNA-seq</small></div></div>
        <Link href="/new" className={styles.create} onClick={() => setMobileOpen(false)}><Plus size={16} />{zh ? '新建分析' : 'New analysis'}</Link>
        <div className={styles.sectionLabel}>{zh ? '工作空间' : 'WORKSPACE'}</div>
        <nav aria-label={zh ? '主导航' : 'Main navigation'} className={styles.links}>
          {ITEMS.map(item => <Link key={item.id} href={item.href} className={`${styles.link} ${isActive(item.id) ? styles.active : ''}`} aria-current={isActive(item.id) ? 'page' : undefined} onClick={() => setMobileOpen(false)}><item.icon size={17} /><span>{item[zh ? 'zh' : 'en']}</span></Link>)}
        </nav>
        <div className={styles.sectionLabel}>{zh ? '资源与设置' : 'RESOURCES'}</div>
        <nav aria-label={zh ? '资源导航' : 'Resources'} className={styles.links}>
          <Link href="/guide" aria-current={pathname === '/guide' ? 'page' : undefined} className={`${styles.link} ${pathname === '/guide' ? styles.active : ''}`} onClick={() => setMobileOpen(false)}><BookOpen size={17} />{zh ? '分析指南' : 'Analysis guide'}</Link>
          <Link href="/profile" aria-current={pathname === '/profile' ? 'page' : undefined} className={`${styles.link} ${pathname === '/profile' ? styles.active : ''}`} onClick={() => setMobileOpen(false)}><Settings2 size={17} />{zh ? '账号设置' : 'Account settings'}</Link>
        </nav>
        <div className={styles.sidebarBottom}>
          <div className={styles.help}><BookOpen size={19} /><strong>{zh ? '从数据到生物学发现' : 'From data to discovery'}</strong><p>{zh ? '了解数据准备、分析流程与结果解读。' : 'Prepare your data and understand each analysis stage.'}</p><Link href="/guide" onClick={() => setMobileOpen(false)}>{zh ? '查看分析指南' : 'Explore the guide'}<ArrowUpRight size={14} /></Link></div>
          <div className={styles.edition}>GenFlow <span>Research Edition</span></div>
        </div>
      </aside>
      {mobileOpen && <button className={styles.backdrop} aria-label={zh ? '关闭导航' : 'Close navigation'} onClick={() => setMobileOpen(false)} />}
      <header className={styles.bar}>
        <button className={styles.hamburger} type="button" aria-label={zh ? '切换导航' : 'Toggle navigation'} aria-controls="workspace-navigation" aria-expanded={mobileOpen} onClick={() => setMobileOpen(open => !open)} onKeyDown={event => { if (event.key === 'Escape') setMobileOpen(false) }}>{mobileOpen ? <X size={20} /> : <Menu size={20} />}</button>
        <div className={styles.breadcrumb}><span>Workspace</span><ChevronRight size={14} /><strong>{current}</strong></div>
        <div className={styles.right}><LangToggle /><ThemeToggle /><span className={styles.divider} /><UserMenu /></div>
      </header>
    </>
  )
}
