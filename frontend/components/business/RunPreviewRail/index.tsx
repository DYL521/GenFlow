'use client'
import { Play, Save } from 'lucide-react'
import { Button } from '@/components/primitives/Button'
import { useT } from '@/lib/i18n'
import styles from './styles.module.css'

interface Props {
  sampleCount: number
  groupCount: number
  customParamCount: number
  totalSteps: number
  etaMin: number
  onStart: () => void
  onSaveDraft?: () => void
  disabled?: boolean
}

export function RunPreviewRail({
  sampleCount,
  groupCount,
  customParamCount,
  totalSteps,
  etaMin,
  onStart,
  onSaveDraft,
  disabled,
}: Props) {
  const t = useT()
  return (
    <aside className={styles.rail}>
      <div>
        <div className={styles.eyebrow}>run summary</div>
        <h3 className={styles.h}>{t('new.summary.steps')}</h3>
      </div>
      <div>
        <div className={styles.metric}>
          <span className={styles.label}>{t('new.block.samples')}</span>
          <span className={styles.val}>{sampleCount}</span>
        </div>
        <div className={styles.metric}>
          <span className={styles.label}>{t('new.block.groups')}</span>
          <span className={styles.val}>{groupCount}</span>
        </div>
        <div className={styles.metric}>
          <span className={styles.label}>{t('review.custom')}</span>
          <span className={styles.val}>{customParamCount}</span>
        </div>
        <div className={styles.metric}>
          <span className={styles.label}>Steps</span>
          <span className={styles.val}>{totalSteps}</span>
        </div>
        <div className={styles.metric}>
          <span className={styles.label}>{t('run.remaining')}</span>
          <span className={styles.val}>~{etaMin} {t('common.minutes')}</span>
        </div>
      </div>
      <div className={styles.cta}>
        <Button size="lg" block leading={<Play size={16} />} onClick={onStart} disabled={disabled}>
          {t('new.summary.cta')}
        </Button>
        {onSaveDraft && (
          <Button size="md" block variant="ghost" leading={<Save size={14} />} onClick={onSaveDraft}>
            {t('new.summary.draft')}
          </Button>
        )}
        <p className={styles.hint}>{t('new.preview_qc')}</p>
      </div>
    </aside>
  )
}
