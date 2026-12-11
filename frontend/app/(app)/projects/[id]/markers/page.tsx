'use client'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import {
  ArrowLeft, Plus, X, RotateCcw, Save, Dna, FileText, LayoutGrid, AlertTriangle, Download, Upload,
} from 'lucide-react'
import { Button } from '@/components/primitives/Button'
import { Input, Textarea } from '@/components/primitives/Input'
import { Pill } from '@/components/primitives/Pill'
import { useLang } from '@/lib/i18n'
import {
  getMarkers, getProject, saveMarkers, resetMarkers,
  getSubtypeMarkers, saveSubtypeMarkers, resetSubtypeMarkers,
  getDraft, putDraft, deleteDraft,
  type MarkerLibrary, type SubtypeStepConfig,
} from '@/lib/api'
import { apiErrorMessage } from '@/lib/api'
import { toastBus } from '@/lib/toast-bus'
import { draftKey } from '@/lib/project-draft'
import styles from './styles.module.css'

// ── Internal editor model ────────────────────────────────────────────────────
// An ordered array (not the wire object) so rows keep a stable React key while
// the cell-type name is being edited, and so ordering is preserved on save.
type Row = { id: string; name: string; genes: string[] }
let _rid = 0
const rid = () => `r${_rid++}`

function libToRows(lib: MarkerLibrary): Row[] {
  return Object.entries(lib).map(([name, genes]) => ({ id: rid(), name, genes: [...genes] }))
}
function rowsToLib(rows: Row[]): MarkerLibrary {
  const out: MarkerLibrary = {}
  for (const r of rows) {
    const name = r.name.trim()
    if (!name) continue
    const genes = Array.from(new Set(r.genes.map((g) => g.trim()).filter(Boolean)))
    if (genes.length) out[name] = genes
  }
  return out
}
function libEqual(a: MarkerLibrary, b: MarkerLibrary): boolean {
  const ka = Object.keys(a), kb = Object.keys(b)
  if (ka.length !== kb.length) return false
  return ka.every((k) => b[k] && a[k].length === b[k].length && a[k].every((g, i) => g === b[k][i]))
}

// Bulk text format: one cell type per line — `Name: GENE1, GENE2, GENE3`.
function rowsToText(rows: Row[]): string {
  return rows.map((r) => `${r.name}: ${r.genes.join(', ')}`).join('\n')
}
function textToRows(text: string): Row[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const idx = line.indexOf(':')
      const name = (idx >= 0 ? line.slice(0, idx) : line).trim()
      const rest = idx >= 0 ? line.slice(idx + 1) : ''
      const genes = rest.split(/[,\s]+/).map((g) => g.trim()).filter(Boolean)
      return { id: rid(), name, genes }
    })
    .filter((r) => r.name)
}

function libToGmt(lib: MarkerLibrary): string {
  return Object.entries(lib)
    .map(([name, genes]) => [name, 'GenFlow', ...genes].join('\t'))
    .join('\n') + '\n'
}

function parseMarkerFile(filename: string, raw: string): MarkerLibrary {
  const trimmed = raw.trim()
  if (!trimmed) throw new Error('empty')
  const isJson = filename.toLowerCase().endsWith('.json') || trimmed.startsWith('{')
  if (isJson) {
    const parsed = JSON.parse(trimmed) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('invalid_json')
    }
    const out: MarkerLibrary = {}
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      const name = k.trim()
      if (!name || !Array.isArray(v)) continue
      const genes = Array.from(new Set(v.map((g) => String(g).trim()).filter(Boolean)))
      if (genes.length) out[name] = genes
    }
    if (Object.keys(out).length === 0) throw new Error('empty')
    return out
  }
  // GMT (tab-delimited: name \t desc \t gene1 \t gene2 ...) or Name: G1, G2 fallback
  const out: MarkerLibrary = {}
  for (const line of trimmed.split(/\r?\n/)) {
    const clean = line.trim()
    if (!clean || clean.startsWith('#')) continue
    if (clean.includes('\t')) {
      const cols = clean.split('\t').map((c) => c.trim()).filter(Boolean)
      if (cols.length < 3) continue
      const name = cols[0]
      const genes = Array.from(new Set(cols.slice(2).filter(Boolean)))
      if (name && genes.length) out[name] = genes
    } else if (clean.includes(':')) {
      const idx = clean.indexOf(':')
      const name = clean.slice(0, idx).trim()
      const genes = Array.from(new Set(clean.slice(idx + 1).split(/[,\s]+/).map((g) => g.trim()).filter(Boolean)))
      if (name && genes.length) out[name] = genes
    }
  }
  if (Object.keys(out).length === 0) throw new Error('empty')
  return out
}

