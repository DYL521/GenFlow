const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { createRequire } = require('node:module')
const root = path.resolve(__dirname, '..')
const nativeRequire = createRequire(path.join(root, 'package.json'))
const ts = nativeRequire('typescript')
const React = nativeRequire('react')
const { renderToStaticMarkup } = nativeRequire('react-dom/server')

// Execute actual TS modules without adding a test runner or browser dependency.
function loader(globals = {}, overrides = {}) {
  const cache = new Map()
  function load(filename) {
    const base = path.resolve(root, filename)
    const resolved = [base, base + '.ts', base + '.tsx', path.join(base, 'index.tsx')].find(p => fs.existsSync(p) && fs.statSync(p).isFile())
    if (!resolved) throw new Error('Missing module: ' + base)
    if (cache.has(resolved)) return cache.get(resolved).exports
    const module = { exports: {} }; cache.set(resolved, module)
    if (resolved.endsWith('.json')) {
      module.exports = JSON.parse(fs.readFileSync(resolved, 'utf8'))
      return module.exports
    }
    const source = ts.transpileModule(fs.readFileSync(resolved, 'utf8'), { compilerOptions: {
      module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true, target: ts.ScriptTarget.ES2020,
    } }).outputText
    const requireModule = spec => {
      if (Object.hasOwn(overrides, spec)) return overrides[spec]
      if (spec.endsWith('.css')) return new Proxy({}, { get: (_, key) => key === '__esModule' ? false : String(key) })
      if (spec.startsWith('@/')) return load(spec.slice(2))
      if (spec.startsWith('.')) return load(path.resolve(path.dirname(resolved), spec))
      return nativeRequire(spec)
    }
    vm.runInNewContext(source, { exports: module.exports, module, require: requireModule, console, atob, process: { env: {} }, ...globals }, { filename: resolved })
    return module.exports
  }
  return load
}
const files = names => names.map(name => ({ name, size: 1 }))
const upload = loader({}, { './api': {} })('lib/upload.ts')
test('standard 10x triplet is a single complete sample', () => {
  const grouped = upload.groupFiles(files(['barcodes.tsv.gz', 'features.tsv.gz', 'matrix.mtx.gz']))
  assert.equal(grouped.length, 1)
  assert.equal(upload.isCompleteSample(grouped[0].files), true)
})
test('prefixed and folder samples stay separate', () => {
  const names = ['barcodes.tsv', 'genes.tsv', 'matrix.mtx']
  const grouped = upload.groupFiles(['control', 'disease'].flatMap(prefix => files(names.map(n => prefix + '_' + n))))
  assert.equal(grouped.length, 2)
  assert.ok(grouped.every(g => upload.isCompleteSample(g.files)))
  const folders = upload.groupFiles(['A', 'B'].flatMap(dir => files(names).map(f => ({ ...f, webkitRelativePath: dir + '/' + f.name }))))
  assert.equal(folders.length, 2)
})
test('missing, duplicated, mixed and misleading files fail preflight', () => {
  for (const names of [[], ['matrix.mtx'], ['barcodes.tsv', 'features.tsv', 'matrix.mtx', 'genes.tsv'], ['A.h5', 'matrix.mtx'], ['barcodes.tsv.exe', 'features.tsv', 'matrix.mtx']]) {
    assert.equal(upload.isCompleteSample(files(names)), false, names.join(','))
  }
  for (const name of ['A.h5', 'A.h5ad', 'A.rds']) assert.equal(upload.isCompleteSample(files([name])), true)
})
test('retry cannot start while other files of a failed sample are still in flight', async () => {
  let finishOther
  let calls = 0
  const mod = loader({ fetch: async () => { if (++calls === 1) throw Error('interrupted'); await new Promise(resolve => { finishOther = resolve }); return { ok: true } } }, {
    './api': { assetUrl: p => p, presignUpload: async () => ({ upload_url: '/upload', oss_key: 'key' }), uploadComplete: async () => {} },
  })('lib/upload.ts')
  let settled = false
  const operation = mod.uploadSample('p', 's', 's', files(['A.h5', 'B.h5'])).catch(() => { settled = true })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(settled, false)
  finishOther(); await operation; assert.equal(settled, true)
})
test('drafts survive reload, isolate accounts and recover interrupted uploads', () => {
  const storage = new Map()
  const localStorage = { getItem: k => storage.get(k) ?? null, setItem: (k,v) => storage.set(k,v), removeItem: k => storage.delete(k) }
  const signIn = id => localStorage.setItem('token', 'header.' + Buffer.from(JSON.stringify({ sub: id })).toString('base64url') + '.signature')
  signIn('alice')
  const first = loader({ localStorage })('lib/project-draft.ts')
  first.saveDraft({ name: 'Research', description: '', projectId: 'p1', samples: [{ id: 's', status: 'uploading' }], params: { step2: { max_features: 4500 } }, learnMode: true })
  const reload = loader({ localStorage })('lib/project-draft.ts')
  assert.equal(reload.loadDraft('p1').params.step2.max_features, 4500)
  assert.equal(reload.loadDraft('p1').samples[0].status, 'error')
  assert.equal(reload.loadDraft('p2'), null)
  signIn('bob'); assert.equal(reload.loadDraft(), null)
  signIn('alice'); reload.clearDraft('p1'); assert.equal(reload.loadDraft(), null)
})
test('storage failure is reported instead of claiming a saved draft', () => {
  const mod = loader({ localStorage: { getItem: () => 'x.' + Buffer.from('{"sub":"a"}').toString('base64url') + '.x', setItem: () => { throw Error('quota') } } })('lib/project-draft.ts')
  assert.throws(() => mod.saveDraft({ projectId: 'p' }), /quota/)
})
test('existing backend parameters restore to editable values', () => {
  const mod = loader()('lib/pipeline-param-map.ts')
  const params = mod.fromBackendStepParams([{ step: 2, params: { min_genes: 300, max_genes: 4500, max_mt_pct: 15 } }])
  assert.equal(params.step2.min_features, 300)
  assert.equal(params.step2.max_features, 4500)
  assert.equal(mod.toBackendStepParams(params)['2'].max_mt_pct, 15)
})
test('loading disables the submit button even with disabled=false', () => {
  const { Button } = loader()('components/primitives/Button/index.tsx')
  const html = renderToStaticMarkup(React.createElement(Button, { loading: true, disabled: false }, 'Launch'))
  assert.match(html, /disabled=""/)
  assert.match(html, /aria-busy="true"/)
})
test('login return paths reject external destinations and login loops', () => {
  const { safeReturnPath } = loader()('lib/auth-navigation.ts')
  for (const value of ['https://evil.invalid', '//evil.invalid', '/\\evil.invalid', '/login?next=/new', '/register', null]) assert.equal(safeReturnPath(value), '/bench')
  assert.equal(safeReturnPath('/projects/p/result?view=all'), '/projects/p/result?view=all')
})
test('a report with missing summary shows unavailable values, never demo statistics', () => {
  const project = { id: 'p', name: 'Actual research', updated_at: '2026-09-12', display_status: 'completed', step_cache: [] }
  const load = loader({}, {
    'next/navigation': { useParams: () => ({ id: 'p' }) },
    swr: key => ({ data: !key ? undefined : key[0] === '/project' ? project : key[0] === '/project-assets' ? { figures: [], tables: [] } : {}, mutate: () => {} }),
  })
  const Report = load('app/(app)/projects/[id]/result/page.tsx').default
  const html = renderToStaticMarkup(React.createElement(Report))
  assert.match(html, /Actual research/)
  assert.match(html, /—/)
  for (const value of ['8,485', '79.2%', '2h 41min', '示例分析报告']) assert.ok(!html.includes(value), value)
})

