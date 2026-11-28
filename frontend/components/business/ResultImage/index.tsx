'use client'
import { useEffect, useRef, useState } from 'react'
import { useLang } from '@/lib/i18n'
import { Button } from '@/components/primitives/Button'
import { fetchProjectAsset } from '@/lib/protected-assets'

const STATUS_STYLE: React.CSSProperties = {
  color: '#334155',
  fontSize: 12,
  lineHeight: 1.6,
}

export function ResultImage({ src, alt, height = 420, natural = false, actualSize = false, eager = false }: {
  src: string; alt: string; height?: number; natural?: boolean; actualSize?: boolean; eager?: boolean
}) {
  const { lang } = useLang()
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<{ src: string; url: string } | null>(null)
  const [visible, setVisible] = useState(eager)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (visible) return
    const reveal = () => setVisible(true)
    window.addEventListener('beforeprint', reveal)
    window.addEventListener('genflow:preload-figures', reveal)
    if (!ref.current) {
      return () => {
        window.removeEventListener('beforeprint', reveal)
        window.removeEventListener('genflow:preload-figures', reveal)
      }
    }
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true)
      return () => {
        window.removeEventListener('beforeprint', reveal)
        window.removeEventListener('genflow:preload-figures', reveal)
      }
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setVisible(true); observer.disconnect() }
    }, { rootMargin: '600px' })
    observer.observe(ref.current)
    return () => {
      observer.disconnect()
      window.removeEventListener('beforeprint', reveal)
      window.removeEventListener('genflow:preload-figures', reveal)
    }
  }, [visible])
  useEffect(() => { setFailed(false); setAttempt(0) }, [src])
  useEffect(() => {
    if (!visible) return
    const controller = new AbortController()
    let url: string | undefined
    setLoaded(null)
    void fetchProjectAsset(src, controller.signal, { bypassCache: attempt > 0 }).then(blob => {
      if (controller.signal.aborted) return
      url = URL.createObjectURL(blob)
      setLoaded({ src, url })
    }).catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url) }
  }, [src, attempt, visible])
  if (failed) return (
    <div role="status" style={{ ...STATUS_STYLE, padding: 24, textAlign: 'center', background: '#f8fafc', borderRadius: 4 }}>
      <p style={{ margin: '0 0 10px' }}>{lang === 'zh' ? '图件尚未生成或加载失败，未显示替代数据。' : 'Figure unavailable or failed to load. No substitute data is shown.'}</p>
      <Button
        variant="outline"
        style={{ color: '#182b3c', borderColor: '#cbd5e1', background: '#ffffff' }}
        onClick={() => { setAttempt(n => n + 1); setFailed(false) }}
      >
        {lang === 'zh' ? '重试加载' : 'Retry'}
      </Button>
    </div>
  )
  const url = loaded?.src === src ? loaded.url : undefined
  return <div ref={ref} style={{ minHeight: url ? undefined : height, display: url ? undefined : 'grid', placeItems: url ? undefined : 'center' }}>
    {/* eslint-disable-next-line @next/next/no-img-element -- authenticated blob URL; backend dimensions are unknown */}
    <img src={url} data-asset-src={src} alt={alt} onError={() => { if (url) setFailed(true) }} style={{ width: actualSize ? 'auto' : '100%', maxWidth: actualSize ? 'none' : undefined, height: natural ? 'auto' : height, objectFit: 'contain', display: url ? 'block' : 'none' }} />
    {!url && <span data-asset-loading role="status" style={STATUS_STYLE}>{lang === 'zh' ? '正在加载图件…' : 'Loading figure…'}</span>}
  </div>
}
