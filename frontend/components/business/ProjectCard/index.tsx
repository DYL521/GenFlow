'use client'
import Link from 'next/link'
import { AlertTriangle, Clock, ArrowUpRight } from 'lucide-react'
import { Pill, type PillTone } from '@/components/primitives/Pill'
import { MiniUmap, hashSeed } from '@/components/business/figures/MiniUmap'
import { useLang, useT } from '@/lib/i18n'
import type { Project } from '@/lib/api'
import styles from './styles.module.css'

const STATUS_TONE: Record<Project['display_status'], PillTone> = {
  idle: 'neutral',
  running: 'coral',
  completed: 'jade',
  failed: 'rose',
  stale: 'amber',
  partial: 'indigo',
  awaiting_review: 'amber',
}

const STATUS_KEY: Record<Project['display_status'], string> = {
  idle: 'status.idle',
  running: 'status.running',
  completed: 'status.completed',
  failed: 'status.failed',
  stale: 'status.stale',
  partial: 'status.partial',
  awaiting_review: 'status.awaiting_review',
}

export function groupComparison(project: Project) {
  const g = project.grouping
  if (!g || !g.samples?.length) return null
  const count = (name: string | null) => (name ? g.samples.filter((s) => s.group === name).length : 0)
  let a = g.control_group
  let b = g.disease_group
  if (!a || !b) {
    const names = g.groups?.map((x) => x.name) ?? []
    a = a ?? names[0] ?? null
    b = b ?? names[1] ?? null
  }
  if (!a && !b) return null
  return { a, an: count(a), b, bn: count(b) }
}

export function ProjectCard({ project }: { project: Project }) {
  const t = useT()
  const { lang } = useLang()
  const status = project.display_status
  const href =
    status === 'completed' ? `/projects/${project.id}/result`
    : status === 'idle' ? `/new?project=${project.id}`
    : `/projects/${project.id}/progress`

  const updated = new Date(project.updated_at).toLocaleDateString()
  const sampleCount = project.grouping?.samples?.length ?? 0
  const seed = hashSeed(project.id)
  const cmp = groupComparison(project)
  // Any state where at least one step has run produces enough signal to
  // sketch a MiniUmap — empty Clock placeholder should only appear when
  // truly nothing has happened. `idle` is the only such state. `failed`
  // gets a special error icon, otherwise the MiniUmap proxies progress.
  const hasViz = status !== 'idle' && status !== 'failed'

  return (
    <Link href={href} className={styles.card}>
      <div className={styles.preview}>
        {hasViz ? (
          <MiniUmap seed={seed} clusters={Math.min(8, Math.max(4, project.steps_done))} dotCount={140} />
        ) : status === 'failed' ? (
          <div className={styles.previewEmpty} style={{ color: 'var(--error)' }}>
            <AlertTriangle size={26} />
          </div>
        ) : (
          <div className={styles.previewEmpty}>
            <Clock size={20} />
            <span>{t('status.idle')}</span>
          </div>
        )}
        <div className={styles.pillOverlay}>
          <Pill tone={STATUS_TONE[status]} dot>
            {t(STATUS_KEY[status])}
          </Pill>
        </div>
        <div className={styles.codeOverlay}>{project.id.slice(0, 8)}</div>
      </div>

      <div className={styles.body}>
        <h3 className={styles.title}>{project.name}</h3>
        {cmp ? (
          <div className={styles.groups}>
            <span><span style={{ color: 'var(--stain-jade-2)' }}>● {cmp.a}</span>×{cmp.an}</span>
            <span className={styles.vs}>vs</span>
            <span><span style={{ color: 'var(--stain-amber)' }}>● {cmp.b}</span>×{cmp.bn}</span>
          </div>
        ) : project.description ? (
          <p className={styles.desc}>{project.description}</p>
        ) : null}

        <div className={styles.metrics}>
          <div className={styles.metric}>
            <span className={styles.metricVal}>{sampleCount}</span>
            <span className={styles.metricLabel}>{t('home.metric.samples')}</span>
          </div>
          <div className={styles.metric}>
            <span className={styles.metricVal}>{project.steps_done}/{project.steps_total}</span>
            <span className={styles.metricLabel}>{lang === 'zh' ? '步骤' : 'steps'}</span>
          </div>
        </div>

        <div className={styles.foot}>
          <span>{updated}</span>
          <ArrowUpRight size={16} />
        </div>
      </div>
    </Link>
  )
}
