export function safeReturnPath(value: string | null): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || /[\\\r\n]/.test(value)) return '/bench'
  const path = value.split(/[?#]/)[0]
  return ['/login', '/register'].includes(path) ? '/bench' : value
}
