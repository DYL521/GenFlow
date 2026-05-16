'use client'
import { Dropdown } from 'antd'
import { useTheme } from './ThemeProvider'

const ICONS = {
  dark:   '🌙',
  light:  '☀️',
  system: '💻',
}

const LABELS = {
  dark:   '暗黑',
  light:  '明亮',
  system: '跟随系统',
}

export default function ThemeToggle() {
  const { mode, setMode, resolved } = useTheme()

  return (
    <Dropdown
      menu={{
        items: (['light', 'dark', 'system'] as const).map(m => ({
          key: m,
          label: `${ICONS[m]} ${LABELS[m]}`,
          onClick: () => setMode(m),
          style: m === mode ? { color: 'var(--accent)', fontWeight: 600 } : {},
        })),
      }}
      placement="bottomRight"
    >
      <button
        title="切换主题"
        style={{
          background: 'var(--bg-card)',
          border: '1px solid var(--border)',
          borderRadius: 8,
          width: 36,
          height: 36,
          cursor: 'pointer',
          fontSize: 16,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          transition: 'border-color 0.2s',
        }}
      >
        {ICONS[mode === 'system' ? 'system' : resolved]}
      </button>
    </Dropdown>
  )
}
