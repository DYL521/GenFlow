'use client'
import { useMemo, useState } from 'react'
import useSWR from 'swr'
import { Plus } from 'lucide-react'
import { Button } from '@/components/primitives/Button'
import { EmptyState } from '@/components/primitives/EmptyState'
import { Tabs } from '@/components/primitives/Tabs'
import { Spinner } from '@/components/primitives/Spinner'
import { AttentionCard } from '@/components/business/AttentionCard'
import { ProjectCard } from '@/components/business/ProjectCard'
import { useLang, useT } from '@/lib/i18n'
import { listProjects, type Project } from '@/lib/api'
import { MOCK_ATTENTION } from '@/lib/mock/bench'
import styles from './styles.module.css'

function getGreetingKey(): string {
  const h = new Date().getHours()
  if (h < 12) return 'home.greeting.am'
  if (h < 18) return 'home.greeting.pm'
  return 'home.greeting.eve'
}

type Filter = 'all' | 'running' | 'completed' | 'failed'

export default function BenchPage() {
  const t = useT()
  const { lang } = useLang()
  const { data: projects = [], isLoading } = useSWR<Project[]>('/projects', listProjects, {
    revalidateOnFocus: false,
  })
  const [filter, setFilter] = useState<Filter>('all')

  const running = useMemo(() => projects.filter((p) => p.display_status === 'running'), [projects])
  const done = useMemo(() => projects.filter((p) => p.display_status === 'completed'), [projects])
  const filtered = useMemo(() => {
    if (filter === 'all') return projects
    if (filter === 'running') return running
    if (filter === 'completed') return done
    return projects.filter((p) => p.display_status === 'failed')
  }, [filter, projects, running, done])

  const name = ''
  const greet = t(getGreetingKey()) + (name || (lang === 'zh' ? '研究员' : 'researcher'))

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <div>
          <h1 className={`t-display ${styles.title}`}>{greet}</h1>
          <p className={styles.sub}>{t('home.sub', { running: running.length, done: done.length })}</p>
        </div>
        <Button href="/new" leading={<Plus size={16} />} size="lg">
          {t('home.new_run')}
        </Button>
      </header>

      {MOCK_ATTENTION.length > 0 && (
        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>{t('home.section.attention')}</h2>
          <div className={styles.attentionGrid}>
            {MOCK_ATTENTION.map((a) => (
              <AttentionCard key={a.id} item={a} />
            ))}
          </div>
        </section>
      )}

      {running.length > 0 && (
        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>{t('home.section.running')}</h2>
          <div className={styles.grid}>
            {running.map((p) => (
              <ProjectCard key={p.id} project={p} />
            ))}
          </div>
        </section>
      )}

      <section className={styles.section}>
        <div className={styles.sectionHead}>
          <h2 className={styles.sectionTitle}>{t('home.section.recent')}</h2>
          <Tabs
            value={filter}
            onChange={(v) => setFilter(v as Filter)}
            variant="pills"
            items={[
              { value: 'all', label: t('home.filter.all') },
              { value: 'running', label: t('home.filter.running') },
              { value: 'completed', label: t('home.filter.done') },
              { value: 'failed', label: t('home.filter.failed') },
            ]}
          />
        </div>
        {isLoading ? (
          <div style={{ display: 'grid', placeItems: 'center', padding: 40 }}>
            <Spinner size={24} />
          </div>
        ) : filtered.length === 0 ? (
          <EmptyState
            title={t('home.empty')}
            action={<Button href="/new">{t('home.empty_cta')}</Button>}
          />
        ) : (
          <div className={styles.grid}>
            {filtered.map((p) => (
              <ProjectCard key={p.id} project={p} />
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