test('launch validates numeric bounds and QC ordering while ignoring unsupported controls', () => {
  const load = loader()
  const { validatePipelineParams } = load('lib/pipeline-param-map.ts')
  const params = load('lib/pipeline-steps.ts').buildDefaults()
  assert.equal(validatePipelineParams(params).length, 0)
  params.step2.min_features = 1500
  params.step2.max_features = 1000
  assert.ok(validatePipelineParams(params).some(e => e.includes('下限')))
  params.step2.max_features = 5000
  params.step5.n_pcs = NaN
  assert.ok(validatePipelineParams(params).some(e => e.includes('5 ·')))
  params.step5.n_pcs = 30
  params.step5.umap_min_dist = -999
  assert.equal(validatePipelineParams(params).length, 0)
})

test('report parameters show audit evidence without filling missing editor defaults', () => {
  const { StepParams } = loader()('app/(app)/projects/[id]/result/report-blocks.tsx')
  const render = (entry, lang = 'zh') => renderToStaticMarkup(React.createElement(StepParams, {
    step: 2, lang, summary: { step_params: entry ? [entry] : [] },
  }))
  const html = render({ step: 2, source: 'audit', params: { min_genes: 321, doublet_enable: false, custom_threshold: 0 } })
  assert.match(html, /321/)
  assert.match(html, /关闭/)
  assert.match(html, /custom_threshold/)
  assert.match(html, /运行审计记录/)
  assert.ok(!html.includes('5000'), 'missing max genes must not become the editor default')
  assert.match(render(null), /未记录运行参数/)
  assert.match(render({ step: 2, params: { min_genes: 999 } }), /未记录运行参数/)
  assert.match(render(null, 'en'), /cannot be verified/)
})

test('pipeline defaults and options stay aligned with generated backend step catalog', () => {
  const load = loader()
  const { PIPELINE } = load('lib/pipeline-steps.ts')
  const { PARAM_MAP, backendDefault, backendOptions } = load('lib/step-catalog.ts')
  for (const step of PIPELINE) {
    const num = Number(step.id.replace('step', ''))
    const map = PARAM_MAP[step.id] ?? {}
    for (const param of step.params) {
      const backendKey = map[param.id]
      if (!backendKey) continue
      const expectedDefault = backendDefault(num, backendKey)
      assert.deepEqual(param.default, expectedDefault, `${step.id}.${param.id} default drifted from catalog`)
      const allowed = backendOptions(num, backendKey)
      if (allowed && Array.isArray(param.options)) {
        for (const opt of param.options) {
          const val = typeof opt === 'string' ? opt : opt.value
          assert.ok(allowed.includes(val), `${step.id}.${param.id} option ${val} not in backend catalog`)
        }
      }
    }
  }
})

test('protected asset URL guard rejects external origins and non-project paths', () => {
  const load = loader({ URL, window: { location: { origin: 'http://localhost' } } })
  const { projectAssetPath } = load('lib/protected-assets.ts')
  assert.equal(projectAssetPath('/api/projects/abc/figures/06_umap.png?v=1'), '/api/projects/abc/figures/06_umap.png?v=1')
  assert.equal(projectAssetPath('http://localhost/api/projects/abc/report.pdf'), '/api/projects/abc/report.pdf')
  assert.throws(() => projectAssetPath('https://evil.example/api/projects/abc/report.pdf'), /Invalid project asset URL/)
  assert.throws(() => projectAssetPath('/api/auth/me'), /Invalid project asset URL/)
})

