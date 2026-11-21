'use client'
import { useEffect, useState } from 'react'
import { useLang } from '@/lib/i18n'
import { Button } from '@/components/primitives/Button'

export function ResultImage({ src, alt, height = 420, natural = false }: { src: string; alt: string; height?: number; natural?: boolean }) {
  const { lang } = useLang()
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => { setFailed(false); setAttempt(0) }, [src])
  if (failed) return <div role="status" style={{ padding: 24, textAlign: 'center' }}><p>{lang === 'zh' ? '图件尚未生成或加载失败，未显示替代数据。' : 'Figure unavailable or failed to load. No substitute data is shown.'}</p><Button variant="outline" onClick={() => { setAttempt(n => n + 1); setFailed(false) }}>{lang === 'zh' ? '重试加载' : 'Retry'}</Button></div>
  // eslint-disable-next-line @next/next/no-img-element -- figures come from the backend API at runtime with unknown sizes
  return <img src={attempt ? src + (src.includes('?') ? '&' : '?') + 'retry=' + attempt : src} alt={alt} loading="lazy" onError={() => setFailed(true)} style={{ width: '100%', height: natural ? 'auto' : height, objectFit: 'contain', display: 'block' }} />
}
