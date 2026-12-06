'use client'
import { useState } from 'react'
import { Info } from 'lucide-react'
import { Input } from '@/components/primitives/Input'
import { Select } from '@/components/primitives/Select'
import { Switch } from '@/components/primitives/Switch'
import { Slider } from '@/components/primitives/Slider'
import { useLang, useT } from '@/lib/i18n'
import type { Param } from '@/lib/pipeline-steps'
import styles from './styles.module.css'

interface Props {
  param: Param
  value: unknown
  onChange: (v: unknown) => void
  learn: boolean
}

export function ParamRow({ param, value, onChange, learn }: Props) {
  const t = useT()
  const { lang } = useLang()
  const [showLearn, setShowLearn] = useState(false)

  const renderControl = () => {
    switch (param.type) {
      case 'boolean':
        return <Switch checked={Boolean(value)} onChange={onChange} />
      case 'select':
        return (
          <Select
            value={String(value ?? '')}
            onChange={(v) => onChange(v)}
            options={(param.options ?? []).map((o) => ({ value: o.value, label: o.label[lang] }))}
          />
        )
      case 'multi': {
        const arr = (Array.isArray(value) ? value : []) as string[]
        return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {(param.options ?? []).map((o) => {
              const on = arr.includes(o.value)
              return (
                <Switch
                  key={o.value}
                  checked={on}
                  onChange={(v) => onChange(v ? [...arr, o.value] : arr.filter((x) => x !== o.value))}
                  label={o.label[lang]}
                  size="sm"
                />
              )
            })}
          </div>
        )
      }
      case 'range': {
        const min = param.min ?? 0
        const max = param.max ?? 1
        const step = param.step ?? 0.1
        return (
          <Slider
            min={min}
            max={max}
            step={step}
            value={typeof value === 'number' ? value : (param.default as number)}
            onChange={(v) => onChange(v)}
          />
        )
      }
      case 'number':
        return (
          <Input
            type="number"
            mono
            value={String(value ?? '')}
            onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))}
            min={param.min}
            max={param.max}
            step={param.step}
            suffix={param.unit}
          />
        )
      default:
        return (
          <Input value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} />
        )
    }
  }

  return (
    <div className={styles.row}>
      <div className={styles.left}>
        <span className={styles.label}>
          {param.label[lang]}
          {(param.learn || param.hint) && (
            <button
              type="button"
              className={styles.info}
              onClick={() => setShowLearn((s) => !s)}
              aria-label="more info"
            >
              <Info size={12} />
            </button>
          )}
        </span>
        {param.hint && <p className={styles.hint}>{param.hint[lang]}</p>}
        {(learn || showLearn) && param.learn && (
          <div className={styles.learn}>
            {param.learn.what && (
              <>
                <strong>{t('learn.param_what')}</strong>
                {param.learn.what[lang]}
              </>
            )}
            {param.learn.impact && (
              <>
                <strong style={{ marginTop: 8 }}>{t('learn.param_impact')}</strong>
                {param.learn.impact[lang]}
              </>
            )}
          </div>
        )}
      </div>
      <div className={styles.right}>{renderControl()}</div>
    </div>
  )
}