test('protected asset fetch caches blobs per token and supports bypassCache refresh', async () => {
  let calls = 0
  let token = 'tok-a'
  const store = { getItem: (k) => (k === 'token' ? token : null) }
  const load = loader(
    { URL, window: { location: { origin: 'http://localhost' } }, localStorage: store },
    {
      '@/lib/api': {
        assetUrl: (p) => p,
        api: { get: async () => ({ data: `blob-${++calls}` }) },
      },
      './api': {
        assetUrl: (p) => p,
        api: { get: async () => ({ data: `blob-${++calls}` }) },
      },
    },
  )
  const { fetchProjectAsset } = load('lib/protected-assets.ts')
  assert.equal(await fetchProjectAsset('/api/projects/abc/figures/01.png'), 'blob-1')
  assert.equal(await fetchProjectAsset('/api/projects/abc/figures/01.png'), 'blob-1')
  assert.equal(calls, 1)
  assert.equal(await fetchProjectAsset('/api/projects/abc/figures/01.png', undefined, { bypassCache: true }), 'blob-2')
  assert.equal(calls, 2)
  token = 'tok-b'
  assert.equal(await fetchProjectAsset('/api/projects/abc/figures/01.png'), 'blob-3')
  assert.equal(calls, 3)
})

test('completion notice fires only on a real running to terminal transition', () => {
  const load = loader()
  const { terminalNotice } = load('lib/run-notify.ts')
  // Landing on an already-finished run (no prior running state) never pings.
  assert.equal(terminalNotice(null, 'completed', 'en'), null)
  assert.equal(terminalNotice('idle', 'completed', 'zh'), null)
  // Genuine transitions produce a localized title.
  assert.match(terminalNotice('running', 'completed', 'en'), /complete/i)
  assert.match(terminalNotice('running', 'failed', 'zh'), /失败/)
  assert.match(terminalNotice('running', 'awaiting_review', 'en'), /review/i)
  // Non-terminal next states stay silent.
  assert.equal(terminalNotice('running', 'running', 'en'), null)
  assert.equal(terminalNotice('running', 'stale', 'en'), null)
})

test('draft auto-save only writes real changes and preserves excluded samples', () => {
  const load = loader()
  const { serverBaseline, planDraftSync } = load('lib/new-autosave.ts')
  const { buildDefaults } = load('lib/pipeline-steps.ts')

  // Reopening an unchanged project writes nothing.
  const base0 = serverBaseline([], [])
  const noop = planDraftSync([], buildDefaults(), base0)
  assert.equal(noop.grouping, undefined)
  assert.equal(noop.steps.length, 0)

  // Local group assignments differ from the server's ungrouped ("") samples →
  // grouping is pushed, keeping ALL samples including the excluded one.
  const baseUngrouped = serverBaseline(
    [{ sample_id: 'A', group: '' }, { sample_id: 'B', group: '' }], [])
  const plan = planDraftSync(
    [{ id: 'A', name: 'A', group: 'disease' }, { id: 'B', name: 'B', group: 'exclude' }],
    buildDefaults(), baseUngrouped)
  assert.ok(plan.grouping, 'grouping change should be written')
  assert.equal(plan.grouping.samples.length, 2)
  assert.equal(plan.grouping.samples.find(s => s.sample_id === 'B').group, 'exclude')
  assert.equal(plan.steps.length, 0, 'params unchanged → no step writes')

  // A single param edit writes only that step.
  const params = buildDefaults()
  params.step2 = { ...params.step2, min_features: 999 }
  const pPlan = planDraftSync([], params, serverBaseline([], []))
  assert.equal(pPlan.steps.length, 1)
  assert.equal(pPlan.steps[0].num, 2)
})

test('workspace routes every project state to its actionable destination', () => {
  const { projectDestination, projectStatus } = loader()('lib/project-workspace.ts')
  const base = { id: 'study', display_status: 'idle' }
  assert.equal(projectDestination(base), '/new?project=study')
  assert.equal(projectDestination({ ...base, display_status: 'completed' }), '/projects/study/result')
  for (const display_status of ['failed', 'running', 'partial', 'stale']) {
    assert.equal(projectDestination({ ...base, display_status }), '/projects/study/progress')
  }
  assert.equal(projectDestination({ ...base, display_status: 'partial', awaiting_annotation_review: true }), '/projects/study/annotation')
  assert.equal(projectStatus({ ...base, display_status: 'running', awaiting_annotation_review: true }), 'running')
})

test('workspace filters all states, trims search, sorts without changing server order', () => {
  const { selectProjects, PROJECT_FILTERS } = loader()('lib/project-workspace.ts')
  const projects = [
    { id: 'a', name: 'Alpha', description: 'Liver', display_status: 'partial', updated_at: '2026-09-10' },
    { id: 'b', name: 'Beta', description: '', display_status: 'stale', updated_at: '2026-09-12' },
    { id: 'c', name: 'Gamma', description: '', display_status: 'partial', awaiting_annotation_review: true, updated_at: '2026-09-11' },
  ]
  assert.ok(PROJECT_FILTERS.includes('partial') && PROJECT_FILTERS.includes('stale'))
  assert.equal(selectProjects(projects, 'partial', '', 'updated').length, 1)
  assert.equal(selectProjects(projects, 'awaiting_review', '', 'updated')[0].id, 'c')
  assert.equal(selectProjects(projects, 'all', '  LIVER  ', 'updated')[0].id, 'a')
  assert.equal(selectProjects(projects, 'all', '', 'updated')[0].id, 'b')
  assert.equal(selectProjects(projects, 'all', '', 'name')[0].id, 'a')
  assert.equal(projects[0].id, 'a')
})

