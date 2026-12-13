// macOS + Xcode: npm run test:safari. Run on a disposable simulator only.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const http = require('node:http')
const assert = require('node:assert/strict')
const exec = require('node:util').promisify(require('node:child_process').execFile)
const ts = require('typescript')
const read = file => fs.readFileSync(file, 'utf8')
const root = path.resolve(__dirname, '../../app/(app)/projects/[id]/result')

function page() {
  // Serve only these local production modules, the actual hook, and its CSS.
  const modules = {
    react: 'react/cjs/react.production.js',
    'react-dom': 'react-dom/cjs/react-dom.production.js',
    scheduler: 'scheduler/cjs/scheduler.production.js',
    client: 'react-dom/cjs/react-dom-client.production.js',
  }
  const bundle = Object.entries(modules).map(([name, file]) => {
    const source = read(path.resolve(__dirname, '../../node_modules', file))
    return `(function(exports){\n${source}\n})(modules["${name}"] = {});`
  }).join('\n')
  const hook = ts.transpileModule(read(path.join(root, 'useFigureZoom.ts')), {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
  }).outputText
  return `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
    <style>body{margin:0}*{box-sizing:border-box}
    ${read(path.join(root, 'styles.module.css'))}
    #plot{width:100vw;height:42vh;max-height:none;border:none;overflow:auto}
    </style><div id="app"></div><script>
    const modules={}, require=id=>modules[id], exports={};
    ${bundle}
    ${hook}
    ${read(path.join(__dirname, 'fixture.js'))}
    </script>`
}

function verify(samples) {
  const touches = samples.filter(s => s.event === 'touch')
  assert.ok(touches.length >= 2, 'Missing pinch or drag')
  const pinch = touches[0], drag = touches.at(-1)
  assert.ok(pinch.content[0] > pinch.viewport[0] * 1.5, 'Image did not zoom')
  assert.ok(drag.offset[0] > pinch.offset[0] + 10, 'Image did not pan')
  const changes = samples.slice(samples.indexOf(drag) + 1).filter(s => s.event === 'resize')
  const turns = changes.filter((s, i) => s.angle !== changes[i + 1]?.angle)
  assert.deepEqual(turns.map(s => s.angle), [90, 0, -90, 0])
  for (const s of [pinch, drag, ...turns]) {
    assert.equal(s.pageScale, 1, 'Safari magnified the page')
    for (const axis of [0, 1]) {
      if (s === pinch) continue
      const drift = Math.abs(s.center[axis] - drag.center[axis]) * s.content[axis]
      assert.ok(drift < 2, 'Center drift: ' + drift + 'px')
    }
    if (!s.angle && s !== pinch) assert.deepEqual(s.offset, drag.offset)
  }
}

async function main() {
  const html = page()
  const samples = []
  const server = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' }).end(html)
    } else if (req.method === 'POST' && req.url === '/sample') {
      let data = ''
      req.on('data', chunk => { if (data.length < 2048) data += chunk })
      req.on('end', () => {
        try { samples.push(JSON.parse(data)); res.end() }
        catch { res.writeHead(400).end() }
      })
    } else res.writeHead(404).end()
  })
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'genflow-rotation-'))
  const sim = (...args) => exec('xcrun', ['simctl', ...args], { timeout: 120000 })
  let id
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    fs.cpSync(__dirname, dir, { recursive: true })
    id = (await sim('create', 'GenFlow Rotation', 'com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro',
      process.env.GENFLOW_IOS_RUNTIME || 'com.apple.CoreSimulator.SimRuntime.iOS-26-2')).stdout.trim()
    await sim('boot', id)
    await sim('bootstatus', id)
    await sim('openurl', id, 'http://127.0.0.1:' + server.address().port + '/')
    await exec('xcodebuild', ['-project', 'Rotation.xcodeproj', '-scheme', 'Rotation',
      '-destination', 'platform=iOS Simulator,id=' + id, '-derivedDataPath', path.join(dir, 'dd'),
      '-parallel-testing-enabled', 'NO', '-destination-timeout', '15', 'test'],
      { cwd: dir, timeout: 180000, maxBuffer: 16 * 1024 * 1024 })
    console.table(samples)
    verify(samples)
  } finally {
    server.close()
    if (id) {
      await sim('shutdown', id).catch(() => {})
      await sim('delete', id)
    }
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

main().catch(error => {
  console.error(error.message, error.stdout?.slice(-2000) || '')
  process.exitCode = 1
})
