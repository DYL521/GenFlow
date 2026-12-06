'use client'
import { useState } from 'react'
import { useLang } from '@/lib/i18n'
import { downloadProjectAsset } from '@/lib/protected-assets'
import { toastBus } from '@/lib/toast-bus'

export function AssetDownload({ src, filename, className, children }: {
  src: string; filename: string; className?: string; children: React.ReactNode
}) {
  const [loading, setLoading] = useState(false)
  const { lang } = useLang()
  return <button type="button" className={className} disabled={loading} aria-busy={loading} onClick={async () => {
    setLoading(true)
    try { await downloadProjectAsset(src, filename) }
    catch { toastBus.emit({ type: 'error', message: lang === 'zh' ? '下载失败，请重试。' : 'Download failed. Please retry.' }) }
    finally { setLoading(false) }
  }}>{children}</button>
}