test('chart spec: volcano buckets by threshold and labels flow to axes', () => {
  const load = loader()
  const { specToEChartsOption } = load('lib/chart-spec.ts')
  const { volcanoSpec } = load('lib/report-charts.ts')
  const rows = [
    { avg_log2FC: 2, p_val_adj: 0.001 },    // Up (sig + |fc|>=1)
    { avg_log2FC: -2, p_val_adj: 0.001 },   // Down
    { avg_log2FC: 0.1, p_val_adj: 0.001 },  // NS (fc too small)
    { avg_log2FC: 3, p_val_adj: 0.5 },      // NS (not significant)
  ]
  const spec = volcanoSpec({ options: { lfc: 1, p: 0.05 }, labels: { xTitle: 'X!', yTitle: 'Y!' } })
  const opt = specToEChartsOption(spec, rows)
  const byName = Object.fromEntries(opt.series.map(s => [s.name, s.data.length]))
  assert.equal(byName.Up, 1)
  assert.equal(byName.Down, 1)
  assert.equal(byName.NS, 2)
  // relabeling flows through to the rendered axes
  assert.equal(opt.xAxis.name, 'X!')
  assert.equal(opt.yAxis.name, 'Y!')
  // raising the cutoff reclassifies the |fc|=2 points as NS
  const strict = specToEChartsOption(volcanoSpec({ options: { lfc: 2.5, p: 0.05 } }), rows)
  assert.equal(Object.fromEntries(strict.series.map(s => [s.name, s.data.length])).NS, 4)
})

test('chart registry: enrichment/proportion/scree specs build sane ECharts options', () => {
  const load = loader()
  const { specToEChartsOption } = load('lib/chart-spec.ts')
  const { enrichBarSpec, proportionSpec, screeSpec } = load('lib/report-charts.ts')

  // Enrichment: top-N horizontal bar, -log10(p.adjust), most significant on top.
  const go = [
    { Description: 'termA', 'p.adjust': 0.0001, Count: 8 },
    { Description: 'termB', 'p.adjust': 0.01, Count: 3 },
    { Description: 'termC', 'p.adjust': 0.2, Count: 2 },
  ]
  const eOpt = specToEChartsOption(enrichBarSpec({ options: { topN: 2 } }), go)
  assert.equal(eOpt.yAxis.type, 'category')
  assert.equal(eOpt.yAxis.data.length, 2)          // top-2 kept
  assert.equal(eOpt.yAxis.data[eOpt.yAxis.data.length - 1], 'termA') // most significant on top (reversed)
  assert.ok(eOpt.series[0].data[eOpt.series[0].data.length - 1] > 3) // -log10(1e-4) ≈ 4

  // Proportion: grouped bar, one series per group, categories = cell types.
  const prop = [
    { group: 'control', cell_type: 'EC', pct: 2 },
    { group: 'disease', cell_type: 'EC', pct: 5 },
    { group: 'control', cell_type: 'T_cell', pct: 1 },
  ]
  const pOpt = specToEChartsOption(proportionSpec(), prop)
  assert.equal(pOpt.series.map(s => s.name).join(','), 'control,disease')
  assert.equal(pOpt.xAxis.data.join(','), 'EC,T_cell')

  // Scree: line ordered by PC.
  const sOpt = specToEChartsOption(screeSpec(), [{ PC: 2, pct_variance: 5 }, { PC: 1, pct_variance: 20 }])
  assert.equal(sOpt.series[0].type, 'line')
  assert.equal(sOpt.series[0].data.join(','), '20,5')
})

test('chart palette drives grouped colors and per-chart color overrides win', () => {
  const load = loader()
  const { specToEChartsOption } = load('lib/chart-spec.ts')
  const { proportionSpec, volcanoSpec } = load('lib/report-charts.ts')
  const pal = ['#111111', '#222222', '#333333']
  // Grouped bar: the top-level ECharts color cycle = the global palette.
  const p = specToEChartsOption({ ...proportionSpec(), options: { palette: pal } },
    [{ group: 'a', cell_type: 'X', pct: 1 }, { group: 'b', cell_type: 'X', pct: 2 }])
  assert.equal(p.color.join(','), pal.join(','))
  // Volcano: up/down fall back to the palette, but a per-chart override wins.
  const v = specToEChartsOption({ ...volcanoSpec(), options: { lfc: 1, p: 0.05, palette: pal, upColor: '#ff0000' } },
    [{ avg_log2FC: 2, p_val_adj: 0.001 }, { avg_log2FC: -2, p_val_adj: 0.001 }])
  assert.equal(v.series.find(s => s.name === 'Up').itemStyle.color, '#ff0000')
  assert.equal(v.series.find(s => s.name === 'Down').itemStyle.color, pal[1])
})

test('chart views: enrichment bar↔bubble and proportion grouped↔stacked', () => {
  const load = loader()
  const { specToEChartsOption } = load('lib/chart-spec.ts')
  const { enrichBarSpec, proportionSpec, CHART_VIEWS } = load('lib/report-charts.ts')
  // Bubble view = scatter with per-point symbolSize from Count.
  const go = [{ Description: 'a', 'p.adjust': 0.001, FoldEnrichment: 5, Count: 8 }]
  const bv = CHART_VIEWS.enrich.find(v => v.id === 'bubble')
  const spec = { ...enrichBarSpec(), type: bv.type, x: bv.x, options: { ...enrichBarSpec().options, ...bv.options } }
  const opt = specToEChartsOption(spec, go)
  assert.equal(opt.series[0].type, 'scatter')
  assert.ok(opt.series[0].data[0].symbolSize > 0)
  // Stacked proportion: series carry an ECharts stack.
  const s = specToEChartsOption({ ...proportionSpec(), options: { stack: true } }, [{ group: 'a', cell_type: 'X', pct: 1 }])
  assert.equal(s.series[0].stack, 'total')
})

