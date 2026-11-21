'use client'
import { ArrowRight, Save } from 'lucide-react'
import { Button } from '@/components/primitives/Button'
import { Pill } from '@/components/primitives/Pill'
import { useLang, useT } from '@/lib/i18n'
import styles from './styles.module.css'

interface Props {
  name: string
  sampleCount: number
  totalCells: number
  controlLabel: string
  controlN: number
  diseaseLabel: string
  diseaseN: number
  customParamCount: number
  etaMin: number
  onStart: () => void
  onSaveDraft?: () => void
  disabled?: boolean
  statusMessage?: string
}

export function RunPreviewRail({
  name,
  sampleCount,
  totalCells,
  controlLabel,
  controlN,
  diseaseLabel,
  diseaseN,
  customParamCount,
  etaMin,
  onStart,
  onSaveDraft,
  disabled,
  statusMessage,
}: Props) {
  const t = useT()
  const { lang } = useLang()
  return (
    <aside className={styles.rail}>
      <div className={styles.eyebrow}>{lang === 'zh' ? '运行预览' : 'Run preview'}</div>

      <div className={styles.rows}>
        <div className={styles.row}>
          <span className={styles.label}>{lang === 'zh' ? '项目名' : 'Name'}</span>
          <span className={styles.valStrong}>{name || '—'}</span>
        </div>
        <div className={styles.row}>
          <span className={styles.label}>{t('new.block.samples')}</span>
          <span className={styles.val}>
            {sampleCount}
            <span className={styles.dim}> · {totalCells > 0 ? `${totalCells.toLocaleString()} cells` : (lang === 'zh' ? '细胞数待解析' : 'Cell count pending')}</span>
          </span>
        </div>
        <div className={styles.row}>
          <span className={styles.label}>{lang === 'zh' ? '比较' : 'Comparison'}</span>
          <span className={styles.compare}>
            <strong style={{ color: 'var(--stain-jade-2)' }}>{controlLabel}×{controlN}</strong>
            <span className={styles.dim}> vs </span>
            <strong style={{ color: 'var(--stain-amber)' }}>{diseaseLabel}×{diseaseN}</strong>
          </span>
        </div>
        <div className={styles.row}>
          <span className={styles.label}>{lang === 'zh' ? '参数' : 'Parameters'}</span>
          {customParamCount === 0 ? (
            <Pill tone="jade" soft>{lang === 'zh' ? '全部默认' : 'All default'}</Pill>
          ) : (
            <Pill tone="indigo" soft>{customParamCount} {lang === 'zh' ? '处自定义' : 'custom'}</Pill>
          )}
        </div>
        <div className={styles.row}>
          <span className={styles.label}>{lang === 'zh' ? '参考耗时' : 'Typical duration'}</span>
          <span className={styles.eta}>~{etaMin}<span className={styles.dim}> {t('common.minutes')}</span></span>
        </div>
      </div>

      <div className={styles.cta}>
        {statusMessage && <p role="status">{statusMessage}</p>}
        <Button size="lg" block trailing={<ArrowRight size={16} />} onClick={onStart} disabled={disabled}>
          {lang === 'zh' ? '预览并启动' : 'Review & run'}
        </Button>
        {onSaveDraft && (
          <Button size="md" block variant="ghost" leading={<Save size={14} />} onClick={onSaveDraft}>
            {t('new.summary.draft')}
          </Button>
        )}
        <p className={styles.hint}>{lang === 'zh' ? '下一步核对样本与参数后再启动。耗时为粗略参考，取决于数据规模和排队情况。' : 'Review samples and parameters before launching. Duration is a rough reference and depends on data size and queueing.'}</p>
      </div>
    </aside>
  )
}
