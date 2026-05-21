'use client'
import { useEffect, useState } from 'react'
import { RotateCcw, Save, Trash2 } from 'lucide-react'
import { Drawer } from '@/components/primitives/Drawer'
import { Button } from '@/components/primitives/Button'
import { Input } from '@/components/primitives/Input'
import { Switch } from '@/components/primitives/Switch'
import { useLang, useT } from '@/lib/i18n'
import { RESULT_SECTIONS } from '@/lib/mock/results'
import styles from './styles.module.css'

export type ReportTheme = 'light' | 'dark' | 'paper'
export type ReportFont = 'modern' | 'editorial' | 'mono'
export type ReportDensity = 'spacious' | 'normal' | 'compact'
export type AccentName = 'jade' | 'magenta' | 'coral' | 'amber' | 'indigo'

export interface ReportConfig {
  theme: ReportTheme
  font: ReportFont
  density: ReportDensity
  accent: AccentName
  sections: Record<string, boolean>
}

interface SavedVersion {
  id: string
  name: string
  createdAt: number
  config: ReportConfig
}

export const DEFAULT_REPORT_CONFIG: ReportConfig = {
  theme: 'light',
  font: 'editorial',
  density: 'normal',
  accent: 'jade',
  sections: Object.fromEntries(RESULT_SECTIONS.map((s) => [s.id, true])),
}

interface Props {
  open: boolean
  onClose: () => void
  projectId: string
  config: ReportConfig
  onChange: (c: ReportConfig) => void
}

const ACCENTS: { id: AccentName; color: string }[] = [
  { id: 'jade', color: 'var(--stain-jade)' },
  { id: 'magenta', color: 'var(--stain-magenta)' },
  { id: 'coral', color: 'var(--stain-coral)' },
  { id: 'amber', color: 'var(--stain-amber)' },
  { id: 'indigo', color: 'var(--stain-indigo)' },
]

export function CustomizePanel({ open, onClose, projectId, config, onChange }: Props) {
  const t = useT()
  const { lang } = useLang()
  const [versions, setVersions] = useState<SavedVersion[]>([])
  const [versionName, setVersionName] = useState('')
  const lsKey = `gf.report.${projectId}.versions`

  useEffect(() => {
    try {
      const raw = localStorage.getItem(lsKey)
      if (raw) setVersions(JSON.parse(raw))
    } catch { /* ignore */ }
  }, [lsKey])

  const persist = (next: SavedVersion[]) => {
    setVersions(next)
    localStorage.setItem(lsKey, JSON.stringify(next))
  }

  const saveVersion = () => {
    const id = `v_${Date.now()}`
    const name = versionName.trim() || (lang === 'zh' ? `版本 ${versions.length + 1}` : `Version ${versions.length + 1}`)
    persist([...versions, { id, name, createdAt: Date.now(), config }])
    setVersionName('')
  }

  const removeVersion = (id: string) => persist(versions.filter((v) => v.id !== id))

  const restoreVersion = (v: SavedVersion) => onChange(v.config)

  const choice = <T extends string>(
    label: string,
    value: T,
    options: { value: T; label: string }[],
    onSelect: (v: T) => void
  ) => (
    <div className={styles.section}>
      <p className={styles.label}>{label}</p>
      <div className={styles.choices}>
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            className={`${styles.choice} ${value === o.value ? styles.active : ''}`}
            onClick={() => onSelect(o.value)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  )

  return (
    <Drawer open={open} onClose={onClose} side="right" width={380} title={t('editor.title')}>
      <div className={styles.section}>
        <p className={styles.label}>{t('editor.accent')}</p>
        <p className={styles.hint}>{t('editor.accent.hint')}</p>
        <div className={styles.swatches}>
          {ACCENTS.map((a) => (
            <button
              key={a.id}
              type="button"
              aria-label={a.id}
              className={`${styles.swatch} ${config.accent === a.id ? styles.active : ''}`}
              style={{ background: a.color }}
              onClick={() => onChange({ ...config, accent: a.id })}
            />
          ))}
        </div>
      </div>

      {choice(t('editor.theme'), config.theme,
        [
          { value: 'light', label: t('editor.theme.light') },
          { value: 'dark', label: t('editor.theme.dark') },
          { value: 'paper', label: t('editor.theme.paper') },
        ],
        (v) => onChange({ ...config, theme: v }))}

      {choice(t('editor.font'), config.font,
        [
          { value: 'modern', label: t('editor.font.modern') },
          { value: 'editorial', label: t('editor.font.editorial') },
          { value: 'mono', label: t('editor.font.mono') },
        ],
        (v) => onChange({ ...config, font: v }))}

      {choice(t('editor.density'), config.density,
        [
          { value: 'spacious', label: t('editor.density.spacious') },
          { value: 'normal', label: t('editor.density.normal') },
          { value: 'compact', label: t('editor.density.compact') },
        ],
        (v) => onChange({ ...config, density: v }))}

      <div className={styles.section}>
        <p className={styles.label}>{t('editor.sections')}</p>
        <div className={styles.sections}>
          {RESULT_SECTIONS.map((s) => (
            <Switch
              key={s.id}
              checked={config.sections[s.id] !== false}
              onChange={(v) => onChange({ ...config, sections: { ...config.sections, [s.id]: v } })}
              label={t(s.titleKey)}
              size="sm"
            />
          ))}
        </div>
      </div>

      <div className={styles.section}>
        <p className={styles.label}>{t('res.versions')}</p>
        {versions.length === 0 ? (
          <p className={styles.empty}>{t('editor.versions.empty')}</p>
        ) : (
          <div className={styles.versions}>
            {versions.map((v) => (
              <div key={v.id} className={styles.version}>
                <button
                  type="button"
                  onClick={() => restoreVersion(v)}
                  style={{ background: 'transparent', border: 0, padding: 0, cursor: 'pointer', textAlign: 'left', flex: 1 }}
                >
                  <span className={styles.versionName}>{v.name}</span>
                  <div className={styles.versionMeta}>{new Date(v.createdAt).toLocaleString()}</div>
                </button>
                <button
                  type="button"
                  onClick={() => removeVersion(v.id)}
                  style={{ background: 'transparent', border: 0, color: 'var(--ink-dim)', cursor: 'pointer', padding: 6 }}
                  aria-label="delete"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        )}
        <div className={styles.cta}>
          <Input
            placeholder={lang === 'zh' ? '版本名称...' : 'Version name…'}
            value={versionName}
            onChange={(e) => setVersionName(e.target.value)}
          />
          <Button leading={<Save size={14} />} onClick={saveVersion} block>
            {t('res.save_version')}
          </Button>
          <Button
            variant="ghost"
            leading={<RotateCcw size={14} />}
            onClick={() => onChange(DEFAULT_REPORT_CONFIG)}
            block
          >
            {t('editor.reset')}
          </Button>
        </div>
      </div>
    </Drawer>
  )
}
