// Galgame（AnimaVN）宿主端自检：不连真的 DSH，只验路由、拉起、健康检查、停止。
// 运行：node tools/galgame.test.mjs
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const ANIMA = process.env.DANIA_GALGAME_ROOT || 'F:\\dsh-downloads\\AnimaVN'
const PORT = 5198
const HOME = mkdtempSync(join(tmpdir(), 'dania-theme-test-'))
process.env.DSH_HOME = HOME
process.env.DANIA_MUSIC_DIR = join(HOME, 'music')
process.env.DANIA_WALLPAPER_DIR = join(HOME, 'wallpaper')
mkdirSync(HOME, { recursive: true })
writeFileSync(join(HOME, '.dania.json'), JSON.stringify({
  prefs: { galgameRoot: ANIMA, galgamePort: PORT },
}), 'utf8')

const { default: plugin } = await import(new URL('../lib/index.js', import.meta.url).href)

const routes = new Map()
const disposers = []
const ctx = {
  on() { return () => {} },
  effect(fn) { const out = fn(); if (typeof out === 'function') disposers.push(out) },
  inject(_deps, cb) {
    cb({
      webServer: {
        register(route) { routes.set(route.path, route); return () => {} },
        getOrigin() { return 'http://127.0.0.1:52063' },
      },
      get() { return undefined },
    })
  },
  get() { return undefined },
}
plugin.apply(ctx)

function call(path, { method = 'GET', body } = {}) {
  return new Promise((resolve) => {
    const res = {
      statusCode: 200,
      writeHead(code) { this.statusCode = code },
      end(data) {
        let parsed = null
        try { parsed = data ? JSON.parse(String(data)) : null } catch { parsed = null }
        resolve({ status: this.statusCode, body: parsed })
      },
    }
    const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))]
    const req = {
      method,
      url: path,
      headers: { host: '127.0.0.1:52063' },
      on(event, cb) { if (event === 'data') chunks.forEach(cb); if (event === 'end') cb(); return req },
      destroy() {},
    }
    const route = routes.get(path)
    if (!route) { resolve({ status: 404, body: null }); return }
    route.handler(req, res)
  })
}

try {
  const statusPath = '/dsh-dania/api/galgame/status'
  const startPath = '/dsh-dania/api/galgame/start'
  const stopPath = '/dsh-dania/api/galgame/stop'
  const st0 = await call(statusPath)
  if (!st0.body || !st0.body.configured || !st0.body.script) throw new Error('status: ' + JSON.stringify(st0.body))
  if (st0.body.port !== PORT) throw new Error('port: ' + st0.body.port)

  const started = await call(startPath, { method: 'POST' })
  if (!started.body || !started.body.ok) throw new Error('start: ' + JSON.stringify(started.body))

  const health = await fetch(`http://127.0.0.1:${PORT}/api/health`).then((r) => r.json())
  if (health.status !== 'ok') throw new Error('health: ' + JSON.stringify(health))
  const page = await fetch(`http://127.0.0.1:${PORT}/debug.html?play=1`)
  if (page.status !== 200) throw new Error('page HTTP ' + page.status)

  const st1 = await call(statusPath)
  if (!st1.body || !st1.body.ready) throw new Error('not ready: ' + JSON.stringify(st1.body))

  const stopped = await call(stopPath, { method: 'POST' })
  if (!stopped.body || !stopped.body.ok) throw new Error('stop: ' + JSON.stringify(stopped.body))
  console.log('galgame host OK:', st0.body.url)
} catch (error) {
  console.error('TEST FAILED:', error.message)
  process.exitCode = 1
} finally {
  for (const fn of disposers.reverse()) { try { fn() } catch {} }
  await new Promise((resolve) => setTimeout(resolve, 300))
  process.exit(process.exitCode || 0)
}
