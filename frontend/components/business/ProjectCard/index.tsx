'use client'
import Link from 'next/link'
import { AlertTriangle, Clock, ArrowUpRight, MoreVertical, Trash2, Workflow } from 'lucide-react'
import { Pill, type PillTone } from '@/components/primitives/Pill'
import { DropdownMenu } from '@/components/primitives/DropdownMenu'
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

export function ProjectCard({ project, onRequestDelete }: { project: Project; onRequestDelete?: (project: Project) => void }) {
  const t = useT()
  const { lang } = useLang()
  const status = project.display_status
  const href =
    status === 'completed' ? `/projects/${project.id}/result`
    : status === 'awaiting_review' ? `/projects/${project.id}/annotation`
    : status === 'idle' ? `/new?project=${project.id}`
    : `/projects/${project.id}/progress`
  // Completed projects otherwise only reach /result, with no path back to the
  // pipeline view where single-step re-runs live.
  const showPipelineLink = status === 'completed' || status === 'failed' || status === 'partial' || status === 'stale'

  const updated = new Date(project.updated_at).toLocaleDateString()
  const sampleCount = project.grouping?.samples?.length ?? 0
  const cmp = groupComparison(project)

  return (
    <div className={styles.wrap}>
    {onRequestDelete && (
      <div className={styles.menu}>
        <DropdownMenu
          trigger={<span className={styles.menuBtn} aria-label={lang === 'zh' ? '项目操作' : 'Project actions'}><MoreVertical size={16} /></span>}
          items={[
            ...(showPipelineLink ? [{ key: 'pipeline', label: (<span className={styles.menuItem}><Workflow size={14} /> {lang === 'zh' ? '流程 / 重新运行' : 'Pipeline / re-run'}</span>), onClick: () => { window.location.href = `/projects/${project.id}/progress` } }] : []),
            { key: 'delete', danger: true, label: (<span className={styles.menuItem}><Trash2 size={14} /> {lang === 'zh' ? '删除项目' : 'Delete project'}</span>), onClick: () => onRequestDelete(project) },
          ]}
        />
      </div>
    )}
    <Link href={href} className={styles.card}>
      <div className={styles.preview}>
        {status === 'failed' ? (
          <div className={styles.previewEmpty} style={{ color: 'var(--error)' }}>
            <AlertTriangle size={26} />
          </div>
        ) : (
          <div className={styles.previewEmpty}>
            <Clock size={20} />
            <span>{t(STATUS_KEY[status])}</span>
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
    </div>
  )
}
