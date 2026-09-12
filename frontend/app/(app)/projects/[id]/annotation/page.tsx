'use client'
import { useEffect, useMemo, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import {
  ArrowLeft, ArrowRight, Check, Merge, Trash2, RotateCcw, AlertTriangle, Grid3x3,
  CircleDot, Activity, Dna,
} from 'lucide-react'
import { Button } from '@/components/primitives/Button'
import { Input } from '@/components/primitives/Input'
import { Pill } from '@/components/primitives/Pill'
import { useLang } from '@/lib/i18n'
import { MOCK_CLUSTERS, type Cluster } from '@/lib/mock/annotation'
import { api, apiErrorMessage } from '@/lib/api'
import { toastBus } from '@/lib/toast-bus'
import styles from './styles.module.css'

// ── Color mapping: cell type → stain palette ───────────────────────────────
// Maps the auto-annotated cell type to one of the six stain colors used
// across the design system. Unknown types degrade to neutral indigo.
type StainColor = 'jade' | 'magenta' | 'coral' | 'indigo' | 'amber' | 'rose' | 'neutral'
const CELL_TYPE_COLOR: Record<string, StainColor> = {
  T_cell: 'indigo', 'T cell': 'indigo', CD4: 'indigo', CD8: 'indigo',
  B_cell: 'amber', 'B cell': 'amber', Plasma: 'amber',
  Macrophage: 'coral', Mac: 'coral', Kupffer: 'coral', Monocyte: 'coral',
  EC: 'magenta', LSEC: 'magenta', Endothelial: 'magenta',
  ILC: 'jade', NK: 'jade', 'NK cell': 'jade',
  Hepatocyte: 'jade', Epithelia: 'jade', Cholangiocyte: 'jade',
  pDC: 'amber', DC: 'amber', Dendritic: 'amber',
  Mast: 'rose',
  Mesenchyme: 'coral', HSC: 'coral',
  Unknown: 'neutral',
}
function colorFor(t: string): StainColor {
  if (!t) return 'neutral'
  if (CELL_TYPE_COLOR[t]) return CELL_TYPE_COLOR[t]
  for (const key of Object.keys(CELL_TYPE_COLOR)) {
    if (t.toLowerCase().includes(key.toLowerCase())) return CELL_TYPE_COLOR[key]
  }
  return 'neutral'
}
const stainVar = (c: StainColor) => c === 'neutral' ? 'var(--ink-mid)' : `var(--stain-${c})`
const stainSoftVar = (c: StainColor) => c === 'neutral' ? 'var(--ink-overlay)' : `var(--stain-${c}-soft)`

// Common cell-type suggestion chips for the rename input.
const SUGGESTIONS = [
  'T_cell', 'CD4+ T', 'CD8+ T', 'Treg',
  'B_cell', 'Plasma', 'NK', 'ILC',
  'Macrophage', 'Kupffer', 'Monocyte', 'cDC1', 'cDC2', 'pDC',
  'Mast', 'Neutrophil',
  'EC', 'LSEC', 'Hepatocyte', 'Cholangiocyte', 'HSC',
  'Cycling', 'Doublet', 'Drop',
]

// ── API shape ──────────────────────────────────────────────────────────────
type ApiCluster = {
  id: string
  cluster_id: string
  cell_count: number
  suggested_type: string
  confidence: number
  confidence_band?: 'high' | 'medium' | 'low'  // Step 6 v2+ produces this; older
                                                 // RDS without it still works via numeric.
  top_markers: string[]
  status: 'unreviewed' | 'confirmed' | 'merged' | 'skipped'
}
function apiToCluster(c: ApiCluster): Cluster {
  return {
    id: c.id,
    label: c.suggested_type,
    cellCount: c.cell_count,
    confidence: c.confidence,
    suggestedType: c.suggested_type,
    topMarkers: c.top_markers ?? [],
    status: c.status ?? 'unreviewed',
  }
}

// ── Helpers ────────────────────────────────────────────────────────────────
function fmtCells(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n)
}
function clusterIdNum(id: string): number {
  return parseInt(id.replace(/^c/, ''), 10) || 0
}
// Confidence pill tone — matches the three-tier band produced by step 6
// (`confidence_band`: high|medium|low):
//   high   ≥ 0.7   — jade   (auto-approve candidate)
//   medium 0.3-0.7 — amber  (worth a glance)
//   low    < 0.3   — rose   (already labelled "Unknown")
function confTone(conf: number): 'jade' | 'amber' | 'rose' {
  if (conf >= 0.7) return 'jade'
  if (conf >= 0.3) return 'amber'
  return 'rose'
}

