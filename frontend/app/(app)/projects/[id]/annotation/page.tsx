'use client'
import { useState } from 'react'
import { useParams } from 'next/navigation'
import { Flag, Check, Merge, EyeOff, RotateCcw } from 'lucide-react'
import { Button } from '@/components/primitives/Button'
import { Input } from '@/components/primitives/Input'
import { Select } from '@/components/primitives/Select'
import { Pill } from '@/components/primitives/Pill'
import { UMAP } from '@/components/business/figures/UMAP'
import { useLang, useT } from '@/lib/i18n'
import { MOCK_CLUSTERS, type Cluster } from '@/lib/mock/annotation'
import { toastBus } from '@/lib/toast-bus'
import styles from './styles.module.css'

export default function AnnotationPage() {
  const t = useT()
  const { lang } = useLang()
  useParams() // ensures dynamic route
  const [clusters, setClusters] = useState<Cluster[]>(MOCK_CLUSTERS)
  const [selectedId, setSelectedId] = useState<string>('c5')
  const [renameValue, setRenameValue] = useState('')
  const [mergeTarget, setMergeTarget] = useState<string>('')

  const selected = clusters.find((c) => c.id === selectedId) ?? clusters[0]
  const lowConfCount = clusters.filter((c) => c.confidence < 0.5 && c.status === 'unreviewed').length

  const updateCluster = (id: string, patch: Partial<Cluster>) =>
    setClusters((cs) => cs.map((c) => (c.id === id ? { ...c, ...patch } : c)))

  const rename = () => {
    if (!renameValue.trim()) return
    updateCluster(selected.id, { suggestedType: renameValue.trim(), status: 'confirmed' })
    toastBus.emit({ type: 'success', message: lang === 'zh' ? '已确认' : 'Confirmed' })
    setRenameValue('')
  }

  const skip = () => {
    updateCluster(selected.id, { status: 'skipped' })
    toastBus.emit({ type: 'info', message: lang === 'zh' ? '已跳过' : 'Skipped' })
  }

  const undo = () => updateCluster(selected.id, { status: 'unreviewed', mergedInto: undefined })

  const merge = () => {
    if (!mergeTarget) return
    updateCluster(selected.id, { status: 'merged', mergedInto: mergeTarget })
    toastBus.emit({ type: 'success', message: lang === 'zh' ? '已合并' : 'Merged' })
    setMergeTarget('')
  }

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <h1 className={styles.title}>{t('ann.title')}</h1>
        <p className={styles.sub}>{t('ann.sub')}</p>
      </header>

      {lowConfCount > 0 && (
        <div className={styles.alert}>
          <Flag size={16} color="var(--stain-amber)" />
          {t('ann.alert.low_conf', { n: lowConfCount })}
        </div>
      )}

      <div className={styles.layout}>
        <div className={styles.col}>
          <div className={styles.colHead}>{t('ann.clusters')}</div>
          <div className={styles.clusters}>
            {clusters.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`${styles.cluster} ${selectedId === c.id ? styles.active : ''}`}
                onClick={() => setSelectedId(c.id)}
              >
                <div className={styles.clusterTitle}>
                  <span className={styles.clusterLabel}>
                    {c.confidence < 0.5 && <Flag size={11} style={{ verticalAlign: 'middle', color: 'var(--error)', marginRight: 4 }} />}
                    {c.id} · {c.cellCount.toLocaleString()} cells
                  </span>
                  <span className={`${styles.clusterCount} ${c.confidence < 0.5 ? styles.lowConf : ''}`}>
                    {(c.confidence * 100).toFixed(0)}%
                  </span>
                </div>
                <span className={styles.clusterType}>{c.suggestedType}</span>
                {c.status !== 'unreviewed' && (
                  <Pill tone={c.status === 'confirmed' ? 'jade' : c.status === 'merged' ? 'indigo' : 'neutral'} soft>
                    {c.status}
                  </Pill>
                )}
              </button>
            ))}
          </div>
        </div>

        <div className={styles.col} style={{ padding: 0, overflow: 'hidden' }}>
          <UMAP height={520} highlight={selectedId} onSelect={setSelectedId} />
        </div>

        <div className={styles.col}>
          <div className={styles.colHead}>{selected.id}</div>
          <div className={styles.detail}>
            <div>
              <p style={{ margin: 0, fontFamily: 'var(--ff-display)', fontSize: 18, fontWeight: 600 }}>
                {selected.suggestedType}
              </p>
              <p style={{ margin: '4px 0 0', color: 'var(--ink-dim)', fontSize: 12, fontFamily: 'var(--ff-mono)' }}>
                {selected.cellCount.toLocaleString()} cells · {(selected.confidence * 100).toFixed(0)}% confidence
              </p>
            </div>

            <div>
              <span className={styles.colHead} style={{ display: 'block', marginBottom: 8 }}>{t('ann.markers')}</span>
              <div className={styles.markersList}>
                {selected.topMarkers.map((m) => (
                  <Pill key={m} tone="indigo" soft>{m}</Pill>
                ))}
              </div>
            </div>

            <div>
              <Input
                label={t('ann.rename')}
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                placeholder={lang === 'zh' ? '例如：CD8+ T cell' : 'e.g. CD8+ T cell'}
              />
              <div style={{ marginTop: 8 }}>
                <Button leading={<Check size={14} />} onClick={rename} block disabled={!renameValue.trim()}>
                  {lang === 'zh' ? '确认重命名' : 'Confirm rename'}
                </Button>
              </div>
            </div>

            <div>
              <span className={styles.colHead} style={{ display: 'block', marginBottom: 8 }}>{t('ann.merge_into')}</span>
              <Select
                value={mergeTarget}
                onChange={(v) => setMergeTarget(v)}
                options={clusters.filter((c) => c.id !== selected.id).map((c) => ({ value: c.id, label: `${c.id} · ${c.suggestedType}` }))}
                placeholder={lang === 'zh' ? '选择目标簇...' : 'Pick target cluster…'}
              />
              <div style={{ marginTop: 8 }}>
                <Button variant="outline" leading={<Merge size={14} />} onClick={merge} block disabled={!mergeTarget}>
                  {t('ann.merge_into')}
                </Button>
              </div>
            </div>

            <div style={{ display: 'flex', gap: 8 }}>
              <Button variant="ghost" leading={<EyeOff size={14} />} onClick={skip} block>
                {t('ann.skip')}
              </Button>
              {selected.status !== 'unreviewed' && (
                <Button variant="ghost" leading={<RotateCcw size={14} />} onClick={undo} block>
                  {t('ann.undo')}
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