test('draft auto-save tracks donorId and batch edits without dropping server values', () => {
  const load = loader()
  const { serverBaseline, planDraftSync } = load('lib/new-autosave.ts')
  const { buildDefaults } = load('lib/pipeline-steps.ts')
  const base = serverBaseline(
    [{ sample_id: 'C41_CST', name: 'C41_CST', group: 'control', donor_id: 'C41', batch: 'B1' }],
    []
  )
  const unchanged = planDraftSync(
    [{ id: 'C41_CST', name: 'C41_CST', group: 'control', donorId: 'C41', batch: 'B1' }],
    buildDefaults(),
    base
  )
  assert.equal(unchanged.grouping, undefined)
  const changed = planDraftSync(
    [{ id: 'C41_CST', name: 'C41_CST', group: 'control', donorId: 'C41_v2', batch: 'B2' }],
    buildDefaults(),
    base
  )
  assert.equal(changed.grouping.samples[0].donor_id, 'C41_v2')
  assert.equal(changed.grouping.samples[0].batch, 'B2')
})

test('Materials & Methods generator uses recorded audit params and omits missing fields', () => {
  const load = loader()
  const { generateMaterialsMethods } = load('app/(app)/projects/[id]/result/report-format.ts')
  const summary = {
    samples: 10,
    total_cells: 86251,
    retained_pct: 77.6,
    clusters: 22,
    cell_types: 9,
    cellchat_skipped: false,
    gene_harmonization: { harmonized: true, n_genes_common: 26390 },
    step_params: [
      { step: 2, source: 'audit', params: { min_genes: 200, max_genes: 6000, max_mt_pct: 15, doublet_removal: true } },
      { step: 4, source: 'audit', params: { enable_harmony: true, theta: 2 } },
      { step: 8, source: 'audit', params: { pvalue_cutoff: 0.05, qvalue_cutoff: 0.2, p_adj_method: 'BH' } },
    ],
  }
  const zh = generateMaterialsMethods(summary, 'zh')
  assert.ok(zh.includes('86,251'))
  assert.ok(zh.includes('doublet_removal = true'))
  assert.ok(zh.includes('26,390'))
  assert.ok(!zh.includes('decontX'))
  const en = generateMaterialsMethods(summary, 'en')
  assert.ok(en.includes('Harmony (theta = 2)'))
  assert.ok(en.includes('pvalue_cutoff = 0.05'))
  assert.doesNotMatch(en, /clusterProfiler|scDblFinder|edgeR|propeller/)
  assert.ok(!en.includes('decontX'))
})

test('unknown, conflicting and non-audited settings cannot generate methods or references', () => {
  const { generateMaterialsMethods, generateBibtexCitations } = loader()('app/(app)/projects/[id]/result/report-format.ts')
  const audit = { step: 6, source: 'audit', params: { singler_enable: true } }
  for (const step_params of [undefined, [], [audit, audit], [{ ...audit, source: 'unavailable' }],
    [{ ...audit, source: undefined }], [{ ...audit, params: {} }], [{ ...audit, params: { enabled: false, singler_enable: true } }]]) {
    const summary = { samples: 2, total_cells: 820, cell_types: 9, step_params }
    for (const lang of ['zh', 'en']) {
      const text = generateMaterialsMethods(summary, lang)
      assert.match(text, /820/)
      assert.match(text, /引用前请核对|Verify the run/)
      assert.doesNotMatch(text, /SingleR|CellChat|edgeR|propeller|Wilcoxon|人工复核，共注释|were tested/)
    }
    assert.equal(generateBibtexCitations(summary), '')
  }
})

test('CellChat references require audited settings, outputs and explicit non-skip status', () => {
  const { generateMaterialsMethods, generateBibtexCitations } = loader()('app/(app)/projects/[id]/result/report-format.ts')
  const summary = { cellchat_skipped: false, lr_pairs: 3, step_params: [{ step: 7, source: 'audit', params: { database: 'test' } }] }
  assert.match(generateBibtexCitations(summary), /jin2021cellchat/)
  for (const override of [{ cellchat_skipped: true }, { cellchat_skipped: undefined }, { lr_pairs: 0 }, { step_params: [] }]) {
    const input = { ...summary, ...override }
    assert.equal(generateBibtexCitations(input), '')
    assert.doesNotMatch(generateMaterialsMethods(input, 'en'), /CellChat/)
  }
  assert.match(generateMaterialsMethods({ ...summary, cellchat_skipped: true }, 'zh'), /已跳过/)
})

test('partial audits preserve zero and explicit settings without inferring unrecorded steps', () => {
  const { generateMaterialsMethods, generateBibtexCitations } = loader()('app/(app)/projects/[id]/result/report-format.ts')
  const summary = { step_params: [
    { step: 4, source: 'audit', params: { integration_method: 'fastmnn', enable_harmony: true } },
    { step: 5, source: 'audit', params: { resolution: 0 } },
    { step: 6, source: 'defaults', params: { milo_enable: true } },
  ] }
  const text = generateMaterialsMethods(summary, 'en')
  assert.match(text, /resolution = 0/)
  assert.match(text, /Steps without verifiable settings/)
  assert.doesNotMatch(text, /Harmony|miloR/)
  const bib = generateBibtexCitations(summary)
  assert.match(bib, /fastmnn/)
  assert.doesNotMatch(bib, /harmony|milor|seurat|propeller|edger|clusterprofiler/)
})

