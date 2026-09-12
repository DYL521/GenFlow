'use client'
import { useEffect, useMemo, useState } from 'react'
import useSWR from 'swr'
import { Plus } from 'lucide-react'
import { Button } from '@/components/primitives/Button'
import { EmptyState } from '@/components/primitives/EmptyState'
import { Tabs } from '@/components/primitives/Tabs'
import { Spinner } from '@/components/primitives/Spinner'
import { Modal } from '@/components/primitives/Modal'
import { AttentionCard } from '@/components/business/AttentionCard'
import { ProjectCard } from '@/components/business/ProjectCard'
import { RunningCard } from '@/components/business/RunningCard'
import { useLang, useT } from '@/lib/i18n'
import { toastBus } from '@/lib/toast-bus'
import { listProjects, deleteProject, apiErrorMessage, type Project } from '@/lib/api'
import type { AttentionItem } from '@/lib/mock/bench'
import styles from './styles.module.css'

function getGreetingKey(): string {
  const h = new Date().getHours()
  if (h < 12) return 'home.greeting.am'
  if (h < 18) return 'home.greeting.pm'
  return 'home.greeting.eve'
}

type Filter = 'all' | 'running' | 'completed' | 'failed' | 'idle' | 'awaiting_review'
const FILTERS: Filter[] = ['all', 'running', 'completed', 'failed', 'idle', 'awaiting_review']

