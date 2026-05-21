'use client'
import { AlertTriangle, RotateCcw, X } from 'lucide-react'
import { Button } from '@/components/primitives/Button'
import { useLang, useT } from '@/lib/i18n'
import styles from './styles.module.css'

interface Props {
  step: number
  error: string
  onRetry: () => void
  onCancel?: () => void
  retrying?: boolean
}

export function FailureCard({ step, error, onRetry, onCancel, retrying }: Props) {
  const t = useT()
  const { lang } = useLang()
  return (
    <div className={styles.card} role="alert">
      <div className={styles.head}>
        <AlertTriangle color="var(--error)" size={20} />
        <h3 className={styles.title}>
          {t('run.failure')} · Step {step}
        </h3>
      </div>
      <p className={styles.body}>
        {lang === 'zh'
          ? '分析在该步骤失败。可调整参数后从此步重跑，或终止整次运行。'
          : 'The pipeline failed at this step. Adjust params and restart from here, or cancel the run.'}
      </p>
      {error && <pre className={styles.err}>{error}</pre>}
      <div className={styles.actions}>
        <Button leading={<RotateCcw size={14} />} onClick={onRetry} loading={retrying}>
          {t('run.restart_from')}
        </Button>
        {onCancel && (
          <Button variant="ghost" leading={<X size={14} />} onClick={onCancel}>
            {t('run.stop')}
          </Button>
        )}
      </div>
    </div>
  )
}
