'use client'
import { useEffect, useRef } from 'react'
import * as echarts from 'echarts'
import { specToEChartsOption, type ChartSpec, type Row } from '@/lib/chart-spec'

// Generic renderer: any ChartSpec + rows → an ECharts chart. Re-renders on spec
// change (so label/threshold edits are live) and resizes with its container.
export function DataChart({ spec, rows, height = 380 }: { spec: ChartSpec; rows: Row[]; height?: number }) {
  const elRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<echarts.ECharts | null>(null)

  useEffect(() => {
    if (!elRef.current) return
    // SVG renderer: the chart is a serializable <svg> (not a canvas), so it
    // survives the report's offline-HTML export as a crisp static figure.
    const chart = echarts.init(elRef.current, null, { renderer: 'svg' })
    chartRef.current = chart
    const ro = new ResizeObserver(() => chart.resize())
    ro.observe(elRef.current)
    return () => { ro.disconnect(); chart.dispose(); chartRef.current = null }
  }, [])

  useEffect(() => {
    chartRef.current?.setOption(specToEChartsOption(spec, rows), true)
  }, [spec, rows])

  return <div ref={elRef} style={{ width: '100%', height }} />
}
