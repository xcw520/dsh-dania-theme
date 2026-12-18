// dsh-dania — Host 侧插件
//
// 职责：
//   1) 在 DSH 启动时通过 webserver/index-inject 注入一行内联脚本，
//      立刻铺一层「达妮娅 · 星枢演构」开机 CG 的骨架（深空渐变 + 标题 + 加载线），
//      再异步加载本插件的前端 app.js 接管成完整动画。
//   2) 提供前端需要的静态资源与状态接口：
//        GET  /dsh-dania/app.js
//        GET  /dsh-dania/asset/<file>
//        GET  /dsh-dania/api/state
//        POST /dsh-dania/api/prefs
//   3) 从 session/event、agent/status 等只读事件里折叠出「正在演算 / 正在用工具 /
//      等待确认 / 本轮 Token / 今日用量 / 当前模型」，并把 DeepSeek 账号余额缓存给前端。
//
// 所有注册都挂在 apply 的 effect 上，插件停用即全部撤销。

import { openGameBridge } from './animavn-llm.js'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { createWuwa } from './wuwa.js'
import { createVerifier } from './verify/verify.js'

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
let PLUGIN_VERSION = ''
try {
  PLUGIN_VERSION = String(JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf8')).version || '')
} catch {}

function readPluginVersion() {
  try {
    return String(JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf8')).version || '')
  } catch {
    return PLUGIN_VERSION
  }
}
const ASSET_ROOT = path.join(PKG_ROOT, 'assets')
const APP_JS = path.join(ASSET_ROOT, 'app.js')
const DSH_HOME = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
// [本地修改] 默认曲库放到 D 盘，不占用 C 盘；可用环境变量 DANIA_MUSIC_DIR 覆盖
const DEFAULT_MUSIC_DIR = process.env.DANIA_MUSIC_DIR || path.join(DSH_HOME, 'dania-music')
// [本地修改] 壁纸选择：内置可选的图片 CG，以及自定义壁纸的存放目录（选中的本地图片会复制到这里）
const WALLPAPER_BUILTINS = ['dania-bubble.webp', 'dania-dawn.webp', 'dania-summer.webp', 'dania-twins.webp', 'dania-fantasy.webp']
const WALLPAPER_DIR = process.env.DANIA_WALLPAPER_DIR || path.join(DSH_HOME, 'dania-wallpaper')
const WALLPAPER_CUSTOM_RE = /^custom-\d{6,16}\.(?:jpe?g|png|webp|gif)$/i
const WALLPAPER_MAX_BYTES = 40 * 1024 * 1024
const STATE_FILE = path.join(DSH_HOME, '.dania.json')

const ROUTE_BASE = '/dsh-dania'
// [本地修改] 达妮娅 Galgame：AnimaVN 二开，默认监听这个端口（只绑 127.0.0.1）
const GALGAME_DEFAULT_PORT = 5181
const GALGAME_SERVER_SCRIPT = path.join(PKG_ROOT, 'tools', 'galgame_server.py')
const GALGAME_REPO_URL = process.env.DANIA_GALGAME_REPO || 'https://github.com/xcw520/AnimaVN.git'
const DEFAULT_GALGAME_DIR = path.join(DSH_HOME, 'AnimaVN')
const TRUSTED_HOSTS = String(process.env.DANIA_TRUSTED_HOSTS || '')
  .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)

const PREF_KEYS = ['boot', 'theme', 'wallpaper', 'widget', 'bubble', 'balance', 'peak', 'wallpaperFile', 'wallpaperCustom', 'voice', 'voiceFx', 'chime', 'restChime', 'chimeVolume', 'restVolume', 'restReminder', 'focus', 'hotkey', 'volume', 'musicVolume', 'playMode', 'mode', 'scale', 'side', 'bottom', 'x', 'musicDir', 'cgsDisabled', 'bundledMusic', 'trackGain', 'tetrisBest', 'wuwaSize', 'galgameRoot', 'galgamePort']
const DEFAULT_PREFS = {
  boot: true,
  theme: true,
  wallpaper: true,
  widget: true,
  bubble: true,
  balance: true,
  peak: true,
  wallpaperFile: '',
  wallpaperCustom: '',
  voice: true,
  voiceFx: true,
  chime: true,
  restChime: true,
  chimeVolume: 30,
  restVolume: 10,
  volume: 0.85,
  musicVolume: 0.8,
  playMode: 'order',
  mode: 'full',
  scale: 1,
  side: 'right',
  bottom: 92,
  x: -1,
  musicDir: '',
  restReminder: true,
  focus: false,
  hotkey: 'Alt+Shift+D',
  cgsDisabled: [],
  bundledMusic: true,
  trackGain: {},
  tetrisBest: 0,
  // [本地修改] 达妮娅 Galgame（AnimaVN）：仓库根目录留空 = 未配置；可用环境变量给默认值
  galgameRoot: process.env.DANIA_GALGAME_ROOT || '',
  galgamePort: GALGAME_DEFAULT_PORT,
}

const MIME = {
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
}

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
}

function now() { return Date.now() }

function dayKey(d = new Date()) {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return y + '-' + m + '-' + day
}

function clampNumber(value, min, max, fallback) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

function sanitizePrefs(input, base) {
  const out = { ...base }
  if (!input || typeof input !== 'object') return out
  for (const key of PREF_KEYS) {
    if (!(key in input)) continue
    const v = input[key]
    if (key === 'scale') out.scale = clampNumber(v, 0.7, 1.6, out.scale)
    else if (key === 'bottom') out.bottom = clampNumber(v, 12, 640, out.bottom)
    else if (key === 'x') out.x = clampNumber(v, -1, 20000, out.x)
    else if (key === 'musicDir') {
      const s = typeof v === 'string' ? v.trim().slice(0, 400) : ''
      out.musicDir = s && path.isAbsolute(s) ? s : ''
    }
    else if (key === 'hotkey') {
      const s = typeof v === 'string' ? v.trim().slice(0, 40) : ''
      out.hotkey = s && /^(?:(?:Ctrl|Alt|Shift|Meta)\+)*[A-Za-z0-9]+$/.test(s) ? s : out.hotkey
    }
    else if (key === 'volume') out.volume = clampNumber(v, 0, 1, out.volume)
    else if (key === 'tetrisBest') out.tetrisBest = Math.floor(clampNumber(v, 0, 999999999, out.tetrisBest || 0))
    else if (key === 'galgameRoot') {
      const s = typeof v === 'string' ? v.trim().slice(0, 400) : ''
      out.galgameRoot = s && path.isAbsolute(s) ? s : ''
    }
    else if (key === 'galgamePort') out.galgamePort = Math.round(clampNumber(v, 1024, 65535, out.galgamePort || 5181))
    else if (key === 'musicVolume') out.musicVolume = clampNumber(v, 0, 1, out.musicVolume)
    else if (key === 'chimeVolume' || key === 'restVolume') out[key] = Math.round(clampNumber(v, 0, 100, out[key]))
    else if (key === 'playMode') out.playMode = ['order', 'shuffle', 'repeat-one'].includes(v) ? v : 'order'
    else if (key === 'side') out.side = v === 'left' ? 'left' : 'right'
    else if (key === 'mode') out.mode = v === 'ball' ? 'ball' : 'full'
    else if (key === 'cgsDisabled') {
      const seen = new Set()
      const list = []
      for (const item of Array.isArray(v) ? v : []) {
        const s = String(item || '').trim().slice(0, 80)
        if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(s) || seen.has(s)) continue
        seen.add(s)
        list.push(s)
        if (list.length >= 40) break
      }
      out.cgsDisabled = list
    }
    else if (key === 'trackGain') {
      // 响度归一化缓存：{ "歌曲.m4a": 增益(0.3~2.5) }，文件名安全校验 + 限制条数
      const src = (v && typeof v === 'object' && !Array.isArray(v)) ? v : {}
      const map = {}
      for (const [name, raw] of Object.entries(src)) {
        const keyName = String(name || '')
        if (!keyName || keyName.length > 200 || keyName.includes('..') || /[\\/]/.test(keyName)) continue
        const num = Number(raw)
        if (!Number.isFinite(num) || num <= 0) continue
        map[keyName] = Math.min(2.5, Math.max(0.3, Math.round(num * 1000) / 1000))
        if (Object.keys(map).length >= 300) break
      }
      out.trackGain = map
    }
    else if (key === 'wuwaSize') {
      // 鸣潮助手弹窗拉伸后的尺寸：{ w, h }；null 或不合法 = 默认 452 宽、自适应高度
      const src = (v && typeof v === 'object') ? v : null
      const w = src ? Number(src.w) : NaN
      const h = src ? Number(src.h) : NaN
      out.wuwaSize = (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0)
        ? { w: Math.round(clampNumber(w, 320, 1600, 452)), h: Math.round(clampNumber(h, 200, 1400, 420)) }
        : null
    }
    else if (key === 'wallpaperFile') {
      const s = typeof v === 'string' ? v.trim() : ''
      out.wallpaperFile = (WALLPAPER_BUILTINS.includes(s) || WALLPAPER_CUSTOM_RE.test(s)) ? s : ''
    }
    else if (key === 'wallpaperCustom') {
      const s = typeof v === 'string' ? v.trim() : ''
      out.wallpaperCustom = WALLPAPER_CUSTOM_RE.test(s) ? s : ''
    }
    else if (typeof v === 'boolean') out[key] = v
  }
  return out
}

// ---------------------------------------------------------------------------
// 注入行：桌面端唯一能提前生效的通道（与 dsh-whale-widget 相同做法）。
// 内联脚本而不是 script-src，避免路由不可用时把整个启动链 reject 掉。
// ---------------------------------------------------------------------------
const BOOT_STAGE_CSS = [
  'html[data-dn-boot] body>*:not(#dn-boot):not(script):not(style){opacity:0!important;pointer-events:none!important}',
  '#dn-boot{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:flex-start;',
  'padding:0 clamp(26px,6vw,96px);',
  'background:radial-gradient(120% 90% at 72% 38%,#1a2a55 0%,#0a1122 52%,#04060d 100%);',
  'color:#e9eefc;font-family:"PingFang SC","Microsoft YaHei",system-ui,sans-serif;transition:opacity .55s ease}',
  '#dn-boot .dn-seed{display:flex;flex-direction:column;align-items:flex-start;gap:16px;transform:translateY(-6px);',
  'transition:opacity .18s ease,transform .18s ease}',
  '#dn-boot .dn-seed b{font-weight:600;font-size:clamp(15px,1.05vw,21px);letter-spacing:.42em;opacity:.9}',
  '#dn-boot .dn-seed em{font-style:normal;font-size:clamp(11px,.85vw,15px);letter-spacing:.3em;color:#8fa3c8}',
  '#dn-boot .dn-seed i{display:block;width:clamp(132px,10vw,200px);height:2px;border-radius:2px;',
  'background:linear-gradient(90deg,transparent,#ff8fbe,#9d8cff,transparent);animation:dn-seed 1.5s ease-in-out infinite}',
  '@keyframes dn-seed{0%{transform:scaleX(.18);opacity:.25}50%{transform:scaleX(1);opacity:1}100%{transform:scaleX(.18);opacity:.25}}',
  '@media (prefers-reduced-motion:reduce){#dn-boot .dn-seed i{animation:none}}',
].join('')

function injectionText() {
  return '(function(){try{' +
    'var d=document,h=d.documentElement;' +
    'if(window.__DN_LOADED__)return;' +
    'var off=false;try{var p=JSON.parse(localStorage.getItem("dania.prefs.v1")||"null");if(p&&p.boot===false)off=true}catch(e){}' +
    'if(h.getAttribute("data-dn-boot")&&off){h.removeAttribute("data-dn-boot")}' +
    'function mk(){try{' +
      'if(off)return;' +
      'if(d.getElementById("dn-boot"))return;' +
      'var st=d.createElement("style");st.id="dn-boot-style";st.textContent=' + JSON.stringify(BOOT_STAGE_CSS) + ';' +
      '(d.head||h).appendChild(st);' +
      'var b=d.createElement("div");b.id="dn-boot";' +
      'b.innerHTML=\'<div class="dn-seed"><b>达妮娅</b><i></i><em>DANIA · 虚质科学部</em></div>\';' +
      '(d.body||h).appendChild(b);' +
    '}catch(e){}}' +
    'if(!off){' +
      'h.setAttribute("data-dn-boot","1");' +
      'if(d.body)mk();else d.addEventListener("DOMContentLoaded",mk,{once:true});' +
      'var reveal=function(){try{' +
        'h.removeAttribute("data-dn-boot");' +
        'var st=d.getElementById("dn-boot-style");if(st&&st.parentNode)st.parentNode.removeChild(st);' +
        'var b=d.getElementById("dn-boot");if(b){b.style.opacity="0";setTimeout(function(){try{b.remove()}catch(e){}},650)}' +
      '}catch(e){}};' +
      'setTimeout(function(){if(!window.__DN_READY__)reveal()},11000);' +
    '}' +
    'var s=d.createElement("script");s.src="' + ROUTE_BASE + '/app.js?v=' + Date.now() + '";s.async=false;' +
    's.onerror=function(){try{var b=d.getElementById("dn-boot");if(b){b.style.opacity="0";setTimeout(function(){try{b.remove()}catch(e){}},650)}}catch(e){}' +
      'try{h.removeAttribute("data-dn-boot");var st=d.getElementById("dn-boot-style");if(st&&st.parentNode)st.parentNode.removeChild(st)}catch(e){}};' +
    '(d.body||h).appendChild(s);' +
  '}catch(e){try{document.documentElement.removeAttribute("data-dn-boot")}catch(e2){}}})()'
}

