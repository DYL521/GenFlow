'use client'
import { Input, Select, Button, Tag } from 'antd'
import { PlusOutlined, DeleteOutlined } from '@ant-design/icons'
import type { Grouping } from '@/lib/api'

interface Props {
  value: Grouping
  onChange: (g: Grouping) => void
}

const PRESET_COLORS = ['#00cfaa', '#f5a623', '#4d88ff', '#ff4f6d', '#a855f7', '#f97316']

export default function SampleGroupingTable({ value, onChange }: Props) {
  const update = (patch: Partial<Grouping>) => onChange({ ...value, ...patch })

  const addGroup = () => {
    const color = PRESET_COLORS[value.groups.length % PRESET_COLORS.length]
    update({ groups: [...value.groups, { name: `Group ${value.groups.length + 1}`, color }] })
  }

  const delGroup = (i: number) => {
    const removedName = value.groups[i].name
    const groups = value.groups.filter((_, idx) => idx !== i)
    const samples = value.samples.map(s => s.group === removedName ? { ...s, group: '' } : s)
    update({ groups, samples })
  }

  const assignSample = (sampleId: string, groupName: string) => {
    const samples = value.samples.map(s => s.sample_id === sampleId ? { ...s, group: groupName } : s)
    onChange({ ...value, samples })
  }

  return (
    <div>
      {/* Group definition */}
      <div style={{ marginBottom: 24 }}>
        <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 12 }}>定义分组</div>
        {value.groups.map((g, i) => (
          <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 10 }}>
            <div style={{ width: 16, height: 16, borderRadius: '50%', background: g.color, flexShrink: 0 }} />
            <Input
              value={g.name}
              style={{ width: 160, background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text)' }}
              onChange={e => {
                const groups = [...value.groups]
                groups[i] = { ...groups[i], name: e.target.value }
                update({ groups })
              }}
            />
            <Tag style={{ background: `${g.color}20`, color: g.color, border: 'none', borderRadius: 12 }}>
              {value.samples.filter(s => s.group === g.name).length} 个样本
            </Tag>
            {value.groups.length > 2 && (
              <Button size="small" icon={<DeleteOutlined />} danger onClick={() => delGroup(i)} />
            )}
          </div>
        ))}
        <Button size="small" icon={<PlusOutlined />} onClick={addGroup}
          style={{ marginTop: 8, color: 'var(--text-dim)' }}>
          添加分组
        </Button>
      </div>

      {/* Sample assignment table */}
      {value.samples.length > 0 && (
        <div style={{ marginBottom: 24 }}>
          <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 12 }}>样本分配</div>
          <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 8, overflow: 'hidden' }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 200px', padding: '10px 16px',
                          borderBottom: '1px solid var(--border)', fontSize: 12,
                          color: 'var(--text-dim)', fontWeight: 600 }}>
              <span>样本名称</span><span>分组</span>
            </div>
            {value.samples.map(s => (
              <div key={s.sample_id} style={{ display: 'grid', gridTemplateColumns: '1fr 200px',
                                              padding: '10px 16px', borderBottom: '1px solid var(--border)',
                                              alignItems: 'center' }}>
                <span style={{ fontSize: 13, fontFamily: 'monospace' }}>{s.name}</span>
                <Select
                  value={s.group || undefined}
                  placeholder="选择分组"
                  style={{ width: '100%' }}
                  size="small"
                  onChange={v => assignSample(s.sample_id, v)}
                >
                  {value.groups.map(g => (
                    <Select.Option key={g.name} value={g.name}>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span style={{ width: 8, height: 8, borderRadius: '50%',
                                       background: g.color, display: 'inline-block' }} />
                        {g.name}
                      </span>
                    </Select.Option>
                  ))}
                </Select>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Comparison direction */}
      <div style={{ display: 'flex', gap: 16, alignItems: 'center', marginBottom: 24 }}>
        <span style={{ fontSize: 14, fontWeight: 600 }}>比较方向</span>
        <Select value={value.disease_group ?? undefined} placeholder="疾病组" style={{ width: 160 }}
          onChange={v => update({ disease_group: v })}>
          {value.groups.map(g => <Select.Option key={g.name} value={g.name}>{g.name}</Select.Option>)}
        </Select>
        <span style={{ color: 'var(--text-dim)' }}>vs</span>
        <Select value={value.control_group ?? undefined} placeholder="对照组" style={{ width: 160 }}
          onChange={v => update({ control_group: v })}>
          {value.groups.map(g => <Select.Option key={g.name} value={g.name}>{g.name}</Select.Option>)}
        </Select>
      </div>

      {/* Distribution bar */}
      <div style={{ height: 28, borderRadius: 6, overflow: 'hidden', display: 'flex', marginBottom: 8 }}>
        {value.groups.map(g => {
          const count = value.samples.filter(s => s.group === g.name).length
          const total = value.samples.length
          const pct = total ? count / total * 100 : 0
          return pct > 0 ? (
            <div key={g.name} style={{ width: `${pct}%`, background: g.color, display: 'flex',
                                       alignItems: 'center', justifyContent: 'center',
                                       fontSize: 11, color: '#fff', fontWeight: 600 }}>
              {g.name} ×{count}
            </div>
          ) : null
        })}
        {value.samples.filter(s => !s.group).length > 0 && (
          <div style={{ flex: 1, background: 'var(--border)', display: 'flex',
                        alignItems: 'center', justifyContent: 'center',
                        fontSize: 11, color: 'var(--text-dim)' }}>
            未分配 ×{value.samples.filter(s => !s.group).length}
          </div>
        )}
      </div>
    </div>
  )
}
