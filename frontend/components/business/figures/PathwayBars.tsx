'use client'

const TERMS = [
  { name: 'TNF signaling via NFkB', score: 28 },
  { name: 'Interferon-α response', score: 24 },
  { name: 'Interferon-γ response', score: 22 },
  { name: 'Inflammatory response', score: 19 },
  { name: 'ECM organization', score: 17 },
  { name: 'Apoptosis', score: 14 },
  { name: 'Hypoxia', score: 12 },
  { name: 'Complement', score: 9 },
  { name: 'Coagulation', score: 7 },
  { name: 'IL6-JAK-STAT3 signaling', score: 6 },
]

export function PathwayBars() {
  const max = Math.max(...TERMS.map((t) => t.score))
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {TERMS.map((t) => (
        <div key={t.name} style={{ display: 'grid', gridTemplateColumns: '180px 1fr 40px', gap: 12, alignItems: 'center' }}>
          <span style={{ fontSize: 12, color: 'var(--ink)' }}>{t.name}</span>
          <div style={{ height: 12, background: 'var(--ink-overlay)', borderRadius: 6, overflow: 'hidden' }}>
            <div
              style={{
                height: '100%',
                width: `${(t.score / max) * 100}%`,
                background: 'linear-gradient(90deg, var(--stain-jade), var(--stain-indigo))',
                borderRadius: 6,
              }}
            />
          </div>
          <span style={{ fontFamily: 'var(--ff-mono)', fontSize: 11, color: 'var(--ink-dim)' }}>
            -log₁₀p
          </span>
        </div>
      ))}
    </div>
  )
}
