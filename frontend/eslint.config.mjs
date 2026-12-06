import nextCoreWebVitals from 'eslint-config-next/core-web-vitals'
import nextTypescript from 'eslint-config-next/typescript'

const config = [
  {
    ignores: ['.next/**', 'out/**', 'node_modules/**', 'tests/**', 'next-env.d.ts'],
  },
  ...nextCoreWebVitals,
  ...nextTypescript,
  {
    rules: {
      '@next/next/no-page-custom-font': 'off',
      // React 19 Compiler rules introduced in eslint-config-next 16; this app runs React 18
      // and intentionally syncs localStorage / SSR-safe client state inside effects.
      'react-hooks/set-state-in-effect': 'off',
      'react-hooks/refs': 'off',
      '@next/next/no-location-assign-relative-destination': 'off',
    },
  },
]

export default config
