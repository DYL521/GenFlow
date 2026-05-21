'use client'
import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowLeft, Check, Sparkles } from 'lucide-react'
import { Button } from '@/components/primitives/Button'
import { QCViolin } from '@/components/business/QCViolin'
import { useLang, useT } from '@/lib/i18n'
import { generateMockQC, keptFraction } from '@/lib/mock/qc'
import { toastBus } from '@/lib/toast-bus'

export default function QCPage() {
  const t = useT()
  const { lang } = useLang()
  const router = useRouter()
  const dists = useMemo(() => generateMockQC(), [])
  const [thr, setThr] = useState(() =>
    dists.reduce<Record<string, [number, number]>>((acc, d) => {
      acc[d.metric] = [d.defaultLower, d.defaultUpper]
      return acc
    }, {})
  )

  const overallKept = useMemo(() => {
    return dists.reduce((acc, d) => {
      const [lo, hi] = thr[d.metric]
      return Math.min(acc, keptFraction(d, lo, hi))
    }, 1)
  }, [dists, thr])

  const apply = () => {
    // Write thresholds back to draft (Step 2: min_features / max_features / max_percent_mt).
    const raw = sessionStorage.getItem('gf.new_draft')
    if (raw) {
      try {
        const draft = JSON.parse(raw)
        draft.params = draft.params || {}
        draft.params.step2 = draft.params.step2 || {}
        draft.params.step2.min_features = thr.nFeature[0]
        draft.params.step2.max_features = thr.nFeature[1]
        draft.params.step2.max_percent_mt = thr.percent_mt[1]
        sessionStorage.setItem('gf.new_draft', JSON.stringify(draft))
      } catch { /* ignore */ }
    }
    toastBus.emit({ type: 'success', message: lang === 'zh' ? '阈值已应用到 Step 2' : 'Thresholds applied to Step 2' })
    router.push('/new')
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
      <header>
        <h1 className="t-display" style={{ fontSize: 'clamp(32px, 4vw, 40px)', margin: '0 0 8px' }}>
          {t('qc.title')}
        </h1>
        <p style={{ margin: 0, color: 'var(--ink-mid)', fontSize: 14 }}>{t('qc.sub')}</p>
      </header>

      <div style={{
        background: 'var(--stain-indigo-soft)',
        border: '1px solid var(--stain-indigo)',
        borderRadius: 'var(--r-3)',
        padding: 'var(--s-4) var(--s-5)',
        display: 'flex',
        gap: 12,
        alignItems: 'center',
      }}>
        <Sparkles size={16} color="var(--stain-indigo)" />
        <div style={{ fontSize: 13, color: 'var(--ink)' }}>
          {lang === 'zh' ? (
            <>当前阈值下，每个样本保留约 <b>{(overallKept * 100).toFixed(1)}%</b> 细胞。
            如低于 60%，建议放宽 nFeature 下限或 mt% 上限。</>
          ) : (
            <>With current thresholds, samples retain ~<b>{(overallKept * 100).toFixed(1)}%</b> of cells.
            Below 60%? Loosen nFeature lower or mt% upper.</>
          )}
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 20 }}>
        {dists.map((d) => (
          <QCViolin
            key={d.metric}
            dist={d}
            lower={thr[d.metric][0]}
            upper={thr[d.metric][1]}
            onChange={(next) => setThr((p) => ({ ...p, [d.metric]: next }))}
            title={t(`qc.${d.metric === 'percent_mt' ? 'mt' : d.metric.toLowerCase()}`)}
          />
        ))}
      </div>

      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12 }}>
        <Button variant="ghost" leading={<ArrowLeft size={14} />} onClick={() => router.push('/new')}>
          {t('common.back')}
        </Button>
        <Button size="lg" leading={<Check size={16} />} onClick={apply}>
          {t('qc.apply')}
        </Button>
      </div>
    </div>
  )
}
