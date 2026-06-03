'use client'
import { AlertTriangle, RotateCcw, Settings, Upload } from 'lucide-react'
import { Button } from '@/components/primitives/Button'
import { useLang } from '@/lib/i18n'
import { PIPELINE } from '@/lib/mock/pipeline'
import styles from './styles.module.css'

interface Props {
  step: number
  error: string
  onRetry: () => void
  onEdit?: () => void
  onReupload?: () => void
  retrying?: boolean
}

export function FailureCard({ step, error, onRetry, onEdit, onReupload, retrying }: Props) {
  const { lang } = useLang()
  const stepDef = PIPELINE.find((s) => s.num === step)
  return (
    <div className={styles.card} role="alert">
      <div className={styles.head}>
        <span className={styles.iconChip}>
          <AlertTriangle size={18} />
        </span>
        <div className={styles.headText}>
          <div className={styles.eyebrow}>
            Step {String(step).padStart(2, '0')} · {lang === 'zh' ? '执行失败' : 'Failed'}
          </div>
          <h3 className={styles.title}>{stepDef?.name[lang] ?? (lang === 'zh' ? '分析失败' : 'Pipeline failed')}</h3>
        </div>
      </div>
      <p className={styles.body}>
        {lang === 'zh'
          ? '该步骤执行中断。已完成的步骤无需重新运行 —— 你可以调整本步参数后从此步重跑，或重新上传问题样本。'
          : 'This step was interrupted. Completed steps will not re-run — adjust this step’s parameters and retry from here, or re-upload affected samples.'}
      </p>
      {error && <pre className={styles.err}>{error}</pre>}
      <div className={styles.actions}>
        {onReupload && (
          <Button variant="outline" size="sm" leading={<Upload size={12} />} onClick={onReupload}>
            {lang === 'zh' ? '重新上传问题样本' : 'Re-upload affected samples'}
          </Button>
        )}
        {onEdit && (
          <Button variant="outline" size="sm" leading={<Settings size={12} />} onClick={onEdit}>
            {lang === 'zh' ? '修改此步参数' : 'Edit step params'}
          </Button>
        )}
        <Button size="sm" leading={<RotateCcw size={12} />} onClick={onRetry} loading={retrying}>
          {lang === 'zh' ? '从此步重跑' : 'Retry from this step'}
        </Button>
      </div>
    </div>
  )
}