test('sample table import parses CSV and Excel TSV with aliases and stem matching', () => {
  const load = loader()
  const { previewSampleImport, buildSampleTableTemplate } = load('lib/sample-table-import.ts')
  const samples = [
    { id: 'S1', name: 'Ctrl_01.h5ad', group: 'disease', donorId: '', batch: '' },
    { id: 'S2', name: 'LC_02', group: 'control', donorId: '', batch: '' },
  ]
  const csv = '\uFEFFsample,group,donor_id,batch\nCtrl_01,对照组,D1,B1\nLC_02,disease,D2,B2\nGhost_99,control,D9,B9\n'
  const res = previewSampleImport(csv, samples)
  assert.equal(res.totalRows, 3)
  assert.equal(res.matched.length, 2)
  assert.deepEqual(Array.from(res.unmatched), ['Ghost_99'])
  assert.deepEqual({ ...res.matched[0].patch }, { group: 'control', donorId: 'D1', batch: 'B1' })
  assert.deepEqual({ ...res.matched[1].patch }, { group: 'disease', donorId: 'D2', batch: 'B2' })

  const tsv = 'sample_name\tcondition\tpatient\tlane\nLC_02\texclude\tP8\tL3\n'
  const tsvRes = previewSampleImport(tsv, samples)
  assert.equal(tsvRes.matched.length, 1)
  assert.deepEqual({ ...tsvRes.matched[0].patch }, { group: 'exclude', donorId: 'P8', batch: 'L3' })

  const tpl = buildSampleTableTemplate(samples)
  assert.ok(tpl.startsWith('sample,group,donor_id,batch\nCtrl_01.h5ad,'))
})

test('error diagnosis identifies OOM, too-few-cells, missing-package, and returns null for unknown errors', () => {
  const load = loader()
  const { diagnoseStepError } = load('lib/error-diagnosis.ts')
  assert.equal(diagnoseStepError('Process terminated with exit code 137 (Killed)')?.code, 'oom')
  assert.equal(diagnoseStepError('Error: No cells remain after filtering invalid UMI counts')?.code, 'too_few_cells')
  assert.equal(diagnoseStepError('Error in library(MAST): there is no package called MAST')?.code, 'missing_package')
  assert.equal(diagnoseStepError('completely custom unknown error'), null)
})

test('v1.1 Materials & Methods and BibTeX include SingleR and decoupleR only when audited enabled', () => {
  const load = loader()
  const { generateMaterialsMethods, generateBibtexCitations } = load('app/(app)/projects/[id]/result/report-format.ts')
  const withV11 = {
    cell_types: 8,
    cellchat_skipped: false,
    step_params: [
      { step: 6, source: 'audit', params: { singler_enable: true, singler_ref: 'hpca' } },
      { step: 8, source: 'audit', params: { pvalue_cutoff: 0.05, decoupler_enable: true } },
    ],
  }
  const en = generateMaterialsMethods(withV11, 'en')
  assert.ok(en.includes('SingleR (hpca)'))
  assert.ok(en.includes('decoupleR'))
  const bib = generateBibtexCitations(withV11)
  assert.ok(bib.includes('@article{aran2019singler'))
  assert.ok(bib.includes('@article{badiaimompel2022decoupler'))

  const withoutV11 = { cell_types: 8, cellchat_skipped: true, step_params: [] }
  const bibOff = generateBibtexCitations(withoutV11)
  assert.ok(!bibOff.includes('aran2019singler'))
  assert.ok(!bibOff.includes('badiaimompel2022decoupler'))
})

test('v1.2 Materials & Methods, BibTeX and table captions reflect miloR, scater, fastMNN, UCell, and slingshot', () => {
  const load = loader()
  const { generateMaterialsMethods, generateBibtexCitations, captionForTable } = load('app/(app)/projects/[id]/result/report-format.ts')
  const withV12 = {
    samples: 6,
    total_cells: 12000,
    cell_types: 9,
    cellchat_skipped: true,
    step_params: [
      { step: 2, source: 'audit', params: { qc_method: 'scater_mad', dissociation_score: true } },
      { step: 4, source: 'audit', params: { integration_method: 'fastmnn', compute_lisi: true } },
      { step: 6, source: 'audit', params: { milo_enable: true } },
      { step: 9, source: 'audit', params: { module_score_method: 'ucell', trajectory_enable: true } },
    ],
  }
  const en = generateMaterialsMethods(withV12, 'en')
  assert.ok(en.includes('scater'))
  assert.ok(en.includes('dissociation stress'))
  assert.ok(en.includes('fastMNN'))
  assert.ok(en.includes('iLISI and cLISI'))
  assert.ok(en.includes('miloR'))
  assert.ok(en.includes('UCell'))
  assert.ok(en.includes('slingshot'))

  const zh = generateMaterialsMethods(withV12, 'zh')
  assert.ok(zh.includes('scater'))
  assert.ok(zh.includes('fastMNN'))
  assert.ok(zh.includes('miloR'))
  assert.ok(zh.includes('UCell'))
  assert.ok(zh.includes('slingshot'))

  const bib = generateBibtexCitations(withV12)
  assert.ok(bib.includes('@article{mccarthy2017scater'))
  assert.ok(bib.includes('@article{haghverdi2018fastmnn'))
  assert.ok(bib.includes('@article{dann2022milor'))
  assert.ok(bib.includes('@article{andreatta2021ucell'))
  assert.ok(bib.includes('@article{street2018slingshot'))

  const bibOff = generateBibtexCitations({ cell_types: 9, cellchat_skipped: true, step_params: [] })
  assert.ok(!bibOff.includes('dann2022milor'))
  assert.ok(!bibOff.includes('andreatta2021ucell'))
  assert.ok(!bibOff.includes('street2018slingshot'))

  assert.ok(captionForTable('06_milo_da_results.csv', 'zh').includes('miloR'))
  assert.ok(captionForTable('02_dissociation_summary.csv', 'en').toLowerCase().includes('dissociation'))
  assert.ok(captionForTable('09_ec_trajectory_genes.csv', 'en').toLowerCase().includes('trajectory'))
})

