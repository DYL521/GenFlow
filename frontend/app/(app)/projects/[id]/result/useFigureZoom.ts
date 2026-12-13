import { useLayoutEffect, useRef, useState } from 'react'

// Numeric zoom is a fraction of viewer width, including the two toolbar presets.
type Scale = 'fit' | 'native' | number
type Point = { x: number; y: number }
type Anchor = { image: Point; viewport: Point }

export function pinchScale(start: number, ratio: number, fit: number): Scale {
  const width = Math.min(Math.max(6, start), start * ratio)
  return width <= fit + 0.005 ? 'fit' : width
}

function fingers(touches: TouchList) {
  const [a, b] = [touches[0], touches[1]]
  return {
    x: (a.clientX + b.clientX) / 2,
    y: (a.clientY + b.clientY) / 2,
    distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
  }
}

// The fit image can be letterboxed by object-fit: contain.
function bounds(el: HTMLElement) {
  const img = el.querySelector('img')
  if (!img?.naturalWidth) return
  const rect = img.getBoundingClientRect()
  const width = Math.min(rect.width, rect.height * img.naturalWidth / img.naturalHeight)
  const height = width * img.naturalHeight / img.naturalWidth
  if (!width || !height) return
  return { width, height, left: rect.left + (rect.width - width) / 2, top: rect.top + (rect.height - height) / 2 }
}

function anchorAt(el: HTMLElement, point: Point): Anchor | undefined {
  const box = bounds(el)
  if (!box) return
  const rect = el.getBoundingClientRect()
  const clamp = (n: number) => Math.max(0, Math.min(1, n))
  return {
    image: { x: clamp((point.x - box.left) / box.width), y: clamp((point.y - box.top) / box.height) },
    viewport: { x: point.x - rect.left, y: point.y - rect.top },
  }
}

// Use absolute, bounded offsets. Relative scrollBy can compound during
// asynchronous WebKit scrolling, especially when a second finger lifts.
export function boundedOffset(target: number, extent: number, viewport: number) {
  return Math.max(0, Math.min(target, extent - viewport))
}

function position(el: HTMLElement, x: number, y: number) {
  el.scrollLeft = boundedOffset(x, el.scrollWidth, el.clientWidth)
  el.scrollTop = boundedOffset(y, el.scrollHeight, el.clientHeight)
}

function restore(el: HTMLElement, anchor: Anchor) {
  const box = bounds(el)
  if (!box) return
  const rect = el.getBoundingClientRect()
  position(el,
    el.scrollLeft + box.left + box.width * anchor.image.x - rect.left - anchor.viewport.x,
    el.scrollTop + box.top + box.height * anchor.image.y - rect.top - anchor.viewport.y,
  )
}

export function useFigureZoom(index: number) {
  const region = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState<Scale>('fit')
  const applied = useRef<Scale>(scale)
  const pending = useRef<Anchor | undefined>(undefined)

  useLayoutEffect(() => {
    const el = region.current
    if (!el) return
    pending.current = undefined
    let pinch: { image: Point; distance: number; start: number; fit: number } | undefined
    let drag: Point | undefined
    const reset = () => { pinch = undefined; drag = undefined }
    const start = (e: TouchEvent) => {
      reset()
      if (e.touches.length !== 2) return
      const mid = fingers(e.touches)
      const anchor = anchorAt(el, mid)
      const box = bounds(el)
      if (!anchor || !box || mid.distance < 1) return
      if (e.cancelable) e.preventDefault()
      const fit = Math.min(1, el.clientHeight * box.width / (el.clientWidth * box.height))
      pinch = { image: anchor.image, start: box.width / el.clientWidth, distance: mid.distance, fit }
    }
    const move = (e: TouchEvent) => {
      if (pinch && e.touches.length === 2) {
        if (e.cancelable) e.preventDefault()
        const mid = fingers(e.touches)
        const rect = el.getBoundingClientRect()
        const next = pinchScale(pinch.start, mid.distance / pinch.distance, pinch.fit)
        const anchor = { image: pinch.image, viewport: { x: mid.x - rect.left, y: mid.y - rect.top } }
        if (applied.current === next) {
          // A constant-distance two-finger pan can skip React's render.
          pending.current = undefined
          restore(el, anchor)
        } else pending.current = anchor
        setScale(next)
      } else if (drag && e.touches.length === 1) {
        if (e.cancelable) e.preventDefault()
        const { clientX: x, clientY: y } = e.touches[0]
        position(el, el.scrollLeft + drag.x - x, el.scrollTop + drag.y - y)
        drag = { x, y }
      }
    }
    const end = (e: TouchEvent) => {
      if (pinch && e.touches.length === 1) {
        const point = e.touches[0]
        drag = { x: point.clientX, y: point.clientY }
        pinch = undefined
      } else reset()
    }
    let width = el.clientWidth
    let height = el.clientHeight
    const resized = () => width !== el.clientWidth || height !== el.clientHeight
    // WebKit rounds scroll offsets. Keep the original normalized anchor across
    // rotations until a real pan changes the restored position.
    let saved: { image: Point; offset: Point; width: number; height: number; scale: Scale } | undefined
    let restored: Point | undefined
    const remember = () => {
      if (resized()) return
      if (restored && saved?.scale === applied.current && el.scrollLeft === restored.x && el.scrollTop === restored.y) return
      restored = undefined
      const r = el.getBoundingClientRect()
      const image = anchorAt(el, { x: r.left + r.width / 2, y: r.top + r.height / 2 })?.image
      if (image) saved = {
        image, offset: { x: el.scrollLeft, y: el.scrollTop },
        width, height, scale: applied.current,
      }
    }
    const observer = new ResizeObserver(() => {
      if (resized()) {
        reset()
        width = el.clientWidth
        height = el.clientHeight
        if (saved && saved.scale === applied.current) {
          if (width === saved.width && height === saved.height) {
            position(el, saved.offset.x, saved.offset.y)
          } else {
            restore(el, { image: saved.image, viewport: { x: width / 2, y: height / 2 } })
          }
          restored = { x: el.scrollLeft, y: el.scrollTop }
        }
      }
      remember()
    })
    observer.observe(el)
    el.addEventListener('scroll', remember)
    el.addEventListener('touchstart', start, { passive: false })
    el.addEventListener('touchmove', move, { passive: false })
    el.addEventListener('touchend', end)
    el.addEventListener('touchcancel', reset)
    return () => {
      observer.disconnect()
      el.removeEventListener('scroll', remember)
      el.removeEventListener('touchstart', start)
      el.removeEventListener('touchmove', move)
      el.removeEventListener('touchend', end)
      el.removeEventListener('touchcancel', reset)
    }
  }, [index])

  useLayoutEffect(() => {
    applied.current = scale
    if (region.current && pending.current) restore(region.current, pending.current)
    pending.current = undefined
  }, [scale])

  const selectScale = (next: Scale) => {
    const el = region.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    pending.current = anchorAt(el, { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })
    setScale(next)
  }
  return { region, scale, selectScale }
}
