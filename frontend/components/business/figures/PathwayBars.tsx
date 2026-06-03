'use client'

const TERMS = [
  { name: 'Extracellular matrix organization', score: 0.92 },
  { name: 'TNF signaling pathway', score: 0.88 },
  { name: 'Cytokine-cytokine receptor interaction', score: 0.85 },
  { name: 'Leukocyte migration', score: 0.79 },
  { name: 'Collagen fibril organization', score: 0.74 },
  { name: 'PI3K-AKT signaling pathway', score: 0.68 },
]

export function PathwayBars() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {TERMS.map((t) => (
        <div key={t.name} style={{ display: 'grid', gridTemplateColumns: '1fr 64px', gap: 16, alignItems: 'center' }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13, color: 'var(--ink)', marginBottom: 6, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {t.name}
            </div>
            <div style={{ height: 6, background: 'var(--surface-2)', borderRadius: 99, overflow: 'hidden' }}>
              <div style={{ width: `${t.score * 100}%`, height: '100%', background: 'var(--primary)', borderRadius: 99 }} />
            </div>
          </div>
          <span style={{ fontFamily: 'var(--ff-mono)', fontSize: 12, textAlign: 'right', color: 'var(--ink-mid)' }}>
            {t.score.toFixed(2)}
          </span>
        </div>
      ))}
    </div>
  )
}
