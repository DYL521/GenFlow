// Bench attention cards (待审核 / 失败修复 等)

export interface AttentionItem {
  id: string
  kind: 'review' | 'failed' | 'warning'
  title: { zh: string; en: string }
  subtitle: { zh: string; en: string }
  cta: { zh: string; en: string }
  href: string
}