test('report requests only listed comparison figures, including when the inventory is empty', () => {
  const { DegEnrichmentSection } = loader({}, {
    '../report-blocks': {
      ReportNavContext: React.createContext({ sectionNum: () => 8, t: key => key }),
      SubSection: ({ children }) => children,
      MethodBox: () => null, StepParams: () => null, ReportFigure: () => null, DataTable: () => null,
    },
  })('app/(app)/projects/[id]/result/sections/DegEnrichmentSection.tsx')
  const requested = []
  const assets = { volcanoFigures: [], degTables: [], goFigures: [], goTables: [], keggFigures: [], keggTables: [], gseaFigures: [], gseaTables: [] }
  const render = () => renderToStaticMarkup(React.createElement(DegEnrichmentSection, {
    id: 'fixture', lang: 'en', config: {}, enrichmentConfig: {}, assets,
    fig: name => { requested.push(name); return name },
  }))
  assert.match(render(), /No figures available/)
  assert.deepEqual(requested, [])
  assets.keggFigures.push('08_kegg_fixture.png')
  render()
  assert.deepEqual(requested, assets.keggFigures)
})

test('sample review counts distinct supplied IDs and never totals incomplete estimates', () => {
  const { reviewSampleSummary } = loader()('lib/samples.ts')
  const row = { group: 'control', estCells: 410, donorId: ' D1 ' }
  const sample = { ...row, group: 'disease', donorId: 'D1' }
  const result = reviewSampleSummary([row, sample, { group: 'exclude', estCells: 45 }, { group: null, estCells: 500 }])
  assert.equal(result.estimatedCells, 820)
  assert.equal(result.uniqueDonors, 1)
  assert.equal(result.missingDonors, 0)
  assert.equal(result.included.length, 2)
  assert.equal(reviewSampleSummary([]).estimatedCells, null)
  for (const estCells of [undefined, 0, -1, NaN]) {
    const partial = reviewSampleSummary([row, { ...sample, donorId: ' ', estCells }])
    assert.equal(partial.estimatedCells, null)
    assert.equal(partial.missingDonors, 1)
  }
})

test('report and sharing keep zero counts, stage labels and legacy summaries distinct', () => {
  const { cellSummary, generateMaterialsMethods } = loader()('app/(app)/projects/[id]/result/report-format.ts')
  const legacy = { total_cells: 123 }
  assert.equal(cellSummary(legacy, 'zh').headline.label, '细胞数（摘要）')
  assert.equal(cellSummary(legacy, 'zh').hasStages, false)
  assert.equal(cellSummary({ input_cells: 123 }, 'en').headline.label, 'Input cells')
  const partial = { input_cells: 123, qc_cells: 0, reviewed_cells: null }
  assert.equal(cellSummary(partial, 'en').headline.count, 0)
  assert.equal(cellSummary(partial, 'en').headline.label, 'After QC')
  const full = { input_cells: 123, qc_cells: 98, reviewed_cells: 90, total_cells: 90 }
  assert.equal(cellSummary(full, 'en').headline.label, 'After review')
  assert.match(generateMaterialsMethods(full, 'en'), /Input cells 123 · After QC 98 · After review 90/)
  assert.match(generateMaterialsMethods(partial, 'zh'), /输入细胞 123 · 质控后细胞 0/)
  assert.doesNotMatch(generateMaterialsMethods(legacy, 'zh'), /质控后细胞/)
})

test('report evidence matches only unambiguous DEG files and keeps UTC explicit', () => {
  const { comparisonEvidence, evidenceTime } = loader()('app/(app)/projects/[id]/result/report-format.ts')
  const files = ['08_deg_T_cell_A_1_vs_B.csv', '08_deg_X_A_1_vs_B.csv']
  const result = comparisonEvidence([...files, '08_go_X_A_1_vs_B.csv'], ['A 1', 'B', 'C'], ['T cell', 'X'])
  assert.deepEqual(JSON.parse(JSON.stringify(result)), [{ label: 'A 1 vs B', files }])
  assert.equal(comparisonEvidence(files, ['A 1', 'A_1', 'B'], ['T cell', 'X'])[0].label, '')
  assert.equal(comparisonEvidence(['08_deg_legacy.csv'], ['A', 'B'], [])[0].label, '')
  assert.equal(evidenceTime(null, true), '未记录')
  assert.equal(evidenceTime('2026-12-13T12:00:00', false), 'Not recorded')
  assert.equal(evidenceTime('2026-12-13T12:00:00+08:00', false), '2026-12-13 04:00:00 UTC')
})

test('filtered previews disclose that CSV downloads contain all rows', () => {
  const { tableScope } = loader()('app/(app)/projects/[id]/result/report-format.ts')
  assert.equal(tableScope(0, 410, true), '匹配 0 行，共 410 行。下载包含全部 410 行。')
  assert.equal(tableScope(2, 410, false), '2 of 410 rows match. Download includes all 410 rows.')
})

test('review failures distinguish access, missing files, network and service errors', () => {
  const { reviewFailure } = loader()('app/share/[token]/resource.ts')
  for (const zh of [true, false]) {
    assert.equal(new Set([403, 404, 0, 500].map(status => reviewFailure(status, zh))).size, 4)
    assert.equal(reviewFailure(401, zh), reviewFailure(403, zh))
  }
})

test('figure reader wraps inside the current chapter and stays on a single plate', () => {
  const { adjacentFigure } = loader()('app/(app)/projects/[id]/result/report-blocks.tsx')
  assert.equal(adjacentFigure(0, -1, 3), 2)
  assert.equal(adjacentFigure(2, 1, 3), 0)
  assert.equal(adjacentFigure(0, 1, 3), 1)
  assert.equal(adjacentFigure(0, 1, 1), 0)
  assert.equal(adjacentFigure(0, -1, 1), 0)
})