export default function BenchPage() {
  const t = useT()
  const { lang } = useLang()
  const { data: projects = [], isLoading, error, mutate } = useSWR<Project[]>('/projects', listProjects, {
    revalidateOnFocus: true, refreshInterval: 8000,
  })
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [pendingDelete, setPendingDelete] = useState<Project | null>(null)
  const [deleting, setDeleting] = useState(false)

  const confirmDelete = async () => {
    if (!pendingDelete || deleting) return
    const target = pendingDelete
    setDeleting(true)
    try {
      await deleteProject(target.id)
      await mutate((prev) => (prev ?? []).filter((p) => p.id !== target.id), { revalidate: false })
      toastBus.emit({ type: 'success', message: lang === 'zh' ? '项目已删除' : 'Project deleted' })
      setPendingDelete(null)
    } catch (e) {
      toastBus.emit({ type: 'error', message: apiErrorMessage(e, lang === 'zh' ? '删除失败' : 'Delete failed') })
    } finally {
      setDeleting(false)
    }
  }
  useEffect(() => {
    const sync = () => {
      const value = new URLSearchParams(window.location.search).get('status') as Filter
      setFilter(FILTERS.includes(value) ? value : 'all')
    }
    sync(); window.addEventListener('popstate', sync)
    return () => window.removeEventListener('popstate', sync)
  }, [])
  const changeFilter = (value: Filter) => {
    setFilter(value)
    window.history.replaceState(null, '', value === 'all' ? '/bench' : '/bench?status=' + value)
  }

  const running = useMemo(() => projects.filter((p) => p.display_status === 'running'), [projects])
  const done = useMemo(() => projects.filter((p) => p.display_status === 'completed'), [projects])
  const failed = useMemo(() => projects.filter((p) => p.display_status === 'failed'), [projects])

  // Action-required cards derived from real project status.
  const attention = useMemo<AttentionItem[]>(() => {
    const items: AttentionItem[] = []
    projects
      .filter((p) => p.display_status === 'awaiting_review' || p.awaiting_annotation_review)
      .forEach((p) => items.push({
        id: `rev_${p.id}`,
        kind: 'review',
        title: { zh: '等待人工注释审核', en: 'Awaiting annotation review' },
        subtitle: { zh: `${p.name} · Step 06 已完成，等待你确认细胞类型`, en: `${p.name} · Step 06 done — confirm cell types` },
        cta: { zh: '开始审核', en: 'Start review' },
        href: `/projects/${p.id}/annotation`,
      }))
    failed.forEach((p) => items.push({
      id: `fail_${p.id}`,
      kind: 'failed',
      title: { zh: '运行失败 — 需修复', en: 'Run failed — needs fix' },
      subtitle: { zh: `${p.name} · 查看错误并从失败步重跑`, en: `${p.name} · inspect error and retry from the failed step` },
      cta: { zh: '查看错误', en: 'Inspect error' },
      href: `/projects/${p.id}/progress`,
    }))
    return items
  }, [projects, failed])

  const filtered = useMemo(() => projects.filter(p =>
    (filter === 'all' || p.display_status === filter || (filter === 'awaiting_review' && p.awaiting_annotation_review)) &&
    (p.name + ' ' + p.description).toLowerCase().includes(query.toLowerCase())
  ), [projects, filter, query])

  const counts = {
    all: projects.length,
    running: running.length,
    completed: done.length,
    failed: failed.length,
  }

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <div>
          <div className={styles.eyebrow}>★ Lab notebook · 实验台</div>
          <h1 className={`t-display ${styles.title}`}>
            {t(getGreetingKey())}
            <span className={`t-accent ${styles.accentName}`}>{lang === 'zh' ? '研究员' : 'researcher'}</span>
          </h1>
          <p className={styles.sub}>{t('home.sub', { running: running.length, done: done.length })}</p>
        </div>
        <Button href="/new" leading={<Plus size={16} />} size="lg">
          {t('home.new_run')}
        </Button>
      </header>

      {attention.length > 0 && (
        <section className={styles.section}>
          <div className={styles.attentionHead}>
            <span className={styles.attentionTitle}>{t('home.section.attention')}</span>
            <span className={styles.attentionBadge}>{attention.length}</span>
          </div>
          <div className={styles.attentionGrid}>
            {attention.map((a) => (
              <AttentionCard key={a.id} item={a} />
            ))}
          </div>
        </section>
      )}

      {running.length > 0 && (
        <section className={styles.section}>
          <div className={styles.runHead}>
            <span className={styles.eyebrow}>{t('home.section.running')}</span>
            <span className={styles.pulseDot} />
            <span className={styles.runCount}>
              {running.length} {lang === 'zh' ? '运行中' : 'in flight'}
            </span>
          </div>
          <div className={styles.runList}>
            {running.map((p) => (
              <RunningCard key={p.id} project={p} />
            ))}
          </div>
        </section>
      )}

      <section className={styles.section}>
        <div className={styles.sectionHead}>
          <h2 className={styles.sectionTitle}>{t('home.section.recent')}</h2>
          <Tabs
            value={filter}
            onChange={(v) => changeFilter(v as Filter)}
            variant="pills"
            items={[
              { value: 'idle', label: lang === 'zh' ? '草稿' : 'Drafts' },
              { value: 'awaiting_review', label: lang === 'zh' ? '待审核' : 'Needs review' },
              { value: 'all', label: `${t('home.filter.all')} ${counts.all}` },
              { value: 'running', label: `${t('home.filter.running')} ${counts.running}` },
              { value: 'completed', label: `${t('home.filter.done')} ${counts.completed}` },
              { value: 'failed', label: `${t('home.filter.failed')} ${counts.failed}` },
            ]}
          />
        </div>
        <label>{lang === 'zh' ? '搜索项目' : 'Search projects'} <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder={lang === 'zh' ? '项目名称或描述' : 'Name or description'} /></label>
        {error ? <div role="alert"><p>{lang === 'zh' ? '项目加载失败，请重试。' : 'Projects could not be loaded.'}</p><Button onClick={() => void mutate()}>{lang === 'zh' ? '重试' : 'Retry'}</Button></div> : isLoading ? (
          <div style={{ display: 'grid', placeItems: 'center', padding: 40 }}>
            <Spinner size={24} />
          </div>
        ) : filtered.length === 0 ? (
          <EmptyState
            title={projects.length ? (lang === 'zh' ? '没有符合条件的项目' : 'No matching projects') : t('home.empty')}
            action={projects.length ? <Button onClick={() => { changeFilter('all'); setQuery('') }}>{lang === 'zh' ? '清除筛选' : 'Clear filters'}</Button> : <Button href="/new">{t('home.empty_cta')}</Button>}
          />
        ) : (
          <div className={styles.grid}>
            {filtered.map((p) => (
              <ProjectCard key={p.id} project={p} onRequestDelete={setPendingDelete} />
            ))}
          </div>
        )}
      </section>

      <Modal
        open={!!pendingDelete}
        onClose={() => { if (!deleting) setPendingDelete(null) }}
        title={lang === 'zh' ? '删除项目？' : 'Delete project?'}
        footer={<Button variant="danger" loading={deleting} onClick={confirmDelete}>{lang === 'zh' ? '确认删除' : 'Delete'}</Button>}
      >
        <p>{lang === 'zh'
          ? `将永久删除「${pendingDelete?.name ?? ''}」及其所有上传数据、运行记录与结果，此操作无法撤销。`
          : `This permanently removes “${pendingDelete?.name ?? ''}” with all uploaded data, run history, and results. This cannot be undone.`}</p>
      </Modal>
    </div>
  )
}
