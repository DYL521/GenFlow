import { useEffect, useState } from 'react'

export function reviewFailure(status: number, zh: boolean) {
  if (status === 401 || status === 403) return zh ? '访问权限不足，请联系分享人。' : 'Access denied. Contact the sender.'
  if (status === 404 || status === 410) return zh ? '资源不存在或链接已失效。' : 'Resource not found or link expired.'
  if (status === 0) return zh ? '连接失败，请检查网络。' : 'Connection failed. Check your network.'
  return zh ? '服务暂时不可用，请稍后重试。' : 'Service unavailable. Try again later.'
}

// Keep review data local to this page. Never show a previous URL's response
// under a newly selected filename, even before effect cleanup runs.
export function useReviewResource<T>(url: string | null) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<{ url: string; attempt: number; data?: T; error?: number }>()
  useEffect(() => {
    if (!url) return
    const controller = new AbortController()
    async function load(path: string) {
      let failure = 0
      try {
        const response = await fetch(path, { signal: controller.signal, cache: 'no-store' })
        failure = response.ok ? 502 : response.status
        if (!response.ok) throw new Error()
        const data = await response.json()
        if (!data) throw new Error()
        if (!controller.signal.aborted) setResult({ url: path, attempt, data })
      } catch {
        if (!controller.signal.aborted) setResult({ url: path, attempt, error: failure })
      }
    }
    void load(url)
    return () => controller.abort()
  }, [url, attempt])
  const current = result?.url === url && result?.attempt === attempt ? result : undefined
  return { data: current?.data, error: current?.error, retry: () => setAttempt(n => n + 1) }
}