// ── Stylized UMAP layout: derive (x, y) from cluster index in a spiral so
// arbitrary cluster counts render without colliding. Pure CSS-pixel coords
// in viewBox 500×460. Largest clusters get bigger radius, smaller ones
// scatter in the periphery. NOT real coordinates — flagged in caption.
function clusterPositions(clusters: Cluster[]) {
  const center = { x: 250, y: 220 }
  const sorted = [...clusters].sort((a, b) => b.cellCount - a.cellCount)
  const positions: Record<string, { x: number; y: number; r: number }> = {}
  sorted.forEach((c, i) => {
    if (i === 0) {
      positions[c.id] = { x: center.x - 60, y: center.y, r: 50 }
      return
    }
    const golden = Math.PI * (3 - Math.sqrt(5))
    const t = i / Math.max(1, clusters.length - 1)
    const radius = 70 + Math.sqrt(t) * 160
    const angle = i * golden
    positions[c.id] = {
      x: center.x + Math.cos(angle) * radius,
      y: center.y + Math.sin(angle) * radius * 0.78,
      r: Math.max(12, Math.min(48, 16 + Math.sqrt(c.cellCount) * 0.4)),
    }
  })
  return positions
}

// Seeded RNG for stable dot scatter inside each cluster blob.
function seededRng(seed: number) {
  let s = seed
  return () => {
    s = (s * 9301 + 49297) % 233280
    return s / 233280
  }
}

