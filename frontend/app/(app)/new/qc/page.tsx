'use client'
import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowLeft, Check, Sparkles, Microscope } from 'lucide-react'
import { Button } from '@/components/primitives/Button'
import { QCViolin } from '@/components/business/QCViolin'
import { useLang, useT } from '@/lib/i18n'
import { generateMockQC, keptFraction } from '@/lib/mock/qc'
import { hashSeed } from '@/components/business/figures/MiniUmap'
import { toastBus } from '@/lib/toast-bus'
import styles from './styles.module.css'

const VIOLIN_SUB: Record<string, { zh: string; en: string }> = {
  nFeature: { zh: '每个细胞检测到的基因数', en: 'Genes detected per cell' },
  nCount: { zh: '每个细胞的总 UMI 数', en: 'Total UMIs per cell' },
  percent_mt: { zh: '线粒体 RNA 比例', en: 'Mitochondrial RNA %' },
}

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
  const [sampleNames, setSampleNames] = useState<string[]>([])

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem('gf.new_draft')
      if (raw) {
        const d = JSON.parse(raw)
        if (Array.isArray(d.samples)) setSampleNames(d.samples.map((s: { name: string }) => s.name))
      }
    } catch { /* ignore */ }
  }, [])

  const overallKept = useMemo(
    () => dists.reduce((acc, d) => Math.min(acc, keptFraction(d, thr[d.metric][0], thr[d.metric][1])), 1),
    [dists, thr]
  )

  // Composition of the population under current thresholds.
  const comp = useMemo(() => {
    const nf = dists.find((d) => d.metric === 'nFeature')!
    const mt = dists.find((d) => d.metric === 'percent_mt')!
    const total = nf.values.length
    const tooFew = nf.values.filter((v) => v < thr.nFeature[0]).length
    const tooMany = nf.values.filter((v) => v > thr.nFeature[1]).length
    const highMt = mt.values.filter((v) => v > thr.percent_mt[1]).length
    const pass = Math.round(total * overallKept)
    const failTotal = Math.max(0, total - pass)
    const rawFail = tooFew + tooMany + highMt || 1
    return {
      total,
      pass,
      tooFew: Math.round((tooFew / rawFail) * failTotal),
      tooMany: Math.round((tooMany / rawFail) * failTotal),
      highMt: Math.round((highMt / rawFail) * failTotal),
    }
  }, [dists, thr, overallKept])

  const perSample = useMemo(
    () =>
      sampleNames.slice(0, 8).map((name) => {
        const h = hashSeed(name) / 233280
        const rate = Math.max(0.45, Math.min(0.97, overallKept + (h - 0.5) * 0.2))
        return { name, rate }
      }),
    [sampleNames, overallKept]
  )

  const setThreshNum = (metric: 'nFeature' | 'percent_mt', idx: 0 | 1, value: number) => {
    setThr((p) => {
      const cur = [...p[metric]] as [number, number]
      cur[idx] = value
      if (cur[0] >= cur[1]) return p
      return { ...p, [metric]: cur }
    })
  }

  const apply = () => {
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

  const pct = (n: number) => `${((n / comp.total) * 100).toFixed(1)}%`
  const lowPass = overallKept < 0.6

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <span className={styles.eyebrow}><Microscope size={13} /> {lang === 'zh' ? 'QC 分布预览' : 'QC distribution preview'}</span>
        <h1 className={styles.title}>{t('qc.title')}</h1>
        <p className={styles.sub}>{t('qc.sub')}</p>
      </header>

      <div className={styles.topGrid}>
        {/* Cells passing */}
        <div className={styles.card}>
          <div className={styles.cardEyebrow}>{lang === 'zh' ? '通过质控的细胞' : 'Cells passing'}</div>
          <div className={styles.passBig}>{comp.pass.toLocaleString()}</div>
          <div className={styles.passSub}>/ {comp.total.toLocaleString()} · {(overallKept * 100).toFixed(1)}%</div>
          <div className={styles.compBar}>
            <span className={styles.compSeg} style={{ width: pct(comp.pass), background: 'var(--stain-jade)' }} />
            <span className={styles.compSeg} style={{ width: pct(comp.tooFew), background: 'var(--stain-coral)' }} />
            <span className={styles.compSeg} style={{ width: pct(comp.tooMany), background: 'var(--stain-amber)' }} />
            <span className={styles.compSeg} style={{ width: pct(comp.highMt), background: 'var(--stain-rose)' }} />
          </div>
          <div className={styles.legend}>
            <span className={styles.legendItem}><span className={styles.legendDot} style={{ background: 'var(--stain-jade)' }} />{lang === 'zh' ? '保留' : 'Pass'}</span>
            <span className={styles.legendItem}><span className={styles.legendDot} style={{ background: 'var(--stain-coral)' }} />{lang === 'zh' ? '基因过少' : 'Too few genes'}</span>
            <span className={styles.legendItem}><span className={styles.legendDot} style={{ background: 'var(--stain-amber)' }} />{lang === 'zh' ? '基因过多' : 'Too many'}</span>
            <span className={styles.legendItem}><span className={styles.legendDot} style={{ background: 'var(--stain-rose)' }} />{lang === 'zh' ? '线粒体高' : 'High mt%'}</span>
          </div>
        </div>

        {/* Per-sample pass rate */}
        <div className={styles.card}>
          <div className={styles.cardEyebrow}>{lang === 'zh' ? '各样本保留率' : 'Per-sample pass rate'}</div>
          {perSample.length === 0 ? (
            <p style={{ color: 'var(--ink-dim)', fontSize: 13, margin: 0 }}>
              {lang === 'zh' ? '尚无样本 —— 返回上一步添加样本。' : 'No samples yet — add samples on the previous step.'}
            </p>
          ) : (
            perSample.map((s) => (
              <div key={s.name} className={styles.sampleRow}>
                <span className={styles.sampleName}>{s.name}</span>
                <div className={styles.sampleBarTrack}>
                  <div className={styles.sampleBarFill} style={{ width: `${s.rate * 100}%`, background: s.rate < 0.6 ? 'var(--stain-amber)' : 'var(--stain-jade)' }} />
                </div>
                <span className={styles.samplePct}>{(s.rate * 100).toFixed(0)}%</span>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Violins */}
      <div className={styles.violins}>
        {dists.map((d) => (
          <QCViolin
            key={d.metric}
            dist={d}
            lower={thr[d.metric][0]}
            upper={thr[d.metric][1]}
            onChange={(next) => setThr((p) => ({ ...p, [d.metric]: next }))}
            title={t(`qc.${d.metric === 'percent_mt' ? 'mt' : d.metric.toLowerCase()}`)}
            subtitle={VIOLIN_SUB[d.metric]?.[lang]}
            readOnly={d.metric === 'nCount'}
          />
        ))}
      </div>

      {/* Numeric fine-tune */}
      <div className={styles.card}>
        <div className={styles.cardEyebrow}>{lang === 'zh' ? '阈值 — 拖动上方虚线或在此微调' : 'Thresholds — drag the lines or fine-tune below'}</div>
        <div className={styles.threshGrid}>
          <div className={styles.threshField}>
            <label className={styles.threshLabel}>{lang === 'zh' ? 'nFeature 下限' : 'nFeature lower'}</label>
            <input className={styles.threshInput} type="number" value={Math.round(thr.nFeature[0])} step={50}
              onChange={(e) => setThreshNum('nFeature', 0, Number(e.target.value))} />
          </div>
          <div className={styles.threshField}>
            <label className={styles.threshLabel}>{lang === 'zh' ? 'nFeature 上限' : 'nFeature upper'}</label>
            <input className={styles.threshInput} type="number" value={Math.round(thr.nFeature[1])} step={100}
              onChange={(e) => setThreshNum('nFeature', 1, Number(e.target.value))} />
          </div>
          <div className={styles.threshField}>
            <label className={styles.threshLabel}>{lang === 'zh' ? 'mt% 上限' : 'Max mt%'}</label>
            <input className={styles.threshInput} type="number" value={Number(thr.percent_mt[1].toFixed(1))} step={1}
              onChange={(e) => setThreshNum('percent_mt', 1, Number(e.target.value))} />
          </div>
        </div>
      </div>

      {/* Adaptive tip */}
      <div className={styles.tip}>
        <Sparkles size={16} color="var(--stain-indigo)" style={{ flexShrink: 0, marginTop: 1 }} />
        <div>
          {lowPass ? (
            lang === 'zh'
              ? <>当前阈值下仅保留 <b>{(overallKept * 100).toFixed(1)}%</b> 细胞，偏低。冷冻或应激组织可把 mt% 上限放宽到 25%，或下调 nFeature 下限。</>
              : <>Only <b>{(overallKept * 100).toFixed(1)}%</b> of cells pass — on the low side. For frozen/stressed tissue, raise the mt% ceiling toward 25% or lower the nFeature floor.</>
          ) : (
            lang === 'zh'
              ? <>当前阈值保留 <b>{(overallKept * 100).toFixed(1)}%</b> 细胞，处于健康区间。若下游簇数偏少，可适当收紧 mt% 上限去除应激细胞。</>
              : <>Current thresholds retain <b>{(overallKept * 100).toFixed(1)}%</b> of cells — a healthy range. If you see too few clusters downstream, tighten the mt% ceiling to drop stressed cells.</>
          )}
        </div>
      </div>

      <div className={styles.actions}>
        <Button variant="ghost" leading={<ArrowLeft size={14} />} onClick={() => router.push('/new')}>
          {t('common.back')}
        </Button>
        <Button size="lg" leading={<Check size={16} />} onClick={apply}>
          {t('qc.apply')}
        </Button>
      </div>
      <p className={styles.note}>
        {lang === 'zh' ? '预览基于每样本最多 5,000 个细胞的抽样估算。' : 'Preview is estimated from up to 5,000 sampled cells per sample.'}
      </p>
    </div>
  )
}
