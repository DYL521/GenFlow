import { useEffect, useRef, useState } from 'react'
import { PanelLeftClose, PanelLeftOpen, Search, X } from 'lucide-react'
import { matchesChapter } from './report-format'
import styles from './styles.module.css'

type Chapter = { id: string; label: string; num: string; depth?: 1 | 2 }

export function DesktopContents({ items, active, title, zh, collapsed, toggle }: {
  items: Chapter[]; active: string; title: string; zh: boolean; collapsed: boolean; toggle: () => void
}) {
  const [query, setQuery] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [missing, setMissing] = useState<Set<string>>(new Set())
  useEffect(() => {
    const article = list.current?.closest('aside')?.nextElementSibling
    if (!article) return
    const refresh = () => {
      const absent = items.filter(item => !document.getElementById(item.id)).map(item => item.id)
      setMissing(prev => prev.size === absent.length && absent.every(id => prev.has(id)) ? prev : new Set(absent))
    }
    refresh()
    // Ignore changes inside table cells and lazy image placeholders.
    const observer = new MutationObserver(records => {
      if (records.some(record => [...record.addedNodes, ...record.removedNodes].some(node =>
        node instanceof HTMLElement && (node.id || node.querySelector('[id]'))))) refresh()
    })
    observer.observe(article, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [items])

  useEffect(() => {
    const panel = list.current
    if (!panel || collapsed || query.trim() || !panel.clientHeight) return
    const link = panel.querySelector<HTMLElement>('[aria-current="location"]')
    if (!link) return
    const top = link.offsetTop - panel.scrollTop
    if (top < 0 || top + link.offsetHeight > panel.clientHeight) {
      panel.scrollTop = link.offsetTop - panel.clientHeight / 3
    }
  }, [active, collapsed, query, missing])

  const chapters = items.filter(item => !missing.has(item.id))
  const hasMatch = chapters.some(item => matchesChapter(item, query))
  const label = collapsed ? (zh ? '展开目录' : 'Show contents') : (zh ? '收起目录' : 'Hide contents')
  const clear = () => { setQuery(''); input.current?.focus() }
  return (
    <aside className={styles.toc} aria-label={zh ? '报告目录' : 'Report contents'}>
      <div className={styles.tocHead}>
        <span>{title}</span>
        <button type="button" data-toc-ui aria-label={label} title={label} aria-expanded={!collapsed}
          aria-controls="report-chapters" onClick={toggle}>
          {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
        </button>
      </div>
      <div className={styles.tocSearch} data-toc-ui>
        <Search size={15} />
        <input ref={input} value={query} onChange={e => setQuery(e.target.value)}
          aria-label={zh ? '搜索章节' : 'Search chapters'} placeholder={zh ? '搜索章节或编号' : 'Find chapter'}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Escape') clear()
            if (e.key === 'Enter' && hasMatch) list.current?.querySelector<HTMLAnchorElement>('a:not([hidden])')?.click()
          }} />
        {query && <button type="button" onClick={clear} aria-label={zh ? '清空搜索' : 'Clear search'}><X size={14} /></button>}
      </div>
      <div id="report-chapters" className={styles.tocList} ref={list}>
        {chapters.map(item => (
          <a key={item.id} href={'#' + item.id} hidden={!matchesChapter(item, query)}
            onClick={() => setQuery('')}
            aria-current={active === item.id ? 'location' : undefined}
            className={`${styles.tocLink} ${item.depth === 2 ? styles.tocSubLink : ''} ${active === item.id ? styles.active : ''}`}>
            <span className={styles.tocNum}>{item.num}</span>{item.label}
          </a>
        ))}
        {!hasMatch && <p data-toc-ui role="status">{zh ? '没有匹配章节' : 'No chapters found'}</p>}
      </div>
    </aside>
  )
}
