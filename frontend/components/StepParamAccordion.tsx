'use client'
import { Collapse, Slider, Switch, Select, InputNumber, Form } from 'antd'
import type { CollapseProps } from 'antd'
import styles from './StepParamAccordion.module.css'

// ── 类型 ─────────────────────────────────────────────────────────────────────

export interface StepParams {
  step2: { min_genes: number; max_genes: number; mt_pct: number; doubletfinder: boolean }
  step3: { norm_method: string; n_hvg: number }
  step4: { harmony_enable: boolean; batch_key: string; n_pcs: number }
  step5: { n_pcs: number; resolution: number }
  step6: { min_pct: number }
  step7: { cellchat_enable: boolean }
  step8: { pvalue_cutoff: number; qvalue_cutoff: number }
  step9: { subtype_resolution: number }
  step10: { subtype_resolution: number }
  step11: { subtype_resolution: number }
}

export const DEFAULT_STEP_PARAMS: StepParams = {
  step2:  { min_genes: 200, max_genes: 6000, mt_pct: 25, doubletfinder: false },
  step3:  { norm_method: 'LogNormalize', n_hvg: 2000 },
  step4:  { harmony_enable: true, batch_key: 'sample', n_pcs: 30 },
  step5:  { n_pcs: 30, resolution: 0.5 },
  step6:  { min_pct: 0.25 },
  step7:  { cellchat_enable: true },
  step8:  { pvalue_cutoff: 0.05, qvalue_cutoff: 0.2 },
  step9:  { subtype_resolution: 0.3 },
  step10: { subtype_resolution: 0.3 },
  step11: { subtype_resolution: 0.3 },
}

// ── 校验 ─────────────────────────────────────────────────────────────────────

interface Issue { msg: string; level: 'warn' | 'error' }

export function validateParams(p: StepParams): Record<string, Issue[]> {
  const issues: Record<string, Issue[]> = {}
  const add = (step: string, msg: string, level: 'warn' | 'error') => {
    if (!issues[step]) issues[step] = []
    issues[step].push({ msg, level })
  }
  if (p.step2.min_genes >= p.step2.max_genes)
    add('step2', `最小基因数 (${p.step2.min_genes}) 必须小于最大基因数 (${p.step2.max_genes})`, 'error')
  if (p.step2.mt_pct > 30)
    add('step2', `线粒体上限 ${p.step2.mt_pct}% 偏高，建议 ≤ 30%`, 'warn')
  if (p.step3.n_hvg > p.step2.max_genes)
    add('step3', `高变基因数 (${p.step3.n_hvg}) 超过最大基因数 (${p.step2.max_genes})`, 'warn')
  if (p.step5.n_pcs >= p.step3.n_hvg)
    add('step5', `n_pcs (${p.step5.n_pcs}) 接近或超过 n_hvg (${p.step3.n_hvg})，建议 n_pcs < n_hvg`, 'warn')
  if (p.step5.resolution > 1.2)
    add('step5', `分辨率 ${p.step5.resolution} 偏高，可能产生过多细小聚类`, 'warn')
  return issues
}

// ── 子组件 ───────────────────────────────────────────────────────────────────

function RangeLabel({ label, min, max }: { label: string; min: number; max: number }) {
  return (
    <div className={styles.paramLabel}>
      {label}
      <span className={styles.paramValue}>{min} – {max}</span>
    </div>
  )
}

// ── 主组件 ───────────────────────────────────────────────────────────────────

interface Props {
  value: StepParams
  onChange: (p: StepParams) => void
}