function triggerDownload(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

type ScopeId = 'step6' | 'step9' | 'step10' | 'step11' | 'step11_pol'

const SCOPES: { id: ScopeId; step: number; zh: string; en: string }[] = [
  { id: 'step6',      step: 6,  zh: '主细胞类型 (Step 6)',       en: 'Main Cell Types (Step 6)' },
  { id: 'step9',      step: 9,  zh: 'EC 亚群 (Step 9)',          en: 'EC Subtypes (Step 9)' },
  { id: 'step10',     step: 10, zh: 'LSEC 亚群 (Step 10)',       en: 'LSEC Subtypes (Step 10)' },
  { id: 'step11',     step: 11, zh: 'Macrophage 亚群 (Step 11)', en: 'Macrophage Subtypes (Step 11)' },
  { id: 'step11_pol', step: 11, zh: '巨噬细胞极化模块 (Step 11)', en: 'Mac Polarization (Step 11)' },
]

export default function MarkersPage() {
  const { lang } = useLang()
  const router = useRouter()
  const routeParams = useParams()
  const projectId = typeof routeParams.id === 'string' ? routeParams.id : ''
  const zh = lang === 'zh'

  const [scope, setScope] = useState<ScopeId>('step6')
  const [step6Data, setStep6Data] = useState<{ markers: MarkerLibrary; default: MarkerLibrary; isCustom: boolean } | null>(null)
  const [subtypeSteps, setSubtypeSteps] = useState<Record<string, SubtypeStepConfig>>({})
  const [availableCellTypes, setAvailableCellTypes] = useState<string[]>([])
  const [targetCellTypes, setTargetCellTypes] = useState<string[]>([])
  const [savedTargetTypes, setSavedTargetTypes] = useState<string[]>([])
  const [slotLabel, setSlotLabel] = useState('')
  const [savedSlotLabel, setSavedSlotLabel] = useState('')

  const [rows, setRows] = useState<Row[]>([])
  const [savedLib, setSavedLib] = useState<MarkerLibrary>({})
  const [defaultLib, setDefaultLib] = useState<MarkerLibrary>({})
  const [isCustom, setIsCustom] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [mode, setMode] = useState<'grid' | 'text'>('grid')
  const [bulkText, setBulkText] = useState('')

  const [draftStatus, setDraftStatus] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [isRunning, setIsRunning] = useState(false)
  const importInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!projectId) return
    getProject(projectId)
      .then((p) => setIsRunning(p.display_status === 'running'))
      .catch(() => { /* best-effort lock check */ })
    getSubtypeMarkers(projectId)
      .then((res) => {
        setSubtypeSteps(res.steps ?? {})
        setAvailableCellTypes(res.available_cell_types ?? [])
      })
      .catch(() => { /* Subtype tabs degrade gracefully if unavailable */ })
    getMarkers(projectId)
      .then((r) => {
        setStep6Data({ markers: r.markers, default: r.default, isCustom: r.is_custom })
        setRows(libToRows(r.markers))
        setSavedLib(r.markers)
        setDefaultLib(r.default)
        setIsCustom(r.is_custom)
        const signature = JSON.stringify(r.markers)
        let restored = false
        try {
          const raw = localStorage.getItem(draftKey('markers.' + projectId))
          const draft = raw ? JSON.parse(raw) : null
          if (draft?.source === signature && typeof draft.text === 'string') {
            setBulkText(draft.text)
            setRows(textToRows(draft.text))
            setMode('text')
            restored = true
          }
        } catch { /* A failed local read must not hide the server library. */ }
        // No local draft on this device → pull the cloud draft (unsaved editor
        // text) so editing can continue from another machine.
        if (!restored) {
          getDraft<{ source: string; text: string }>(projectId, 'markers')
            .then((cloud) => {
              if (cloud?.source === signature && typeof cloud.text === 'string') {
                setBulkText(cloud.text)
                setRows(textToRows(cloud.text))
                setMode('text')
              }
            })
            .catch(() => { /* Cloud draft is optional. */ })
        }
        setLoaded(true)
      })
      .catch((e) => toastBus.emit({ type: 'error', message: apiErrorMessage(e, '加载失败 / Load failed') }))
      .finally(() => setLoading(false))
  }, [projectId])

  const currentLib = useMemo(() => rowsToLib(mode === 'text' ? textToRows(bulkText) : rows), [rows, mode, bulkText])
  const targetsDirty = useMemo(() => {
    if (scope === 'step6' || scope === 'step11_pol') return false
    if (targetCellTypes.length !== savedTargetTypes.length) return true
    return targetCellTypes.some((t, i) => t !== savedTargetTypes[i]) || slotLabel.trim() !== savedSlotLabel.trim()
  }, [scope, targetCellTypes, savedTargetTypes, slotLabel, savedSlotLabel])
  const dirty = useMemo(() => !libEqual(currentLib, savedLib) || targetsDirty, [currentLib, savedLib, targetsDirty])
  const totalGenes = useMemo(() => rows.reduce((s, r) => s + r.genes.length, 0), [rows])
  const isDefault = useMemo(() => libEqual(currentLib, defaultLib), [currentLib, defaultLib])

  useEffect(() => {
    if (!loaded || scope !== 'step6') return
    try {
      localStorage.setItem(draftKey('markers.' + projectId), JSON.stringify({
        source: JSON.stringify(savedLib), text: mode === 'text' ? bulkText : rowsToText(rows),
      }))
      setDraftStatus('saved')
    } catch { setDraftStatus('error') }
  }, [loaded, scope, projectId, savedLib, rows, mode, bulkText])

  // Debounced cloud sync of unsaved editor edits so editing continues across
  // devices. Only when there are real changes vs the saved library; the ref
  // skips redundant writes.
  const cloudSavedRef = useRef('')
  useEffect(() => {
    if (!loaded || scope !== 'step6' || !projectId || !dirty) return
    const text = mode === 'text' ? bulkText : rowsToText(rows)
    const payload = JSON.stringify({ source: JSON.stringify(savedLib), text })
    if (payload === cloudSavedRef.current) return
    const tid = window.setTimeout(() => {
      putDraft(projectId, 'markers', { source: JSON.stringify(savedLib), text })
        .then(() => { cloudSavedRef.current = payload })
        .catch(() => { /* Local draft still holds edits; retries on next change. */ })
    }, 1000)
    return () => window.clearTimeout(tid)
  }, [loaded, scope, projectId, dirty, savedLib, rows, mode, bulkText])

  useEffect(() => {
    if (draftStatus !== 'error') return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [draftStatus])

  // ── Row / gene mutations ───────────────────────────────────────────────────
  const setName = (id: string, name: string) =>
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, name } : r)))
  const removeRow = (id: string) => setRows((rs) => rs.filter((r) => r.id !== id))
  const addRow = () => setRows((rs) => [...rs, { id: rid(), name: '', genes: [] }])
  const removeGene = (id: string, gene: string) =>
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, genes: r.genes.filter((g) => g !== gene) } : r)))
  const addGenes = (id: string, raw: string) => {
    const parsed = raw.split(/[,\s]+/).map((g) => g.trim()).filter(Boolean)
    if (!parsed.length) return
    setRows((rs) =>
      rs.map((r) =>
        r.id === id ? { ...r, genes: Array.from(new Set([...r.genes, ...parsed])) } : r,
      ),
    )
  }

  // ── Mode switching keeps grid & text in sync ───────────────────────────────
  const toText = () => { setBulkText(rowsToText(rows)); setMode('text') }
  const applyText = () => { setRows(textToRows(bulkText)); setMode('grid') }

  // ── Scope switching (Step 6 vs Subtype Steps 9-11) ─────────────────────────
  const selectScope = (next: ScopeId) => {
    if (next === scope) return
    if (dirty && !window.confirm(zh ? '当前标签页有未保存修改，切换将放弃未保存内容，确认继续？' : 'Discard unsaved edits before switching tabs?')) {
      return
    }
    if (next === 'step6') {
      if (!step6Data) return
      setScope(next)
      setRows(libToRows(step6Data.markers))
      setSavedLib(step6Data.markers)
      setDefaultLib(step6Data.default)
      setIsCustom(step6Data.isCustom)
      setTargetCellTypes([])
      setSavedTargetTypes([])
      setSlotLabel('')
      setSavedSlotLabel('')
      setMode('grid')
      return
    }
    const stepKey = next === 'step9' ? '9' : next === 'step10' ? '10' : '11'
    const cfg = subtypeSteps[stepKey]
    if (!cfg) return
    const lib = next === 'step11_pol' ? (cfg.polarization_markers ?? cfg.module_markers ?? {}) : cfg.markers
    const def = next === 'step11_pol' ? (cfg.default_polarization_markers ?? cfg.default_module_markers ?? {}) : cfg.default
    setScope(next)
    setRows(libToRows(lib))
    setSavedLib(lib)
    setDefaultLib(def)
    setTargetCellTypes(cfg.target_cell_types ?? [])
    setSavedTargetTypes(cfg.target_cell_types ?? [])
    setSlotLabel(cfg.slot_label ?? '')
    setSavedSlotLabel(cfg.slot_label ?? '')
    setIsCustom(cfg.is_custom)
    setMode('grid')
  }

  const activeScopeMeta = SCOPES.find((s) => s.id === scope) ?? SCOPES[0]
  const activeSubtypeCfg = scope === 'step9'
    ? subtypeSteps['9']
    : scope === 'step10'
      ? subtypeSteps['10']
      : (scope === 'step11' || scope === 'step11_pol')
        ? subtypeSteps['11']
        : undefined

  // ── Persistence ────────────────────────────────────────────────────────────
  const doSave = async () => {
    const editorRows = mode === 'text' ? textToRows(bulkText) : rows
    const names = editorRows.map(row => row.name.trim())
    if (editorRows.some(row => !row.name.trim() || !row.genes.some(g => g.trim())) || new Set(names).size !== names.length) {
      toastBus.emit({ type: 'error', message: zh ? '每个细胞类型都需要唯一名称和至少一个基因，请检查空行或重复名称。' : 'Each cell type needs a unique name and at least one gene. Check incomplete or duplicate rows.' })
      return
    }
    const lib = rowsToLib(editorRows)
    if (Object.keys(lib).length === 0) {
      toastBus.emit({ type: 'error', message: zh ? '至少需要一个含基因的细胞类型' : 'Need at least one cell type with genes' })
      return
    }
    setSaving(true)
    try {
      if (scope === 'step6') {
        const r = await saveMarkers(projectId, lib)
        setRows(libToRows(r.markers))
        setSavedLib(r.markers)
        setIsCustom(true)
        setStep6Data((prev) => (prev ? { ...prev, markers: r.markers, isCustom: true } : prev))
        setMode('grid')
        void deleteDraft(projectId, 'markers').catch(() => { /* Draft cleanup is best-effort. */ })
        toastBus.emit({ type: 'success', message: zh ? `已保存 ${r.n_types} 种细胞类型的 marker 库` : `Saved marker library (${r.n_types} types)` })
      } else {
        const stepNum = activeScopeMeta.step
        const payload = scope === 'step11_pol'
          ? { polarization_markers: lib, module_markers: lib }
          : {
              markers: lib,
              target_cell_types: targetCellTypes.length > 0 ? targetCellTypes : undefined,
              slot_label: slotLabel.trim() || null,
            }
        const updated = await saveSubtypeMarkers(projectId, stepNum, payload)
        setSubtypeSteps((prev) => ({ ...prev, [String(stepNum)]: updated }))
        const nextLib = scope === 'step11_pol' ? (updated.polarization_markers ?? updated.module_markers ?? lib) : updated.markers
        setRows(libToRows(nextLib))
        setSavedLib(nextLib)
        setTargetCellTypes(updated.target_cell_types ?? [])
        setSavedTargetTypes(updated.target_cell_types ?? [])
        setSlotLabel(updated.slot_label ?? '')
        setSavedSlotLabel(updated.slot_label ?? '')
        setIsCustom(updated.is_custom)
        setMode('grid')
        toastBus.emit({
          type: 'success',
          message: zh
            ? `已保存 Step ${stepNum} 亚群/模块库（${Object.keys(nextLib).length} 项）`
            : `Saved Step ${stepNum} subtype panel (${Object.keys(nextLib).length} sets)`,
        })
      }
    } catch (e) {
      toastBus.emit({ type: 'error', message: apiErrorMessage(e, zh ? '保存失败' : 'Save failed') })
    } finally {
      setSaving(false)
    }
  }

  const doReset = async () => {
    setSaving(true)
    try {
      if (scope === 'step6') {
        const r = await resetMarkers(projectId)
        setRows(libToRows(r.markers))
        setSavedLib(r.markers)
        setIsCustom(false)
        setStep6Data((prev) => (prev ? { ...prev, markers: r.markers, isCustom: false } : prev))
        setMode('grid')
        void deleteDraft(projectId, 'markers').catch(() => { /* Draft cleanup is best-effort. */ })
        toastBus.emit({ type: 'success', message: zh ? '已恢复为默认 marker 库' : 'Reverted to default library' })
      } else {
        const stepNum = activeScopeMeta.step
        const updated = await resetSubtypeMarkers(projectId, stepNum)
        setSubtypeSteps((prev) => ({ ...prev, [String(stepNum)]: updated }))
        const nextLib = scope === 'step11_pol' ? (updated.polarization_markers ?? updated.module_markers ?? {}) : updated.markers
        setRows(libToRows(nextLib))
        setSavedLib(nextLib)
        setTargetCellTypes(updated.target_cell_types ?? [])
        setSavedTargetTypes(updated.target_cell_types ?? [])
        setSlotLabel(updated.slot_label ?? '')
        setSavedSlotLabel(updated.slot_label ?? '')
        setIsCustom(false)
        setMode('grid')
        toastBus.emit({ type: 'success', message: zh ? `已恢复 Step ${stepNum} 默认亚群库` : `Reverted Step ${stepNum} to default` })
      }
    } catch (e) {
      toastBus.emit({ type: 'error', message: apiErrorMessage(e, zh ? '恢复失败' : 'Reset failed') })
    } finally {
      setSaving(false)
    }
  }

  const loadDefaultIntoEditor = () => { setRows(libToRows(defaultLib)); setMode('grid') }

  const exportJson = () => {
    triggerDownload(`genflow-markers-${scope}-${projectId.slice(-6)}.json`, JSON.stringify(currentLib, null, 2) + '\n', 'application/json')
  }
  const exportGmt = () => {
    triggerDownload(`genflow-markers-${scope}-${projectId.slice(-6)}.gmt`, libToGmt(currentLib), 'text/tab-separated-values')
  }
  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const text = await file.text()
      const imported = parseMarkerFile(file.name, text)
      setRows(libToRows(imported))
      setBulkText(rowsToText(libToRows(imported)))
      setMode('grid')
      toastBus.emit({
        type: 'success',
        message: zh
          ? `已导入 ${Object.keys(imported).length} 种细胞类型（点击“保存”以应用）`
          : `Imported ${Object.keys(imported).length} cell types (click Save to apply)`,
      })
    } catch {
      toastBus.emit({
        type: 'error',
        message: zh
          ? '导入失败：请提供有效的 .json（{"CellType": ["G1", ...]}）或 .gmt（制表符分隔）文件'
          : 'Import failed: please provide a valid .json or tab-delimited .gmt file',
      })
    }
  }

  if (loading) {
    return <div className={styles.page}><div className={styles.loading}>{zh ? '加载中…' : 'Loading…'}</div></div>
  }

  if (!loaded) return <div className={styles.page}><p role="alert">{zh ? 'Marker 库加载失败，请重试后编辑。' : 'Marker library failed to load. Retry before editing.'}</p><Button onClick={() => window.location.reload()}>{zh ? '重新加载' : 'Reload'}</Button></div>

  return (
    <div className={styles.page}>
      {/* ── Header ───────────────────────────────────────────────────────── */}
      <header className={styles.head}>
        <div className={styles.headLeft}>
          <button className={styles.backLink} onClick={() => router.push(`/projects/${projectId}/progress`)}>
            <ArrowLeft size={14} />
            {zh ? '返回 Progress' : 'Back to Progress'}
          </button>
          <div className={styles.pillRow}>
            <span className={styles.stepLabel}>
              Step {String(activeScopeMeta.step).padStart(2, '0')} · {zh ? activeScopeMeta.zh : activeScopeMeta.en}
            </span>
            {isCustom
              ? <Pill tone="indigo" soft>{zh ? '自定义' : 'Custom'}</Pill>
              : <Pill tone="jade" soft>{zh ? '默认配置' : 'Default'}</Pill>}
          </div>
          <h1 className={styles.title}>
            <Dna size={20} style={{ verticalAlign: '-3px', marginRight: 8, color: 'var(--stain-magenta)' }} />
            {zh ? 'Marker 基因库' : 'Marker gene library'}
          </h1>
          <p className={styles.sub}>
            {scope === 'step6'
              ? (zh
                ? '这些 marker 基因集驱动 Step 6 的自动细胞类型注释。编辑后重跑 Step 6 即可生效；下游 Step 7-12 会基于新的注释重新运行。'
                : 'These marker gene sets drive the Step 6 auto cell-type annotation. Re-run Step 6 to apply; downstream Step 7-12 re-runs on the new labels.')
              : (zh
                ? `这些亚群/功能模块基因集驱动 Step ${activeScopeMeta.step} 的精细亚群注释与评分，支持按课题文献自由增删改或导入 GMT/JSON，重跑 Step ${activeScopeMeta.step} 即可生效。`
                : `These subtype/module gene sets drive Step ${activeScopeMeta.step} sub-clustering and scoring. Edit or import GMT/JSON freely, then re-run Step ${activeScopeMeta.step} to apply.`)}
          </p>
          {Object.keys(subtypeSteps).length > 0 && (
            <div className={styles.scopeTabs} role="tablist" aria-label={zh ? '切换标记基因库范围' : 'Switch marker library scope'}>
              {SCOPES.map((s) => {
                const stepKey = s.id === 'step9' ? '9' : s.id === 'step10' ? '10' : '11'
                const cfg = s.id === 'step6' ? undefined : subtypeSteps[stepKey]
                const hasCustom = s.id === 'step6' ? Boolean(step6Data?.isCustom) : Boolean(cfg?.is_custom)
                const tabText = s.id === 'step6' || s.id === 'step11_pol'
                  ? (zh ? s.zh : s.en)
                  : (cfg?.slot_label || (zh ? cfg?.label?.zh : cfg?.label?.en) || (zh ? s.zh : s.en))
                return (
                  <button
                    key={s.id}
                    type="button"
                    role="tab"
                    aria-selected={scope === s.id}
                    className={`${styles.scopeTab} ${scope === s.id ? styles.scopeTabActive : ''}`}
                    onClick={() => selectScope(s.id)}
                  >
                    {tabText}
                    {hasCustom && <span className={styles.scopeDot} title={zh ? '已自定义' : 'Customized'} />}
                  </button>
                )
              })}
            </div>
          )}
          {activeSubtypeCfg && scope !== 'step11_pol' && (
            <div className={styles.targetBar} style={{ flexWrap: 'wrap', gap: 8 }}>
              <span>{zh ? '输入细胞大类（点击切换）：' : 'Target cell types (click to toggle):'}</span>
              {Array.from(new Set([...targetCellTypes, ...availableCellTypes])).map((ct) => {
                const selected = targetCellTypes.includes(ct)
                return (
                  <button
                    key={ct}
                    type="button"
                    className={styles.targetChip}
                    disabled={isRunning}
                    style={{
                      cursor: isRunning ? 'not-allowed' : 'pointer',
                      opacity: selected ? 1 : 0.45,
                      border: selected ? '1px solid var(--stain-indigo)' : '1px dashed var(--line-2)',
                    }}
                    onClick={() => {
                      setTargetCellTypes((prev) =>
                        prev.includes(ct)
                          ? (prev.length > 1 ? prev.filter((x) => x !== ct) : prev)
                          : [...prev, ct],
                      )
                    }}
                  >
                    {ct}
                  </button>
                )
              })}
              <input
                type="text"
                value={slotLabel}
                disabled={isRunning}
                onChange={(e) => setSlotLabel(e.target.value)}
                placeholder={zh ? '自定义槽位名称（可选）' : 'Custom slot label (optional)'}
                style={{
                  marginLeft: 'auto',
                  padding: '2px 8px',
                  fontSize: 12,
                  borderRadius: 6,
                  border: '1px solid var(--line-2)',
                  background: 'var(--bg-1)',
                  color: 'var(--ink-1)',
                  minWidth: 160,
                }}
              />
            </div>
          )}
        </div>
        <div className={styles.headActions}>
          <input
            ref={importInputRef}
            type="file"
            accept=".json,.gmt,.txt"
            style={{ display: 'none' }}
            onChange={handleImportFile}
          />
          <Button variant="ghost" leading={<Upload size={13} />} onClick={() => importInputRef.current?.click()} disabled={isRunning}>
            {zh ? '导入 JSON/GMT' : 'Import JSON/GMT'}
          </Button>
          <Button variant="ghost" leading={<Download size={13} />} onClick={exportJson}>
            {zh ? '导出 JSON' : 'Export JSON'}
          </Button>
          <Button variant="ghost" leading={<Download size={13} />} onClick={exportGmt}>
            {zh ? '导出 GMT' : 'Export GMT'}
          </Button>
          {mode === 'grid' ? (
            <Button variant="ghost" leading={<FileText size={13} />} onClick={toText} disabled={isRunning}>
              {zh ? '批量文本编辑' : 'Bulk text'}
            </Button>
          ) : (
            <Button variant="ghost" leading={<LayoutGrid size={13} />} onClick={applyText} disabled={isRunning}>
              {zh ? '应用并返回卡片' : 'Apply to grid'}
            </Button>
          )}
          <Button variant="outline" leading={<RotateCcw size={13} />} onClick={doReset} disabled={isRunning || saving || !isCustom}>
            {zh ? '恢复默认' : 'Reset to default'}
          </Button>
          <Button leading={<Save size={14} />} onClick={doSave} loading={saving} disabled={isRunning || (!dirty && mode === 'grid')}>
            {zh ? '保存' : 'Save'}
          </Button>
        </div>
      </header>

      <p role="status">{draftStatus === 'error'
        ? (zh ? '本机草稿保存失败，请保存到服务器后再离开。' : 'Local draft failed. Save to the server before leaving.')
        : (zh ? '编辑已在本机暂存并同步到云端（可换设备继续）；点击保存才会更新服务器配置并生效。' : 'Edits are kept on this device and synced to the cloud (continue on any device); click Save to apply them to the server.')}</p>
      {/* ── Stat strip ───────────────────────────────────────────────────── */}
      <div className={styles.summary}>
        <Stat label={zh ? '细胞类型' : 'Cell types'} value={String(rows.length)} />
        <Stat label={zh ? '基因总数' : 'Total genes'} value={String(totalGenes)} />
        <Stat
          label={zh ? '状态' : 'Status'}
          value={dirty ? (zh ? '未保存' : 'Unsaved') : isDefault ? (zh ? '默认' : 'Default') : (zh ? '已保存' : 'Saved')}
          accent={dirty ? 'amber' : undefined}
          last
        />
      </div>

      {isRunning && (
        <div className={`${styles.banner} ${styles.bannerHint}`} role="status">
          <AlertTriangle size={15} color="var(--stain-amber)" />
          <div>{zh
            ? '分析正在运行中，Marker 库当前已锁定为只读状态。请待当前运行完成后再编辑。'
            : 'Pipeline is currently running. The marker library is read-only until the run finishes.'}</div>
        </div>
      )}

      {dirty && !isRunning && (
        <div className={`${styles.banner} ${styles.bannerHint}`}>
          <AlertTriangle size={15} color="var(--stain-amber)" />
          <div>{zh
            ? '有未保存的修改。保存后请到 Progress 重跑 Step 6 让注释生效。'
            : 'You have unsaved changes. Save, then re-run Step 6 from Progress to apply.'}</div>
        </div>
      )}

      {/* ── Editor ───────────────────────────────────────────────────────── */}
      {mode === 'text' ? (
        <section className={styles.textCard}>
          <div className={styles.textHint}>
            {zh
              ? '每行一个细胞类型，格式：名称: 基因1, 基因2, 基因3'
              : 'One cell type per line — Name: GENE1, GENE2, GENE3'}
          </div>
          <Textarea
            value={bulkText}
            onChange={(e) => setBulkText(e.target.value)}
            disabled={isRunning}
            rows={22}
            spellCheck={false}
            style={{ fontFamily: 'var(--ff-mono)', fontSize: 12.5, lineHeight: 1.7 }}
          />
        </section>
      ) : (
        <div className={styles.grid}>
          {rows.map((r) => (
            <CellTypeCard
              key={r.id}
              row={r}
              zh={zh}
              readOnly={isRunning}
              onName={(v) => setName(r.id, v)}
              onRemove={() => removeRow(r.id)}
              onAddGenes={(v) => addGenes(r.id, v)}
              onRemoveGene={(g) => removeGene(r.id, g)}
            />
          ))}
          <button type="button" className={styles.addCard} onClick={addRow} disabled={isRunning}>
            <Plus size={18} />
            <span>{zh ? '添加细胞类型' : 'Add cell type'}</span>
          </button>
        </div>
      )}

      {/* ── Footer hint ──────────────────────────────────────────────────── */}
      <div className={styles.footer}>
        <span className={styles.footerNote}>
          {zh ? '默认库共 ' : 'Default library has '}
          <strong>{Object.keys(defaultLib).length}</strong>
          {zh ? ' 种细胞类型。' : ' cell types. '}
          <button type="button" className={styles.linkBtn} onClick={loadDefaultIntoEditor} disabled={isRunning}>
            {zh ? '把默认库载入编辑器' : 'Load default into editor'}
          </button>
        </span>
      </div>
    </div>
  )
}