// ── Page ───────────────────────────────────────────────────────────────────
export default function AnnotationPage() {
  const { lang } = useLang()
  const router = useRouter()
  const routeParams = useParams()
  const projectId = typeof routeParams.id === 'string' ? routeParams.id : ''

  const [clusters, setClusters] = useState<Cluster[]>(MOCK_CLUSTERS)
  const [originalLabels, setOriginalLabels] = useState<Record<string, string>>({})
  const [usingMock, setUsingMock] = useState(true)
  const [warnings, setWarnings] = useState<Record<string, { severity: string; message: string }>>({})
  const [confirming, setConfirming] = useState(false)
  const [selectedId, setSelectedId] = useState<string>('')
  const [mergeSource, setMergeSource] = useState<string | null>(null)
  const [history, setHistory] = useState<string[]>([])
  // Tracks "cluster A → merged into B" so collectOverrides can emit a
  // proper merge action (not a guessed drop) when the user clicks Confirm.
  // Snapshot/restored together with `clusters` for Undo correctness.
  const [mergeMap, setMergeMap] = useState<Record<string, string>>({})
  const [showDotPlot, setShowDotPlot] = useState(false)

  useEffect(() => {
    if (!projectId) return
    api
      .get<{ clusters: ApiCluster[] }>(`/api/projects/${projectId}/annotation/clusters`)
      .then((r) => {
        const list = r.data?.clusters
        if (list?.length) {
          const mapped = list.map(apiToCluster)
          setClusters(mapped)
          setOriginalLabels(Object.fromEntries(mapped.map((c) => [c.id, c.suggestedType])))
          setSelectedId(mapped[0]?.id ?? '')
          setUsingMock(false)
        } else {
          setSelectedId(MOCK_CLUSTERS[0]?.id ?? '')
          setOriginalLabels(Object.fromEntries(MOCK_CLUSTERS.map((c) => [c.id, c.suggestedType])))
        }
      })
      .catch(() => {
        setSelectedId(MOCK_CLUSTERS[0]?.id ?? '')
        setOriginalLabels(Object.fromEntries(MOCK_CLUSTERS.map((c) => [c.id, c.suggestedType])))
      })
    api
      .get<Record<string, { severity: string; message: string }>>(
        `/api/projects/${projectId}/annotation/warnings`)
      .then((r) => { if (r.data) setWarnings(r.data) })
      .catch(() => {})
  }, [projectId])

  const positions = useMemo(() => clusterPositions(clusters), [clusters])
  const totalCells = useMemo(() => clusters.reduce((s, c) => s + c.cellCount, 0), [clusters])
  const editedCount = clusters.filter((c) => originalLabels[c.id] && c.suggestedType !== originalLabels[c.id]).length
  const flaggedCount = clusters.filter((c) => c.confidence < 0.5 && c.status === 'unreviewed').length
  const selected = clusters.find((c) => c.id === selectedId) ?? clusters[0]

  // Snapshot both `clusters` and `mergeMap` so Undo restores edits +
  // merge-target metadata together.
  const pushHistory = () => setHistory((h) => [
    ...h.slice(-9), JSON.stringify({ clusters, mergeMap }),
  ])
  const undo = () => {
    if (history.length === 0) return
    const prev = JSON.parse(history[history.length - 1])
    setClusters(prev.clusters)
    setMergeMap(prev.mergeMap || {})
    setHistory((h) => h.slice(0, -1))
  }
  const updateCluster = (id: string, patch: Partial<Cluster>) => {
    pushHistory()
    setClusters((cs) => cs.map((c) => (c.id === id ? { ...c, ...patch } : c)))
  }
  const renameTo = (label: string) => {
    if (!selected || !label.trim()) return
    updateCluster(selected.id, { suggestedType: label.trim(), label: label.trim(), status: 'confirmed' })
  }
  const startMerge = () => selected && setMergeSource(selected.id)
  const cancelMerge = () => setMergeSource(null)
  const mergeInto = (targetId: string) => {
    if (!mergeSource || mergeSource === targetId) return
    pushHistory()
    const src = mergeSource
    setClusters((cs) =>
      cs
        .filter((c) => c.id !== src)
        .map((c) =>
          c.id === targetId
            ? {
                ...c,
                cellCount: c.cellCount + (cs.find((x) => x.id === src)?.cellCount ?? 0),
                topMarkers: Array.from(
                  new Set([
                    ...c.topMarkers,
                    ...(cs.find((x) => x.id === src)?.topMarkers ?? []),
                  ])
                ).slice(0, 6),
              }
            : c
        )
    )
    setMergeMap((m) => ({ ...m, [src]: targetId }))
    setMergeSource(null)
    setSelectedId(targetId)
  }
  const dropCluster = () => {
    if (!selected) return
    updateCluster(selected.id, { suggestedType: 'Drop', label: 'Drop', status: 'skipped' })
  }
  // Bulk-skip every low-confidence, still-unreviewed cluster (same criterion as
  // `flaggedCount`). One undo-able step; collectOverrides then emits a `drop`
  // per cluster so Step 06b removes them before the downstream steps run.
  const skipLowConfidence = () => {
    const ids = new Set(
      clusters.filter((c) => c.confidence < 0.5 && c.status === 'unreviewed').map((c) => c.id)
    )
    if (ids.size === 0) return
    pushHistory()
    setClusters((cs) =>
      cs.map((c) => (ids.has(c.id) ? { ...c, suggestedType: 'Drop', label: 'Drop', status: 'skipped' } : c))
    )
    toastBus.emit({
      type: 'info',
      message: lang === 'zh'
        ? `已跳过 ${ids.size} 个低置信 cluster —— 点「确认并继续下游」后从分析中剔除`
        : `Skipped ${ids.size} low-confidence clusters — they'll be dropped when you confirm`,
    })
  }

  // Collect the user's edits in the override schema the backend expects.
  // Compared against `originalLabels` so untouched clusters never produce
  // an override (keeps the backend "skip if empty" fast path clean).
  const collectOverrides = (): Array<Record<string, unknown>> => {
    const out: Array<Record<string, unknown>> = []
    const stripC = (id: string) => id.replace(/^c/, '')
    Object.entries(mergeMap).forEach(([src, target]) => {
      out.push({
        cluster_id: stripC(src),
        action: 'merge',
        merge_into: stripC(target),
      })
    })
    clusters.forEach((c) => {
      const origLabel = originalLabels[c.id]
      if (origLabel == null) return
      if (c.suggestedType === 'Drop') {
        out.push({ cluster_id: stripC(c.id), action: 'drop' })
      } else if (c.suggestedType !== origLabel) {
        out.push({ cluster_id: stripC(c.id), action: 'rename', new_label: c.suggestedType })
      }
    })
    return out
  }

  const confirmAndContinue = async () => {
    if (!projectId) return
    setConfirming(true)
    try {
      const overrides = collectOverrides()
      await api.post(`/api/projects/${projectId}/annotation/confirm`, { overrides })
      await api.post(`/api/projects/${projectId}/runs`, { run_type: 'full' })
      toastBus.emit({
        type: 'success',
        message: lang === 'zh'
          ? `已确认 (${overrides.length} 项编辑), 流水线 7-12 步已重新启动`
          : `Confirmed (${overrides.length} edit(s)) — pipeline 7-12 restarted`,
      })
      router.push(`/projects/${projectId}/progress`)
    } catch (e) {
      toastBus.emit({ type: 'error', message: apiErrorMessage(e, lang === 'zh' ? '确认失败' : 'Confirm failed') })
    } finally {
      setConfirming(false)
    }
  }

  return (
    <div className={styles.page}>
      {/* ── Header: back + Step pill + title + actions ────────────────── */}
      <header className={styles.head}>
        <div className={styles.headLeft}>
          <button className={styles.backLink} onClick={() => router.push(`/projects/${projectId}/progress`)}>
            <ArrowLeft size={14} />
            {lang === 'zh' ? '返回 Progress' : 'Back to Progress'}
          </button>
          <div className={styles.pillRow}>
            <span className={styles.statusPill}>
              <span className={styles.pillDot} />
              {lang === 'zh' ? '等待人工审核' : 'Awaiting review'}
            </span>
            <span className={styles.stepLabel}>
              Step 06 · {lang === 'zh' ? '细胞类型注释' : 'Cell type annotation'}
            </span>
          </div>
          <h1 className={styles.title}>
            {lang === 'zh' ? '审核与命名细胞类型' : 'Review & name cell types'}
          </h1>
          <p className={styles.sub}>
            {lang === 'zh'
              ? `${clusters.length} 个 cluster, ${new Set(clusters.map((c) => c.suggestedType)).size} 种自动注释${
                  flaggedCount > 0 ? `, ${flaggedCount} 个置信度较低需重点检查` : ''
                }. 下游 Step 7-12 等待你审核.`
              : `${clusters.length} clusters, ${new Set(clusters.map((c) => c.suggestedType)).size} auto-annotated types${
                  flaggedCount > 0 ? `, ${flaggedCount} flagged for low confidence` : ''
                }. Downstream Step 7-12 waits on your review.`}
          </p>
        </div>
        <div className={styles.headActions}>
          <Button variant="ghost" leading={<RotateCcw size={13} />} onClick={undo} disabled={history.length === 0}>
            {lang === 'zh' ? '撤销' : 'Undo'}
          </Button>
          <Button variant="outline" leading={<Grid3x3 size={13} />} onClick={() => setShowDotPlot(true)}>
            {lang === 'zh' ? '全部 marker 热图' : 'Full marker plot'}
          </Button>
          <Button variant="ghost" leading={<Dna size={13} />} href={`/projects/${projectId}/markers`}>
            {lang === 'zh' ? 'Marker 基因库' : 'Marker library'}
          </Button>
          {!usingMock && flaggedCount > 0 && (
            <Button variant="outline" leading={<Trash2 size={13} />} onClick={skipLowConfidence}>
              {lang === 'zh' ? `跳过低置信 (${flaggedCount})` : `Skip low-conf (${flaggedCount})`}
            </Button>
          )}
          {!usingMock && (
            <Button leading={<Check size={14} />} trailing={<ArrowRight size={14} />} onClick={confirmAndContinue} loading={confirming}>
              {lang === 'zh' ? '确认并继续下游' : 'Confirm & continue'}
            </Button>
          )}
        </div>
      </header>

      {/* ── Mock banner ──────────────────────────────────────────────── */}
      {usingMock && (
        <div className={`${styles.banner} ${styles.bannerInfo}`}>
          <AlertTriangle size={16} color="var(--stain-amber)" />
          <div>
            {lang === 'zh'
              ? '当前显示演示数据. 跑完 Step 6 后会自动加载本项目的真实聚类.'
              : 'Showing demo data — real clusters will load automatically after Step 6 completes.'}
          </div>
        </div>
      )}

      {/* ── Summary stat strip ───────────────────────────────────────── */}
      <div className={styles.summary}>
        <SummaryStat icon={<Grid3x3 size={13} />} label={lang === 'zh' ? '总簇数' : 'Clusters'} value={String(clusters.length)} />
        <SummaryStat icon={<CircleDot size={13} />} label={lang === 'zh' ? '细胞总数' : 'Total cells'} value={totalCells.toLocaleString()} />
        <SummaryStat icon={<Check size={13} color="var(--stain-jade)" />} label={lang === 'zh' ? '已修订' : 'Edited'} value={String(editedCount)} accent={editedCount > 0 ? 'jade' : undefined} />
        <SummaryStat
          icon={<AlertTriangle size={13} color={flaggedCount > 0 ? 'var(--stain-amber)' : 'var(--ink-dim)'} />}
          label={lang === 'zh' ? '待审核' : 'Flagged'}
          value={String(flaggedCount)}
          accent={flaggedCount > 0 ? 'amber' : undefined}
          last
        />
      </div>

      {/* ── Sanity-check warnings from R script ──────────────────────── */}
      {Object.entries(warnings).map(([key, w]) => (
        <div
          key={key}
          className={`${styles.banner} ${w.severity === 'high' ? styles.bannerError : styles.bannerInfo}`}
        >
          <AlertTriangle size={16} color={w.severity === 'high' ? 'var(--stain-rose)' : 'var(--stain-amber)'} />
          <div>{w.message}</div>
        </div>
      ))}

      {/* ── Main 3-column canvas: clusters / UMAP / detail ───────────── */}
      <div className={styles.canvas}>
        {/* LEFT: cluster list */}
        <section className={styles.card} style={{ padding: 0, display: 'flex', flexDirection: 'column' }}>
          <div className={styles.cardHead}>
            <span className={styles.eyebrow}>{lang === 'zh' ? '簇列表' : 'Clusters'}</span>
            {mergeSource && (
              <span className={styles.mergeHint}>
                <Activity size={11} /> {lang === 'zh' ? '点击目标簇' : 'Click target'}
                <button className={styles.linkBtn} onClick={cancelMerge}>{lang === 'zh' ? '取消' : 'cancel'}</button>
              </span>
            )}
          </div>
          <div className={styles.clusterList}>
            {clusters.map((c) => {
              const color = colorFor(c.suggestedType)
              const dropped = c.suggestedType === 'Drop'
              const isSel = selected?.id === c.id
              const isMergeSrc = mergeSource === c.id
              const edited = originalLabels[c.id] && originalLabels[c.id] !== c.suggestedType
              const flagged = c.confidence < 0.5 && !edited
              return (
                <button
                  key={c.id}
                  type="button"
                  data-cluster-id={c.id}
                  aria-label={`Cluster ${clusterIdNum(c.id)} — ${c.suggestedType}, ${c.cellCount} cells`}
                  className={`${styles.clusterRow} ${isSel ? styles.clusterRowActive : ''} ${
                    isMergeSrc ? styles.clusterRowMergeSrc : ''
                  } ${dropped ? styles.clusterRowDropped : ''}`}
                  onClick={() => {
                    if (mergeSource && mergeSource !== c.id) {
                      mergeInto(c.id)
                    } else {
                      setSelectedId(c.id)
                    }
                  }}
                >
                  <span
                    className={styles.idBadge}
                    style={{
                      background: dropped ? 'var(--ink-overlay)' : stainVar(color),
                      color: dropped ? 'var(--ink-dim)' : '#fff',
                    }}
                  >
                    {String(clusterIdNum(c.id)).padStart(2, '0')}
                  </span>
                  <div className={styles.clusterMain}>
                    <div className={styles.clusterTitleRow}>
                      <span className={styles.clusterLabel}>{c.suggestedType}</span>
                      {flagged && <AlertTriangle size={11} color="var(--stain-amber)" />}
                      {edited && <span className={styles.editedPill}>{lang === 'zh' ? '已改' : 'edit'}</span>}
                    </div>
                    <div className={styles.markersInline}>{c.topMarkers.slice(0, 3).join(', ')}</div>
                  </div>
                  <span className={styles.cellCount}>{fmtCells(c.cellCount)}</span>
                </button>
              )
            })}
          </div>
        </section>

        {/* CENTER: stylized UMAP */}
        <section className={styles.card} style={{ padding: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
          <div className={styles.cardHead}>
            <span className={styles.eyebrow}>UMAP</span>
            <span style={{ flex: 1 }} />
            <span className={styles.cardHeadHint}>
              {lang === 'zh' ? '点击 UMAP 上的簇也可选中' : 'Click clusters in the UMAP'}
            </span>
          </div>
          <div className={styles.umapWrap}>
            <AnnotationUmap
              clusters={clusters}
              positions={positions}
              selectedId={selected?.id ?? null}
              onSelect={(id) => {
                if (mergeSource && mergeSource !== id) mergeInto(id)
                else setSelectedId(id)
              }}
            />
            <div className={styles.umapCaption}>
              {lang === 'zh'
                ? '示意布局 (按簇大小展开); 真实 UMAP 坐标见 Quarto 报告.'
                : 'Schematic layout (sized by cell count); real UMAP coordinates in the Quarto report.'}
            </div>
          </div>
        </section>

        {/* RIGHT: cluster detail */}
        <section className={styles.card}>
          {selected ? (
            <ClusterDetail
              cluster={selected}
              originalLabel={originalLabels[selected.id]}
              merging={mergeSource === selected.id}
              onRename={renameTo}
              onStartMerge={startMerge}
              onCancelMerge={cancelMerge}
              onDrop={dropCluster}
              lang={lang}
            />
          ) : (
            <p style={{ color: 'var(--ink-dim)', fontSize: 13, margin: 0 }}>
              {lang === 'zh' ? '从左侧选一个 cluster' : 'Pick a cluster from the left'}
            </p>
          )}
        </section>
      </div>

      {/* ── Bottom hint banner for low-confidence clusters ──────────── */}
      {flaggedCount > 0 && (
        <div className={`${styles.banner} ${styles.bannerHint}`}>
          <AlertTriangle size={16} color="var(--stain-amber)" />
          <div>
            <strong>{lang === 'zh' ? '需要你的判断 · ' : 'Needs your call · '}</strong>
            {lang === 'zh' ? (
              <>
                有 {flaggedCount} 个 cluster 的自动标签置信度 &lt; 50%, 已在左栏标记 ⚠. 通常 markers 落在 plasma cell / Cycling / Doublet
                等内置库没覆盖的类型. 点开查看 top markers, 在右栏候选 chip 中选合适标签.
              </>
            ) : (
              <>
                {flaggedCount} cluster(s) have auto-label confidence &lt; 50% (⚠ in left rail). Often these are plasma cells / Cycling / Doublets
                not covered by the builtin marker library. Open one and pick a chip in the right panel.
              </>
            )}
          </div>
        </div>
      )}

      {showDotPlot && <DotPlotModal clusters={clusters} onClose={() => setShowDotPlot(false)} lang={lang} />}
    </div>
  )
}

// ─── Full marker dot-plot modal ──────────────────────────────────────────
function DotPlotModal({ clusters, onClose, lang }: { clusters: Cluster[]; onClose: () => void; lang: 'zh' | 'en' }) {
  const visible = clusters.filter((c) => c.suggestedType !== 'Drop')
  const markers = Array.from(new Set(visible.flatMap((c) => c.topMarkers))).slice(0, 24)
  const W = 800
  const H = 60 + visible.length * 30
  const padL = 140
  const padT = 30
  const padR = 20
  const padB = 90
  const cw = (W - padL - padR) / Math.max(1, markers.length)
  const rh = (H - padT - padB) / Math.max(1, visible.length)
  return (
    <div className={styles.modalOverlay} onClick={onClose}>
      <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
        <div className={styles.modalHead}>
          <h3 className={styles.modalTitle}>{lang === 'zh' ? '全部 marker 表达点图' : 'Full marker dot plot'}</h3>
          <button className={styles.modalClose} onClick={onClose}>×</button>
        </div>
        <p className={styles.modalSub}>
          {lang === 'zh' ? '点大小 = 表达细胞比例；颜色深浅 = 平均表达水平。（示意）' : 'Dot size = fraction of cells expressing; colour intensity = mean expression (illustrative).'}
        </p>
        <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ display: 'block' }}>
          {visible.map((c, i) => (
            <text key={c.id} x={padL - 8} y={padT + rh * (i + 0.5) + 4} textAnchor="end"
              fontFamily="var(--ff-sans)" fontSize="11" fill="var(--ink)">{c.suggestedType}</text>
          ))}
          {markers.map((m, j) => (
            <text key={m} x={padL + cw * (j + 0.5)} y={H - padB + 18}
              transform={`rotate(-50 ${padL + cw * (j + 0.5)} ${H - padB + 18})`}
              fontFamily="var(--ff-mono)" fontSize="10" fill="var(--ink-mid)" textAnchor="end">{m}</text>
          ))}
          {visible.map((c, i) => {
            const color = colorFor(c.suggestedType)
            return markers.map((m, j) => {
              const expressed = c.topMarkers.includes(m)
              const r = seededRng(clusterIdNum(c.id) * 100 + j)
              const pct = expressed ? 0.5 + r() * 0.4 : r() * 0.15
              const opacity = expressed ? 0.75 + r() * 0.25 : 0.12 + r() * 0.1
              return (
                <circle key={`${c.id}-${m}`} cx={padL + cw * (j + 0.5)} cy={padT + rh * (i + 0.5)}
                  r={1 + pct * 8} fill={stainVar(color)} opacity={opacity} />
              )
            })
          })}
        </svg>
      </div>
    </div>
  )
}

