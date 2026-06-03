'use client'
import Link from 'next/link'
import { Pill } from '@/components/primitives/Pill'
import { MiniUmap, hashSeed } from '@/components/business/figures/MiniUmap'
import { groupComparison } from '@/components/business/ProjectCard'
import { useLang, useT } from '@/lib/i18n'
import type { Project } from '@/lib/api'
import styles from './styles.module.css'

export function RunningCard({ project }: { project: Project }) {
  const t = useT()
  const { lang } = useLang()
  const pct = project.steps_total ? Math.round((project.steps_done / project.steps_total) * 100) : 0
  const cmp = groupComparison(project)
  const seed = hashSeed(project.id)

  return (
    <Link href={`/projects/${project.id}/progress`} className={styles.card}>
      <div className={styles.stripe} style={{ background: `linear-gradient(90deg, var(--running) 0%, var(--running) ${pct}%, transparent ${pct}%)` }} />
      <div className={styles.thumb}>
        <MiniUmap seed={seed} clusters={6} dotCount={50} />
      </div>
      <div className={styles.info}>
        <div className={styles.pillRow}>
          <Pill tone="coral" dot>{t('status.running')}</Pill>
          <span className={styles.code}>{project.id.slice(0, 8)}</span>
        </div>
        <div className={styles.name}>{project.name}</div>
        <div className={styles.meta}>
          <span>{lang === 'zh' ? `第 ${project.steps_done + 1} 步` : `Step ${project.steps_done + 1}`}</span>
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