export default {
  name: 'dsh-dania',
  apply(root) {
    // ------------------------------------------------------------------
    // ① 注入行（不依赖任何服务，必须最先注册）
    // ------------------------------------------------------------------
    const rowDisposers = []
    root.effect(() => () => {
      for (const dispose of rowDisposers) { try { dispose() } catch {} }
    })
    rowDisposers.push(root.on('webserver/index-inject', (table) => {
      try {
        if (!Array.isArray(table)) return
        for (const row of table) {
          if (!row) continue
          if (row.kind === 'script' && typeof row.text === 'string' && row.text.indexOf(ROUTE_BASE + '/app.js') >= 0) return
          if (row.kind === 'script-src' && String(row.src || '').indexOf(ROUTE_BASE + '/app.js') >= 0) return
        }
        table.push({ kind: 'script', placement: 'body', text: injectionText() })
      } catch {}
    }))

    // ------------------------------------------------------------------
    // ② 余额 / 用量 / 实时状态的折叠
    // ------------------------------------------------------------------
    const live = {
      running: new Set(),
      sessions: 0,
      model: '',      provider: '', effort: '', tool: '',
      toolAt: 0,
      waiting: null,
      turnTokens: 0,
      contextTokens: 0,
      turnActive: false,
      lastTurn: null,
      errorAt: 0,
      permPreset: '',
      permFullAt: 0,
      permUlt: null,
      updatedAt: 0,
    }
    const turnAgg = new Map() // sessionId -> { turn, tokens, model }
    const permSeen = new Map() // sessionId -> 最近一次见过的 permission/preset
    const turned = new Set()   // 跑过 turn/start 的会话：区分「会话创建即完全权限」和「任务中切换完全权限」
    let persisted = readPersisted()
    let balanceState = { at: 0, ok: false, total: null, currency: 'CNY', error: '' }
    const verifier = createVerifier()
    try { seedBundledMusic() } catch {}

    // ------------------------------------------------------------------
    // [本地修改] 达妮娅 Galgame（AnimaVN）：按需拉起后端 + 打包好的前端
    // ------------------------------------------------------------------
    let gameSelection = null
    let galgameChild = null
    let galgameBoot = null
    let galgameLastError = ''

    function galgameRoot() {
      const root = String(persisted.prefs.galgameRoot || '').trim()
      return root && path.isAbsolute(root) ? root : ''
    }
    function galgamePort() {
      const port = Number(persisted.prefs.galgamePort)
      return Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : GALGAME_DEFAULT_PORT
    }
    function galgameUrl() {
      return 'http://127.0.0.1:' + galgamePort() + '/debug.html?play=1'
    }
    /** 探测 AnimaVN 是否已经在这个端口上（看 /api/health，别被别的服务骗了）。 */
    async function galgameRunning(port = galgamePort()) {
      try {
        const res = await fetch('http://127.0.0.1:' + port + '/api/health', { signal: AbortSignal.timeout(1200) })
        if (!res.ok) return false
        const body = await res.json()
        return !!body && body.status === 'ok'
      } catch { return false }
    }
    /** 子进程环境：清掉 DSH 注入的 NO_PROXY 里带方括号的条目，否则 httpx 会报 Invalid port。 */
    function galgameEnv() {
      const base = process.env.NO_PROXY ?? process.env.no_proxy ?? ''
      const cleaned = base.split(',').map((s) => s.trim()).filter((s) => s && !s.includes('[')).join(',')
      return { ...process.env, NO_PROXY: cleaned, no_proxy: cleaned }
    }
    function galgameLogPath() {
      return path.join(DSH_HOME, '.dania-galgame.log')
    }
    function attachGalgameLog(child) {
      const sink = (chunk) => { try { fs.appendFileSync(galgameLogPath(), chunk) } catch {} }
      child.stdout?.on('data', sink)
      child.stderr?.on('data', sink)
      child.on('error', (error) => { galgameLastError = String((error && error.message) || error) })
    }
    async function ensureGalgame(ctx) {
      const port = galgamePort()
      if (await galgameRunning(port)) return { ok: true, url: galgameUrl(), port }
      if (galgameBoot) return galgameBoot
      const root = galgameRoot()
      if (!root) return { ok: false, code: 'unconfigured', error: '还没配置 AnimaVN 目录' }
      const python = path.join(root, 'AnimaBackend', '.venv',
        process.platform === 'win32' ? 'Scripts' : 'bin',
        process.platform === 'win32' ? 'python.exe' : 'python')
      const backend = path.join(root, 'AnimaBackend', 'app', 'main.py')
      const web = path.join(root, 'frontend', 'dist', 'index.html')
      if (!fs.existsSync(python)) return { ok: false, code: 'incomplete', root, error: '还没准备后端环境：找不到 ' + python }
      if (!fs.existsSync(backend)) return { ok: false, code: 'incomplete', root, error: '目录不对：找不到 ' + backend }
      if (!fs.existsSync(web)) return { ok: false, code: 'incomplete', root, error: '前端还没构建：找不到 ' + web + '（可点「一键下载并部署」自动完成）' }
      if (!fs.existsSync(GALGAME_SERVER_SCRIPT)) return { ok: false, error: '插件缺少启动脚本：' + GALGAME_SERVER_SCRIPT }

      galgameLastError = ''
      const boot = (async () => {
        try {
          fs.appendFileSync(galgameLogPath(), '\n=== ' + new Date().toISOString() + ' galgame boot ===\n')
        } catch {}
        let bridge
        try {
          bridge = await openGameBridge(() => ctx.get('llm'), () => gameSelection || currentModel(), readBody)
          const child = spawn(python, [GALGAME_SERVER_SCRIPT, '--root', root, '--port', String(port)], {
            cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...galgameEnv(), ...bridge.env },
          })
          child.once('close', () => bridge.close())
          galgameChild = child
          attachGalgameLog(child)
          child.on('exit', (code) => {
            if (galgameChild === child) galgameChild = null
            if (code !== 0 && code !== null) galgameLastError = 'galgame 服务退出，code=' + code
          })
        } catch (error) {
          bridge?.close()
          galgameLastError = '启动失败：' + String((error && error.message) || error)
          return { ok: false, error: galgameLastError }
        }
        const deadline = Date.now() + 90_000
        while (Date.now() < deadline) {
          if (await galgameRunning(port)) return { ok: true, url: galgameUrl(), port }
          if (!galgameChild) {
            return { ok: false, error: galgameLastError || 'galgame 服务提前退出，详情见 .dania-galgame.log' }
          }
          await new Promise((resolve) => setTimeout(resolve, 1200))
        }
        galgameLastError = '等待 galgame 服务就绪超时'
        return { ok: false, error: galgameLastError }
      })().then((result) => {
        galgameBoot = null
        return result
      })
      galgameBoot = boot
      return boot
    }
    async function stopGalgame() {
      galgameBoot = null
      const child = galgameChild
      galgameChild = null
      if (child) { try { child.kill() } catch {} }
      const port = galgamePort()
      const deadline = Date.now() + 8000
      while (Date.now() < deadline) {
        if (!(await galgameRunning(port))) return { ok: true }
        await new Promise((resolve) => setTimeout(resolve, 250))
      }
      return { ok: false, error: '8 秒内没停下来' }
    }

    // [本地修改] 达妮娅 Galgame：一键下载并部署 AnimaVN 二开版
    const galgameDeploy = {
      state: 'idle', // idle | running | done | error
      step: '',
      progress: 0,
      root: '',
      error: '',
      logs: [],
    }
    function pushDeployLog(text) {
      const lines = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')
      for (const line of lines) {
        const trimmed = line.trimEnd()
        if (!trimmed) continue
        galgameDeploy.logs.push(trimmed)
        if (galgameDeploy.logs.length > 80) galgameDeploy.logs.shift()
      }
    }
    function galgameDeploySnapshot() {
      return {
        state: galgameDeploy.state,
        step: galgameDeploy.step,
        progress: galgameDeploy.progress,
        root: galgameDeploy.root,
        error: galgameDeploy.error,
        logs: galgameDeploy.logs.slice(),
      }
    }
    function runDeployCmd(cmd, args, opts = {}) {
      return new Promise((resolve, reject) => {
        pushDeployLog('> ' + cmd + ' ' + args.join(' '))
        const child = spawn(cmd, args, {
          cwd: opts.cwd,
          windowsHide: true,
          shell: !!opts.shell,
          stdio: ['ignore', 'pipe', 'pipe'],
          env: { ...galgameEnv(), ...(opts.env || {}) },
        })
        child.stdout?.on('data', (chunk) => pushDeployLog(chunk.toString('utf8')))
        child.stderr?.on('data', (chunk) => pushDeployLog(chunk.toString('utf8')))
        child.on('error', (err) => reject(err))
        child.on('close', (code) => {
          if (code === 0) resolve()
          else reject(new Error(cmd + ' 退出码 ' + code))
        })
      })
    }
    async function findSystemPython() {
      const candidates = process.platform === 'win32'
        ? [['python', ['--version']], ['py', ['-3', '--version']]]
        : [['python3', ['--version']], ['python', ['--version']]]
      for (const [bin, args] of candidates) {
        try {
          await new Promise((resolve, reject) => {
            const c = spawn(bin, args, { windowsHide: true, stdio: 'ignore' })
            c.on('error', reject)
            c.on('close', (code) => (code === 0 ? resolve() : reject(new Error('exit ' + code))))
          })
          return bin === 'py' ? { bin: 'py', prefix: ['-3'] } : { bin, prefix: [] }
        } catch {}
      }
      throw new Error('未检测到 Python（需要 Python 3.11+），请先安装 Python 并加入 PATH')
    }
    function startGalgameDeploy(inputRoot) {
      if (galgameDeploy.state === 'running') {
        return { ok: true, alreadyRunning: true, deploy: galgameDeploySnapshot() }
      }
      const raw = String(inputRoot || '').trim() || DEFAULT_GALGAME_DIR
      const targetRoot = path.resolve(raw)
      galgameDeploy.state = 'running'
      galgameDeploy.step = '准备部署目录…'
      galgameDeploy.progress = 5
      galgameDeploy.root = targetRoot
      galgameDeploy.error = ''
      galgameDeploy.logs = []
      pushDeployLog('目标目录: ' + targetRoot)
      pushDeployLog('二开仓库: ' + GALGAME_REPO_URL)

      ;(async () => {
        try {
          const backendDir = path.join(targetRoot, 'AnimaBackend')
          const backendMain = path.join(backendDir, 'app', 'main.py')
          const frontendDir = path.join(targetRoot, 'frontend')
          const frontendDist = path.join(frontendDir, 'dist', 'index.html')
          const venvDir = path.join(backendDir, '.venv')
          const venvPython = path.join(
            venvDir,
            process.platform === 'win32' ? 'Scripts' : 'bin',
            process.platform === 'win32' ? 'python.exe' : 'python',
          )

          // 1. 拉取或更新 AnimaVN 二开仓库
          galgameDeploy.step = '1/3 正在下载 AnimaVN 二开源码…'
          galgameDeploy.progress = 15
          if (fs.existsSync(path.join(targetRoot, '.git')) && fs.existsSync(backendMain)) {
            pushDeployLog('检测到已有仓库，尝试拉取最新代码…')
            try {
              await runDeployCmd('git', ['-C', targetRoot, 'pull', '--ff-only'])
            } catch (e) {
              pushDeployLog('跳过 git pull（可能存在本地修改）：' + String((e && e.message) || e))
            }
          } else if (!fs.existsSync(backendMain)) {
            fs.mkdirSync(path.dirname(targetRoot), { recursive: true })
            await runDeployCmd('git', ['clone', '--depth', '1', GALGAME_REPO_URL, targetRoot])
          } else {
            pushDeployLog('检测到已有源码目录，跳过克隆。')
          }

          // 2. 创建 Python 虚拟环境并安装后端依赖
          galgameDeploy.step = '2/3 正在配置 Python 后端环境（首次安装约 1-3 分钟）…'
          galgameDeploy.progress = 45
          if (!fs.existsSync(venvPython)) {
            const py = await findSystemPython()
            await runDeployCmd(py.bin, [...py.prefix, '-m', 'venv', venvDir], { cwd: backendDir })
          }
          await runDeployCmd(venvPython, ['-m', 'pip', 'install', '-e', '.'], { cwd: backendDir })

          // 3. 安装前端依赖并构建 frontend/dist
          galgameDeploy.step = '3/3 正在构建前端界面…'
          galgameDeploy.progress = 78
          const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm'
          if (!fs.existsSync(path.join(frontendDir, 'node_modules'))) {
            await runDeployCmd(npmBin, ['install'], { cwd: frontendDir, shell: process.platform === 'win32' })
          }
          if (!fs.existsSync(frontendDist) || fs.existsSync(path.join(targetRoot, '.git'))) {
            await runDeployCmd(npmBin, ['run', 'build'], {
              cwd: frontendDir,
              shell: process.platform === 'win32',
              env: { VITE_API_BASE_URL: '' },
            })
          }

          if (!fs.existsSync(venvPython)) throw new Error('后端环境未就绪：找不到 ' + venvPython)
          if (!fs.existsSync(frontendDist)) throw new Error('前端构建产物缺失：找不到 ' + frontendDist)

          // 4. 保存配置
          persisted.prefs = sanitizePrefs({ galgameRoot: targetRoot }, persisted.prefs)
          writePersisted()
          galgameDeploy.step = '部署完成，正在启动 AnimaVN…'
          galgameDeploy.progress = 100
          galgameDeploy.state = 'done'
          pushDeployLog('部署完成！')
        } catch (err) {
          const msg = String((err && err.message) || err)
          galgameDeploy.state = 'error'
          galgameDeploy.error = msg
          galgameDeploy.step = '部署失败'
          pushDeployLog('错误: ' + msg)
        }
      })()

      return { ok: true, deploy: galgameDeploySnapshot() }
    }

    // ---- 系统级悬浮球（独立窗口进程）--------------------------------------
    // 注：DSH 的 Host 跑在 Electron 的子进程里，拿不到 BrowserWindow，
    // 因此这里用独立的 WPF 窗口进程实现「置顶悬浮球」，而不是 Electron 窗口。
    let orbChild = null
    let orbClickSeq = 0
    let orbMenuSeq = 0
    let orbMusicSeq = 0
    let musicCmd = { action: '', seq: 0 }
    let orbError = ''
    let webOrigin = ''
    let musicNow = { title: '', playing: false, at: 0, position: 0, duration: 0 }
    let biliCookie = { value: '', at: 0 }

    function musicDir() {
      const custom = String(persisted.prefs.musicDir || '').trim()
      if (custom && path.isAbsolute(custom)) {
        try {
          fs.mkdirSync(custom, { recursive: true })
          return custom
        } catch {}
      }
      try { fs.mkdirSync(DEFAULT_MUSIC_DIR, { recursive: true }) } catch {}
      return DEFAULT_MUSIC_DIR
    }

    function listMusic() {
      const dir = musicDir()
      try { fs.mkdirSync(dir, { recursive: true }) } catch {}
      const files = []
      try {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          if (!entry.isFile()) continue
          if (!/\.(mp3|m4a|aac|ogg|wav|flac|opus|webm)$/i.test(entry.name)) continue
          try {
            const st = fs.statSync(path.join(dir, entry.name))
            files.push({ name: entry.name, size: st.size })
          } catch {}
        }
      } catch {}
      files.sort((a, b) => a.name.localeCompare(b.name, 'zh'))
      return files
    }

    // 自带两首达妮娅角色曲（坠入虚无、直到下次再见）：首次启用时复制进本地曲库。
    // prefs.bundledMusic === false 时不再自动复制（已存在的文件不动）。
    function seedBundledMusic() {
      if (persisted.prefs.bundledMusic === false) return
      const dir = musicDir()
      try { fs.mkdirSync(dir, { recursive: true }) } catch { return }
      const bundledDir = path.join(ASSET_ROOT, 'music')
      let bundled = []
      try { bundled = fs.readdirSync(bundledDir) } catch { return }
      for (const name of bundled) {
        if (!/\.(m4a|mp3|ogg|wav|flac)$/i.test(name)) continue
        const dst = path.join(dir, name)
        if (fs.existsSync(dst)) continue
        try { fs.copyFileSync(path.join(bundledDir, name), dst) } catch {}
      }
    }



    function safeMusicName(name) {      const base = path.basename(String(name || ''))
      if (!base || base === '.' || base === '..') return ''
      if (base.includes('..')) return ''
      return base
    }

    function sanitizeFileStem(title) {
      let s = String(title || '').replace(/<[^>]+>/g, '').replace(/\.(mp3|m4a|aac|ogg|wav|flac|opus|webm)$/i, '')
      s = s.replace(/[\u0000-\u001f<>:"/\\|?*]/g, ' ').replace(/\s+/g, ' ').trim()
      s = s.replace(/[. ]+$/, '')
      if (s.length > 80) s = s.slice(0, 80).trim()
      return s || 'track'
    }

    // ---- 按会话 ID 彻底删除 DSH 对话 --------------------------------------
    // DSH 官方只有「归档」（会话日志仍留在磁盘上）。这里做真正的删除：
    //   sessions/<工作区编码>/<id>/                     会话日志
    //   storages/session_projcache/sessions/<id>.json   投影缓存
    //   storages/dsh-context/overview-cache.v1.json     会话概览缓存条目
    // 正在使用中的会话一律拒绝：内存里的 Session 没法安全卸载，删了会损坏运行状态。
    const SESSION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/

    function sessionDirs(id) {
      const root = path.join(DSH_HOME, 'sessions')
      const out = []
      let entries = []
      try { entries = fs.readdirSync(root, { withFileTypes: true }) } catch { return out }
      for (const entry of entries) {
        if (!entry.isDirectory()) continue
        const dir = path.join(root, entry.name, id)
        try {
          if (fs.statSync(dir).isDirectory()) out.push({ dir, label: 'sessions/' + entry.name + '/' + id })
        } catch {}
      }
      return out
    }

    function isLiveSession(ctx, id) {
      try {
        const sessions = typeof ctx.get === 'function' ? ctx.get('sessions') : null
        if (!sessions) return false
        if (typeof sessions.get === 'function' && sessions.get(id)) return true
        if (typeof sessions.list === 'function') {
          for (const session of sessions.list()) {
            if (String((session && session.id) || '') === id) return true
          }
        }
      } catch {}
      return false
    }

    function dropOverviewEntry(id) {
      const file = path.join(DSH_HOME, 'storages', 'dsh-context', 'overview-cache.v1.json')
      try {
        const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
        if (!raw || !Array.isArray(raw.sessions)) return false
        const kept = raw.sessions.filter((entry) => {
          const sid = entry && entry.session && entry.session.id
          return String(sid || '') !== id
        })
        if (kept.length === raw.sessions.length) return false
        raw.sessions = kept
        const tmp = file + '.tmp'
        fs.writeFileSync(tmp, JSON.stringify(raw), 'utf8')
        fs.renameSync(tmp, file)
        return true
      } catch { return false }
    }

    function deleteSessionById(ctx, rawId) {
      const id = String(rawId || '').trim()
      if (!SESSION_ID_RE.test(id)) return { ok: false, error: 'invalid-id' }
      if (isLiveSession(ctx, id)) return { ok: false, error: 'live-session' }
      const removed = []
      for (const entry of sessionDirs(id)) {
        try {
          fs.rmSync(entry.dir, { recursive: true, force: true })
          removed.push(entry.label)
        } catch (err) {
          return { ok: false, error: 'remove-failed', detail: String((err && err.message) || err).slice(0, 160) }
        }
      }
      if (!removed.length) return { ok: false, error: 'not-found' }
      const cache = path.join(DSH_HOME, 'storages', 'session_projcache', 'sessions', id + '.json')
      try {
        if (fs.existsSync(cache)) {
          fs.unlinkSync(cache)
          removed.push('storages/session_projcache/sessions/' + id + '.json')
        }
      } catch {}
      try { if (dropOverviewEntry(id)) removed.push('storages/dsh-context/overview-cache.v1.json') } catch {}
      return { ok: true, removed }
    }

    async function biliHeaders() {
      if (!biliCookie.value || now() - biliCookie.at > 30 * 60_000) {
        try {
          const res = await fetch('https://www.bilibili.com/', {
            headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36' },
            signal: AbortSignal.timeout(15_000),
          })
          const cookies = res.headers.getSetCookie ? res.headers.getSetCookie() : []
          biliCookie = { value: cookies.map((c) => c.split(';')[0]).join('; '), at: now() }
        } catch {
          biliCookie = { value: '', at: now() }
        }
      }
      return {
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36',
        referer: 'https://www.bilibili.com/',
        cookie: biliCookie.value,
      }
    }

    async function searchBilibili(query) {
      const q = String(query || '').trim()
      if (!q) return []
      const headers = await biliHeaders()
      const url = 'https://api.bilibili.com/x/web-interface/search/type?search_type=video&page=1&page_size=20&keyword=' + encodeURIComponent(q)
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) })
      const json = await res.json()
      const list = (json && json.data && Array.isArray(json.data.result)) ? json.data.result : []
      return list.slice(0, 5).map((v) => ({
        bvid: String(v.bvid || ''),
        title: String(v.title || '').replace(/<[^>]+>/g, '').trim(),
        author: String(v.author || ''),
        duration: String(v.duration || ''),
        pic: String(v.pic || '').replace(/^\/\//, 'https://'),
      })).filter((v) => v.bvid)
    }

    // 识别输入里的 B 站视频：BV 号 / av 号 / 视频链接 / b23.tv 短链
    function extractBiliId(text) {
      const s = String(text || '').trim()
      if (!s) return null
      const bv = /(BV[0-9A-Za-z]{10,})/.exec(s)
      if (bv) return { bvid: bv[1] }
      const av = /(?:^|[^0-9A-Za-z])(?:av|AV)\s*(\d{3,})/.exec(s)
      if (av) return { aid: av[1] }
      const short = /(?:https?:\/\/)?(?:b23\.tv|bili2233\.cn)\/([0-9A-Za-z]{4,})/.exec(s)
      if (short) return { short: short[1] }
      return null
    }

    async function resolveShortBiliLink(code) {
      const headers = await biliHeaders()
      const res = await fetch('https://b23.tv/' + encodeURIComponent(code), {
        headers, redirect: 'follow', signal: AbortSignal.timeout(20_000),
      })
      const finalUrl = String(res.url || '')
      const bv = /(BV[0-9A-Za-z]{10,})/.exec(finalUrl)
      if (bv) return { bvid: bv[1] }
      const av = /(?:av|AV)(\d{3,})/.exec(finalUrl)
      if (av) return { aid: av[1] }
      return null
    }

    // 直接粘贴链接时：解析出单个视频（字段和搜索结果一致），不经过关键词搜索
    async function resolveBiliLink(query) {
      let id = extractBiliId(query)
      if (!id) return null
      if (id.short) id = await resolveShortBiliLink(id.short)
      if (!id) throw new Error('无法识别这个 B 站短链')
      const headers = await biliHeaders()
      const url = id.bvid
        ? 'https://api.bilibili.com/x/web-interface/view?bvid=' + encodeURIComponent(id.bvid)
        : 'https://api.bilibili.com/x/web-interface/view?aid=' + encodeURIComponent(id.aid)
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) })
      const json = await res.json()
      if (!json || json.code !== 0 || !json.data) throw new Error('无法读取视频信息，请检查链接')
      const v = json.data
      const bvid = String(v.bvid || id.bvid || '')
      if (!bvid) throw new Error('无法读取视频信息，请检查链接')
      const durSec = Number(v.duration) || 0
      const duration = durSec > 0
        ? (Math.floor(durSec / 60) + ':' + String(durSec % 60).padStart(2, '0'))
        : ''
      return {
        bvid,
        title: String(v.title || '').replace(/<[^>]+>/g, '').trim(),
        author: String((v.owner && v.owner.name) || ''),
        duration,
        pic: String(v.pic || '').replace(/^\/\//, 'https://'),
      }
    }

    async function downloadBilibiliAudio(bvid, title) {
      const headers = await biliHeaders()
      const viewRes = await fetch('https://api.bilibili.com/x/web-interface/view?bvid=' + encodeURIComponent(bvid), {
        headers, signal: AbortSignal.timeout(20_000),
      })
      const view = await viewRes.json()
      if (!view || view.code !== 0 || !view.data) throw new Error('无法读取视频信息')
      const cid = (view.data.pages && view.data.pages[0] && view.data.pages[0].cid) || view.data.cid
      if (!cid) throw new Error('没有可用的分P')
      const playRes = await fetch(
        'https://api.bilibili.com/x/player/playurl?bvid=' + encodeURIComponent(bvid) + '&cid=' + cid + '&fnval=16&fnver=0&fourk=0',
        { headers, signal: AbortSignal.timeout(20_000) },
      )
      const play = await playRes.json()
      const audios = (play && play.data && play.data.dash && Array.isArray(play.data.dash.audio)) ? play.data.dash.audio : []
      if (!audios.length) throw new Error('这首歌没有可下载的音频流（可能需要登录）')
      audios.sort((a, b) => (b.bandwidth || 0) - (a.bandwidth || 0))
      const audioUrl = audios[0].baseUrl || audios[0].base_url
      if (!audioUrl) throw new Error('音频地址为空')
      const audioRes = await fetch(audioUrl, { headers, signal: AbortSignal.timeout(90_000) })
      if (!audioRes.ok) throw new Error('音频下载失败 HTTP ' + audioRes.status)
      const buf = Buffer.from(await audioRes.arrayBuffer())
      if (buf.length < 10_000) throw new Error('音频数据异常')
      const dir = musicDir()
      fs.mkdirSync(dir, { recursive: true })
      const name = sanitizeFileStem(title || view.data.title) + '.m4a'
      let target = path.join(dir, name)
      if (fs.existsSync(target)) {
        target = path.join(dir, sanitizeFileStem(title || view.data.title) + ' - ' + bvid + '.m4a')
      }
      fs.writeFileSync(target, buf)
      return path.basename(target)
    }

    const previewCache = new Map()

    async function resolvePreviewAudio(bvid) {
      const key = String(bvid || '')
      const hit = previewCache.get(key)
      if (hit && now() - hit.at < 5 * 60_000) return hit.buf
      const headers = await biliHeaders()
      const viewRes = await fetch('https://api.bilibili.com/x/web-interface/view?bvid=' + encodeURIComponent(key), {
        headers, signal: AbortSignal.timeout(20_000),
      })
      const view = await viewRes.json()
      if (!view || view.code !== 0 || !view.data) throw new Error('无法读取视频信息')
      const cid = (view.data.pages && view.data.pages[0] && view.data.pages[0].cid) || view.data.cid
      if (!cid) throw new Error('没有可试听的分P')
      const playRes = await fetch(
        'https://api.bilibili.com/x/player/playurl?bvid=' + encodeURIComponent(key) + '&cid=' + cid + '&fnval=16&fnver=0&fourk=0',
        { headers, signal: AbortSignal.timeout(20_000) },
      )
      const play = await playRes.json()
      const audios = (play && play.data && play.data.dash && Array.isArray(play.data.dash.audio)) ? play.data.dash.audio : []
      if (!audios.length) throw new Error('这首歌没有可试听的音频流')
      // 试听用最低码率，首响更快
      audios.sort((a, b) => (a.bandwidth || 0) - (b.bandwidth || 0))
      const audioUrl = audios[0].baseUrl || audios[0].base_url
      if (!audioUrl) throw new Error('音频地址为空')
      const audioRes = await fetch(audioUrl, { headers, signal: AbortSignal.timeout(90_000) })
      if (!audioRes.ok) throw new Error('试听音频获取失败 HTTP ' + audioRes.status)
      const buf = Buffer.from(await audioRes.arrayBuffer())
      if (buf.length < 10_000) throw new Error('试听音频数据异常')
      previewCache.set(key, { buf, at: now() })
      if (previewCache.size > 4) {
        const oldest = [...previewCache.entries()].sort((a, b) => a[1].at - b[1].at)[0]
        if (oldest) previewCache.delete(oldest[0])
      }
      return buf
    }

    function sendBuffer(req, res, buf, mime) {
      const range = req.headers.range
      if (range) {
        const m = /^bytes=(\d*)-(\d*)$/.exec(String(range))
        if (m) {
          let start = m[1] ? Number(m[1]) : 0
          let end = m[2] ? Number(m[2]) : buf.length - 1
          if (!Number.isFinite(start) || start < 0) start = 0
          if (!Number.isFinite(end) || end >= buf.length) end = buf.length - 1
          if (start > end) { res.writeHead(416, { 'Content-Range': 'bytes */' + buf.length }); res.end(); return }
          res.writeHead(206, {
            'Content-Type': mime,
            'Content-Range': 'bytes ' + start + '-' + end + '/' + buf.length,
            'Accept-Ranges': 'bytes',
            'Content-Length': String(end - start + 1),
            'Cache-Control': 'no-store',
          })
          res.end(buf.subarray(start, end + 1))
          return
        }
      }
      res.writeHead(200, {
        'Content-Type': mime,
        'Content-Length': String(buf.length),
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-store',
      })
      res.end(buf)
    }

    function xmlEscape(s) {
      return String(s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;')
    }

    // 用计划任务执行（Task Scheduler 在 DSH 的 Job 之外启动 wscript -> cmd，窗口不可见）。
    // 注意：schtasks /create 默认会给任务加上「使用电池时不启动 / 切到电池就停止」，
    // 笔记本用电池时任务只会排队不执行，而 schtasks /run 仍返回成功，重启/退出就静默失效。
    // 所以这里用任务 XML 显式把这两项关掉；XML 建不出来时退回旧的 /create 方式（交流电下仍可用）。
    function startDetachedTask(taskName, vbsPath) {
      const user = (process.env.USERDOMAIN ? process.env.USERDOMAIN + '\\' : '') + (process.env.USERNAME || os.userInfo().username)
      const xmlPath = path.join(DSH_HOME, '.dania-task.xml')
      const xml = [
        '<?xml version="1.0" encoding="UTF-16"?>',
        '<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">',
        '  <RegistrationInfo><Author>' + xmlEscape(user) + '</Author></RegistrationInfo>',
        '  <Triggers />',
        '  <Principals>',
        '    <Principal id="Author">',
        '      <UserId>' + xmlEscape(user) + '</UserId>',
        '      <LogonType>InteractiveToken</LogonType>',
        '      <RunLevel>LeastPrivilege</RunLevel>',
        '    </Principal>',
        '  </Principals>',
        '  <Settings>',
        '    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>',
        '    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>',
        '    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>',
        '    <AllowHardTerminate>true</AllowHardTerminate>',
        '    <StartWhenAvailable>true</StartWhenAvailable>',
        '    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>',
        '    <AllowStartOnDemand>true</AllowStartOnDemand>',
        '    <Enabled>true</Enabled>',
        '    <Hidden>false</Hidden>',
        '    <RunOnlyIfIdle>false</RunOnlyIfIdle>',
        '    <WakeToRun>false</WakeToRun>',
        '    <ExecutionTimeLimit>PT10M</ExecutionTimeLimit>',
        '    <Priority>5</Priority>',
        '    <IdleSettings><StopOnIdleEnd>false</StopOnIdleEnd><RestartOnIdle>false</RestartOnIdle></IdleSettings>',
        '  </Settings>',
        '  <Actions Context="Author">',
        '    <Exec>',
        '      <Command>wscript.exe</Command>',
        '      <Arguments>//B //Nologo &quot;' + xmlEscape(vbsPath) + '&quot;</Arguments>',
        '    </Exec>',
        '  </Actions>',
        '</Task>',
      ].join('\r\n')
      let create = null
      try {
        // schtasks /xml 要求 Unicode 文件（UTF-16LE 带 BOM）
        fs.writeFileSync(xmlPath, '\ufeff' + xml, 'utf16le')
        create = spawnSync('schtasks.exe', ['/create', '/tn', taskName, '/xml', xmlPath, '/f'], { windowsHide: true, encoding: 'utf8' })
      } catch {}
      if (!create || create.status !== 0) {
        create = spawnSync('schtasks.exe', [
          '/create', '/tn', taskName, '/tr', 'wscript.exe //B //Nologo "' + vbsPath + '"', '/sc', 'once', '/st', '23:59', '/f',
        ], { windowsHide: true, encoding: 'utf8' })
      }
      if (create.status !== 0) {
        return { ok: false, error: 'schtasks-create', detail: String(create.stderr || create.stdout || '').slice(0, 300) }
      }
      const run = spawnSync('schtasks.exe', ['/run', '/tn', taskName], { windowsHide: true, encoding: 'utf8' })
      if (run.status !== 0) {
        return { ok: false, error: 'schtasks-run', detail: String(run.stderr || run.stdout || '').slice(0, 300) }
      }
      return { ok: true }
    }

    function quitDsh(dry) {
      const exe = process.execPath
      if (process.platform !== 'win32' || !exe) return { ok: false, error: 'unsupported' }
      const image = path.basename(exe)
      const cmdPath = path.join(DSH_HOME, '.dania-quit.cmd')
      const vbsPath = path.join(DSH_HOME, '.dania-quit.vbs')
      const logPath = path.join(DSH_HOME, '.dania-restart.log')
      const taskName = 'DaniaQuit'
      const bat = [
        '@echo off',
        'setlocal',
        'ping -n 2 127.0.0.1 >nul',
        'taskkill /f /im "' + image + '" >nul 2>&1',
        '>> "' + logPath + '" echo [%date% %time%] quit done',
        'schtasks /delete /tn "' + taskName + '" /f >nul 2>&1',
        'exit /b 0',
      ].join('\r\n')
      try {
        fs.writeFileSync(cmdPath, bat, 'ascii')
        fs.writeFileSync(vbsPath, 'Set sh = CreateObject("WScript.Shell")\r\nsh.Run "cmd.exe /c ""' + cmdPath + '""", 0, False\r\n', 'ascii')
      } catch (err) {
        return { ok: false, error: 'write-failed', detail: String((err && err.message) || err) }
      }
      if (dry) return { ok: true, dry: true, cmdPath }
      return startDetachedTask(taskName, vbsPath)
    }

    function restartDsh(dry) {
      const exe = process.execPath
      if (process.platform !== 'win32' || !exe) return { ok: false, error: 'unsupported' }
      const image = path.basename(exe)
      const appDir = path.dirname(exe)
      const cmdPath = path.join(DSH_HOME, '.dania-restart.cmd')
      const vbsPath = path.join(DSH_HOME, '.dania-restart.vbs')
      const logPath = path.join(DSH_HOME, '.dania-restart.log')
      const taskName = 'DaniaRestart'
      const bat = [
        '@echo off',
        'setlocal',
        'ping -n 2 127.0.0.1 >nul',
        'taskkill /f /im "' + image + '" >nul 2>&1',
        'ping -n 4 127.0.0.1 >nul',
        'cd /d "' + appDir + '"',
        'start "" "' + exe + '"',
        'ping -n 3 127.0.0.1 >nul',
        'tasklist | find /i "' + image + '" >nul',
        'if errorlevel 1 start "" "' + exe + '"',
        '>> "' + logPath + '" echo [%date% %time%] restart done',
        'schtasks /delete /tn "' + taskName + '" /f >nul 2>&1',
        'exit /b 0',
      ].join('\r\n')
      try {
        fs.writeFileSync(cmdPath, bat, 'ascii')
        fs.writeFileSync(vbsPath, 'Set sh = CreateObject("WScript.Shell")\r\nsh.Run "cmd.exe /c ""' + cmdPath + '""", 0, False\r\n', 'ascii')
      } catch (err) {
        return { ok: false, error: 'write-failed', detail: String((err && err.message) || err) }
      }
      if (dry) return { ok: true, dry: true, cmdPath, logPath, taskName }
      // 任务由 Task Scheduler 在 DSH 的 Job 之外启动；动作是 wscript（GUI 子系统），
      // 再由 VBS 以隐藏窗口启动 cmd，所以全程不会出现黑色控制台窗口。
      return startDetachedTask(taskName, vbsPath)
    }

    function orbScriptPath() { return path.join(ASSET_ROOT, 'orb.ps1') }
    function orbLogFile() { return path.join(DSH_HOME, '.dania-orb.log') }

    function stopOrb() {
      if (!orbChild) return
      try { orbChild.kill() } catch {}
      orbChild = null
    }

    function wantDesktopOrb() { return persisted.prefs.mode === 'ball' }
    function startOrb() {
      if (process.platform !== 'win32') { orbError = 'unsupported-platform'; return }
      if (orbChild) return
      if (!webOrigin) { orbError = 'no-origin'; return }
      const script = orbScriptPath()
      if (!fs.existsSync(script)) { orbError = 'missing-script'; return }
      try {
        const args = [
          '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden',
          '-File', script,
          '-Base', webOrigin,
          '-StateDir', DSH_HOME,
          '-ImagePath', path.join(ASSET_ROOT, 'icon.png'),
          '-LogPath', orbLogFile(),
        ]
        orbChild = spawn('powershell.exe', args, { windowsHide: true, stdio: 'ignore' })
        orbError = ''
        orbChild.on('exit', (code) => { orbError = 'exit:' + code; orbChild = null })
        orbChild.on('error', (err) => { orbError = 'spawn:' + String((err && err.message) || err); orbChild = null })
      } catch (err) {
        orbError = 'spawn-throw:' + String((err && err.message) || err)
        orbChild = null
      }
    }

    // 插件重载/升级后，清掉仍在跑旧 orb.ps1 的进程，保证新脚本生效
    function killStaleOrbs() {
      if (process.platform !== 'win32') return
      try {
        const out = spawnSync('powershell.exe', [
          '-NoProfile', '-NonInteractive', '-Command',
          "Get-CimInstance Win32_Process -Filter \"Name='powershell.exe'\" | Where-Object { $_.CommandLine -like '*orb.ps1*' } | Select-Object -ExpandProperty ProcessId",
        ], { encoding: 'utf8', windowsHide: true, timeout: 8000 })
        const text = out && out.stdout ? String(out.stdout) : ''
        for (const line of text.split(/\r?\n/)) {
          const pid = Number(line.trim())
          if (Number.isFinite(pid) && pid > 0 && pid !== process.pid) {
            try { process.kill(pid) } catch {}
          }
        }
      } catch {}
    }


    function orbStatus() {
      let log = ''
      try {
        const text = fs.readFileSync(orbLogFile(), 'utf8')
        log = text.slice(-1600)
      } catch {}
      return {
        running: !!orbChild,
        pid: orbChild ? orbChild.pid : null,
        error: orbError,
        platform: process.platform,
        log,
      }
    }

    function readPersisted() {
      try {
        const raw = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'))
        if (!raw || typeof raw !== 'object') throw new Error('bad')
        return {
          prefs: sanitizePrefs(raw.prefs, DEFAULT_PREFS),
          usage: {
            date: String(raw.usage?.date || ''),
            tokens: Number(raw.usage?.tokens) || 0,
            turns: Number(raw.usage?.turns) || 0,
          },
          balance: {
            date: String(raw.balance?.date || ''),
            start: Number.isFinite(Number(raw.balance?.start)) ? Number(raw.balance.start) : null,
          },
        }
      } catch {
        return {
          prefs: { ...DEFAULT_PREFS },
          usage: { date: dayKey(), tokens: 0, turns: 0 },
          balance: { date: dayKey(), start: null },
        }
      }
    }

    function writePersisted() {
      const body = JSON.stringify({
        prefs: persisted.prefs,
        usage: persisted.usage,
        balance: persisted.balance,
        updatedAt: new Date().toISOString(),
      }, null, 1)
      const tmp = STATE_FILE + '.tmp'
      try {
        fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true })
        fs.writeFileSync(tmp, body, 'utf8')
        fs.renameSync(tmp, STATE_FILE)
        return true
      } catch {
        try { fs.writeFileSync(STATE_FILE, body, 'utf8'); return true } catch { return false }
      }
    }

    function rollDay() {
      const today = dayKey()
      if (persisted.usage.date !== today) {
        persisted.usage = { date: today, tokens: 0, turns: 0 }
      }
      if (persisted.balance.date !== today) {
        persisted.balance = { date: today, start: null }
      }
    }
    rollDay()

    function bumpUsage(tokens) {
      rollDay()
      if (tokens > 0) persisted.usage.tokens += tokens
      persisted.usage.turns += 1
      writePersisted()
    }

    root.on('agent/status', (payload) => {
      try {
        const agent = payload && payload.agent
        const sid = (agent && agent.session && agent.session.id) || (agent && agent.id) || ''
        if (payload && payload.status === 'running') live.running.add(String(sid))
        else live.running.delete(String(sid))
        live.updatedAt = now()
      } catch {}
    })

    root.on('agent/error', () => { live.errorAt = now() })

    root.on('api-session/added', () => { live.sessions += 1 })
    root.on('api-session/removed', (sessionId) => {
      live.sessions = Math.max(0, live.sessions - 1)
      const sid = String(sessionId || '')
      if (sid) {
        permSeen.delete(sid)
        turned.delete(sid)
      }
    })

    let lastHostChime = 0
    // 审批/提问的提示音由 Host 直接播放，不依赖页面轮询，干活时也能及时响
    function playChimeHost() {
      try {
        if (persisted.prefs.chime === false) return
        const t = Date.now()
        if (t - lastHostChime < 1200) return
        lastHostChime = t
        const wav = path.join(ASSET_ROOT, 'chime.wav')
        if (!fs.existsSync(wav)) return
        const vol = Math.min(1, Math.max(0.02, (Number(persisted.prefs.volume) || 0.85) * 0.3))
        const p = wav.replace(/'/g, "''")
        const script = "Add-Type -AssemblyName PresentationCore; $m=New-Object System.Windows.Media.MediaPlayer; $m.Volume=" + vol.toFixed(2) + "; $m.Open([uri]'" + p + "'); $m.Play(); Start-Sleep -Milliseconds 1400; $m.Close()"
        spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script], { windowsHide: true, stdio: 'ignore' })
      } catch {}
    }

    // 切换完全权限时的共鸣解放：与确认提示音走同一条链路，由 Host 直接播放，
    // 不依赖页面轮询，DSH 正在跑任务时也能准时响。
    const ULT_VOICE = [
      { file: 'ult1.wav', text: '变强……总归是好事吧。', sprite: 'idea' },
      { file: 'ult2.wav', text: '请你老实一点。', sprite: 'teach' },
      { file: 'ult3.wav', text: '你就偶尔也试着信任我一下吧。', sprite: 'tear' },
    ]
    let lastUltHost = 0
    function playUltHost(line) {
      try {
        if (!line) return
        if (persisted.prefs.voiceFx === false) return
        if (persisted.prefs.focus === true) return
        const t = Date.now()
        if (t - lastUltHost < 8000) return
        lastUltHost = t
        const wav = path.join(ASSET_ROOT, 'voice', line.file)
        if (!fs.existsSync(wav)) return
        const vol = Math.min(1, Math.max(0.02, (Number(persisted.prefs.volume) || 0.85) * 0.7))
        const p = wav.replace(/'/g, "''")
        const script = "Add-Type -AssemblyName PresentationCore; $m=New-Object System.Windows.Media.MediaPlayer; $m.Volume=" + vol.toFixed(2) + "; $m.Open([uri]'" + p + "'); $m.Play(); Start-Sleep -Milliseconds 4800; $m.Close()"
        spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script], { windowsHide: true, stdio: 'ignore' })
      } catch {}
    }
    function toolNameOfEvent(event) {
      try {
        const d = event && event.data
        const msg = d && d.message
        const parts = Array.isArray(msg && msg.content) ? msg.content : []
        for (const part of parts) {
          if (!part || typeof part !== 'object') continue
          const name = part.toolName || part.name || part.tool
          if (name && (part.type === 'tool-call' || part.toolCallId || part.tool_call_id || !part.type)) {
            const s = String(name)
            if (s && s !== 'tool') return s
          }
        }
        const alt = d && (d.toolName || d.name)
        return alt ? String(alt) : ''
      } catch { return '' }
    }

    root.on('session/event', (session, event) => {
      try {
        const type = event && event.type
        const d = (event && event.data) || {}
        const sid = String((session && session.id) || '')
        if (!type) return
        if (type === 'permission/preset') {
          const preset = String(d.preset || '')
          const prev = permSeen.get(sid)
          // 从其他模式切到完全权限 → 触发共鸣解放，由 Host 直接播放（和提示音同一条链路）。
          // 会话一创建就是完全权限（初始事件、且还没跑过任务）不触发；
          // 自定义/继承权限的会话没有初始 preset 事件，所以「首次事件 + 已跑过任务」也算用户主动切换。
          if (preset === 'danger-full-access' && prev !== preset && (prev !== undefined || turned.has(sid))) {
            live.permFullAt = now()
            const line = ULT_VOICE[Math.floor(Math.random() * ULT_VOICE.length)]
            live.permUlt = { at: live.permFullAt, text: line.text, sprite: line.sprite }
            playUltHost(line)
          }
          permSeen.set(sid, preset)
          live.permPreset = preset
          live.updatedAt = now()
          return
        }
        if (type === 'request/header') {
          const cfg = (d && d.header && d.header.config) || null
          if (cfg) {
            if (cfg.provider) live.provider = String(cfg.provider)
            if (cfg.model) live.model = String(cfg.model)
            if (cfg.reasoningEffort) live.effort = String(cfg.reasoningEffort)
            live.updatedAt = now()
          }
          return
        }
        if (type === 'model/selection') {
          const provider = String(d.provider || '')
          const model = String(d.model || '')
          if (model) live.model = model
          if (provider) live.provider = provider
          live.updatedAt = now()
          return
        }
        if (type === 'assistant/message') {
          const usage = d.usage
          if (usage && typeof usage === 'object') {
            const input = Number(usage.inputTokens) || 0
            const cache = Number(usage.cacheReadTokens) || 0
            const output = Number(usage.outputTokens) || 0
            const billed = input + cache + output
            const fresh = input + output
            const turn = Number(d.turn)
            let agg = turnAgg.get(sid)
            if (!agg || (Number.isFinite(turn) && agg.turn !== turn)) {
              agg = { turn: Number.isFinite(turn) ? turn : 0, tokens: 0, fresh: 0, model: '' }
              turnAgg.set(sid, agg)
            }
            agg.tokens += billed
            agg.fresh += fresh
            const model = (d.message && d.message.source && d.message.source.model) || ''
            const provider = (d.message && d.message.source && d.message.source.provider) || ''
            if (model) { agg.model = String(model); live.model = String(model) }
            if (provider) live.provider = String(provider)
            live.turnTokens = agg.fresh
            live.contextTokens = billed
            live.turnActive = true
            live.waiting = null
          }
          live.updatedAt = now()
          return
        }
        if (type === 'tool/call') {
          const name = toolNameOfEvent(event)
          if (name) { live.tool = name; live.toolAt = now() }
          if (name === 'ask_user_question') {
            live.waiting = { kind: 'question', at: now(), id: '' }
            playChimeHost()
          }
          live.updatedAt = now()
          return
        }
        if (type === 'tool/result') {
          // 工具调用失败（命令报错、执行异常）也计入错误时间，触发受伤/重伤语音
          const msg = d.message || {}
          if (msg.isError === true) live.errorAt = now()
          live.tool = ''
          live.toolAt = 0
          if (live.waiting && live.waiting.kind === 'question') live.waiting = null
          live.updatedAt = now()
          return
        }
        if (type === 'turn/start') {
          turned.add(sid)
          turnAgg.set(sid, { turn: Number(d.turn) || 0, tokens: 0, fresh: 0, model: live.model })
          live.turnTokens = 0
          live.contextTokens = 0
          live.turnActive = true
          live.tool = ''
          live.toolAt = 0
          live.waiting = null
          live.updatedAt = now()
          return
        }
        if (type === 'turn/end') {
          const agg = turnAgg.get(sid)
          if (agg && agg.tokens > 0) {
            live.lastTurn = {
              at: now(),
              tokens: agg.tokens,
              model: agg.model || live.model,
              reason: String(d.reason || ''),
            }
            bumpUsage(agg.tokens)
          }
          turnAgg.delete(sid)
          live.turnTokens = 0
          live.contextTokens = 0
          live.turnActive = false
          live.tool = ''
          live.toolAt = 0
          live.waiting = null
          live.updatedAt = now()
          return
        }
        if (type === 'approval/asked') {
          live.waiting = { kind: 'approval', at: now(), id: String(d.id || '') }
          live.updatedAt = now()
          playChimeHost()
          return
        }
        if (typeof type === 'string' && type.indexOf('approval/') === 0) {
          if (live.waiting && live.waiting.kind === 'approval') live.waiting = null
          live.updatedAt = now()
        }
      } catch {}
    })

    // ------------------------------------------------------------------
    // ③ 路由与静态资源
    // ------------------------------------------------------------------
    const serviceDisposers = []

    // 当前对话使用的模型：优先取会话事件，插件刚加载还没收到事件时退回
    // profile 里 agent-default-model 的默认值。
    function defaultModelFromProfile() {
      try {
        const profileDir = process.env.DSH_PROFILE_DIR
          || path.join(DSH_HOME, 'profiles', process.env.DSH_PROFILE || 'desktop')
        const text = fs.readFileSync(path.join(profileDir, 'cordis.patch.yml'), 'utf8')
        const m = text.match(/- id:\s*agent-default-model[\s\S]{0,400}?provider:\s*([^\s#]+)[\s\S]{0,120}?model:\s*([^\s#]+)/)
        if (m) return { provider: m[1], model: m[2] }
      } catch {}
      return null
    }

    function currentModel() {
      if (live.provider && live.model) {
        return { provider: live.provider, model: live.model, source: 'session' }
      }
      const fallback = defaultModelFromProfile()
      if (fallback) return { ...fallback, source: 'default' }
      return { provider: live.provider || '', model: live.model || '', source: 'none' }
    }

    // 对话框里显示的是模型目录里的 name + 推理档位名，这里跟着取一样的名字，
    // 不要把裸 model id 抛给用户看。
    async function describeCurrent(ctx) {
      const cur = currentModel()
      const out = {
        provider: cur.provider,
        model: cur.model,
        source: cur.source,
        name: cur.model,
        effort: live.effort || '',
        effortName: '',
      }
      try {
        const llm = ctx.get('llm')
        if (!llm || !cur.provider || !cur.model) return out
        if (typeof llm.listModels === 'function') {
          const list = await llm.listModels(cur.provider)
          const hit = (list || []).find((m) => m && m.id === cur.model)
          if (hit && hit.name) out.name = String(hit.name)
        }
        if (typeof llm.resolveModelInfo === 'function') {
          const info = await llm.resolveModelInfo(cur.provider, cur.model)
          const reasoning = info && info.reasoning
          const efforts = reasoning && reasoning.efforts
          if (Array.isArray(efforts) && efforts.length) {
            const want = out.effort || (reasoning.defaultEffort ? String(reasoning.defaultEffort) : '')
            const found = efforts.find((e) => e && String(e.id) === want)
            if (found && found.name) out.effortName = String(found.name)
            if (!out.effort && want) out.effort = want
          }
        }
      } catch {}
      return out
    }
    // [本地修改] 鸣潮助手：签到、体力、日历、唤取记录、声骸评分
    // 鸣潮登录页在系统浏览器里打开，那里没有 DSH 的登录 cookie：DSH 会直接回 401。
    // 打开登录页时发一张短时有效的票（链接里的 ?t=，接口请求头 X-Dania-Login），
    // 只放行登录页和它要调的三个登录接口；其他接口照旧走 DSH 的认证。
    const LOGIN_TICKET_TTL = 30 * 60_000
    let loginTicket = { value: '', exp: 0 }
    function currentLoginTicket() {
      if (!loginTicket.value || loginTicket.exp - Date.now() < 5 * 60_000) {
        loginTicket = { value: randomBytes(24).toString('base64url'), exp: Date.now() + LOGIN_TICKET_TTL }
      }
      return loginTicket.value
    }
    function loginTicketValid(req) {
      if (!loginTicket.value || Date.now() > loginTicket.exp) return false
      let given = ''
      try {
        const headers = (req && req.headers) || {}
        given = String(headers['x-dania-login'] || new URL((req && req.url) || '/', 'http://localhost').searchParams.get('t') || '')
      } catch { return false }
      const a = Buffer.from(given)
      const b = Buffer.from(loginTicket.value)
      return a.length === b.length && timingSafeEqual(a, b)
    }
    const loginTicketAuth = (req) => (loginTicketValid(req) ? 'anonymous' : 'required')
    const LOGIN_PAGE_APIS = new Set(['sms', 'login', 'token'])
    const wuwa = createWuwa({ dshHome: DSH_HOME, assetRoot: ASSET_ROOT, log: () => {}, getOrigin: () => webOrigin, getLoginTicket: currentLoginTicket })
    root.effect(() => () => {
      try { wuwa.stop() } catch {}
      stopOrb()
      // [本地修改] 停掉插件自己拉起的 AnimaVN；用户自己开的实例不动
      try { if (galgameChild) galgameChild.kill() } catch {}
      galgameChild = null
      for (const dispose of serviceDisposers) { try { dispose() } catch {} }
    })

    function isLoopbackHost(host) {
      const h = String(host || '').toLowerCase()
      return /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(h) || TRUSTED_HOSTS.includes(h)
    }

    function rejectUntrusted(req, res, write) {
      try {
        const headers = req.headers || {}
        const host = String(headers.host || '').toLowerCase()
        if (!host || !isLoopbackHost(host)) { res.writeHead(403); res.end(); return true }
        if (String(headers['sec-fetch-site'] || '').toLowerCase() === 'cross-site') {
          res.writeHead(403); res.end(); return true
        }
        const origin = headers.origin
        if (origin && origin !== 'null') {
          let parsed = null
          try { parsed = new URL(origin) } catch { res.writeHead(403); res.end(); return true }
          if (parsed.host.toLowerCase() !== host) { res.writeHead(403); res.end(); return true }
        }
        return false
      } catch {
        try { res.writeHead(403); res.end() } catch {}
        return true
      }
    }

    function readBody(req, limit = 16 * 1024) {
      return new Promise((resolve, reject) => {
        let size = 0
        const chunks = []
        req.on('data', (chunk) => {
          size += chunk.length
          if (size > limit) { reject(new Error('payload too large')); try { req.destroy() } catch {} ; return }
          chunks.push(chunk)
        })
        req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
        req.on('error', reject)
      })
    }

    function sendJson(res, value, status = 200) {
      const body = Buffer.from(JSON.stringify(value), 'utf8')
      res.writeHead(status, { ...JSON_HEADERS, 'Content-Length': String(body.length) })
      res.end(body)
    }

    function sendFile(req, res, file) {
      let st
      try { st = fs.statSync(file) } catch {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
        res.end('not found')
        return
      }
      const etag = '"' + st.size.toString(16) + '-' + Math.floor(st.mtimeMs).toString(16) + '"'
      if (req.headers['if-none-match'] === etag) {
        res.writeHead(304, { ETag: etag, 'Cache-Control': 'public, max-age=0, must-revalidate' })
        res.end()
        return
      }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'Content-Length': String(st.size),
        'Cache-Control': 'public, max-age=0, must-revalidate',
        ETag: etag,
      })
      const stream = fs.createReadStream(file)
      stream.on('error', () => { try { res.destroy() } catch {} })
      stream.pipe(res)
    }

    function collectAssets() {
      const map = new Map()
      const walk = (dir) => {
        let entries = []
        try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
        for (const entry of entries) {
          const full = path.join(dir, entry.name)
          if (entry.isDirectory()) { walk(full); continue }
          if (!/\.(webp|png|jpe?g|gif|svg|wav|mp3|ogg|mp4|webm)$/i.test(entry.name)) continue
          map.set(entry.name, full)
        }
      }
      walk(ASSET_ROOT)
      return map
    }

    // 余额：优先用账号服务；接口不可用时静默降级（前端只隐藏余额行）
    function accountService(ctx) {
      try {
        const svc = typeof ctx.get === 'function' ? ctx.get('deepseekAccount') : null
        return svc && typeof svc.getBalance === 'function' ? svc : null
      } catch { return null }
    }

    async function refreshBalance(ctx, force) {
      if (!force && now() - balanceState.at < 60_000) return balanceState
      const account = accountService(ctx)
      if (!account) {
        balanceState = { at: now(), ok: false, total: null, currency: 'CNY', error: 'no-account-service' }
        return balanceState
      }
      try {
        const result = await account.getBalance({
          version: String(process.env.DSH_CLIENT_VERSION || process.env.DSH_VERSION || '') || 'unknown',
          locale: String(process.env.DSH_LOCALE || '') || 'zh_CN',
          timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60,
        })
        if (!result || result.status !== 'ready') {
          balanceState = { at: now(), ok: false, total: null, currency: 'CNY', error: 'not-ready' }
          return balanceState
        }
        const wallets = []
        for (const list of [result.value, result.bonusWallets]) {
          if (!Array.isArray(list)) continue
          for (const wallet of list) {
            const amount = Number(wallet && wallet.balance)
            if (!Number.isFinite(amount)) continue
            wallets.push({ amount, currency: String((wallet && wallet.currency) || 'CNY').toUpperCase() })
          }
        }
        if (wallets.length === 0) {
          balanceState = { at: now(), ok: false, total: null, currency: 'CNY', error: 'no-wallet' }
          return balanceState
        }
        const preferred = wallets.find((w) => w.currency === 'CNY') || wallets[0]
        const total = wallets
          .filter((w) => w.currency === preferred.currency)
          .reduce((sum, w) => sum + w.amount, 0)
        rollDay()
        if (persisted.balance.start === null) {
          persisted.balance.start = total
          writePersisted()
        }
        balanceState = { at: now(), ok: true, total, currency: preferred.currency, error: '' }
      } catch (err) {
        balanceState = {
          at: now(), ok: false, total: null, currency: 'CNY',
          error: String((err && err.message) || err).slice(0, 120),
        }
      }
      return balanceState
    }

    function snapshot(ctx) {
      rollDay()
      // 工具事件丢了结果时不要一直挂着
      if (live.tool && live.toolAt && now() - live.toolAt > 180_000) {
        live.tool = ''
        live.toolAt = 0
      }
      const busy = live.running.size > 0 || live.turnActive
      let todaySpent = null
      if (balanceState.ok && Number.isFinite(persisted.balance.start) && Number.isFinite(balanceState.total)) {
        todaySpent = Math.max(0, Number(persisted.balance.start) - Number(balanceState.total))
      }
      return {
        ok: true,
        version: readPluginVersion(),
        prefs: { ...persisted.prefs },
        status: {
          running: busy ? Math.max(1, live.running.size) : 0,
          sessions: live.sessions,
          model: live.model,
          provider: live.provider,
          toolSince: live.toolAt,
          waiting: live.waiting,
          turnTokens: live.turnTokens,
          contextTokens: live.contextTokens,
          lastTurn: live.lastTurn,
          errorAt: live.errorAt,
          permFullAt: live.permFullAt,
          permUlt: live.permUlt,
          turnActive: live.turnActive,
          permPreset: live.permPreset,
          updatedAt: live.updatedAt,
        },
        balance: balanceState.ok
          ? { ok: true, total: balanceState.total, currency: balanceState.currency, at: balanceState.at }
          : { ok: false, error: balanceState.error || 'unavailable', at: balanceState.at },
        usage: {
          date: persisted.usage.date,
          tokens: persisted.usage.tokens,
          turns: persisted.usage.turns,
          todaySpent,
        },
        orb: { clickSeq: orbClickSeq, menuSeq: orbMenuSeq, musicSeq: orbMusicSeq, running: !!orbChild },
        wuwa: (() => { try { return wuwa.orbInfo() } catch { return null } })(),
        music: {
          title: musicNow.title,
          playing: !!musicNow.playing,
          position: Number(musicNow.position) || 0,
          duration: Number(musicNow.duration) || 0,
          at: musicNow.at,
        },
        musicCmd,
        serverTime: now(),
      }
    }

    root.inject(['webServer'], (ctx) => {
      const assets = collectAssets()
      try { webOrigin = ctx.webServer.getOrigin() } catch { webOrigin = '' }
      killStaleOrbs()
      if (wantDesktopOrb()) startOrb()

      // 前端脚本：按 mtime 热读取，改完刷新页面即可
      let appJsCache = null
      serviceDisposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTE_BASE + '/app.js',
        handler: (req, res) => {
          if (rejectUntrusted(req, res, false)) return
          try {
            const st = fs.statSync(APP_JS)
            const version = readPluginVersion() || '0.0.0'
            // 缓存键同时看 app.js 的 mtime 和 package.json 里的版本：
            // 只升版本（dsh-publisher 补丁发布）时 app.js 没变，但注入的 CLIENT_VERSION 必须跟着变。
            if (!appJsCache || appJsCache.mtimeMs !== st.mtimeMs || appJsCache.version !== version) {
              // 下发前端时把硬编码的 CLIENT_VERSION 换成 package.json 里的当前版本，
              // 这样 dsh-publisher 升版本后前端版本号不需要再手动同步。
              const raw = fs.readFileSync(APP_JS, 'utf8')
              const text = raw.replace(/const CLIENT_VERSION = '[^']*'/, `const CLIENT_VERSION = '${version}'`)
              appJsCache = { text, mtimeMs: st.mtimeMs, version }
            }
            const body = Buffer.from(appJsCache.text, 'utf8')
            res.writeHead(200, {
              'Content-Type': 'text/javascript; charset=utf-8',
              'Content-Length': String(body.length),
              'Cache-Control': 'no-store',
            })
            res.end(body)
          } catch (err) {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
            res.end('dania app unavailable')
          }
        },
      }))

      for (const [name, file] of assets) {
        serviceDisposers.push(ctx.webServer.register({
          kind: 'exact',
          path: ROUTE_BASE + '/asset/' + encodeURIComponent(name),
          // 登录页（系统浏览器里打开）的头像也要认登录票
          ...(name === 'icon.png' ? { auth: loginTicketAuth } : {}),
          handler: (req, res) => {
            if (rejectUntrusted(req, res, false)) return
            sendFile(req, res, file)
          },
        }))
      }

      // ---------------- [本地修改] 达妮娅 Galgame（AnimaVN） ----------------
      serviceDisposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTE_BASE + '/api/galgame/status',
        handler: async (req, res) => {
          if (rejectUntrusted(req, res, true)) return
          const port = galgamePort()
          sendJson(res, {
            ok: true,
            configured: !!galgameRoot(),
            root: galgameRoot(),
            defaultRoot: DEFAULT_GALGAME_DIR,
            repoUrl: GALGAME_REPO_URL,
            port,
            ready: await galgameRunning(port),
            url: galgameUrl(),
            script: fs.existsSync(GALGAME_SERVER_SCRIPT),
            error: galgameLastError,
            deploy: galgameDeploySnapshot(),
          })
        },
      }))
      serviceDisposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTE_BASE + '/api/galgame/start',
        handler: async (req, res) => {
          if (rejectUntrusted(req, res, true)) return
          if (String(req.method || 'GET').toUpperCase() !== 'POST') { sendJson(res, { ok: false, error: 'method not allowed' }, 405); return }
          try {
            const { provider, model } = JSON.parse(await readBody(req) || '{}')
            gameSelection = typeof provider === 'string' && provider && typeof model === 'string' && model
              ? { provider, model } : null
            sendJson(res, await ensureGalgame(ctx))
          } catch (err) {
            sendJson(res, { ok: false, error: String((err && err.message) || err) }, 500)
          }
        },
      }))
      serviceDisposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTE_BASE + '/api/galgame/stop',
        handler: async (req, res) => {
          if (rejectUntrusted(req, res, true)) return
          if (String(req.method || 'GET').toUpperCase() !== 'POST') { sendJson(res, { ok: false, error: 'method not allowed' }, 405); return }
          try {
            sendJson(res, await stopGalgame())
          } catch (err) {
            sendJson(res, { ok: false, error: String((err && err.message) || err) }, 500)
          }
        },
      }))
      serviceDisposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTE_BASE + '/api/galgame/config',
        handler: async (req, res) => {
          if (rejectUntrusted(req, res, true)) return
          if (String(req.method || 'GET').toUpperCase() !== 'POST') { sendJson(res, { ok: false, error: 'method not allowed' }, 405); return }
          try {
            const text = await readBody(req)
            const input = text ? JSON.parse(text) : {}
            persisted.prefs = sanitizePrefs({ galgameRoot: input.root, galgamePort: input.port }, persisted.prefs)
            writePersisted()
            sendJson(res, { ok: true, root: galgameRoot(), port: galgamePort() })
          } catch (err) {
            sendJson(res, { ok: false, error: String((err && err.message) || err) }, 400)
          }
        },
      }))
      serviceDisposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTE_BASE + '/api/galgame/deploy',
        handler: async (req, res) => {
          if (rejectUntrusted(req, res, true)) return
          if (String(req.method || 'GET').toUpperCase() !== 'POST') { sendJson(res, { ok: false, error: 'method not allowed' }, 405); return }
          try {
            const text = await readBody(req)
            const input = text ? JSON.parse(text) : {}
            sendJson(res, startGalgameDeploy(input.root))
          } catch (err) {
            sendJson(res, { ok: false, error: String((err && err.message) || err) }, 400)
          }
        },
      }))
      serviceDisposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTE_BASE + '/api/galgame/deploy/status',
        handler: (req, res) => {
          if (rejectUntrusted(req, res, true)) return
          sendJson(res, { ok: true, deploy: galgameDeploySnapshot() })
        },
      }))
      serviceDisposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTE_BASE + '/api/galgame/clear-cache',
        handler: async (req, res) => {
          if (rejectUntrusted(req, res, true)) return
          if (String(req.method || 'GET').toUpperCase() !== 'POST') { sendJson(res, { ok: false, error: 'method not allowed' }, 405); return }
          try {
            const root = galgameRoot()
            let removed = 0
            let failed = 0
            if (root) {
              const imgCacheDir = path.join(root, 'AnimaBackend', 'data', 'image-cache')
              if (fs.existsSync(imgCacheDir)) {
                for (const name of fs.readdirSync(imgCacheDir)) {
                  const target = path.join(imgCacheDir, name)
                  try {
                    const st = fs.statSync(target)
                    if (st.isFile()) {
                      fs.unlinkSync(target)
                      removed++
                    }
                  } catch {
                    failed++
                  }
                }
              }
            }
            sendJson(res, { ok: true, removed, failed })
          } catch (err) {
            sendJson(res, { ok: false, error: String((err && err.message) || err) }, 500)
          }
        },
      }))

      serviceDisposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTE_BASE + '/api/orb/click',
        handler: (req, res) => {
          if (rejectUntrusted(req, res, true)) return
          orbClickSeq += 1
          sendJson(res, { ok: true, seq: orbClickSeq })
        },
      }))

      serviceDisposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTE_BASE + '/api/orb/menu',
        handler: (req, res) => {
          if (rejectUntrusted(req, res, true)) return
          orbMenuSeq += 1
          sendJson(res, { ok: true, seq: orbMenuSeq })
        },
      }))

      serviceDisposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTE_BASE + '/api/orb/music',
        handler: (req, res) => {
          if (rejectUntrusted(req, res, true)) return
          let action = 'open'
          let value = null
          try {
            const params = new URL(req.url || '/', 'http://localhost').searchParams
            action = params.get('action') || 'open'
            const raw = Number(params.get('value'))
            value = Number.isFinite(raw) ? raw : null
          } catch {}
          if (action === 'open') orbMusicSeq += 1
          musicCmd = { action, value, seq: musicCmd.seq + 1 }
          if (action === 'volume' && value !== null) {
            persisted.prefs.musicVolume = Math.min(1, Math.max(0, value))
            try { writePersisted() } catch {}
          }
          // 系统悬浮球的播放模式切换：0 顺序 / 1 随机 / 2 单曲循环，先落盘，页面按 musicCmd 再同步一次
          if (action === 'mode' && value !== null) {
            const modes = ['order', 'shuffle', 'repeat-one']
            persisted.prefs.playMode = modes[Math.round(Math.abs(value)) % modes.length]
            try { writePersisted() } catch {}
          }
          sendJson(res, { ok: true, action, value })
        },
      }))

      serviceDisposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTE_BASE + '/api/window/fullscreen',
        handler: (req, res) => {
          if (rejectUntrusted(req, res, true)) return
          if (process.platform !== 'win32') { sendJson(res, { ok: false, error: 'unsupported' }); return }
          const script = path.join(ASSET_ROOT, 'window-fullscreen.ps1')
          const logPath = path.join(DSH_HOME, '.dania-window.log')
          if (!fs.existsSync(script)) { sendJson(res, { ok: false, error: 'missing-script' }); return }
          let hold = 0
          try { hold = Number(new URL(req.url || '/', 'http://localhost').searchParams.get('hold')) || 0 } catch {}
          hold = Math.max(0, Math.min(60, Math.round(hold)))
          try {
            const child = spawn('powershell.exe', [
              '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden',
              '-File', script, '-LogPath', logPath, '-Hold', String(hold),
            ], { windowsHide: true, stdio: 'ignore' })
            child.unref()
            sendJson(res, { ok: true })
          } catch (err) {
            sendJson(res, { ok: false, error: String((err && err.message) || err).slice(0, 160) })
          }
        },
      }))

      serviceDisposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTE_BASE + '/api/restart',
        handler: (req, res) => {
          if (rejectUntrusted(req, res, true)) return
          let dry = false
          try { dry = new URL(req.url || '/', 'http://localhost').searchParams.get('dry') === '1' } catch {}
          const result = restartDsh(dry)
          sendJson(res, result)
        },
      }))

      serviceDisposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTE_BASE + '/api/quit',
        handler: (req, res) => {
          if (rejectUntrusted(req, res, true)) return
          let dry = false
          try { dry = new URL(req.url || '/', 'http://localhost').searchParams.get('dry') === '1' } catch {}
          const result = quitDsh(dry)
          sendJson(res, result)
        },
      }))

      serviceDisposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTE_BASE + '/api/restart/status',
        handler: (req, res) => {
          if (rejectUntrusted(req, res, false)) return
          let log = ''
          try { log = fs.readFileSync(path.join(DSH_HOME, '.dania-restart.log'), 'utf8').slice(-1200) } catch {}
          sendJson(res, { log })
        },
      }))

      serviceDisposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTE_BASE + '/api/music/list',
        handler: (req, res) => {
          if (rejectUntrusted(req, res, false)) return
          sendJson(res, { ok: true, files: listMusic(), now: musicNow, dir: musicDir() })
        },
      }))

      serviceDisposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTE_BASE + '/api/music/now',
        handler: async (req, res) => {
          if (rejectUntrusted(req, res, true)) return
          try {
            const text = await readBody(req)
            const input = text ? JSON.parse(text) : {}
            musicNow = {
              title: String(input.title || '').slice(0, 120),
              playing: !!input.playing,
              position: Number(input.position) || 0,
              duration: Number(input.duration) || 0,
              at: now(),
            }
            sendJson(res, { ok: true })
          } catch (err) {
            sendJson(res, { ok: false, error: String((err && err.message) || err) }, 400)
          }
        },
      }))

      serviceDisposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTE_BASE + '/api/music/search',
        handler: async (req, res) => {
          if (rejectUntrusted(req, res, true)) return
          try {
            const text = await readBody(req)
            const input = text ? JSON.parse(text) : {}
            const query = String(input.query || '').trim()
            const link = await resolveBiliLink(query)
            const results = link ? [link] : await searchBilibili(query)
            sendJson(res, { ok: true, results, viaLink: Boolean(link) })
          } catch (err) {
            sendJson(res, { ok: false, error: String((err && err.message) || err).slice(0, 160) }, 500)
          }
        },
      }))

      serviceDisposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTE_BASE + '/api/music/download',
        handler: async (req, res) => {
          if (rejectUntrusted(req, res, true)) return
          try {
            const text = await readBody(req)
            const input = text ? JSON.parse(text) : {}
            if (!input.bvid) throw new Error('缺少 bvid')
            const file = await downloadBilibiliAudio(String(input.bvid), String(input.title || ''))
            sendJson(res, { ok: true, file, files: listMusic() })
          } catch (err) {
            sendJson(res, { ok: false, error: String((err && err.message) || err).slice(0, 200) }, 500)
          }
        },
      }))

      // [本地修改] 自定义壁纸：弹出 Windows 文件选择框，把选中的图片复制进 WALLPAPER_DIR
      serviceDisposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTE_BASE + '/api/wallpaper/pick',
        handler: async (req, res) => {
          if (rejectUntrusted(req, res, true)) return
          if (process.platform !== 'win32') { sendJson(res, { ok: false, error: 'unsupported' }); return }
          const script = path.join(ASSET_ROOT, 'pickfile.ps1')
          if (!fs.existsSync(script)) { sendJson(res, { ok: false, error: 'missing-script' }); return }
          const outFile = path.join(DSH_HOME, '.dania-pickfile.txt')
          try { fs.unlinkSync(outFile) } catch {}
          try {
            const child = spawn('powershell.exe', [
              '-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden',
              '-File', script, '-Out', outFile,
            ], { windowsHide: true, stdio: 'ignore' })
            child.unref()
          } catch (err) {
            sendJson(res, { ok: false, error: 'spawn', detail: String((err && err.message) || err) })
            return
          }
          let chosen = ''
          let answered = false
          for (let i = 0; i < 900; i += 1) {
            await new Promise((resolve) => setTimeout(resolve, 200))
            try {
              if (fs.existsSync(outFile)) {
                chosen = fs.readFileSync(outFile, 'utf8').trim()
                answered = true
                break
              }
            } catch {}
          }
          try { fs.unlinkSync(outFile) } catch {}
          if (!answered || !chosen) { sendJson(res, { ok: false, cancelled: true }); return }
          const ext = path.extname(chosen).toLowerCase()
          if (!path.isAbsolute(chosen) || !/^\.(?:jpe?g|png|webp|gif)$/.test(ext)) {
            sendJson(res, { ok: false, error: 'invalid', detail: '只支持 jpg / png / webp / gif' })
            return
          }
          let st
          try { st = fs.statSync(chosen) } catch { sendJson(res, { ok: false, error: 'missing' }); return }
          if (!st.isFile() || st.size <= 0 || st.size > WALLPAPER_MAX_BYTES) {
            sendJson(res, { ok: false, error: 'size', detail: '图片需小于 40MB' })
            return
          }
          const name = 'custom-' + Date.now() + (ext === '.jpeg' ? '.jpg' : ext)
          try {
            fs.mkdirSync(WALLPAPER_DIR, { recursive: true })
            fs.copyFileSync(chosen, path.join(WALLPAPER_DIR, name))
            // 只保留最新一张自定义壁纸
            for (const old of fs.readdirSync(WALLPAPER_DIR)) {
              if (old !== name && WALLPAPER_CUSTOM_RE.test(old)) {
                try { fs.unlinkSync(path.join(WALLPAPER_DIR, old)) } catch {}
              }
            }
          } catch (err) {
            sendJson(res, { ok: false, error: 'copy', detail: String((err && err.message) || err).slice(0, 160) })
            return
          }
          persisted.prefs.wallpaperFile = name
          persisted.prefs.wallpaperCustom = name
          try { writePersisted() } catch {}
          sendJson(res, { ok: true, file: name, prefs: persisted.prefs })
        },
      }))

      serviceDisposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTE_BASE + '/api/wallpaper/custom',
        handler: (req, res) => {
          if (rejectUntrusted(req, res, false)) return
          let name = ''
          try { name = new URL(req.url || '/', 'http://localhost').searchParams.get('f') || '' } catch {}
          if (!WALLPAPER_CUSTOM_RE.test(name)) { res.writeHead(400); res.end('bad name'); return }
          sendFile(req, res, path.join(WALLPAPER_DIR, name))
        },
      }))

      serviceDisposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTE_BASE + '/api/music/pickdir',
        handler: async (req, res) => {
          if (rejectUntrusted(req, res, true)) return
          if (process.platform !== 'win32') { sendJson(res, { ok: false, error: 'unsupported' }); return }
          const script = path.join(ASSET_ROOT, 'pickdir.ps1')
          if (!fs.existsSync(script)) { sendJson(res, { ok: false, error: 'missing-script' }); return }
          const outFile = path.join(DSH_HOME, '.dania-pickdir.txt')
          try { fs.unlinkSync(outFile) } catch {}
          const start = persisted.prefs.musicDir || DEFAULT_MUSIC_DIR
          try {
            const child = spawn('powershell.exe', [
              '-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden',
              '-File', script, '-Out', outFile, '-Start', start,
            ], { windowsHide: true, stdio: 'ignore' })
            child.unref()
          } catch (err) {
            sendJson(res, { ok: false, error: 'spawn', detail: String((err && err.message) || err) })
            return
          }
          let chosen = ''
          for (let i = 0; i < 900; i += 1) {
            await new Promise((resolve) => setTimeout(resolve, 200))
            try {
              if (fs.existsSync(outFile)) {
                chosen = fs.readFileSync(outFile, 'utf8').trim()
                break
              }
            } catch {}
          }
          try { fs.unlinkSync(outFile) } catch {}
          if (!chosen) { sendJson(res, { ok: false, cancelled: true }); return }
          if (!path.isAbsolute(chosen)) { sendJson(res, { ok: false, error: 'invalid' }); return }
          try { fs.mkdirSync(chosen, { recursive: true }) } catch (err) {
            sendJson(res, { ok: false, error: 'mkdir', detail: String((err && err.message) || err) })
            return
          }
          persisted.prefs.musicDir = chosen
          try { writePersisted() } catch {}
          try { seedBundledMusic() } catch {}
          sendJson(res, { ok: true, path: chosen, files: listMusic() })
        },
      }))

      serviceDisposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTE_BASE + '/api/music/stream',
        handler: (req, res) => {
          if (rejectUntrusted(req, res, false)) return
          let name = ''
          try { name = new URL(req.url || '/', 'http://localhost').searchParams.get('f') || '' } catch {}
          const safe = safeMusicName(name)
          if (!safe) { res.writeHead(400); res.end('bad name'); return }
          const file = path.join(musicDir(), safe)
          let st
          try { st = fs.statSync(file) } catch { res.writeHead(404); res.end('not found'); return }
          if (!st.isFile()) { res.writeHead(404); res.end('not found'); return }
          const mime = /\.mp3$/i.test(safe) ? 'audio/mpeg'
            : /\.wav$/i.test(safe) ? 'audio/wav'
              : /\.flac$/i.test(safe) ? 'audio/flac'
                : /\.ogg$/i.test(safe) ? 'audio/ogg'
                  : 'audio/mp4'
          const range = req.headers.range
          if (range) {
            const m = /^bytes=(\d*)-(\d*)$/.exec(String(range))
            if (m) {
              let start = m[1] ? Number(m[1]) : 0
              let end = m[2] ? Number(m[2]) : st.size - 1
              if (!Number.isFinite(start) || start < 0) start = 0
              if (!Number.isFinite(end) || end >= st.size) end = st.size - 1
              if (start > end) { res.writeHead(416, { 'Content-Range': 'bytes */' + st.size }); res.end(); return }
              res.writeHead(206, {
                'Content-Type': mime,
                'Content-Range': 'bytes ' + start + '-' + end + '/' + st.size,
                'Accept-Ranges': 'bytes',
                'Content-Length': String(end - start + 1),
                'Cache-Control': 'no-cache',
              })
              const stream = fs.createReadStream(file, { start, end })
              stream.on('error', () => { try { res.destroy() } catch {} })
              stream.pipe(res)
              return
            }
          }
          res.writeHead(200, {
            'Content-Type': mime,
            'Content-Length': String(st.size),
            'Accept-Ranges': 'bytes',
            'Cache-Control': 'no-cache',
          })
          const stream = fs.createReadStream(file)
          stream.on('error', () => { try { res.destroy() } catch {} })
          stream.pipe(res)
        },
      }))

      serviceDisposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTE_BASE + '/api/music/preview',
        handler: async (req, res) => {
          if (rejectUntrusted(req, res, false)) return
          try {
            const bvid = new URL(req.url || '/', 'http://localhost').searchParams.get('bvid') || ''
            if (!/^BV[0-9A-Za-z]+$/.test(bvid)) throw new Error('bvid 无效')
            const buf = await resolvePreviewAudio(bvid)
            sendBuffer(req, res, buf, 'audio/mp4')
          } catch (err) {
            res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
            res.end('preview unavailable: ' + String((err && err.message) || err).slice(0, 160))
          }
        },
      }))

      serviceDisposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTE_BASE + '/api/music/rename',
        handler: async (req, res) => {
          if (rejectUntrusted(req, res, true)) return
          try {
            const text = await readBody(req)
            const input = text ? JSON.parse(text) : {}
            const from = safeMusicName(input.from)
            if (!from) throw new Error('文件名无效')
            const src = path.join(musicDir(), from)
            if (!fs.existsSync(src)) throw new Error('找不到这首歌')
            const ext = path.extname(from)
            const stem = sanitizeFileStem(input.to)
            if (!stem) throw new Error('新名称无效')
            const targetName = stem + ext
            const dst = path.join(musicDir(), targetName)
            if (dst !== src) {
              if (fs.existsSync(dst)) throw new Error('同名文件已存在')
              fs.renameSync(src, dst)
            }
            if (musicNow.title === from.replace(/\.[^.]+$/, '')) {
              musicNow = { ...musicNow, title: targetName.replace(/\.[^.]+$/, ''), at: now() }
            }
            // 改名后把响度增益跟着挪过去
            const gains = persisted.prefs.trackGain || {}
            if (from !== targetName && Object.prototype.hasOwnProperty.call(gains, from)) {
              const next = { ...gains }
              next[targetName] = next[from]
              delete next[from]
              persisted.prefs.trackGain = next
              try { writePersisted() } catch {}
            }
            sendJson(res, { ok: true, file: targetName, files: listMusic() })
          } catch (err) {
            sendJson(res, { ok: false, error: String((err && err.message) || err).slice(0, 160) }, 400)
          }
        },
      }))

      serviceDisposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTE_BASE + '/api/music/delete',
        handler: async (req, res) => {
          if (rejectUntrusted(req, res, true)) return
          try {
            const text = await readBody(req)
            const input = text ? JSON.parse(text) : {}
            const safe = safeMusicName(input.name)
            if (!safe) throw new Error('文件名无效')
            const file = path.join(musicDir(), safe)
            if (!fs.existsSync(file)) throw new Error('找不到这首歌')
            fs.unlinkSync(file)
            if (musicNow.title === safe.replace(/\.[^.]+$/, '')) {
              musicNow = { title: '', playing: false, at: now() }
            }
            // 删歌时清掉它的响度增益缓存
            if (persisted.prefs.trackGain && Object.prototype.hasOwnProperty.call(persisted.prefs.trackGain, safe)) {
              const next = { ...persisted.prefs.trackGain }
              delete next[safe]
              persisted.prefs.trackGain = next
              try { writePersisted() } catch {}
            }
            sendJson(res, { ok: true, files: listMusic() })
          } catch (err) {
            sendJson(res, { ok: false, error: String((err && err.message) || err).slice(0, 160) }, 400)
          }
        },
      }))

      // 按会话 ID 彻底删除一条 DSH 对话（拒绝正在使用中的会话）
      serviceDisposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTE_BASE + '/api/session/delete',
        handler: async (req, res) => {
          if (rejectUntrusted(req, res, true)) return
          if (String(req.method || 'GET').toUpperCase() !== 'POST') {
            sendJson(res, { ok: false, error: 'method not allowed' }, 405)
            return
          }
          try {
            const text = await readBody(req)
            const input = text ? JSON.parse(text) : {}
            const result = deleteSessionById(ctx, input.sessionId)
            sendJson(res, result, result.ok ? 200 : 400)
          } catch (err) {
            sendJson(res, { ok: false, error: String((err && err.message) || err).slice(0, 160) }, 400)
          }
        },
      }))

      serviceDisposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTE_BASE + '/api/orb/status',
        handler: (req, res) => {
          if (rejectUntrusted(req, res, false)) return
          sendJson(res, orbStatus())
        },
      }))

      serviceDisposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTE_BASE + '/api/orb/restart',
        handler: (req, res) => {
          if (rejectUntrusted(req, res, true)) return
          if (req.method !== 'POST') { sendJson(res, { ok: false, error: 'method not allowed' }, 405); return }
          stopOrb()
          killStaleOrbs()
          if (wantDesktopOrb()) startOrb()
          sendJson(res, { ok: true, running: !!orbChild })
        },
      }))

      serviceDisposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTE_BASE + '/api/diag',
        handler: async (req, res) => {
          if (rejectUntrusted(req, res, false)) return
          const out = {
            electron: process.versions.electron || null,
            processType: process.type || null,
            node: process.versions.node,
            chrome: process.versions.chrome || null,
            argv: process.argv.slice(0, 6),
            execPath: process.execPath,
            resourcesPath: process.resourcesPath || null,
            hasParentPort: !!process.parentPort,
            hasSend: typeof process.send === 'function',
            orb: null,
            cjs: null,
          }
          try {
            const mod = await import('electron')
            const el = mod && (mod.default || mod)
            out.orb = {
              imported: true,
              hasBrowserWindow: !!(el && typeof el.BrowserWindow === 'function'),
              hasIpcMain: !!(el && el.ipcMain),
              hasScreen: !!(el && el.screen),
              type: typeof el,
            }
          } catch (err) {
            out.orb = { imported: false, error: String((err && err.message) || err).slice(0, 160) }
          }
          try {
            const { createRequire } = await import('node:module')
            const req = createRequire(import.meta.url)
            const el2 = req('electron')
            out.cjs = {
              type: typeof el2,
              hasBrowserWindow: !!(el2 && typeof el2.BrowserWindow === 'function'),
              hasIpcMain: !!(el2 && el2.ipcMain),
              hasScreen: !!(el2 && el2.screen),
              isString: typeof el2 === 'string',
            }
          } catch (err) {
            out.cjs = { error: String((err && err.message) || err).slice(0, 160) }
          }
          sendJson(res, out)
        },
      }))

      serviceDisposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTE_BASE + '/api/state',
        handler: async (req, res) => {
          if (rejectUntrusted(req, res, false)) return
          try {
            const force = new URL(req.url || '/', 'http://localhost').searchParams.get('balance') === '1'
            if (force || now() - balanceState.at > 120_000) {
              // 不阻塞状态返回：先给缓存，再后台刷新
              refreshBalance(ctx, force).catch(() => {})
            }
            sendJson(res, snapshot(ctx))
          } catch (err) {
            sendJson(res, { ok: false, error: String((err && err.message) || err) }, 500)
          }
        },
      }))

      serviceDisposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTE_BASE + '/api/prefs',
        handler: async (req, res) => {
          if (rejectUntrusted(req, res, true)) return
          const method = String(req.method || 'GET').toUpperCase()
          if (method === 'GET') { sendJson(res, { ok: true, prefs: { ...persisted.prefs } }); return }
          if (method !== 'POST') { sendJson(res, { ok: false, error: 'method not allowed' }, 405); return }
          try {
            const text = await readBody(req)
            const input = text ? JSON.parse(text) : {}
            persisted.prefs = sanitizePrefs(input, persisted.prefs)
            writePersisted()
            if (wantDesktopOrb()) startOrb()
            else stopOrb()
            // 重新打开「自带角色曲」时立刻把曲库里的两首歌补回来
            try { seedBundledMusic() } catch {}
            sendJson(res, { ok: true, prefs: { ...persisted.prefs } })
          } catch (err) {
            sendJson(res, { ok: false, error: String((err && err.message) || err) }, 400)
          }
        },
      }))

      // ---- 模型真实性鉴别 ------------------------------------------------
      // 原理：让模型凭第一反应写几百个 1..355 的整数，把回复的数字分布和
      // ModelBank 的参考指纹库比对。判定全部在本机完成，题目和回复都不出本机；
      // 只有首次使用时会从 modelbank.ai 下载指纹库。
      serviceDisposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTE_BASE + '/api/verify/meta',
        handler: async (req, res) => {
          if (rejectUntrusted(req, res, false)) return
          let info = { ready: false, error: '' }
          try {
            await verifier.ensureData()
            info = verifier.info()
          } catch (err) {
            info = { ready: false, error: String((err && err.message) || err).slice(0, 240), cacheDir: verifier.dir }
          }
          sendJson(res, {
            ok: true,
            current: await describeCurrent(ctx),
            bank: info.bank || null,
            models: info.ready ? verifier.listModels() : [],
            ready: !!info.ready,
            error: info.error || '',
            cacheDir: info.cacheDir || '',
            fetchedAt: info.fetchedAt || 0,
            hasLlm: !!ctx.get('llm'),
          })
        },
      }))

      serviceDisposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTE_BASE + '/api/verify/refresh',
        handler: async (req, res) => {
          if (rejectUntrusted(req, res, true)) return
          if (String(req.method || 'GET').toUpperCase() !== 'POST') {
            sendJson(res, { ok: false, error: 'method not allowed' }, 405)
            return
          }
          try {
            const result = await verifier.refresh()
            sendJson(res, {
              ok: !!result.ok,
              error: result.error || '',
              bank: result.bank || null,
              models: result.ready ? verifier.listModels() : [],
              fetchedAt: result.fetchedAt || 0,
            })
          } catch (err) {
            sendJson(res, { ok: false, error: String((err && err.message) || err).slice(0, 300) }, 500)
          }
        },
      }))

      serviceDisposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTE_BASE + '/api/verify/run',
        handler: async (req, res) => {
          if (rejectUntrusted(req, res, true)) return
          if (String(req.method || 'GET').toUpperCase() !== 'POST') {
            sendJson(res, { ok: false, error: 'method not allowed' }, 405)
            return
          }
          let body = {}
          try {
            const text = await readBody(req, 8 * 1024)
            body = text ? JSON.parse(text) : {}
          } catch {}
          const llm = ctx.get('llm')
          const cur = currentModel()
          const provider = String(body.provider || cur.provider || '')
          const model = String(body.model || cur.model || '')
          try {
            if (!provider || !model) throw new Error('还没有拿到当前对话使用的模型')
            const result = await verifier.run({
              llm,
              provider,
              model,
              rounds: body.rounds,
              maxTokens: body.maxTokens,
              claim: body.claim ? String(body.claim) : undefined,
            })
            sendJson(res, result)
          } catch (err) {
            sendJson(res, {
              ok: false,
              error: String((err && err.message) || err).slice(0, 300),
              provider,
              model,
            }, 500)
          }
        },
      }))

      // [本地修改] 鸣潮助手接口：/dsh-dania/api/wuwa/<name>
      for (const name of Object.keys(wuwa.api)) {
        const write = wuwa.WRITE_APIS.has(name)
        serviceDisposers.push(ctx.webServer.register({
          kind: 'exact',
          path: ROUTE_BASE + '/api/wuwa/' + name,
          ...(LOGIN_PAGE_APIS.has(name) ? { auth: loginTicketAuth } : {}),
          handler: async (req, res) => {
            if (rejectUntrusted(req, res, write)) return
            const method = String(req.method || 'GET').toUpperCase()
            if (write && method !== 'POST') { sendJson(res, { ok: false, error: 'method not allowed' }, 405); return }
            try {
              const q = new URL(req.url || '/', 'http://localhost').searchParams
              let input = {}
              if (method === 'POST') {
                const text = await readBody(req, name === 'echo/ocr' || name === 'gacha/import' ? 24 * 1024 * 1024 : 64 * 1024)
                input = text ? JSON.parse(text) : {}
              }
              const out = await wuwa.api[name](input, q)
              // 登录成功后作废这张票
              if (LOGIN_PAGE_APIS.has(name) && name !== 'sms' && out && out.ok) loginTicket = { value: '', exp: 0 }
              sendJson(res, out)
            } catch (err) {
              sendJson(res, { ok: false, error: String((err && err.message) || err).slice(0, 200), code: (err && err.code) || '' })
            }
          },
        }))
      }
      serviceDisposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTE_BASE + '/api/wuwa/img',
        handler: async (req, res) => {
          if (rejectUntrusted(req, res, false)) return
          try {
            const u = new URL(req.url || '/', 'http://localhost').searchParams.get('u') || ''
            sendFile(req, res, await wuwa.cachedImage(u))
          } catch {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
            res.end('not found')
          }
        },
      }))
      serviceDisposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTE_BASE + '/wuwa/login',
        auth: loginTicketAuth,
        handler: (req, res) => {
          if (rejectUntrusted(req, res, false)) return
          try {
            const body = fs.readFileSync(path.join(ASSET_ROOT, 'wuwa-login.html'))
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': String(body.length), 'Cache-Control': 'no-store' })
            res.end(body)
          } catch {
            res.writeHead(404); res.end('missing')
          }
        },
      }))
      wuwa.start()

      // 启动时预热一次余额，第一次打开小人就有数
      refreshBalance(ctx, false).catch(() => {})
    })
  },
}
