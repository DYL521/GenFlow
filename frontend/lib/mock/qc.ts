// Deterministic mock distributions for QC violin preview.

export interface QCDist {
  metric: 'nFeature' | 'nCount' | 'percent_mt'
  unit?: string
  values: number[] // log-space friendly raw values
  defaultLower: number
  defaultUpper: number
  min: number
  max: number
}

function rng(seed: number) {
  let s = seed
  return () => {
    s = (s * 9301 + 49297) % 233280
    return s / 233280
  }
}

function lognormal(mean: number, sigma: number, rand: () => number): number {
  const u1 = Math.max(1e-9, rand())
  const u2 = rand()
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2)
  return Math.exp(mean + sigma * z)
}

export function generateMockQC(): QCDist[] {
  const r = rng(42)
  const N = 800
  const nFeature: number[] = []
  const nCount: number[] = []
  const mt: number[] = []
  for (let i = 0; i < N; i++) {
    nFeature.push(Math.round(lognormal(7.6, 0.45, r)))
    nCount.push(Math.round(lognormal(9.0, 0.6, r)))
    mt.push(Math.min(50, Math.max(0, lognormal(2.5, 0.6, r))))
  }
  return [
    { metric: 'nFeature', values: nFeature, defaultLower: 200, defaultUpper: 5000, min: 0, max: 8000 },
    { metric: 'nCount', values: nCount, defaultLower: 500, defaultUpper: 40000, min: 0, max: 60000 },
    { metric: 'percent_mt', unit: '%', values: mt, defaultLower: 0, defaultUpper: 20, min: 0, max: 50 },
  ]
}

export function keptFraction(d: QCDist, lower: number, upper: number): number {
  let kept = 0
  for (const v of d.values) {
    if (v >= lower && v <= upper) kept++
  }
  return kept / d.values.length
}
