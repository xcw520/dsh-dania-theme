// dsh-dania — 前端（开机 CG + 主题 + 达妮娅小人）
// 由 Host 通过 webserver/index-inject 注入的 <script> 加载，纯浏览器代码，无构建步骤。
//
// 结构：
//   1. prefs / 主题 / 壁纸（尽早应用，开机 CG 揭开时界面已经是达妮娅配色）
//   2. 开机 CG：接管内联脚本铺好的 #dn-boot，播完淡出
//   3. 小人挂件：Shadow DOM 隔离样式，可拖拽吸附、右键菜单、状态联动
//   4. 与 Host 的 /api/state 轮询：余额 / 今日用量 / 本轮 Token / 当前模型与工具

;(() => {
  'use strict'
  if (window.__DN_LOADED__) return
  window.__DN_LOADED__ = true

  const BASE = '/dsh-dania'
  const CLIENT_VERSION = '1.2.6'
  const PREF_CACHE = 'dania.prefs.v1'
  const SPRITES = {
    // 达妮娅素材：键名沿用原有状态语义（coffee = 休息提醒，star = 任务完成，lock = bash，guard = 危险）
    idle: '01-idle', greet: '02-greet', crash: '19-cry', grab: '04-grab',
    calc: '05-read', idea: '06-idea', teach: '15-point', wish: '08-bubble',
    standby: '08-bubble', lock: '10-bubblewrap', coffee: '13-yawn', meal: '07-eat',
    sleepy: '12-sleep', doubt: '14-doubt', guard: '16-angry', fail: '09-gloom',
    star: '06-idea', wake: '03-wake', drink: '11-drink', yawn: '13-yawn', tetris: '20-tetris', panic: '18-panic', angry: '16-angry', tear: '17-tear', cry: '19-cry',
  }
  const DEFAULT_PREFS = {
    boot: true, theme: true, wallpaper: true, widget: true, bubble: true,
    balance: true, peak: true, wallpaperFile: '', wallpaperCustom: '', voice: true, voiceFx: true, chime: true, restChime: true, chimeVolume: 30, restVolume: 10, restReminder: true, focus: false, volume: 0.85, musicVolume: 0.8, bundledMusic: true, trackGain: {},
    mode: 'full', scale: 1, side: 'right', bottom: 92, x: -1, musicDir: '', hotkey: 'Alt+Shift+D',
    playMode: 'order',
    cgsDisabled: [],
  }
  // 语音与台词、表情一一对应：气泡里说的话就是这段语音的内容，表情跟着这句话的情绪走
  const VOICE_LINES = [
    { id: 'join1', file: 'click1.ogg', text: '注意看……群星的色彩，仅此一瞬哦。', sprite: 'teach', kind: 'click', gain: 0.9 },
    { id: 'join2', file: 'click2.ogg', text: '样子美丽的伪物不好吗？漂亮的礼物盒本身也很有价值吧。', sprite: 'idea', kind: 'click', gain: 0.9 },
    { id: 'break1', file: 'click3.ogg', text: '感觉身体变轻了。', sprite: 'wake', kind: 'turn', gain: 0.9 },
    { id: 'sense', file: 'click4.ogg', text: '好吧……又来。', sprite: 'yawn', kind: 'click', gain: 0.9 },
    { id: 'glide', file: 'click5.ogg', text: '乖……听话。', sprite: 'greet', kind: 'click', gain: 0.9 },
    { id: 'gift', file: 'supply2.ogg', text: '好吧好吧，我会帮你的。', sprite: 'wake', kind: 'click', gain: 0.9 },
    { id: 'leisure1', file: 'leisure1.ogg', text: '好累，让我歇会儿。', sprite: 'sleepy', kind: 'click', gain: 0.9 },
    { id: 'leisure2', file: 'leisure2.ogg', text: '哎，跑步好累。', sprite: 'fail', kind: 'click', gain: 0.9 },
    { id: 'leisure3', file: 'leisure3.ogg', text: '能拿去换点甜品嘛？', sprite: 'meal', kind: 'turn', gain: 0.9 },
    { id: 'foodbad', file: 'foodbad.ogg', text: '我不太擅长战斗啦，可以申请偷懒嘛？', sprite: 'drink', kind: 'click', gain: 0.9 },
    { id: 'float', file: 'float.ogg', text: '哎呀。', sprite: 'grab', kind: 'drag', gain: 0.7 },
    { id: 'reform', file: 'reform.ogg', text: '好险。', sprite: 'panic', kind: 'drop', gain: 0.7 },
    { id: 'dash', file: 'dash.ogg', text: '明知危险还是走到了这一步……', sprite: 'idle', kind: 'summon', gain: 0.65 },
  ]
  // 工具调用时按「工具类型」分池：执行类用重击/共鸣技能，侦察类用普攻/空中攻击
  const EXEC_LINES = [
    { file: 'heavy1.ogg', text: '好吧，如你所愿~', sprite: 'greet' },
    { file: 'heavy2.ogg', text: '在这儿哦~', sprite: 'teach' },
    { file: 'heavy4.ogg', text: '嗯哼，还行吧。', sprite: 'idea' },
    { file: 'heavy6.ogg', text: '动手啦。', sprite: 'lock' },
    { file: 'heavy7.ogg', text: '累死了，让我歇会儿。', sprite: 'sleepy' },
    { file: 'skill1.ogg', text: '归我咯。', sprite: 'standby' },
    { file: 'skill2.ogg', text: '哎呀，安静。', sprite: 'standby' },
    { file: 'skill3.ogg', text: '偶尔用飞的也不错。', sprite: 'standby' },
    { file: 'skill4.ogg', text: '非要打架吗？', sprite: 'doubt' },
    { file: 'skill5.ogg', text: '太慢了。', sprite: 'yawn' },
    { file: 'skill6.ogg', text: '嗯，没人看见就行。', sprite: 'drink' },
    { file: 'skill7.ogg', text: '要认真点。', sprite: 'teach' },
  ]
  const SCOUT_LINES = [
    { file: 'atk3.ogg', text: '嗯……原来是这样。', sprite: 'calc' },
    { file: 'atk4.ogg', text: '一……二三四。', sprite: 'tetris' },
    { file: 'air1.ogg', text: '抓到你了~', sprite: 'grab' },
    { file: 'air2.ogg', text: '不许躲。', sprite: 'angry' },
  ]
  // 出错时：受击 / 重伤
  const HURT_LINES = [
    { file: 'hurt1.ogg', text: '唉……', sprite: 'fail' },
    { file: 'hurt2.ogg', text: '抱歉。', sprite: 'tear' },
    { file: 'hurt3.ogg', text: '头开始痛了。', sprite: 'tear' },
  ]
  // 下载/入库完成：补给
  const SUPPLY_LINES = [
    { file: 'supply1.ogg', text: '嘘……不要声张，这是秘密。', sprite: 'idea' },
    { file: 'supply3.ogg', text: '一点零花钱。', sprite: 'lock' },
  ]
  // 新任务开始：进战提醒
  const ENTER_LINES = [
    { file: 'danger.ogg', text: '到我的回合咯。', sprite: 'teach' },
  ]
  // 形态切换：声骸异能
  const ECHO_LINES = [
    { file: 'echo1.ogg', text: '请你不要直视我。', sprite: 'doubt' },
    { file: 'echo2.ogg', text: '请你不要宽恕我。', sprite: 'tear' },
  ]
  // 出错：重伤 + 危险
  const ERROR_LINES = [...HURT_LINES, ...ENTER_LINES]
  // 共鸣解放三连：只在「切到完全权限」和「连续工具调用达到 5 次」时随机抽一条
  const ULT_LINES = [
    { file: 'ult1.ogg', text: '变强……总归是好事吧。', sprite: 'idea' },
    { file: 'ult2.ogg', text: '请你老实一点。', sprite: 'teach' },
    { file: 'ult3.ogg', text: '你就偶尔也试着信任我一下吧。', sprite: 'tear' },
  ]
  // 长时间闲置时偶尔播放的剧情独白（文字为官方台词整理，尽量与语音一致）
  const STORY_LINES = [
    { file: 'story-heart2.ogg', text: '我喜欢那些讲师温柔却难懂的课，喜欢温暖的甜甜的食物，还有那些不知所云的参考书籍……因为这些东西能够帮助我更快入睡。毕竟，你懂的，我在家里可睡不好嘛。', sprite: 'sleepy' },
    { file: 'story-heart3.ogg', text: '经常有人问我你为什么不穿校服……这个嘛，校服的主要作用是提供虚质防护吧？但我在学院登记的共鸣能力就是“制造出可以隔绝虚质、提供防护的泡泡”哦？哈哈哈，是不是很意外。', sprite: 'wish' },
    { file: 'story-heart5.ogg', text: '居然选我来一起庆祝……你认真的？不过你的生日蛋糕看起来倒是不错，我可以尝尝吗？哈哈，开个玩笑啦，今天是个很特别的日子对吧？祝你生日快乐！衷心地祝愿你在未来的旅途中，能够持续地感知幸福，不被任何荒诞与痛苦击倒。', sprite: 'meal' },
  ]
  // 新增语音整体压低一点：战斗/重伤/补给/进战/声骸/共鸣解放/独白都比日常点击更轻
  for (const line of EXEC_LINES) line.gain = 0.55
  for (const line of SCOUT_LINES) line.gain = 0.55
  for (const line of HURT_LINES) line.gain = 0.6
  for (const line of SUPPLY_LINES) line.gain = 0.6
  for (const line of ENTER_LINES) line.gain = 0.6
  for (const line of ECHO_LINES) line.gain = 0.6
  for (const line of ULT_LINES) line.gain = 0.7
  for (const line of STORY_LINES) line.gain = 0.8
  const BOOT_VOICE = { file: 'boot.ogg', text: '见到我很意外吗？别紧张嘛……我说过我们会再见面的。' }
  // 开机随机台词池：每次启动随机挑一句，字幕跟着变
  const BOOT_LINES = [
    { file: 'boot.ogg', text: '见到我很意外吗？别紧张嘛……我说过我们会再见面的。', dur: 8.23 },
    { file: 'boot2.ogg', text: '和你并肩作战……这感觉还挺新奇的。', dur: 8.33 },
    { file: 'click2.ogg', text: '样子美丽的伪物不好吗？漂亮的礼物盒本身也很有价值吧。', dur: 8.0 },
    { file: 'click1.ogg', text: '注意看……群星的色彩，仅此一瞬哦。', dur: 6.03 },
  ]
  // 开机 CG 池：每次启动随机选一张，字幕下方显示这张图的名字
  const BOOT_CGS = [
    { file: 'dania-bubble.webp', lines: 'dania-bubble-lines.png', strokes: 'dania-bubble-lines', name: '泡影的梦', pos: '28% 40%', side: 'right' },
    { file: 'dania-dawn.webp', lines: 'dania-dawn-lines.png', strokes: 'dania-dawn-lines', name: '晨曦的泡', pos: '25% 35%', side: 'right' },
    { file: 'dania-summer.webp', lines: 'dania-summer-lines.png', strokes: 'dania-summer-lines', name: '仲夏午后', pos: '40% 30%', side: 'right' },
    { file: 'dania-twins.webp', lines: 'dania-twins-lines.png', strokes: 'dania-twins-lines', name: '光影双生', pos: '64% 32%' },
    { file: 'dania-fantasy.webp', lines: 'dania-fantasy-lines.png', strokes: 'dania-fantasy-lines', name: '绮丽幻梦', pos: '57% 35%' },
  ]

  // CG 禁用列表持久化在 Host 端（localStorage 会随 DSH 每次重启换端口而被清空，不可靠）
  const CG_DISABLE_KEY = 'mn.cgs.disabled'
  function disabledCgList() {
    return Array.isArray(prefs.cgsDisabled) ? prefs.cgsDisabled : []
  }
  function isCgDisabled(file) { return disabledCgList().includes(file) }
  function setCgDisabled(file, off) {
    const list = disabledCgList().filter((x) => x !== file)
    if (off) list.push(file)
    prefs = { ...prefs, cgsDisabled: list }
    cachePrefs(prefs)
  }
  // 一次性迁移：把旧版 localStorage 里的禁用列表并进 prefs，交给 Host 持久化
  function migrateCgsDisabled() {
    let old = []
    try {
      const v = JSON.parse(localStorage.getItem(CG_DISABLE_KEY) || '[]')
      if (Array.isArray(v)) old = v.filter((x) => typeof x === 'string' && x.length > 0 && x.length <= 80)
    } catch {}
    if (!old.length) return null
    const base = Array.isArray(prefs.cgsDisabled) ? prefs.cgsDisabled : []
    const merged = Array.from(new Set(base.concat(old)))
    prefs = { ...prefs, cgsDisabled: merged }
    cachePrefs(prefs)
    try { localStorage.removeItem(CG_DISABLE_KEY) } catch {}
    return merged
  }
  function bootCgPool() {
    const list = disabledCgList()
    const pool = BOOT_CGS.filter((c) => !list.includes(c.file))
    return pool.length ? pool : BOOT_CGS
  }
  const VOICE = {
    boot: BASE + '/asset/' + BOOT_VOICE.file,
  }
  let bootAudio = null
  let clickAudio = null
  let lastClickVoice = -1
  let bootVoicePending = false
  const audioVolume = () => {
    const v = Number(prefs.volume)
    return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.85
  }

  const LINES = {
    greet: ['见到我很意外吗？别紧张嘛。', '早呀，今天也要睡个好觉哦。'],
    idle: ['好困……让我眯一会儿。', '别盯着我看，看屏幕啦。', '嘘……没人看见就行。', '偷懒一下应该没关系吧？', '泡泡要破掉咯~'],
    star: ['完成啦，结果在屏幕上。', '嗯哼，还行吧。', '这一轮做得不错嘛。'],
    crash: ['（出了点岔子。她叹了口气，把泡泡收了回来。）'],
    doubt: ['（达妮娅停下手里的泡泡，等你确认。）'],
    wish: ['许个愿吧……说不定会实现呢。', '今天的星星，颜色很漂亮哦。'],
  }

  const scaleOf = (prefs) => {
    const allowed = [0.8, 1, 1.25]
    let best = 1
    for (const s of allowed) if (Math.abs(s - (Number(prefs.scale) || 1)) < Math.abs(best - (Number(prefs.scale) || 1))) best = s
    return best
  }

  function guessPrefs() {
    try {
      const raw = JSON.parse(localStorage.getItem(PREF_CACHE) || 'null')
      if (raw && typeof raw === 'object') return { ...DEFAULT_PREFS, ...raw }
    } catch {}
    return { ...DEFAULT_PREFS }
  }

  function cachePrefs(p) {
    try { localStorage.setItem(PREF_CACHE, JSON.stringify(p)) } catch {}
  }

  let prefs = guessPrefs()
  let serverReady = false

  const fmtTokens = (n) => {
    const v = Number(n) || 0
    if (v >= 1e6) return (v / 1e6).toFixed(2) + 'M'
    if (v >= 1000) return (v / 1000).toFixed(1) + 'k'
    return String(Math.round(v))
  }
  const pick = (list) => list[Math.floor(Math.random() * list.length)]
  const esc = (s) => String(s == null ? '' : s)
  const voiceOn = () => prefs.voice !== false
  // 功能语音（工具调用/出错/权限/下载/形态切换）独立开关，不再和日常语音共用
  const voiceFxOn = () => prefs.voiceFx !== false

  function playBootVoice(file) {
    if (!voiceOn()) return
    try {
      if (!bootAudio) {
        bootAudio = new Audio()
        bootAudio.preload = 'auto'
        bootAudio.volume = audioVolume()
      }
      bootAudio.volume = Math.min(1, Math.max(0, audioVolume() * 0.85))
      bootAudio.src = BASE + '/asset/' + (file || BOOT_VOICE.file)
      bootAudio.currentTime = 0
      const p = bootAudio.play()
      if (p && p.catch) {
        p.catch(() => { bootVoicePending = true })
      }
    } catch { bootVoicePending = true }
  }

  function fadeOutAudio(audio, ms) {
    if (!audio || audio.paused) return
    const start = audio.volume
    const t0 = performance.now()
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / ms)
      try { audio.volume = Math.max(0, start * (1 - k)) } catch {}
      if (k < 1) requestAnimationFrame(step)
      else { try { audio.pause() } catch {}; try { audio.volume = 0.85 } catch {} }
    }
    requestAnimationFrame(step)
  }

  function playLineRaw(line) {
    try {
      if (!clickAudio) {
        clickAudio = new Audio()
        clickAudio.preload = 'auto'
      }
      clickAudio.src = BASE + '/asset/' + line.file
      clickAudio.volume = Math.min(1, Math.max(0, audioVolume() * (line.gain || 1)))
      clickAudio.currentTime = 0
      const p = clickAudio.play()
      if (p && p.catch) p.catch(() => {})
      try { document.dispatchEvent(new CustomEvent('dsh-dania:voice')) } catch {}
      return line.text
    } catch { return '' }
  }

  function playLine(line) {
    if (!voiceOn() || !line) return ''
    return playLineRaw(line)
  }

  function playFxLine(line) {
    if (!voiceFxOn() || !line) return ''
    return playLineRaw(line)
  }

  function pickLine(kind) {
    const pool = VOICE_LINES.filter((line) => line.kind === kind)
    return pool.length ? pick(pool) : null
  }

  function playClickVoice() {
    const line = pickLine('click')
    playLine(line)
    return line
  }

  function playSpecificVoice(id) {
    const line = VOICE_LINES.find((entry) => entry.id === id) || null
    playLine(line)
    return line
  }

  // 开机 CG 期间尝试进入全屏（Electron 下通常直接成功；失败则静默降级为窗口内全屏）
  let fullscreenByUs = false
  function requestFullscreenOnce() {
    try {
      if (document.fullscreenElement) return
      const el = document.documentElement
      const fn = el.requestFullscreen || el.webkitRequestFullscreen
      if (!fn) return
      const p = fn.call(el, { navigationUI: 'hide' })
      if (p && p.then) p.then(() => { fullscreenByUs = true }).catch(() => {})
      else fullscreenByUs = true
    } catch {}
  }
  function enterBootFullscreen() {
    requestFullscreenOnce()
    // 首次调用可能因为文档尚未就绪被拒，稍后再试一次
    setTimeout(() => {
      if (!document.fullscreenElement && !fullscreenByUs) requestFullscreenOnce()
    }, 420)
  }
  function exitBootFullscreen() {
    if (!fullscreenByUs) return
    fullscreenByUs = false
    try {
      if (document.fullscreenElement && document.exitFullscreen) {
        const p = document.exitFullscreen()
        if (p && p.catch) p.catch(() => {})
      }
    } catch {}
  }

  // -------------------------------------------------------------------------
  // 主题
  // -------------------------------------------------------------------------
  const TOKENS_DARK = {
    // 达妮娅配色：粉 #ff8fbe → 紫 #d39bff → 蓝 #8f8cff（与开机 CG / 小人挂件一致）
    '--dsw-alias-bg-base': '#090a1a',
    '--dsw-alias-bg-layer-1': '#11122b',
    '--dsw-alias-bg-layer-2': '#181937',
    '--dsw-alias-bg-overlay': '#151633',
    '--dsw-alias-border-l1': '#24264a',
    '--dsw-alias-border-l2': '#383a6a',
    '--dsw-alias-brand-primary': '#c9a0ff',
    '--dsw-alias-label-primary': '#efecfc',
    '--dsw-alias-label-secondary': '#a7a9d6',
    '--dsw-specific-sidebar-fill': '#080915',
  }
  const TOKENS_LIGHT = {
    '--dsw-alias-bg-base': '#f6f4fc',
    '--dsw-alias-bg-layer-1': '#fdfcff',
    '--dsw-alias-bg-layer-2': '#eeebf9',
    '--dsw-alias-bg-overlay': '#fdfcff',
    '--dsw-alias-border-l1': '#e1dcf2',
    '--dsw-alias-border-l2': '#c8bfe6',
    '--dsw-alias-brand-primary': '#8a5fd6',
    '--dsw-alias-label-primary': '#262338',
    '--dsw-alias-label-secondary': '#6c6889',
    '--dsw-specific-sidebar-fill': '#f0edf9',
  }
  // [本地修改] 壁纸开启时，把「底层画布」和「侧栏」两个 token 设成完全透明，让 html 上的壁纸透出来。
  // 不能用半透明：DSH 的布局里这两个颜色会嵌套叠 3 层（.frame → .centerCol → 会话根节点），
  // 每层 0.55 叠下来接近不透明，壁纸就看不见了。遮罩改在 html 背景上只画一次（见 applyWallpaper）。
  // 卡片、菜单、弹窗、输入框用的 layer-1/layer-2/overlay 保持不透明，文字照样清楚。
  const WALL_TOKENS_DARK = {
    '--dsw-alias-bg-base': 'transparent',
    '--dsw-specific-sidebar-fill': 'transparent',
  }
  const WALL_TOKENS_LIGHT = WALL_TOKENS_DARK
  const TOKEN_NAMES = Object.keys(TOKENS_DARK)
  const OUR_TOKEN_VALUES = new Set([
    ...Object.values(TOKENS_DARK),
    ...Object.values(TOKENS_LIGHT),
    ...Object.values(WALL_TOKENS_DARK),
    ...Object.values(WALL_TOKENS_LIGHT),
    'rgba(7,11,22,0.84)',
    'rgba(247,244,238,0.9)',
  ])
  let themeOriginals = null
  let isLight = false
  let themeApplied = false
  let wallStyle = null
  let faviconChanged = false

  function parseColor(value) {
    const v = String(value || '').trim().toLowerCase()
    if (!v) return null
    let m = /^#([0-9a-f]{3})$/.exec(v)
    if (m) return m[1].split('').map((c) => parseInt(c + c, 16))
    m = /^#([0-9a-f]{6})$/.exec(v)
    if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16))
    m = /^rgba?\(([^)]+)\)$/.exec(v)
    if (m) {
      const parts = m[1].split(/[\s,/]+/).filter(Boolean).map(Number)
      if (parts.length >= 3 && parts.every((x) => Number.isFinite(x))) return parts.slice(0, 3)
    }
    return null
  }

  function detectLight() {
    const el = document.documentElement
    const body = document.body
    const hadEl = el.style.getPropertyValue('--dsw-alias-bg-base')
    const hadBody = body ? body.style.getPropertyValue('--dsw-alias-bg-base') : ''
    if (hadEl) el.style.removeProperty('--dsw-alias-bg-base')
    if (hadBody) body.style.removeProperty('--dsw-alias-bg-base')
    let raw = ''
    try { raw = getComputedStyle(body || el).getPropertyValue('--dsw-alias-bg-base') } catch {}
    if (!raw) { try { raw = getComputedStyle(el).getPropertyValue('--dsw-alias-bg-base') } catch {} }
    if (hadEl) el.style.setProperty('--dsw-alias-bg-base', hadEl)
    if (hadBody) body.style.setProperty('--dsw-alias-bg-base', hadBody)
    const rgb = parseColor(raw)
    if (rgb) return (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255 > 0.55
    try { return !window.matchMedia('(prefers-color-scheme: dark)').matches } catch { return false }
  }

  // -------------------------------------------------------------------------
  // 思考提示行：「深度求索中，用时 5秒 ···」换成达妮娅台词，鲸鱼图标换成达妮娅头像
  // （参考 dsh-theme-cyrene）。跟随主题开关：applyTheme 里启停。
  // 宿主结构：div[data-chat-running] > span._runningContent > span._runningIcon（鲸鱼）
  //   + span[data-shimmer-text]（文字；扫光层用 ::after 读这个属性，所以属性也要改）
  // -------------------------------------------------------------------------
  const THINK_PHRASES = [
    '到我的回合咯。',
    '正在虚质空间肘击阿列夫一……',
    '好吧好吧，我会帮你的。',
    '注意看……群星的色彩，仅此一瞬哦。',
    '漂泊者同学，我最「讨厌」你了......',
  ]
  const THINK_HEAD = /^(?:深度求索中|Deep diving)\s*(?:[，,]|\bfor\b)\s*([\s\S]*)$/
  const THINK_ROW = '[data-chat-running]'
  const THINK_ATTRS = ['data-shimmer-text', 'aria-label', 'title']
  const THINK_CSS = [
    // 鲸鱼藏掉，在 _runningContent 前挂头像（伪元素不进 React 树，宿主重渲染不受影响）
    'html.dn-theme ' + THINK_ROW + ' [class*="_runningIcon"]{display:none}',
    'html.dn-theme ' + THINK_ROW + ' [class*="_runningContent"]{height:auto;min-height:calc(28px + var(--dsh-content-font-delta,0px));align-items:center}',
    'html.dn-theme ' + THINK_ROW + ' [class*="_runningContent"]::before{content:"";flex:none;align-self:center;' +
      'width:calc(22px + var(--dsh-content-font-delta,0px));height:calc(22px + var(--dsh-content-font-delta,0px));' +
      'border-radius:50%;background:url(' + BASE + '/asset/icon.png) center/cover no-repeat;' +
      'transform-origin:50% 90%;animation:dn-think-sway 2.2s ease-in-out infinite}',
    // 台词和「用时」在同一行，用空格隔开，不换行（整行加，宿主扫光层和正文两层保持一致）
    'html.dn-theme ' + THINK_ROW + '{white-space:nowrap}',
    '@keyframes dn-think-sway{0%,100%{transform:rotate(-7deg)}50%{transform:rotate(7deg) translateY(-1px)}}',
    // 侧栏左上角品牌位：保留 DeepSeek 原本的鲸鱼图标，只换成和字标一样的粉色。
    // 鲸鱼（宿主 FishLogo）的路径用 currentColor 上色，改 color 即可；只用 CSS，不改 React 树。
    'html.dn-theme [class*="_brandMark"],html.dn-theme [class*="_railMark"]{color:#e48ee6!important}',
    'html.dn-theme [class*="_brandMark"] svg,html.dn-theme [class*="_railMark"] svg{filter:drop-shadow(0 0 5px rgba(228,142,230,.35))}',
    // 「DeepSeek Harness」字标保留原样，只换颜色（字标路径用 currentColor，改 color 即可）
    'html.dn-theme [class*="_brandName"]{color:#e48ee6!important}',
    'html.dn-theme [class*="_brandName"] svg{filter:drop-shadow(0 0 5px rgba(228,142,230,.35))}',
    // 左侧菜单栏和对话区分界不清：给侧栏右边加一条淡灰色边线
    'html.dn-theme [class*="_sidebarCol"]{border-right:1px solid rgba(205,205,215,.32)!important}',
    'html.dn-theme.dn-light [class*="_sidebarCol"]{border-right-color:rgba(110,110,125,.32)!important}',
    '@media (prefers-reduced-motion: reduce){html.dn-theme ' + THINK_ROW + ' [class*="_runningContent"]::before{animation:none}}',
  ].join('\n')
  let thinkObserver = null
  const THINK_SEP = '　'
  let thinkPhrase = THINK_PHRASES[0]

  function rollThinkPhrase() {
    if (THINK_PHRASES.length < 2) return
    let next = thinkPhrase
    while (next === thinkPhrase) next = THINK_PHRASES[Math.floor(Math.random() * THINK_PHRASES.length)]
    thinkPhrase = next
  }

  // forward=true：宿主文案 -> 达妮娅台词；false：还原。不是思考行文案时返回 null
  function rewriteThink(value, forward) {
    if (forward) {
      if (value === '深度求索中' || value === 'Deep diving') return thinkPhrase
      for (const p of THINK_PHRASES) {
        if (value.startsWith(p + THINK_SEP)) return thinkPhrase + THINK_SEP + value.slice(p.length + THINK_SEP.length)
        if (value.startsWith(p + '\n')) return thinkPhrase + THINK_SEP + value.slice(p.length + 1)
      }
      const m = value.match(THINK_HEAD)
      return m ? thinkPhrase + THINK_SEP + m[1] : null
    }
    for (const p of THINK_PHRASES) {
      if (value === p) return '深度求索中'
      const sep = value.startsWith(p + THINK_SEP) ? THINK_SEP : (value.startsWith(p + '\n') ? '\n' : '')
      if (sep) {
        const tail = value.slice(p.length + sep.length)
        return (tail.startsWith('用时') ? '深度求索中，' : 'Deep diving for ') + tail
      }
    }
    return null
  }
  // 只处理思考行内部的节点，对话正文一律不碰
  function patchThinkNode(node, forward) {
    const el = node.nodeType === 1 ? node : node.parentElement
    if (!el || typeof el.closest !== 'function' || !el.closest(THINK_ROW)) return
    if (node.nodeType === 1) {
      for (const name of THINK_ATTRS) {
        const v = node.getAttribute(name)
        if (!v) continue
        const next = rewriteThink(v, forward)
        if (next !== null && next !== v) node.setAttribute(name, next)
      }
    } else if (node.nodeType === 3) {
      const v = node.nodeValue
      const next = v ? rewriteThink(v, forward) : null
      if (next !== null && next !== v) node.nodeValue = next
    }
  }

  function patchThinkTree(root, forward) {
    if (!root || root.nodeType !== 1) return
    try {
      const rows = root.matches(THINK_ROW) ? [root] : root.querySelectorAll(THINK_ROW)
      for (const row of rows) {
        patchThinkNode(row, forward)
        const walker = document.createTreeWalker(row, 5) // ELEMENT | TEXT
        for (let n = walker.nextNode(); n; n = walker.nextNode()) patchThinkNode(n, forward)
      }
    } catch {}
  }

  function onThinkMutations(records) {
    for (const r of records) {
      if (r.type === 'characterData' || r.type === 'attributes') { patchThinkNode(r.target, true); continue }
      for (const added of r.addedNodes) {
        if (added.nodeType === 3) { patchThinkNode(added, true); continue }
        if (added.nodeType !== 1) continue
        // 新一轮挂载了新的思考行：换一句，本轮内不变（宿主每秒重渲染，频繁换会闪）
        const isRow = added.matches(THINK_ROW) || added.querySelector(THINK_ROW) !== null
        if (isRow) rollThinkPhrase()
        if (isRow) patchThinkTree(added, true)
        else if (added.closest(THINK_ROW)) {
          patchThinkNode(added, true)
          patchThinkTree(added.closest(THINK_ROW), true)
        }
      }
    }
  }

  // MutationObserver 在 React 提交后、浏览器绘制前同步回调，原文不会闪出来
  function applyThinkCopy(on) {
    if (!on) {
      if (thinkObserver) { try { thinkObserver.disconnect() } catch {} thinkObserver = null }
      if (document.body) patchThinkTree(document.body, false)
      return
    }
    if (!document.getElementById('dn-think-style')) {
      const style = document.createElement('style')
      style.id = 'dn-think-style'
      style.textContent = THINK_CSS
      document.head.appendChild(style)
    }
    if (thinkObserver || !document.body || typeof MutationObserver !== 'function') return
    try {
      thinkObserver = new MutationObserver(onThinkMutations)
      thinkObserver.observe(document.body, {
        childList: true, subtree: true, characterData: true,
        attributes: true, attributeFilter: THINK_ATTRS,
      })
      patchThinkTree(document.body, true)
    } catch (err) {
      console.warn('[dania] thinking copy skipped', err)
      thinkObserver = null
    }
  }

  function applyTheme(on) {
    const el = document.documentElement
    const body = document.body
    if (!on) {
      applyThinkCopy(false)
      if (themeOriginals) {
        const restore = (target, saved) => {
          if (!target) return
          for (const name of TOKEN_NAMES) {
            // 只还原「当前值仍是我们写的」那些 token，宿主后写的值不动
            const cur = target.style.getPropertyValue(name)
            if (cur && !OUR_TOKEN_VALUES.has(cur)) continue
            const prev = saved.get(name)
            if (prev == null || prev === '') target.style.removeProperty(name)
            else target.style.setProperty(name, prev)
          }
        }
        restore(el, themeOriginals.html)
        restore(body, themeOriginals.body)
      }
      el.classList.remove('dn-theme')
      el.classList.remove('dn-light')
      themeApplied = false
      applyWallpaper(false)
      return
    }
    if (!themeOriginals) {
      themeOriginals = { html: new Map(), body: new Map() }
      for (const name of TOKEN_NAMES) {
        themeOriginals.html.set(name, el.style.getPropertyValue(name))
        themeOriginals.body.set(name, body ? body.style.getPropertyValue(name) : '')
      }
    }
    isLight = detectLight()
    const tokens = isLight ? TOKENS_LIGHT : TOKENS_DARK
    for (const name of TOKEN_NAMES) {
      el.style.setProperty(name, tokens[name])
      if (body) body.style.setProperty(name, tokens[name])
    }
    el.classList.add('dn-theme')
    el.classList.toggle('dn-light', isLight)
    themeApplied = true
    applyWallpaper(prefs.wallpaper === true)
    applyThinkCopy(true)
  }

  // [本地修改] 壁纸可选：内置图片 CG（取自 BOOT_CGS 里的图片项）或用户选的本地图片
  const WALL_CUSTOM_RE = /^custom-\d{6,16}\.(?:jpe?g|png|webp|gif)$/i
  function wallChoices() {
    const list = BOOT_CGS.filter((cg) => cg.type !== 'video').map((cg) => ({ file: cg.file, name: cg.name }))
    const custom = String(prefs.wallpaperCustom || '')
    if (WALL_CUSTOM_RE.test(custom)) list.push({ file: custom, name: '自定义图片' })
    return list
  }
  function currentWall() {
    const list = wallChoices()
    return list.find((c) => c.file === prefs.wallpaperFile) || list[0]
  }
  function wallUrl() {
    const cur = currentWall()
    if (WALL_CUSTOM_RE.test(cur.file)) return BASE + '/api/wallpaper/custom?f=' + encodeURIComponent(cur.file)
    return BASE + '/asset/' + encodeURIComponent(cur.file)
  }

  // [本地修改] 运行时找出「铺满大块区域、且有不透明背景」的 DSH 容器，把它们的背景清掉，
  // 让最底层的壁纸透出来。只处理面积够大的层（≥ 视口 20%），所以消息里的图片、代码块、
  // 输入框、菜单、弹窗这些小块内容不受影响。DSH 换页面时会重新扫描。
  let wallClearTimer = 0
  let wallClearObserver = null
  function isOpaqueBg(cs) {
    if (cs.backgroundImage && cs.backgroundImage !== 'none') return true
    const m = /rgba?\(([^)]+)\)/.exec(cs.backgroundColor || '')
    if (!m) return false
    const parts = m[1].split(/[ ,/]+/).filter(Boolean)
    const a = parts.length >= 4 ? parseFloat(parts[3]) : 1
    return a > 0.05
  }
  function scanWallLayers() {
    const vw = window.innerWidth, vh = window.innerHeight
    const minArea = vw * vh * 0.2
    const seen = new Set()
    const xs = [0.12, 0.35, 0.55, 0.75, 0.9], ys = [0.2, 0.45, 0.7, 0.88]
    for (const fx of xs) for (const fy of ys) {
      for (const node of document.elementsFromPoint(vw * fx, vh * fy)) {
        if (seen.has(node) || node === document.documentElement || node === document.body) continue
        seen.add(node)
        if (node.closest('[id^="dn-"],[role="dialog"],[role="menu"],[popover],dialog,img,video,canvas,pre')) continue
        const r = node.getBoundingClientRect()
        if (r.width * r.height < minArea) continue
        if (node.hasAttribute('data-dn-wall-clear')) continue
        if (isOpaqueBg(getComputedStyle(node))) node.setAttribute('data-dn-wall-clear', '')
      }
    }
  }
  // 用 data 属性而不是 class 做标记：React 重新渲染时会整体重写 className，把我们加的 class 冲掉，
  // 壁纸就会时有时无；它不会碰自己不认识的 data 属性，所以标记能一直保留。
  // 被 React 整个替换掉的新节点由 MutationObserver 发现，下一帧内重新扫描。
  let wallClearLast = 0
  function startWallClear() {
    if (wallClearObserver) return
    const run = () => {
      if (wallClearTimer) return
      const wait = Math.max(0, 120 - (Date.now() - wallClearLast))
      wallClearTimer = setTimeout(() => {
        requestAnimationFrame(() => {
          wallClearTimer = 0
          wallClearLast = Date.now()
          try { scanWallLayers() } catch {}
        })
      }, wait)
    }
    // 忽略插件自己（小人、气泡、开机 CG 等 dn- 元素）的频繁动画改动
    const own = (n) => {
      const e = n && (n.nodeType === 1 ? n : n.parentElement)
      return !!(e && e.closest && e.closest('[id^="dn-"]'))
    }
    wallClearObserver = new MutationObserver((records) => {
      for (const r of records) { if (!own(r.target)) { run(); return } }
    })
    wallClearObserver.observe(document.body, {
      childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'hidden'],
    })
    window.addEventListener('resize', run)
    // 兜底：每 3 秒再扫一次，防止漏掉没有触发 DOM 变化的样式切换（比如主题深浅色切换）
    wallClearObserver._interval = setInterval(run, 3000)
    run()
  }
  function stopWallClear() {
    if (wallClearObserver) {
      clearInterval(wallClearObserver._interval)
      wallClearObserver.disconnect()
      wallClearObserver = null
    }
    clearTimeout(wallClearTimer)
    wallClearTimer = 0
    for (const n of document.querySelectorAll('[data-dn-wall-clear]')) n.removeAttribute('data-dn-wall-clear')
  }

  function setWallTokens(table) {
    const el = document.documentElement
    for (const name of Object.keys(WALL_TOKENS_DARK)) {
      el.style.setProperty(name, table[name])
      if (document.body) document.body.style.setProperty(name, table[name])
    }
  }

  function applyWallpaper(on) {
    const el = document.documentElement
    if (!on || !themeApplied) {
      el.classList.remove('dn-wall')
      if (wallStyle) { wallStyle.remove(); wallStyle = null }
      stopWallClear()
      // 主题仍开着时，把半透明的画布/侧栏恢复成不透明的主题色
      if (themeApplied) setWallTokens(isLight ? TOKENS_LIGHT : TOKENS_DARK)
      return
    }
    // [本地修改] 不再扫描透明化底层容器（改用半透明 token）；保留 stopWallClear 清理旧标记
    stopWallClear()
    const url = wallUrl()
    if (wallStyle && wallStyle.dataset.url !== url) { wallStyle.remove(); wallStyle = null }
    if (!wallStyle) {
      wallStyle = document.createElement('style')
      wallStyle.id = 'dn-wall-style'
      wallStyle.dataset.url = url
      wallStyle.textContent = [
        // [本地修改] 参考 dsh-aemeath-theme：壁纸画在最底层（html 背景），不再叠在界面最上层。
        // 界面的底层画布和侧栏改成半透明 token（见 WALL_TOKENS_*），壁纸从下面透出来；
        // 会话里的图片、代码块、菜单、弹窗都在壁纸上面，不会被遮挡，也不会被混合模式染色。
        'html.dn-wall{background-color:#050810;background-image:',
        // 唯一的一层遮罩：控制壁纸亮度和文字可读性，数值越大壁纸越暗
        'linear-gradient(180deg,rgba(6,7,18,.58) 0%,rgba(6,7,18,.46) 42%,rgba(6,7,18,.66) 100%),',
        'url("' + url + '");',
        'background-position:center 32%;background-size:cover;background-attachment:fixed;background-repeat:no-repeat}',
        'html.dn-wall body{background-color:transparent!important}',
        'html.dn-wall.dn-light{background-color:#f4f1fb;background-image:',
        'linear-gradient(180deg,rgba(246,244,252,.72) 0%,rgba(246,244,252,.62) 46%,rgba(246,244,252,.78) 100%),',
        'url("' + url + '")}',
      ].join('')
      document.head.appendChild(wallStyle)
    }
    el.classList.add('dn-wall')
    setWallTokens(isLight ? WALL_TOKENS_LIGHT : WALL_TOKENS_DARK)
  }

  function applyFavicon(on) {
    try {
      let link = document.querySelector('link[rel~="icon"]')
      if (!link) {
        link = document.createElement('link')
        link.rel = 'icon'
        document.head.appendChild(link)
      }
      if (on) {
        if (!link.dataset.mnPrev) link.dataset.mnPrev = link.getAttribute('href') || ''
        link.setAttribute('href', BASE + '/asset/icon.png')
        faviconChanged = true
      } else if (faviconChanged) {
        const prev = link.dataset.mnPrev || ''
        if (prev) link.setAttribute('href', prev)
      }
    } catch {}
  }

  // -------------------------------------------------------------------------
  // 开机 CG
  // -------------------------------------------------------------------------
  const BOOT_CSS = [
    '#dn-boot{background:radial-gradient(120% 90% at 72% 38%,#17233f 0%,#0a1122 48%,#04060d 100%)}',
    '#dn-boot .dn-cg{position:absolute;inset:0;overflow:hidden}',
    '#dn-boot .dn-cg-media{position:absolute;inset:0;opacity:1;animation:dn-breathe 7.5s ease-in-out infinite}',
    '#dn-boot .dn-cg-media.video{animation:none}',
    '#dn-boot .dn-cg-video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0;',
    'animation:dn-videofade 1.2s ease .15s forwards}',
    '@keyframes dn-videofade{to{opacity:1}}',
    '@keyframes dn-breathe{0%,100%{transform:translateY(0) scale(1)}50%{transform:translateY(-.55%) scale(1.012)}}',
    '#dn-boot .dn-cg-img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:62% 46%;',
    'transform:scale(1.08);opacity:0;',
    'animation:dn-ken 18s cubic-bezier(.16,.6,.2,1) forwards,dn-colorfade 1.2s cubic-bezier(.3,.7,.2,1) 1.4s forwards}',
    '@keyframes dn-ken{to{transform:scale(1.015)}}',
    '@keyframes dn-colorfade{to{opacity:1}}',
    '#dn-boot .dn-cg-lines{position:absolute;inset:0;pointer-events:none;z-index:2;filter:drop-shadow(0 0 3px rgba(199,155,255,.5)) drop-shadow(0 0 6px rgba(255,143,190,.25));',
    'animation:dn-breathe 7.5s ease-in-out infinite,dn-linesfade .6s ease 1.4s forwards}',
    // 线稿图只当遮罩用：笔触形状来自 -sN.webp，颜色改成粉→蓝紫渐变
    '#dn-boot .dn-cg-stroke{position:absolute;inset:0;width:100%;height:100%;opacity:0;transform:scale(1.08);',
    'background:linear-gradient(120deg,#ff8fbe 0%,#d39bff 48%,#8f8cff 100%);-webkit-mask-size:cover;mask-size:cover;-webkit-mask-repeat:no-repeat;mask-repeat:no-repeat;',
    'filter:blur(2.5px) brightness(1.3);animation:dn-stroke .42s ease forwards}',
    '@keyframes dn-stroke{to{opacity:1;filter:blur(0) brightness(1.12)}}',
    '@keyframes dn-linesfade{to{opacity:0}}',
    '#dn-boot .dn-cg-corner{position:absolute;inset:0;z-index:2;pointer-events:none;',
    'background:radial-gradient(88% 74% at 0% 0%,rgba(4,6,13,.99) 0%,rgba(4,6,13,.9) 36%,rgba(4,6,13,0) 80%)}',
    '#dn-boot .dn-cg-veil{position:absolute;inset:0;background:',
    'linear-gradient(90deg,rgba(4,6,13,.86) 0%,rgba(4,6,13,.72) 20%,rgba(4,6,13,.54) 40%,rgba(4,6,13,.18) 63%,rgba(4,6,13,.4) 100%),',
    'linear-gradient(0deg,rgba(4,6,13,.72) 0%,rgba(4,6,13,0) 34%),',
    'radial-gradient(120% 100% at 78% 26%,rgba(4,6,13,0) 38%,rgba(4,6,13,.45) 100%)}',
    '#dn-boot .dn-cg-vignette{position:absolute;inset:0;box-shadow:inset 0 0 22vw 8vw rgba(2,4,10,.85)}',
    '#dn-boot .dn-cg-stars{position:absolute;inset:0;width:100%;height:100%;opacity:.9}',
    '#dn-boot .dn-cg-hud{position:absolute;inset:0;display:flex;align-items:center;padding:clamp(30px,5.2vw,124px);z-index:3}',
    '#dn-boot .dn-cg-left{max-width:min(780px,64vw);transform:translateY(-2vh)}',
    '#dn-boot .dn-cg.hud-right .dn-cg-hud{justify-content:flex-end}',
    // 文字在右侧时，压暗也改到右侧，人物所在的左侧保持明亮
    '#dn-boot .dn-cg.hud-right .dn-cg-veil{background:linear-gradient(270deg,rgba(4,6,13,.86) 0%,rgba(4,6,13,.72) 20%,rgba(4,6,13,.5) 40%,rgba(4,6,13,.12) 63%,rgba(4,6,13,.3) 100%),linear-gradient(0deg,rgba(4,6,13,.72) 0%,rgba(4,6,13,0) 34%)}',
    '#dn-boot .dn-cg.hud-right .dn-cg-left{text-align:right}',
    '#dn-boot .dn-cg.hud-right .dn-cg-kicker{flex-direction:row-reverse}',
    '#dn-boot .dn-cg.hud-right .dn-cg-title{justify-content:flex-end}',
    '#dn-boot .dn-cg.hud-right .dn-cg-rule{margin-left:auto}',
    '#dn-boot .dn-cg.hud-right .dn-cg-progress{margin-left:auto}',
    '#dn-boot .dn-cg-kicker{display:flex;align-items:center;gap:clamp(10px,.8vw,15px);font-size:clamp(12px,.95vw,17px);',
    'letter-spacing:.34em;color:#9fb0cf;opacity:0;animation:dn-fade .8s ease .85s forwards}',
    '#dn-boot .dn-cg-kicker span{display:block;width:clamp(36px,3vw,56px);height:1px;background:linear-gradient(90deg,#ff8fbe,#9d8cff 60%,transparent)}',
    '#dn-boot .dn-cg-title{display:flex;gap:.06em;margin-top:clamp(18px,2.4vh,32px);font-size:clamp(64px,9.4vw,158px);',
    'font-weight:500;line-height:1;letter-spacing:.06em;',
    'background:linear-gradient(180deg,#ffffff 0%,#d7e4ff 52%,#8ba6d8 100%);-webkit-background-clip:text;',
    'background-clip:text;color:transparent;text-shadow:0 0 60px rgba(140,175,255,.18)}',
    '#dn-boot .dn-cg-title b{display:inline-block;font-weight:inherit;opacity:0;',
    'animation:dn-rise 1s cubic-bezier(.16,.72,.24,1) forwards}',
    '#dn-boot .dn-cg-title b:nth-child(1){animation-delay:.92s}',
    '#dn-boot .dn-cg-title b:nth-child(2){animation-delay:1.04s}',
    '#dn-boot .dn-cg-title b:nth-child(3){animation-delay:1.16s}',
    '@keyframes dn-rise{from{opacity:0;transform:translateY(.34em);filter:blur(6px)}to{opacity:1;transform:none;filter:blur(0)}}',
    '#dn-boot .dn-cg-en{margin-top:clamp(10px,1.3vh,18px);font-family:Georgia,"Times New Roman",serif;font-size:clamp(12px,1.3vw,21px);',
    'letter-spacing:.62em;background:linear-gradient(90deg,#ffa3cc,#c6a4ff 55%,#9d9cff);-webkit-background-clip:text;background-clip:text;color:transparent;opacity:0;animation:dn-fade .9s ease 1.3s forwards}',
    '#dn-boot .dn-cg-rule{width:clamp(96px,7.4vw,152px);height:1px;margin:clamp(22px,3.2vh,42px) 0 clamp(16px,2.4vh,32px);',
    'background:linear-gradient(90deg,#ff8fbe,#9d8cff 60%,rgba(157,140,255,0));transform:scaleX(0);transform-origin:left;',
    'animation:dn-grow .9s cubic-bezier(.2,.8,.2,1) 1.45s forwards}',
    '@keyframes dn-grow{to{transform:scaleX(1)}}',
    '#dn-boot .dn-cg-sub{font-size:clamp(16px,1.25vw,25px);letter-spacing:.22em;color:#cdd9f0;opacity:0;animation:dn-fade .9s ease 1.6s forwards}',
    '#dn-boot .dn-cg-name{margin-top:10px;font-size:clamp(12px,.95vw,18px);letter-spacing:.32em;background:linear-gradient(90deg,#ffa3cc,#c6a4ff 55%,#9d9cff);-webkit-background-clip:text;background-clip:text;color:transparent;',
    'opacity:0;animation:dn-fade .9s ease 1.7s forwards}',
    '#dn-boot .dn-cg-quote{margin-top:clamp(12px,1.7vh,22px);max-width:30em;font-size:clamp(17px,1.35vw,27px);line-height:1.9;color:#9fb0cf;',
    'opacity:0;animation:dn-fade .9s ease 1.75s forwards}',
    '#dn-boot .dn-cg-progress{margin-top:clamp(20px,3.4vh,42px);width:min(460px,48vw);height:clamp(7px,.55vw,12px);border-radius:6px;',
    'position:relative;background:rgba(159,188,255,.16);overflow:hidden;opacity:0;animation:dn-fade .8s ease 1.95s forwards;',
    'box-shadow:inset 0 1px 2px rgba(0,0,0,.45)}',
    '#dn-boot .dn-cg-progress i{display:block;width:2%;height:100%;border-radius:6px;',
    'background:linear-gradient(90deg,#ff8fbe,#d39bff 55%,#8f8cff);',
    'box-shadow:0 0 14px rgba(211,155,255,.55),inset 0 1px 0 rgba(255,255,255,.35)}',
    '#dn-boot .dn-cg-hint{margin-top:clamp(12px,1.7vh,22px);font-size:clamp(12px,.9vw,17px);letter-spacing:.2em;color:rgba(159,176,207,.62);',
    'opacity:0;animation:dn-fade .8s ease 2.1s forwards}',
    '#dn-boot .dn-cg-foot{position:absolute;right:clamp(18px,3vw,52px);bottom:clamp(16px,2.4vw,34px);z-index:3;',
    'font-size:clamp(14px,.95vw,19px);letter-spacing:.16em;color:rgba(207,224,255,.74);text-shadow:0 1px 10px rgba(0,0,0,.6)}',
    '#dn-boot .dn-cg-foot b{color:#ffb3d4;font-weight:600;letter-spacing:.18em;font-size:clamp(15px,1.05vw,21px)}',
    '@keyframes dn-fade{to{opacity:1}}',
    '#dn-boot.dn-out{opacity:0}',
    '@media (max-width:760px){#dn-boot .dn-cg-img{object-position:66% 46%;-webkit-mask-position:66% 46%;mask-position:66% 46%}',
    '#dn-boot .dn-cg-veil{background:linear-gradient(180deg,rgba(4,6,13,.55) 0%,rgba(4,6,13,.72) 42%,rgba(4,6,13,.97) 78%)}',
    '#dn-boot .dn-cg-left{max-width:90vw}}',
    '@media (prefers-reduced-motion:reduce){#dn-boot .dn-cg-img{animation:none;transform:none;',
    '-webkit-mask-size:250% 250%;mask-size:250% 250%;filter:none}',
    '#dn-boot .dn-cg-stars,#dn-boot .dn-cg-progress::after{display:none}}',
  ].join('')

  function bootOverlayHTML(quoteText, cg) {
    const shot = cg || BOOT_CGS[0]
    return [
      '<div class="dn-cg' + (shot.side === 'right' ? ' hud-right' : '') + '">',
      shot.type === 'video'
        ? '<div class="dn-cg-media video"><video class="dn-cg-video" autoplay muted playsinline preload="auto" style="object-position:' + shot.pos + '">' +
          '<source src="' + BASE + '/asset/' + shot.file.replace(/\.mp4$/i, '.webm') + '" type="video/webm">' +
          '<source src="' + BASE + '/asset/' + shot.file + '" type="video/mp4">' +
          '</video></div>'
        : '<div class="dn-cg-media"><img class="dn-cg-img" alt="" src="' + BASE + '/asset/' + shot.file + '" style="object-position:' + shot.pos + '"></div>',
      '<div class="dn-cg-vignette"></div>',
      '<canvas class="dn-cg-stars"></canvas>',
      '<div class="dn-cg-veil"></div>',
      shot.corner === 'left' ? '<div class="dn-cg-corner"></div>' : '',
      shot.strokes ? '<div class="dn-cg-lines">' + Array.from({ length: 8 }, (_, k) => '<i class="dn-cg-stroke" style="-webkit-mask-image:url(' + BASE + '/asset/' + shot.strokes + '-s' + k + '.webp);mask-image:url(' + BASE + '/asset/' + shot.strokes + '-s' + k + '.webp);-webkit-mask-position:' + shot.pos + ';mask-position:' + shot.pos + ';animation-delay:' + (0.08 + k * 0.13).toFixed(2) + 's"></i>').join('') + '</div>' : '',
      '<div class="dn-cg-hud"><div class="dn-cg-left">',
      '<div class="dn-cg-kicker"><span></span>RESONATOR · 星炬学院</div>',
      '<div class="dn-cg-title"><b>达</b><b>妮</b><b>娅</b></div>',
      '<div class="dn-cg-en">D A N I A</div>',
      '<div class="dn-cg-rule"></div>',
      '<div class="dn-cg-sub">虚质科学部 · 予明日以谎言</div>',
      '<div class="dn-cg-name">— ' + esc(shot.name) + ' —</div>',
      '<div class="dn-cg-quote">「' + esc(quoteText || BOOT_VOICE.text) + '」</div>',
      '<div class="dn-cg-progress"><i></i></div>',
      '<div class="dn-cg-hint">加载中 · 点击任意处跳过</div>',
      '</div></div>',
      '<div class="dn-cg-foot"><span>同人主题 · 素材 © KURO GAMES</span></div>',
      '</div>',
    ].join('')
  }

  function appMounted() {
    try {
      for (const id of ['root', 'app']) {
        const el = document.getElementById(id)
        if (el && el.childElementCount > 0) return true
      }
      let count = 0
      for (const el of document.body.children) {
        if (el.id && el.id.indexOf('dn-') === 0) continue
        if (el.tagName === 'SCRIPT' || el.tagName === 'STYLE') continue
        count += 1
      }
      return count >= 2 && document.readyState === 'complete'
    } catch { return true }
  }

  function startStars(canvas) {
    if (!canvas) return () => {}
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return () => {}
    const ctx2d = canvas.getContext('2d')
    if (!ctx2d) return () => {}
    let raf = 0
    let stars = []
    let w = 0
    let h = 0
    const dpr = Math.min(window.devicePixelRatio || 1, 2)

    function resize() {
      w = canvas.clientWidth || window.innerWidth
      h = canvas.clientHeight || window.innerHeight
      canvas.width = Math.max(1, Math.floor(w * dpr))
      canvas.height = Math.max(1, Math.floor(h * dpr))
      ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0)
      const count = Math.min(140, Math.max(40, Math.round((w * h) / 22000)))
      stars = []
      for (let i = 0; i < count; i++) {
        stars.push({
          x: Math.random() * w,
          y: Math.random() * h,
          r: Math.random() * 1.3 + 0.25,
          a: Math.random() * 0.6 + 0.15,
          vx: -(Math.random() * 0.16 + 0.03),
          vy: (Math.random() - 0.5) * 0.05,
          p: Math.random() * Math.PI * 2,
          s: Math.random() * 0.9 + 0.3,
        })
      }
    }

    function frame(t) {
      ctx2d.clearRect(0, 0, w, h)
      for (const star of stars) {
        star.x += star.vx
        star.y += star.vy
        if (star.x < -4) { star.x = w + 4; star.y = Math.random() * h }
        if (star.y < -4) star.y = h + 4
        if (star.y > h + 4) star.y = -4
        const tw = 0.55 + 0.45 * Math.sin(t * 0.0015 * star.s + star.p)
        ctx2d.beginPath()
        ctx2d.arc(star.x, star.y, star.r, 0, Math.PI * 2)
        ctx2d.fillStyle = 'rgba(214,228,255,' + (star.a * tw).toFixed(3) + ')'
        ctx2d.fill()
      }
      raf = requestAnimationFrame(frame)
    }

    resize()
    window.addEventListener('resize', resize)
    raf = requestAnimationFrame(frame)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', resize)
    }
  }

  function revealApp(hard) {
    try { window.__DN_READY__ = true } catch {}
    document.documentElement.removeAttribute('data-dn-boot')
    const seed = document.getElementById('dn-boot-style')
    if (seed) seed.remove()
    const overlay = document.getElementById('dn-boot')
    if (overlay) {
      if (hard) { try { overlay.remove() } catch {} }
      else {
        overlay.style.pointerEvents = 'none'
        overlay.style.opacity = '0'
        setTimeout(() => { try { overlay.remove() } catch {} }, 700)
      }
    }
  }

  function runBoot(onDone) {
    const overlay = document.getElementById('dn-boot')
    if (!overlay || !prefs.boot) {
      revealApp(true)
      onDone()
      return
    }
    // [本地修改] 不再请求 HTML5 全屏：原代码进入全屏后从不退出，窗口会一直无边框铺满屏幕
    // enterBootFullscreen()
    exitBootFullscreen()

    let style = document.createElement('style')
    style.id = 'dn-cg-style'
    style.textContent = BOOT_CSS
    document.head.appendChild(style)

    const t0 = performance.now()
    let finished = false
    let prog = null
    let img = null
    let stopStars = () => {}
    const bootLine = pick(BOOT_LINES)
    const bootCg = pick(bootCgPool())
    const bootMs = Math.min(10000, Math.max(6000, Math.round(bootLine.dur * 1000) + 2800))

    // [本地修改] 不再在开场 CG 时最大化并置顶 DSH 窗口，保持用户原来的窗口大小

    function build() {
      overlay.innerHTML = bootOverlayHTML(bootLine.text, bootCg)
      stopStars = startStars(overlay.querySelector('.dn-cg-stars'))
      prog = overlay.querySelector('.dn-cg-progress i')
      img = overlay.querySelector('.dn-cg-img')
      requestAnimationFrame(() => {
        overlay.classList.add('dn-on')
        if (prog) {
          prog.style.transition = 'width ' + bootMs + 'ms linear'
          requestAnimationFrame(() => { prog.style.width = '100%' })
        }
      })
      if (img) {
        if (img.complete && img.naturalWidth) overlay.classList.add('dn-on')
        img.addEventListener('error', () => { try { img.style.display = 'none' } catch {} })
      }
      // 视频 CG 的定格点（可选）：播到 stopAt 秒就暂停并停在这一帧。
      // 群星回响 / 星海长眠 已直接把视频裁到定格帧，视频播完就是那一帧，不需要这里再回拉。
      const vid = overlay.querySelector('.dn-cg-video')
      if (vid && bootCg.stopAt) {
        const stopAt = Number(bootCg.stopAt) || 0
        let holdLogged = false
        const holdFrame = () => {
          try {
            vid.pause()
            if (vid.currentTime > stopAt + 0.001) vid.currentTime = stopAt
            if (!holdLogged) {
              holdLogged = true
              console.info('[dania] boot video hold at ' + stopAt + 's (' + bootCg.name + ')')
            }
          } catch {}
        }
        vid.addEventListener('timeupdate', () => {
          if (vid.currentTime >= stopAt) holdFrame()
        }, { passive: true })
        vid.addEventListener('ended', holdFrame)
      }
      setTimeout(() => playBootVoice(bootLine.file), 800)
    }

    const seed = overlay.querySelector('.dn-seed')
    if (seed) {
      seed.style.opacity = '0'
      seed.style.transform = 'translateY(-8px)'
      setTimeout(build, 170)
    } else {
      build()
    }

    const onKey = (e) => {
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') skip()
    }

    function finishBoot(instant) {
      if (finished) return
      finished = true
      window.removeEventListener('keydown', onKey)
      overlay.removeEventListener('pointerdown', skip)
      try { window.__DN_READY__ = true } catch {}
      document.documentElement.removeAttribute('data-dn-boot')
      const seed = document.getElementById('dn-boot-style')
      if (seed) seed.remove()
      stopStars()
      if (prog) { prog.style.transition = 'width .3s ease'; prog.style.width = '100%' }
      const delay = instant ? 0 : 260
      setTimeout(() => {
        overlay.classList.add('dn-out')
        overlay.style.pointerEvents = 'none'
        fadeOutAudio(bootAudio, 420)
        setTimeout(() => {
          try { overlay.remove() } catch {}
          if (style) { style.remove(); style = null }
          onDone()
        }, instant ? 0 : 720)
      }, delay)
    }

    const skip = () => { if (performance.now() - t0 > 500) finishBoot(false) }
    overlay.addEventListener('pointerdown', skip, { passive: true })
    window.addEventListener('keydown', onKey)

    let ticks = 0
    const minMs = voiceOn() ? bootMs : 5200
    const timer = setInterval(() => {
      ticks += 1
      const elapsed = performance.now() - t0
      if (elapsed > minMs && (appMounted() || ticks > 46)) {
        clearInterval(timer)
        finishBoot(false)
        return
      }
      if (elapsed > bootMs + 5000) {
        clearInterval(timer)
        finishBoot(false)
      }
    }, 120)
  }

  // -------------------------------------------------------------------------
  // 小人挂件
  // -------------------------------------------------------------------------
  const WIDGET_CSS = [
    ':host{all:initial}',
    '.wrap{position:fixed;z-index:2147482800;display:flex;flex-direction:column;align-items:flex-end;',
    'gap:8px;font-family:"PingFang SC","Microsoft YaHei",system-ui,sans-serif;--s:168px;',
    'transition:bottom .28s cubic-bezier(.2,.8,.2,1),left .28s ease,right .28s ease;pointer-events:none}',
    '.wrap.dragging{transition:none}',
    '.wrap.left{align-items:flex-start}',
    '.wrap>*{pointer-events:auto}',
    '.stage{position:relative;width:var(--s);height:var(--s);cursor:grab;touch-action:none;',
    'filter:drop-shadow(0 14px 30px rgba(3,6,16,.6))}',
    '.stage::after{content:"";position:absolute;left:50%;bottom:-1%;width:74%;height:9%;transform:translateX(-50%);',
    'border-radius:50%;background:radial-gradient(ellipse,rgba(2,4,10,.7) 0%,rgba(2,4,10,.25) 45%,transparent 72%);',
    'filter:blur(5px);pointer-events:none;z-index:-1}',
    '.stage:active{cursor:grabbing}',
    '.sprite{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;',
    'animation:dn-float 5.2s ease-in-out infinite;transform-origin:50% 78%;user-select:none;-webkit-user-drag:none;',
    'will-change:transform,translate;transition:translate .35s cubic-bezier(.2,.8,.2,1),filter .25s ease,scale .12s ease}',
    '@keyframes dn-float{0%,100%{transform:translateY(0) scale(1) rotate(0deg)}50%{transform:translateY(-5px) scale(1.012) rotate(.5deg)}}',
    '@keyframes dn-sprite-pop{0%{scale:.965;filter:blur(1.4px) brightness(1.06)}55%{scale:1.028;filter:blur(0)}100%{scale:1}}',
    '.sprite.swap{animation:dn-float 5.2s ease-in-out infinite,dn-sprite-pop .32s ease}',
    '.stage.talking .halo{opacity:1;filter:blur(10px)}',
    '.stage.press .sprite{scale:.98}',
    '.stage:hover .sprite{filter:brightness(1.03)}',
    '.sparks{position:absolute;inset:0;pointer-events:none;z-index:1}',
    '.sparks i{position:absolute;width:4px;height:4px;border-radius:50%;background:#ffd6e8;',
    'box-shadow:0 0 8px rgba(255,170,210,.9);opacity:0;animation:dn-spark 5.2s ease-in-out infinite}',
    '.sparks i:nth-child(1){left:12%;top:26%;animation-delay:.2s}',
    '.sparks i:nth-child(2){left:82%;top:18%;animation-delay:1.4s}',
    '.sparks i:nth-child(3){left:70%;top:70%;animation-delay:2.6s}',
    '.sparks i:nth-child(4){left:22%;top:64%;animation-delay:3.4s}',
    '.sparks i:nth-child(5){left:50%;top:10%;animation-delay:4.2s}',
    '@keyframes dn-spark{0%,100%{opacity:0;transform:scale(.4)}35%{opacity:1;transform:scale(1)}60%{opacity:0;transform:scale(.7)}}',
    '.halo{position:absolute;left:50%;top:54%;width:120%;height:120%;transform:translate(-50%,-50%);',
    'background:radial-gradient(circle at 50% 48%,rgba(159,188,255,.26) 0%,rgba(255,143,190,.13) 40%,transparent 66%),',
    'radial-gradient(circle at 72% 26%,rgba(183,156,255,.18) 0%,transparent 54%);',
    'filter:blur(7px);pointer-events:none;animation:dn-halo 6s ease-in-out infinite}',
    '@keyframes dn-halo{0%,100%{opacity:.7;transform:translate(-50%,-50%) scale(1)}50%{opacity:1;transform:translate(-50%,-50%) scale(1.05)}}',
    '.ring{position:absolute;left:50%;top:52%;width:104%;height:104%;transform:translate(-50%,-50%);',
    'border-radius:50%;border:1px solid rgba(255,143,190,.16);',
    'box-shadow:inset 0 0 26px rgba(140,175,255,.12);pointer-events:none}',
    '.ring::after{content:"";position:absolute;inset:-9px;border-radius:50%;border:1px dashed rgba(159,188,255,.14);',
    'animation:dn-spin 26s linear infinite}',
    '@keyframes dn-spin{to{transform:rotate(360deg)}}',
    '.chip{display:flex;align-items:center;gap:7px;padding:5px 11px;border-radius:999px;',
    'background:linear-gradient(180deg,rgba(21,31,56,.94),rgba(8,12,24,.94));',
    'border:1px solid rgba(255,143,190,.26);color:#cfe0ff;font-size:11px;',
    'letter-spacing:.06em;backdrop-filter:blur(8px);white-space:nowrap;',
    'box-shadow:0 8px 20px rgba(0,0,0,.42),inset 0 1px 0 rgba(255,255,255,.06)}',
    '.chip .dot{width:5px;height:5px;border-radius:50%;background:#7fe0b0;box-shadow:0 0 8px currentColor}',
    '.chip[data-mode="run"] .dot{background:#ff8fbe;animation:dn-blink 1.1s ease-in-out infinite}',
    '.chip[data-mode="wait"] .dot{background:#ffb3a7;animation:dn-blink .8s ease-in-out infinite}',
    '@keyframes dn-blink{50%{opacity:.25}}',
    '.bubble{position:relative;display:flex;gap:9px;align-items:flex-start;max-width:268px;padding:12px 14px;border-radius:14px;',
    'background:linear-gradient(160deg,rgba(25,36,66,.98),rgba(9,14,28,.98));',
    'border:1px solid rgba(255,143,190,.42);color:#e9eefc;font-size:12.5px;line-height:1.75;',
    'box-shadow:0 18px 42px rgba(0,0,0,.55),inset 0 1px 0 rgba(255,255,255,.07);',
    'opacity:0;transform:translateY(8px) scale(.98);transform-origin:80% 100%;',
    'transition:opacity .22s ease,transform .28s cubic-bezier(.2,.9,.25,1);pointer-events:none}',
    '.bubble.on{opacity:1;transform:none}',
    '.bubble .avatar{display:none;width:30px;height:30px;border-radius:50%;flex:none;object-fit:cover;',
    'border:1px solid rgba(255,143,190,.55);background:#0a1022;box-shadow:0 4px 12px rgba(0,0,0,.45);margin-top:1px}',
    '.bubble .bcontent{min-width:0;flex:1}',
    '.bubble .meta{margin-top:8px;padding-top:7px;border-top:1px solid rgba(159,188,255,.14);',
    'font-size:10.5px;line-height:1.6;letter-spacing:.04em;color:#9fb0cf;white-space:pre-line}',
    '.bubble .text{max-height:190px;overflow-y:auto;overscroll-behavior:contain;pointer-events:auto;user-select:text}',
    '.bubble .tail{position:absolute;right:26px;bottom:-5px;width:9px;height:9px;transform:rotate(45deg);',
    'background:#0a1022;border-right:1px solid rgba(255,143,190,.34);border-bottom:1px solid rgba(255,143,190,.34)}',
    '.wrap.left .bubble .tail{right:auto;left:26px}',
    // 面板展开时气泡改为悬浮定位（由 JS 贴到面板上方/屏幕顶部），避免被面板挡住
    '.wrap.panel-open .bubble{position:fixed;z-index:5}',
    '.wrap.panel-open .bubble .avatar{display:block}',
    '.wrap.panel-open .bubble .tail{display:none}',
    '.more{position:absolute;right:-2px;top:2px;width:22px;height:22px;border-radius:50%;border:1px solid rgba(159,188,255,.24);',
    'background:rgba(10,16,32,.7);color:#ffd2e5;font-size:13px;line-height:1;cursor:pointer;opacity:0;',
    'transition:opacity .18s ease,background .18s ease;display:flex;align-items:center;justify-content:center;',
    'backdrop-filter:blur(6px);padding:0}',
    '.stage:hover .more,.more:focus-visible,.more.hint{opacity:1}',
    '.more:hover{background:rgba(255,143,190,.2)}',
    '.menu{position:absolute;right:0;bottom:calc(var(--s) + 54px);width:258px;padding:8px;border-radius:12px;',
    'max-height:min(78vh,520px);overflow-y:auto;overflow-x:hidden;',
    // 控制面板背景：达妮娅立绘，上面压一层深色渐变保证文字清楚；背景固定在面板上，不随列表滚动
    'background:linear-gradient(160deg,rgba(18,22,46,.80),rgba(8,10,24,.88)),url(' + BASE + '/asset/panel-bg.webp) center 18%/cover no-repeat,#0a0d1c;',
    'border:1px solid rgba(150,180,240,.22);',
    'box-shadow:0 18px 44px rgba(0,0,0,.6);color:#ffe3ef;font-size:12px;opacity:0;transform:translateY(6px);',
    'transition:opacity .16s ease,transform .2s ease;pointer-events:none}',
    '.wrap.left .menu{right:auto;left:0}',
    // 隐藏面板滚动条（仍可用滚轮 / 触控板滚动）
    '.wrap ::-webkit-scrollbar{width:0;height:0;display:none}',
    '.wrap *{scrollbar-width:none}',
    '.menu.on{opacity:1;transform:none;pointer-events:auto}',
    '.menu .head{display:flex;align-items:center;gap:9px;padding:5px 7px 9px;border-bottom:1px solid rgba(150,180,240,.14);margin-bottom:6px}',
    '.menu .mavatar{width:30px;height:30px;border-radius:50%;object-fit:cover;flex:none;',
    'background:rgba(255,143,190,.1);border:1px solid rgba(255,143,190,.42);box-shadow:0 0 12px rgba(255,143,190,.25)}',
    '.menu .hcol{min-width:0}',
    '.menu .head b{display:block;font-size:12px;letter-spacing:.14em;color:#ffb3d4;font-weight:600}',
    '.menu .head b .mv{font-style:normal;font-size:9.5px;letter-spacing:.04em;color:#d99bbb;margin-left:3px}',
    '.menu .head span{display:block;margin-top:3px;font-size:10px;color:#bf89a5;letter-spacing:.04em;',
    'white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.row{box-sizing:border-box;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 10px;border-radius:8px;',
    'cursor:pointer;border:0;background:transparent;color:inherit;font:inherit;width:100%;text-align:left}',
    '.row:hover{background:rgba(159,188,255,.09)}',
    '.row .val{font-size:10.5px;color:#d99bbb}',
    '.row[data-on="1"] .val{color:#ff8fbe}',
    '.row .val.sw{width:28px;height:15px;border-radius:8px;background:rgba(150,180,240,.18);position:relative;flex:none;',
    'font-size:0;transition:background .18s ease}',
    '.row .val.sw::after{content:"";position:absolute;top:2px;left:2px;width:11px;height:11px;border-radius:50%;',
    'background:#0a1022;box-shadow:0 1px 3px rgba(0,0,0,.45);transition:transform .18s ease}',
    '.row[data-on="1"] .val.sw{background:linear-gradient(90deg,#ff8fbe,#ffc6de)}',
    '.row[data-on="1"] .val.sw::after{transform:translateX(13px)}',
    '.row.vol{gap:10px;cursor:default}',
    '.slider,.mseek,.mrow input{-webkit-appearance:none;appearance:none;outline:none;cursor:pointer;height:22px;background:transparent;border:0;padding:0;display:block}',
    '.slider{flex:1}',
    '.slider::-webkit-slider-runnable-track,.mseek::-webkit-slider-runnable-track,.mrow input::-webkit-slider-runnable-track{height:6px;border-radius:999px;',
    'background-image:linear-gradient(90deg,#ffb0d2 0%,#ff8fbe var(--fill,0%),rgba(120,150,210,.16) var(--fill,0%),rgba(120,150,210,.16) 100%);',
    'box-shadow:inset 0 1px 2px rgba(0,0,0,.55);transition:height .16s ease}',
    '.slider:hover::-webkit-slider-runnable-track,.mseek:hover::-webkit-slider-runnable-track,.mrow input:hover::-webkit-slider-runnable-track{height:8px}',
    '.slider::-webkit-slider-thumb,.mseek::-webkit-slider-thumb,.mrow input::-webkit-slider-thumb{-webkit-appearance:none;width:16px;height:16px;margin-top:-5px;border-radius:50%;border:2px solid rgba(12,18,36,.9);',
    'background:radial-gradient(circle at 35% 30%,#fff0f6,#ffc6de 55%,#f27aae 100%);',
    'box-shadow:0 0 0 3px rgba(255,143,190,.14),0 0 12px rgba(255,143,190,.5),0 2px 4px rgba(0,0,0,.5);',
    'transition:transform .16s ease,box-shadow .18s ease,margin-top .16s ease}',
    '.slider:hover::-webkit-slider-thumb,.mseek:hover::-webkit-slider-thumb,.mrow input:hover::-webkit-slider-thumb{transform:scale(1.12);margin-top:-6px}',
    '.slider:active::-webkit-slider-thumb,.mseek:active::-webkit-slider-thumb,.mrow input:active::-webkit-slider-thumb{transform:scale(.96);box-shadow:0 0 0 6px rgba(255,143,190,.12),0 0 16px rgba(255,143,190,.7)}',
    '.slider:focus-visible,.mseek:focus-visible,.mrow input:focus-visible{outline:2px solid rgba(255,143,190,.45);outline-offset:-2px}',
    '.wrap input[type=range]{-webkit-appearance:none;appearance:none}',
    '.wrap input[type=range]::-webkit-slider-runnable-track{height:6px;border-radius:999px;background:linear-gradient(90deg,#ffb0d2 0%,#ff8fbe var(--fill,0%),rgba(120,150,210,.16) var(--fill,0%),rgba(120,150,210,.16) 100%)}',
    '.wrap input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:16px;height:16px;border-radius:50%;border:2px solid rgba(12,18,36,.9);background:radial-gradient(circle at 35% 30%,#fff0f6,#ffc6de 55%,#f27aae 100%)}',
    '.pct{width:26px;text-align:right;font-size:10.5px;color:#d99bbb}',
    '.music{position:absolute;right:0;bottom:calc(var(--s) + 54px);width:304px;max-width:calc(100vw - 36px);max-height:min(72vh,540px);overflow:auto;',
    'padding:10px;border-radius:12px;background:linear-gradient(160deg,rgba(18,27,49,.99),rgba(8,12,24,.99));',
    'border:1px solid rgba(150,180,240,.22);box-shadow:0 18px 44px rgba(0,0,0,.6);color:#ffe3ef;font-size:12px;',
    'opacity:0;transform:translateY(6px);pointer-events:none;transition:opacity .16s ease,transform .2s ease;z-index:3}',
    '.wrap.left .music{right:auto;left:0}',
    '.wrap.ball .music{bottom:74px}',
    '.music.on{opacity:1;transform:none;pointer-events:auto}',
    '.mhead{display:flex;align-items:center;justify-content:space-between;padding:2px 4px 8px;',
    'border-bottom:1px solid rgba(150,180,240,.14);margin-bottom:8px}',
    '.mhead b{font-size:12px;letter-spacing:.14em;color:#ffb3d4;font-weight:600}',
    '.mx{border:0;background:transparent;color:#d99bbb;font-size:16px;line-height:1;cursor:pointer;padding:0 2px}',
    '.mnow{display:flex;align-items:center;gap:8px;padding:4px 4px 6px;color:#e8aac8;font-size:11.5px;',
    'white-space:nowrap;overflow:hidden}',
    '.mnow .mnote{color:#ff8fbe}',
    '.mnow .mtrack{overflow:hidden;text-overflow:ellipsis}',
    '.mctl{display:flex;align-items:center;gap:4px;padding:2px 4px}',
    '.mctl button{width:30px;height:26px;border-radius:7px;border:1px solid rgba(150,180,240,.2);',
    'background:rgba(255,255,255,.04);color:#ffd2e5;cursor:pointer;font-size:12px;padding:0}',
    '.mctl button.mback,.mctl button.mfwd{width:32px;font-size:10px;letter-spacing:-.02em}',
    '.mctl button.mmode{width:auto;padding:0 5px;font-size:10px;letter-spacing:.02em}',
    '.mctl button.mmode.on{color:#ffb3d4;border-color:rgba(255,143,190,.65);background:rgba(255,143,190,.18)}',
    '.mctl button:hover{background:rgba(255,143,190,.14);border-color:rgba(255,143,190,.5)}',
    '.mtime{margin-left:auto;font-size:10px;color:#d99bbb}',
    '.mseek{width:calc(100% - 24px);margin:8px 4px}',
    '.mrow{display:flex;align-items:center;gap:8px;padding:2px 4px;font-size:11px;color:#e8aac8}',
    '.mrow input{flex:1}',
    '.mtabs{display:flex;gap:6px;margin:9px 3px 6px}',
    '.mtabs button{flex:1;padding:5px 0;border-radius:7px;border:1px solid rgba(150,180,240,.2);',
    'background:rgba(255,255,255,.03);color:#e8aac8;font-size:11px;cursor:pointer}',
    '.mtabs button.on{border-color:rgba(255,143,190,.6);color:#ffb3d4;background:rgba(255,143,190,.12)}',
    '.mlist,.mresults{display:flex;flex-direction:column;gap:2px;max-height:210px;overflow:auto}',
    '.mdir{display:flex;align-items:center;gap:6px;margin:4px 4px 6px;font-size:10.5px;color:#d99bbb}',
    '.mdir .mpath{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;direction:rtl;text-align:left}',
    '.mdir .mpick,.mdir .mreset{border:1px solid rgba(150,180,240,.22);background:rgba(150,180,240,.08);color:#ffd2e5;border-radius:6px;padding:2px 7px;font:inherit;cursor:pointer;flex:none}',
    '.mdir .mpick:hover,.mdir .mreset:hover{border-color:rgba(255,143,190,.5);color:#ffb3d4}',
    '.mseedrow{display:flex;align-items:center;gap:6px;margin:0 4px 6px;font-size:10.5px;color:#d99bbb}',
    '.mseedrow span{flex:1;min-width:0}',
    '.mseed{border:1px solid rgba(255,143,190,.5);background:rgba(255,143,190,.14);color:#ffb3d4;border-radius:6px;padding:2px 9px;font:inherit;cursor:pointer;flex:none}',
    '.mseed.off{border-color:rgba(150,180,240,.22);background:rgba(150,180,240,.08);color:#d99bbb}',
    '.mseed:hover{border-color:#ffb3d4}',
    '.mitem{display:flex;align-items:center;gap:8px;width:100%;box-sizing:border-box;padding:6px 8px;border-radius:7px;border:0;',
    'background:transparent;color:#ffe0ee;font:inherit;text-align:left;cursor:pointer}',
    '.mitem:hover{background:rgba(159,188,255,.09)}',
    '.mitem.on{background:rgba(255,143,190,.12);color:#ffcce2}',
    '.mitem .t{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11.5px;cursor:pointer}',
    '.mitem .ren,.mitem .del{border:0;background:transparent;color:#bf89a5;font-size:11px;line-height:1;',
    'cursor:pointer;padding:2px 3px;border-radius:4px;flex:none}',
    '.mitem .ren:hover,.mitem .del:hover{background:rgba(159,188,255,.12);color:#ffe0ee}',
    '.mitem .del:hover{color:#ff9d8a}',
    '.mitem .del[data-arm="1"]{color:#ff8a70;font-size:10px}',
    '.mitem .tinput{flex:1;min-width:0;padding:3px 6px;border-radius:6px;border:1px solid rgba(255,143,190,.5);',
    'background:rgba(255,255,255,.06);color:#ffe3ef;font-size:11.5px;outline:none}',
    '.mitem .a{font-size:10px;color:#bf89a5;white-space:nowrap;max-width:84px;overflow:hidden;text-overflow:ellipsis}',
    '.mitem .dl{font-size:10.5px;padding:2px 8px;border-radius:6px;border:1px solid rgba(255,143,190,.45);',
    'background:rgba(255,143,190,.1);color:#ffb3d4;cursor:pointer;white-space:nowrap}',
    '.mitem .dl[disabled]{opacity:.5;cursor:default}',
    '.mitem .pv{font-size:10.5px;padding:2px 7px;border-radius:6px;border:1px solid rgba(159,188,255,.35);',
    'background:rgba(159,188,255,.08);color:#ffd2e5;cursor:pointer;white-space:nowrap;flex:none}',
    '.mitem .pv:hover{background:rgba(159,188,255,.16)}',
    '.mitem .pv.on{border-color:rgba(255,157,138,.6);color:#ff9d8a;background:rgba(255,157,138,.1)}',
    '.mitem .pv.err{border-color:rgba(255,138,112,.7);color:#ff9a86;background:rgba(255,138,112,.14)}',
    '.mempty.perr{color:#ff9a86}',
    '.mempty{padding:14px 8px;color:#bf89a5;font-size:11px;text-align:center}',
    '.msearch{display:flex;gap:6px;margin:2px 3px 6px}',
    '.msearch input{flex:1;min-width:0;padding:6px 8px;border-radius:7px;border:1px solid rgba(150,180,240,.2);',
    'background:rgba(255,255,255,.05);color:#ffe3ef;font-size:11.5px;outline:none}',
    '.msearch input:focus{border-color:rgba(255,143,190,.55)}',
    '.msearch button{padding:0 12px;border-radius:7px;border:1px solid rgba(255,143,190,.5);',
    'background:rgba(255,143,190,.12);color:#ffb3d4;font-size:11.5px;cursor:pointer}',
    '.hidden{display:none!important}',
    '.seg{display:flex;gap:4px;margin-left:auto}',
    '.seg button{flex:none;white-space:nowrap;border:1px solid rgba(150,180,240,.2);background:rgba(255,255,255,.03);color:#e8aac8;',
    'border-radius:7px;padding:4px 9px;font-size:10.5px;cursor:pointer}',
    '.seg button[data-sel="1"]{border-color:rgba(255,143,190,.6);color:#ffb3d4;background:rgba(255,143,190,.12)}',
    '.grp{display:flex;align-items:center;justify-content:space-between;margin:9px 6px 3px;padding-top:7px;border-top:1px solid rgba(150,180,240,.12);font-size:10px;letter-spacing:.24em;color:#c78aa9;cursor:pointer;user-select:none}',
    '.grp .gchev{font-size:9px;letter-spacing:0;color:#c78aa9;transition:transform .2s ease}',
    '.grp.collapsed .gchev{transform:rotate(-90deg)}',
    '.g-hide{display:none!important}',
    '.grp.first{margin-top:4px;padding-top:0;border-top:0}',
    '.page.hidden{display:none}',
    '.phead{display:flex;align-items:center;gap:8px;padding:2px 2px 8px;border-bottom:1px solid rgba(150,180,240,.14);margin-bottom:8px}',
    '.phead b{font-size:12.5px;color:#ffb3d4;letter-spacing:.12em}',
    '.pback{border:0;background:transparent;color:#ffd2e5;font-size:18px;line-height:1;padding:0 6px;cursor:pointer}',
    '.pback:hover{color:#ffb3d4}',
    '.sep{height:1px;background:rgba(150,180,240,.14);margin:5px 8px}',
    '.foot{padding:5px 10px 4px;font-size:9.5px;color:#9c6f87;letter-spacing:.04em}',
    '.wrap.ball .menu{bottom:74px}',
    '.wrap.external{display:none!important}',
    '.orb{position:relative;cursor:pointer;width:58px;height:58px;border-radius:50%;',
    'border:1px solid rgba(255,143,190,.5);background:radial-gradient(circle at 38% 32%,rgba(42,60,98,.98),rgba(8,12,24,.98));',
    'display:flex;align-items:center;justify-content:center;padding:0;touch-action:none;user-select:none;',
    'box-shadow:0 10px 26px rgba(0,0,0,.55),0 0 24px rgba(255,143,190,.16);',
    'transition:transform .2s cubic-bezier(.2,.9,.25,1),box-shadow .2s ease}',
    '.orb:hover{transform:scale(1.06)}',
    '.orb:active{transform:scale(.95)}',
    '.orb-face{width:44px;height:44px;object-fit:cover;border-radius:50%;pointer-events:none;',
    'filter:drop-shadow(0 0 6px rgba(159,188,255,.35))}',
    '.orb-ring{position:absolute;inset:-5px;border-radius:50%;border:1px dashed rgba(159,188,255,.22);',
    'animation:dn-spin 22s linear infinite;pointer-events:none}',
    '.orb-dot{position:absolute;right:2px;bottom:2px;width:9px;height:9px;border-radius:50%;background:#7fe0b0;',
    'border:1px solid rgba(4,6,13,.9);box-shadow:0 0 8px currentColor;pointer-events:none}',
    '.orb[data-mode="run"] .orb-dot{background:#ff8fbe}',
    '.orb[data-mode="wait"] .orb-dot{background:#ff9d8a}',
    '.orb-badge{position:absolute;top:-4px;right:-4px;min-width:16px;height:16px;border-radius:9px;background:#ff8a70;',
    'color:#1a0b08;font-size:10px;font-weight:700;display:none;align-items:center;justify-content:center;',
    'padding:0 4px;box-shadow:0 0 10px rgba(255,138,112,.7);pointer-events:none}',
    '.orb.waiting .orb-badge{display:flex}',
    '.orb.waiting{animation:dn-orb-pulse 1.7s ease-in-out infinite}',
    '@keyframes dn-orb-pulse{0%,100%{box-shadow:0 10px 26px rgba(0,0,0,.55),0 0 0 0 rgba(255,138,112,.34)}',
    '55%{box-shadow:0 10px 26px rgba(0,0,0,.55),0 0 0 11px rgba(255,138,112,0)}}',
    '.hidden{display:none!important}',
    '@media (prefers-reduced-motion:reduce){.sprite,.halo,.ring::after,.orb,.orb-ring,.sparks i{animation:none!important}}',
    '.dsel{display:flex;gap:6px;margin:6px 6px 6px}',
    '.dsel input{flex:1;min-width:0;padding:6px 8px;border-radius:7px;border:1px solid rgba(150,180,240,.2);background:rgba(255,255,255,.05);color:#ffe3ef;font-size:11.5px;outline:none}',
    '.dsel input:focus{border-color:rgba(255,143,190,.55)}',
    '.dsel button{padding:0 12px;border-radius:7px;border:1px solid rgba(255,157,138,.5);background:rgba(255,157,138,.1);color:#ff9d8a;font-size:11.5px;cursor:pointer;flex:none}',
    '.dsel button:disabled{opacity:.55;cursor:default}',
    '.dsmsg{margin:0 8px 6px;font-size:10.5px;line-height:1.7;color:#d99bbb;min-height:14px}',
    '.dsmsg.err{color:#ff9a86}',
    '.dsmsg.ok{color:#8fe0b8}',
  ].join('')

  // CG 欣赏：全屏查看器 + 重播线稿→上色动画
  const GALLERY_CSS = [
    '.cgv{position:fixed;inset:0;z-index:2147482900;display:flex;align-items:center;justify-content:center;',
    'background:rgba(3,6,14,.95);opacity:0;pointer-events:none;transition:opacity .22s ease}',
    '.cgv.on{opacity:1;pointer-events:auto}',
    '.cgv-bg{position:absolute;inset:-60px;background-size:cover;background-position:center;filter:blur(44px) brightness(.3);opacity:.5}',
    '.cgv-stage{position:relative;width:92vw;height:82vh;display:flex;align-items:center;justify-content:center;pointer-events:none}',
    '.cgv-img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;border-radius:8px;opacity:0;',
    'box-shadow:0 26px 90px rgba(0,0,0,.75)}',
    '.cgv-img.play{animation:cgv-colorfade 1.2s cubic-bezier(.3,.7,.2,1) 1.4s forwards,cgv-breathe 7.5s ease-in-out infinite}',
    '.cgv-video{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;border-radius:8px;background:#000}',
    '@keyframes cgv-breathe{0%,100%{transform:translateY(0) scale(1)}50%{transform:translateY(-.55%) scale(1.012)}}',
    '@keyframes cgv-colorfade{to{opacity:1}}',
    '.cgv-strokes{position:absolute;inset:0;animation:cgv-strokefade .6s ease 1.4s forwards}',
    '.cgv-stroke{position:absolute;inset:0;width:100%;height:100%;opacity:0;background:linear-gradient(120deg,#ff8fbe 0%,#d39bff 48%,#8f8cff 100%);',
    '-webkit-mask-size:contain;mask-size:contain;-webkit-mask-repeat:no-repeat;mask-repeat:no-repeat;-webkit-mask-position:center;mask-position:center;',
    'filter:blur(2.5px) brightness(1.3);animation:cgv-stroke .42s ease forwards}',
    '@keyframes cgv-stroke{to{opacity:1;filter:blur(0) brightness(1.12)}}',
    '@keyframes cgv-strokefade{to{opacity:0}}',
    '.cgv-info{position:absolute;left:50%;bottom:calc(7vh + 52px);transform:translateX(-50%);text-align:center;',
    'text-shadow:0 2px 18px rgba(0,0,0,.8);pointer-events:none}',
    '.cgv-name{display:block;font-size:clamp(18px,1.6vw,26px);background:linear-gradient(90deg,#ffa3cc,#c6a4ff 55%,#9d9cff);-webkit-background-clip:text;background-clip:text;color:transparent;letter-spacing:.18em;font-weight:600}',
    '.cgv-sub{display:block;margin-top:6px;font-size:11px;letter-spacing:.3em;color:#9fb0cf}',
    '.cgv-prev,.cgv-next{position:absolute;top:50%;transform:translateY(-50%);width:46px;height:72px;border:0;border-radius:10px;',
    'background:rgba(10,16,34,.55);color:#e9eefc;font-size:26px;cursor:pointer;transition:background .15s ease,color .15s ease}',
    '.cgv-prev{left:3vw}.cgv-next{right:3vw}',
    '.cgv-prev:hover,.cgv-next:hover{background:rgba(211,155,255,.22);color:#ffd2e5}',
    '.cgv-bar{position:absolute;left:50%;bottom:3.2vh;transform:translateX(-50%);display:flex;align-items:center;gap:12px}',
    '.cgv-bar button{border:1px solid rgba(150,180,240,.28);background:rgba(12,18,36,.7);color:#dbe6ff;border-radius:8px;',
    'padding:8px 16px;font-size:12px;letter-spacing:.08em;cursor:pointer;transition:background .15s ease,border-color .15s ease}',
    '.cgv-bar button:hover{background:rgba(211,155,255,.18);border-color:rgba(211,155,255,.6)}',
    '.cgv-ban.on{border-color:rgba(255,157,138,.65);color:#ff9d8a;background:rgba(255,157,138,.12)}',
    '.cgv-ban:disabled{opacity:.45;cursor:default}',
    '.cgv-idx{font-size:11px;color:#8fa3c8;letter-spacing:.14em;min-width:44px;text-align:center}',
  ].join('')

  // -------------------------------------------------------------------------
  // 拉海洛方块：内置俄罗斯方块（控制面板 → 系统 → 拉海洛方块）
  // -------------------------------------------------------------------------
  const TETRIS_CSS = [
    '.tt{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%) scale(.97);z-index:2147482950;padding:12px 16px 16px;',
    'border-radius:16px;border:1px solid rgba(255,143,190,.42);outline:none;',
    'background:linear-gradient(160deg,rgba(26,22,50,.98),rgba(8,10,22,.98));box-shadow:0 24px 70px rgba(0,0,0,.6),0 0 36px rgba(211,155,255,.14);',
    'opacity:0;pointer-events:none;transition:opacity .18s ease,transform .2s ease;',
    'font-family:"PingFang SC","Microsoft YaHei",system-ui,sans-serif;color:#ffe3ef}',
    '.tt.on{opacity:1;pointer-events:auto;transform:translate(-50%,-50%)}',
    '.tt-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:0 0 10px;cursor:move;user-select:none}',
    '.tt-x{border:0;background:transparent;color:#d99bbb;font-size:18px;line-height:1;cursor:pointer;padding:0 2px}',
    '.tt-x:hover{color:#ffd2e5}',
    '.tt-box{display:flex;gap:16px;align-items:flex-start}',
    '.tt-wrap{position:relative}',
    '.tt-board{display:block;border-radius:12px;border:1px solid rgba(255,143,190,.45);background:#070a16;',
    'box-shadow:0 0 0 1px rgba(143,140,255,.16),0 0 24px rgba(211,155,255,.12)}',
    '.tt-side{width:132px;display:flex;flex-direction:column;gap:10px}',
    '.tt-title{font-size:15px;font-weight:600;letter-spacing:.2em;background:linear-gradient(90deg,#ffa3cc,#c6a4ff 55%,#9d9cff);',
    '-webkit-background-clip:text;background-clip:text;color:transparent}',
    '.tt-sub{font-size:9px;letter-spacing:.24em;color:#c78aa9;margin-left:8px}',
    '.tt-card{border:1px solid rgba(255,143,190,.28);border-radius:10px;background:rgba(255,255,255,.03);padding:8px 10px}',
    '.tt-card b{display:block;font-size:10px;letter-spacing:.24em;color:#d99bbb;font-weight:500;margin-bottom:4px}',
    '.tt-card canvas{display:block;margin:2px auto 0}',
    '.tt-stat{display:flex;justify-content:space-between;font-size:12px;line-height:1.9}',
    '.tt-stat span:last-child{color:#ffb3d4;font-variant-numeric:tabular-nums}',
    '.tt-keys{font-size:10.5px;line-height:1.9;color:#d99bbb}',
    '.tt-keys kbd{font-family:inherit;font-size:10px;padding:0 5px;border-radius:4px;border:1px solid rgba(255,143,190,.35);color:#ffd2e5;margin-right:4px}',
    '.tt-btns{display:flex;gap:6px}',
    '.tt-btns button{flex:1;padding:6px 0;border-radius:8px;border:1px solid rgba(255,143,190,.45);background:rgba(255,143,190,.1);',
    'color:#ffd2e5;font-size:11.5px;cursor:pointer;font-family:inherit}',
    '.tt-btns button:hover{background:rgba(255,143,190,.2)}',
    '.tt-msg{position:absolute;left:0;right:0;top:40%;text-align:center;pointer-events:none;font-size:18px;letter-spacing:.16em;',
    'color:#fff;text-shadow:0 2px 18px rgba(0,0,0,.9)}',
    '.tt-msg small{display:block;margin-top:10px;font-size:12px;letter-spacing:.1em;color:#ffd2e5}',
  ].join('')

  function createTetris(root, hooks) {
    const COLS = 10
    const ROWS = 20
    const COLORS = { I: '#7fd8ff', O: '#ffd27f', T: '#c58bff', S: '#7fe0b0', Z: '#ff8fa8', J: '#8f9cff', L: '#ffb07a' }
    const SHAPES = {
      I: [[0, 1], [1, 1], [2, 1], [3, 1]], O: [[1, 0], [2, 0], [1, 1], [2, 1]], T: [[1, 0], [0, 1], [1, 1], [2, 1]],
      S: [[1, 0], [2, 0], [0, 1], [1, 1]], Z: [[0, 0], [1, 0], [1, 1], [2, 1]],
      J: [[0, 0], [0, 1], [1, 1], [2, 1]], L: [[2, 0], [0, 1], [1, 1], [2, 1]],
    }
    const el = document.createElement('div')
    el.className = 'tt'
    el.setAttribute('aria-hidden', 'true')
    el.tabIndex = 0
    el.innerHTML = '<div class="tt-head"><div><span class="tt-title">拉海洛方块</span><span class="tt-sub">LAHAILUO BLOCKS</span></div>' +
      '<button class="tt-x" aria-label="关闭">×</button></div>' +
      '<div class="tt-box"><div class="tt-wrap"><canvas class="tt-board"></canvas><div class="tt-msg"></div></div>' +
      '<div class="tt-side">' +
      '<div class="tt-card"><b>下一个</b><canvas class="tt-next"></canvas></div>' +
      '<div class="tt-card"><b>暂存</b><canvas class="tt-hold"></canvas></div>' +
      '<div class="tt-card"><div class="tt-stat"><span>分数</span><span class="v-score">0</span></div>' +
      '<div class="tt-stat"><span>消行</span><span class="v-lines">0</span></div>' +
      '<div class="tt-stat"><span>等级</span><span class="v-level">1</span></div>' +
      '<div class="tt-stat"><span>最高</span><span class="v-best">0</span></div></div>' +
      '<div class="tt-keys"><kbd>← →</kbd>移动<br><kbd>↓</kbd>加速　<kbd>↑</kbd>旋转<br><kbd>C</kbd>暂存　<kbd>Esc</kbd>关闭</div>' +
      '<div class="tt-btns"><button class="b-pause">暂停</button><button class="b-new">重来</button></div>' +
      '</div></div>'
    root.appendChild(el)
    const q = (s) => el.querySelector(s)
    const board = q('.tt-board')
    const nextCv = q('.tt-next')
    const holdCv = q('.tt-hold')
    const msg = q('.tt-msg')
    const pauseBtn = q('.b-pause')
    let cell = 28
    let grid = null
    let cur = null
    let nextQ = []
    let bag = []
    let hold = null
    let holdUsed = false
    let score = 0
    let lines = 0
    let level = 1
    let best = 0
    let over = false
    let paused = false
    let running = false
    let dropAcc = 0
    let lockT = 0
    let lastT = 0
    let raf = 0
    const held = {}
    const isOn = () => el.classList.contains('on')
    const dpr = () => Math.max(1, Math.min(2, window.devicePixelRatio || 1))
    const emit = (type, v) => { try { if (hooks && hooks.onEvent) hooks.onEvent(type, v) } catch {} }

    function size() {
      cell = Math.max(14, Math.min(24, Math.floor((window.innerHeight * 0.62) / ROWS)))
      const r = dpr()
      board.width = COLS * cell * r
      board.height = ROWS * cell * r
      board.style.width = COLS * cell + 'px'
      board.style.height = ROWS * cell + 'px'
      for (const cv of [nextCv, holdCv]) {
        cv.width = 72 * r
        cv.height = 40 * r
        cv.style.width = '72px'
        cv.style.height = '40px'
      }
    }
    function take() {
      if (!bag.length) {
        bag = Object.keys(SHAPES)
        for (let i = bag.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1))
          const tmp = bag[i]; bag[i] = bag[j]; bag[j] = tmp
        }
      }
      return bag.pop()
    }
    function make(t) { return { t, cells: SHAPES[t].map((c) => c.slice()), x: 3, y: t === 'I' ? -1 : 0 } }
    function hit(p, dx, dy, cells) {
      for (const [cx, cy] of (cells || p.cells)) {
        const x = p.x + cx + dx
        const y = p.y + cy + dy
        if (x < 0 || x >= COLS || y >= ROWS) return true
        if (y >= 0 && grid[y][x]) return true
      }
      return false
    }
    function rotate(dir) {
      if (cur.t === 'O') return
      const n = cur.t === 'I' ? 4 : 3
      const cells = cur.cells.map(([x, y]) => (dir > 0 ? [n - 1 - y, x] : [y, n - 1 - x]))
      for (const [kx, ky] of [[0, 0], [-1, 0], [1, 0], [0, -1], [-2, 0], [2, 0]]) {
        if (!hit(cur, kx, ky, cells)) { cur.cells = cells; cur.x += kx; cur.y += ky; lockT = 0; return }
      }
    }
    function spawn() {
      cur = make(nextQ.shift())
      nextQ.push(take())
      holdUsed = false
      if (hit(cur, 0, 0)) gameOver()
    }
    function lock() {
      for (const [cx, cy] of cur.cells) {
        const y = cur.y + cy
        if (y < 0) { gameOver(); return }
        grid[y][cur.x + cx] = cur.t
      }
      let n = 0
      for (let y = ROWS - 1; y >= 0; y--) {
        if (grid[y].every(Boolean)) { grid.splice(y, 1); grid.unshift(Array(COLS).fill(null)); n++; y++ }
      }
      if (n) {
        lines += n
        score += [0, 100, 300, 500, 800][n] * level
        const lv = Math.floor(lines / 10) + 1
        if (lv > level) { level = lv; emit('level', level) }
        if (n === 4) emit('tetris')
      }
      spawn()
    }
    function act(k) {
      if (k === 'left' && !hit(cur, -1, 0)) { cur.x--; lockT = 0 }
      else if (k === 'right' && !hit(cur, 1, 0)) { cur.x++; lockT = 0 }
      else if (k === 'down' && !hit(cur, 0, 1)) { cur.y++; score += 1; dropAcc = 0 }
    }
    function holdPiece() {
      if (holdUsed) return
      const t = cur.t
      if (hold) cur = make(hold)
      else { cur = make(nextQ.shift()); nextQ.push(take()) }
      hold = t
      holdUsed = true
    }
    function saveBest() {
      if (score > best) { best = score; try { if (hooks && hooks.saveBest) hooks.saveBest(best) } catch {} }
    }
    function show(t, s) { msg.innerHTML = t ? t + (s ? '<small>' + s + '</small>' : '') : '' }
    function gameOver() {
      over = true
      running = false
      saveBest()
      show('游戏结束', '得分 ' + score + ' · 点「重来」或按 Enter')
      emit('over', score)
    }
    function togglePause(force) {
      if (over || !running) return
      paused = typeof force === 'boolean' ? force : !paused
      pauseBtn.textContent = paused ? '继续' : '暂停'
      show(paused ? '暂停中' : '', paused ? '点「继续」接着玩' : '')
      for (const k in held) delete held[k]
    }
    function reset() {
      grid = Array.from({ length: ROWS }, () => Array(COLS).fill(null))
      bag = []
      nextQ = [take(), take(), take()]
      hold = null
      score = 0; lines = 0; level = 1
      over = false; paused = false; dropAcc = 0; lockT = 0
      best = Number(hooks && hooks.getBest ? hooks.getBest() : 0) || 0
      pauseBtn.textContent = '暂停'
      show('')
      spawn()
      running = true
      lastT = performance.now()
      if (!raf) raf = requestAnimationFrame(loop)
    }
    const speed = () => Math.max(60, 800 * Math.pow(0.85, level - 1))
    function tickKeys(dt) {
      for (const k of ['left', 'right', 'down']) {
        const h = held[k]
        if (!h) continue
        h.t += dt
        while (h.t >= h.next) { h.t -= h.next; h.next = k === 'down' ? 40 : 45; act(k) }
      }
    }
    function loop(t) {
      raf = 0
      if (!isOn()) return
      const dt = Math.min(100, t - lastT)
      lastT = t
      if (running && !paused && !over) {
        tickKeys(dt)
        if (hit(cur, 0, 1)) {
          lockT += dt
          if (lockT >= 450) { lockT = 0; dropAcc = 0; lock() }
        } else {
          dropAcc += dt
          if (dropAcc >= speed()) { dropAcc = 0; cur.y++ }
        }
      }
      paint()
      raf = requestAnimationFrame(loop)
    }
    function block(ctx, x, y, s, color, ghost) {
      const p = Math.max(1, s * 0.06)
      const r = Math.max(2, s * 0.18)
      ctx.beginPath()
      if (ctx.roundRect) ctx.roundRect(x + p, y + p, s - 2 * p, s - 2 * p, r)
      else ctx.rect(x + p, y + p, s - 2 * p, s - 2 * p)
      if (ghost) {
        ctx.globalAlpha = 0.55
        ctx.strokeStyle = color
        ctx.lineWidth = Math.max(1, s * 0.06)
        ctx.stroke()
        ctx.globalAlpha = 1
        return
      }
      ctx.fillStyle = color
      ctx.fill()
      ctx.globalAlpha = 0.3
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(x + p * 2.5, y + p * 2.5, s - p * 5, Math.max(1, s * 0.14))
      ctx.globalAlpha = 1
    }
    function mini(cv, t) {
      const r = dpr()
      const ctx = cv.getContext('2d')
      ctx.clearRect(0, 0, cv.width, cv.height)
      if (!t) return
      const s = 15 * r
      const cs = SHAPES[t]
      const xs = cs.map((c) => c[0])
      const ys = cs.map((c) => c[1])
      const ox = (cv.width - (Math.max(...xs) - Math.min(...xs) + 1) * s) / 2 - Math.min(...xs) * s
      const oy = (cv.height - (Math.max(...ys) - Math.min(...ys) + 1) * s) / 2 - Math.min(...ys) * s
      for (const [x, y] of cs) block(ctx, ox + x * s, oy + y * s, s, COLORS[t])
    }
    function paint() {
      const r = dpr()
      const s = cell * r
      const ctx = board.getContext('2d')
      ctx.fillStyle = '#070a16'
      ctx.fillRect(0, 0, board.width, board.height)
      ctx.strokeStyle = 'rgba(199,155,255,.08)'
      ctx.lineWidth = 1
      for (let x = 1; x < COLS; x++) { ctx.beginPath(); ctx.moveTo(x * s + 0.5, 0); ctx.lineTo(x * s + 0.5, board.height); ctx.stroke() }
      for (let y = 1; y < ROWS; y++) { ctx.beginPath(); ctx.moveTo(0, y * s + 0.5); ctx.lineTo(board.width, y * s + 0.5); ctx.stroke() }
      if (!grid) return
      for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) if (grid[y][x]) block(ctx, x * s, y * s, s, COLORS[grid[y][x]])
      if (cur && !over) {
        let gy = 0
        while (!hit(cur, 0, gy + 1)) gy++
        for (const [cx, cy] of cur.cells) if (cur.y + cy + gy >= 0) block(ctx, (cur.x + cx) * s, (cur.y + cy + gy) * s, s, COLORS[cur.t], true)
        for (const [cx, cy] of cur.cells) if (cur.y + cy >= 0) block(ctx, (cur.x + cx) * s, (cur.y + cy) * s, s, COLORS[cur.t])
      }
      mini(nextCv, nextQ[0])
      mini(holdCv, hold)
      q('.v-score').textContent = String(score)
      q('.v-lines').textContent = String(lines)
      q('.v-level').textContent = String(level)
      q('.v-best').textContent = String(Math.max(best, score))
    }
    const KEYMAP = { ArrowLeft: 'left', ArrowRight: 'right', ArrowDown: 'down' }
    // 只在弹窗获得焦点时接管按键；点到弹窗外面会自动暂停，DSH 照常输入
    function onKey(e) {
      if (!isOn()) return
      const key = e.key
      const handled = KEYMAP[key] || key === 'ArrowUp' || key === 'c' || key === 'C' || key === 'Shift' || key === 'Escape' || key === 'Enter'
      if (!handled) return
      e.preventDefault()
      e.stopPropagation()
      if (e.type === 'keyup') { const k = KEYMAP[key]; if (k) delete held[k]; return }
      if (key === 'Escape') { close(); return }
      if (over) { if (key === 'Enter') reset(); return }
      if (paused || !running) return
      const k = KEYMAP[key]
      if (k) {
        if (!e.repeat) { act(k); held[k] = { t: 0, next: k === 'down' ? 40 : 150 } }
        return
      }
      if (e.repeat) return
      if (key === 'ArrowUp') rotate(1)
      else if (key === 'c' || key === 'C' || key === 'Shift') holdPiece()
    }
    el.addEventListener('keydown', onKey)
    el.addEventListener('keyup', onKey)
    el.addEventListener('focusout', (e) => { if (isOn() && !el.contains(e.relatedTarget)) togglePause(true) })
    el.addEventListener('pointerdown', (e) => { if (e.target === el || e.target === board || e.target.closest('.tt-box')) setTimeout(() => el.focus({ preventScroll: true }), 0) })
    window.addEventListener('blur', () => { if (isOn()) togglePause(true) })
    document.addEventListener('visibilitychange', () => { if (document.hidden && isOn()) togglePause(true) })
    window.addEventListener('resize', () => { if (isOn()) { size(); paint() } })
    // 拖动标题栏移动弹窗
    const head = q('.tt-head')
    head.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.tt-x')) return
      const r = el.getBoundingClientRect()
      const ox = e.clientX - r.left
      const oy = e.clientY - r.top
      head.setPointerCapture(e.pointerId)
      const move = (ev) => {
        const x = Math.max(0, Math.min(window.innerWidth - r.width, ev.clientX - ox))
        const y = Math.max(0, Math.min(window.innerHeight - r.height, ev.clientY - oy))
        el.style.left = x + 'px'
        el.style.top = y + 'px'
        el.style.transform = 'none'
      }
      const up = () => { head.removeEventListener('pointermove', move); head.removeEventListener('pointerup', up); el.focus({ preventScroll: true }) }
      head.addEventListener('pointermove', move)
      head.addEventListener('pointerup', up)
    })
    function open() {
      size()
      el.classList.add('on')
      el.setAttribute('aria-hidden', 'false')
      if (!grid || over) reset()
      else togglePause(true)
      lastT = performance.now()
      if (!raf) raf = requestAnimationFrame(loop)
      setTimeout(() => el.focus({ preventScroll: true }), 0)
      emit('open')
    }
    function close() {
      togglePause(true)
      saveBest()
      el.classList.remove('on')
      el.setAttribute('aria-hidden', 'true')
      emit('close', { score, best: Math.max(best, score), over })
    }
    const refocus = () => el.focus({ preventScroll: true })
    pauseBtn.addEventListener('click', () => { togglePause(); refocus() })
    q('.b-new').addEventListener('click', () => { reset(); refocus() })
    q('.tt-x').addEventListener('click', () => close())
    return { open, close, isOpen: isOn }
  }
  function createWidget() {
    const host = document.createElement('div')
    host.id = 'dn-widget-host'
    host.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;z-index:2147482800'
    document.body.appendChild(host)
    const shadow = host.attachShadow({ mode: 'open' })
    const style = document.createElement('style')
    style.textContent = WIDGET_CSS + GALLERY_CSS + TETRIS_CSS
    shadow.appendChild(style)
    const wrap = document.createElement('div')
    wrap.className = 'wrap'
    wrap.innerHTML = [
      '<div class="bubble"><img class="avatar" alt="达妮娅" src="' + BASE + '/asset/icon.png"><div class="bcontent"><div class="text"></div><div class="meta"></div></div><i class="tail"></i></div>',
      '<div class="stage"><div class="halo"></div><div class="ring"></div>',
      '<div class="sparks"><i></i><i></i><i></i><i></i><i></i></div>',
      '<img class="sprite" alt="达妮娅" src="' + BASE + '/asset/01-idle.webp">',
      '<button class="more" title="达妮娅设置" aria-label="达妮娅设置">⋯</button></div>',
      '<div class="chip" data-mode="idle"><span class="dot"></span><span class="label">待机</span></div>',
      '<button class="orb hidden" title="达妮娅 · 一键唤起" aria-label="达妮娅 · 一键唤起">',
      '<span class="orb-ring"></span>',
      '<img class="orb-face" alt="达妮娅" src="' + BASE + '/asset/icon.png">',
      '<span class="orb-dot"></span><span class="orb-badge">!</span></button>',
      '<div class="menu">',
      '<div class="page" data-page="main">',
      '<div class="head"><img class="mavatar" alt="" src="' + BASE + '/asset/icon.png"><div class="hcol">',
      '<b>达妮娅·虚质科学部 <i class="mv">v' + CLIENT_VERSION + '</i></b><span class="stat">正在读取状态…</span></div></div>',
      '<div class="grp first" data-grp="外观">外观<span class="gchev">▾</span></div>',
      '<button class="row" data-act="appearance"><span>默认外观选项</span><span class="val">›</span></button>',
      '<button class="row" data-act="cgview"><span>欣赏 CG</span><span class="val">◭</span></button>',
      '<div class="row" style="cursor:default"><span>形态</span><span class="seg mode">',
      '<button data-m="full">完整</button><button data-m="ball">悬浮球</button></span></div>',
      '<div class="row" style="cursor:default"><span>小人大小</span><span class="seg sz">',
      '<button data-s="0.8">小</button><button data-s="1">中</button><button data-s="1.25">大</button></span></div>',
      '<div class="grp" data-grp="声音">声音<span class="gchev">▾</span></div>',
      '<button class="row" data-k="voice"><span>语音</span><span class="val sw"></span></button>',
      '<button class="row" data-k="voiceFx"><span>功能语音</span><span class="val sw"></span></button>',
      '<div class="row vol"><span>音量</span><input class="slider" type="range" min="0" max="100" step="5" value="85" aria-label="语音音量"><span class="pct">85</span></div>',
      '<button class="row" data-k="restReminder"><span>休息提醒</span><span class="val sw"></span></button>',
      '<button class="row" data-act="soundpage"><span>提示音</span><span class="val">›</span></button>',
      '<div class="grp" data-grp="显示">显示<span class="gchev">▾</span></div>',
      '<button class="row" data-k="bubble"><span>台词气泡</span><span class="val sw"></span></button>',
      '<button class="row" data-k="balance"><span>余额显示</span><span class="val sw"></span></button>',
      '<button class="row" data-k="peak" title="在台词气泡里显示 DeepSeek API 当前是高峰（原价）还是空闲（半价）时段"><span>峰谷显示</span><span class="val sw"></span></button>',
      '<div class="grp" data-grp="功能">功能<span class="gchev">▾</span></div>',
      '<button class="row" data-k="focus"><span>专注模式</span><span class="val sw"></span></button>',
      '<button class="row" data-act="music"><span>音乐播放器</span><span class="val">♪</span></button>',
      '<button class="row" data-act="chat"><span>闲聊</span><span class="val">◌</span></button>',
      '<div class="grp" data-grp="悬浮球设置">悬浮球设置<span class="gchev">▾</span></div>',
      '<button class="row" data-act="reset"><span>重置位置</span><span class="val">↺</span></button>',
      '<button class="row" data-act="collapse"><span>收起为悬浮球</span><span class="val">◍</span></button>',
      '<button class="row" data-act="orbreset"><span>重启悬浮球</span><span class="val">◉</span></button>',
      '<button class="row" data-act="hotkey"><span>快捷键</span><span class="val hk">Alt+Shift+D</span></button>',
      '<div class="grp" data-grp="系统">系统<span class="gchev">▾</span></div>',
      '<button class="row" data-act="tetris"><span>拉海洛方块</span><span class="val">▦</span></button>',
      '<button class="row" data-act="delsession"><span>删除对话</span><span class="val">✕</span></button>',
      '<button class="row" data-act="restart"><span>重启 DSH</span><span class="val">⟳</span></button>',
      '<button class="row" data-act="quit"><span>退出 DSH</span><span class="val">⏻</span></button>',
      '</div>',
      '<div class="page hidden" data-page="appearance">',
      '<div class="phead"><button class="pback" aria-label="返回">‹</button><b>默认外观选项</b></div>',
      '<button class="row" data-k="boot"><span>开机 CG</span><span class="val sw"></span></button>',
      '<button class="row" data-k="theme"><span>主题配色</span><span class="val sw"></span></button>',
      '<button class="row" data-k="wallpaper"><span>星海壁纸</span><span class="val sw"></span></button>',
      '<button class="row" data-act="wallnext" title="点击切换下一张壁纸"><span>壁纸图片</span><span class="val wpname">泡影的梦 ›</span></button>',
      '<button class="row" data-act="wallpick" title="从本地选一张 jpg / png / webp / gif 作为壁纸"><span>选择本地图片</span><span class="val">…</span></button>',
      '</div>',
      '<div class="page hidden" data-page="sound">',
      '<div class="phead"><button class="pback" aria-label="返回">‹</button><b>提示音</b></div>',
      '<div class="row vol"><span>确认提示音</span><input class="slider cvol" data-cv="chimeVolume" type="range" min="0" max="100" step="5" value="30" aria-label="确认提示音音量"><span class="pct">30</span></div>',
      '<button class="row" data-act="previewChime"><span>试听确认提示音</span><span class="val">♪</span></button>',
      '<div class="row vol"><span>休息提示音</span><input class="slider cvol" data-cv="restVolume" type="range" min="0" max="100" step="5" value="10" aria-label="休息提示音音量"><span class="pct">10</span></div>',
      '<button class="row" data-act="restchime"><span>试听休息提示音</span><span class="val">♪</span></button>',
      '</div>',
      '<div class="page hidden" data-page="delsession">',
      '<div class="phead"><button class="pback" aria-label="返回">‹</button><b>删除对话</b></div>',
      '<div class="dsel"><input class="dsin" placeholder="粘贴会话 ID，如 session-5ee02cd1-…" spellcheck="false" autocomplete="off"><button class="dsgo">删除</button></div>',
      '<div class="dsmsg">正在使用中的会话不能删除；删除后无法恢复。</div>',
      '</div>',
      '</div>',
      '<div class="music" aria-hidden="true">',
      '<div class="mhead"><b>达妮娅的唱片机</b><button class="mx" aria-label="关闭播放器">×</button></div>',
      '<div class="mdir"><span class="mpath" title="当前曲库文件夹">曲库</span><button class="mpick">选择文件夹</button><button class="mreset" title="恢复默认曲库">↺</button></div>',
      '<div class="mseedrow"><span>自带角色曲</span><button class="mseed" aria-pressed="true" title="关闭后不再自动把两首自带曲目复制进曲库">开</button></div>',
      '<div class="mnow"><span class="mnote">♪</span><span class="mtrack">未在播放</span></div>',
      '<div class="mctl"><button class="mback" aria-label="快退 15 秒" title="快退 15 秒">↺15</button><button class="mprev" aria-label="上一首">⏮</button><button class="mplay" aria-label="播放">▶</button><button class="mnext" aria-label="下一首">⏭</button><button class="mmode" aria-label="播放模式" aria-pressed="false" title="播放模式：按本地曲目顺序（默认，点一下切换）">顺序</button><button class="mfwd" aria-label="快进 15 秒" title="快进 15 秒">↻15</button><span class="mtime">0:00 / 0:00</span></div>',
      '<input class="mseek" type="range" min="0" max="1000" value="0" aria-label="播放进度">',
      '<div class="mrow"><span>音乐音量</span><input class="mvol" type="range" min="0" max="100" value="80" aria-label="音乐音量"><span class="mpct">80</span></div>',
      '<div class="mtabs"><button data-tab="lib" class="on">本地曲目</button><button data-tab="search">搜索下载</button></div>',
      '<div class="mlist"></div>',
      '<div class="msearchbox hidden">',
      '<div class="msearch"><input class="mq" placeholder="输入曲名，或粘贴 B 站视频链接"><button class="mgo">搜索</button></div>',
      '<div class="mresults"></div>',
      '</div>',
      '</div>',
      '<div class="cgv" aria-hidden="true">',
      '<div class="cgv-bg"></div>',
      '<div class="cgv-stage"></div>',
      '<button class="cgv-prev" aria-label="上一张">‹</button>',
      '<button class="cgv-next" aria-label="下一张">›</button>',
      '<div class="cgv-info"><b class="cgv-name"></b><span class="cgv-sub">达妮娅 · 虚质科学部</span></div>',
      '<div class="cgv-bar"><button class="cgv-replay">重播动画</button><button class="cgv-ban">禁用</button><span class="cgv-idx"></span><button class="cgv-close">关闭</button></div>',
      '</div>',
    ].join('')
    shadow.appendChild(wrap)

    const $ = (sel) => wrap.querySelector(sel)
    // 专注模式：只有「需要确认」和「完成工作」才出声/提示
    const inFocus = () => prefs.focus === true
    // 滑轨填充色：把 --fill 设成当前百分比
    const paintFill = (el) => {
      if (!el) return
      const max = Number(el.max) || 100
      const v = Number(el.value) || 0
      el.style.setProperty('--fill', ((v / max) * 100).toFixed(1) + '%')
    }
    const bubble = $('.bubble')
    const bubbleText = bubble.querySelector('.text')
    const bubbleMeta = bubble.querySelector('.meta')
    const stage = $('.stage')
    const sprite = $('.sprite')
    let swapTimer = 0
    let talkTimer = 0
    // 鼠标视差：小人轻微朝指针方向偏移，增加“活着”的感觉
    let parallaxPending = 0
    document.addEventListener('pointermove', (ev) => {
      if (parallaxPending) return
      parallaxPending = requestAnimationFrame(() => {
        parallaxPending = 0
        const r = stage.getBoundingClientRect()
        if (!r.width) return
        const cx = r.left + r.width / 2
        const cy = r.top + r.height / 2
        const dx = Math.max(-1, Math.min(1, (ev.clientX - cx) / (window.innerWidth / 2)))
        const dy = Math.max(-1, Math.min(1, (ev.clientY - cy) / (window.innerHeight / 2)))
        sprite.style.translate = (dx * 4).toFixed(1) + 'px ' + (dy * 3).toFixed(1) + 'px'
      })
    }, { passive: true })
    stage.addEventListener('pointerdown', () => stage.classList.add('press'))
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) {
      stage.addEventListener(ev, () => stage.classList.remove('press'))
    }
    document.addEventListener('dsh-dania:voice', () => {
      stage.classList.add('talking')
      clearTimeout(talkTimer)
      talkTimer = setTimeout(() => stage.classList.remove('talking'), 1400)
    })
    const chip = $('.chip')
    const chipLabel = chip.querySelector('.label')
    const menu = $('.menu')
    // ---- CG 欣赏查看器：动画与开机 CG 完全一致 ----
    const cgv = $('.cgv')
    const cgvStage = $('.cgv-stage')
    const cgvBg = $('.cgv-bg')
    const cgvName = $('.cgv-name')
    const cgvIdx = $('.cgv-idx')
    const cgvBan = $('.cgv-ban')
    let cgvIndex = 0
    function cgShow(i, animate) {
      cgvIndex = ((i % BOOT_CGS.length) + BOOT_CGS.length) % BOOT_CGS.length
      const cg = BOOT_CGS[cgvIndex]
      const src = BASE + '/asset/' + cg.file
      if (cg.type === 'video') {
        cgvStage.innerHTML = '<video class="cgv-video" autoplay muted loop playsinline>' +
          '<source src="' + BASE + '/asset/' + cg.file.replace(/\.mp4$/i, '.webm') + '" type="video/webm">' +
          '<source src="' + src + '" type="video/mp4">' +
          '</video>'
        cgvBg.style.backgroundImage = 'none'
        // 欣赏 CG 里也按同样的 stopAt 定格（与开机 CG 一致）；「重播动画」会重建视频元素重新播放
        const gv = cgvStage.querySelector('.cgv-video')
        if (gv && cg.stopAt) {
          const stopAt = Number(cg.stopAt) || 0
          const hold = () => {
            try {
              gv.pause()
              if (gv.currentTime > stopAt + 0.001) gv.currentTime = stopAt
            } catch {}
          }
          gv.addEventListener('timeupdate', () => {
            if (gv.currentTime >= stopAt) hold()
          }, { passive: true })
        }
      } else {
        const strokes = Array.from({ length: 8 }, (_, k) =>
          '<i class="cgv-stroke" style="-webkit-mask-image:url(' + BASE + '/asset/' + cg.strokes + '-s' + k + '.webp);mask-image:url(' + BASE + '/asset/' + cg.strokes + '-s' + k + '.webp);animation-delay:' + (0.08 + k * 0.13).toFixed(2) + 's"></i>'
        ).join('')
        cgvStage.innerHTML =
          '<img class="cgv-img' + (animate ? ' play' : '') + '" alt="" src="' + src + '">' +
          '<div class="cgv-strokes">' + strokes + '</div>'
        cgvBg.style.backgroundImage = 'url("' + src + '")'
      }
      cgvName.textContent = cg.name
      cgvIdx.textContent = (cgvIndex + 1) + ' / ' + BOOT_CGS.length
      refreshCgBan()
    }
    function refreshCgBan() {
      const cg = BOOT_CGS[cgvIndex]
      const off = isCgDisabled(cg.file)
      const enabledCount = BOOT_CGS.filter((c) => !isCgDisabled(c.file)).length
      cgvBan.textContent = off ? '启用' : '禁用'
      cgvBan.classList.toggle('on', off)
      cgvBan.disabled = !off && enabledCount <= 1
      cgvBan.title = !off && enabledCount <= 1 ? '至少保留一张可用的 CG' : (off ? '重新加入开机随机 CG' : '从开机随机 CG 中排除')
    }
    function openCgv(i) {
      cgShow(i, true)
      cgv.classList.add('on')
      cgv.setAttribute('aria-hidden', 'false')
    }
    function closeCgv() {
      cgv.classList.remove('on')
      cgv.setAttribute('aria-hidden', 'true')
    }
    $('.cgv-prev').addEventListener('click', (e) => { e.stopPropagation(); cgShow(cgvIndex - 1, true) })
    $('.cgv-next').addEventListener('click', (e) => { e.stopPropagation(); cgShow(cgvIndex + 1, true) })
    $('.cgv-replay').addEventListener('click', (e) => { e.stopPropagation(); cgShow(cgvIndex, true) })
    $('.cgv-close').addEventListener('click', (e) => { e.stopPropagation(); closeCgv() })
    cgvBan.addEventListener('click', (e) => {
      e.stopPropagation()
      const cg = BOOT_CGS[cgvIndex]
      const off = isCgDisabled(cg.file)
      if (!off && BOOT_CGS.filter((c) => !isCgDisabled(c.file)).length <= 1) return
      setCgDisabled(cg.file, !off)
      savePrefs({ cgsDisabled: prefs.cgsDisabled })
      refreshCgBan()
    })
    cgv.addEventListener('click', (ev) => {
      if (ev.target === cgv || (ev.target.classList && ev.target.classList.contains('cgv-stage'))) closeCgv()
    })
    const mv = $('.mv')
    const statEl = $('.stat')
    const orb = $('.orb')
    const slider = $('.slider')
    const pctEl = $('.pct')
    const musicEl = $('.music')
    const mTrack = $('.mtrack')
    const mTime = $('.mtime')
    const mSeek = $('.mseek')
    const mPlay = $('.mplay')
    const mList = $('.mlist')
    const mResults = $('.mresults')
    const mSearchBox = $('.msearchbox')
    const mPath = $('.mpath')
    const mPick = $('.mpick')
    const mReset = $('.mreset')
    const mSeed = $('.mseed')
    const mq = $('.mq')
    const mgo = $('.mgo')
    const mvol = $('.mvol')
    const mpct = $('.mpct')

    let bubbleTimer = 0
    let holdUntil = 0
    let currentSprite = 'idle'
    let uiMode = 'full'
    let dragging = null
    let moved = false
    let suppressTap = false
    let dragVoicePlayed = false
    let pressTimer = 0
    let state = null
    let lastBudgetText = ''
    let greetShown = false
    let hintShown = false
    let localPrefsAt = 0
    let chimeAudio = null
    let lastChimeAt = 0
    let lastOrbClick = 0
    let lastOrbMenu = 0
    let lastOrbMusic = 0
    let lastPermFull = 0
    let hotkeyCapturing = false
    const hkVal = menu.querySelector('.hk')
    const pageStart = Date.now()
    let busySince = 0
    let restNotifiedAt = 0
    let lastStoryAt = 0
    let lastStoryIndex = -1
    let lastUserAction = Date.now()
    let lastToolName = ''
    let lastCombatAt = 0
    let lastToolAt = 0
    let toolStreak = 0
    let ultFiredThisTurn = false
    document.addEventListener('pointerdown', () => { lastUserAction = Date.now() }, true)
    let lastMusicCmd = 0

    // 确认提示音音量（0-100 滑条，默认 30）；拖到 0 即静音
    const chimeFactor = () => Math.max(0, Math.min(1, (Number(prefs.chimeVolume === undefined ? 30 : prefs.chimeVolume) || 0) / 100))
    function playChime() {
      const factor = chimeFactor()
      if (!(factor > 0)) return
      const now = Date.now()
      if (now - lastChimeAt < 3500) return
      lastChimeAt = now
      try {
        if (!chimeAudio) {
          chimeAudio = new Audio(BASE + '/asset/chime.wav')
          chimeAudio.preload = 'auto'
        }
        chimeAudio.volume = Math.min(1, Math.max(0.01, audioVolume() * factor))
        chimeAudio.currentTime = 0
        const p = chimeAudio.play()
        if (p && p.catch) p.catch(() => {})
      } catch {}
    }

    function applyVolume() {
      try { if (clickAudio) clickAudio.volume = audioVolume() } catch {}
      try { if (bootAudio) bootAudio.volume = audioVolume() } catch {}
      try { if (chimeAudio) chimeAudio.volume = Math.min(1, Math.max(0.01, audioVolume() * chimeFactor())) } catch {}
    }

    // 休息提醒专用的柔和三音（E5→C5→G4，带衰减），和确认提示音的双音区分开。
    // 用 Web Audio 现场合成：不新增音频文件，改完刷新页面立即生效。
    // 音量 = 主音量滑杆 × 「休息提示音」滑条（默认 10%）。
    let restAudioCtx = null
    let lastRestChimeAt = 0
    // 休息提示音音量（0-100 滑条，默认 10）；拖到 0 即静音
    const restFactor = () => Math.max(0, Math.min(1, (Number(prefs.restVolume === undefined ? 10 : prefs.restVolume) || 0) / 100))
    function playRestChime() {
      const factor = restFactor()
      if (!(factor > 0)) return
      const now = Date.now()
      if (now - lastRestChimeAt < 20000) return
      lastRestChimeAt = now
      try {
        const Ctx = window.AudioContext || window.webkitAudioContext
        if (!Ctx) return
        if (!restAudioCtx) restAudioCtx = new Ctx()
        const ctx = restAudioCtx
        if (ctx.state === 'suspended') ctx.resume().catch(() => {})
        const volume = Math.min(0.9, Math.max(0.001, audioVolume() * factor))
        const base = ctx.currentTime + 0.02
        const notes = [[659.25, 0], [523.25, 0.24], [392.0, 0.48]]
        for (const [freq, delay] of notes) {
          const osc = ctx.createOscillator()
          const gain = ctx.createGain()
          osc.type = 'sine'
          osc.frequency.value = freq
          const start = base + delay
          const end = start + 1.05
          gain.gain.setValueAtTime(0.0001, start)
          gain.gain.exponentialRampToValueAtTime(volume, start + 0.04)
          gain.gain.exponentialRampToValueAtTime(0.0001, end)
          osc.connect(gain)
          gain.connect(ctx.destination)
          osc.start(start)
          osc.stop(end + 0.05)
        }
      } catch {}
    }

    // ---------------- 音乐播放器 ----------------
    const musicAudio = new Audio()
    musicAudio.preload = 'auto'
    let musicFiles = []
    let musicIndex = -1
    let musicOpen = false
    // 随机播放历史：上一首先回历史，没有历史再随机
    const playHistory = []

    const previewAudio = new Audio()
    previewAudio.preload = 'auto'
    let previewBvid = ''
    let previewTimer = 0

    function resetPreviewButtons() {
      for (const b of mResults.querySelectorAll('.pv')) {
        b.textContent = '试听'
        b.classList.remove('on')
      }
    }

    function stopPreview() {
      previewBvid = ''
      clearTimeout(previewTimer)
      try {
        previewAudio.pause()
        previewAudio.removeAttribute('src')
        previewAudio.load()
      } catch {}
      resetPreviewButtons()
    }

    function normTitle(s) {
      return String(s || '').toLowerCase().replace(/[\s\-_—–·.。，,、!！?？"'“”‘’()（）\[\]【】<>《》/\\|+&]+/g, '')
    }
    function findLocalByTitle(title) {
      const t = normTitle(title)
      if (!t) return -1
      return musicFiles.findIndex((f) => {
        const stem = normTitle(f.name.replace(/\.[^.]+$/, ''))
        return stem === t || stem.includes(t) || t.includes(stem)
      })
    }

    function togglePreview(bvid, btn) {
      if (!bvid) return
      if (previewBvid === bvid) { stopPreview(); return }
      // 已经下载过同一首：优先播本地曲库，不再走在线试听
      const title = btn && btn.dataset ? (btn.dataset.title || '') : ''
      const localIdx = findLocalByTitle(title)
      if (localIdx >= 0) {
        stopPreview()
        playIndex(localIdx)
        return
      }
      stopPreview()
      previewBvid = bvid
      try { if (!musicAudio.paused) musicAudio.pause() } catch {}
      btn.textContent = '加载…'
      btn.classList.add('on')
      previewAudio.src = BASE + '/api/music/preview?bvid=' + encodeURIComponent(bvid)
      previewAudio.volume = musicVolume()
      const p = previewAudio.play()
      if (p && p.catch) {
        p.catch(() => {
          if (previewBvid === bvid) previewError('无法开始播放（可能被拦截或音频不可用）')
        })
      }
      clearTimeout(previewTimer)
      previewTimer = setTimeout(() => { if (previewBvid) stopPreview() }, 20000)
    }

    previewAudio.addEventListener('playing', () => {
      for (const b of mResults.querySelectorAll('.pv')) {
        if (b.dataset.bvid === previewBvid) { b.textContent = '停止'; b.classList.add('on') }
      }
    })
    previewAudio.addEventListener('ended', () => { if (previewBvid) stopPreview() })
    previewAudio.addEventListener('error', () => {
      if (!previewBvid) return
      const bvid = previewBvid
      const url = BASE + '/api/music/preview?bvid=' + encodeURIComponent(bvid)
      fetch(url, { headers: { Range: 'bytes=0-1' }, credentials: 'same-origin' })
        .then((r) => (r.ok ? '音频无法播放（格式或网络问题）' : r.text()))
        .then((reason) => previewError(String(reason || '音频加载失败')))
        .catch(() => previewError('音频加载失败'))
    })

    function previewError(reason) {
      const bvid = previewBvid
      previewBvid = ''
      clearTimeout(previewTimer)
      try {
        previewAudio.pause()
        previewAudio.removeAttribute('src')
        previewAudio.load()
      } catch {}
      for (const b of mResults.querySelectorAll('.pv')) {
        if (b.dataset.bvid === bvid) { b.textContent = '试听失败'; b.classList.add('err') }
        else { b.textContent = '试听'; b.classList.remove('on') }
      }
      mResults.insertAdjacentHTML('afterbegin', '<div class="mempty perr">试听失败：' + esc(reason || '无法播放') + '</div>')
      setTimeout(() => {
        const el = mResults.querySelector('.perr')
        if (el) el.remove()
        for (const b of mResults.querySelectorAll('.pv.err')) {
          b.classList.remove('err')
          b.textContent = '试听'
        }
      }, 6000)
    }

    const musicVolume = () => {
      const v = Number(prefs.musicVolume)
      return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.8
    }

    // 响度归一化：每首歌的整体增益缓存（文件名 → 增益），播放时乘到音乐音量上，
    // 这样不同来源/不同母带的曲子听感响度接近，不用每首手动调音量。
    const trackGainOf = (name) => {
      const g = Number((prefs.trackGain || {})[String(name || '')])
      return Number.isFinite(g) && g > 0 ? Math.min(2.5, Math.max(0.3, g)) : 1
    }
    const applyTrackVolume = () => {
      const name = musicFiles[musicIndex] ? musicFiles[musicIndex].name : ''
      const g = name ? trackGainOf(name) : 1
      musicAudio.volume = Math.min(1, Math.max(0, musicVolume() * g))
    }
    let measureCtx = null
    const measuring = new Set()
    // 解码整首估算 RMS（跳过接近静音段）与峰值，按目标 RMS 算增益；峰值不越界的封顶
    async function measureTrackGain(name) {
      const key = String(name || '')
      if (!key || measuring.has(key)) return null
      measuring.add(key)
      try {
        const res = await fetch(BASE + '/api/music/stream?f=' + encodeURIComponent(key), { cache: 'no-store' })
        if (!res.ok) return null
        const buf = await res.arrayBuffer()
        const Ctx = window.AudioContext || window.webkitAudioContext
        if (!Ctx) return null
        if (!measureCtx) measureCtx = new Ctx()
        const audio = await measureCtx.decodeAudioData(buf)
        const step = Math.max(1, Math.floor(audio.length / 24000))
        const chs = Math.min(2, audio.numberOfChannels)
        let sum = 0
        let count = 0
        let peak = 0
        for (let c = 0; c < chs; c++) {
          const data = audio.getChannelData(c)
          for (let i = 0; i < data.length; i += step) {
            const v = data[i]
            const a = Math.abs(v)
            if (a > peak) peak = a
            if (a > 0.003) { sum += v * v; count += 1 }
          }
        }
        if (!count) return null
        const rms = Math.sqrt(sum / count)
        // 目标 RMS 0.18（约 -15 dBFS，接近流媒体音乐的典型响度）；
        // 增益再受峰值约束（不超过 0.985），避免削波，最后限制在 0.3~2.5 倍
        let gain = rms > 0 ? 0.18 / rms : 1
        if (peak > 0) gain = Math.min(gain, 0.985 / peak)
        gain = Math.round(Math.min(2.5, Math.max(0.3, gain)) * 1000) / 1000
        const map = { ...(prefs.trackGain || {}) }
        map[key] = gain
        const keys = Object.keys(map)
        if (keys.length > 300) { for (const k of keys.slice(0, keys.length - 300)) delete map[k] }
        savePrefs({ trackGain: map })
        return gain
      } catch {
        return null
      } finally {
        measuring.delete(key)
      }
    }
    // 播放时若这首歌还没测过 → 后台补测一次，测完把当前曲目的音量补正
    function ensureTrackGain(name) {
      if (!name) return
      const map = prefs.trackGain || {}
      if (map[name]) return
      measureTrackGain(name).then((g) => {
        if (g && musicFiles[musicIndex] && musicFiles[musicIndex].name === name) applyTrackVolume()
      })
    }

    function fmtTime(sec) {
      const s = Math.max(0, Math.floor(Number(sec) || 0))
      return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0')
    }

    function reportMusic() {
      try {
        fetch(BASE + '/api/music/now', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({
            title: mTrack.textContent || '',
            playing: !musicAudio.paused && !!musicAudio.src,
            position: musicAudio.currentTime || 0,
            duration: musicAudio.duration || 0,
          }),
        }).catch(() => {})
      } catch {}
    }

    function openMusic(on) {
      musicOpen = typeof on === 'boolean' ? on : !musicOpen
      musicEl.classList.toggle('on', musicOpen)
      musicEl.setAttribute('aria-hidden', musicOpen ? 'false' : 'true')
      if (musicOpen) loadMusicLibrary()
      paintSeed()
      positionBubble()
    }

    function renderLibrary() {
      if (!musicFiles.length) {
        mList.innerHTML = '<div class="mempty">还没有本地曲目。切到「搜索下载」，输入名字从 B 站找一首。</div>'
        return
      }
      mList.innerHTML = musicFiles.map((f, i) => {
        const title = esc(f.name.replace(/\.[^.]+$/, ''))
        return '<div class="mitem' + (i === musicIndex ? ' on' : '') + '" data-i="' + i + '">' +
          '<span class="t">' + title + '</span>' +
          '<button class="ren" title="改名" aria-label="改名">✎</button>' +
          '<button class="del" title="删除" aria-label="删除">×</button></div>'
      }).join('')
    }

    async function loadMusicLibrary() {
      try {
        const res = await fetch(BASE + '/api/music/list', { cache: 'no-store', credentials: 'same-origin' })
        const json = await res.json()
        musicFiles = Array.isArray(json.files) ? json.files : []
        if (json.dir && mPath) {
          mPath.textContent = json.dir
          mPath.title = json.dir
        }
        renderLibrary()
        paintMode()
      } catch {
        mList.innerHTML = '<div class="mempty">读取不到曲目列表</div>'
      }
    }

    if (mPick) {
      mPick.addEventListener('click', async () => {
        if (mPick.dataset.busy) return
        mPick.dataset.busy = '1'
        mPick.textContent = '选择中…'
        try {
          const res = await fetch(BASE + '/api/music/pickdir', { method: 'POST', credentials: 'same-origin' })
          const json = await res.json()
          if (json && json.ok) {
            prefs = { ...prefs, musicDir: json.path }
            if (mPath) { mPath.textContent = json.path; mPath.title = json.path }
            await loadMusicLibrary()
            say('曲库已经换到新的文件夹。', lastBudgetText, 4200)
          } else if (json && json.cancelled) {
            say('没有选择文件夹。', lastBudgetText, 2600)
          } else {
            say('选择文件夹失败：' + ((json && (json.detail || json.error)) || '未知错误'), lastBudgetText, 5200)
          }
        } catch {
          say('选择文件夹失败。', lastBudgetText, 4200)
        } finally {
          delete mPick.dataset.busy
          mPick.textContent = '选择文件夹'
        }
      })
    }
    if (mReset) {
      mReset.addEventListener('click', () => {
        savePrefs({ musicDir: '' })
        if (mPath) { mPath.textContent = '默认（DSH 目录下的 dania-music）'; mPath.title = '' }
        loadMusicLibrary()
        say('曲库恢复成默认文件夹。', lastBudgetText, 3200)
      })
    }
    // 自带角色曲开关：关闭后 Host 不再把两首达妮娅角色曲自动复制进曲库
    function paintSeed() {
      if (!mSeed) return
      const on = prefs.bundledMusic !== false
      mSeed.textContent = on ? '开' : '关'
      mSeed.classList.toggle('off', !on)
      mSeed.setAttribute('aria-pressed', on ? 'true' : 'false')
    }
    if (mSeed) {
      mSeed.addEventListener('click', () => {
        const next = !(prefs.bundledMusic !== false)
        savePrefs({ bundledMusic: next })
        paintSeed()
        if (next) {
          loadMusicLibrary()
          say('已恢复自带曲目：两首自带曲目会自动复制回曲库。', lastBudgetText, 4600)
        } else {
          say('已关闭自带角色曲：之后不再自动复制到曲库，已存在的文件不会删除。', lastBudgetText, 5200)
        }
      })
    }
    paintSeed()

    // 启动时预载曲库，保证迷你播放器在播放器没打开时也能随机播放
    loadMusicLibrary()

    let blobUrl = ''
    let trackToken = 0
    let seekGuardUntil = 0
    // 用 Blob 播放：本地对象 URL 可以随意 seek，不依赖 HTTP Range
    async function loadTrack(name) {
      const token = ++trackToken
      const url = BASE + '/api/music/stream?f=' + encodeURIComponent(name)
      try {
        const r = await fetch(url, { cache: 'no-store' })
        if (!r.ok) throw new Error('http ' + r.status)
        const blob = await r.blob()
        if (token !== trackToken) return false
        if (blobUrl) { try { URL.revokeObjectURL(blobUrl) } catch {} }
        blobUrl = URL.createObjectURL(blob)
        musicAudio.src = blobUrl
        return true
      } catch {
        if (token !== trackToken) return false
        musicAudio.src = url
        return true
      }
    }

    async function playIndex(i, opts) {
      if (!musicFiles.length) return
      const next = ((i % musicFiles.length) + musicFiles.length) % musicFiles.length
      const keepHistory = Boolean(opts && opts.keepHistory)
      if (!keepHistory && playHistory[playHistory.length - 1] !== next) {
        playHistory.push(next)
        if (playHistory.length > 40) playHistory.shift()
      }
      musicIndex = next
      const name = musicFiles[next].name
      mSeek.value = '0'
      mSeek.style.setProperty('--fill', '0%')
      mTime.textContent = '0:00 / 0:00'
      mTrack.textContent = name.replace(/\.[^.]+$/, '')
      renderLibrary()
      const ok = await loadTrack(name)
      if (!ok) return
      applyTrackVolume()
      ensureTrackGain(name)
      const p = musicAudio.play()
      if (p && p.catch) p.catch(() => {})
      reportMusic()
    }

    // ---------------- 播放模式：顺序（默认）/ 随机 / 单曲循环 ----------------
    const PLAY_MODES = ['order', 'shuffle', 'repeat-one']
    const playMode = () => (PLAY_MODES.includes(prefs.playMode) ? prefs.playMode : 'order')
    const shuffleOn = () => playMode() === 'shuffle'

    // 曲库里随机挑一首，尽量避开当前这首
    function randomIndex(exclude) {
      const n = musicFiles.length
      if (!n) return -1
      if (n === 1) return 0
      let i = Math.floor(Math.random() * (n - 1))
      if (exclude >= 0 && i >= exclude) i += 1
      return i
    }

    // 「下一首」：随机模式随机挑；顺序 / 单曲循环都按曲库顺序前进（单曲循环只在自然播完时循环）
    function nextIndex() {
      return shuffleOn() ? randomIndex(musicIndex) : musicIndex + 1
    }

    function playNext() {
      if (!musicFiles.length) return
      playIndex(nextIndex())
    }

    function playPrev() {
      if (!musicFiles.length) return
      if (shuffleOn()) {
        if (playHistory.length >= 2) {
          // 随机模式：先回上一首真放过的曲子，不重复当前
          playHistory.pop()
          playIndex(playHistory[playHistory.length - 1], { keepHistory: true })
          return
        }
        playIndex(randomIndex(musicIndex))
        return
      }
      playIndex(musicIndex - 1)
    }

    const MODE_LABELS = { order: '顺序', shuffle: '随机', 'repeat-one': '单曲' }
    const MODE_TIPS = {
      order: '播放模式：按本地曲目顺序（默认，点一下切换）',
      shuffle: '播放模式：随机播放（点一下切换）',
      'repeat-one': '播放模式：单曲循环（点一下切换）',
    }

    function paintMode() {
      const btn = wrap.querySelector('.mmode')
      if (!btn) return
      const mode = playMode()
      btn.textContent = MODE_LABELS[mode] || '顺序'
      btn.classList.toggle('on', mode !== 'order')
      btn.setAttribute('aria-pressed', mode !== 'order' ? 'true' : 'false')
      btn.title = MODE_TIPS[mode] || MODE_TIPS.order
    }

    function cycleMode() {
      const next = PLAY_MODES[(PLAY_MODES.indexOf(playMode()) + 1) % PLAY_MODES.length]
      savePrefs({ playMode: next })
      paintMode()
      say(
        next === 'shuffle' ? '随机播放已开启，下一首随机挑。' : next === 'repeat-one' ? '单曲循环已开启，这首会一直播。' : '恢复顺序播放。',
        lastBudgetText,
        3200
      )
      // 切模式时还没放任何曲目：随机模式随机起一首，其余按曲库顺序起第一首
      if (!musicAudio.src && musicFiles.length) {
        playIndex(next === 'shuffle' ? randomIndex(musicIndex) : 0)
      }
    }

    function seekBy(delta) {
      const d = musicAudio.duration || 0
      if (!(d > 0)) return
      const t = Math.min(d, Math.max(0, (musicAudio.currentTime || 0) + delta))
      seekGuardUntil = Date.now() + 1500
      musicAudio.currentTime = t
      mSeek.value = String(Math.round((t / d) * 1000))
      mSeek.style.setProperty('--fill', ((t / d) * 100).toFixed(1) + '%')
      mTime.textContent = fmtTime(t) + ' / ' + fmtTime(d)
    }

    function updatePlayIcon() {
      mPlay.textContent = musicAudio.paused ? '▶' : '⏸'
    }

    let musicSeeking = false
    musicAudio.addEventListener('timeupdate', () => {
      const d = musicAudio.duration || 0
      const t = musicAudio.currentTime || 0
      mTime.textContent = fmtTime(t) + ' / ' + fmtTime(d)
      if (d > 0) {
        const pct = (t / d) * 100
        mSeek.style.setProperty('--fill', pct.toFixed(1) + '%')
        if (!musicSeeking && Date.now() > seekGuardUntil) mSeek.value = String(Math.round(pct * 10))
      }
    })
    musicAudio.addEventListener('seeked', () => {
      seekGuardUntil = 0
      const d = musicAudio.duration || 0
      const t = musicAudio.currentTime || 0
      if (d > 0) {
        mSeek.value = String(Math.round((t / d) * 1000))
        mSeek.style.setProperty('--fill', ((t / d) * 100).toFixed(1) + '%')
        mTime.textContent = fmtTime(t) + ' / ' + fmtTime(d)
      }
    })
    musicAudio.addEventListener('play', () => { updatePlayIcon(); reportMusic() })
    musicAudio.addEventListener('pause', () => { updatePlayIcon(); reportMusic() })
    musicAudio.addEventListener('ended', () => {
      if (playMode() === 'repeat-one') {
        // 单曲循环：从头再播一遍
        try {
          musicAudio.currentTime = 0
          musicAudio.play().catch(() => {})
        } catch {}
        reportMusic()
        return
      }
      playNext()
    })

    setInterval(() => {
      if (!musicAudio.paused && musicAudio.src) reportMusic()
    }, 1000)

    mPlay.addEventListener('click', () => {
      if (!musicAudio.src) {
        // 顺序 / 单曲循环从曲库第一首开始，随机模式随机起一首
        if (musicFiles.length) playIndex(shuffleOn() ? randomIndex(musicIndex) : 0)
        return
      }
      if (musicAudio.paused) musicAudio.play().catch(() => {})
      else musicAudio.pause()
    })
    $('.mprev').addEventListener('click', () => playPrev())
    $('.mnext').addEventListener('click', () => playNext())
    const mMode = wrap.querySelector('.mmode')
    if (mMode) mMode.addEventListener('click', () => cycleMode())
    $('.mback').addEventListener('click', () => seekBy(-15))
    $('.mfwd').addEventListener('click', () => seekBy(15))
    mSeek.addEventListener('pointerdown', () => { musicSeeking = true })
    window.addEventListener('pointerup', () => { musicSeeking = false })
    mSeek.addEventListener('input', () => {
      const d = musicAudio.duration || 0
      const v = Number(mSeek.value) || 0
      mSeek.style.setProperty('--fill', (v / 10).toFixed(1) + '%')
      if (d > 0) {
        seekGuardUntil = Date.now() + 1500
        musicAudio.currentTime = (v / 1000) * d
      }
    })
    // 松手时再提交一次，保证拖到哪就停在哪儿
    mSeek.addEventListener('change', () => {
      const d = musicAudio.duration || 0
      const v = Number(mSeek.value) || 0
      if (d > 0) {
        seekGuardUntil = Date.now() + 1500
        musicAudio.currentTime = (v / 1000) * d
      }
      musicSeeking = false
    })
    mSeek.addEventListener('pointerup', () => { musicSeeking = false })
    mSeek.addEventListener('pointercancel', () => { musicSeeking = false })
    $('.mx').addEventListener('click', () => openMusic(false))

    mvol.value = String(Math.round(musicVolume() * 100))
    mpct.textContent = String(Math.round(musicVolume() * 100))
    paintFill(mvol)
    mvol.addEventListener('input', () => {
      const v = Math.max(0, Math.min(100, Number(mvol.value) || 0))
      prefs = { ...prefs, musicVolume: v / 100 }
      cachePrefs(prefs)
      mpct.textContent = String(v)
      paintFill(mvol)
      applyTrackVolume()
    })
    mvol.addEventListener('change', () => savePrefs({ musicVolume: (Number(mvol.value) || 0) / 100 }))

    for (const btn of musicEl.querySelectorAll('.mtabs button')) {
      btn.addEventListener('click', () => {
        for (const b of musicEl.querySelectorAll('.mtabs button')) b.classList.toggle('on', b === btn)
        const search = btn.dataset.tab === 'search'
        mSearchBox.classList.toggle('hidden', !search)
        mList.classList.toggle('hidden', search)
        if (search && !mResults.dataset.loaded) mq.focus()
      })
    }

    mList.addEventListener('click', (e) => {
      if (e.target && e.target.closest && e.target.closest('.tinput')) return
      const row = e.target && e.target.closest ? e.target.closest('.mitem') : null
      if (!row) return
      const index = Number(row.dataset.i) || 0
      const ren = e.target.closest('.ren')
      const del = e.target.closest('.del')
      if (ren) { beginRename(index); return }
      if (del) { handleDelete(del, index); return }
      playIndex(index)
    })

    function beginRename(i) {
      const row = mList.querySelector('.mitem[data-i="' + i + '"]')
      if (!row || !musicFiles[i]) return
      const oldStem = musicFiles[i].name.replace(/\.[^.]+$/, '')
      const span = row.querySelector('.t')
      const input = document.createElement('input')
      input.className = 'tinput'
      input.value = oldStem
      span.replaceWith(input)
      input.focus()
      input.select()
      let done = false
      input.addEventListener('click', (ev) => ev.stopPropagation())
      input.addEventListener('keydown', (ev) => {
        ev.stopPropagation()
        if (ev.key === 'Enter') {
          ev.preventDefault()
          if (done) return
          done = true
          commitRename(i, musicFiles[i].name, input.value.trim())
        } else if (ev.key === 'Escape') {
          ev.preventDefault()
          if (done) return
          done = true
          loadMusicLibrary()
        }
      })
      input.addEventListener('blur', () => {
        if (done) return
        done = true
        loadMusicLibrary()
      })
    }

    async function commitRename(i, from, to) {
      if (!to || to === from.replace(/\.[^.]+$/, '')) { loadMusicLibrary(); return }
      try {
        const res = await fetch(BASE + '/api/music/rename', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ from, to }),
        })
        const json = await res.json()
        if (!json.ok) throw new Error(json.error || '改名失败')
        musicFiles = Array.isArray(json.files) ? json.files : musicFiles
        if (musicIndex === i) mTrack.textContent = String(json.file || to).replace(/\.[^.]+$/, '')
        renderLibrary()
        say('改好了。', '', 2600)
      } catch (err) {
        say('改名失败：' + esc((err && err.message) || err), '', 4200)
        loadMusicLibrary()
      }
    }

    function handleDelete(btn, i) {
      if (!musicFiles[i]) return
      const armed = Number(btn.dataset.arm || 0)
      if (!armed || Date.now() - armed > 3000) {
        btn.dataset.arm = String(Date.now())
        btn.textContent = '确认?'
        setTimeout(() => {
          if (btn.dataset.arm && Date.now() - Number(btn.dataset.arm) >= 3000) {
            btn.dataset.arm = ''
            btn.textContent = '×'
          }
        }, 3200)
        return
      }
      const name = musicFiles[i].name
      btn.dataset.arm = ''
      btn.disabled = true
      fetch(BASE + '/api/music/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ name }),
      }).then((r) => r.json()).then((json) => {
        if (!json.ok) throw new Error(json.error || '删除失败')
        try {
          if (musicAudio.src && decodeURIComponent(musicAudio.src).includes(name)) {
            musicAudio.pause()
            musicAudio.removeAttribute('src')
            musicAudio.load()
            mTrack.textContent = '未在播放'
            musicIndex = -1
            updatePlayIcon()
          }
        } catch {}
        musicFiles = Array.isArray(json.files) ? json.files : []
        if (musicIndex >= musicFiles.length) musicIndex = -1
        renderLibrary()
        say('删掉了。', '', 2600)
      }).catch((err) => {
        btn.disabled = false
        btn.textContent = '×'
        say('删除失败：' + esc((err && err.message) || err), '', 4200)
      })
    }

    function renderSearchResults(list) {
      if (!list || !list.length) {
        mResults.innerHTML = '<div class="mempty">没有找到匹配的曲目，换个关键词试试。</div>'
        return
      }
      mResults.innerHTML = list.map((item, i) => {
        return '<div class="mitem" data-i="' + i + '"><span class="t">' + esc(item.title) + '</span>' +
          '<span class="a">' + esc(item.author) + '</span>' +
          '<button class="pv" data-bvid="' + esc(item.bvid) + '" data-title="' + esc(item.title) + '">试听</button>' +
          '<button class="dl" data-bvid="' + esc(item.bvid) + '" data-title="' + esc(item.title) + '">下载</button></div>'
      }).join('')
      mResults.dataset.loaded = '1'
    }

    async function doSearch() {
      const q = String(mq.value || '').trim()
      if (!q) return
      mResults.innerHTML = '<div class="mempty">正在 B 站搜索…</div>'
      try {
        const res = await fetch(BASE + '/api/music/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ query: q }),
        })
        const json = await res.json()
        if (!json.ok) throw new Error(json.error || '搜索失败')
        renderSearchResults(json.results)
      } catch (err) {
        mResults.innerHTML = '<div class="mempty">搜索失败：' + esc((err && err.message) || err) + '</div>'
      }
    }
    mgo.addEventListener('click', doSearch)
    mq.addEventListener('keydown', (e) => { if (e.key === 'Enter') doSearch() })

    mResults.addEventListener('click', async (e) => {
      const pv = e.target && e.target.closest ? e.target.closest('.pv') : null
      if (pv) { togglePreview(pv.dataset.bvid, pv); return }
      const btn = e.target && e.target.closest ? e.target.closest('.dl') : null
      if (!btn) return
      const bvid = btn.dataset.bvid
      const title = btn.dataset.title || ''
      btn.disabled = true
      btn.textContent = '下载中…'
      try {
        const res = await fetch(BASE + '/api/music/download', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ bvid, title }),
        })
        const json = await res.json()
        if (!json.ok) throw new Error(json.error || '下载失败')
        btn.textContent = '已下载'
        await loadMusicLibrary()
        const idx = musicFiles.findIndex((f) => f.name === json.file)
        if (idx >= 0) {
          // 下载完先测响度并记下增益，播放时直接把音量归到统一水平（避免每首手动调音量）
          await measureTrackGain(json.file)
          playIndex(idx)
        }
        const supply = pick(SUPPLY_LINES)
        playFxLine(supply)
        say(supply.text, '已存到曲库', 5200)
      } catch (err) {
        btn.disabled = false
        btn.textContent = '重试'
        mResults.insertAdjacentHTML('afterbegin', '<div class="mempty">下载失败：' + esc((err && err.message) || err) + '</div>')
      }
    })

    function setSprite(key, holdMs) {
      if (!SPRITES[key]) key = 'idle'
      if (currentSprite !== key) {
        currentSprite = key
        sprite.src = BASE + '/asset/' + SPRITES[key] + '.webp'
        sprite.classList.remove('swap')
        void sprite.offsetWidth
        sprite.classList.add('swap')
        clearTimeout(swapTimer)
        swapTimer = setTimeout(() => sprite.classList.remove('swap'), 340)
      }
      if (holdMs) holdUntil = Date.now() + holdMs
    }

    function say(text, meta, ms) {
      if (!prefs.bubble) return
      bubbleText.textContent = text
      bubbleMeta.textContent = meta || ''
      bubbleMeta.style.display = meta ? '' : 'none'
      bubble.classList.add('on')
      positionBubble()
      clearTimeout(bubbleTimer)
      bubbleTimer = setTimeout(() => bubble.classList.remove('on'), ms || 6500)
    }

    function fmtMoney(balance) {
      if (!balance || !balance.ok || !Number.isFinite(Number(balance.total))) return ''
      const symbol = balance.currency === 'USD' ? '$' : '¥'
      return symbol + Number(balance.total).toFixed(2)
    }

    // [本地修改] DeepSeek API 峰谷时段（官方规则：北京时间周一至周五 9:00-12:00、14:00-18:00 为高峰，
    // 周末与中国法定节假日全天为空闲，空闲价为高峰价的一半）。来源 api-docs.deepseek.com/zh-cn/quick_start/pricing
    // 只需列出落在工作日的法定节假日（周末本来就是空闲）。2027 年依据国办发明电〔2026〕10号。
    const PEAK_HOLIDAYS = new Set([
      '2027-01-01',
      '2027-02-05', '2027-02-08', '2027-02-09', '2027-02-10', '2027-02-11', '2027-02-12',
      '2027-04-05',
      '2027-05-03', '2027-05-04', '2027-05-05',
      '2027-06-09',
      '2027-09-15',
      '2027-10-01', '2027-10-04', '2027-10-05', '2027-10-06', '2027-10-07',
    ])
    const PEAK_WINDOWS = [[9 * 60, 12 * 60], [14 * 60, 18 * 60]]
    function peakLine() {
      // 按北京时间计算，和本机时区无关
      const bj = new Date(Date.now() + 8 * 3600 * 1000)
      const ymd = bj.toISOString().slice(0, 10)
      const dow = bj.getUTCDay()
      const mins = bj.getUTCHours() * 60 + bj.getUTCMinutes()
      const hhmm = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0')
      const workday = dow >= 1 && dow <= 5 && !PEAK_HOLIDAYS.has(ymd)
      if (workday) {
        for (const [a, b] of PEAK_WINDOWS) {
          if (mins >= a && mins < b) return '● 高峰 原价，' + hhmm(b) + ' 后半价'
        }
        for (const [a] of PEAK_WINDOWS) {
          if (mins < a) return '○ 空闲 半价，' + hhmm(a) + ' 起高峰'
        }
      }
      return '○ 空闲 半价'
    }

    function budgetLine(s) {
      const parts = []
      const money = prefs.balance ? fmtMoney(s.balance) : ''
      if (money) parts.push('余额 ' + money)
      const spent = s.usage && Number(s.usage.todaySpent)
      if (Number.isFinite(spent) && spent > 0) parts.push('今日 -¥' + spent.toFixed(2))
      const ctx = s.status && Number(s.status.contextTokens)
      if (Number.isFinite(ctx) && ctx > 0) parts.push('上下文 ' + fmtTokens(ctx))
      if (parts.length === 0 && s.usage && s.usage.tokens) parts.push('今日 ' + fmtTokens(s.usage.tokens) + ' tok')
      // [本地修改] 排版：峰谷单独占第一行；每一项内部用不换行空格，换行只发生在「 · 」分隔处
      const keep = (t) => String(t).replace(/ /g, '\u00a0')
      const lines = []
      if (prefs.peak !== false) lines.push(keep(peakLine()))
      // 余额、今日、上下文各占一行，避免「今日 -¥0.10」在减号处被折断
      for (const p of parts) lines.push(keep(p).replace(/-/g, '\u2011'))
      return lines.join('\n')
    }

    function applyPrefsToUI() {
      const set = (key, on) => {
        const row = menu.querySelector('[data-k="' + key + '"]')
        if (!row) return
        row.dataset.on = on ? '1' : '0'
        const val = row.querySelector('.val')
        if (val && !val.classList.contains('sw')) val.textContent = on ? '开' : '关'
      }
      set('boot', prefs.boot !== false)
      set('theme', prefs.theme !== false)
      set('wallpaper', prefs.wallpaper !== false)
      set('bubble', prefs.bubble !== false)
      set('voice', prefs.voice !== false)
      set('voiceFx', prefs.voiceFx !== false)
      set('chime', prefs.chime !== false)
      set('restChime', prefs.restChime !== false)
      set('restReminder', prefs.restReminder !== false)
      set('focus', prefs.focus === true)
      set('balance', prefs.balance !== false)
      set('peak', prefs.peak !== false)
      const wpName = menu.querySelector('.wpname')
      if (wpName) wpName.textContent = currentWall().name + ' ›'
      const hkText = String(prefs.hotkey || 'Alt+Shift+D')
      const hkEl = menu.querySelector('.hk')
      if (hkEl) hkEl.textContent = hkText
      const footEl = menu.querySelector('.foot')
      if (footEl) footEl.title = hkText + ' 展开 / 收起悬浮球'
      for (const btn of menu.querySelectorAll('.seg.sz button')) {
        btn.dataset.sel = Math.abs(Number(btn.dataset.s) - scaleOf(prefs)) < 0.001 ? '1' : '0'
      }
      const ball = prefs.mode === 'ball'
      for (const btn of menu.querySelectorAll('.seg.mode button')) {
        btn.dataset.sel = (btn.dataset.m === 'ball') === ball ? '1' : '0'
      }
      const vol = Math.round((Number.isFinite(Number(prefs.volume)) ? Number(prefs.volume) : 0.85) * 100)
      if (slider) { slider.value = String(vol); slider.style.setProperty('--fill', vol + '%') }
      if (pctEl) pctEl.textContent = String(vol)
      for (const inp of menu.querySelectorAll('.cvol')) {
        const key = inp.dataset.cv
        const raw = Number(prefs[key])
        const v = Number.isFinite(raw) ? Math.max(0, Math.min(100, raw)) : (Number(inp.value) || 0)
        inp.value = String(v)
        const pct = inp.parentElement.querySelector('.pct')
        if (pct) pct.textContent = String(v)
        paintFill(inp)
      }
      const mv = Math.round((Number.isFinite(Number(prefs.musicVolume)) ? Number(prefs.musicVolume) : 0.8) * 100)
      if (mvol) { mvol.value = String(mv); mpct.textContent = String(mv); paintFill(mvol) }
      paintMode()
      wrap.classList.toggle('ball', ball)
      wrap.classList.toggle('left', prefs.side === 'left')
      const s = Math.round(168 * scaleOf(prefs))
      wrap.style.setProperty('--s', s + 'px')
      wrap.style.width = s + 'px'
      const limit = Math.max(12, window.innerHeight - 120)
      const bottom = Math.min(limit, Math.max(12, Number(prefs.bottom) || 92))
      wrap.style.bottom = bottom + 'px'
      const px = Number(prefs.x)
      if (Number.isFinite(px) && px >= 0) {
        const maxX = Math.max(6, window.innerWidth - s - 6)
        const left = Math.min(Math.max(6, px), maxX)
        wrap.style.left = left + 'px'
        wrap.style.right = 'auto'
      } else {
        wrap.style[prefs.side === 'left' ? 'left' : 'right'] = '18px'
        wrap.style[prefs.side === 'left' ? 'right' : 'left'] = 'auto'
      }
    }

    async function savePrefs(patch) {
      localPrefsAt = Date.now()
      prefs = { ...prefs, ...patch }
      cachePrefs(prefs)
      applyPrefsToUI()
      try {
        await fetch(BASE + '/api/prefs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify(prefs),
        })
      } catch {}
    }

    function applyState(next) {
      const prev = state
      state = next
      const st = next.status || {}
      const usage = next.usage || {}

      // 服务端 prefs 为准；但本地刚写过设置时先等一会儿，避免回包把本地改动打回去
      if (next.prefs && typeof next.prefs === 'object' && Date.now() - localPrefsAt > 6000) {
        const before = prefs
        const merged = { ...prefs, ...next.prefs }
        if (JSON.stringify(merged) !== JSON.stringify(prefs)) {
          prefs = merged
          cachePrefs(prefs)
          applyPrefsToUI()
          const themeChanged = (before.theme !== false) !== (prefs.theme !== false)
          const wallChanged = (before.wallpaper !== false) !== (prefs.wallpaper !== false)
            || before.wallpaperFile !== prefs.wallpaperFile
          if (themeChanged) { applyTheme(prefs.theme !== false); applyFavicon(prefs.theme !== false) }
          else if (wallChanged) applyWallpaper(prefs.wallpaper !== false && prefs.theme !== false)
        }
      }

      // 形态与服务端一致（悬浮球 = mode:'ball'，刷新后仍然保持）
      const wantBall = prefs.mode === 'ball'
      if (wantBall !== (uiMode === 'ball')) {
        setMode(wantBall ? 'ball' : 'full', true)
        // 由系统快捷键 / 悬浮球窗口切成悬浮球时也要播语音（页面内切换已在 setMode 里播过，不会走到这里）
        if (wantBall && prev && !inFocus()) {
          const echo = pick(ECHO_LINES)
          playFxLine(echo)
          say(echo.text, lastBudgetText, 4600)
        }
      }

      // 系统级悬浮球（独立窗口）在跑时，页面里的球让位；它被点击 / 右键时由这里响应
      const orbInfo = next.orb || {}
      const external = !!(orbInfo.running && prefs.mode === 'ball')
      wrap.classList.toggle('external', external)
      if (orbInfo.clickSeq && orbInfo.clickSeq !== lastOrbClick) {
        lastOrbClick = orbInfo.clickSeq
        wrap.classList.remove('external')
        setMode('full', false, true)
        const line = playSpecificVoice('dash')
        setSprite(line ? line.sprite : 'lock', 2400)
        say(line ? line.text : '我还在。', lastBudgetText, 5200)
      }
      if (orbInfo.menuSeq && orbInfo.menuSeq !== lastOrbMenu) {
        lastOrbMenu = orbInfo.menuSeq
        wrap.classList.remove('external')
        if (uiMode === 'ball') setMode('full', false, true)
        openMenu(true)
      }
      if (orbInfo.musicSeq && orbInfo.musicSeq !== lastOrbMusic) {
        lastOrbMusic = orbInfo.musicSeq
        wrap.classList.remove('external')
        if (uiMode === 'ball') setMode('full', false, true)
        openMusic(true)
      }
      const cmd = next.musicCmd || {}
      if (cmd.seq && cmd.seq !== lastMusicCmd) {
        lastMusicCmd = cmd.seq
        if (cmd.action === 'toggle') {
          if (musicAudio.src) {
            if (musicAudio.paused) musicAudio.play().catch(() => {})
            else musicAudio.pause()
          } else {
            // 迷你播放器没有载入曲目时：随机模式随机挑一首，其余从曲库第一首开始；曲库没加载过就先拉取
            const startTrack = () => {
              if (musicFiles.length) playIndex(shuffleOn() ? randomIndex(musicIndex) : 0)
            }
            if (musicFiles.length) startTrack()
            else loadMusicLibrary().then(startTrack)
          }
        } else if (cmd.action === 'next') {
          playNext()
        } else if (cmd.action === 'prev') {
          playPrev()
        } else if (cmd.action === 'mode') {
          const idx = Math.round(Number(cmd.value)) % PLAY_MODES.length
          savePrefs({ playMode: PLAY_MODES[Math.max(0, Math.min(PLAY_MODES.length - 1, idx))] })
          paintMode()
        } else if (cmd.action === 'seek') {
          const d = musicAudio.duration || 0
          const v = Number(cmd.value) || 0
          if (d > 0) musicAudio.currentTime = Math.min(d, Math.max(0, v))
        } else if (cmd.action === 'seekby') {
          seekBy(Number(cmd.value) || 0)
        } else if (cmd.action === 'volume') {
          const v = Math.min(1, Math.max(0, Number(cmd.value) || 0))
          savePrefs({ musicVolume: v })
          applyTrackVolume()
        }
      }

      // 状态胶囊
      let mode = 'idle'
      let label = '待机'
      if (st.waiting) {
        mode = 'wait'
        label = st.waiting.kind === 'approval' ? '等漂泊者同学授权' : '等漂泊者同学回答'
      } else if (st.tool) {
        mode = 'run'
        label = '工具 · ' + String(st.tool).slice(0, 14)
      } else if (st.running > 0) {
        mode = 'run'
        label = '忙碌中' + (st.running > 1 ? ' ×' + st.running : '')
      } else if (st.model) {
        label = '待机 · ' + String(st.model).replace(/^deepseek-/, '')
      }
      chip.dataset.mode = mode
      chipLabel.textContent = label
      statEl.textContent = label + (st.sessions ? ' · ' + st.sessions + ' 会话' : '')
      if (next.version) {
        const v = 'v' + String(next.version).replace(/^v/i, '')
        if (mv) {
          mv.textContent = v
          mv.title = '达妮娅插件版本 ' + String(next.version)
        }
      }

      // 工具调用时偶尔播一句战斗语音
      if (st.tool && st.tool !== lastToolName) {
        lastToolName = st.tool
        const nowMs = Date.now()
        if (nowMs - lastToolAt < 30000) toolStreak += 1
        else toolStreak = 1
        lastToolAt = nowMs
        // 连续工具调用达到 5 次：重任务开始，必定随机来一条共鸣解放
        if (toolStreak >= 5 && !ultFiredThisTurn && !inFocus()) {
          ultFiredThisTurn = true
          const ult = pick(ULT_LINES)
          playFxLine(ult)
          setSprite(ult.sprite, 3000)
          say(ult.text, '', 5600)
        } else if (!inFocus() && !st.waiting && nowMs - lastCombatAt > 10000) {
          const tool = String(st.tool).toLowerCase()
          const isExec = /pwsh|bash|shell|exec|write|edit|patch|subagent|workflow|generate|draw|image|music|download/.test(tool)
          const isScout = /read|grep|glob|search|fetch|scrape|inspect|browser|list|todo|web/.test(tool)
          if (isExec && Math.random() < 0.3) {
            lastCombatAt = nowMs
            const line = pick(EXEC_LINES)
            playFxLine(line)
            say(line.text, '', 3600)
            setSprite(line.sprite || 'lock', 1800)
          } else if (isScout && Math.random() < 0.2) {
            lastCombatAt = nowMs
            const line = pick(SCOUT_LINES)
            playFxLine(line)
            say(line.text, '', 3200)
            setSprite(line.sprite || 'lock', 1600)
          }
        }
      } else if (!st.tool) {
        lastToolName = ''
      }
      if (!st.turnActive) {
        toolStreak = 0
        ultFiredThisTurn = false
      }

      // 休息提醒：连续忙 30 分钟，或页面开了 90 分钟
      const nowMs = Date.now()
      if (prefs.restReminder !== false && !inFocus()) {
        const busyNow = (st.running > 0) || !!st.tool
        if (busyNow) {
          if (!busySince) busySince = nowMs
        } else {
          busySince = 0
        }
        const busyLong = busySince && nowMs - busySince >= 30 * 60 * 1000
        const sessionLong = nowMs - pageStart >= 90 * 60 * 1000 && nowMs - restNotifiedAt >= 90 * 60 * 1000
        if (busyLong || sessionLong) {
          restNotifiedAt = nowMs
          busySince = nowMs
          say('已经忙了很久了，起来活动一下吧。', lastBudgetText, 8000)
          setSprite('coffee', 4200)
          playRestChime()
        }
      }
      orb.dataset.mode = mode
      orb.classList.toggle('waiting', !!st.waiting)
      orb.title = st.waiting
        ? (st.waiting.kind === 'approval' ? '达妮娅 · 正在等你授权' : '达妮娅 · 正在等你回答')
        : '达妮娅 · 一键唤起'

      const budget = budgetLine(next)
      if (budget !== lastBudgetText) {
        lastBudgetText = budget
        if (bubble.classList.contains('on')) bubbleMeta.textContent = budget
      }

      // 过渡表现
      if (!prev) {
        lastPermFull = st.permFullAt || 0
        if (!greetShown && !inFocus()) {
          greetShown = true
          // 开场已经播过一句语音，进来后不再重复播放；按系统时间问好，太晚就催睡
          setTimeout(() => {
            setSprite('greet', 2400)
            const hour = new Date().getHours()
            const part = hour >= 5 && hour < 11 ? '早上'
              : hour >= 11 && hour < 14 ? '中午'
                : hour >= 14 && hour < 18 ? '下午'
                  : '晚上'
            say('漂泊者同学，' + part + '好呀。', lastBudgetText, 4200)
            if (hour >= 23 || hour < 5) {
              setTimeout(() => {
                const label = hour === 0 ? '零点' : hour + ' 点'
                setSprite('sleepy', 3200)
                say('已经 ' + label + '了，早点睡吧。', lastBudgetText, 7000)
              }, 4600)
            }
          }, 700)
          setTimeout(() => {
            const more = $('.more')
            if (more) {
              more.classList.add('hint')
              setTimeout(() => more.classList.remove('hint'), 9000)
            }
            if (!hintShown && uiMode === 'full') {
              hintShown = true
              say('右键我，或者点右上角的 ⋯，可以调整开机 CG、主题和小人。', '', 7000)
            }
          }, 7800)
        }
      } else {
        const pt = prev.status || {}
        if (st.turnActive && !pt.turnActive && !inFocus() && Math.random() < 0.3) {
          const line = pick(ENTER_LINES)
          playFxLine(line)
          say(line.text, '', 4200)
          setSprite(line.sprite, 2200)
        }
        if (st.permFullAt && st.permFullAt !== lastPermFull) {
          lastPermFull = st.permFullAt
          // 切到完全权限：语音由 Host 直接播放（与确认提示音同一条链路，干活时也能准时响），
          // 页面只同步字幕和表情；旧版 Host 还没重启时退化为页面播放
          if (!inFocus()) {
            const hostLine = (st.permUlt && st.permUlt.text) ? st.permUlt : null
            const line = hostLine || pick(ULT_LINES)
            setSprite(line.sprite, 2800)
            if (!hostLine) playFxLine(line)
            say(line.text, '', 5200)
          }
        }
        if (st.errorAt && st.errorAt !== pt.errorAt) {
          // 报错优先于「本轮完成」，避免同一次状态更新里错误语音被吞掉
          const line = pick(ERROR_LINES)
          setSprite(line ? line.sprite : 'crash', 4600)
          if (!inFocus()) {
            playFxLine(line)
            say(line ? line.text : pick(LINES.crash), budget, 6500)
          }
        } else if (st.lastTurn && st.lastTurn.at && (!pt.lastTurn || pt.lastTurn.at !== st.lastTurn.at)) {
          // 一轮结束：在「拓展了新的可能性」和「好了」之间随机一句，属于功能语音
          const line = playSpecificVoice(Math.random() < 0.5 ? 'break1' : 'leisure3')
          setSprite(line && line.sprite ? line.sprite : 'star', 5200)
          say(line ? line.text : pick(LINES.star), '本轮 ' + fmtTokens(st.lastTurn.tokens) + ' tokens · ' + budget, 7000)
        } else if (st.waiting && !pt.waiting) {
          setSprite('doubt', 0)
          say(pick(LINES.doubt), budget, 7000)
        } else if (st.tool && st.tool !== pt.tool) {
          setSprite(st.tool === 'bash' ? 'lock' : 'standby', 3600)
        } else if (st.running > 0 && !(pt.running > 0)) {
          setSprite('calc', 0)
          say('（达妮娅吹出一串泡泡，开始干活。）', '', 4500)
        }
      }

      // 常态表情（临时表情未过期时不动）
      if (Date.now() > holdUntil) {
        if (st.waiting) setSprite('doubt', 0)
        else if (st.tool) setSprite(st.tool === 'bash' ? 'lock' : 'standby', 0)
        else if (st.running > 0) setSprite('calc', 0)
        else setSprite('idle', 0)
      }
    }

    function setOffline() {
      chip.dataset.mode = 'idle'
      chipLabel.textContent = '连接中断'
      statEl.textContent = '读不到 Host 状态'
    }

    // 拖拽：左右上下都跟手，松手后记住位置；小人本体与悬浮球共用一套。
    function bindDrag(el, onTap) {
      el.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return
        moved = false
        suppressTap = false
        const rect = wrap.getBoundingClientRect()
        dragging = {
          id: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          bottom: Number(prefs.bottom) || 92,
          left: rect.left,
          width: Math.round(rect.width) || 168,
          side: prefs.side === 'left' ? 'left' : 'right',
        }
        wrap.classList.add('dragging')
        try { el.setPointerCapture(e.pointerId) } catch {}
        if (el === stage) setSprite('grab', 0)
        clearTimeout(pressTimer)
        pressTimer = setTimeout(() => {
          if (moved) return
          suppressTap = true
          openMenu(true)
        }, 520)
      })

      el.addEventListener('pointermove', (e) => {
        if (!dragging || e.pointerId !== dragging.id) return
        const dx = e.clientX - dragging.x
        const dy = e.clientY - dragging.y
        if (!moved && Math.abs(dx) + Math.abs(dy) > 5) {
          moved = true
          clearTimeout(pressTimer)
          // 真正开始拖动时才出声，一次拖动只响一次
          if (el === stage && !dragVoicePlayed && !inFocus()) {
            dragVoicePlayed = true
            const line = VOICE_LINES.find((l) => l.kind === 'drag')
            if (line) {
              playLine(line)
              say(line.text, lastBudgetText, 3600)
            }
          }
        }
        if (!moved) return
        const nextBottom = Math.min(
          Math.max(12, dragging.bottom - dy),
          Math.max(12, window.innerHeight - 120),
        )
        const maxLeft = Math.max(6, window.innerWidth - dragging.width - 6)
        const nextLeft = Math.min(Math.max(6, dragging.left + dx), maxLeft)
        const side = nextLeft + dragging.width / 2 < window.innerWidth / 2 ? 'left' : 'right'
        wrap.style.left = nextLeft + 'px'
        wrap.style.right = 'auto'
        wrap.style.bottom = nextBottom + 'px'
        wrap.classList.toggle('left', side === 'left')
        dragging.next = { left: nextLeft, bottom: nextBottom, side }
      })

      const end = (e) => {
        if (!dragging) return
        const info = dragging
        dragging = null
        dragVoicePlayed = false
        wrap.classList.remove('dragging')
        clearTimeout(pressTimer)
        if (moved && info.next) {
          savePrefs({ x: Math.round(info.next.left), bottom: Math.round(info.next.bottom), side: info.next.side })
          if (!inFocus() && Math.random() < 0.35) {
            const line = VOICE_LINES.find((l) => l.kind === 'drop')
            if (line) {
              playLine(line)
              say(line.text, lastBudgetText, 4200)
              setSprite(line.sprite, 2000)
            }
          }
        } else if (!moved && !suppressTap && onTap) {
          onTap()
        }
        if (e && e.pointerId != null) { try { el.releasePointerCapture(e.pointerId) } catch {} }
      }
      el.addEventListener('pointerup', end)
      el.addEventListener('pointercancel', end)
    }

    bindDrag(stage, () => {
      if (inFocus()) return
      const line = playClickVoice()
      say(line ? line.text : pick(LINES.idle), lastBudgetText, 5200)
      setSprite(line ? line.sprite : pick(['wake', 'meal', 'drink']), 3000)
    })
    bindDrag(orb, () => {
      setMode('full', false, true)
      if (inFocus()) return
      const line = playSpecificVoice('dash')
      setSprite(line ? line.sprite : 'lock', 2400)
      say(line ? line.text : '我还在。', lastBudgetText, 5200)
    })
    orb.addEventListener('contextmenu', (e) => { e.preventDefault(); openMenu(true) })

    // 菜单
    function showPage(name) {
      for (const p of menu.querySelectorAll('.page')) {
        p.classList.toggle('hidden', p.dataset.page !== name)
      }
      menu.scrollTop = 0
      if (typeof fitMenu === 'function') fitMenu()
    }
    // 分组折叠
    const GROUP_KEY = 'mn.groups.collapsed'
    let collapsedGroups = []
    try { collapsedGroups = JSON.parse(localStorage.getItem(GROUP_KEY) || '[]') } catch {}
    if (!Array.isArray(collapsedGroups)) collapsedGroups = []
    function groupRows(grp) {
      const rows = []
      let el = grp.nextElementSibling
      while (el && !el.classList.contains('grp') && !el.classList.contains('page')) {
        rows.push(el)
        el = el.nextElementSibling
      }
      return rows
    }
    function applyGroupState(grp) {
      const hide = collapsedGroups.includes(grp.dataset.grp)
      grp.classList.toggle('collapsed', hide)
      for (const row of groupRows(grp)) row.classList.toggle('g-hide', hide)
    }
    for (const grp of menu.querySelectorAll('.grp')) {
      applyGroupState(grp)
      grp.addEventListener('click', () => {
        const name = grp.dataset.grp
        if (!name) return
        const at = collapsedGroups.indexOf(name)
        if (at >= 0) collapsedGroups.splice(at, 1)
        else collapsedGroups.push(name)
        try { localStorage.setItem(GROUP_KEY, JSON.stringify(collapsedGroups)) } catch {}
        applyGroupState(grp)
        fitMenu()
      })
    }
    function openMenu(force) {
      const on = typeof force === 'boolean' ? force : !menu.classList.contains('on')
      menu.classList.toggle('on', on)
      if (on) showPage('main')
      fitMenu()
      positionBubble()
    }

    // 面板防遮挡：小人靠近窗口顶部时，面板向上展开会超出视口被裁掉，这里把它挪回可视区域
    function fitMenu() {
      menu.style.bottom = ''
      menu.style.maxHeight = ''
      if (!menu.classList.contains('on')) return
      const M = 8
      // 窗口右上角的最小化/最大化/关闭按钮是系统原生绘制在网页之上的，z-index 盖不住，只能避开
      let T = 40
      try {
        const wco = navigator.windowControlsOverlay
        if (wco && wco.visible) {
          const tr = wco.getTitlebarAreaRect()
          if (tr && tr.height > 0) T = Math.ceil(tr.y + tr.height) + M
        }
      } catch {}
      const H = window.innerHeight
      const r = menu.getBoundingClientRect()
      const h = r.height
      const top = r.bottom - h
      if (top >= T && r.bottom <= H - M) return
      const cs = parseFloat(getComputedStyle(menu).bottom) || 0
      let bottomPx = r.bottom
      if (top < T) bottomPx = r.bottom + (T - top) // 向下挪，避开标题栏按钮
      if (bottomPx > H - M) bottomPx = H - M // 不超出底部
      menu.style.bottom = (cs - (bottomPx - r.bottom)) + 'px'
      const avail = bottomPx - T
      if (h > avail) menu.style.maxHeight = Math.max(160, Math.floor(avail)) + 'px'
    }
    window.addEventListener('resize', () => { fitMenu(); positionBubble() })

    // 气泡避让：菜单/唱片机展开时，把气泡贴到面板上方（上方空间不足时贴屏幕顶部），不被面板挡住
    function positionBubble() {
      const panel = menu.classList.contains('on') ? menu : (musicEl && musicEl.classList.contains('on') ? musicEl : null)
      if (!panel) {
        wrap.classList.remove('panel-open')
        bubble.style.position = ''
        bubble.style.right = ''
        bubble.style.left = ''
        bubble.style.bottom = ''
        bubble.style.top = ''
        return
      }
      wrap.classList.add('panel-open')
      const r = panel.getBoundingClientRect()
      const W = window.innerWidth
      const H = window.innerHeight
      const bw = Math.min(268, bubble.offsetWidth || 268)
      bubble.style.position = 'fixed'
      bubble.style.top = ''
      // 面板打开时，气泡放在面板旁边、与面板底边对齐（靠近小人），不再顶到屏幕最上面
      bubble.style.bottom = Math.max(12, Math.round(H - r.bottom)) + 'px'
      if (r.left >= bw + 22) {
        bubble.style.left = ''
        bubble.style.right = Math.round(W - r.left + 10) + 'px'
      } else {
        bubble.style.right = ''
        bubble.style.left = Math.min(W - bw - 12, Math.round(r.right + 10)) + 'px'
      }
    }
    window.addEventListener('resize', positionBubble)
    $('.more').addEventListener('click', (e) => { e.stopPropagation(); openMenu() })
    $('.more').addEventListener('pointerdown', (e) => { e.stopPropagation() })
    stage.addEventListener('contextmenu', (e) => { e.preventDefault(); openMenu(true) })
    document.addEventListener('pointerdown', (e) => {
      if (!menu.classList.contains('on')) return
      const path = e.composedPath ? e.composedPath() : []
      if (path.indexOf(host) < 0) openMenu(false)
    }, true)

    for (const row of menu.querySelectorAll('[data-k]')) {
      row.addEventListener('click', () => {
        const key = row.dataset.k
        const next = !(prefs[key] !== false)
        const patch = { [key]: next }
        if (key === 'theme') {
          applyTheme(next)
          applyFavicon(next)
          if (!next) { /* 壁纸随主题一起收起 */ }
        }
        if (key === 'wallpaper') applyWallpaper(next && prefs.theme !== false)
        savePrefs(patch)
        if (key === 'voice') {
          if (!next) {
            try { if (clickAudio) clickAudio.pause() } catch {}
            try { if (bootAudio) bootAudio.pause() } catch {}
          } else if (!inFocus()) {
            playClickVoice()
          }
        }
        if (key === 'bubble' && next) say(pick(LINES.greet), lastBudgetText, 5200)
      })
    }
    for (const btn of menu.querySelectorAll('.seg.sz button')) {
      btn.addEventListener('click', () => savePrefs({ scale: Number(btn.dataset.s) }))
    }
    if (slider) {
      slider.addEventListener('input', () => {
        const v = Math.max(0, Math.min(100, Number(slider.value) || 0))
        prefs = { ...prefs, volume: v / 100 }
        cachePrefs(prefs)
        if (pctEl) pctEl.textContent = String(v)
        slider.style.setProperty('--fill', v + '%')
        applyVolume()
      })
      slider.addEventListener('change', () => {
        savePrefs({ volume: (Number(slider.value) || 0) / 100 })
      })
    }
    // 两个提示音的音量滑条：拖动即时生效（0 = 静音），松手时保存
    for (const inp of menu.querySelectorAll('.cvol')) {
      const key = inp.dataset.cv
      const pct = inp.parentElement.querySelector('.pct')
      inp.addEventListener('input', () => {
        const v = Math.max(0, Math.min(100, Number(inp.value) || 0))
        prefs = { ...prefs, [key]: v }
        cachePrefs(prefs)
        if (pct) pct.textContent = String(v)
        paintFill(inp)
        if (key === 'chimeVolume') lastChimeAt = 0
        else if (key === 'restVolume') lastRestChimeAt = 0
      })
      inp.addEventListener('change', () => {
        savePrefs({ [key]: Math.max(0, Math.min(100, Number(inp.value) || 0)) })
      })
    }
    for (const btn of menu.querySelectorAll('.seg.mode button')) {
      btn.addEventListener('click', () => {
        setMode(btn.dataset.m)
        openMenu(false)
      })
    }
    const hotkeyRow = menu.querySelector('[data-act="hotkey"]')
    if (hotkeyRow) {
      hotkeyRow.addEventListener('click', () => {
        hotkeyCapturing = true
        if (hkVal) hkVal.textContent = '按下组合键…'
      })
    }
    const chatRow = menu.querySelector('[data-act="chat"]')
    if (chatRow) {
      chatRow.addEventListener('click', () => {
        openMenu(false)
        const total = STORY_LINES.length
        const idx = lastStoryIndex < 0
          ? Math.floor(Math.random() * total)
          : (total > 1 ? (lastStoryIndex + 1 + Math.floor(Math.random() * (total - 1))) % total : 0)
        lastStoryIndex = idx
        const line = STORY_LINES[idx]
        playLine(line)
        say(line.text, '—— 达妮娅的独白', 33000)
        setSprite(line.sprite, 8000)
      })
    }
    const cgvRow = menu.querySelector('[data-act="cgview"]')
    if (cgvRow) {
      cgvRow.addEventListener('click', () => {
        openMenu(false)
        openCgv(cgvIndex)
      })
    }
    const orbPageRow = menu.querySelector('[data-act="appearance"]')
    if (orbPageRow) {
      orbPageRow.addEventListener('click', () => showPage('appearance'))
    }
    const soundPageRow = menu.querySelector('[data-act="soundpage"]')
    if (soundPageRow) {
      soundPageRow.addEventListener('click', () => showPage('sound'))
    }
    const pbacks = menu.querySelectorAll('.pback')
    for (const b of pbacks) b.addEventListener('click', () => showPage('main'))
    menu.querySelector('[data-act="reset"]').addEventListener('click', () => {
      savePrefs({ side: 'right', bottom: 92, x: -1 })
      openMenu(false)
    })
    menu.querySelector('[data-act="collapse"]').addEventListener('click', () => {
      openMenu(false)
      setMode('ball')
    })
    const orbResetRow = menu.querySelector('[data-act="orbreset"]')
    if (orbResetRow) {
      orbResetRow.addEventListener('click', async () => {
        openMenu(false)
        try { await fetch(BASE + '/api/orb/restart', { method: 'POST', credentials: 'same-origin' }) } catch {}
      })
    }
    menu.querySelector('[data-act="music"]').addEventListener('click', () => {
      openMenu(false)
      openMusic(true)
    })

    // [本地修改] 壁纸选择（外观子页内）
    const wallNextRow = menu.querySelector('[data-act="wallnext"]')
    if (wallNextRow) {
      wallNextRow.addEventListener('click', () => {
        const list = wallChoices()
        const idx = list.findIndex((c) => c.file === currentWall().file)
        const next = list[(idx + 1) % list.length]
        savePrefs({ wallpaperFile: next.file === list[0].file ? '' : next.file })
        applyWallpaper(prefs.wallpaper !== false && prefs.theme !== false)
        if (prefs.wallpaper === false) say('壁纸换成「' + next.name + '」了，打开「星海壁纸」开关就能看到。', lastBudgetText, 4200)
      })
    }
    const wallPickRow = menu.querySelector('[data-act="wallpick"]')
    if (wallPickRow) {
      let picking = false
      wallPickRow.addEventListener('click', async () => {
        if (picking) return
        picking = true
        say('请在弹出的窗口里选一张图片。', lastBudgetText, 4200)
        try {
          const res = await fetch(BASE + '/api/wallpaper/pick', { method: 'POST', credentials: 'same-origin' })
          const data = await res.json().catch(() => ({}))
          if (data && data.ok && data.file) {
            localPrefsAt = Date.now()
            prefs = { ...prefs, wallpaperFile: data.file, wallpaperCustom: data.file }
            cachePrefs(prefs)
            applyPrefsToUI()
            applyWallpaper(prefs.wallpaper !== false && prefs.theme !== false)
            say(prefs.wallpaper === false ? '图片换好了，打开「星海壁纸」开关就能看到。' : '壁纸换好了。', lastBudgetText, 4200)
          } else if (!(data && data.cancelled)) {
            say('换壁纸失败：' + ((data && (data.detail || data.error)) || '未知原因'), lastBudgetText, 5200)
          }
        } catch (err) {
          say('换壁纸失败：' + String((err && err.message) || err), lastBudgetText, 5200)
        } finally {
          picking = false
        }
      })
    }

    // 试听休息提示音（提示音子页内）：按当前滑条音量播放，保留菜单方便反复试听
    const restChimeRow = menu.querySelector('[data-act="restchime"]')
    if (restChimeRow) {
      restChimeRow.addEventListener('click', () => {
        if (!(Number(prefs.restVolume === undefined ? 10 : prefs.restVolume) > 0)) {
          say('休息提示音现在是静音，把滑条调大再试听。', lastBudgetText, 3600)
          return
        }
        lastRestChimeAt = 0
        playRestChime()
        say('这是休息提醒的提示音。', lastBudgetText, 4200)
        setSprite('coffee', 3600)
      })
    }
    // 试听确认提示音（提示音子页内）：按当前滑条音量播放
    const previewChimeRow = menu.querySelector('[data-act="previewChime"]')
    if (previewChimeRow) {
      previewChimeRow.addEventListener('click', () => {
        if (!(Number(prefs.chimeVolume === undefined ? 30 : prefs.chimeVolume) > 0)) {
          say('确认提示音现在是静音，把滑条调大再试听。', lastBudgetText, 3600)
          return
        }
        lastChimeAt = 0
        playChime()
      })
    }

    // 删除对话：输入会话 ID → 点两次确认 → 由 Host 删除该会话的日志与缓存
    const dsRow = menu.querySelector('[data-act="delsession"]')
    const dsInput = $('.dsin')
    const dsGo = $('.dsgo')
    const dsMsg = $('.dsmsg')
    let dsArmedAt = 0
    const delErrors = {
      'live-session': '该会话正在使用中，先把对话关掉（或重启 DSH）再删。',
      'not-found': '找不到这个会话，检查 ID 是否正确。',
      'invalid-id': '会话 ID 格式不对。',
    }
    if (dsRow) {
      dsRow.addEventListener('click', () => {
        openMenu(true)
        showPage('delsession')
        if (dsInput) { dsInput.value = ''; dsInput.focus() }
        dsArmedAt = 0
        if (dsGo) dsGo.textContent = '删除'
        if (dsMsg) { dsMsg.textContent = '正在使用中的会话不能删除；删除后无法恢复。'; dsMsg.className = 'dsmsg' }
      })
    }
    if (dsGo && dsInput) {
      dsGo.addEventListener('click', async () => {
        const id = String(dsInput.value || '').trim()
        if (!id) {
          if (dsMsg) { dsMsg.textContent = '先粘贴会话 ID。'; dsMsg.className = 'dsmsg err' }
          return
        }
        const t = Date.now()
        if (t - dsArmedAt > 4000) {
          dsArmedAt = t
          dsGo.textContent = '再点一次确认'
          setTimeout(() => { if (Date.now() - dsArmedAt >= 4000) dsGo.textContent = '删除' }, 4300)
          return
        }
        dsArmedAt = 0
        dsGo.disabled = true
        dsGo.textContent = '删除中…'
        try {
          const res = await fetch(BASE + '/api/session/delete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ sessionId: id }),
          })
          const json = await res.json()
          if (!json.ok) throw new Error(delErrors[json.error] || json.detail || json.error || '删除失败')
          if (dsMsg) { dsMsg.textContent = '已删除，移除 ' + (json.removed || []).length + ' 项。'; dsMsg.className = 'dsmsg ok' }
          dsInput.value = ''
          say('对话已删除。', '', 3600)
        } catch (err) {
          if (dsMsg) { dsMsg.textContent = String((err && err.message) || err); dsMsg.className = 'dsmsg err' }
        } finally {
          dsGo.disabled = false
          dsGo.textContent = '删除'
        }
      })
    }

    let restartArmedAt = 0
    // 拉海洛方块
    const tetris = createTetris(shadow, {
      getBest: () => Number(prefs.tetrisBest) || 0,
      saveBest: (n) => { savePrefs({ tetrisBest: n }) },
      onEvent: (type, v) => {
        if (type === 'open') setSprite('tetris', 0)
        else if (type === 'close') {
          setSprite('idle', 0)
          if (v && v.score > 0) say('刚才那局 ' + v.score + ' 分' + (v.score >= v.best ? '，新纪录哦~' : '，最高 ' + v.best + ' 分。'), lastBudgetText, 4600)
        }
      },
    })
    const tetrisRow = menu.querySelector('[data-act="tetris"]')
    if (tetrisRow) tetrisRow.addEventListener('click', () => { openMenu(false); tetris.open() })
    const restartRow = menu.querySelector('[data-act="restart"]')
    const restartVal = restartRow ? restartRow.querySelector('.val') : null
    if (restartRow) {
      restartRow.addEventListener('click', () => {
        const now = Date.now()
        if (now - restartArmedAt > 4000) {
          restartArmedAt = now
          if (restartVal) restartVal.textContent = '再点一次'
          setTimeout(() => {
            if (restartVal && Date.now() - restartArmedAt >= 4000) restartVal.textContent = '⟳'
          }, 4300)
          return
        }
        restartArmedAt = 0
        if (restartVal) restartVal.textContent = '重启中…'
        say('要重启了。当前会话会中断。', '', 3000)
        fetch(BASE + '/api/restart', { method: 'POST', credentials: 'same-origin' })
          .then((r) => r.json())
          .then((j) => {
            if (!j || !j.ok) {
              if (restartVal) restartVal.textContent = '⟳'
              say('重启失败：' + ((j && (j.detail || j.error)) || '未知错误'), '', 6000)
            }
          })
          .catch(() => {})
      })
    }

    let quitArmedAt = 0
    const quitRow = menu.querySelector('[data-act="quit"]')
    const quitVal = quitRow ? quitRow.querySelector('.val') : null
    if (quitRow) {
      quitRow.addEventListener('click', () => {
        const now = Date.now()
        if (now - quitArmedAt > 4000) {
          quitArmedAt = now
          if (quitVal) quitVal.textContent = '再点一次'
          setTimeout(() => {
            if (quitVal && Date.now() - quitArmedAt >= 4000) quitVal.textContent = '⏻'
          }, 4300)
          return
        }
        quitArmedAt = 0
        if (quitVal) quitVal.textContent = '退出中…'
        say('要退出 DSH 了。', '', 2500)
        fetch(BASE + '/api/quit', { method: 'POST', credentials: 'same-origin' })
          .then((r) => r.json())
          .then((j) => {
            if (!j || !j.ok) {
              if (quitVal) quitVal.textContent = '⏻'
              say('退出失败：' + ((j && (j.detail || j.error)) || '未知错误'), '', 6000)
            }
          })
          .catch(() => {})
      })
    }

    function setMode(next, silent, quiet) {
      uiMode = next === 'ball' ? 'ball' : 'full'
      const ball = uiMode === 'ball'
      stage.classList.toggle('hidden', ball)
      chip.classList.toggle('hidden', ball)
      orb.classList.toggle('hidden', !ball)
      wrap.classList.toggle('ball', ball)
      menu.classList.remove('on')
      positionBubble()
      if (!silent) savePrefs({ mode: uiMode })
      if (!ball && !silent && !quiet && !inFocus()) {
        setSprite('greet', 2200)
        const spoken = playClickVoice()
        say(spoken ? spoken.text : '我还在。', lastBudgetText, 4200)
      }
      if (ball && !silent) {
        // 切到悬浮球：echo1 / echo2 各 50%
        const echo = pick(ECHO_LINES)
        playFxLine(echo)
        say(echo.text, lastBudgetText, 4600)
      }
    }

    // 快捷键：可在设置里自定义，默认 Alt+Shift+D
    function parseHotkey(str) {
      const out = { ctrl: false, alt: false, shift: false, meta: false, key: '' }
      for (const part of String(str || '').split('+').map((s) => s.trim()).filter(Boolean)) {
        const low = part.toLowerCase()
        if (low === 'ctrl' || low === 'control') out.ctrl = true
        else if (low === 'alt') out.alt = true
        else if (low === 'shift') out.shift = true
        else if (low === 'meta' || low === 'cmd' || low === 'super') out.meta = true
        else out.key = part.toUpperCase()
      }
      return out
    }
    function matchHotkey(e) {
      const hk = parseHotkey(prefs.hotkey || 'Alt+Shift+D')
      if (!hk.key) return false
      const key = (e.key || '').length === 1 ? e.key.toUpperCase() : e.key
      return hk.ctrl === e.ctrlKey && hk.alt === e.altKey && hk.shift === e.shiftKey && hk.meta === e.metaKey && hk.key === key
    }
    function comboFromEvent(e) {
      const key = e.key || ''
      if (['Control', 'Alt', 'Shift', 'Meta'].includes(key)) return ''
      const mods = []
      if (e.ctrlKey) mods.push('Ctrl')
      if (e.altKey) mods.push('Alt')
      if (e.shiftKey) mods.push('Shift')
      if (e.metaKey) mods.push('Meta')
      let k = key.length === 1 ? key.toUpperCase() : key
      if (!mods.length && !/^F\d{1,2}$/i.test(key)) return ''
      return mods.concat([k]).join('+')
    }

    document.addEventListener('keydown', (e) => {
      lastUserAction = Date.now()
      if (cgv.classList.contains('on')) {
        if (e.key === 'Escape') { e.preventDefault(); closeCgv(); return }
        if (e.key === 'ArrowLeft') { e.preventDefault(); cgShow(cgvIndex - 1, true); return }
        if (e.key === 'ArrowRight') { e.preventDefault(); cgShow(cgvIndex + 1, true); return }
      }
      if (hotkeyCapturing) {
        e.preventDefault()
        e.stopPropagation()
        if (e.key === 'Escape') {
          hotkeyCapturing = false
          if (hkVal) hkVal.textContent = String(prefs.hotkey || 'Alt+Shift+D')
          return
        }
        const combo = comboFromEvent(e)
        if (!combo) return
        hotkeyCapturing = false
        prefs = { ...prefs, hotkey: combo }
        savePrefs({ hotkey: combo })
        if (hkVal) hkVal.textContent = combo
        say('快捷键改成 ' + combo + ' 了。', lastBudgetText, 3600)
        return
      }
      const t = e.target
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return
      if (matchHotkey(e)) {
        e.preventDefault()
        setMode(uiMode === 'ball' ? 'full' : 'ball')
      }
    })

    // 空闲小动作
    setInterval(() => {
      if (uiMode === 'ball' || dragging) return
      if (Date.now() < holdUntil) return
      if (!state || !state.status) return
      const st = state.status
      if (st.running > 0 || st.tool || st.waiting) return
      if (document.visibilityState !== 'visible') return
      // 长时间没互动时，偶尔播一段剧情独白
      if (!inFocus() && prefs.voice !== false && Date.now() - lastStoryAt > 15 * 60 * 1000 && Date.now() - lastUserAction > 12 * 60 * 1000 && Math.random() < 0.35) {
        let idx = Math.floor(Math.random() * STORY_LINES.length)
        if (STORY_LINES.length > 1 && idx === lastStoryIndex) idx = (idx + 1) % STORY_LINES.length
        lastStoryIndex = idx
        const line = STORY_LINES[idx]
        lastStoryAt = Date.now()
        playLine(line)
        say(line.text, '—— 达妮娅的独白', 33000)
        setSprite(line.sprite, 8000)
        return
      }
      const idleFor = Date.now() - (st.updatedAt || 0)
      if (idleFor > 6 * 60 * 1000) {
        setSprite('sleepy', 8000)
      } else {
        setSprite(pick(['wake', 'meal', 'drink']), 7000)
      }
    }, 46000)

    applyPrefsToUI()
    setMode(prefs.mode === 'ball' ? 'ball' : 'full', true)

    // 迁移旧版 localStorage 里的 CG 禁用列表到 Host 持久化（一次性）
    const migratedCgs = migrateCgsDisabled()
    if (migratedCgs) savePrefs({ cgsDisabled: migratedCgs })

    // 轮询：断线后每 8 秒自动重连，最多 3 次；之后停止，点状态条可手动重试（同样 3 次）
    const RETRY_MS = 8000
    const MAX_RETRIES = 3
    let polling = false
    let pollFailures = 0
    let retryCount = 0
    let pollTimer = 0
    async function poll() {
      if (polling) return
      polling = true
      clearTimeout(pollTimer)
      let ok = false
      let slow = false
      try {
        const ctrl = new AbortController()
        const guard = setTimeout(() => { try { ctrl.abort() } catch {} }, 12000)
        const res = await fetch(BASE + '/api/state', {
          cache: 'no-store',
          credentials: 'same-origin',
          signal: ctrl.signal,
        })
        clearTimeout(guard)
        if (!res.ok) throw new Error('http ' + res.status)
        const json = await res.json()
        serverReady = true
        pollFailures = 0
        retryCount = 0
        applyState(json)
        ok = true
      } catch (err) {
        // 超时通常只是 Host 被长任务（例如 MCP 读大文件）占住，不代表接口断了
        slow = !!(err && err.name === 'AbortError')
        if (slow) {
          chip.title = 'Host 正在忙，稍后自动同步'
        } else {
          pollFailures += 1
          // 单次失败先安静重试，连续两次才认为是真的断线，避免干活时频繁闪“连接中断”
          if (pollFailures >= 2) {
            setOffline()
            chipLabel.textContent = '连接中断'
            chip.title = '连接中断，点击手动重试'
          } else {
            chip.title = '同步稍慢，正在重试'
          }
        }
      } finally {
        polling = false
        if (ok) {
          pollTimer = setTimeout(poll, 1200)
        } else if (slow) {
          pollTimer = setTimeout(poll, 2000)
        } else if (pollFailures < 2) {
          pollTimer = setTimeout(poll, 2000)
        } else if (retryCount < MAX_RETRIES) {
          retryCount += 1
          chipLabel.textContent = '连接中断 · 重连中（' + retryCount + '/' + MAX_RETRIES + '）'
          chip.title = '第 ' + retryCount + ' 次自动重连，8 秒后重试'
          pollTimer = setTimeout(poll, RETRY_MS)
        } else {
          chipLabel.textContent = '连接中断 · 点击重试'
          chip.title = '自动重连已停止，点击手动重试'
        }
      }
    }
    poll()
    // 只有在“3 次都失败、已停止重试”之后，才在窗口重新可见/获得焦点时再试一次，
    // 避免像之前那样在重试过程中反复把计数重置成 1/3
    function wakeRetry() {
      if (polling) return
      if (pollFailures > 0 && retryCount >= MAX_RETRIES) {
        retryCount = 0
        poll()
      }
    }
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') wakeRetry() })
    window.addEventListener('focus', wakeRetry)
    // 断线时点状态条：手动重连（重置后同样是 3 次 × 8 秒）
    chip.addEventListener('click', () => {
      if (pollFailures <= 0) return
      retryCount = 0
      poll()
    })

    window.addEventListener('resize', () => {
      if (dragging) return
      const bottom = Number(prefs.bottom) || 92
      const limit = Math.max(12, window.innerHeight - 120)
      if (bottom > limit) {
        prefs = { ...prefs, bottom: limit }
        cachePrefs(prefs)
        applyPrefsToUI()
      }
    })

    // 主题随系统/DSH 设置变化时重新取色
    setInterval(() => {
      if (!themeApplied) return
      const light = detectLight()
      if (light !== isLight) applyTheme(true)
    }, 2400)

    return { setMode }
  }

  // -------------------------------------------------------------------------
  // 启动
  // -------------------------------------------------------------------------
  function boot() {
    // 主题先上，开机 CG 揭开时界面已经是达妮娅配色
    applyTheme(prefs.theme !== false)
    applyFavicon(prefs.theme !== false)

    const afterBoot = () => {
      try { createWidget() } catch (err) { console.warn('[dania] widget failed', err) }
    }
    try {
      runBoot(afterBoot)
    } catch (err) {
      console.warn('[dania] boot failed', err)
      try { window.__DN_READY__ = true } catch {}
      document.documentElement.removeAttribute('data-dn-boot')
      const seed = document.getElementById('dn-boot-style')
      if (seed) seed.remove()
      const overlay = document.getElementById('dn-boot')
      if (overlay) overlay.remove()
      afterBoot()
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true })
  else boot()
})()
