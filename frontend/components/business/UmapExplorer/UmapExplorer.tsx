'use client'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Crosshair, Download, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react'
import { api } from '@/lib/api'
import { CHART_PALETTES } from '@/lib/report-charts'

type UmapCoordsPayload = {
  n_cells: number
  x: number[]
  y: number[]
  barcodes: string[]
  cell_types: string[]
  ct_idx: number[]
  groups: string[]
  grp_idx: number[]
  samples: string[]
  smp_idx: number[]
}

function pointInPoly(px: number, py: number, poly: [number, number][]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]
    const [xj, yj] = poly[j]
    const hit = ((yi > py) !== (yj > py)) && (px < ((xj - xi) * (py - yi)) / ((yj - yi) || 1e-12) + xi)
    if (hit) inside = !inside
  }
  return inside
}

export function UmapExplorer({
  projectId,
  lang,
  colors,
}: {
  projectId: string
  lang: 'zh' | 'en'
  colors?: string[]
}) {
  const zh = lang === 'zh'
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [data, setData] = useState<UmapCoordsPayload | null>(null)
  const [colorBy, setColorBy] = useState<'cell_type' | 'group' | 'sample'>('cell_type')
  const [lassoMode, setLassoMode] = useState(false)
  const [lassoPoints, setLassoPoints] = useState<[number, number][]>([])
  const [selectedIdx, setSelectedIdx] = useState<number[]>([])
  const [zoom, setZoom] = useState(1)
  const [offset, setOffset] = useState<[number, number]>([0, 0])
  const dragRef = useRef<{ active: boolean; x: number; y: number } | null>(null)

  useEffect(() => {
    let alive = true
    api.get<UmapCoordsPayload>(`/api/projects/${projectId}/umap-coords`)
      .then((r) => { if (alive) setData(r.data) })
      .catch(() => { if (alive) setData(null) })
    return () => { alive = false }
  }, [projectId])

  const palette = useMemo(
    () => (colors && colors.length > 0 ? colors : CHART_PALETTES[2].colors),
    [colors],
  )

  const bounds = useMemo(() => {
    if (!data || data.n_cells === 0) return { minX: -1, maxX: 1, minY: -1, maxY: 1 }
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
    for (let i = 0; i < data.n_cells; i++) {
      if (data.x[i] < minX) minX = data.x[i]
      if (data.x[i] > maxX) maxX = data.x[i]
      if (data.y[i] < minY) minY = data.y[i]
      if (data.y[i] > maxY) maxY = data.y[i]
    }
    return { minX, maxX: maxX === minX ? minX + 1 : maxX, minY, maxY: maxY === minY ? minY + 1 : maxY }
  }, [data])

  const toCanvas = useCallback(
    (ux: number, uy: number, w: number, h: number): [number, number] => {
      const pad = 28
      const nx = (ux - bounds.minX) / (bounds.maxX - bounds.minX)
      const ny = 1 - (uy - bounds.minY) / (bounds.maxY - bounds.minY)
      const cx = pad + nx * (w - pad * 2)
      const cy = pad + ny * (h - pad * 2)
      return [(cx - w / 2) * zoom + w / 2 + offset[0], (cy - h / 2) * zoom + h / 2 + offset[1]]
    },
    [bounds, zoom, offset],
  )

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !data) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const w = canvas.width
    const h = canvas.height
    ctx.clearRect(0, 0, w, h)

    const idxArr = colorBy === 'cell_type' ? data.ct_idx : colorBy === 'group' ? data.grp_idx : data.smp_idx
    const selSet = selectedIdx.length > 0 ? new Set(selectedIdx) : null
    const ptRadius = data.n_cells > 20000 ? 1.4 : 2.1

    for (let i = 0; i < data.n_cells; i++) {
      const [px, py] = toCanvas(data.x[i], data.y[i], w, h)
      if (px < -4 || px > w + 4 || py < -4 || py > h + 4) continue
      const c = palette[idxArr[i] % palette.length]
      ctx.globalAlpha = selSet ? (selSet.has(i) ? 0.95 : 0.14) : 0.78
      ctx.fillStyle = c
      ctx.beginPath()
      ctx.arc(px, py, ptRadius, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.globalAlpha = 1

    if (lassoPoints.length > 1) {
      ctx.strokeStyle = '#6366f1'
      ctx.lineWidth = 1.8
      ctx.setLineDash([5, 4])
      ctx.beginPath()
      ctx.moveTo(lassoPoints[0][0], lassoPoints[0][1])
      for (let i = 1; i < lassoPoints.length; i++) ctx.lineTo(lassoPoints[i][0], lassoPoints[i][1])
      ctx.closePath()
      ctx.stroke()
      ctx.setLineDash([])
    }
  }, [data, colorBy, palette, toCanvas, lassoPoints, selectedIdx])

  const lassoBreakdown = useMemo(() => {
    if (!data || selectedIdx.length === 0) return []
    const counts = new Map<string, number>()
    for (const i of selectedIdx) {
      const lbl = data.cell_types[data.ct_idx[i]] ?? 'Unknown'
      counts.set(lbl, (counts.get(lbl) ?? 0) + 1)
    }
    return Array.from(counts.entries())
      .map(([label, count]) => ({ label, count, pct: ((100 * count) / selectedIdx.length).toFixed(1) }))
      .sort((a, b) => b.count - a.count)
  }, [data, selectedIdx])

  if (!data || data.n_cells === 0) return null

  const labels = colorBy === 'cell_type' ? data.cell_types : colorBy === 'group' ? data.groups : data.samples

  const exportLassoCsv = () => {
    if (!selectedIdx.length) return
    const lines = ['barcode,umap_1,umap_2,cell_type,group,sample']
    for (const i of selectedIdx) {
      lines.push([
        data.barcodes[i],
        data.x[i],
        data.y[i],
        data.cell_types[data.ct_idx[i]],
        data.groups[data.grp_idx[i]],
        data.samples[data.smp_idx[i]],
      ].join(','))
    }
    const blob = new Blob([lines.join('\n') + '\n'], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `umap_lasso_${selectedIdx.length}_cells.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div style={{ marginTop: 18, padding: 14, borderRadius: 12, border: '1px solid var(--line-2, #e2e8f0)', background: 'var(--bg-0, transparent)' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 10 }}>
        <div>
          <strong style={{ fontSize: 14 }}>{zh ? '交互式 UMAP 浏览器与套索 (Lasso) 框选' : 'Interactive UMAP Explorer & Lasso Selection'}</strong>
          <span style={{ marginLeft: 8, fontSize: 12, color: 'var(--ink-2, #64748b)' }}>
            {data.n_cells.toLocaleString()} {zh ? '个细胞' : 'cells'}
          </span>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          <select
            value={colorBy}
            onChange={(e) => setColorBy(e.target.value as 'cell_type' | 'group' | 'sample')}
            style={{ padding: '4px 8px', borderRadius: 6, fontSize: 12, border: '1px solid var(--line-2, #cbd5e1)', background: 'var(--bg-1, transparent)', color: 'inherit' }}
          >
            <option value="cell_type">{zh ? '按细胞类型着色' : 'Color by cell type'}</option>
            <option value="group">{zh ? '按实验分组着色' : 'Color by group'}</option>
            <option value="sample">{zh ? '按样本着色' : 'Color by sample'}</option>
          </select>
          <button
            type="button"
            onClick={() => { setLassoMode((v) => !v); setLassoPoints([]) }}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 4, padding: '4px 10px', borderRadius: 6, fontSize: 12, cursor: 'pointer',
              border: '1px solid var(--line-2, #cbd5e1)',
              background: lassoMode ? 'var(--stain-indigo, #6366f1)' : 'transparent',
              color: lassoMode ? '#fff' : 'inherit',
            }}
          >
            <Crosshair size={12} />
            {lassoMode ? (zh ? '套索框选中' : 'Lasso active') : (zh ? '套索框选' : 'Lasso select')}
          </button>
          <button type="button" onClick={() => setZoom((z) => Math.min(8, z * 1.3))} aria-label="Zoom in" style={{ padding: '4px 7px', borderRadius: 6, border: '1px solid var(--line-2, #cbd5e1)', background: 'transparent', color: 'inherit', cursor: 'pointer' }}>
            <ZoomIn size={13} />
          </button>
          <button type="button" onClick={() => setZoom((z) => Math.max(0.5, z / 1.3))} aria-label="Zoom out" style={{ padding: '4px 7px', borderRadius: 6, border: '1px solid var(--line-2, #cbd5e1)', background: 'transparent', color: 'inherit', cursor: 'pointer' }}>
            <ZoomOut size={13} />
          </button>
          <button
            type="button"
            onClick={() => { setZoom(1); setOffset([0, 0]); setSelectedIdx([]); setLassoPoints([]) }}
            aria-label="Reset view"
            style={{ padding: '4px 7px', borderRadius: 6, border: '1px solid var(--line-2, #cbd5e1)', background: 'transparent', color: 'inherit', cursor: 'pointer' }}
          >
            <RotateCcw size={13} />
          </button>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 210px', gap: 12, alignItems: 'start' }}>
        <canvas
          ref={canvasRef}
          width={760}
          height={440}
          style={{ width: '100%', height: 380, borderRadius: 8, border: '1px solid var(--line-2, #e2e8f0)', cursor: lassoMode ? 'crosshair' : 'grab', display: 'block' }}
          onMouseDown={(e) => {
            const rect = e.currentTarget.getBoundingClientRect()
            const px = ((e.clientX - rect.left) / rect.width) * e.currentTarget.width
            const py = ((e.clientY - rect.top) / rect.height) * e.currentTarget.height
            if (lassoMode) {
              setLassoPoints([[px, py]])
              dragRef.current = { active: true, x: px, y: py }
            } else {
              dragRef.current = { active: true, x: e.clientX, y: e.clientY }
            }
          }}
          onMouseMove={(e) => {
            if (!dragRef.current?.active) return
            const rect = e.currentTarget.getBoundingClientRect()
            if (lassoMode) {
              const px = ((e.clientX - rect.left) / rect.width) * e.currentTarget.width
              const py = ((e.clientY - rect.top) / rect.height) * e.currentTarget.height
              setLassoPoints((pts) => [...pts, [px, py]])
            } else {
              const dx = e.clientX - dragRef.current.x
              const dy = e.clientY - dragRef.current.y
              dragRef.current = { active: true, x: e.clientX, y: e.clientY }
              setOffset(([ox, oy]) => [ox + dx, oy + dy])
            }
          }}
          onMouseUp={(e) => {
            if (!dragRef.current?.active) return
            dragRef.current = null
            if (lassoMode && lassoPoints.length >= 3) {
              const w = e.currentTarget.width
              const h = e.currentTarget.height
              const hit: number[] = []
              for (let i = 0; i < data.n_cells; i++) {
                const [px, py] = toCanvas(data.x[i], data.y[i], w, h)
                if (pointInPoly(px, py, lassoPoints)) hit.push(i)
              }
              setSelectedIdx(hit)
            }
          }}
        />
        <div style={{ fontSize: 12, maxHeight: 380, overflowY: 'auto' }}>
          <div style={{ fontWeight: 600, marginBottom: 6 }}>{zh ? '图例' : 'Legend'}</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 12 }}>
            {labels.map((lbl, idx) => (
              <div key={lbl || idx} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ width: 9, height: 9, borderRadius: '50%', background: palette[idx % palette.length], flexShrink: 0 }} />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{lbl || '—'}</span>
              </div>
            ))}
          </div>
          {selectedIdx.length > 0 && (
            <div style={{ paddingTop: 10, borderTop: '1px solid var(--line-2, #e2e8f0)' }}>
              <div style={{ fontWeight: 600, marginBottom: 4 }}>
                {zh ? `套索选中：${selectedIdx.length.toLocaleString()} 细胞` : `Lasso: ${selectedIdx.length.toLocaleString()} cells`}
              </div>
              {lassoBreakdown.slice(0, 6).map((row) => (
                <div key={row.label} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--ink-2, #64748b)' }}>
                  <span>{row.label}</span>
                  <span>{row.pct}%</span>
                </div>
              ))}
              <button
                type="button"
                onClick={exportLassoCsv}
                style={{
                  marginTop: 8, width: '100%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5,
                  padding: '5px 8px', borderRadius: 6, fontSize: 11, cursor: 'pointer',
                  border: '1px solid var(--line-2, #cbd5e1)', background: 'transparent', color: 'inherit',
                }}
              >
                <Download size={12} />
                {zh ? '导出选中细胞 CSV' : 'Export selected CSV'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
