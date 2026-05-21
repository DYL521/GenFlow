'use client'
import Link from 'next/link'
import { Pill, type PillTone } from '@/components/primitives/Pill'
import { useT } from '@/lib/i18n'
import type { Project } from '@/lib/api'
import styles from './styles.module.css'

const STATUS_TONE: Record<Project['display_status'], PillTone> = {
  idle: 'neutral',
  running: 'coral',
  completed: 'jade',
  failed: 'rose',
  stale: 'amber',
  partial: 'indigo',
}

const STATUS_KEY: Record<Project['display_status'], string> = {
  idle: 'status.idle',
  running: 'status.running',
  completed: 'status.completed',
  failed: 'status.failed',
  stale: 'status.partial',
  partial: 'status.partial',
}

export function ProjectCard({ project }: { project: Project }) {
  const t = useT()
  const href =
    project.display_status === 'running'
      ? `/projects/${project.id}/progress`
      : project.display_status === 'completed'
      ? `/projects/${project.id}/result`
      : `/projects/${project.id}/progress`

  const updated = new Date(project.updated_at).toLocaleDateString()
  const sampleCount = project.grouping?.samples?.length ?? 0
  const stepsDone = project.steps_done
  const stepsTotal = project.steps_total

  return (
    <Link href={href} className={styles.card}>
      <div className={styles.thumb} aria-hidden />
      <div className={styles.header}>
        <h3 className={styles.title}>{project.name}</h3>
        <Pill tone={STATUS_TONE[project.display_status]} soft dot>
          {t(STATUS_KEY[project.display_status])}
        </Pill>
      </div>
      {project.description && <p className={styles.desc}>{project.description}</p>}
      <div className={styles.metrics}>
        <div className={styles.metric}>
          <span className={styles.metricVal}>{sampleCount}</span>
          <span className={styles.metricLabel}>{t('home.metric.samples')}</span>
        </div>
        <div className={styles.metric}>
          <span className={styles.metricVal}>{stepsDone}/{stepsTotal}</span>
          <span className={styles.metricLabel}>steps</span>
        </div>
      </div>
      <div className={styles.foot}>
        <span>{project.id.slice(0, 8)}</span>
        <span>{updated}</span>
      </div>
    </Link>
  )
}
