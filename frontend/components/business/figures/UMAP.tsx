'use client'
import { MOCK_UMAP, MOCK_CLUSTERS } from '@/lib/mock/annotation'

interface Props {
  height?: number
  highlight?: string | null
  onSelect?: (id: string) => void
  showLabels?: boolean
}

function rng(seed: number) {
  let s = seed
  return () => {
    s = (s * 9301 + 49297) % 233280
    return s / 233280
  }
}

export function UMAP({ height = 360, highlight, onSelect, showLabels = true }: Props) {
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="xMidYMid meet" style={{ width: '100%', height }}>
      {MOCK_CLUSTERS.map((c) => {
        const node = MOCK_UMAP[c.id]
        if (!node) return null
        const r = rng(parseInt(c.id.slice(1)) + 1)
        const dots = Array.from({ length: node.n }, () => {
          const angle = r() * Math.PI * 2
          const radius = r() * 6 * (0.5 + r() * 0.5)
          return { dx: Math.cos(angle) * radius, dy: Math.sin(angle) * radius }
        })
        const isOther = highlight && highlight !== c.id
        return (
          <g key={c.id} onClick={() => onSelect?.(c.id)} style={{ cursor: onSelect ? 'pointer' : 'default' }}>
            {dots.map((d, i) => (
              <circle
                key={i}
                cx={node.x + d.dx}
                cy={node.y + d.dy}
                r={0.5}
                fill={node.color}
                opacity={isOther ? 0.18 : 0.85}
              />
            ))}
            {showLabels && (
              <text
                x={node.x}
                y={node.y}
                textAnchor="middle"
                dominantBaseline="middle"
                fontSize="2.4"
                fontFamily="var(--ff-mono)"
                fill="var(--ink)"
                opacity={isOther ? 0.4 : 0.9}
                pointerEvents="none"
              >
                {c.id.slice(1)}
              </text>
            )}
          </g>
        )
      })}
    </svg>
  )
}
