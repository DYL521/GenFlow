import { api, assetUrl } from './api'

const MAX_CACHED_ASSETS = 40
const blobCache = new Map<string, Blob>()
const inFlight = new Map<string, Promise<Blob>>()
let cachedToken: string | null = null

function currentToken(): string {
  try {
    return typeof localStorage !== 'undefined' ? (localStorage.getItem('token') ?? '') : ''
  } catch {
    return ''
  }
}

export function clearProtectedAssetCache(): void {
  blobCache.clear()
  inFlight.clear()
}

/** Only send credentials to project assets on the configured API origin. */
export function projectAssetPath(src: string): string {
  const base = new URL(assetUrl('/'), window.location.origin)
  const target = new URL(src, window.location.origin)
  if (target.origin !== base.origin || !target.pathname.startsWith('/api/projects/')) {
    throw new Error('Invalid project asset URL')
  }
  return target.pathname + target.search
}

export async function fetchProjectAsset(
  src: string,
  signal?: AbortSignal,
  opts?: { bypassCache?: boolean },
): Promise<Blob> {
  const path = projectAssetPath(src)
  const token = currentToken()
  if (cachedToken !== null && cachedToken !== token) {
    clearProtectedAssetCache()
  }
  cachedToken = token

  const cacheKey = `${token}\0${path}`
  if (!opts?.bypassCache) {
    const hit = blobCache.get(cacheKey)
    if (hit) return hit
    const pending = inFlight.get(cacheKey)
    if (pending) return pending
  } else {
    blobCache.delete(cacheKey)
  }

  const req = api
    .get<Blob>(path, { responseType: 'blob', signal })
    .then((response) => {
      if (blobCache.size >= MAX_CACHED_ASSETS) {
        const oldest = blobCache.keys().next().value
        if (oldest !== undefined) blobCache.delete(oldest)
      }
      blobCache.set(cacheKey, response.data)
      return response.data
    })
    .finally(() => {
      if (inFlight.get(cacheKey) === req) inFlight.delete(cacheKey)
    })

  inFlight.set(cacheKey, req)
  return req
}

export async function downloadProjectAsset(src: string, filename: string): Promise<void> {
  const blob = await fetchProjectAsset(src)
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
}
