'use client'
import { Form, InputNumber, Select, Switch } from 'antd'

export interface Params {
  min_genes: number
  max_genes: number
  mt_pct: number
  norm_method: string
  n_hvg: number
  harmony_enable: boolean
  n_pcs: number
  resolution: number
  species: string
  cellchat_enable: boolean
  subtype_targets: string[]
}

interface Props {
  value: Params
  onChange: (p: Params) => void
}

const Rec = ({ v }: { v: string | number }) => (
  <span style={{ fontSize: 11, color: 'var(--accent)', background: 'var(--accent-dim)',
                 padding: '1px 8px', borderRadius: 10, marginLeft: 8 }}>
    推荐: {v}
  </span>
)

export default function ParameterForm({ value, onChange }: Props) {
  const set = <K extends keyof Params>(k: K, v: Params[K]) => onChange({ ...value, [k]: v })

  return (
    <Form layout="vertical">
      <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 16, color: 'var(--accent)' }}>质量控制</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 16 }}>
        <Form.Item label={<>最小基因数 <Rec v={200} /></>}>
          <InputNumber min={100} max={2000} value={value.min_genes} style={{ width: '100%' }}
            onChange={v => set('min_genes', v ?? 200)} />
        </Form.Item>
        <Form.Item label={<>最大基因数 <Rec v={6000} /></>}>
          <InputNumber min={1000} max={15000} value={value.max_genes} style={{ width: '100%' }}
            onChange={v => set('max_genes', v ?? 6000)} />
        </Form.Item>
        <Form.Item label={<>线粒体比例上限 (%) <Rec v={25} /></>}>
          <InputNumber min={5} max={50} value={value.mt_pct} style={{ width: '100%' }}
            onChange={v => set('mt_pct', v ?? 25)} />
        </Form.Item>
      </div>

      <div style={{ fontWeight: 600, fontSize: 14, margin: '16px 0', color: 'var(--accent)' }}>标准化 & 聚类</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 16 }}>
        <Form.Item label="标准化方法">
          <Select value={value.norm_method} onChange={v => set('norm_method', v)}>
            <Select.Option value="LogNormalize">LogNormalize</Select.Option>
            <Select.Option value="SCTransform">SCTransform</Select.Option>
          </Select>
        </Form.Item>
        <Form.Item label={<>聚类分辨率 <Rec v={0.5} /></>}>
          <InputNumber min={0.1} max={2.0} step={0.1} value={value.resolution} style={{ width: '100%' }}
            onChange={v => set('resolution', v ?? 0.5)} />
        </Form.Item>
        <Form.Item label="物种">
          <Select value={value.species} onChange={v => set('species', v)}>
            <Select.Option value="human">Human (hg38)</Select.Option>
            <Select.Option value="mouse">Mouse (mm10)</Select.Option>
          </Select>
        </Form.Item>
      </div>

      <div style={{ fontWeight: 600, fontSize: 14, margin: '16px 0', color: 'var(--accent)' }}>分析选项</div>
      <div style={{ display: 'flex', gap: 32, flexWrap: 'wrap', marginBottom: 20 }}>
        {([
          ['Harmony 批次矫正', 'harmony_enable'],
          ['CellChat 细胞通讯', 'cellchat_enable'],
        ] as const).map(([label, key]) => (
          <div key={key} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Switch
              checked={value[key] as boolean}
              onChange={v => set(key, v as never)}
              style={{ background: value[key] ? 'var(--accent)' : undefined }}
            />
            <span style={{ fontSize: 14 }}>{label}</span>
          </div>
        ))}
      </div>

      <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 12, color: 'var(--accent)' }}>
        亚群分析目标细胞类型
      </div>
      <Select
        mode="multiple"
        value={value.subtype_targets}
        onChange={v => set('subtype_targets', v)}
        style={{ width: '100%' }}
      >
        {['EC', 'LSEC', 'Macrophage', 'T_cell', 'B_cell'].map(ct => (
          <Select.Option key={ct} value={ct}>{ct}</Select.Option>
        ))}
      </Select>
    </Form>
  )
}
