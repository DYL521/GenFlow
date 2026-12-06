'use client'
import { useEffect, useMemo, useRef, useState } from 'react'
import { draftKey } from '@/lib/project-draft'
import { useParams, useRouter } from 'next/navigation'
import {
  ArrowLeft, ArrowRight, Check, Merge, Trash2, RotateCcw, AlertTriangle, Grid3x3,
  CircleDot, Activity, Dna,
} from 'lucide-react'
import { Button } from '@/components/primitives/Button'
import { Input } from '@/components/primitives/Input'
import { Pill } from '@/components/primitives/Pill'
import { useLang } from '@/lib/i18n'
import { type Cluster } from '@/lib/annotation-types'
import { ResultImage } from '@/components/business/ResultImage'
import { Modal } from '@/components/primitives/Modal'
import { api, apiErrorMessage, assetUrl, getDraft, getProject, putDraft, deleteDraft } from '@/lib/api'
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
  singler_label?: string | null
  singler_score?: number | null
  consensus_status?: 'agree' | 'conflict' | 'unmapped' | null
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
    singlerLabel: c.singler_label ?? undefined,
    singlerScore: typeof c.singler_score === 'number' ? c.singler_score : undefined,
    consensusStatus: c.consensus_status ?? undefined,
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

// ── Page ───────────────────────────────────────────────────────────────────
export default function AnnotationPage() {
  const { lang } = useLang()
  const router = useRouter()
  const routeParams = useParams()
  const projectId = typeof routeParams.id === 'string' ? routeParams.id : ''

  const [clusters, setClusters] = useState<Cluster[]>([])
  const [originalLabels, setOriginalLabels] = useState<Record<string, string>>({})
  const [unavailable, setUnavailable] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [loading, setLoading] = useState(true)
  const [warnings, setWarnings] = useState<Record<string, { severity: string; message: string }>>({})
  const [confirming, setConfirming] = useState(false)
  const [selectedId, setSelectedId] = useState<string>('')
  const [mergeSource, setMergeSource] = useState<string | null>(null)
  const [history, setHistory] = useState<string[]>([])
  // Tracks "cluster A → merged into B" so collectOverrides can emit a
  // proper merge action (not a guessed drop) when the user clicks Confirm.
  // Snapshot/restored together with `clusters` for Undo correctness.
  const [mergeMap, setMergeMap] = useState<Record<string, string>>({})
  const [source, setSource] = useState('')
  const [draftStatus, setDraftStatus] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const [showDotPlot, setShowDotPlot] = useState(false)
  const [isRunning, setIsRunning] = useState(false)
  const [alreadyConfirmed, setAlreadyConfirmed] = useState(false)
  const [onlyFlagged, setOnlyFlagged] = useState(false)

  useEffect(() => {
    if (!projectId) return
    getProject(projectId)
      .then((p) => {
        setIsRunning(p.display_status === 'running')
        setAlreadyConfirmed(Boolean(p.annotation_confirmed))
      })
      .catch(() => { /* best-effort status check */ })
    api
      .get<{ clusters: ApiCluster[] }>(`/api/projects/${projectId}/annotation/clusters`)
      .then((r) => {
        const list = r.data?.clusters
        if (list?.length) {
          const mapped = list.map(apiToCluster)
          setClusters(mapped)
          const signature = JSON.stringify(mapped)
          setSource(signature)
          let restored = false
          try {
            const raw = localStorage.getItem(draftKey('annotation.' + projectId))
            const draft = raw ? JSON.parse(raw) : null
            if (draft?.source === signature && Array.isArray(draft.clusters) && draft.mergeMap) {
              setClusters(draft.clusters)
              setMergeMap(draft.mergeMap)
              restored = true
            }
          } catch { /* Use fresh server annotations if the local draft is unavailable. */ }
          // No local draft on this device → pull the cloud draft so review can
          // continue from another machine. Prefer local (written on every edit,
          // reliable offline) over cloud (best-effort) when both exist.
          if (!restored) {
            getDraft<{ source: string; clusters: Cluster[]; mergeMap: Record<string, string> }>(projectId, 'annotation')
              .then((cloud) => {
                if (cloud?.source === signature && Array.isArray(cloud.clusters) && cloud.mergeMap) {
                  setClusters(cloud.clusters)
                  setMergeMap(cloud.mergeMap)
                }
              })
              .catch(() => { /* Cloud draft is optional; fall back to server annotations. */ })
          }
          setOriginalLabels(Object.fromEntries(mapped.map((c) => [c.id, c.suggestedType])))
          setSelectedId(mapped[0]?.id ?? '')
          setUnavailable(false)
        } else {
          setClusters([])
        }
      })
      .catch(() => {
        setLoadError(true)
      }).finally(() => setLoading(false))
    api
      .get<Record<string, { severity: string; message: string }>>(
        `/api/projects/${projectId}/annotation/warnings`)
      .then((r) => { if (r.data) setWarnings(r.data) })
      .catch(() => {})
  }, [projectId])

  useEffect(() => {
    if (!source || submitted) return
    try {
      localStorage.setItem(draftKey('annotation.' + projectId), JSON.stringify({ source, clusters, mergeMap }))
      setDraftStatus('saved')
    } catch { setDraftStatus('error') }
  }, [source, submitted, projectId, clusters, mergeMap])

  // Debounced cloud sync so review edits continue across devices. Only pushes
  // once there are real edits (never the pristine server annotations), and skips
  // redundant writes via the last-pushed ref.
  const cloudSavedRef = useRef('')
  useEffect(() => {
    if (!source || submitted || !projectId) return
    const dirty = JSON.stringify(clusters) !== source || Object.keys(mergeMap).length > 0
    if (!dirty) return
    const payload = JSON.stringify({ source, clusters, mergeMap })
    if (payload === cloudSavedRef.current) return
    const tid = window.setTimeout(() => {
      putDraft(projectId, 'annotation', { source, clusters, mergeMap })
        .then(() => { cloudSavedRef.current = payload })
        .catch(() => { /* Local draft still holds the edits; retries on next change. */ })
    }, 1000)
    return () => window.clearTimeout(tid)
  }, [source, submitted, projectId, clusters, mergeMap])

  useEffect(() => {
    if (draftStatus !== 'error' || submitted) return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [draftStatus, submitted])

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
        ? `已标记排除 ${ids.size} 个低置信 cluster —— 点「确认并继续下游」后从分析中剔除`
        : `Marked ${ids.size} low-confidence clusters for exclusion — they'll be dropped when you confirm`,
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
      setSubmitted(true)
      try { localStorage.removeItem(draftKey('annotation.' + projectId)) } catch { /* Confirmation already succeeded. */ }
      await deleteDraft(projectId, 'annotation').catch(() => { /* Draft cleanup is best-effort. */ })
      try { await api.post(`/api/projects/${projectId}/runs`, { run_type: 'full' }) }
      catch (e) {
        toastBus.emit({ type: 'warning', message: (lang === 'zh' ? '注释已保存，下游启动失败。请在流程页继续运行。' : 'Annotations saved; downstream launch failed. Resume from the pipeline page.') + ' ' + apiErrorMessage(e, ''), duration: 10000 })
        router.push('/projects/' + projectId + '/progress')
        return
      }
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
              {isRunning
                ? (lang === 'zh' ? '下游分析运行中' : 'Downstream running')
                : alreadyConfirmed
                  ? (lang === 'zh' ? '注释已确认' : 'Annotation confirmed')
                  : (lang === 'zh' ? '等待人工审核' : 'Awaiting review')}
            </span>
            <span className={styles.stepLabel}>
              Step 06 · {lang === 'zh' ? '细胞类型注释' : 'Cell type annotation'}
            </span>
          </div>
          <h1 className={styles.title}>
            {lang === 'zh' ? '审核与命名细胞类型' : 'Review & name cell types'}
          </h1>
          <p className={styles.sub}>
            {isRunning
              ? (lang === 'zh'
                ? '注释已提交，下游 Step 7–12 正在运行中，无需重复点击确认。'
                : 'Annotations submitted. Downstream Steps 7–12 are running; no action needed.')
              : alreadyConfirmed
                ? (lang === 'zh'
                  ? `${clusters.length} 个 cluster, ${new Set(clusters.map((c) => c.suggestedType)).size} 种细胞类型已确认。如需重新修订并重跑下游，编辑后保存即可。`
                  : `${clusters.length} clusters, ${new Set(clusters.map((c) => c.suggestedType)).size} cell types confirmed. Edit below only if you want to revise and re-run downstream steps.`)
                : (lang === 'zh'
                  ? `${clusters.length} 个 cluster, ${new Set(clusters.map((c) => c.suggestedType)).size} 种自动注释${
                      flaggedCount > 0 ? `, ${flaggedCount} 个置信度较低需重点检查` : ''
                    }. 下游 Step 7-12 等待你审核.`
                  : `${clusters.length} clusters, ${new Set(clusters.map((c) => c.suggestedType)).size} auto-annotated types${
                      flaggedCount > 0 ? `, ${flaggedCount} flagged for low confidence` : ''
                    }. Downstream Step 7-12 waits on your review.`)}
          </p>
        </div>
        <div className={styles.headActions}>
          <Button variant="ghost" leading={<RotateCcw size={13} />} onClick={undo} disabled={isRunning || history.length === 0}>
            {lang === 'zh' ? '撤销' : 'Undo'}
          </Button>
          <Button variant="outline" leading={<Grid3x3 size={13} />} onClick={() => setShowDotPlot(true)}>
            {lang === 'zh' ? '查看真实 Marker 点图' : 'View real marker plot'}
          </Button>
          <Button variant="ghost" leading={<Dna size={13} />} href={`/projects/${projectId}/markers`}>
            {lang === 'zh' ? 'Marker 基因库' : 'Marker library'}
          </Button>
          {!unavailable && !isRunning && flaggedCount > 0 && (
            <Button variant="outline" leading={<Trash2 size={13} />} onClick={skipLowConfidence}>
              {lang === 'zh' ? `排除低置信簇 (${flaggedCount})` : `Exclude low-confidence (${flaggedCount})`}
            </Button>
          )}
          {!unavailable && (
            isRunning ? (
              <Button trailing={<ArrowRight size={14} />} href={`/projects/${projectId}/progress`}>
                {lang === 'zh' ? '查看运行进度' : 'View progress'}
              </Button>
            ) : (
              <Button
                leading={<Check size={14} />}
                trailing={<ArrowRight size={14} />}
                onClick={confirmAndContinue}
                loading={confirming}
                disabled={alreadyConfirmed && editedCount === 0}
              >
                {alreadyConfirmed
                  ? (lang === 'zh' ? '保存修订并重跑下游' : 'Save & re-run downstream')
                  : (lang === 'zh' ? '确认并继续下游' : 'Confirm & continue')}
              </Button>
            )
          )}
        </div>
      </header>

      {/* ── Mock banner ──────────────────────────────────────────────── */}
      {!unavailable && <p role="status">{draftStatus === 'error'
        ? (lang === 'zh' ? '本机草稿保存失败，请确认提交后再离开。' : 'Local draft failed. Confirm before leaving.')
        : (lang === 'zh' ? '修改已在本机暂存并同步到云端（可换设备继续），确认后才会提交并更新分析。' : 'Edits are kept on this device and synced to the cloud (continue on any device); confirm to submit and update the analysis.')}</p>}
      {unavailable && (
        <div className={`${styles.banner} ${styles.bannerInfo}`}>
          <AlertTriangle size={16} color="var(--stain-amber)" />
          <div>
            {lang === 'zh'
              ? (loading ? '正在加载聚类…' : loadError ? '聚类加载失败，请刷新重试。' : '真实聚类尚不可用，请先完成第 6 步并重新进入审核。')
              : (loading ? 'Loading clusters…' : loadError ? 'Failed to load clusters. Reload to retry.' : 'Clusters are not available yet. Complete step 6 and return to review.')}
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
            {mergeSource ? (
              <span className={styles.mergeHint}>
                <Activity size={11} /> {lang === 'zh' ? '点击目标簇' : 'Click target'}
                <button className={styles.linkBtn} onClick={cancelMerge}>{lang === 'zh' ? '取消' : 'cancel'}</button>
              </span>
            ) : flaggedCount > 0 && (
              <button
                type="button"
                className={styles.linkBtn}
                aria-pressed={onlyFlagged}
                onClick={() => setOnlyFlagged((v) => !v)}
              >
                {onlyFlagged
                  ? (lang === 'zh' ? `显示全部 (${clusters.length})` : `Show all (${clusters.length})`)
                  : (lang === 'zh' ? `仅看低置信 (${flaggedCount})` : `Flagged only (${flaggedCount})`)}
              </button>
            )}
          </div>
          <div className={styles.clusterList}>
            {clusters.filter((c) => {
              if (!onlyFlagged) return true
              const edited = originalLabels[c.id] && originalLabels[c.id] !== c.suggestedType
              return c.confidence < 0.5 && !edited
            }).map((c) => {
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
                      {c.consensusStatus === 'agree' && (
                        <Pill tone="jade" soft>{lang === 'zh' ? '图谱一致' : 'Ref match'}</Pill>
                      )}
                      {c.consensusStatus === 'conflict' && (
                        <Pill tone="amber" soft>{lang === 'zh' ? '图谱冲突' : 'Ref conflict'}</Pill>
                      )}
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
              {lang === 'zh' ? '请在左侧选择要审核的簇' : 'Select a cluster in the left panel'}
            </span>
          </div>
          <div className={styles.umapWrap}>
            {!unavailable && <ResultImage src={assetUrl('/api/projects/' + projectId + '/figures/06_umap_annotated.png')} alt="Cell type UMAP" />}
            <div className={styles.umapCaption}>
              {lang === 'zh'
                ? '本图来自已完成的注释计算。当前编辑将在确认后更新图件。'
                : 'This image comes from the completed annotation run. Current edits update the figure after confirmation.'}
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

      {!unavailable && showDotPlot && <DotPlotModal projectId={projectId} onClose={() => setShowDotPlot(false)} lang={lang} />}
    </div>
  )
}

function DotPlotModal({ projectId, onClose, lang }: { projectId: string; onClose: () => void; lang: 'zh' | 'en' }) {
  const [actualSize, setActualSize] = useState(false)
  return (
    <Modal open onClose={onClose} size="xl" title={lang === 'zh' ? '真实 Marker 表达点图' : 'Marker expression plot'}>
      <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
        <Button size="sm" variant={!actualSize ? 'primary' : 'outline'} onClick={() => setActualSize(false)}>
          {lang === 'zh' ? '适应窗口' : 'Fit to window'}
        </Button>
        <Button size="sm" variant={actualSize ? 'primary' : 'outline'} onClick={() => setActualSize(true)}>
          {lang === 'zh' ? '原始尺寸（横向滚动查看基因名）' : 'Actual size (scroll horizontally)'}
        </Button>
      </div>
      <div style={{ maxHeight: 'calc(100dvh - 220px)', overflow: 'auto', background: '#fff', border: '1px solid var(--border)', borderRadius: 6 }}>
        <ResultImage
          src={assetUrl('/api/projects/' + projectId + '/figures/06_dotplot_markers.png')}
          alt="Marker expression dot plot"
          natural
          actualSize={actualSize}
          eager
        />
      </div>
    </Modal>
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
  const QUICK_CHIPS = ['Cholangiocyte', 'Plasma', 'Neutrophil', 'pDC', 'Cycling', 'Doublet', 'Hepatocyte', 'Macrophage']
  const filteredSuggestions = label === cluster.suggestedType
    ? QUICK_CHIPS.filter((s) => s !== label).slice(0, 6)
    : SUGGESTIONS.filter(
        (s) => s.toLowerCase().includes(label.toLowerCase()) && s !== label
      ).slice(0, 6)

  return (
    <div className={styles.detail}>
      <div className={styles.detailHead}>
        <span
          className={styles.idBadge}
          style={{ background: stainVar(color), color: 'var(--primary-ink)', width: 28, height: 28, fontSize: 11 }}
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

      {/* SingleR reference cross-check (v1.1+) */}
      {cluster.singlerLabel && (
        <div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginBottom: 4 }}>
            <span className={styles.eyebrow}>{lang === 'zh' ? 'SingleR 参考图谱' : 'SingleR reference'}</span>
            {cluster.consensusStatus === 'agree' && (
              <Pill tone="jade" soft>{lang === 'zh' ? '与 Marker 一致' : 'Agrees with marker'}</Pill>
            )}
            {cluster.consensusStatus === 'conflict' && (
              <Pill tone="amber" soft>{lang === 'zh' ? '存在分歧，请复核' : 'Conflict — review'}</Pill>
            )}
          </div>
          <div className={styles.autoBox} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <span>
              {cluster.singlerLabel}
              {typeof cluster.singlerScore === 'number' && (
                <span style={{ opacity: 0.7, marginLeft: 6, fontSize: '0.85em' }}>
                  ({cluster.singlerScore.toFixed(2)})
                </span>
              )}
            </span>
            {cluster.singlerLabel !== cluster.suggestedType && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => { setLabel(cluster.singlerLabel!); onRename(cluster.singlerLabel!) }}
              >
                {lang === 'zh' ? '采纳' : 'Use'}
              </Button>
            )}
          </div>
        </div>
      )}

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
