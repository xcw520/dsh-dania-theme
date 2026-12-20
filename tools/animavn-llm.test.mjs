import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openGameBridge } from '../lib/animavn-llm.js'

test('AnimaVN follows the selected DSH model and forwards only reply text', async t => {
  const route = { provider: 'local', model: 'first' }
  const calls = []
  const llm = {
    async *stream(opts) {
      calls.push(opts)
      if (opts.model === 'broken') {
        yield { type: 'finish', reason: { kind: 'error', failure: { message: 'failed' } } }
        return
      }
      yield { type: 'reasoning-delta', text: 'hidden' }
      yield { type: 'text-delta', text: opts.model }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const bridge = await openGameBridge(() => llm, () => route, async req => {
    let body = ''
    for await (const chunk of req) body += chunk
    return body
  })
  t.after(() => bridge.close())
  const url = 'http://127.0.0.1:' + bridge.env.ANIMAVN_DSH_PORT
  assert.equal((await fetch(url, { method: 'POST' })).status, 403)
  const post = async messages => {
    const res = await fetch(url, { method: 'POST', body: JSON.stringify({ messages }),
      headers: { Authorization: 'Bearer ' + bridge.env.ANIMAVN_DSH_TOKEN } })
    return (await res.text()).trim().split('\n').map(line => JSON.parse(line))
  }
  const history = [{ role: 'system', content: '角色' }, { role: 'assistant', content: '你好' },
    { role: 'system', content: '场景' }, { role: 'user', content: '开始' }]
  assert.deepEqual(await post(), [{ model: 'local / first' }, { done: true }])
  assert.deepEqual(await post(history), [{ text: 'first' }, { done: true }])
  assert.equal(calls[0].messages[0].content[0].text, '角色\n\n场景')
  assert.equal(calls[0].messages[1].source.model, 'first')
  route.model = 'second'
  assert.deepEqual(await post(history), [{ text: 'second' }, { done: true }])
  route.model = 'broken'
  assert.deepEqual(await post(history), [{ error: 'failed' }])
})

test('the registered Galgame start handler passes its injected context to the bridge', async t => {
  const fs = await import('node:fs')
  const path = await import('node:path')
  const { tmpdir } = await import('node:os')
  const { Readable } = await import('node:stream')
  const { EventEmitter } = await import('node:events')
  const { syncBuiltinESMExports } = await import('node:module')
  const { default: cp } = await import('node:child_process')
  const home = fs.mkdtempSync(path.join(tmpdir(), 'dania-game-'))
  const oldHome = process.env.DSH_HOME
  const disposers = []
  const handlers = new Map()
  let env
  t.after(() => {
    for (const dispose of disposers) dispose()
    t.mock.restoreAll()
    syncBuiltinESMExports()
    if (oldHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = oldHome
    fs.rmSync(home, { recursive: true, force: true })
  })
  process.env.DSH_HOME = home
  const python = process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'
  for (const name of ['AnimaBackend/.venv/' + python, 'AnimaBackend/app/main.py', 'frontend/dist/index.html']) {
    const file = path.join(home, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, '')
  }
  fs.writeFileSync(path.join(home, '.dania.json'), JSON.stringify({ prefs: { galgameRoot: home, mode: 'full' } }))
  t.mock.method(cp, 'spawnSync', () => ({ stdout: '' }))
  t.mock.method(cp, 'spawn', (_exe, _args, opts) => {
    env = opts.env
    const child = new EventEmitter()
    child.kill = () => child.emit('close')
    return child
  })
  syncBuiltinESMExports()
  const realFetch = globalThis.fetch
  t.mock.method(globalThis, 'fetch', async () => Response.json({ status: env ? 'ok' : 'starting' }))
  const { default: plugin } = await import('../lib/index.js')
  plugin.apply({
    effect: fn => disposers.push(fn()),
    on: () => () => {},
    inject: (_, run) => run({
      get: key => key === 'llm' ? { stream() {} } : null,
      webServer: {
        getOrigin: () => 'http://127.0.0.1',
        register: route => { handlers.set(route.path, route.handler); return () => {} },
      },
    }),
  })
  const req = Readable.from([Buffer.from(JSON.stringify({ provider: 'test', model: 'selected' }))])
  req.headers = { host: '127.0.0.1' }
  req.method = 'POST'
  let result
  await handlers.get('/dsh-dania/api/galgame/start')(req, {
    writeHead() {}, end(body) { result = JSON.parse(String(body)) },
  })
  assert.equal(result.ok, true, result.error)
  const ping = await realFetch('http://127.0.0.1:' + env.ANIMAVN_DSH_PORT, {
    method: 'POST', headers: { Authorization: 'Bearer ' + env.ANIMAVN_DSH_TOKEN }, body: '{}',
  })
  assert.deepEqual(JSON.parse((await ping.text()).split('\n')[0]), { model: 'test / selected' })
})
