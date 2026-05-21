// Mock data for Bench attention cards (待审核 / 失败修复 等)

export interface AttentionItem {
  id: string
  kind: 'review' | 'failed' | 'warning'
  title: { zh: string; en: string }
  subtitle: { zh: string; en: string }
  cta: { zh: string; en: string }
  href: string
}

export const MOCK_ATTENTION: AttentionItem[] = [
  {
    id: 'att_1',
    kind: 'review',
    title: { zh: '等待人工注释审核', en: 'Awaiting annotation review' },
    subtitle: { zh: 'COVID-19 BALF · 12 簇 · 3 个低置信', en: 'COVID-19 BALF · 12 clusters · 3 low-confidence' },
    cta: { zh: '开始审核', en: 'Start review' },
    href: '/projects/proj_demo_ann/annotation',
  },
  {
    id: 'att_2',
    kind: 'failed',
    title: { zh: '运行失败 — 需修复', en: 'Run failed — needs fix' },
    subtitle: { zh: '肺腺癌 · Step 4 批次矫正失败', en: 'Lung adenocarcinoma · Step 4 batch correction failed' },
    cta: { zh: '查看错误', en: 'Inspect error' },
    href: '/projects/proj_demo_fail/progress',
  },
]
