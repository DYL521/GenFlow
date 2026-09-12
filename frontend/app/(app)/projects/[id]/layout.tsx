'use client'
import Link from 'next/link'
import { useParams, usePathname } from 'next/navigation'
import { ClipboardCheck, FileChartColumn, ListFilter, Workflow } from 'lucide-react'
import { useLang } from '@/lib/i18n'
import styles from './workspace.module.css'

export default function ProjectLayout({ children }: { children: React.ReactNode }) {
  const { id } = useParams<{ id: string }>()
  const pathname = usePathname()
  const { lang } = useLang()
  const tabs = [
    { path: 'progress', zh: '分析流程', en: 'Pipeline', icon: Workflow },
    { path: 'annotation', zh: '注释审核', en: 'Annotation review', icon: ClipboardCheck },
    { path: 'markers', zh: 'Marker 配置', en: 'Marker configuration', icon: ListFilter },
    { path: 'result', zh: '结果与报告', en: 'Results & reports', icon: FileChartColumn },
  ]
  return <><nav className={styles.nav} aria-label={lang === 'zh' ? '项目页面' : 'Project pages'}>{tabs.map(tab => <Link key={tab.path} href={`/projects/${encodeURIComponent(id)}/${tab.path}`} aria-current={pathname.endsWith('/' + tab.path) ? 'page' : undefined}><tab.icon size={15} />{tab[lang]}</Link>)}</nav>{children}</>
}
