'use client'
import { useState } from 'react'
import { Input, Select, Button, Tag, Tooltip, Checkbox } from 'antd'
import { PlusOutlined, DeleteOutlined, StopOutlined } from '@ant-design/icons'
import type { Grouping } from '@/lib/api'

interface Props {
  value: Grouping
  onChange: (g: Grouping) => void
}

const PRESET_COLORS = ['#00cfaa', '#f5a623', '#4d88ff', '#ff4f6d', '#a855f7', '#f97316']

export default function SampleGroupingTable({ value, onChange }: Props) {
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [batchGroup, setBatchGroup] = useState<string>('')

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

  const excludeSample = (sampleId: string) => {
    const samples = value.samples.map(s => s.sample_id === sampleId ? { ...s, group: '' } : s)
    onChange({ ...value, samples })
  }

  const toggleSelect = (sampleId: string) => {
    setSelected(prev => {
      const n = new Set(prev)
      if (n.has(sampleId)) { n.delete(sampleId) } else { n.add(sampleId) }
      return n
    })
  }

  const allSelected = value.samples.length > 0 && value.samples.every(s => selected.has(s.sample_id))
  const someSelected = value.samples.some(s => selected.has(s.sample_id))

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelected(new Set())
    } else {
      setSelected(new Set(value.samples.map(s => s.sample_id)))
    }
  }

  const assignBatch = () => {
    if (!batchGroup) return
    const samples = value.samples.map(s =>
      selected.has(s.sample_id) ? { ...s, group: batchGroup } : s
    )
    onChange({ ...value, samples })
    setSelected(new Set())
    setBatchGroup('')
  }

  const excludeBatch = () => {
    const samples = value.samples.map(s =>
      selected.has(s.sample_id) ? { ...s, group: '' } : s
    )
    onChange({ ...value, samples })
    setSelected(new Set())
  }

  const activeSamples   = value.samples.filter(s => s.group)
  const excludedSamples = value.samples.filter(s => !s.group)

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
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
            <div style={{ fontSize: 14, fontWeight: 600 }}>样本分配</div>
            {excludedSamples.length > 0 && (
              <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>
                <StopOutlined style={{ marginRight: 4 }} />
                {excludedSamples.length} 个样本已排除，不参与本次分析
              </span>
            )}
          </div>

          {/* Batch action bar */}
          {someSelected && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8,
                          padding: '8px 12px', background: 'var(--bg-card)',
                          border: '1px solid var(--accent)', borderRadius: 8 }}>
              <span style={{ fontSize: 12, color: 'var(--accent)', fontWeight: 600, minWidth: 60 }}>
                已选 {selected.size} 个
              </span>
              <Select
                value={batchGroup || undefined}
                placeholder="选择目标分组"
                size="small"
                style={{ width: 160 }}
                onChange={v => setBatchGroup(v)}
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
              <Button type="primary" size="small" disabled={!batchGroup} onClick={assignBatch}
                style={{ background: batchGroup ? 'var(--accent)' : undefined,
                         border: 'none', color: batchGroup ? '#030d0a' : undefined, fontWeight: 600 }}>
                批量分配
              </Button>
              <Button size="small" danger onClick={excludeBatch}>
                批量排除
              </Button>
              <Button size="small" onClick={() => setSelected(new Set())}
                style={{ marginLeft: 'auto', color: 'var(--text-dim)' }}>
                取消选择
              </Button>
            </div>
          )}

          <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 8, overflow: 'hidden' }}>
            {/* Header */}
            <div style={{ display: 'grid', gridTemplateColumns: '40px 1fr 200px 80px', padding: '10px 16px',
                          borderBottom: '1px solid var(--border)', fontSize: 12,
                          color: 'var(--text-dim)', fontWeight: 600, alignItems: 'center' }}>
              <Checkbox
                indeterminate={someSelected && !allSelected}
                checked={allSelected}
                onChange={toggleSelectAll}
              />
              <span>样本名称</span><span>分组</span><span>状态</span>
            </div>
            {value.samples.map(s => {
              const excluded = !s.group
              const groupColor = value.groups.find(g => g.name === s.group)?.color
              const isSelected = selected.has(s.sample_id)
              return (
                <div key={s.sample_id} style={{
                  display: 'grid', gridTemplateColumns: '40px 1fr 200px 80px',
                  padding: '10px 16px', borderBottom: '1px solid var(--border)',
                  alignItems: 'center',
                  opacity: excluded ? 0.6 : 1,
                  background: isSelected ? 'rgba(0,207,170,0.06)' : excluded ? 'rgba(0,0,0,0.02)' : undefined,
                  transition: 'background 0.15s, opacity 0.2s',
                }}>
                  <Checkbox checked={isSelected} onChange={() => toggleSelect(s.sample_id)} />
                  <span style={{
                    fontSize: 13, fontFamily: 'monospace',
                    textDecoration: excluded ? 'line-through' : undefined,
                    color: excluded ? 'var(--text-dim)' : undefined,
                    cursor: 'pointer',
                  }} onClick={() => toggleSelect(s.sample_id)}>
                    {s.name}
                  </span>
                  <Select
                    value={s.group || undefined}
                    placeholder="选择分组"
                    style={{ width: '100%' }}
                    size="small"
                    allowClear
                    onClear={() => excludeSample(s.sample_id)}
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
                  <div style={{ paddingLeft: 8 }}>
                    {excluded ? (
                      <Tooltip title="此样本将被排除在本次分析之外，可随时重新分配分组启用">
                        <Tag icon={<StopOutlined />} color="default"
                          style={{ fontSize: 10, cursor: 'help', margin: 0 }}>
                          已排除
                        </Tag>
                      </Tooltip>
                    ) : (
                      <span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: '50%',
                                     background: groupColor, verticalAlign: 'middle' }} />
                    )}
                  </div>
                </div>
              )
            })}
          </div>
          {excludedSamples.length > 0 && (
            <div style={{ marginTop: 8, fontSize: 12, color: 'var(--text-dim)',
                          padding: '8px 12px', background: 'rgba(0,0,0,0.03)',
                          borderRadius: 6, border: '1px solid var(--border)' }}>
              💡 已排除的样本会保留在项目中，可在后续分析中重新分配分组并重跑流水线
            </div>
          )}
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
        {excludedSamples.length > 0 && (
          <div style={{ flex: 1, background: 'var(--border)', display: 'flex',
                        alignItems: 'center', justifyContent: 'center',
                        fontSize: 11, color: 'var(--text-dim)' }}>
            已排除 ×{excludedSamples.length}
          </div>
        )}
      </div>

      <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 4 }}>
        参与分析：{activeSamples.length} 个样本
        {excludedSamples.length > 0 && `，已排除：${excludedSamples.length} 个`}
      </div>
    </div>
  )
}