export default function StepParamAccordion({ value, onChange }: Props) {
  const set = <K extends keyof StepParams>(k: K, v: StepParams[K]) =>
    onChange({ ...value, [k]: v })

  const issues = validateParams(value)
  const totalWarn = Object.values(issues).reduce((n, arr) => n + arr.filter(i => i.level === 'warn').length, 0)
  const totalError = Object.values(issues).reduce((n, arr) => n + arr.filter(i => i.level === 'error').length, 0)

  function Badge({ step }: { step: string }) {
    const arr = issues[step] ?? []
    const errs = arr.filter(i => i.level === 'error').length
    const warns = arr.filter(i => i.level === 'warn').length
    if (errs > 0) return <span className={`${styles.badge} ${styles.badgeError}`}>✗ {errs} 个错误</span>
    if (warns > 0) return <span className={`${styles.badge} ${styles.badgeWarn}`}>⚠ {warns} 个警告</span>
    return <span className={`${styles.badge} ${styles.badgeOk}`}>✓</span>
  }

  function IssueList({ step }: { step: string }) {
    return <>{(issues[step] ?? []).map((iss, i) => (
      <div key={i} className={`${styles.warnMsg} ${iss.level === 'error' ? styles.warnMsgError : styles.warnMsgWarn}`}>
        {iss.level === 'error' ? '✗' : '⚠'} {iss.msg}
      </div>
    ))}</>
  }

  const inputStyle = { width: '100%' }
  const gridStyle = { display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 16 } as const

  const items: CollapseProps['items'] = [
    // Step 1 — 无用户参数
    {
      key: 'step1',
      label: <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%' }}>
        <span>📥 Step 1 · 数据解析</span>
        <span className={`${styles.badge} ${styles.badgeOk}`}>✓ 无需配置</span>
      </div>,
      children: <p style={{ color: 'var(--text-dim)', fontSize: 13 }}>此步骤自动检测文件格式，无需额外参数。</p>,
    },

    // Step 2 — QC
    {
      key: 'step2',
      label: <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%' }}>
        <span>🔬 Step 2 · 质量控制</span><Badge step="step2" />
      </div>,
      children: (
        <Form layout="vertical">
          <Form.Item label={<RangeLabel label="基因数范围（nFeature_RNA）" min={value.step2.min_genes} max={value.step2.max_genes} />}>
            <Slider
              range
              min={100} max={20000} step={100}
              value={[value.step2.min_genes, value.step2.max_genes]}
              onChange={([mn, mx]) => set('step2', { ...value.step2, min_genes: mn, max_genes: mx })}
              tooltip={{ formatter: v => `${v} 基因` }}
            />
          </Form.Item>
          <Form.Item label={
            <div className={styles.paramLabel}>
              线粒体比例上限（mt_pct）<span className={styles.rec}>推荐 ≤ 25%</span>
              <span className={styles.paramValue}>{value.step2.mt_pct}%</span>
            </div>
          }>
            <Slider
              min={5} max={50} step={1}
              value={value.step2.mt_pct}
              onChange={v => set('step2', { ...value.step2, mt_pct: v })}
              tooltip={{ formatter: v => `${v}%` }}
              styles={{ track: { background: value.step2.mt_pct > 35 ? '#ff4f6d' : value.step2.mt_pct > 25 ? '#f5a623' : 'var(--accent)' } }}
            />
          </Form.Item>
          <Form.Item label="双细胞检测（DoubletFinder，耗时较长）">
            <Switch
              checked={value.step2.doubletfinder}
              onChange={v => set('step2', { ...value.step2, doubletfinder: v })}
              style={{ background: value.step2.doubletfinder ? 'var(--accent)' : undefined }}
            />
          </Form.Item>
          <IssueList step="step2" />
        </Form>
      ),
    },

    // Step 3 — 标准化
    {
      key: 'step3',
      label: <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%' }}>
        <span>⚖️ Step 3 · 标准化</span><Badge step="step3" />
      </div>,
      children: (
        <Form layout="vertical">
          <div style={gridStyle}>
            <Form.Item label="标准化方法">
              <Select value={value.step3.norm_method} style={inputStyle}
                onChange={v => set('step3', { ...value.step3, norm_method: v })}>
                <Select.Option value="LogNormalize">LogNormalize（推荐）</Select.Option>
                <Select.Option value="SCTransform">SCTransform</Select.Option>
              </Select>
            </Form.Item>
            <Form.Item label={<>高变基因数（n_hvg）<span className={styles.rec}>推荐 2000</span></>}>
              <InputNumber min={500} max={5000} step={500} style={inputStyle}
                value={value.step3.n_hvg}
                onChange={v => set('step3', { ...value.step3, n_hvg: v ?? 2000 })} />
            </Form.Item>
          </div>
          <IssueList step="step3" />
        </Form>
      ),
    },

    // Step 4 — 批次矫正
    {
      key: 'step4',
      label: <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%' }}>
        <span>🔄 Step 4 · 批次矫正</span><Badge step="step4" />
      </div>,
      children: (
        <Form layout="vertical">
          <Form.Item label="启用 Harmony 批次矫正">
            <Switch checked={value.step4.harmony_enable}
              onChange={v => set('step4', { ...value.step4, harmony_enable: v })}
              style={{ background: value.step4.harmony_enable ? 'var(--accent)' : undefined }} />
          </Form.Item>
          <Form.Item label={<>PCA 维数（n_pcs）<span className={styles.rec}>推荐 30</span></>}>
            <Slider min={10} max={50} step={5} value={value.step4.n_pcs}
              onChange={v => set('step4', { ...value.step4, n_pcs: v })}
              tooltip={{ formatter: v => `${v} PCs` }} />
          </Form.Item>
          <IssueList step="step4" />
        </Form>
      ),
    },

    // Step 5 — 聚类
    {
      key: 'step5',
      label: <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%' }}>
        <span>🔵 Step 5 · 降维 & 聚类</span><Badge step="step5" />
      </div>,
      children: (
        <Form layout="vertical">
          <Form.Item label={
            <div className={styles.paramLabel}>
              聚类分辨率<span className={styles.rec}>推荐 0.5</span>
              <span className={styles.paramValue}>{value.step5.resolution}</span>
            </div>
          }>
            <Slider min={0.1} max={2.0} step={0.1} value={value.step5.resolution}
              onChange={v => set('step5', { ...value.step5, resolution: v })}
              tooltip={{ formatter: v => `res=${v}` }}
              styles={{ track: { background: value.step5.resolution > 1.5 ? '#ff4f6d' : value.step5.resolution > 1.0 ? '#f5a623' : 'var(--accent)' } }} />
          </Form.Item>
          <IssueList step="step5" />
        </Form>
      ),
    },

    // Step 6 — 注释
    {
      key: 'step6',
      label: <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%' }}>
        <span>🏷️ Step 6 · 细胞类型注释</span><Badge step="step6" />
      </div>,
      children: (
        <Form layout="vertical">
          <Form.Item label={<>最低表达比例（min_pct）<span className={styles.rec}>推荐 0.25</span></>}>
            <InputNumber min={0.1} max={0.8} step={0.05} style={inputStyle}
              value={value.step6.min_pct}
              onChange={v => set('step6', { ...value.step6, min_pct: v ?? 0.25 })} />
          </Form.Item>
        </Form>
      ),
    },

    // Step 7 — CellChat
    {
      key: 'step7',
      label: <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%' }}>
        <span>📡 Step 7 · 细胞通讯分析</span><Badge step="step7" />
      </div>,
      children: (
        <Form layout="vertical">
          <Form.Item label="启用 CellChat（耗时较长）">
            <Switch checked={value.step7.cellchat_enable}
              onChange={v => set('step7', { ...value.step7, cellchat_enable: v })}
              style={{ background: value.step7.cellchat_enable ? 'var(--accent)' : undefined }} />
          </Form.Item>
        </Form>
      ),
    },

    // Step 8 — 富集
    {
      key: 'step8',
      label: <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%' }}>
        <span>🧬 Step 8 · 富集分析</span><Badge step="step8" />
      </div>,
      children: (
        <Form layout="vertical">
          <div style={gridStyle}>
            <Form.Item label={<>p 值阈值<span className={styles.rec}>推荐 0.05</span></>}>
              <InputNumber min={0.01} max={0.2} step={0.01} style={inputStyle}
                value={value.step8.pvalue_cutoff}
                onChange={v => set('step8', { ...value.step8, pvalue_cutoff: v ?? 0.05 })} />
            </Form.Item>
            <Form.Item label={<>q 值阈值<span className={styles.rec}>推荐 0.2</span></>}>
              <InputNumber min={0.01} max={0.5} step={0.05} style={inputStyle}
                value={value.step8.qvalue_cutoff}
                onChange={v => set('step8', { ...value.step8, qvalue_cutoff: v ?? 0.2 })} />
            </Form.Item>
          </div>
        </Form>
      ),
    },

    // Steps 9-11 — 亚群（共用分辨率参数）
    ...([9, 10, 11] as const).map(n => {
      const k = `step${n}` as 'step9' | 'step10' | 'step11'
      const label = n === 9 ? 'EC 亚群分析' : n === 10 ? 'LSEC 亚群分析' : 'Mac 亚群分析'
      return {
        key: k,
        label: <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%' }}>
          <span>🔬 Step {n} · {label}</span><Badge step={k} />
        </div>,
        children: (
          <Form layout="vertical">
            <Form.Item label={<>亚群聚类分辨率<span className={styles.rec}>推荐 0.3</span></>}>
              <Slider min={0.1} max={1.0} step={0.1} value={value[k].subtype_resolution}
                onChange={v => set(k, { subtype_resolution: v })}
                tooltip={{ formatter: v => `res=${v}` }} />
            </Form.Item>
          </Form>
        ),
      }
    }),

    // Step 12 — 报告，无参数
    {
      key: 'step12',
      label: <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%' }}>
        <span>📄 Step 12 · 报告生成</span>
        <span className={`${styles.badge} ${styles.badgeOk}`}>✓ 自动</span>
      </div>,
      children: <p style={{ color: 'var(--text-dim)', fontSize: 13 }}>根据以上各步骤结果自动生成 HTML + PDF 报告，无需额外配置。</p>,
    },
  ]

  return (
    <div>
      <Collapse items={items} accordion={false} defaultActiveKey={[]} />
      <div className={styles.submitBar}>
        <span style={{ fontSize: 12, color: totalError > 0 ? '#ff4f6d' : totalWarn > 0 ? '#f5a623' : 'var(--text-dim)' }}>
          {totalError > 0
            ? `✗ ${totalError} 个错误需修正后才能运行`
            : totalWarn > 0
            ? `⚠ ${totalWarn} 个警告（可以运行）`
            : '✓ 所有参数正常'}
        </span>
      </div>
    </div>
  )
}