test('mobile figure swipe requires deliberate horizontal travel', () => {
  const { figureSwipe } = loader()('app/(app)/projects/[id]/result/report-blocks.tsx')
  assert.equal(figureSwipe(-100, 5, 390), 1)
  assert.equal(figureSwipe(80, -10, 320), -1)
  assert.equal(figureSwipe(50, 0, 390), 0)
  assert.equal(figureSwipe(-110, 90, 390), 0)
  assert.equal(figureSwipe(0, 0, 320), 0)
  assert.equal(figureSwipe(-100, 15, 844), 1)
  assert.equal(figureSwipe(70, 0, 844), 0)
})

test('pinch zoom follows finger distance and clamps at fit and maximum width', () => {
  const { pinchScale } = loader()('app/(app)/projects/[id]/result/useFigureZoom.ts')
  assert.equal(pinchScale(1, 2, 1), 2)
  assert.equal(pinchScale(2, .5, 1), 'fit')
  assert.equal(pinchScale(.5, 1.5, .5), .75)
  assert.equal(pinchScale(.75, .4, .5), 'fit')
  assert.equal(pinchScale(2, 5, 1), 6)
  assert.equal(pinchScale(8, 1.1, 1), 8)
})

test('figure panning stays inside both edges and preserves subpixel positions', () => {
  const { boundedOffset } = loader()('app/(app)/projects/[id]/result/useFigureZoom.ts')
  assert.equal(boundedOffset(-12, 900, 390), 0)
  assert.equal(boundedOffset(601, 900, 390), 510)
  assert.equal(boundedOffset(120.375, 900, 390), 120.375)
  assert.equal(boundedOffset(10, 200, 390), 0)
})

test('rounded Safari offsets do not accumulate across rotations and a fresh pan replaces the anchor', () => {
  let resize
  const listeners = {}
  const effects = []
  const react = {
    useRef: current => ({ current }),
    useState: () => [4.2, () => {}],
    useLayoutEffect: effect => effects.push(effect),
  }
  class ResizeObserver {
    constructor(callback) { resize = callback }
    observe() {}
    disconnect() {}
  }
  const { useFigureZoom } = loader({ ResizeObserver }, { react })('app/(app)/projects/[id]/result/useFigureZoom.ts')
  const { region } = useFigureZoom(0)
  let x = 673, y = 449
  const el = region.current = {
    clientWidth: 402, clientHeight: 317,
    get scrollWidth() { return Math.round(this.clientWidth * 4.2) },
    get scrollHeight() { return Math.round(this.clientWidth * 2.94) },
    get scrollLeft() { return x }, set scrollLeft(v) { x = Math.floor(v) },
    get scrollTop() { return y }, set scrollTop(v) { y = Math.floor(v) },
    getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight } },
    querySelector: () => ({
      naturalWidth: 1000, naturalHeight: 700,
      getBoundingClientRect: () => ({ left: -x, top: -y, width: el.clientWidth * 4.2, height: el.clientWidth * 2.94 }),
    }),
    addEventListener(type, handler) { listeners[type] = handler },
    removeEventListener() {},
  }
  const cleanups = effects.map(effect => effect())
  const rotate = (width, height) => {
    el.clientWidth = width
    el.clientHeight = height
    resize()
    listeners.scroll()
  }
  resize()
  for (let i = 0; i < 4; i++) {
    rotate(750, 169)
    rotate(402, 317)
    assert.deepEqual([x, y], [673, 449])
  }
  rotate(750, 169)
  x += 70
  y += 30
  listeners.scroll()
  const moved = [x, y]
  rotate(402, 317)
  assert.ok(x > 673 && y > 449)
  rotate(750, 169)
  assert.deepEqual([x, y], moved)
  cleanups.forEach(cleanup => cleanup?.())
})

test('desktop contents search handles localized chapter labels and full-width numbers', () => {
  const { matchesChapter } = loader()('app/(app)/projects/[id]/result/report-format.ts')
  const item = { label: 'GO enrichment', num: '08.2' }
  assert.ok(matchesChapter(item, ' ０８．２ go '))
  assert.ok(matchesChapter({ label: '质量控制', num: '02' }, '质 控'))
  assert.ok(matchesChapter(item, ''))
  assert.equal(matchesChapter(item, '08.3 GO'), false)
})

test('comparison uses distinct chapter figures first and never invents a cross-chapter match', () => {
  const { comparisonSet } = loader()('app/(app)/projects/[id]/result/FigureComparison.tsx')
  const a = { src: 'a' }, b = { src: 'b' }, c = { src: 'c' }
  const result = comparisonSet(a, [a, b], [c, a, b])
  assert.deepEqual([...result.items], [a, b, c])
  assert.equal(result.items[result.initial[1]], b)
  assert.equal(comparisonSet(b, [a, b], [c]).initial[1], 1)
  assert.equal(comparisonSet(c, [c], [a, b, c]).initial[1], -1)
})

test('pipeline groups keep skips, incomplete tasks, stale results and failures distinct', () => {
  const { visibleStepStatus, VISIBLE_STEPS } = loader()('lib/pipeline-steps.ts')
  const status = (...states) => visibleStepStatus(VISIBLE_STEPS[8],
    Object.fromEntries(states.map((value, i) => [9 + i, { status: value }])))
  assert.equal(status('done', 'done', 'done'), 'done')
  assert.equal(status('done', 'skipped', 'done'), 'withSkips')
  assert.equal(status('skipped', 'skipped', 'skipped'), 'skipped')
  assert.equal(status('done'), 'partial')
  assert.equal(status('done', 'stale', 'done'), 'stale')
  assert.equal(status('cancelled', 'pending'), 'cancelled')
  assert.equal(status('running', 'failed'), 'failed')
  assert.equal(status('running', 'pending'), 'running')
})
