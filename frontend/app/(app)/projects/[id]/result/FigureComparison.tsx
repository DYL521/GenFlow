import { useRef, useState } from 'react'
import { ArrowLeftRight, Download } from 'lucide-react'
import { Modal } from '@/components/primitives/Modal'
import { Button } from '@/components/primitives/Button'
import { AssetDownload } from '@/components/business/AssetDownload'
import { ResultImage } from '@/components/business/ResultImage'
import { filenameFromSrc } from './report-format'
import styles from './comparison.module.css'

export type Plate = { src: string; alt: string; caption: string }
export type Comparison = { items: Plate[]; initial: [number, number] }

export function comparisonSet(current: Plate, chapter: Plate[], report: Plate[]): Comparison {
  const items = [current]
  const seen = new Set([current.src])
  for (const item of [...chapter, ...report]) {
    if (seen.has(item.src)) continue
    items.push(item)
    seen.add(item.src)
  }
  const next = chapter[chapter.findIndex(p => p.src === current.src) + 1]
  const candidate = next && next.src !== current.src ? next : chapter.find(p => p.src !== current.src)
  return { items, initial: [0, candidate ? items.indexOf(candidate) : -1] }
}

export function FigureComparison({ items, initial, close, zh }: Comparison & { close: () => void; zh: boolean }) {
  const [pair, setPair] = useState(initial)
  const [zoom, setZoom] = useState(100)
  const [linked, setLinked] = useState(false)
  const panes = useRef<(HTMLDivElement | null)[]>([])
  const driver = useRef(0)
  const sync = (side: number) => {
    const from = panes.current[side]
    const to = panes.current[1 - side]
    if (!from || !to || driver.current !== side) return
    to.scrollLeft = from.scrollLeft / Math.max(1, from.scrollWidth - from.clientWidth) * (to.scrollWidth - to.clientWidth)
    to.scrollTop = from.scrollTop / Math.max(1, from.scrollHeight - from.clientHeight) * (to.scrollHeight - to.clientHeight)
  }
  const reset = () => panes.current.forEach(el => el?.scrollTo(0, 0))
  return (
    <Modal open size="compare" title={zh ? '图件对比' : 'Compare figures'} onClose={close}>
      <div className={styles.bar}>
        <div className={styles.zoom} role="group" aria-label={zh ? '两图显示宽度' : 'Width of both figures'}>
          {[100, 150, 200].map(value => (
            <button type="button" key={value} aria-pressed={zoom === value}
              onClick={() => { reset(); setZoom(value) }}>{value}%</button>
          ))}
        </div>
        <label><input type="checkbox" checked={linked} disabled={pair[1] < 0} onChange={e => {
          setLinked(e.target.checked)
          if (e.target.checked) sync(driver.current)
        }} />{zh ? '联动滚动' : 'Sync scrolling'}</label>
        <Button variant="outline" disabled={pair[1] < 0} leading={<ArrowLeftRight size={16} />}
          onClick={() => { reset(); setPair([pair[1], pair[0]]) }}>{zh ? '交换两图' : 'Swap figures'}</Button>
      </div>
      <p className={styles.note}>{zh ? '按各自图框宽度缩放。联动仅同步相对滚动位置，请分别核对坐标轴、色标与分组。'
        : 'Zoom is relative to each pane. Sync follows scroll position only. Check each axis, color scale and group separately.'}</p>
      <div className={styles.grid}>
        {pair.map((index, side) => {
          const plate = items[index]
          const letter = side ? 'B' : 'A'
          const name = (zh ? '选择图件 ' : 'Choose figure ') + letter
          return (
            <section key={letter} className={styles.panel}>
              <label className={styles.select}><b>{letter}</b>
                <select value={index} aria-label={name} onChange={e => {
                  const value = Number(e.target.value)
                  reset()
                  setPair(side ? [pair[0], value] : [value, pair[1]])
                }}>
                  {!plate && <option value={-1} disabled>{zh ? '选择对比图件' : 'Select a figure'}</option>}
                  {items.map((item, i) => (
                    <option key={item.src} value={i} disabled={i === pair[1 - side]}>{item.alt} · {filenameFromSrc(item.src)}</option>
                  ))}
                </select>
              </label>
              {plate ? <>
                <div className={styles.canvas} ref={el => { panes.current[side] = el }}
                  role="region" aria-label={letter + ' · ' + plate.alt} tabIndex={0}
                  onWheel={() => { driver.current = side }} onPointerDown={() => { driver.current = side }}
                  onKeyDown={() => { driver.current = side }} onScroll={() => { if (linked) sync(side) }}>
                  <div style={{ width: zoom + '%' }}><ResultImage key={plate.src} src={plate.src} alt={plate.alt} natural eager /></div>
                </div>
                <p>{plate.caption}</p>
                <footer><code>{filenameFromSrc(plate.src)}</code>
                  <AssetDownload key={plate.src} src={plate.src} filename={filenameFromSrc(plate.src)}>
                    <Download size={15} />{zh ? '下载原图' : 'Original'} {letter}
                  </AssetDownload>
                </footer>
              </> : <p>{items.length > 1 ? (zh ? '本节没有其他图件，可从上方选择其他章节的图。' : 'Choose a figure from another section above.')
                : (zh ? '当前报告没有其他可对比的静态图件。' : 'No other static figures are available.')}</p>}
            </section>
          )
        })}
      </div>
    </Modal>
  )
}