// ── Cell-type card ────────────────────────────────────────────────────────────
function CellTypeCard({
  row, zh, readOnly, onName, onRemove, onAddGenes, onRemoveGene,
}: {
  row: Row
  zh: boolean
  readOnly?: boolean
  onName: (v: string) => void
  onRemove: () => void
  onAddGenes: (v: string) => void
  onRemoveGene: (g: string) => void
}) {
  const [geneInput, setGeneInput] = useState('')
  const commit = () => { if (!readOnly && geneInput.trim()) { onAddGenes(geneInput); setGeneInput('') } }
  return (
    <section className={styles.card}>
      <div className={styles.cardHead}>
        <Input
          value={row.name}
          onChange={(e) => onName(e.target.value)}
          disabled={readOnly}
          placeholder={zh ? '细胞类型名称' : 'Cell type name'}
          className={styles.nameInput}
        />
        <button type="button" className={styles.removeBtn} onClick={onRemove} disabled={readOnly} title={zh ? '删除此类型' : 'Remove type'}>
          <X size={14} />
        </button>
      </div>
      <div className={styles.geneWrap}>
        {row.genes.length === 0 && (
          <span className={styles.geneEmpty}>{zh ? '暂无基因' : 'No genes yet'}</span>
        )}
        {row.genes.map((g) => (
          <span key={g} className={styles.geneChip}>
            {g}
            <button type="button" className={styles.geneX} onClick={() => onRemoveGene(g)} disabled={readOnly} aria-label={`remove ${g}`}>
              <X size={11} />
            </button>
          </span>
        ))}
      </div>
      <div className={styles.geneAdd}>
        <Input
          value={geneInput}
          onChange={(e) => setGeneInput(e.target.value)}
          disabled={readOnly}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); commit() }
          }}
          onBlur={commit}
          placeholder={zh ? '输入基因，回车添加（可逗号分隔）' : 'Add gene, Enter (comma-separated ok)'}
          className={styles.geneInput}
        />
      </div>
      <div className={styles.cardFoot}>{row.genes.length} {zh ? '个基因' : 'genes'}</div>
    </section>
  )
}

function Stat({ label, value, accent, last }: { label: string; value: string; accent?: 'amber'; last?: boolean }) {
  return (
    <div className={`${styles.statCell} ${last ? styles.statCellLast : ''}`}>
      <div className={styles.statLabel}>{label}</div>
      <div className={styles.statValue} style={{ color: accent ? `var(--stain-${accent})` : 'var(--ink)' }}>{value}</div>
    </div>
  )
}