// ─── Right-rail cluster detail ───────────────────────────────────────────
function ClusterDetail({
  cluster, originalLabel, merging, onRename, onStartMerge, onCancelMerge, onDrop, lang,
}: {
  cluster: Cluster
  originalLabel?: string
  merging: boolean
  onRename: (label: string) => void
  onStartMerge: () => void
  onCancelMerge: () => void
  onDrop: () => void
  lang: 'zh' | 'en'
}) {
  const color = colorFor(cluster.suggestedType)
  const [label, setLabel] = useState(cluster.suggestedType)
  useEffect(() => setLabel(cluster.suggestedType), [cluster.id, cluster.suggestedType])
  const filteredSuggestions = SUGGESTIONS.filter(
    (s) => s.toLowerCase().includes(label.toLowerCase()) && s !== label
  ).slice(0, 6)

  return (
    <div className={styles.detail}>
      <div className={styles.detailHead}>
        <span
          className={styles.idBadge}
          style={{ background: stainVar(color), color: '#fff', width: 28, height: 28, fontSize: 11 }}
        >
          {String(clusterIdNum(cluster.id)).padStart(2, '0')}
        </span>
        <span className={styles.eyebrow}>{lang === 'zh' ? 'Cluster 详情' : 'Cluster detail'}</span>
        <span style={{ flex: 1 }} />
        <Pill tone={confTone(cluster.confidence)} soft>
          {lang === 'zh' ? '置信' : 'conf'} {(cluster.confidence * 100).toFixed(0)}%
        </Pill>
      </div>

      {/* Auto-suggested */}
      <div>
        <span className={styles.eyebrow}>{lang === 'zh' ? '自动建议' : 'Auto-suggested'}</span>
        <div className={styles.autoBox}>{originalLabel ?? cluster.suggestedType}</div>
      </div>

      {/* Your label */}
      <div>
        <span className={styles.eyebrow}>{lang === 'zh' ? '你的命名' : 'Your label'}</span>
        <Input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          onBlur={(e) => {
            // If the next focus target is a suggestion chip, let the chip's
            // onClick own the commit — otherwise blur + click both push to
            // history and Undo needs two presses to reach the prior state.
            const next = (e as unknown as { relatedTarget: HTMLElement | null }).relatedTarget
            if (next && next.closest('[data-chip]')) return
            if (label && label !== cluster.suggestedType) onRename(label)
          }}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur() }}
        />
        {filteredSuggestions.length > 0 && (
          <div className={styles.chips}>
            {filteredSuggestions.map((s) => (
              <button
                key={s}
                type="button"
                data-chip
                className={styles.chip}
                onClick={() => { setLabel(s); onRename(s) }}
              >
                {s}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Top markers */}
      <div>
        <span className={styles.eyebrow}>{lang === 'zh' ? 'Top marker 基因' : 'Top markers'}</span>
        <div className={styles.markerPills}>
          {cluster.topMarkers.map((m) => (
            <span
              key={m}
              className={styles.markerPill}
              style={{ background: stainSoftVar(color), color: stainVar(color) }}
            >
              {m}
            </span>
          ))}
        </div>
      </div>

      {/* Cell count */}
      <div className={styles.cellCountBox}>
        <span className={styles.eyebrow}>{lang === 'zh' ? '细胞数' : 'Cell count'}</span>
        <div className={styles.cellCountValue}>{cluster.cellCount.toLocaleString()}</div>
      </div>

      {/* Actions */}
      <div className={styles.actions}>
        {!merging ? (
          <Button variant="outline" size="sm" leading={<Merge size={12} />} onClick={onStartMerge} block>
            {lang === 'zh' ? '合并到其他簇...' : 'Merge into another…'}
          </Button>
        ) : (
          <div className={styles.mergeNotice}>
            <Activity size={13} color="var(--stain-jade)" />
            <span>{lang === 'zh' ? '在左栏点击目标簇' : 'Pick target in the left list'}</span>
            <button className={styles.linkBtn} onClick={onCancelMerge}>
              {lang === 'zh' ? '取消' : 'Cancel'}
            </button>
          </div>
        )}
        <Button variant="ghost" size="sm" leading={<Trash2 size={12} />} onClick={onDrop} block>
          <span style={{ color: 'var(--stain-rose)' }}>
            {lang === 'zh' ? '标记为质量差 / 跳过' : 'Mark as bad / drop'}
          </span>
        </Button>
      </div>
    </div>
  )
}

// ─── Summary stat card ───────────────────────────────────────────────────
function SummaryStat({
  icon, label, value, accent, last,
}: {
  icon: React.ReactNode
  label: string
  value: string
  accent?: 'jade' | 'amber'
  last?: boolean
}) {
  return (
    <div className={`${styles.statCell} ${last ? styles.statCellLast : ''}`}>
      <div className={styles.statHead}>
        {icon}
        <span className={styles.eyebrow}>{label}</span>
      </div>
      <div className={styles.statValue} style={{ color: accent ? `var(--stain-${accent})` : 'var(--ink)' }}>
        {value}
      </div>
    </div>
  )
}

// ─── Annotation UMAP (stylized) ──────────────────────────────────────────
function AnnotationUmap({
  clusters, positions, selectedId, onSelect,
}: {
  clusters: Cluster[]
  positions: Record<string, { x: number; y: number; r: number }>
  selectedId: string | null
  onSelect: (id: string) => void
}) {
  return (
    <svg viewBox="0 0 500 460" style={{ width: '100%', height: 'auto', display: 'block' }}>
      <defs>
        <filter id="annot-glow"><feGaussianBlur stdDeviation="3" /></filter>
      </defs>
      <line x1="20" y1="440" x2="480" y2="440" stroke="var(--border)" />
      <line x1="20" y1="20" x2="20" y2="440" stroke="var(--border)" />
      <text x="250" y="455" textAnchor="middle" fontFamily="var(--ff-mono)" fontSize="10" fill="var(--ink-dim)">
        UMAP_1
      </text>
      <text x="10" y="230" textAnchor="middle" fontFamily="var(--ff-mono)" fontSize="10" fill="var(--ink-dim)"
        transform="rotate(-90 10 230)">UMAP_2</text>

      {clusters.map((c) => {
        const pos = positions[c.id]
        if (!pos) return null
        const color = colorFor(c.suggestedType)
        const dropped = c.suggestedType === 'Drop'
        const fill = dropped ? 'var(--ink-overlay)' : stainVar(color)
        const isSel = selectedId === c.id
        const flagged = c.confidence < 0.5
        const rng = seededRng(clusterIdNum(c.id) * 1000 + 7)
        const dotCount = Math.min(60, Math.max(6, Math.floor(c.cellCount / 120)))
        const dots = Array.from({ length: dotCount }).map(() => {
          const angle = rng() * Math.PI * 2
          const dist = Math.sqrt(rng()) * pos.r * 0.85
          return { dx: Math.cos(angle) * dist, dy: Math.sin(angle) * dist, r: 1.4 + rng() * 0.9 }
        })
        return (
          <g key={c.id} data-cluster-id={c.id} onClick={() => onSelect(c.id)} style={{ cursor: 'pointer', opacity: dropped ? 0.35 : 1 }}>
            {isSel && (
              <circle cx={pos.x} cy={pos.y} r={pos.r + 4} fill={fill} opacity="0.18" filter="url(#annot-glow)" />
            )}
            {dots.map((d, i) => (
              <circle key={i} cx={pos.x + d.dx} cy={pos.y + d.dy} r={d.r} fill={fill} opacity={0.55 + (i / dots.length) * 0.35} />
            ))}
            <text
              x={pos.x}
              y={pos.y - pos.r - 8}
              textAnchor="middle"
              fontFamily="var(--ff-sans)"
              fontSize={isSel ? 12 : 10}
              fontWeight={isSel ? 700 : 500}
              fill={isSel ? 'var(--ink)' : 'var(--ink-mid)'}
              style={{ pointerEvents: 'none' }}
            >
              {c.suggestedType}
            </text>
            {flagged && (
              <circle cx={pos.x + pos.r * 0.7} cy={pos.y - pos.r * 0.7} r="4.5"
                fill="var(--stain-amber)" stroke="var(--surface)" strokeWidth="1.5" />
            )}
          </g>
        )
      })}
    </svg>
  )
}
