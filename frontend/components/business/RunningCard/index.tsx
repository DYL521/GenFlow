'use client'
import Link from 'next/link'
import { Pill } from '@/components/primitives/Pill'
import { Activity } from 'lucide-react'
import { groupComparison } from '@/components/business/ProjectCard'
import { useLang, useT } from '@/lib/i18n'
import type { Project } from '@/lib/api'
import styles from './styles.module.css'

export function RunningCard({ project }: { project: Project }) {
  const t = useT()
  const { lang } = useLang()
  const pct = project.steps_total ? Math.round((project.steps_done / project.steps_total) * 100) : 0
  const cmp = groupComparison(project)
  const activeStep = project.step_cache.find(step => step.status === 'running')

  return (
    <Link href={`/projects/${project.id}/progress`} className={styles.card}>
      <div className={styles.stripe} style={{ background: `linear-gradient(90deg, var(--running) 0%, var(--running) ${pct}%, transparent ${pct}%)` }} />
      <div className={styles.thumb} style={{ display: 'grid', placeItems: 'center', color: 'var(--primary)' }}>
        <Activity size={26} />
      </div>
      <div className={styles.info}>
        <div className={styles.pillRow}>
          <Pill tone="coral" dot>{t('status.running')}</Pill>
          <span className={styles.code}>{project.id.slice(0, 8)}</span>
        </div>
        <div className={styles.name}>{project.name}</div>
        <div className={styles.meta}>
          <span>{activeStep ? (lang === 'zh' ? `第 ${activeStep.step} 步 · ${activeStep.name}` : `Step ${activeStep.step}`) : (lang === 'zh' ? '等待步骤状态' : 'Waiting for step status')}</span>
          {cmp && (
            <>
              <span className={styles.dot}>·</span>
              <span>
                <strong style={{ color: 'var(--stain-jade-2)' }}>{cmp.a}×{cmp.an}</strong>
                {' '}vs{' '}
                <strong style={{ color: 'var(--stain-amber)' }}>{cmp.b}×{cmp.bn}</strong>
              </span>
            </>
          )}
        </div>
      </div>
      <div className={styles.pctBlock}>
        <div className={styles.pct}>{pct}<span className={styles.pctSign}>%</span></div>
        <div className={styles.steps}>{project.steps_done}/{project.steps_total} {lang === 'zh' ? '步' : 'steps'}</div>
      </div>
    </Link>
  )
}
