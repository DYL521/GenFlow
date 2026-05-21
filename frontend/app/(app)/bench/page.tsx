'use client'
import { Card } from '@/components/primitives/Card'
import { useT } from '@/lib/i18n'

export default function BenchPage() {
  const t = useT()
  return (
    <div>
      <h1 className="t-display" style={{ fontSize: 'var(--t-32)', marginBottom: 'var(--s-3)' }}>
        {t('nav.home')}
      </h1>
      <Card>
        <p style={{ margin: 0, color: 'var(--ink-mid)' }}>
          Bench placeholder — see M2 Task 16.
        </p>
      </Card>
    </div>
  )
}
