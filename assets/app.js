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
    // 状态胶囊以小人为中心对齐：右边缘先对到小人中线，再平移自身一半宽度（加了体力后胶囊变宽也居中）
    '.chip{align-self:flex-end;margin-right:calc(var(--s) / 2);transform:translateX(50%)}',
    '.wrap.left .chip{align-self:flex-start;margin-right:0;margin-left:calc(var(--s) / 2);transform:translateX(-50%)}',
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
    // 模型鉴别弹窗：粉色只标「重点」（结论、最像、首家家族），次要信息用冷灰蓝
    '.ww.vf .card{border-color:rgba(255,143,190,.24)}',
    '.ww.vf .ct{color:#c79ab4}',
    '.ww.vf .ct .vf-cur{color:#ffe3ef;font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:70%;text-align:right}',
    '.ww .vf-row{display:flex;align-items:center;gap:8px;margin:2px 0 8px}',
    '.ww .vf-row>span{flex:none;font-size:11px;color:#c79ab4}',
    '.ww .vf-sel{flex:1;min-width:0}',
    '.ww .vf-btns{display:flex;gap:6px}',
    '.ww .vf-btns .btn{flex:1;border:1px solid rgba(159,188,255,.34);background:rgba(159,188,255,.1);color:#cfd8ee}',
    '.ww .vf-btns .btn:hover:not(:disabled){border-color:rgba(255,143,190,.62);background:rgba(255,143,190,.16);color:#ffd2e5}',
    '.ww .vf-lib{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:8px;font-size:10px;color:#a98ba0}',
    '.ww .vf-lib .btn{padding:3px 8px;font-size:10px}',
    '.ww .vf-out .empty{padding:16px 4px;text-align:center;color:#b892a8;line-height:1.9;font-size:11.5px}',
    '.ww .vf-out .empty.err{color:#ff9d8a}',
    // 结论横幅：底色跟着结论走，正文冷白，重点徽章保留状态色
    '.ww .vf-hero{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;padding:9px 11px;border-radius:9px;border:1px solid rgba(255,143,190,.26);background:rgba(12,12,28,.55)}',
    '.ww .vf-hero.g{border-color:rgba(127,224,176,.34);background:linear-gradient(135deg,rgba(127,224,176,.11),rgba(12,12,28,.6))}',
    '.ww .vf-hero.v{border-color:rgba(198,164,255,.34);background:linear-gradient(135deg,rgba(198,164,255,.11),rgba(12,12,28,.6))}',
    '.ww .vf-hero.r{border-color:rgba(255,157,138,.36);background:linear-gradient(135deg,rgba(255,157,138,.11),rgba(12,12,28,.6))}',
    '.ww .vf-htxt{flex:1;min-width:0}',
    '.ww .vf-htitle{font-size:12px;line-height:1.55;font-weight:500;color:#f4e9f2;word-break:break-word}',
    '.ww .vf-hsub{margin-top:4px;font-size:10.5px;line-height:1.5;color:#c2a0b4;word-break:break-word}',
    '.ww .vf-hero>.tag{flex:none;margin-top:1px}',
    // 分节小标题
    '.ww .vf-sec{display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin:11px 0 6px;font-size:10px;letter-spacing:.14em;color:#c79ab4}',
    '.ww .vf-sec em{font-style:normal;letter-spacing:0;color:#a98ba0;font-variant-numeric:tabular-nums}',
    // 相似型号：左标签、左型号、右概率，三条竖线对齐
    '.ww .vf-cands{display:flex;flex-direction:column;gap:5px}',
    '.ww .vf-cand{display:grid;grid-template-columns:34px minmax(0,1fr) auto;align-items:center;gap:9px;padding:6px 10px;border-radius:8px;border:1px solid rgba(150,180,240,.1);background:rgba(12,12,28,.45)}',
    '.ww .vf-cand.is-top{border-color:rgba(255,143,190,.34);background:linear-gradient(135deg,rgba(255,143,190,.1),rgba(18,18,38,.6))}',
    '.ww .vf-rk{font-size:10px;color:#a98ba0}',
    '.ww .vf-cand.is-top .vf-rk{color:#e8a8c8}',
    '.ww .vf-mid{font-size:11.5px;color:#cfd8f0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.ww .vf-cand.is-top .vf-mid{color:#ffeef6;font-weight:500}',
    '.ww .vf-mp{font-size:11.5px;color:#9fb0cf;font-variant-numeric:tabular-nums}',
    '.ww .vf-cand.is-top .vf-mp{color:#ffb3d4;font-weight:600}',
    // 家族分布：名字 + 细条 + 概率，一行一条；只有首家吃粉色
    '.ww .vf-fams{display:flex;flex-direction:column;gap:6px}',
    '.ww .vf-fam{display:grid;grid-template-columns:68px minmax(0,1fr) 44px;align-items:center;gap:9px}',
    '.ww .vf-fn{font-size:11px;color:#9fb0cf;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.ww .vf-fam.is-top .vf-fn{color:#ffe3ef;font-weight:500}',
    '.ww .vf-bar{display:block;height:6px;border-radius:999px;background:rgba(120,150,210,.14);overflow:hidden}',
    '.ww .vf-bar i{display:block;height:100%;border-radius:999px;background:rgba(150,180,240,.36)}',
    '.ww .vf-fam.is-top .vf-bar i{background:linear-gradient(90deg,#ff9dc8,#b98cff)}',
    '.ww .vf-fp{text-align:right;font-size:11px;color:#7c8aa8;font-variant-numeric:tabular-nums}',
    '.ww .vf-fam.is-top .vf-fp{color:#ffb3d4;font-weight:600}',
    // 补充说明 + 页脚
    '.ww .vf-note{margin-top:9px;padding-top:7px;border-top:1px dashed rgba(255,143,190,.18);font-size:10.5px;line-height:1.65;color:#b892a8}',
    '.ww .vf-out .w-foot{margin-top:9px}',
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
  // -------------------------------------------------------------------------
  // [本地修改] 达妮娅 Galgame（AnimaVN）：控制面板「系统」分组 → 弹窗里嵌 AnimaVN
  // -------------------------------------------------------------------------
  const GALGAME_CSS = [
    '.gg{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%) scale(.97);z-index:2147482950;display:flex;flex-direction:column;',
    'width:min(1040px,92vw);height:min(720px,86vh);min-width:520px;min-height:380px;max-width:96vw;max-height:92vh;resize:both;overflow:hidden;',
    'border-radius:16px;border:1px solid rgba(255,143,190,.42);outline:none;',
    'background:linear-gradient(160deg,rgba(26,22,50,.98),rgba(8,10,22,.98));box-shadow:0 24px 70px rgba(0,0,0,.6),0 0 36px rgba(211,155,255,.14);',
    'opacity:0;pointer-events:none;transition:opacity .18s ease,transform .2s ease;',
    'font-family:"PingFang SC","Microsoft YaHei",system-ui,sans-serif;color:#ffe3ef;box-sizing:border-box}',
    '.gg.on{opacity:1;pointer-events:auto;transform:translate(-50%,-50%)}',
    // 沿用鸣潮助手弹窗的外框装饰：右上角一片淡化的达妮娅面板图
    '.gg::before{content:"";position:absolute;right:-40px;top:-30px;width:220px;height:160px;background:url(' + BASE + '/asset/panel-bg.webp) center 18%/cover;opacity:.16;',
    '-webkit-mask:radial-gradient(closest-side,#000,transparent);mask:radial-gradient(closest-side,#000,transparent);pointer-events:none}',
    '.gg-head{position:relative;flex:none;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 14px;cursor:move;user-select:none;',
    'border-bottom:1px solid rgba(255,143,190,.18)}',
    '.gg-title{display:flex;align-items:baseline;white-space:nowrap}',
    '.gg-title b{font-size:15px;font-weight:600;letter-spacing:.2em;background:linear-gradient(90deg,#ffa3cc,#c6a4ff 55%,#9d9cff);-webkit-background-clip:text;background-clip:text;color:transparent}',
    '.gg-title small{font-size:9px;letter-spacing:.24em;color:#c78aa9;margin-left:8px}',
    '.gg-acct{display:flex;align-items:center;gap:6px;font-size:10.5px;color:#9fb0cf;white-space:nowrap;min-width:0;overflow:hidden;text-overflow:ellipsis}',
    '.gg-who{display:flex;align-items:center;gap:6px;min-width:0;overflow:hidden;text-overflow:ellipsis}',
    '.gg-who img{width:20px;height:20px;border-radius:50%;border:1px solid rgba(255,143,190,.5);flex:none;display:block}',
    '.gg-reload{border:1px solid rgba(255,143,190,.4);background:rgba(255,143,190,.08);color:#ffd2e5;border-radius:8px;padding:2px 9px;font:inherit;font-size:10.5px;cursor:pointer;flex:none}',
    '.gg-reload:hover{background:rgba(255,143,190,.2)}',
    '.gg-x{border:0;background:transparent;color:#d99bbb;font-size:18px;line-height:1;cursor:pointer;padding:0 2px;margin-left:2px;flex:none}',
    '.gg-x:hover{color:#ffd2e5}',
    '.gg-body{position:relative;flex:1 1 auto;min-height:0;background:#0a0b12;overflow:hidden}',
    '.gg-frame{position:absolute;inset:0;width:100%;height:100%;border:0;background:#000;display:none}',
    '.gg.ready .gg-frame{display:block}',
    '.gg-load,.gg-set{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:24px;text-align:center;font-size:12px;color:#cfd8f0;box-sizing:border-box}',
    '.gg-set{display:none;align-items:stretch;text-align:left;gap:8px;padding:24px 28px}',
    '.gg.needcfg .gg-set{display:flex}',
    '.gg.needcfg .gg-load{display:none}',
    '.gg.ready .gg-load{display:none}',
    '.gg-tip{font-size:12px;color:#ffd2e5;letter-spacing:.08em;line-height:1.7}',
    '.gg-root{width:100%;padding:8px 10px;border-radius:9px;border:1px solid rgba(150,180,240,.22);background:rgba(10,14,30,.7);color:#fff;font:inherit;font-size:12px;outline:none;box-sizing:border-box}',
    '.gg-root:focus{border-color:rgba(255,143,190,.6)}',
    '.gg-row{display:flex;gap:8px}',
    '.gg-row button{padding:7px 16px;border-radius:9px;border:1px solid rgba(255,143,190,.45);background:rgba(255,143,190,.1);color:#ffd2e5;font:inherit;font-size:12px;cursor:pointer}',
    '.gg-row button:hover{background:rgba(255,143,190,.2)}',
    '.gg-msg{font-size:11px;color:#ff9d8a;min-height:16px;line-height:1.6;word-break:break-all}',
  ].join('')

  function createGalgame(root, hooks) {
    const el = document.createElement('div')
    el.className = 'gg'
    el.setAttribute('aria-hidden', 'true')
    el.innerHTML = '<div class="gg-head"><div class="gg-title"><b>达妮娅 Galgame</b><small>ANIMAVN · 视觉小说</small></div>' +
      '<div class="gg-acct"><span class="gg-who"><img src="' + BASE + '/asset/icon.png" alt="">达妮娅</span>' +
      '<button class="gg-reload" title="重新加载游戏页面">刷新</button><button class="gg-x" aria-label="关闭">×</button></div></div>' +
      '<div class="gg-body">' +
      '<div class="gg-load">正在打开 AnimaVN…</div>' +
      '<div class="gg-set"><div class="gg-tip">还没配置 AnimaVN 目录。填上 AnimaVN 仓库的根目录（里面有 AnimaBackend 和 frontend）。</div>' +
      '<input class="gg-root" type="text" spellcheck="false" autocomplete="off" placeholder="例如 F:\\dsh-downloads\\AnimaVN">' +
      '<div class="gg-row"><button class="gg-save">保存并打开</button></div><div class="gg-msg"></div></div>' +
      '<iframe class="gg-frame" title="达妮娅 Galgame" allow="autoplay; fullscreen; clipboard-read; clipboard-write"></iframe>' +
      '</div>'
    root.appendChild(el)
    const q = (s) => el.querySelector(s)
    const frame = q('.gg-frame')
    const rootInput = q('.gg-root')
    const msgEl = q('.gg-msg')
    const loadEl = q('.gg-load')
    const isOn = () => el.classList.contains('on')
    let currentUrl = ''
    let booting = false

    async function start() {
      if (booting) return
      booting = true
      el.classList.remove('needcfg')
      el.classList.remove('ready')
      loadEl.textContent = '正在启动 AnimaVN…'
      try {
        const res = await fetch(BASE + '/api/galgame/start', {
          method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}',
        })
        const data = await res.json().catch(() => null)
        if (!data || !data.ok) {
          if (data && data.code === 'unconfigured') {
            try {
              const st = await fetch(BASE + '/api/galgame/status', { credentials: 'same-origin' }).then((r) => r.json())
              rootInput.value = (st && st.root) || ''
            } catch {}
            msgEl.textContent = (data && data.error) || '还没配置 AnimaVN 目录'
            msgEl.className = 'gg-msg'
            el.classList.add('needcfg')
          } else {
            loadEl.textContent = '没启动起来：' + ((data && data.error) || '未知错误')
          }
          booting = false
          return
        }
        currentUrl = data.url || ('http://127.0.0.1:' + (data.port || 5181) + '/debug.html?play=1')
        if (frame.getAttribute('src') !== currentUrl) frame.setAttribute('src', currentUrl)
        el.classList.add('ready')
        try { hooks && hooks.onEvent && hooks.onEvent('open') } catch {}
      } catch (err) {
        loadEl.textContent = '启动失败：' + String((err && err.message) || err)
      }
      booting = false
    }
    function open() {
      el.classList.add('on')
      el.setAttribute('aria-hidden', 'false')
      if (el.classList.contains('ready') && currentUrl) return
      start()
    }
    function close() {
      el.classList.remove('on')
      el.setAttribute('aria-hidden', 'true')
      try { hooks && hooks.onEvent && hooks.onEvent('close') } catch {}
    }
    // 拖动标题栏移动弹窗
    const head = q('.gg-head')
    head.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return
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
      const up = () => { head.removeEventListener('pointermove', move); head.removeEventListener('pointerup', up) }
      head.addEventListener('pointermove', move)
      head.addEventListener('pointerup', up)
    })
    q('.gg-x').addEventListener('click', close)
    q('.gg-reload').addEventListener('click', () => {
      if (!currentUrl) return
      frame.setAttribute('src', currentUrl + (currentUrl.includes('?') ? '&' : '?') + '_r=' + Date.now())
    })
    q('.gg-save').addEventListener('click', async () => {
      const rootPath = rootInput.value.trim()
      if (!rootPath) { msgEl.textContent = '先填 AnimaVN 目录'; msgEl.className = 'gg-msg'; return }
      msgEl.textContent = '正在保存…'
      msgEl.className = 'gg-msg'
      try {
        const res = await fetch(BASE + '/api/galgame/config', {
          method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ root: rootPath }),
        })
        const data = await res.json().catch(() => null)
        if (!data || !data.ok) throw new Error((data && data.error) || '保存失败')
        msgEl.textContent = ''
        start()
      } catch (err) {
        msgEl.textContent = String((err && err.message) || err)
        msgEl.className = 'gg-msg'
      }
    })
    el.addEventListener('keydown', (e) => { if (e.key === 'Escape' && isOn()) { e.stopPropagation(); close() } })
    return { open, close, isOpen: isOn }
  }

  // -------------------------------------------------------------------------
  // [本地修改] 达妮娅 Galgame（原生前端）：标题页 / 角色选择 / 游戏 / 设置 / 调试台
  // 模型走 /dsh-dania/api/galgame；角色卡/立绘/背景/音乐来自素材库
  // -------------------------------------------------------------------------
  const GALGAME_API = BASE + '/api/galgame-native'
  const NAI_MODELS_CLIENT = ['nai-diffusion-5-curated', 'nai-diffusion-5-full', 'nai-diffusion-4-5-curated', 'nai-diffusion-4-5-full']
  const GALGAME_FONTS = {
    sans: '"PingFang SC","Microsoft YaHei",system-ui,sans-serif',
    serif: '"Noto Serif SC","Source Han Serif SC","Songti SC",SimSun,serif',
    round: '"YouYuan","Yuanti SC","PingFang SC",sans-serif',
    kai: '"KaiTi","STKaiti","Kaiti SC",serif',
  }

  const NATIVE_GALGAME_CSS = [
    '.ng{position:fixed;left:50%;top:calc(50% + 16px);transform:translate(-50%,-50%) scale(.97);z-index:2147482950;display:flex;flex-direction:column;',
    'width:min(1060px,92vw);height:min(730px,86vh);min-width:520px;min-height:380px;max-width:96vw;max-height:92vh;resize:both;overflow:hidden;',
    'border-radius:16px;border:1px solid rgba(255,143,190,.42);outline:none;',
    'background:linear-gradient(160deg,rgba(26,22,50,.98),rgba(8,10,22,.98));box-shadow:0 24px 70px rgba(0,0,0,.6),0 0 36px rgba(211,155,255,.14);',
    'opacity:0;pointer-events:none;transition:opacity .18s ease,transform .2s ease;',
    'font-family:"PingFang SC","Microsoft YaHei",system-ui,sans-serif;color:#ffe3ef;box-sizing:border-box}',
    '.ng.on{opacity:1;pointer-events:auto;transform:translate(-50%,-50%)}',
    '.ng.max{left:0;top:0;width:100vw;height:100vh;max-width:none;max-height:none;min-width:0;min-height:0;border-radius:0;border:0;resize:none}',
    '.ng.max.on{transform:none}',
    '.ng::before{content:"";position:absolute;right:-40px;top:-30px;width:220px;height:160px;background:url(' + BASE + '/asset/panel-bg.webp) center 18%/cover;opacity:.16;',
    '-webkit-mask:radial-gradient(closest-side,#000,transparent);mask:radial-gradient(closest-side,#000,transparent);pointer-events:none;z-index:0}',
    '.ng-head{position:relative;flex:none;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 14px;cursor:move;user-select:none;',
    'border-bottom:1px solid rgba(255,143,190,.18);z-index:9}',
    '.ng-title{display:flex;align-items:baseline;white-space:nowrap}',
    '.ng-title b{font-size:15px;font-weight:600;letter-spacing:.2em;background:linear-gradient(90deg,#ffa3cc,#c6a4ff 55%,#9d9cff);-webkit-background-clip:text;background-clip:text;color:transparent}',
    '.ng-title small{font-size:9px;letter-spacing:.24em;color:#c78aa9;margin-left:8px}',
    '.ng-acct{display:flex;align-items:center;gap:5px;font-size:10.5px;color:#9fb0cf;white-space:nowrap;min-width:0;overflow:hidden}',
    '.ng-who{display:flex;align-items:center;gap:6px;margin-right:2px}',
    '.ng-who img{width:20px;height:20px;border-radius:50%;border:1px solid rgba(255,143,190,.5);flex:none;display:block}',
    '.ng-tool{border:1px solid rgba(255,143,190,.3);background:rgba(255,143,190,.06);color:#ffd2e5;border-radius:8px;padding:2px 8px;font:inherit;font-size:10.5px;cursor:pointer;flex:none}',
    '.ng-tool:hover{background:rgba(255,143,190,.18)}',
    '.ng-maxbtn{padding:2px 6px}',
    '.ng-x{border:0;background:transparent;color:#d99bbb;font-size:18px;line-height:1;cursor:pointer;padding:0 2px;margin-left:2px;flex:none}',
    '.ng-x:hover{color:#ffd2e5}',
    '.ng-body{position:relative;flex:1 1 auto;min-height:0;overflow:hidden}',
    '.ng-screen{position:absolute;inset:0;display:none;flex-direction:column;overflow:hidden}',
    '.ng-screen.on{display:flex}',
    // 标题页
    '.ng-titlescreen{position:absolute;inset:0;overflow:hidden;background:#0c0b12}',
    '.ng-titlescreen.on{animation:ngTtIn .35s ease both}',
    '@keyframes ngTtIn{from{opacity:0}to{opacity:1}}',
    '.ng-tbg{position:absolute;inset:0;background:url(' + BASE + '/asset/dania-dawn.webp) center 30%/cover no-repeat;filter:brightness(.82) saturate(.95);transform:scale(1.03)}',
    '.ng-tt-sprite{position:absolute;right:1%;bottom:0;z-index:3;max-height:92%;max-width:62%;width:auto;height:auto;object-fit:contain;object-position:bottom center;cursor:pointer;user-select:none;-webkit-user-drag:none;filter:drop-shadow(0 16px 28px rgba(0,0,0,.28));transition:filter .2s ease}',
    '.ng-tt-sprite:hover{filter:drop-shadow(0 16px 28px rgba(0,0,0,.28)) brightness(1.03)}',
    '.ng-tt-sprite.small{height:min(46%,300px);max-height:none;width:auto}',
    '.ng-tt-sprite[src=""]{display:none}',
    '.ng-tveil{position:absolute;inset:0;z-index:1;background:linear-gradient(100deg,rgba(247,244,238,.96) 0%,rgba(247,244,238,.86) 24%,rgba(247,244,238,.4) 40%,transparent 54%);pointer-events:none}',
    '.ng-tpaperwrap{position:absolute;inset:0;z-index:2;filter:drop-shadow(6px 0 14px rgba(30,30,50,.35));pointer-events:none}',
    '.ng-tpaper{position:absolute;inset:0;background:#f7f4ee;clip-path:polygon(0 0,62% 0,36% 100%,0 100%)}',
    '.ng-tmap{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:.55}',
    '.ng-tcut{position:absolute;inset:0;z-index:2;background:var(--ng-accent,#a3577d);opacity:.65;clip-path:polygon(62% 0,calc(62% + 1px) 0,calc(36% + 1px) 100%,36% 100%);pointer-events:none}',
    '.ng-tframe{position:absolute;inset:18px;z-index:5;border:1px solid rgba(255,255,255,.6);outline:1px solid rgba(0,0,0,.12);outline-offset:4px;pointer-events:none}',
    '.ng-tframe i{position:absolute;width:12px;height:12px;margin:-6px;background:#fff;clip-path:polygon(50% 0,58% 42%,100% 50%,58% 58%,50% 100%,42% 58%,0 50%,42% 42%)}',
    '.ng-tframe i:nth-child(1){left:0;top:0}',
    '.ng-tframe i:nth-child(2){right:0;top:0;margin:-6px -6px 0 0}',
    '.ng-tframe i:nth-child(3){left:0;bottom:0;margin:0 0 -6px -6px}',
    '.ng-tframe i:nth-child(4){right:0;bottom:0;margin:0 -6px -6px 0}',
    '.ng-tlogo{position:absolute;left:7%;top:8.5%;z-index:6;width:min(46%,440px)}',
    '.ng-tlogo img{width:100%;height:auto;display:block;object-fit:contain;border:0;border-radius:0;box-shadow:none;filter:none}',
    '.ng-tmenu{position:absolute;left:8.6%;top:31%;z-index:6;display:flex;flex-direction:column;gap:0}',
    '.ng-tmenu button{position:relative;display:flex;align-items:baseline;gap:14px;padding:6px 12px 6px 26px;border:0;background:transparent;color:#1f1b26;cursor:pointer;text-align:left;font-family:inherit;transition:transform .25s ease,color .2s ease}',
    '.ng-tmenu button::before{content:"";position:absolute;left:10px;top:50%;width:4px;height:4px;margin-top:-2px;border-radius:50%;background:#c8c2cc;transition:opacity .2s}',
    '.ng-tmenu button:hover{transform:translateX(7px);color:var(--ng-accent,#a3577d)}',
    '.ng-tmenu button:hover::before{opacity:0}',
    '.ng-tmenu button:hover::after{content:"✦";position:absolute;left:4px;top:50%;transform:translateY(-50%);color:var(--ng-accent,#a3577d);font-size:13px}',
    '.ng-tmenu button:disabled{opacity:.32;cursor:default;transform:none}',
    '.ng-tmenu button:disabled::before{opacity:1}',
    '.ng-tmenu button span{font:700 25px/1.2 "Noto Serif SC","Source Han Serif SC","Songti SC",SimSun,serif;letter-spacing:.24em}',
    '.ng-tmenu button small{font:italic 500 12px/1 "Times New Roman",serif;letter-spacing:.14em;color:#8f8998}',
    '.ng-tmenu button.has-cont{flex-wrap:wrap;row-gap:2px}',
    '.ng-tmenu button.has-cont .ng-tsub-cont{flex-basis:100%}',
    '.ng-tmenu button .ng-tsub{font:500 12px/1.5 "Noto Sans SC","Microsoft YaHei",system-ui,sans-serif;letter-spacing:.06em;color:#6e6878}',
    '.ng-tmenu button .ng-tsub b{font:600 12px/1.5 "Noto Serif SC","Source Han Serif SC","Songti SC",SimSun,serif;letter-spacing:.08em;color:#3f3948}',
    '.ng-tmenu button .ng-tsub .sep{font:500 12px/1.5 "Noto Sans SC","Microsoft YaHei",sans-serif;color:#aea7b5;margin:0 4px}',
    '.ng-tmenu button .ng-tsub .ng-tsub-time{font:500 12px/1.5 "Noto Sans SC","Microsoft YaHei",sans-serif;letter-spacing:.06em;color:#6e6878}',
    '.ng-tmenu button .ng-tsub-card{margin-left:-6px;font-size:11px;color:#8f8998}',
    '.ng-tmenu button .ng-tsub:empty{display:none}',
    '.ng-tmenu button.minor span{font-size:18px;font-weight:500;letter-spacing:.2em}',
    '.ng-tmenu button.minor small{font-size:10.5px}',
    '.ng-tmenu hr{width:150px;margin:7px 0 7px 26px;border:0;border-top:1px dotted #c8c2cc}',
    '.ng-thint{position:absolute;right:6%;bottom:8%;z-index:7;width:min(30%,290px);display:flex;flex-direction:column;align-items:flex-start;gap:8px;padding:14px 18px 12px;border-radius:14px;background:#f7f4ee;box-shadow:inset 0 0 0 1px rgba(31,27,38,.08),0 6px 20px rgba(30,30,50,.2);color:#1f1b26}',
    '.ng-thintcard{font:500 14px/1.7 "Noto Serif SC","Source Han Serif SC","Songti SC",SimSun,serif;letter-spacing:.05em}',
    '.ng-thint button{padding:2px 0;border:0;background:transparent;color:#1f1b26;font:500 12px/1.6 "Noto Serif SC",serif;cursor:pointer}',
    '.ng-thint button:hover{color:var(--ng-accent,#a3577d)}',
    '.ng-tfoot{position:absolute;right:6%;bottom:3.4%;z-index:6;font:italic 500 10px/1 "Times New Roman",serif;letter-spacing:.28em;color:rgba(255,255,255,.86);text-shadow:0 1px 4px rgba(0,0,0,.4)}',
    '.ng-splash{position:absolute;inset:0;z-index:8;flex-direction:column;align-items:center;justify-content:center;gap:24px;background:#000;overflow:hidden;cursor:pointer}',
    '.ng-splash-lock{display:flex;align-items:center;justify-content:center;animation:ngSplashIn .9s ease both}',
    '.ng-splash-full{width:min(56%,600px);height:auto;display:block;object-fit:contain}',
    '@keyframes ngSplashIn{from{opacity:0;transform:scale(.94)}to{opacity:1;transform:scale(1)}}',
    '.ng-splash-foot{position:absolute;left:0;right:0;bottom:11%;text-align:center}',
    '.ng-splash-tap{font:500 15px/1 "Noto Serif SC","Songti SC",serif;letter-spacing:.3em;color:#d4d4dc}',
    '.ng-splash:not(.ready) .ng-splash-tap{opacity:.5;letter-spacing:.18em}',
    '.ng-splash.ready .ng-splash-tap{animation:ngSplashBreath 2.8s ease-in-out infinite}',
    '@keyframes ngSplashBreath{0%,100%{opacity:.35;text-shadow:0 0 0 rgba(255,255,255,0)}50%{opacity:1;text-shadow:0 0 10px rgba(255,255,255,.55),0 0 24px rgba(255,255,255,.25)}}',
    '.ng-splash.leaving .ng-splash-lock{animation:ngSplashOut .4s ease forwards}',
    '@keyframes ngSplashOut{to{opacity:0;transform:scale(1.08)}}',
    '.ng-whiteflash{position:absolute;inset:0;z-index:30;background:#fff;opacity:0;pointer-events:none;transition:opacity .35s ease}',
    '.ng-whiteflash.on{opacity:1}',
    // 角色选择
    '.ng-select{background:linear-gradient(160deg,rgba(18,16,38,.96),rgba(8,10,22,.98))}',
    '.ng-phead{flex:none;display:flex;align-items:center;gap:10px;padding:12px 16px;border-bottom:1px solid rgba(255,143,190,.16)}',
    '.ng-phead .ng-back{border:1px solid rgba(255,143,190,.3);background:rgba(255,143,190,.06);color:#ffd2e5;border-radius:8px;padding:3px 10px;font:inherit;font-size:11.5px;cursor:pointer}',
    '.ng-phead .ng-back:hover{background:rgba(255,143,190,.18)}',
    '.ng-phead b{font-size:16px;letter-spacing:.2em;color:#ffd6e8}',
    '.ng-phead .ng-psub{font-size:10px;letter-spacing:.24em;color:#c78aa9;text-transform:uppercase}',
    '.ng-searchin{margin-left:auto;width:200px;padding:5px 10px;border-radius:9px;border:1px solid rgba(150,180,240,.22);background:rgba(10,14,30,.6);color:#fff;font:inherit;font-size:12px;outline:none}',
    '.ng-searchin:focus{border-color:rgba(255,143,190,.6)}',
    '.ng-selectbody{flex:1 1 auto;min-height:0;display:flex;gap:14px;padding:14px 16px;overflow:hidden}',
    '.ng-cardgrid{flex:1 1 auto;min-width:0;overflow-y:auto;display:grid;grid-template-columns:repeat(auto-fill,minmax(132px,1fr));gap:10px;align-content:start;padding-right:4px}',
    '.ng-card{border:1px solid rgba(255,143,190,.22);background:rgba(255,255,255,.03);border-radius:12px;padding:8px;cursor:pointer;text-align:left;color:#f1e6f2;font-family:inherit;overflow:hidden;transition:border-color .15s ease,background .15s ease,transform .15s ease}',
    '.ng-card:hover{border-color:rgba(255,143,190,.55);background:rgba(255,143,190,.08);transform:translateY(-2px)}',
    '.ng-card.on{border-color:rgba(255,143,190,.85);box-shadow:0 0 0 1px rgba(255,143,190,.35),0 0 18px rgba(255,143,190,.2);background:rgba(255,143,190,.1)}',
    '.ng-cardimg{height:120px;border-radius:9px;background:rgba(6,8,18,.6) center/contain no-repeat;overflow:hidden;display:flex;align-items:center;justify-content:center;margin-bottom:6px}',
    '.ng-cardimg img{max-width:100%;max-height:100%;object-fit:contain;display:block}',
    '.ng-card b{display:block;font-size:13px;color:#ffe3ef;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.ng-card small{display:block;margin-top:2px;font-size:10px;color:#b58da6;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.ng-carddetail{width:270px;flex:none;display:flex;flex-direction:column;gap:8px;border-left:1px solid rgba(255,143,190,.14);padding-left:14px;overflow-y:auto}',
    '.ng-davatar{width:96px;height:96px;border-radius:14px;border:1px solid rgba(255,143,190,.45);object-fit:cover;background:rgba(6,8,18,.6)}',
    '.ng-dname{margin:2px 0 0;font-size:20px;letter-spacing:.14em;color:#ffe3ef;font-weight:600}',
    '.ng-dmeta{font-size:11px;color:#b58da6}',
    '.ng-dtags{display:flex;flex-wrap:wrap;gap:5px}',
    '.ng-dtags span{padding:1px 7px;border-radius:6px;border:1px solid rgba(255,143,190,.35);background:rgba(255,143,190,.08);color:#ffb3d4;font-size:10px}',
    '.ng-dnotes{margin:0;font-size:11.5px;line-height:1.8;color:#cfd8f0;white-space:pre-wrap;word-break:break-word}',
    '.ng-dstats{font-size:11px;color:#9fb0cf}',
    '.ng-dbtns{display:flex;gap:8px;margin-top:auto;padding-top:8px}',
    '.ng-dbtns button{flex:1;padding:8px 0;border-radius:9px;border:1px solid rgba(255,143,190,.45);background:rgba(255,143,190,.12);color:#ffd2e5;font:inherit;font-size:12px;cursor:pointer}',
    '.ng-dbtns button:hover{background:rgba(255,143,190,.22)}',
    // 游戏页
    '.ng-game{display:none;flex-direction:column}',
    '.ng-game.on{display:flex}',
    '.ng-gamebar{flex:none;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:6px 14px;background:rgba(10,12,24,.92);border-bottom:1px solid rgba(255,143,190,.12);font-size:11px;color:#cfd8f0}',
    '.ng-gamename{font-size:12.5px;letter-spacing:.14em;color:#ffd6e8}',
    '.ng-gameinfo{font-size:10px;color:#9fb0cf;margin-left:8px}',
    '.ng-gameact{display:flex;gap:6px;align-items:center}',
    '.ng-gameact button{border:1px solid rgba(255,143,190,.3);background:rgba(255,143,190,.06);color:#ffd2e5;border-radius:8px;padding:2px 9px;font:inherit;font-size:10.5px;cursor:pointer}',
    '.ng-gameact button:hover{background:rgba(255,143,190,.18)}',
    '.ng-gameact button.on{border-color:rgba(255,143,190,.8);background:rgba(255,143,190,.2);color:#fff}',
    '.ng-vcount{margin-left:10px;font-size:10px;color:#c78aa9}',
    '.ng-stage{position:relative;flex:1 1 auto;min-height:0;overflow:hidden;background:#0a0b12;cursor:pointer}',
    '.ng-bg{position:absolute;inset:-4%;background-size:cover;background-position:center;filter:brightness(.78) saturate(.95);transform:scale(1.03);opacity:0;transition:opacity .5s ease}',
    '.ng-bg.on{opacity:1}',
    '.ng-shade{position:absolute;inset:0;background:linear-gradient(180deg,rgba(8,10,22,.18) 0%,rgba(8,10,22,.02) 42%,rgba(8,10,22,.66) 100%);pointer-events:none}',
    '.ng-sprite{position:absolute;left:50%;bottom:12%;transform:translateX(-50%);max-height:88%;max-width:72%;object-fit:contain;',
    'filter:drop-shadow(0 18px 30px rgba(0,0,0,.55));opacity:0;transition:opacity .22s ease,transform .22s ease;pointer-events:none;user-select:none}',
    '.ng-sprite.on{opacity:1}',
    '.ng-sprite.bump{animation:ggbump .28s ease}',
    '@keyframes ggbump{0%{transform:translateX(-50%) scale(1)}40%{transform:translateX(-50%) translateY(-8px) scale(1.02)}100%{transform:translateX(-50%) scale(1)}}',
    '.ng-dialog{position:absolute;left:4%;right:4%;bottom:3%;min-height:94px;padding:14px 20px 16px;box-sizing:border-box;border-radius:14px;cursor:pointer;',
    'background:rgba(10,10,24,var(--ng-box,.86));border:1px solid rgba(255,143,190,.35);box-shadow:0 16px 40px rgba(0,0,0,.5)}',
    '.ng-name{font-size:13px;font-weight:600;letter-spacing:.2em;background:linear-gradient(90deg,#ffa3cc,#c6a4ff 55%,#9d9cff);-webkit-background-clip:text;background-clip:text;color:transparent;margin-bottom:6px;min-height:18px}',
    '.ng-name.you{-webkit-text-fill-color:#9fb0cf;color:#9fb0cf;background:none}',
    '.ng-dialog.skin-classic{background:rgba(10,10,24,var(--ng-box,.86));border:1px solid rgba(255,143,190,.35)}',
    '.ng-dialog.skin-glass-dark{background:rgba(10,10,24,var(--ng-box,.86));border:1px solid rgba(255,255,255,.14);backdrop-filter:blur(8px)}',
    '.ng-dialog.skin-glass-light{background:rgba(246,242,255,calc(var(--ng-box,.86)*.95));border:1px solid rgba(255,255,255,.55)}',
    '.ng-dialog.skin-glass-light .ng-text{color:#2a2233}',
    '.ng-dialog.skin-glass-light .ng-name{-webkit-text-fill-color:#a04c7a;color:#a04c7a;background:none}',
    '.ng-text{font-size:15px;line-height:1.9;color:#f4eef8;min-height:28px;white-space:pre-wrap;word-break:break-word}',
    '.ng-text.thinking{color:#c78aa9;letter-spacing:.1em}',
    '.ng-more{position:absolute;right:12px;bottom:8px;font-size:12px;color:#ffb3d4;opacity:0;transition:opacity .2s}',
    '.ng-more.on{opacity:.9;animation:ggbob 1.2s ease-in-out infinite}',
    '@keyframes ggbob{0%,100%{transform:translateY(0)}50%{transform:translateY(3px)}}',
    '.ng-bar{flex:none;display:flex;gap:8px;padding:10px 14px;background:rgba(10,12,24,.96);border-top:1px solid rgba(255,143,190,.14);position:relative;z-index:5}',
    '.ng-bar .ng-auto{padding:8px 10px;border-radius:10px;border:1px solid rgba(255,143,190,.3);background:rgba(255,143,190,.06);color:#ffd2e5;font:inherit;font-size:11px;cursor:pointer;flex:none}',
    '.ng-bar .ng-auto.on{background:rgba(255,143,190,.2);border-color:rgba(255,143,190,.75);color:#fff}',
    '.ng-input{flex:1;min-width:0;padding:8px 12px;border-radius:10px;border:1px solid rgba(150,180,240,.22);background:rgba(255,255,255,.04);color:#fff;font:inherit;font-size:13px;outline:none}',
    '.ng-input:focus{border-color:rgba(255,143,190,.6)}',
    '.ng-send{padding:8px 14px;border-radius:10px;border:1px solid rgba(255,143,190,.45);background:rgba(255,143,190,.12);color:#ffd2e5;font:inherit;font-size:12px;cursor:pointer;flex:none}',
    '.ng-send:hover{background:rgba(255,143,190,.22)}',
    '.ng-send:disabled{opacity:.45;cursor:default}',
    '.ng-log{position:absolute;inset:0;background:rgba(8,8,20,.95);padding:16px 20px;overflow-y:auto;display:none;z-index:3}',
    '.ng-log.on{display:block}',
    '.ng-logline{margin-bottom:10px;font-size:12.5px;line-height:1.8;color:#e9eefc}',
    '.ng-logline b{display:block;font-size:11px;letter-spacing:.1em;color:#ffb3d4;font-weight:500;margin-bottom:2px}',
    '.ng-logline.you b{color:#9fb0cf}',
    '.ng-logline span{white-space:pre-wrap;word-break:break-word}',
    // 覆盖层（设置 / 调试 / 读档）
    '.ng-panel{position:absolute;inset:0;background:rgba(8,8,20,.97);padding:18px 22px;overflow-y:auto;display:none;z-index:8}',
    '.ng-panel.on{display:block}',
    '.ng-panel h3{margin:0 0 12px;font-size:15px;letter-spacing:.18em;color:#ffd6e8}',
    '.ng-panel h4{font-size:12px;letter-spacing:.2em;color:#ffb3d4;font-weight:500;margin:14px 0 8px}',
    '.ng-panel h4:first-of-type{margin-top:0}',
    '.ng-panel .pclose{position:absolute;right:14px;top:12px;border:0;background:transparent;color:#d99bbb;font-size:20px;cursor:pointer;line-height:1}',
    '.ng-panel .pclose:hover{color:#ffd2e5}',
    '.ng-settings .row,.ng-debug .row{display:flex;align-items:center;gap:8px;margin:6px 0;font-size:12px;color:#cfd8f0}',
    '.ng-settings .row > span{flex:none;width:104px;color:#9fb0cf}',
    '.ng-settings input,.ng-settings select{flex:1;min-width:0;padding:6px 9px;border-radius:8px;border:1px solid rgba(150,180,240,.22);background:rgba(10,14,30,.7);color:#fff;font:inherit;font-size:12px;outline:none;box-sizing:border-box}',
    '.ng-settings input:focus,.ng-settings select:focus{border-color:rgba(255,143,190,.6)}',
    '.ng-settings select option{background:#141228}',
    '.ng-panel .btns{display:flex;gap:8px;flex-wrap:wrap;margin:10px 0}',
    '.ng-panel .btns button{padding:6px 12px;border-radius:8px;border:1px solid rgba(255,143,190,.45);background:rgba(255,143,190,.1);color:#ffd2e5;font:inherit;font-size:11.5px;cursor:pointer}',
    '.ng-panel .btns button:hover{background:rgba(255,143,190,.2)}',
    '.ng-panel .msg{font-size:11px;color:#ff9d8a;min-height:16px;line-height:1.6;white-space:pre-wrap;word-break:break-word}',
    '.ng-panel .msg.ok{color:#7fe0b0}',
    '.ng-panel .hint{font-size:11px;color:#8fa3c8;line-height:1.8}',
    '.ng-import{margin-left:8px;border:1px solid rgba(255,143,190,.3);background:rgba(255,143,190,.06);color:#ffd2e5;border-radius:8px;padding:3px 10px;font:inherit;font-size:11.5px;cursor:pointer}',
    '.ng-import:hover{background:rgba(255,143,190,.18)}',
    '.ng-panel textarea{width:100%;min-height:64px;margin-bottom:2px;padding:7px 10px;border-radius:8px;border:1px solid rgba(150,180,240,.22);background:rgba(10,14,30,.7);color:#fff;font:inherit;font-size:12px;line-height:1.6;outline:none;box-sizing:border-box;resize:vertical}',
    '.ng-panel textarea:focus{border-color:rgba(255,143,190,.6)}',
    '.ng-cardeditor label{display:block;font-size:11px;color:#9fb0cf;margin:8px 0 4px}',
    '.ng-cardeditor .row{display:flex;align-items:center;gap:8px;margin:6px 0;font-size:12px;color:#cfd8f0}',
    '.ng-cardeditor .row > span{flex:none;width:104px;color:#9fb0cf}',
    '.ng-cardeditor input{flex:1;min-width:0;padding:6px 9px;border-radius:8px;border:1px solid rgba(150,180,240,.22);background:rgba(10,14,30,.7);color:#fff;font:inherit;font-size:12px;outline:none;box-sizing:border-box}',
    '.ng-cardeditor select{flex:1;min-width:0;padding:6px 9px;border-radius:8px;border:1px solid rgba(150,180,240,.22);background:rgba(10,14,30,.7);color:#fff;font:inherit;font-size:12px;outline:none;box-sizing:border-box}',
    '.ng-cardeditor .row > .hint{flex:1;width:auto;color:#8fa3c8}',
    '.wb-item{border:1px solid rgba(255,143,190,.2);border-radius:10px;background:rgba(255,255,255,.02);padding:8px 10px;margin-bottom:8px}',
    '.wb-head{display:flex;align-items:center;gap:6px;margin-bottom:6px}',
    '.wb-head label{display:flex;align-items:center;gap:4px;font-size:11px;color:#9fb0cf;cursor:pointer;flex:none}',
    '.wb-head input[type=checkbox],.wb-opts input[type=checkbox]{flex:none!important;width:auto!important;margin:0}',
    '.wb-head .wb-comment{flex:1;min-width:0}',
    '.wb-del{padding:2px 8px;border-radius:6px;border:1px solid rgba(255,143,190,.35);background:rgba(255,143,190,.08);color:#ffd2e5;font:inherit;font-size:10px;cursor:pointer;flex:none}',
    '.wb-row{display:flex;align-items:center;gap:6px;margin:4px 0}',
    '.wb-row span{flex:none;width:74px;font-size:11px;color:#9fb0cf}',
    '.wb-row input{flex:1;min-width:0}',
    '.ng-cardeditor .wb-content{width:100%;min-height:54px;margin:4px 0;padding:7px 9px;border-radius:8px;border:1px solid rgba(150,180,240,.2);background:rgba(10,14,30,.7);color:#fff;font:inherit;font-size:12px;line-height:1.6;box-sizing:border-box;resize:vertical}',
    '.wb-opts{display:flex;align-items:center;flex-wrap:wrap;gap:8px;font-size:11px;color:#9fb0cf}',
    '.wb-opts label{display:flex;align-items:center;gap:4px;cursor:pointer}',
    '.wb-opts select,.wb-opts input[type=number]{width:82px!important;flex:none!important;padding:4px 6px;border-radius:7px;border:1px solid rgba(150,180,240,.22);background:rgba(10,14,30,.7);color:#fff;font:inherit;font-size:11px}',
    '.ng-presets .row{display:flex;align-items:center;gap:8px;margin:6px 0;font-size:12px;color:#cfd8f0}',
    '.ng-presets .row > span{flex:none;width:104px;color:#9fb0cf}',
    '.ng-presets select{flex:1;min-width:0;padding:6px 9px;border-radius:8px;border:1px solid rgba(150,180,240,.22);background:rgba(10,14,30,.7);color:#fff;font:inherit;font-size:12px;outline:none;box-sizing:border-box}',
    '.ng-presets select option{background:#141228}',
    '.ng-psblock{border:1px solid rgba(255,143,190,.2);border-radius:10px;background:rgba(255,255,255,.02);padding:8px 10px;margin-bottom:8px}',
    '.ng-psblock .ps-bhead{display:flex;align-items:center;gap:6px;font-size:12px;color:#ffd6e8}',
    '.ng-psblock .ps-bhead label{display:flex;align-items:center;gap:6px;flex:1;min-width:0;cursor:pointer;white-space:nowrap;overflow:hidden}',
    '.ng-psblock .ps-bhead input[type=checkbox]{flex:none;width:auto;margin:0}',
    '.ng-psblock .ps-bhead small{color:#b58da6;font-size:10px;overflow:hidden;text-overflow:ellipsis}',
    '.ng-psblock .ps-bhead button{padding:1px 7px;border-radius:6px;border:1px solid rgba(255,143,190,.3);background:rgba(255,143,190,.06);color:#ffd2e5;font:inherit;font-size:10px;cursor:pointer;flex:none}',
    '.ng-psblock textarea{width:100%;min-height:50px;margin-top:6px;padding:7px 9px;border-radius:8px;border:1px solid rgba(150,180,240,.2);background:rgba(10,14,30,.7);color:#fff;font:inherit;font-size:12px;line-height:1.6;box-sizing:border-box;resize:vertical}',
    '.ng-psblock .ps-marker{font-size:10.5px;color:#8fa3c8;margin-top:4px}',
    '.ng-libgroup{display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end;margin-bottom:10px}',
    '.ng-libgroup > b{width:100%;font-size:11px;color:#ffb3d4;font-weight:500;letter-spacing:.1em}',
    '.ng-libitem{display:flex;flex-direction:column;align-items:center;gap:3px;width:84px;font-size:10px;color:#cfd8f0}',
    '.ng-libitem img{width:84px;height:58px;object-fit:cover;border-radius:8px;border:1px solid rgba(255,143,190,.25);background:rgba(6,8,18,.6);display:block}',
    '.ng-libitem.sprite img{height:72px;object-fit:contain;background:rgba(255,255,255,.03)}',
    '.ng-libitem span{max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.ng-libmusic button{margin:0 5px 5px 0;padding:4px 10px;border-radius:8px;border:1px solid rgba(255,143,190,.3);background:rgba(255,143,190,.06);color:#ffd2e5;font:inherit;font-size:11px;cursor:pointer}',
    '.ng-libmusic button:hover{background:rgba(255,143,190,.18)}',
    '.ng-cg .row{display:flex;align-items:center;gap:8px;margin:6px 0;font-size:12px;color:#cfd8f0;flex-wrap:wrap}',
    '.ng-cg .row > span{flex:none;color:#9fb0cf}',
    '.ng-cg input,.ng-cg select{flex:1;min-width:0;padding:6px 9px;border-radius:8px;border:1px solid rgba(150,180,240,.22);background:rgba(10,14,30,.7);color:#fff;font:inherit;font-size:12px;outline:none;box-sizing:border-box}',
    '.ng-cg .row input.cg-steps,.ng-cg .row input.cg-seed{flex:none;width:82px}',
    '.ng-cg select option{background:#141228}',
    '.ng-cg textarea{width:100%;min-height:60px;margin:6px 0;padding:7px 10px;border-radius:8px;border:1px solid rgba(150,180,240,.22);background:rgba(10,14,30,.7);color:#fff;font:inherit;font-size:12px;line-height:1.6;outline:none;box-sizing:border-box;resize:vertical}',
    '.ng-cggrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px;margin-top:10px}',
    '.ng-cgitem{padding:0;border:1px solid rgba(255,143,190,.25);border-radius:10px;overflow:hidden;background:rgba(255,255,255,.03);cursor:pointer;text-align:left;color:#f1e6f2;font-family:inherit}',
    '.ng-cgitem img{width:100%;aspect-ratio:1/1;object-fit:cover;display:block}',
    '.ng-cgitem span{display:block;padding:4px 7px;font-size:10px;color:#b58da6;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.ng-cgitem:hover{border-color:rgba(255,143,190,.7)}',
    '.ng-cgview{position:absolute;inset:0;background:rgba(4,5,12,.94);display:none;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:18px;z-index:10}',
    '.ng-cgview.on{display:flex}',
    '.ng-cgview .cgv-img{max-width:92%;max-height:70%;object-fit:contain;border-radius:10px;border:1px solid rgba(255,143,190,.3)}',
    '.ng-cgview .cgv-meta{font-size:11px;color:#cfd8f0;max-width:90%;text-align:center;line-height:1.7;word-break:break-word}',
    '.ng-cgview .cgv-close{position:absolute;right:16px;top:12px;border:0;background:transparent;color:#ffd2e5;font-size:24px;cursor:pointer}',
    '.ng-cgview .cgv-del{padding:6px 12px;border-radius:8px;border:1px solid rgba(255,143,190,.45);background:rgba(255,143,190,.1);color:#ffd2e5;font:inherit;font-size:11.5px;cursor:pointer}',
    '.ng-cgview .cgv-show{padding:6px 12px;border-radius:8px;border:1px solid rgba(255,143,190,.45);background:rgba(255,143,190,.14);color:#ffd2e5;font:inherit;font-size:11.5px;cursor:pointer}',
    '.ng-cgstage{position:absolute;inset:0;z-index:1;display:none;align-items:center;justify-content:center;background:#05060c;cursor:pointer}',
    '.ng-cgstage.on{display:flex}',
    '.ng-cgstage img{max-width:100%;max-height:100%;object-fit:contain;display:block}',
    '.ng-stage.fx-shake{animation:ggshake .5s ease}',
    '@keyframes ggshake{0%,100%{transform:translate(0,0)}20%{transform:translate(-6px,3px)}40%{transform:translate(5px,-4px)}60%{transform:translate(-4px,2px)}80%{transform:translate(3px,-2px)}}',
    '.ng.ng-fx-flash::after{content:"";position:absolute;inset:0;background:#fff;opacity:.85;pointer-events:none;z-index:60;border-radius:inherit;animation:ggflash .45s ease forwards}',
    '@keyframes ggflash{0%{opacity:.85}100%{opacity:0}}',
    '@media (max-width: 760px){',
    '.ng{left:0!important;top:0!important;width:100vw!important;height:100vh!important;min-width:0;min-height:0;max-width:none!important;max-height:none!important;border-radius:0;border:0;transform:none!important;resize:none}',
    '.ng.on{transform:none!important}',
    '.ng-head{padding:8px 10px}',
    '.ng-title small{display:none}',
    '.ng-tlogo{left:5%;top:7%;width:min(58%,300px)}',
    '.ng-tlogo img{width:100%;height:auto}',
    '.ng-tmenu{left:5%;top:27%;gap:0}',
    '.ng-tmenu button{padding:4px 10px 4px 18px;gap:8px}',
    '.ng-tmenu button span{font-size:17px;letter-spacing:.2em}',
    '.ng-tmenu button.minor span{font-size:13px}',
    '.ng-tmenu button small{font-size:9px}',
    '.ng-tmenu hr{width:110px;margin:4px 0 4px 18px}',
    '.ng-thint{right:4%;bottom:5%;width:min(46%,220px);padding:10px 12px;font-size:11px}',
    '.ng-tframe{inset:10px}',
    '.ng-splash-full{width:min(82%,420px)}',
    '.ng-tt-sprite{right:-2%;max-width:72%;max-height:78%}',
    '.ng-tt-sprite.small{height:min(38%,190px)}',
    '.ng-phead{flex-wrap:wrap;padding:10px 12px}',
    '.ng-searchin{width:100%;order:9;margin-left:0}',
    '.ng-selectbody{flex-direction:column;padding:10px 12px;overflow-y:auto}',
    '.ng-cardgrid{overflow:visible;grid-template-columns:repeat(2,minmax(0,1fr))}',
    '.ng-carddetail{width:auto;flex:none;border-left:0;border-top:1px solid rgba(255,143,190,.14);padding-left:0;padding-top:10px;overflow:visible}',
    '.ng-dialog{left:2%;right:2%;bottom:2%;padding:10px 12px 12px}',
    '.ng-sprite{bottom:27%;max-height:62%}',
    '.ng-gamebar{padding:5px 8px;flex-wrap:wrap;gap:4px}',
    '.ng-gameact{flex-wrap:wrap;gap:4px}',
    '.ng-bar{padding:8px;gap:6px}',
    '.ng-bar .ng-auto{padding:7px 8px}',
    '.ng-send{padding:7px 10px}',
    '.ng-panel{padding:14px 12px}',
    '.ng-panel .row > span{width:90px!important}',
    '.ng-cg .row input.cg-steps,.ng-cg .row input.cg-seed{width:70px}',
    '.ng-libitem{width:72px}',
    '.ng-libitem img{width:72px;height:50px}',
    '.ng-tool{padding:2px 6px}',
    '}',
    '@media (max-height: 560px){',
    '.ng-sprite{max-height:55%;bottom:32%}',
    '.ng-tmenu{top:27%}',
    '.ng-tlogo{top:5%;width:min(44%,340px)}',
    '.ng-tmenu button{padding:3px 10px 3px 22px}',
    '.ng-tmenu button span{font-size:19px}',
    '.ng-tmenu button.minor span{font-size:14px}',
    '}',
    '.ng-debugpre{max-height:360px;overflow:auto;margin:8px 0;padding:10px 12px;border-radius:10px;border:1px solid rgba(150,180,240,.16);background:rgba(6,8,18,.8);color:#cfd8f0;font:11px/1.7 Consolas,"Courier New",monospace;white-space:pre-wrap;word-break:break-word}',
    '.ng-saveitem{display:flex;align-items:center;gap:10px;width:100%;text-align:left;margin-bottom:8px;padding:10px 12px;border-radius:10px;border:1px solid rgba(255,143,190,.25);background:rgba(255,255,255,.03);color:#f1e6f2;font:inherit;cursor:pointer}',
    '.ng-saveitem:hover{border-color:rgba(255,143,190,.6);background:rgba(255,143,190,.08)}',
    '.ng-saveitem b{display:block;font-size:13px}',
    '.ng-saveitem small{display:block;margin-top:2px;font-size:10.5px;color:#b58da6}',
    // AnimaVN 风格：读档 / 设置共用白纸面板 + 左侧栏 + 模糊场景背景
    '.ng-panel.ng-settings,.ng-panel.ng-saves{position:absolute;inset:0;padding:0;overflow:hidden;background:#14111b}',
    '.ng-set-bg{position:absolute;inset:-24px;background:#2a2433 center/cover no-repeat;filter:blur(18px) brightness(.9);transform:scale(1.08)}',
    '.ng-set-inner{position:absolute;inset:20px 24px;z-index:2;display:flex;overflow:hidden;border-radius:18px;background:rgba(252,251,249,.96);box-shadow:0 24px 60px rgba(0,0,0,.35);color:#1f1b26}',
    '.ng-set-rail{width:86px;flex:none;display:flex;flex-direction:column;align-items:center;gap:14px;padding:20px 0;border-right:1px solid rgba(31,27,38,.08);background:rgba(255,255,255,.35)}',
    '.ng-rail-avatar{width:42px;height:42px;border-radius:50%;object-fit:cover;border:1px solid rgba(31,27,38,.12);background:#e9e4ee}',
    '.ng-rail-load,.ng-rail-set{display:flex;flex-direction:column;align-items:center;gap:4px;width:62px;padding:8px 4px;border:0;border-radius:10px;background:transparent;color:#5f586b;font:500 11px/1.2 "Noto Sans SC","Microsoft YaHei",sans-serif;cursor:pointer}',
    '.ng-rail-load svg,.ng-rail-set svg{width:22px;height:22px;display:block}',
    '.ng-rail-load:hover,.ng-rail-set:hover{background:rgba(31,27,38,.06);color:#1f1b26}',
    '.ng-rail-load.on,.ng-rail-set.on{background:#efe9f1;color:#1f1b26}',
    '.ng-set-main{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;overflow:hidden}',
    '.ng-set-top{flex:none;display:flex;align-items:flex-end;justify-content:space-between;gap:12px;padding:18px 26px 10px}',
    '.ng-set-meta,.ng-sv-meta{font:500 11.5px/1.5 "Noto Sans SC","Microsoft YaHei",sans-serif;letter-spacing:.06em;color:#8a8493;margin-bottom:4px;min-height:17px}',
    '.ng-set-top .ng-set-h{margin:0;font:700 24px/1.15 "Noto Serif SC","Source Han Serif SC","Songti SC",SimSun,serif;letter-spacing:.12em;color:#1f1b26}',
    '.ng-set-top .ng-set-h small{margin-left:8px;font:italic 500 12px/1 "Times New Roman",serif;letter-spacing:.14em;color:#8f8998}',
    '.ng-set-back,.ng-sv-back{padding:7px 12px;border:1px solid rgba(31,27,38,.14);border-radius:10px;background:rgba(255,255,255,.75);color:#3f3948;font:500 12px/1 "Noto Sans SC","Microsoft YaHei",sans-serif;cursor:pointer;flex:none}',
    '.ng-set-back span,.ng-sv-back span{margin-left:6px;font-size:10px;color:#8f8998}',
    '.ng-set-back:hover,.ng-sv-back:hover{border-color:rgba(31,27,38,.3);background:#fff}',
    '.ng-set-tabs{flex:none;display:flex;gap:22px;padding:0 26px;border-bottom:1px solid rgba(31,27,38,.12)}',
    '.ng-set-tabs button{padding:8px 2px 9px;border:0;border-bottom:2px solid transparent;background:transparent;color:#6e6878;font:500 13px/1.2 "Noto Sans SC","Microsoft YaHei",sans-serif;letter-spacing:.06em;cursor:pointer}',
    '.ng-set-tabs button:hover{color:#1f1b26}',
    '.ng-set-tabs button.on{color:#1f1b26;border-bottom-color:#1f1b26}',
    '.ng-set-body{flex:1 1 auto;min-height:0;display:flex;overflow:hidden}',
    '.ng-set-panes{flex:1 1 auto;min-width:0;min-height:0;overflow-y:auto;padding:12px 26px 18px}',
    '.ng-set-pane{display:none}',
    '.ng-set-pane.on{display:block}',
    '.ng-set-preview{flex:0 0 38%;min-width:240px;max-width:380px;display:flex;flex-direction:column;gap:10px;padding:14px 22px 18px 0;overflow-y:auto}',
    '.ng-spv-head{align-self:flex-start;padding:6px 10px;border-radius:8px;background:#efe9f1;font:500 11px/1.2 "Noto Sans SC","Microsoft YaHei",sans-serif;letter-spacing:.08em;color:#6e6878}',
    '.ng-spv-screen{position:relative;flex:none;aspect-ratio:4/3;overflow:hidden;border-radius:12px;background:#ded8e5;box-shadow:0 8px 24px rgba(30,30,50,.18)}',
    '.ng-spv-bg{position:absolute;inset:0;background:#ded8e5 center/cover no-repeat}',
    '.ng-spv-sprite{position:absolute;right:-4%;bottom:0;height:96%;max-width:72%;object-fit:contain;pointer-events:none;filter:drop-shadow(0 6px 12px rgba(0,0,0,.25))}',
    '.ng-spv-sprite.small{height:58%;max-width:55%}',
    '.ng-spv-dialog{position:absolute;left:7%;right:7%;bottom:7%;padding:10px 12px;border-radius:9px;background:rgba(12,12,20,.72);color:#fff;font:500 12px/1.6 "Noto Sans SC","Microsoft YaHei",sans-serif;backdrop-filter:blur(2px)}',
    '.ng-spv-name{margin-bottom:3px;font:600 11px/1.2 "Noto Serif SC","Source Han Serif SC","Songti SC",SimSun,serif;letter-spacing:.08em;color:#f1d5e2}',
    '.ng-spv-text{white-space:pre-wrap;word-break:break-word}',
    '.ng-spv-note{font:400 11.5px/1.7 "Noto Sans SC","Microsoft YaHei",sans-serif;color:#8a8493}',
    '.ng-panel.ng-settings h4{margin:10px 0 4px;font:600 12px/1.4 "Noto Sans SC","Microsoft YaHei",sans-serif;letter-spacing:.12em;color:#8a8493}',
    '.ng-panel.ng-settings h4:first-child{margin-top:2px}',
    '.ng-panel.ng-settings .row{display:flex;align-items:center;gap:10px;margin:0;padding:9px 0;border-bottom:1px solid rgba(31,27,38,.06);font-size:13px;color:#3f3948;flex-wrap:wrap}',
    '.ng-panel.ng-settings .row > span{flex:none;width:142px;color:#6e6878}',
    '.ng-panel.ng-settings input,.ng-panel.ng-settings select{flex:1;min-width:0;padding:8px 10px;border-radius:10px;border:1px solid rgba(31,27,38,.14);background:#fff;color:#1f1b26;font:inherit;font-size:13px;outline:none;box-sizing:border-box}',
    '.ng-panel.ng-settings select option{background:#fff;color:#1f1b26}',
    '.ng-panel.ng-settings .hint{font-size:12px;line-height:1.7;color:#8a8493;flex:1;min-width:80px}',
    '.ng-panel.ng-settings .btns{display:flex;gap:8px;flex-wrap:wrap;margin:10px 0}',
    '.ng-panel.ng-settings .btns button{padding:7px 14px;border-radius:10px;border:1px solid rgba(31,27,38,.16);background:#fff;color:#1f1b26;font:500 12px/1.2 "Noto Sans SC","Microsoft YaHei",sans-serif;cursor:pointer}',
    '.ng-panel.ng-settings .btns button:hover{border-color:rgba(31,27,38,.35);background:#f4f1f6}',
    '.ng-panel.ng-settings .msg{font-size:12px;line-height:1.6;color:#c2544f;min-height:16px;white-space:pre-wrap;word-break:break-word;margin-bottom:4px}',
    '.ng-panel.ng-settings .msg.ok{color:#4e8b6a}',
    '.ng-set-foot{flex:none;padding:10px 26px 14px;border-top:1px solid rgba(31,27,38,.08);background:rgba(255,255,255,.55)}',
    '.ng-set-foot .btns{margin:0 0 4px}',
    '.ng-saves .ng-savelist{flex:1 1 auto;min-height:0;overflow-y:auto;padding:8px 26px 20px;display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:18px;align-content:start}',
    '.ng-saveitem{display:flex;flex-direction:column;align-items:stretch;gap:0;width:100%;padding:0;margin:0;border-radius:14px;border:1px solid rgba(31,27,38,.14);background:#fff;color:#1f1b26;font:inherit;text-align:left;cursor:pointer;overflow:hidden;box-shadow:0 4px 14px rgba(30,30,50,.08)}',
    '.ng-saveitem:hover{border-color:rgba(31,27,38,.32);box-shadow:0 8px 22px rgba(30,30,50,.14)}',
    '.ng-svthumb{position:relative;aspect-ratio:16/9;background:#e7e2ec;overflow:hidden}',
    '.ng-svthumb img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block}',
    '.ng-svscene{position:absolute;right:8px;bottom:8px;padding:2px 7px;border-radius:6px;background:rgba(16,14,22,.62);color:#fff;font-size:11px;letter-spacing:.04em}',
    '.ng-svbadge{position:absolute;left:8px;top:8px;padding:2px 7px;border-radius:6px;background:#5b7ac9;color:#fff;font-size:10px}',
    '.ng-svbody{position:relative;padding:26px 12px 12px}',
    '.ng-svavatar{position:absolute;left:12px;top:-18px;width:36px;height:36px;border-radius:50%;object-fit:cover;border:2px solid #fff;background:#e9e4ee;box-shadow:0 2px 6px rgba(0,0,0,.2)}',
    '.ng-svname{margin-left:42px;font:600 13px/1.4 "Noto Serif SC","Source Han Serif SC","Songti SC",SimSun,serif;letter-spacing:.06em;color:#1f1b26}',
    '.ng-svname small{margin-left:6px;font:400 11px/1.4 "Noto Sans SC","Microsoft YaHei",sans-serif;color:#8a8493;letter-spacing:0}',
    '.ng-svpreview{margin-top:6px;font-size:12px;line-height:1.7;color:#5f586b;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;white-space:pre-wrap;word-break:break-word}',
    '@media (max-width: 760px){',
    '.ng-panel.ng-settings .ng-set-inner,.ng-panel.ng-saves .ng-set-inner{inset:10px}',
    '.ng-panel.ng-settings .ng-set-rail,.ng-panel.ng-saves .ng-set-rail{width:62px;gap:10px;padding:12px 0}',
    '.ng-panel.ng-settings .ng-rail-avatar,.ng-panel.ng-saves .ng-rail-avatar{width:34px;height:34px}',
    '.ng-panel.ng-settings .ng-set-top,.ng-panel.ng-saves .ng-set-top{padding:12px 14px 8px}',
    '.ng-panel.ng-settings .ng-set-h{font-size:20px}',
    '.ng-panel.ng-settings .ng-set-tabs{padding:0 14px;gap:14px}',
    '.ng-panel.ng-settings .ng-set-panes{padding:10px 14px 14px}',
    '.ng-panel.ng-settings .row > span{width:96px!important}',
    '.ng-panel.ng-settings .ng-set-foot{padding:10px 14px 12px}',
    '.ng-panel.ng-saves .ng-savelist{padding:8px 14px 16px;grid-template-columns:1fr}',
    '}',
    '@media (max-width: 980px){',
    '.ng-set-preview{display:none}',
    '}',
  ].join('')

  function createGalgameNative(root, hooks) {
    const el = document.createElement('div')
    el.className = 'ng'
    el.setAttribute('aria-hidden', 'true')
    el.innerHTML = '<div class="ng-head"><div class="ng-title"><b>达妮娅 Galgame</b><small>ANIMAVN · 视觉小说</small></div>' +
      '<div class="ng-acct"><span class="ng-who"><img src="' + BASE + '/asset/icon.png" alt="">达妮娅</span>' +
      '<button class="ng-tool ng-setbtn">设置</button><button class="ng-tool ng-logbtn">历史</button>' +
      '<button class="ng-tool ng-maxbtn" title="最大化 / 还原">⤢</button>' +
      '<button class="ng-x" aria-label="关闭">×</button></div></div>' +
      '<div class="ng-body">' +
      // 开场页（黑底 logo，点击进入）
      '<div class="ng-screen ng-splash" data-screen="splash">' +
      '<div class="ng-splash-lock"><img class="ng-splash-full" src="' + BASE + '/asset/galgame-logo-full-white.png" alt="Second Solaris"></div>' +
      '<div class="ng-splash-foot"><span class="ng-splash-tap">正在准备…</span></div>' +
      '</div>' +
      // 标题页（AnimaVN 纸面风格）
      '<div class="ng-screen ng-titlescreen" data-screen="title"><div class="ng-tbg"></div>' +
      '<img class="ng-tt-sprite" alt="">' +
      '<div class="ng-tveil"></div>' +
      '<div class="ng-tpaperwrap"><div class="ng-tpaper"><svg class="ng-tmap" viewBox="0 0 600 720" preserveAspectRatio="xMidYMid slice" aria-hidden="true">' +
      '<g fill="none" stroke="#b9b2c4" stroke-width="1" opacity=".4"><circle cx="340" cy="300" r="150"/><path d="M270 180L400 250L360 340L460 390L520 320L560 430"/><path d="M120 520L220 450L300 500"/></g>' +
      '<g fill="#b9b2c4" opacity=".55"><circle cx="270" cy="180" r="4"/><circle cx="400" cy="250" r="3"/><circle cx="360" cy="340" r="4"/><circle cx="460" cy="390" r="3"/><circle cx="520" cy="320" r="4"/><circle cx="560" cy="430" r="3"/><circle cx="120" cy="520" r="3"/><circle cx="220" cy="450" r="4"/><circle cx="300" cy="500" r="3"/><circle cx="470" cy="170" r="3"/></g>' +
      '</svg></div></div>' +
      '<div class="ng-tcut"></div>' +
      '<div class="ng-tframe"><i></i><i></i><i></i><i></i></div>' +
      '<div class="ng-tlogo"><img class="ng-tlogo-full" src="' + BASE + '/asset/galgame-logo-full.png" alt="Second Solaris"></div>' +
      '<nav class="ng-tmenu">' +
      '<button class="has-cont" data-t="continue"><span>继续</span><small>Continue</small><span class="ng-tsub ng-tsub-cont"></span></button>' +
      '<button data-t="new"><span>新的故事</span><small>New Story</small></button>' +
      '<button data-t="load"><span>读档</span><small>Load</small></button>' +
      '<button data-t="cards"><span>角色</span><small>Heroine</small><span class="ng-tsub ng-tsub-card"></span></button>' +
      '<button data-t="settings"><span>设置</span><small>Config</small></button>' +
      '<hr>' +
      '<button class="minor" data-t="debug"><span>调试台</span><small>Console</small></button>' +
      '</nav>' +
      '<div class="ng-thint"><span class="ng-thintcard">先选一个角色，开始你们的故事</span><button data-t="cards">选角色</button></div>' +
      '<div class="ng-tfoot">Second Solaris · Beta</div>' +
      '</div>' +
      // 角色选择
      '<div class="ng-screen ng-select" data-screen="select">' +
      '<div class="ng-phead"><button class="ng-back">‹ 返回</button><b>角色</b><span class="ng-psub">Heroine</span><input class="ng-searchin" placeholder="搜索名字、作者、版本" spellcheck="false" autocomplete="off">' +
      '<button class="ng-import">导入</button><input class="ng-importfile" type="file" accept=".png,.json,image/png,application/json" style="display:none"></div>' +
      '<div class="ng-selectbody"><div class="ng-cardgrid"></div>' +
      '<div class="ng-carddetail"><img class="ng-davatar" alt=""><h3 class="ng-dname"></h3><div class="ng-dmeta"></div><div class="ng-dtags"></div>' +
      '<p class="ng-dnotes"></p><div class="ng-dstats"></div><div class="ng-dbtns"><button class="ng-dstart">开始</button><button class="ng-dedit">编辑</button><button class="ng-dexport">导出</button></div></div></div>' +
      '</div>' +
      // 游戏
      '<div class="ng-screen ng-game" data-screen="game">' +
      '<div class="ng-gamebar"><div><span class="ng-gamename"></span><span class="ng-gameinfo"></span><span class="ng-vcount"></span></div>' +
      '<div class="ng-gameact"><button class="ng-gauto">自动</button><button class="ng-gprev" title="上一版回复">上一版</button><button class="ng-gnext" title="下一版回复">下一版</button><button class="ng-gregen" title="让达妮娅重新回答">重来</button><button class="ng-gcg" title="用当前场景画 CG">CG</button><button class="ng-gtitle">返回标题</button></div></div>' +
      '<div class="ng-stage"><div class="ng-bg"></div><div class="ng-shade"></div>' +
      '<img class="ng-sprite" alt="" src="' + BASE + '/asset/' + SPRITES.idle + '.webp">' +
      '<div class="ng-cgstage"><img alt=""></div>' +
      '<div class="ng-dialog"><div class="ng-name">达妮娅</div><div class="ng-text"></div><div class="ng-more">▾</div></div>' +
      '<div class="ng-log"><div class="ng-loglist"></div></div></div>' +
      '<div class="ng-bar"><button class="ng-auto">自动</button><input class="ng-input" placeholder="说点什么……（回车发送）" autocomplete="off" spellcheck="false"><button class="ng-send">发送</button></div>' +
      '</div>' +
      // 设置
      '<div class="ng-panel ng-settings">' +
      '<div class="ng-set-bg"></div>' +
      '<div class="ng-set-inner">' +
      '<div class="ng-set-rail">' +
      '<img class="ng-rail-avatar" alt="">' +
      '<button class="ng-rail-load" title="读档"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="5" width="12" height="15" rx="1.5"/><path d="M8 9h4M8 13h3M16 9h4v11h-4"/></svg><span>读档</span></button>' +
      '<button class="ng-rail-set on" title="设置"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/></svg><span>设置</span></button>' +
      '</div>' +
      '<div class="ng-set-main">' +
      '<div class="ng-set-top"><div><div class="ng-set-meta"></div><h3 class="ng-set-h">设置 <small>Config</small></h3></div><button class="ng-set-back">返回标题 <span>Esc</span></button></div>' +
      '<div class="ng-set-tabs">' +
      '<button class="on" data-tab="text">文字</button><button data-tab="sound">声音</button><button data-tab="display">显示</button><button data-tab="advanced">进阶</button><button data-tab="data">数据</button><button data-tab="connect">连接</button>' +
      '</div>' +
      '<div class="ng-set-body"><div class="ng-set-panes">' +
      '<div class="ng-set-pane on" data-pane="text">' +
      '<h4>画面与文字</h4>' +
      '<div class="row"><span>文字速度</span><input class="gs-speed" type="number" min="0" max="120" step="1"><span class="hint">ms/字，0 = 瞬间</span></div>' +
      '<div class="row"><span>自动播放间隔</span><input class="gs-autodelay" type="number" min="0.2" max="10" step="0.2"><span class="hint">秒</span></div>' +
      '<div class="row"><span>台词字号</span><input class="gs-fontsize" type="number" min="12" max="22" step="1"><span class="hint">px</span></div>' +
      '<div class="row"><span>台词字体</span><select class="gs-font"><option value="sans">黑体</option><option value="serif">宋体</option><option value="round">圆体</option><option value="kai">楷体</option></select></div>' +
      '</div>' +
      '<div class="ng-set-pane" data-pane="sound">' +
      '<h4>声音</h4>' +
      '<div class="row"><span>BGM 音量</span><input class="gs-bgmvol" type="number" min="0" max="1" step="0.05"></div>' +
      '<div class="row"><span>语音时压低 BGM</span><select class="gs-duck"><option value="1">开</option><option value="0">关</option></select></div>' +
      '<div class="row"><span>语音朗读</span><select class="gs-voice"><option value="1">开</option><option value="0">关</option></select></div>' +
      '<div class="row"><span>语音音量</span><input class="gs-voicevol" type="number" min="0" max="1" step="0.05"></div>' +
      '<div class="row"><span>语音语速</span><input class="gs-voicespeed" type="number" min="0.5" max="2" step="0.05"></div>' +
      '<h4>TTS 引擎</h4>' +
      '<div class="row"><span>TTS 引擎</span><select class="gs-engine"><option value="gpt-sovits">GPT-SoVITS（本机）</option><option value="openai">OpenAI 兼容 /audio/speech</option><option value="minimax">MiniMax</option><option value="indextts">IndexTTS</option><option value="fish">Fish Audio</option></select></div>' +
      '<div class="hint gs-enginfo"></div>' +
      '<div class="row gs-engrow"><span>引擎地址</span><input class="gs-engbase"></div>' +
      '<div class="row gs-engrow"><span>引擎 API Key</span><input class="gs-engkey" type="password" placeholder="只保存在本机" autocomplete="off"></div>' +
      '<div class="row gs-engrow"><span>引擎模型</span><input class="gs-engmodel"></div>' +
      '<div class="row gs-engrow"><span>音色 / voice</span><input class="gs-engvoice"></div>' +
      '<div class="row gs-engrow"><span>参考音频</span><input class="gs-engref"></div>' +
      '<div class="row gs-engrow"><span>参考文本</span><input class="gs-engprompt"></div>' +
      '<div class="row gs-engrow"><span>语言</span><input class="gs-englang"></div>' +
      '<div class="row gs-engrow"><span>情绪强度</span><input class="gs-emoalpha" type="number" min="0" max="1" step="0.05"></div>' +
      '<div class="btns gs-engrow"><button class="gs-engsave">保存语音引擎</button></div>' +
      '<div class="msg gs-engmsg"></div>' +
      '</div>' +
      '<div class="ng-set-pane" data-pane="display">' +
      '<h4>显示</h4>' +
      '<div class="row"><span>对话框皮肤</span><select class="gs-skin"><option value="glass-dark">黑玻璃</option><option value="glass-light">白玻璃</option><option value="classic">经典</option></select></div>' +
      '<div class="row"><span>对话框不透明度</span><input class="gs-opacity" type="number" min="0.2" max="1" step="0.02"></div>' +
      '</div>' +
      '<div class="ng-set-pane" data-pane="advanced">' +
      '<h4>模型来源</h4>' +
      '<div class="row"><span>来源</span><select class="gs-source"><option value="dsh">DSH 当前会话</option><option value="custom">自定义连接</option></select></div>' +
      '<div class="hint gs-dshinfo">正在读取…</div>' +
      '<div class="row gs-connrow"><span>连接</span><select class="gs-conn"></select></div>' +
      '<div class="row"><span>对话温度</span><input class="gs-temp" type="number" min="0" max="1.5" step="0.05"></div>' +
      '<div class="row"><span>上下文预算</span><input class="gs-maxctx" type="number" min="1024" max="200000" step="1024"><span class="hint">估算 token</span></div>' +
      '<h4>Decision 标注</h4>' +
      '<div class="row"><span>Decision 标注</span><select class="gs-decision"><option value="off">关</option><option value="dsh">用当前 DSH 会话模型</option><option value="custom">用自定义连接</option></select></div>' +
      '<div class="row gs-decrow"><span>决策连接</span><select class="gs-decconn"></select></div>' +
      '<div class="hint">开启后每次回复多问一次模型，逐句标出说话人/表情/场景/音乐再交给前端演出；台词里已经写了的标签优先。</div>' +
      '</div>' +
      '<div class="ng-set-pane" data-pane="data">' +
      '<div class="btns"><button class="gs-open-presets">预设 · Preset</button><button class="gs-open-library">素材 · Library</button><button class="gs-open-cg">相册 · Gallery</button></div>' +
      '<h4>数据与备份</h4>' +
      '<div class="hint">对话、角色卡、预设、设置可以打包导出；API Key 只留在本机，不进备份。</div>' +
      '<div class="btns"><button class="gs-backup">导出备份</button><button class="gs-restore">导入备份</button><input class="gs-restorefile" type="file" accept=".json,application/json" style="display:none"></div>' +
      '<div class="msg gs-datamsg"></div>' +
      '</div>' +
      '<div class="ng-set-pane" data-pane="connect">' +
      '<h4>连接（自定义 Key API）</h4>' +
      '<div class="row"><span>名称</span><input class="gs-name" placeholder="例如 DeepSeek"></div>' +
      '<div class="row"><span>类型</span><select class="gs-type"><option value="openai_compatible">OpenAI 兼容</option><option value="anthropic">Anthropic</option></select></div>' +
      '<div class="row"><span>API 地址</span><input class="gs-url" placeholder="https://api.deepseek.com/v1"></div>' +
      '<div class="row"><span>API Key</span><input class="gs-key" type="password" placeholder="只保存在本机" autocomplete="off"></div>' +
      '<div class="row"><span>模型</span><input class="gs-model" placeholder="deepseek-chat"></div>' +
      '<input type="hidden" class="gs-id">' +
      '<div class="btns"><button class="gs-connsave">保存连接</button><button class="gs-conntest">测试连接</button><button class="gs-conndel">删除连接</button></div>' +
      '<div class="msg gs-connmsg"></div>' +
      '</div>' +
      '</div>' +
      '<div class="ng-set-preview">' +
      '<div class="ng-spv-head">✦ 实机预览 · 改动实时显示</div>' +
      '<div class="ng-spv-screen"><div class="ng-spv-bg"></div><img class="ng-spv-sprite" alt=""><div class="ng-spv-dialog"><div class="ng-spv-name">达妮娅</div><div class="ng-spv-text">……你来了。今天的风，好像和那天不太一样。</div></div></div>' +
      '<div class="ng-spv-note">文字、显示、外观里影响画面的项，改了这里马上变。</div>' +
      '</div>' +
      '</div>' +
      '<div class="ng-set-foot"><div class="btns"><button class="gs-save">保存设置</button></div><div class="msg gs-msg"></div></div>' +
      '</div>' +
      '</div>' +
      '</div>' +
      // 预设
      '<div class="ng-panel ng-presets"><button class="pclose">×</button><h3>预设 · Preset</h3>' +
      '<div class="row"><span>当前预设</span><select class="ps-select"></select></div>' +
      '<div class="hint ps-info"></div>' +
      '<div class="btns"><button class="ps-save">保存预设</button><button class="ps-import">导入预设</button><input class="ps-importfile" type="file" accept=".json,application/json" style="display:none"><button class="ps-reset">恢复默认</button><button class="ps-delete">删除预设</button></div>' +
      '<div class="ps-blocks"></div>' +
      '<div class="msg ps-msg"></div>' +
      '</div>' +
      // 调试台
      '<div class="ng-panel ng-debug"><button class="pclose">×</button><h3>调试台 · Console</h3>' +
      '<div class="row gs-dbgmeta"></div>' +
      '<h4>当前系统提示词（System Prompt）</h4><pre class="ng-debugpre ng-dbgsys"></pre>' +
      '<h4>当前会话</h4><pre class="ng-debugpre ng-dbgchat"></pre>' +
      '</div>' +
      // 读档
      '<div class="ng-panel ng-saves">' +
      '<div class="ng-set-bg"></div>' +
      '<div class="ng-set-inner">' +
      '<div class="ng-set-rail">' +
      '<img class="ng-rail-avatar" alt="">' +
      '<button class="ng-rail-load on" title="读档"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="5" width="12" height="15" rx="1.5"/><path d="M8 9h4M8 13h3M16 9h4v11h-4"/></svg><span>读档</span></button>' +
      '<button class="ng-rail-set" title="设置"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/></svg><span>设置</span></button>' +
      '</div>' +
      '<div class="ng-set-main">' +
      '<div class="ng-set-top"><div><div class="ng-sv-meta"></div><h3 class="ng-set-h">读档 <small>Load</small></h3></div><button class="ng-sv-back">返回标题 <span>Esc</span></button></div>' +
      '<div class="ng-savelist"></div>' +
      '</div>' +
      '</div>' +
      '</div>' +
      // 角色卡编辑
      '<div class="ng-panel ng-cardeditor"><button class="pclose">×</button><h3>角色卡编辑 · Card</h3>' +
      '<div class="hint ng-cdinfo">正在读取…</div>' +
      '<div class="row"><span>名字</span><input class="cd-name"></div>' +
      '<div class="row"><span>作者</span><input class="cd-creator"></div>' +
      '<div class="row"><span>版本</span><input class="cd-version"></div>' +
      '<div class="row"><span>标签</span><input class="cd-tags" placeholder="用逗号分隔"></div>' +
      '<div class="row"><span>素材包</span><select class="cd-pack"></select><span class="hint">套用该卡立绘/背景/音乐</span></div>' +
      '<label>简介 / 作者备注</label><textarea class="cd-notes"></textarea>' +
      '<label>角色描述 description</label><textarea class="cd-desc"></textarea>' +
      '<label>性格 personality</label><textarea class="cd-persona"></textarea>' +
      '<label>场景 scenario</label><textarea class="cd-scenario"></textarea>' +
      '<label>开场白 first_mes</label><textarea class="cd-first"></textarea>' +
      '<label>备用开场白（每个之间单独一行 --- 分隔）</label><textarea class="cd-alt"></textarea>' +
      '<label>对话示例 mes_example</label><textarea class="cd-example"></textarea>' +
      '<label>系统提示词 system_prompt</label><textarea class="cd-system"></textarea>' +
      '<label>历史后指令 post_history_instructions</label><textarea class="cd-post"></textarea>' +
      '<h4>世界书 character_book</h4>' +
      '<div class="hint">关键词命中才插入提示词；常驻条目一直插入；选择性条目要求次要关键词也命中；概率 0~1。</div>' +
      '<div class="cd-wb"></div>' +
      '<div class="btns"><button class="cd-wbadd">+ 添加条目</button></div>' +
      '<div class="row"><span>默认场景</span><input class="cd-scene"></div>' +
      '<div class="row"><span>默认音乐</span><input class="cd-music"></div>' +
      '<div class="btns"><button class="cd-save">保存角色卡</button><button class="cd-applypack">套用素材包</button><button class="cd-exportpng">导出 PNG</button><button class="cd-delete">删除（恢复素材卡）</button></div>' +
      '<div class="msg cd-msg"></div>' +
      '</div>' +
      // 素材库
      '<div class="ng-panel ng-library"><button class="pclose">×</button><h3>素材库 · Library</h3>' +
      '<div class="hint ng-libinfo">来自 AnimaVN 素材副本与主题自带，只读。</div>' +
      '<h4>角色立绘</h4><div class="ng-libsprites"></div>' +
      '<h4>背景</h4><div class="ng-libscenes"></div>' +
      '<h4>音乐</h4><div class="ng-libmusic"></div>' +
      '</div>' +
      // CG 相册 / NovelAI
      '<div class="ng-panel ng-cg"><button class="pclose">×</button><h3>CG 相册 · NovelAI</h3>' +
      '<div class="hint ng-cginfo">生图设置保存在本机 image.json（API Key 不会导出）。提示词可以用英文 tag；尺寸不超过 1024×1024、步数不超过 28 时 Opus 免费。</div>' +
      '<h4>生图设置</h4>' +
      '<div class="row"><span>API Key</span><input class="cg-key" type="password" placeholder="只保存在本机" autocomplete="off"></div>' +
      '<div class="row"><span>模型</span><select class="cg-model"><option value="nai-diffusion-5-curated">V5 Curated</option><option value="nai-diffusion-5-full">V5 Full</option><option value="nai-diffusion-4-5-curated">V4.5 Curated</option><option value="nai-diffusion-4-5-full">V4.5 Full</option></select></div>' +
      '<div class="row"><span>地址</span><input class="cg-base" placeholder="https://image.novelai.net"></div>' +
      '<div class="row"><span>画质预设</span><select class="cg-quality"><option value="standard">Standard</option><option value="light">Light</option></select><span class="hint" style="margin-left:6px">反向预设</span><select class="cg-uc"><option value="heavy">Heavy</option><option value="light">Light</option><option value="human">Human Focus</option></select></div>' +
      '<div class="btns"><button class="cg-savecfg">保存生图设置</button></div>' +
      '<div class="msg cg-cfgmsg"></div>' +
      '<h4>画一张 CG</h4>' +
      '<div class="row"><span>场景</span><input class="cg-scene" placeholder="当前场景"></div>' +
      '<textarea class="cg-prompt" placeholder="1girl, solo, ..." spellcheck="false"></textarea>' +
      '<div class="row"><span>反向词</span><input class="cg-neg" placeholder="extra, low quality…（可留空，已带预设）"></div>' +
      '<div class="row"><span>尺寸</span><select class="cg-size"><option value="1024x1024">1024×1024</option><option value="832x1216">832×1216 竖</option><option value="1216x832">1216×832 横</option></select><span class="hint" style="margin-left:6px">步数</span><input class="cg-steps" type="number" min="1" max="50" step="1"><span class="hint">种子</span><input class="cg-seed" type="number" min="-1" step="1" placeholder="-1"></div>' +
      '<div class="btns"><button class="cg-generate">开始生成</button></div>' +
      '<div class="msg cg-msg"></div>' +
      '<div class="ng-cggrid"></div>' +
      '<div class="ng-cgview"><button class="cgv-close">×</button><img class="cgv-img" alt=""><div class="cgv-meta"></div><button class="cgv-show">在游戏里展示</button><button class="cgv-del">删除这张</button></div>' +
      '</div>' +
      '<div class="ng-whiteflash"></div>' +
      '</div>'
    root.appendChild(el)

    const q = (s) => el.querySelector(s)
    const screens = Array.from(el.querySelectorAll('.ng-screen'))
    const bgEl = q('.ng-bg')
    const spriteEl = q('.ng-sprite')
    const dialog = q('.ng-dialog')
    const nameEl = q('.ng-name')
    const textEl = q('.ng-text')
    const moreEl = q('.ng-more')
    const inputEl = q('.ng-input')
    const sendBtn = q('.ng-send')
    const logEl = q('.ng-log')
    const logList = q('.ng-loglist')
    const settingsEl = q('.ng-settings')
    const debugEl = q('.ng-debug')
    const savesEl = q('.ng-saves')
    const cardEditorEl = q('.ng-cardeditor')
    const presetEl = q('.ng-presets')
    const libraryEl = q('.ng-library')
    const cgEl = q('.ng-cg')
    const titleEl = q('.ng-titlescreen')
    const selectEl = q('.ng-select')
    const cardGrid = q('.ng-cardgrid')
    const isOn = () => el.classList.contains('on')

    let chat = { cardId: 'dania', messages: [], scene: '', sprite: '', updatedAt: 0 }
    let cards = []
    let status = null
    let settings = { source: 'dsh', connectionId: '', temperature: 0.9, maxTokens: 900, textSpeed: 24, autoDelay: 1.6, boxOpacity: 0.86, fontSize: 15, bgmVolume: 0.35, voiceEnabled: true, voiceVolume: 1, voiceSpeed: 1, boxSkin: 'glass-dark', textFont: 'sans', duckMusic: true, maxContext: 16384, decisionSource: 'off', decisionConnectionId: '' }
    let activeCard = null
    let selectedCardId = 'dania'
    let loaded = false
    let splashReady = false
    let splashLeaving = false
    let titleSpriteIndex = 0
    let screen = 'title'
    let busy = false
    let queue = []
    let typing = null
    let currentUi = { scene: '', sprite: '' }
    let musicName = ''
    let baseAudio = null
    let voiceAudio = null
    let autoPlay = false
    let autoTimer = 0
    let resetArmedAt = 0
    let debugData = null

    function esc(value) {
      return String(value == null ? '' : value).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
    }
    async function api(path, opts) {
      const res = await fetch(GALGAME_API + path, { credentials: 'same-origin', ...(opts || {}) })
      const data = await res.json().catch(() => null)
      if (!res.ok || !data || data.ok !== true) throw new Error((data && data.error) || ('HTTP ' + res.status))
      return data
    }
    function postJson(path, body) {
      return api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })
    }

    // ---- 素材查找（按当前角色卡） ----
    function findEntry(list, value) {
      const v = String(value || '').trim()
      if (!v || !Array.isArray(list)) return null
      let hit = list.find((x) => x.label === v)
      if (!hit) hit = list.find((x) => Array.isArray(x.aliases) && x.aliases.includes(v))
      if (!hit) {
        const low = v.toLowerCase()
        hit = list.find((x) => String(x.label).toLowerCase() === low ||
          (Array.isArray(x.aliases) && x.aliases.some((a) => String(a).toLowerCase() === low)))
      }
      if (!hit) hit = list.find((x) => {
        const label = String(x.label)
        return value.includes(label) || label.includes(v)
      })
      return hit || null
    }
    function findSprite(value) { return activeCard ? findEntry(activeCard.sprites, value) : null }
    function findScene(value) { return activeCard ? findEntry(activeCard.scenes, value) : null }
    function findMusic(value) { return activeCard ? findEntry(activeCard.bgms, value) : null }
    function defaultSpriteLabel() { return (activeCard && activeCard.sprites && activeCard.sprites[0] && activeCard.sprites[0].label) || '' }
    function defaultSceneLabel() { return (activeCard && (activeCard.defaultScene || (activeCard.scenes && activeCard.scenes[0] && activeCard.scenes[0].label))) || '' }

    function parseReply(raw, start, annotations) {
      const startState = {
        sprite: (start && start.sprite) || currentUi.sprite || defaultSpriteLabel(),
        scene: (start && start.scene) || currentUi.scene || defaultSceneLabel(),
        music: '',
      }
      const state = { ...startState }
      const lines = []
      for (const rawLine of String(raw || '').split(/\r?\n/)) {
        const line = rawLine
          .replace(/<sprite\s*[:：]\s*([^>]+)>/g, '[表情:$1]')
          .replace(/<bg\s*[:：]\s*([^>]+)>/g, '[场景:$1]')
          .replace(/<bgm\s*[:：]\s*([^>]+)>/g, '[音乐:$1]')
          .replace(/<我\s*>/g, '')
        const re = /[\[【]\s*(表情|场景|音乐|特效)\s*[:：]\s*([^\]】]+?)\s*[\]】]/g
        const tags = []
        let m
        while ((m = re.exec(line))) tags.push([m[1], m[2].trim()])
        let text = line.replace(re, '').trim()
        const explicit = { sprite: false, scene: false, music: false }
        let effect = ''
        for (const [kind, value] of tags) {
          if (kind === '表情') { const sp = findSprite(value); if (sp) { state.sprite = sp.label; explicit.sprite = true } }
          else if (kind === '场景') { const sc = findScene(value); if (sc) { state.scene = sc.label; explicit.scene = true } }
          else if (kind === '音乐') {
            if (value === '安静' || value === '停止') { state.music = '安静'; explicit.music = true }
            else { const mu = findMusic(value); if (mu) { state.music = mu.label; explicit.music = true } }
          } else if (kind === '特效') effect = value
        }
        if (!text) continue
        text = text.replace(/^[「『]([\s\S]*)[」』]$/, '$1')
        lines.push({ sprite: state.sprite, scene: state.scene, music: state.music || '', text, explicit, effect })
      }
      if (Array.isArray(annotations) && annotations.length) {
        const byI = new Map()
        annotations.forEach((a, idx) => { if (a) byI.set(Number(a.i) || idx + 1, a) })
        const out = []
        const cur = { ...startState }
        lines.forEach((ln, idx) => {
          if (ln.explicit.sprite) cur.sprite = ln.sprite
          if (ln.explicit.scene) cur.scene = ln.scene
          if (ln.explicit.music) cur.music = ln.music
          const a = byI.get(idx + 1)
          if (a) {
            if (!ln.explicit.sprite && a.emotion && findSprite(a.emotion)) cur.sprite = a.emotion
            if (!ln.explicit.scene && a.scene && findScene(a.scene)) cur.scene = a.scene
            if (!ln.explicit.music && a.music) {
              if (a.music === '安静') cur.music = '安静'
              else if (findMusic(a.music)) cur.music = a.music
            }
          }
          out.push({ ...ln, sprite: cur.sprite, scene: cur.scene, music: cur.music })
        })
        return out
      }
      return lines
    }

    function applyStage() {
      if (!activeCard) return
      const scene = findScene(currentUi.scene) || (activeCard.scenes && activeCard.scenes[0])
      if (scene) { bgEl.style.backgroundImage = 'url("' + scene.url + '")'; bgEl.classList.add('on') }
      const sp = findSprite(currentUi.sprite) || (activeCard.sprites && activeCard.sprites[0])
      if (sp) {
        if (spriteEl.getAttribute('src') !== sp.url) {
          spriteEl.setAttribute('src', sp.url)
          spriteEl.classList.remove('bump')
          void spriteEl.offsetWidth
          spriteEl.classList.add('bump')
        }
        spriteEl.classList.add('on')
      } else {
        spriteEl.classList.remove('on')
      }
    }
    function playMusic(value) {
      const name = String(value || '').trim()
      if (!name) return
      if (name === '安静' || name === '停止') { stopMusic(); return }
      const music = findMusic(name)
      if (!music) return
      if (baseAudio && musicName === music.label) {
        if (baseAudio.paused) baseAudio.play().catch(() => {})
        return
      }
      stopMusic()
      musicName = music.label
      baseAudio = new Audio(music.url)
      baseAudio.loop = true
      const vol = Number(settings.bgmVolume)
      baseAudio.volume = Number.isFinite(vol) ? Math.max(0, Math.min(1, vol)) : 0.35
      baseAudio.play().catch(() => {})
    }
    function stopMusic() {
      if (baseAudio) { try { baseAudio.pause() } catch {} }
      baseAudio = null
      musicName = ''
    }
    function clearAuto() { if (autoTimer) { clearTimeout(autoTimer); autoTimer = 0 } }
    function stopTyping() { if (typing) { clearInterval(typing.timer); typing = null } }
    function updateMore() {
      moreEl.classList.toggle('on', queue.length > 0 && !busy)
    }
    function scheduleAuto() {
      clearAuto()
      if (!autoPlay || busy || queue.length === 0) return
      const delay = Math.max(200, (Number(settings.autoDelay) || 1.6) * 1000)
      autoTimer = setTimeout(() => {
        autoTimer = 0
        if (!autoPlay || busy) return
        if (typing) { const full = typing.full; stopTyping(); textEl.textContent = full; lineDone(); return }
        if (queue.length) { showLine(queue.shift()); updateMore() }
      }, delay)
    }
    function lineDone() {
      updateMore()
      if (autoPlay && queue.length > 0) scheduleAuto()
    }
    function bgmTargetVolume(duck) {
      const base = Number(settings.bgmVolume)
      const vol = Number.isFinite(base) ? Math.max(0, Math.min(1, base)) : 0.35
      return settings.duckMusic !== false && duck ? vol * 0.35 : vol
    }
    function applyBgmVolume(duck) {
      if (baseAudio) baseAudio.volume = bgmTargetVolume(duck)
    }
    function stopVoice() {
      if (voiceAudio) { try { voiceAudio.pause() } catch {} }
      voiceAudio = null
      applyBgmVolume(false)
    }
    async function speakLine(text) {
      if (!settings.voiceEnabled) return
      const vol = Number(settings.voiceVolume)
      if (!(vol > 0)) return
      const clean = String(text || '').replace(/[「」『』“”"]/g, '').trim()
      if (!clean) return
      stopVoice()
      try {
        const data = await postJson('/tts', { text: clean })
        const audio = new Audio(data.url)
        audio.volume = Math.max(0, Math.min(1, vol))
        voiceAudio = audio
        applyBgmVolume(true)
        const release = () => { if (voiceAudio === audio) { voiceAudio = null; applyBgmVolume(false) } }
        audio.onended = release
        audio.onerror = release
        audio.play().catch(() => {})
      } catch (err) { /* 语音失败不打断对话 */ }
    }
    function triggerEffect(name) {
      const fx = String(name || '').trim()
      if (!fx) return
      if (fx.includes('震动') || fx.includes('摇')) {
        const stage = q('.ng-stage')
        stage.classList.remove('fx-shake')
        void stage.offsetWidth
        stage.classList.add('fx-shake')
        setTimeout(() => stage.classList.remove('fx-shake'), 600)
      } else if (fx.includes('闪光') || fx.includes('闪')) {
        el.classList.remove('ng-fx-flash')
        void el.offsetWidth
        el.classList.add('ng-fx-flash')
        setTimeout(() => el.classList.remove('ng-fx-flash'), 500)
      }
    }
    function showLine(line, opts) {
      opts = opts || {}
      stopTyping()
      clearAuto()
      stopVoice()
      if (line.scene && findScene(line.scene)) currentUi.scene = findScene(line.scene).label
      if (line.sprite && findSprite(line.sprite)) currentUi.sprite = findSprite(line.sprite).label
      applyStage()
      if (line.music) playMusic(line.music)
      if (line.effect) triggerEffect(line.effect)
      nameEl.textContent = opts.name || (activeCard ? activeCard.name : '达妮娅')
      nameEl.className = 'ng-name' + (opts.you ? ' you' : '')
      textEl.className = 'ng-text'
      textEl.style.fontSize = (Number(settings.fontSize) || 15) + 'px'
      const full = String(line.text || '')
      if (!opts.you && !opts.noVoice) speakLine(full)
      moreEl.classList.remove('on')
      const speed = Number(settings.textSpeed)
      if (opts.static || !Number.isFinite(speed) || speed <= 0 || full.length <= 1) {
        textEl.textContent = full
        if (opts.noAuto) updateMore(); else lineDone()
        return
      }
      let i = 0
      textEl.textContent = ''
      typing = { full, timer: 0 }
      typing.timer = setInterval(() => {
        i += 1
        textEl.textContent = full.slice(0, i)
        if (i >= full.length) { stopTyping(); if (opts.noAuto) updateMore(); else lineDone() }
      }, speed)
    }
    function showThinking() {
      stopTyping()
      clearAuto()
      nameEl.textContent = activeCard ? activeCard.name : '达妮娅'
      nameEl.className = 'ng-name'
      textEl.className = 'ng-text thinking'
      textEl.textContent = '……'
      moreEl.classList.remove('on')
    }
    function advance() {
      clearAuto()
      if (typing) {
        const full = typing.full
        stopTyping()
        textEl.textContent = full
        updateMore()
        if (autoPlay && queue.length) scheduleAuto()
        return
      }
      if (queue.length) { showLine(queue.shift()); updateMore() }
    }
    function saveUiState() {
      if (!activeCard) return
      postJson('/chat/save', { cardId: activeCard.id, scene: currentUi.scene, sprite: currentUi.sprite }).catch(() => {})
    }
    function applySettingsToUi() {
      dialog.style.setProperty('--ng-box', String(Number(settings.boxOpacity) || 0.86))
      dialog.classList.remove('skin-classic', 'skin-glass-dark', 'skin-glass-light')
      dialog.classList.add('skin-' + (['classic', 'glass-dark', 'glass-light'].includes(settings.boxSkin) ? settings.boxSkin : 'glass-dark'))
      textEl.style.fontSize = (Number(settings.fontSize) || 15) + 'px'
      textEl.style.fontFamily = GALGAME_FONTS[settings.textFont] || GALGAME_FONTS.sans
      if (baseAudio) baseAudio.volume = bgmTargetVolume(!!voiceAudio)
    }

    async function sendMessage() {
      const text = inputEl.value.trim()
      if (!text || busy || !activeCard) return
      busy = true
      inputEl.value = ''
      sendBtn.disabled = true
      queue = []
      clearAuto()
      showLine({ scene: currentUi.scene, sprite: currentUi.sprite, text }, { name: '漂泊者同学', you: true, static: true, noAuto: true })
      showThinking()
      try {
        const data = await postJson('/chat/send', { text })
        chat = data.chat
        const lastMsg = chat.messages[chat.messages.length - 1]
        const lines = parseReply(data.reply, { sprite: currentUi.sprite, scene: currentUi.scene }, lastMsg && lastMsg.annotations)
        busy = false
        if (lines.length) {
          queue = lines.slice(1)
          showLine(lines[0])
          updateVariantInfo()
          saveUiState()
        } else {
          showLine({ scene: currentUi.scene, sprite: currentUi.sprite, text: '（她没说话。）' }, { static: true })
        }
      } catch (err) {
        busy = false
        inputEl.value = text
        stopTyping()
        nameEl.textContent = '系统'
        nameEl.className = 'ng-name you'
        textEl.className = 'ng-text'
        textEl.textContent = '……（她好像没听见）\n' + String((err && err.message) || err)
        updateMore()
      } finally {
        busy = false
        sendBtn.disabled = false
        try { inputEl.focus({ preventScroll: true }) } catch {}
      }
    }

    function renderLog() {
      const parts = []
      chat.messages.forEach((m, idx) => {
        if (m.role === 'user') {
          parts.push('<div class="ng-logline you"><b>漂泊者同学</b><span>' + esc(m.content) + '</span></div>')
        } else {
          const lines = parseReply(m.content, { sprite: defaultSpriteLabel(), scene: defaultSceneLabel() }, m.annotations)
          const shown = lines.length ? lines : [{ text: m.content }]
          for (const line of shown) parts.push('<div class="ng-logline"><b>' + esc(activeCard ? activeCard.name : '角色') + '</b><span>' + esc(line.text) + '</span></div>')
          parts.push('<div class="ng-logline" style="margin-top:-4px"><button class="ng-branchbtn" data-branch="' + idx + '" style="border:1px solid rgba(255,143,190,.35);background:rgba(255,143,190,.08);color:#ffd2e5;border-radius:7px;padding:2px 9px;font:inherit;font-size:10.5px;cursor:pointer">在这里分叉</button></div>')
        }
      })
      logList.innerHTML = parts.join('') || '<div class="ng-logline"><span>还没有对话。</span></div>'
      logEl.scrollTop = logEl.scrollHeight
    }
    function toggleLog(force) {
      const on = typeof force === 'boolean' ? force : !logEl.classList.contains('on')
      if (on && screen !== 'game') return
      logEl.classList.toggle('on', on)
      if (on) renderLog()
    }
    function showScreen(name) {
      screen = name
      for (const s of screens) s.classList.toggle('on', s.dataset.screen === name)
      if (name !== 'game') {
        toggleLog(false)
        hideStageCg()
      }
    }

    // ---- 标题页 ----
    function rgbToHslParts(r, g, b) {
      const max = Math.max(r, g, b)
      const min = Math.min(r, g, b)
      let h = 0
      let s = 0
      const l = (max + min) / 2
      if (max !== min) {
        const d = max - min
        s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
        if (max === r) h = (g - b) / d + (g < b ? 6 : 0)
        else if (max === g) h = (b - r) / d + 2
        else h = (r - g) / d + 4
        h *= 60
      }
      return [h, s, l]
    }
    const accentCache = new Map()
    function accentFromImageUrl(url) {
      if (!url) return Promise.resolve('')
      if (accentCache.has(url)) return accentCache.get(url)
      const p = (async () => {
        try {
          const img = new Image()
          await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; img.src = url })
          const size = 96
          const canvas = document.createElement('canvas')
          canvas.width = size
          canvas.height = size
          const ctx = canvas.getContext('2d', { willReadFrequently: true })
          ctx.drawImage(img, 0, 0, size, size)
          const data = ctx.getImageData(0, 0, size, size).data
          for (const minSat of [0.2, 0.06]) {
            const buckets = new Map()
            for (let i = 0; i < data.length; i += 4) {
              if (data[i + 3] < 200) continue
              const [h, s, l] = rgbToHslParts(data[i] / 255, data[i + 1] / 255, data[i + 2] / 255)
              if (l < 0.12 || l > 0.8 || s < minSat) continue
              if (h <= 43 && l > 0.5 && s < 0.8) continue
              const w = s * s * (1 - Math.abs(l - 0.5))
              const k = Math.floor(h / 20)
              const e = buckets.get(k) || [0, 0, 0, 0]
              e[0] += w
              e[1] += data[i] * w
              e[2] += data[i + 1] * w
              e[3] += data[i + 2] * w
              buckets.set(k, e)
            }
            let best = null
            for (const e of buckets.values()) if (!best || e[0] > best[0]) best = e
            if (best && best[0] > 3) {
              const [h, s] = rgbToHslParts(best[1] / best[0] / 255, best[2] / best[0] / 255, best[3] / best[0] / 255)
              return 'hsl(' + Math.round(h) + ', ' + Math.round(Math.min(0.62, Math.max(0.35, s)) * 100) + '%, 40%)'
            }
          }
        } catch {}
        return ''
      })()
      accentCache.set(url, p)
      return p
    }
    let accentSeq = 0
    function setTitleAccent(url) {
      const seq = ++accentSeq
      if (!url) { titleEl.style.removeProperty('--ng-accent'); return }
      accentFromImageUrl(url).then((accent) => {
        if (seq !== accentSeq) return
        if (accent) titleEl.style.setProperty('--ng-accent', accent)
        else titleEl.style.removeProperty('--ng-accent')
      })
    }
    function relTime(ts) {
      const t = typeof ts === 'number' ? ts : (ts ? new Date(ts).getTime() : 0)
      if (!t || Number.isNaN(t)) return ''
      const diff = Math.max(0, Date.now() - t)
      const min = Math.floor(diff / 60000)
      if (min < 1) return '刚刚'
      if (min < 60) return min + ' 分钟前'
      const hours = Math.floor(min / 60)
      if (hours < 24) return hours + ' 小时前'
      const days = Math.floor(hours / 24)
      if (days < 30) return days + ' 天前'
      return new Date(t).toLocaleDateString()
    }
    function panelDate(ts) {
      const d = new Date(ts || Date.now())
      return String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
    }
    function updatePanelShell() {
      const scene = activeCard
        ? (findScene(chat.scene) || (activeCard.defaultScene && findScene(activeCard.defaultScene)) || (activeCard.scenes && activeCard.scenes[0]))
        : null
      const meta = activeCard
        ? [activeCard.name, scene ? '上次 ' + scene.label : '', panelDate(chat.updatedAt)].filter(Boolean).join(' · ')
        : ''
      el.querySelectorAll('.ng-set-meta,.ng-sv-meta').forEach((n) => { n.textContent = meta })
      el.querySelectorAll('.ng-rail-avatar').forEach((img) => { img.src = (activeCard && activeCard.avatarUrl) || (BASE + '/asset/icon.png') })
      el.querySelectorAll('.ng-set-bg').forEach((n) => { n.style.backgroundImage = scene ? 'url("' + scene.url + '")' : '' })
    }
    function updateSettingsPreview() {
      const bg = q('.ng-spv-bg')
      const spr = q('.ng-spv-sprite')
      const dlg = q('.ng-spv-dialog')
      if (!bg) return
      const scene = activeCard
        ? (findScene(chat.scene) || (activeCard.defaultScene && findScene(activeCard.defaultScene)) || (activeCard.scenes && activeCard.scenes[0]))
        : null
      bg.style.backgroundImage = scene ? 'url("' + scene.url + '")' : ''
      if (spr) {
        const list = titleSpriteList()
        const sp = list.find((s) => s.label === chat.sprite) || list[0]
        if (sp) {
          spr.style.display = ''
          spr.src = sp.url
          spr.classList.toggle('small', /\/asset\//.test(sp.url))
        } else {
          spr.style.display = 'none'
          spr.removeAttribute('src')
        }
      }
      if (dlg) {
        const skin = q('.gs-skin') ? q('.gs-skin').value : 'glass-dark'
        const op = q('.gs-opacity') ? Math.max(0.2, Math.min(1, Number(q('.gs-opacity').value) || 0.7)) : 0.7
        const light = skin === 'glass-light'
        dlg.style.background = light ? 'rgba(255,255,255,' + op + ')' : (skin === 'classic' ? 'rgba(20,16,28,' + op + ')' : 'rgba(12,12,20,' + op + ')')
        dlg.style.color = light ? '#1f1b26' : '#fff'
        const txt = q('.ng-spv-text')
        if (txt) {
          const fsz = q('.gs-fontsize') ? Number(q('.gs-fontsize').value) || 16 : 16
          txt.style.fontSize = Math.max(10, Math.round(fsz * 0.8)) + 'px'
          const f = q('.gs-font') ? q('.gs-font').value : 'sans'
          txt.style.fontFamily = f === 'serif' ? '"Noto Serif SC","Songti SC",SimSun,serif'
            : f === 'kai' ? '"KaiTi","STKaiti",serif'
              : f === 'round' ? '"Noto Sans SC","Microsoft YaHei",sans-serif'
                : '"Noto Sans SC","Microsoft YaHei",sans-serif'
        }
      }
    }
    function renderTitle() {
      const cont = titleEl.querySelector('[data-t="continue"]')
      if (cont) cont.disabled = !(chat.messages && chat.messages.length > 0)
      const hasChat = !!(activeCard && chat.messages && chat.messages.length > 0)
      const hintWrap = q('.ng-thint')
      if (hintWrap) hintWrap.style.display = hasChat ? 'none' : ''
      const hint = q('.ng-thintcard')
      if (hint) hint.textContent = '先选一个角色，开始你们的故事'
      const subCont = titleEl.querySelector('.ng-tsub-cont')
      if (subCont) {
        if (hasChat) {
          const sc = findScene(chat.scene) || (activeCard.defaultScene && findScene(activeCard.defaultScene)) || (activeCard.scenes && activeCard.scenes[0])
          const label = sc ? sc.label : ''
          const t = relTime(chat.updatedAt)
          subCont.innerHTML = (label ? '<b>' + esc(label) + '</b>' : '') +
            (label && t ? '<span class="sep">·</span>' : '') +
            (t ? '<span class="ng-tsub-time">' + esc(t) + '</span>' : '')
        } else subCont.textContent = ''
      }
      const subCard = titleEl.querySelector('.ng-tsub-card')
      if (subCard) subCard.textContent = hasChat ? (activeCard.name || '') : ''
      const tbg = q('.ng-tbg')
      if (tbg) {
        const scene = activeCard
          ? (findScene(chat.scene) || (activeCard.defaultScene && findScene(activeCard.defaultScene)) || (activeCard.scenes && activeCard.scenes[0]))
          : null
        tbg.style.backgroundImage = 'url("' + (scene ? scene.url : BASE + '/asset/dania-dawn.webp') + '")'
      }
      renderTitleSprite()
    }
    function titleSpriteList() { return activeCard && Array.isArray(activeCard.sprites) ? activeCard.sprites : [] }
    function applyTitleSprite() {
      const node = q('.ng-tt-sprite')
      if (!node) return
      const list = titleSpriteList()
      if (!list.length) { node.removeAttribute('src'); node.style.display = 'none'; setTitleAccent(''); return }
      const sp = list[Math.min(Math.max(0, titleSpriteIndex), list.length - 1)]
      if (!sp) { node.removeAttribute('src'); node.style.display = 'none'; setTitleAccent(''); return }
      node.style.display = ''
      node.src = sp.url
      node.title = sp.label || ''
      node.classList.toggle('small', /\/asset\//.test(sp.url))
      setTitleAccent(sp.url)
    }
    function renderTitleSprite() {
      const list = titleSpriteList()
      const i = list.findIndex((s) => s.label === chat.sprite)
      titleSpriteIndex = i >= 0 ? i : 0
      applyTitleSprite()
    }
    function cycleTitleSprite() {
      const list = titleSpriteList()
      if (!list.length) return
      titleSpriteIndex = (titleSpriteIndex + 1) % list.length
      applyTitleSprite()
    }

    function updateSplash() {
      const splash = q('.ng-splash')
      if (!splash) return
      splash.classList.toggle('ready', !!splashReady)
      const tap = q('.ng-splash-tap')
      if (tap) tap.textContent = splashReady ? '点击进入游戏' : '正在准备…'
    }
    function enterSplash() {
      if (!splashReady || splashLeaving || screen !== 'splash') return
      splashLeaving = true
      const splash = q('.ng-splash')
      const flash = q('.ng-whiteflash')
      if (splash) splash.classList.add('leaving')
      if (flash) flash.classList.add('on')
      setTimeout(() => {
        showScreen('title')
        renderTitle()
        splashLeaving = false
      }, 240)
      setTimeout(() => {
        if (flash) flash.classList.remove('on')
        if (splash) splash.classList.remove('leaving')
      }, 600)
    }

    function cardMatches(card, filter) {
      const f = String(filter || '').trim().toLowerCase()
      if (!f) return true
      return [card.name, card.creator, card.version, ...(card.tags || [])].some((v) => String(v || '').toLowerCase().includes(f))
    }
    function renderSelect() {
      const filter = q('.ng-searchin').value || ''
      const list = cards.filter((c) => cardMatches(c, filter))
      cardGrid.innerHTML = list.map((c) =>
        '<button class="ng-card' + (c.id === selectedCardId ? ' on' : '') + '" data-id="' + esc(c.id) + '">' +
        '<div class="ng-cardimg"><img src="' + esc(c.avatarUrl || (BASE + '/asset/icon.png')) + '" alt=""></div>' +
        '<b>' + esc(c.name) + '</b><small>' + esc(c.creator || '') + (c.version ? ' · ' + esc(c.version) : '') + '</small></button>').join('') ||
        '<div class="ng-hint" style="grid-column:1/-1;font-size:12px;color:#9fb0cf">没有匹配的角色。</div>'
      renderDetail()
    }
    function renderDetail() {
      const card = cards.find((c) => c.id === selectedCardId) || cards[0]
      if (!card) return
      const av = q('.ng-davatar')
      if (av) av.src = card.avatarUrl || (BASE + '/asset/icon.png')
      q('.ng-dname').textContent = card.name || ''
      const srcLabel = card.source === 'builtin' ? '内置角色' : (card.source === 'animavn' ? 'AnimaVN 素材' : '用户卡')
      q('.ng-dmeta').textContent = srcLabel + (card.version ? ' · ' + card.version : '') + (card.creator ? ' · ' + card.creator : '') + (card.edited ? ' · 已编辑' : '')
      q('.ng-dtags').innerHTML = (card.tags || []).slice(0, 10).map((t) => '<span>' + esc(t) + '</span>').join('')
      q('.ng-dnotes').textContent = card.creatorNotes || card.description || ''
      q('.ng-dstats').textContent = '立绘 ' + ((card.sprites || []).length) + ' · 场景 ' + ((card.scenes || []).length) + ' · 音乐 ' + ((card.bgms || []).length)
    }

    async function startNewChat(card) {
      try {
        const data = await postJson('/chats/new', { cardId: card.id })
        chat = data.chat
        activeCard = card
        selectedCardId = card.id
        currentUi = {
          scene: (findScene(chat.scene) && chat.scene) || card.defaultScene || (card.scenes && card.scenes[0] && card.scenes[0].label) || '',
          sprite: (findSprite(chat.sprite) && chat.sprite) || (card.sprites && card.sprites[0] && card.sprites[0].label) || '',
        }
        const greeting = (chat.messages[0] && chat.messages[0].content) || '……'
        const lines = parseReply(greeting, { sprite: currentUi.sprite, scene: currentUi.scene })
        enterGame(lines.length ? lines : [{ sprite: currentUi.sprite, scene: currentUi.scene, text: greeting }])
      } catch (err) {
        const hint = q('.ng-thintcard')
        if (hint) hint.textContent = '开始失败：' + String((err && err.message) || err)
      }
    }
    function startCard(card) {
      if (!card) return
      if (chat.cardId === card.id && chat.messages && chat.messages.length > 0) {
        activeCard = card
        enterGame()
      } else {
        startNewChat(card)
      }
    }
    function reconstructLast() {
      let last = null
      for (let i = chat.messages.length - 1; i >= 0; i--) {
        if (chat.messages[i].role === 'assistant') { last = chat.messages[i]; break }
      }
      stopTyping()
      queue = []
      if (last) {
        const lines = parseReply(last.content, { sprite: currentUi.sprite || defaultSpriteLabel(), scene: currentUi.scene || defaultSceneLabel() }, last.annotations)
        const finalLine = lines[lines.length - 1]
        if (finalLine) {
          nameEl.textContent = activeCard ? activeCard.name : '达妮娅'
          nameEl.className = 'ng-name'
          textEl.className = 'ng-text'
          textEl.style.fontSize = (Number(settings.fontSize) || 15) + 'px'
          textEl.textContent = finalLine.text
          moreEl.classList.remove('on')
          return
        }
      }
      nameEl.textContent = activeCard ? activeCard.name : '达妮娅'
      nameEl.className = 'ng-name'
      textEl.className = 'ng-text'
      textEl.textContent = '……'
    }
    function enterGame(initialLines) {
      if (!activeCard) activeCard = cards.find((c) => c.id === chat.cardId) || cards[0] || null
      if (!activeCard) return
      showScreen('game')
      hideStageCg()
      q('.ng-gamename').textContent = activeCard.name || ''
      q('.ng-gameinfo').textContent = (activeCard.source === 'builtin' ? '内置角色' : '素材库角色') + ' · ' + (activeCard.version || '')
      applySettingsToUi()
      stopTyping()
      clearAuto()
      queue = []
      currentUi = {
        scene: (findScene(chat.scene) && chat.scene) || defaultSceneLabel(),
        sprite: (findSprite(chat.sprite) && chat.sprite) || defaultSpriteLabel(),
      }
      applyStage()
      renderTitle()
      if (Array.isArray(initialLines) && initialLines.length) {
        queue = initialLines.slice(1)
        showLine(initialLines[0])
        updateMore()
        saveUiState()
      } else {
        reconstructLast()
      }
      updateAutoButton()
      updateVariantInfo()
    }
    function updateAutoButton() {
      for (const b of el.querySelectorAll('.ng-auto, .ng-gauto')) b.classList.toggle('on', autoPlay)
    }
    function toggleAuto() {
      autoPlay = !autoPlay
      updateAutoButton()
      if (autoPlay) { if (queue.length && !typing) scheduleAuto(); else if (typing) lineDone() }
      else clearAuto()
    }

    // ---- 上一版 / 下一版 / 重来 / 分叉 ----
    function lastAssistant() {
      for (let i = chat.messages.length - 1; i >= 0; i--) {
        if (chat.messages[i].role === 'assistant') return chat.messages[i]
      }
      return null
    }
    function updateVariantInfo() {
      const node = q('.ng-vcount')
      if (!node) return
      const msg = lastAssistant()
      if (msg && Array.isArray(msg.variants) && msg.variants.length > 1) {
        node.textContent = '版本 ' + ((msg.variantIndex || 0) + 1) + '/' + msg.variants.length
      } else if (msg && Array.isArray(msg.variants) && msg.variants.length === 1) {
        node.textContent = ''
      } else {
        node.textContent = ''
      }
    }
    async function switchVariant(dir) {
      if (busy) return
      try {
        const data = await postJson('/chat/variant', { dir })
        chat = data.chat
        const lines = parseReply(data.reply, { sprite: currentUi.sprite, scene: currentUi.scene })
        clearAuto()
        queue = lines.slice(1)
        busy = false
        showLine(lines[0] || { sprite: currentUi.sprite, scene: currentUi.scene, text: data.reply })
        updateMore()
        updateVariantInfo()
        saveUiState()
      } catch (err) {
        nameEl.textContent = '系统'
        nameEl.className = 'ng-name you'
        textEl.className = 'ng-text'
        textEl.textContent = String((err && err.message) || err)
      }
    }
    async function regenerateLast() {
      if (busy) return
      busy = true
      sendBtn.disabled = true
      clearAuto()
      const msg = lastAssistant()
      if (!msg) { busy = false; sendBtn.disabled = false; return }
      showThinking()
      try {
        const data = await postJson('/chat/regenerate')
        chat = data.chat
        const lastMsg = chat.messages[chat.messages.length - 1]
        const lines = parseReply(data.reply, { sprite: currentUi.sprite, scene: currentUi.scene }, lastMsg && lastMsg.annotations)
        busy = false
        queue = lines.slice(1)
        showLine(lines[0] || { sprite: currentUi.sprite, scene: currentUi.scene, text: data.reply })
        updateMore()
        updateVariantInfo()
        saveUiState()
      } catch (err) {
        busy = false
        nameEl.textContent = '系统'
        nameEl.className = 'ng-name you'
        textEl.className = 'ng-text'
        textEl.textContent = '重来失败：' + String((err && err.message) || err)
      } finally {
        busy = false
        sendBtn.disabled = false
      }
    }
    async function branchFrom(index) {
      if (busy) return
      try {
        const data = await postJson('/chat/branch', { index })
        chat = data.chat
        activeCard = cards.find((c) => c.id === chat.cardId) || activeCard
        selectedCardId = activeCard ? activeCard.id : selectedCardId
        queue = []
        toggleLog(false)
        enterGame()
      } catch (err) {
        logList.insertAdjacentHTML('beforeend', '<div class="ng-logline" style="color:#ff9d8a">分叉失败：' + esc(String((err && err.message) || err)) + '</div>')
      }
    }

    // ---- 设置 ----
    let voiceCfg = null
    const VOICE_HINTS = {
      'gpt-sovits': 'GPT-SoVITS 用 ~/.dsh/dania-voice/config.json 的部署与音色（下面这些不用填）；服务没开会自动拉起。',
      openai: 'OpenAI 兼容 /audio/speech：地址填到 /v1（例如 https://api.openai.com/v1），模型如 tts-1，voice 如 alloy。',
      minimax: 'MiniMax 原生接口：地址 api.minimaxi.com 或 api.minimax.io，模型 speech-2.8-hd，voice 填 voice_id。',
      indextts: 'IndexTTS：地址填本机小服务（如 http://127.0.0.1:7860），参考音频填 spk 音频路径（绝对路径或相对 GPT-SoVITS 根目录），情绪强度 0~1。',
      fish: 'Fish Audio：地址 api.fish.audio，模型 drama-3，参考音频填本地 wav 路径（绝对路径或相对 GPT-SoVITS 根目录），参考文本必填。',
    }
    const VOICE_DEFAULTS = {
      openai: { baseUrl: 'https://api.openai.com/v1', model: 'tts-1', voice: 'alloy' },
      minimax: { baseUrl: 'https://api.minimaxi.com', model: 'speech-2.8-hd' },
      indextts: { baseUrl: 'http://127.0.0.1:7860' },
      fish: { baseUrl: 'https://api.fish.audio', model: 'drama-3' },
    }
    async function refreshVoiceConfig() {
      voiceCfg = (await api('/voice/config')).config || null
      renderVoiceConfig()
    }
    function renderVoiceConfig() {
      if (!voiceCfg) return
      q('.gs-engine').value = voiceCfg.engine || 'gpt-sovits'
      q('.gs-engbase').value = voiceCfg.baseUrl || ''
      q('.gs-engkey').value = ''
      q('.gs-engkey').placeholder = voiceCfg.hasKey ? '已保存（留空不改）' : '只保存在本机'
      q('.gs-engmodel').value = voiceCfg.model || ''
      q('.gs-engvoice').value = voiceCfg.voice || ''
      q('.gs-engref').value = voiceCfg.refAudio || ''
      q('.gs-engprompt').value = voiceCfg.promptText || ''
      q('.gs-englang').value = voiceCfg.lang || 'zh'
      q('.gs-emoalpha').value = String(voiceCfg.emoAlpha == null ? 0.8 : voiceCfg.emoAlpha)
      applyVoiceEngineUi(false)
    }
    function applyVoiceEngineUi(fillDefaults) {
      const engine = q('.gs-engine').value
      el.querySelectorAll('.gs-engrow').forEach((row) => { row.style.display = engine === 'gpt-sovits' ? 'none' : '' })
      q('.gs-enginfo').textContent = VOICE_HINTS[engine] || ''
      if (fillDefaults && VOICE_DEFAULTS[engine]) {
        const defs = VOICE_DEFAULTS[engine]
        for (const [sel, val] of [['.gs-engbase', defs.baseUrl], ['.gs-engmodel', defs.model], ['.gs-engvoice', defs.voice]]) {
          const node = q(sel)
          if (node && !node.value.trim()) node.value = val || ''
        }
      }
    }
    function renderSettings() {
      if (!status) return
      q('.gs-source').value = settings.source === 'custom' ? 'custom' : 'dsh'
      const dsh = status.dsh || {}
      q('.gs-dshinfo').textContent = dsh.model
        ? '当前会话：' + (dsh.provider || '') + ' / ' + dsh.model + (dsh.available ? '' : '（llm 服务不可用）')
        : '当前 DSH 会话还没有可用模型。'
      const list = status.connections || []
      const connSel = q('.gs-conn')
      connSel.innerHTML = list.map((c) => '<option value="' + esc(c.id) + '">' + esc(c.name) + (c.model ? ' · ' + esc(c.model) : '') + '</option>').join('') || '<option value="">（还没有连接）</option>'
      if (settings.connectionId && list.some((c) => c.id === settings.connectionId)) connSel.value = settings.connectionId
      q('.gs-temp').value = String(settings.temperature == null ? 0.9 : settings.temperature)
      q('.gs-speed').value = String(settings.textSpeed == null ? 24 : settings.textSpeed)
      q('.gs-autodelay').value = String(settings.autoDelay == null ? 1.6 : settings.autoDelay)
      q('.gs-fontsize').value = String(settings.fontSize == null ? 15 : settings.fontSize)
      q('.gs-opacity').value = String(settings.boxOpacity == null ? 0.86 : settings.boxOpacity)
      q('.gs-bgmvol').value = String(settings.bgmVolume == null ? 0.35 : settings.bgmVolume)
      q('.gs-voice').value = settings.voiceEnabled === false ? '0' : '1'
      q('.gs-voicevol').value = String(settings.voiceVolume == null ? 1 : settings.voiceVolume)
      q('.gs-voicespeed').value = String(settings.voiceSpeed == null ? 1 : settings.voiceSpeed)
      q('.gs-maxctx').value = String(settings.maxContext == null ? 16384 : settings.maxContext)
      q('.gs-skin').value = ['classic', 'glass-dark', 'glass-light'].includes(settings.boxSkin) ? settings.boxSkin : 'glass-dark'
      q('.gs-font').value = ['serif', 'sans', 'round', 'kai'].includes(settings.textFont) ? settings.textFont : 'sans'
      q('.gs-duck').value = settings.duckMusic === false ? '0' : '1'
      q('.gs-decision').value = ['off', 'dsh', 'custom'].includes(settings.decisionSource) ? settings.decisionSource : 'off'
      const decSel = q('.gs-decconn')
      decSel.innerHTML = list.map((c) => '<option value="' + esc(c.id) + '">' + esc(c.name) + (c.model ? ' · ' + esc(c.model) : '') + '</option>').join('') || '<option value="">（还没有连接）</option>'
      if (settings.decisionConnectionId && list.some((c) => c.id === settings.decisionConnectionId)) decSel.value = settings.decisionConnectionId
      q('.gs-decrow').style.display = q('.gs-decision').value === 'custom' ? 'flex' : 'none'
      q('.gs-connrow').style.display = q('.gs-source').value === 'custom' ? 'flex' : 'none'
      updateSettingsPreview()
    }
    function fillConnectionForm() {
      const id = q('.gs-conn').value
      const conn = status && (status.connections || []).find((c) => c.id === id)
      q('.gs-id').value = conn ? conn.id : ''
      q('.gs-name').value = conn ? conn.name : ''
      q('.gs-type').value = conn ? conn.apiType : 'openai_compatible'
      q('.gs-url').value = conn ? conn.baseUrl : ''
      q('.gs-model').value = conn ? conn.model : ''
      q('.gs-key').value = ''
      q('.gs-key').placeholder = conn && conn.hasKey ? '已保存（留空不改）' : '只保存在本机'
    }
    async function refreshStatus() {
      status = await api('/status')
      settings = status.settings || settings
      renderSettings()
      applySettingsToUi()
    }
    function showMsg(sel, text, ok) {
      const node = q(sel)
      if (!node) return
      node.textContent = text
      node.classList.toggle('ok', !!ok)
    }
    function toggleSettings(force) {
      const on = typeof force === 'boolean' ? force : !settingsEl.classList.contains('on')
      settingsEl.classList.toggle('on', on)
      if (on) {
        el.querySelectorAll('.ng-panel').forEach((p) => { if (p !== settingsEl) p.classList.remove('on') })
        updatePanelShell()
        refreshStatus().catch(() => {})
        refreshVoiceConfig().catch(() => {})
      }
    }
    function toggleDebug(force) {
      const on = typeof force === 'boolean' ? force : !debugEl.classList.contains('on')
      debugEl.classList.toggle('on', on)
      if (on) openDebug().catch(() => {})
    }
    async function openDebug() {
      debugData = await api('/debug?cardId=' + encodeURIComponent(activeCard ? activeCard.id : 'dania'))
      const stats = debugData.stats || {}
      q('.ng-dbgmeta').textContent = (debugData.card.name || '') + ' · 提示词约 ' + (stats.totalTokens || 0) + '/' + (stats.budget || 0) + ' tokens · 历史 ' + (stats.messageCount || 0) + ' 条' +
        (stats.dropped ? '（裁掉 ' + stats.dropped + ' 条）' : '') + ' · 世界书命中 ' + ((stats.worldHits || []).length) + ' 条 · 立绘 ' + debugData.card.sprites + ' · 场景 ' + debugData.card.scenes + ' · 音乐 ' + debugData.card.bgms
      q('.ng-dbgsys').textContent = debugData.system || ''
      q('.ng-dbgchat').textContent = (debugData.messages || []).map((m) => m.role + ': ' + m.content).join('\n\n') || '（空）'
    }
    async function toggleSaves(force) {
      const on = typeof force === 'boolean' ? force : !savesEl.classList.contains('on')
      savesEl.classList.toggle('on', on)
      if (!on) return
      el.querySelectorAll('.ng-panel').forEach((p) => { if (p !== savesEl) p.classList.remove('on') })
      updatePanelShell()
      const list = q('.ng-savelist')
      list.innerHTML = '<div class="hint">正在读取…</div>'
      try {
        const data = await api('/chats')
        const chats = data.chats || []
        if (!chats.length) { list.innerHTML = '<div class="hint">还没有对话。</div>'; return }
        list.innerHTML = chats.map((c) => {
          const isCurrent = data.currentId === c.id
          return '<button class="ng-saveitem" data-chat="' + esc(c.id) + '">' +
            '<div class="ng-svthumb">' +
            (c.sceneUrl ? '<img src="' + esc(c.sceneUrl) + '" alt="">' : '') +
            (isCurrent ? '<span class="ng-svbadge">上次玩的</span>' : '') +
            (c.sceneLabel ? '<span class="ng-svscene">' + esc(c.sceneLabel) + '</span>' : '') +
            '</div>' +
            '<div class="ng-svbody">' +
            '<img class="ng-svavatar" src="' + esc(c.avatarUrl || (BASE + '/asset/icon.png')) + '" alt="">' +
            '<div class="ng-svname">' + esc(c.cardName || '对话') + '<small>' + esc(relTime(c.updatedAt)) + (c.count ? ' · ' + c.count + ' 条' : '') + '</small></div>' +
            '<div class="ng-svpreview">' + esc(c.preview || '（还没有台词）') + '</div>' +
            '</div></button>'
        }).join('')
        list.querySelectorAll('[data-chat]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            try {
              const res = await postJson('/chats/switch', { id: btn.dataset.chat })
              chat = res.chat
              activeCard = cards.find((c) => c.id === chat.cardId) || cards.find((c) => c.id === 'dania') || cards[0] || null
              selectedCardId = activeCard ? activeCard.id : selectedCardId
              currentUi = {
                scene: (findScene(chat.scene) && chat.scene) || defaultSceneLabel(),
                sprite: (findSprite(chat.sprite) && chat.sprite) || defaultSpriteLabel(),
              }
              savesEl.classList.remove('on')
              enterGame()
            } catch (err) { list.innerHTML = '<div class="hint">读取失败：' + esc(String((err && err.message) || err)) + '</div>' }
          })
        })
      } catch (err) {
        list.innerHTML = '<div class="hint">读取存档失败：' + esc(String((err && err.message) || err)) + '</div>'
      }
    }
    // ---- CG 相册 / NovelAI 生图 ----
    const CG_SCENE_EN = {
      '教室': 'classroom', '走廊': 'school hallway', '天台': 'school rooftop', '天台·黄昏': 'school rooftop at sunset',
      '天台·夜': 'school rooftop at night', '图书馆': 'library', '操场': 'school sports field', '社团活动室': 'clubroom',
      '保健室': 'infirmary', '校门': 'school gate', '上学路': 'road to school', '卧室': 'bedroom', '卧室·黄昏': 'bedroom at sunset',
      '卧室·夜': 'bedroom at night', '客厅': 'living room', '客厅·夜': 'living room at night', '厨房': 'kitchen', '玄关': 'entryway',
      '街道': 'street', '街道·黄昏': 'street at sunset', '街道·夜': 'street at night', '商业街': 'shopping street',
      '商业街·夜': 'shopping street at night', '便利店': 'convenience store', '咖啡店': 'cafe', '公园': 'park',
      '公园·黄昏': 'park at sunset', '公园·夜': 'park at night', '办公室': 'office', '车站': 'train station',
      '车站·黄昏': 'train station at sunset', '车站·夜': 'train station at night', '海边': 'seaside',
    }
    let cgConfig = null
    let cgList = []
    let cgCurrentId = ''
    function cgSceneEnglish(label) { return CG_SCENE_EN[String(label || '').trim()] || String(label || '').trim() }
    function renderCgConfig() {
      if (!cgConfig) return
      const key = q('.cg-key')
      key.value = ''
      key.placeholder = cgConfig.hasKey ? '已保存（留空不改）' : '只保存在本机'
      q('.cg-model').value = NAI_MODELS_CLIENT.includes(cgConfig.model) ? cgConfig.model : 'nai-diffusion-5-curated'
      q('.cg-base').value = cgConfig.baseUrl || 'https://image.novelai.net'
      q('.cg-quality').value = cgConfig.qualityPreset === 'light' ? 'light' : 'standard'
      q('.cg-uc').value = ['heavy', 'light', 'human'].includes(cgConfig.ucPreset) ? cgConfig.ucPreset : 'heavy'
      const size = (cgConfig.width || 1024) + 'x' + (cgConfig.height || 1024)
      q('.cg-size').value = Array.from(q('.cg-size').options).some((o) => o.value === size) ? size : '1024x1024'
      q('.cg-steps').value = String(cgConfig.steps || 28)
    }
    function renderCgList() {
      const grid = q('.ng-cggrid')
      if (!cgList.length) { grid.innerHTML = '<div class="hint" style="grid-column:1/-1">还没有 CG。</div>'; return }
      grid.innerHTML = cgList.map((cg) => '<button class="ng-cgitem" data-cgid="' + esc(cg.id) + '"><img loading="lazy" src="' + esc(cg.url) + '" alt=""><span>' + esc(cg.scene || cg.prompt || 'CG') + '</span></button>').join('')
    }
    function showStageCg(url) {
      const node = q('.ng-cgstage')
      const img = node.querySelector('img')
      if (img) img.src = url
      node.classList.add('on')
    }
    function hideStageCg() {
      const node = q('.ng-cgstage')
      if (!node) return
      node.classList.remove('on')
      const img = node.querySelector('img')
      if (img) img.removeAttribute('src')
    }
    function showCgView(cg) {
      cgCurrentId = cg.id
      q('.cgv-img').src = cg.url
      q('.cgv-meta').textContent = [cg.prompt, cg.model, (cg.width || '') + '×' + (cg.height || ''), 'seed ' + cg.seed, new Date(cg.createdAt || Date.now()).toLocaleString()].filter(Boolean).join(' · ')
      q('.ng-cgview').classList.add('on')
    }
    function hideCgView() {
      q('.ng-cgview').classList.remove('on')
      q('.cgv-img').removeAttribute('src')
      cgCurrentId = ''
    }
    async function refreshCgList() {
      const data = await api('/cg')
      cgList = data.cg || []
      renderCgList()
    }
    async function openCg(fromGame) {
      cgEl.classList.add('on')
      hideCgView()
      try {
        const [cfgData, cgData] = await Promise.all([api('/image/config'), api('/cg')])
        cgConfig = cfgData.config
        cgList = cgData.cg || []
        renderCgConfig()
        renderCgList()
        if (fromGame) {
          const label = currentUi.scene || defaultSceneLabel()
          q('.cg-scene').value = label
          const en = cgSceneEnglish(label)
          const charTag = activeCard ? (activeCard.id === 'dania' ? 'dania (wuthering waves)' : activeCard.name) : ''
          q('.cg-prompt').value = ['1girl, solo', charTag, en ? en + ' background' : '', 'visual novel CG', 'cinematic lighting', 'anime style'].filter(Boolean).join(', ')
        }
      } catch (err) {
        showMsg('.cg-cfgmsg', '读取失败：' + String((err && err.message) || err))
      }
    }
    async function saveCgConfig() {
      try {
        const data = await postJson('/image/config', {
          apiKey: q('.cg-key').value,
          model: q('.cg-model').value,
          baseUrl: q('.cg-base').value.trim(),
          qualityPreset: q('.cg-quality').value,
          ucPreset: q('.cg-uc').value,
        })
        cgConfig = data.config
        renderCgConfig()
        showMsg('.cg-cfgmsg', '生图设置已保存。', true)
      } catch (err) {
        showMsg('.cg-cfgmsg', '保存失败：' + String((err && err.message) || err))
      }
    }
    async function generateCg() {
      const prompt = q('.cg-prompt').value.trim()
      if (!prompt) { showMsg('.cg-msg', '先写提示词。'); return }
      const size = (q('.cg-size').value || '1024x1024').split('x')
      const seedText = q('.cg-seed').value.trim()
      const btn = q('.cg-generate')
      btn.disabled = true
      showMsg('.cg-msg', '正在生成，可能要半分钟到一两分钟……', true)
      try {
        const res = await postJson('/image/generate', {
          prompt,
          negative: q('.cg-neg').value.trim(),
          width: Number(size[0]),
          height: Number(size[1]),
          steps: Number(q('.cg-steps').value) || undefined,
          seed: seedText === '' ? undefined : Number(seedText),
          cardId: activeCard ? activeCard.id : '',
          scene: q('.cg-scene').value.trim(),
        })
        showMsg('.cg-msg', '画好了。', true)
        await refreshCgList()
        showCgView(res.cg)
      } catch (err) {
        showMsg('.cg-msg', '生成失败：' + String((err && err.message) || err))
      } finally {
        btn.disabled = false
      }
    }
    cgEl.addEventListener('click', async (e) => {
      if (e.target.closest('.cg-savecfg')) { saveCgConfig(); return }
      if (e.target.closest('.cg-generate')) { generateCg(); return }
      if (e.target.closest('.cgv-close')) { hideCgView(); return }
      if (e.target.closest('.cgv-show')) {
        if (!cgCurrentId) return
        if (screen !== 'game') { showMsg('.cg-msg', '先点「继续」或开始一段对话进入游戏页，再展示这张 CG。'); return }
        const cg = cgList.find((x) => x.id === cgCurrentId)
        if (cg) {
          hideCgView()
          cgEl.classList.remove('on')
          showStageCg(cg.url)
        }
        return
      }
      if (e.target.closest('.cgv-del')) {
        if (!cgCurrentId) return
        try {
          await postJson('/cg/delete', { id: cgCurrentId })
          hideCgView()
          await refreshCgList()
        } catch (err) { showMsg('.cg-msg', '删除失败：' + String((err && err.message) || err)) }
        return
      }
      const item = e.target.closest('.ng-cgitem')
      if (item) {
        const cg = cgList.find((x) => x.id === item.dataset.cgid)
        if (cg) showCgView(cg)
      }
    })

    // ---- 素材库（角色立绘 / 背景 / 音乐试听）----
    let libAudio = null
    let libAudioUrl = ''
    function stopLibAudio() {
      if (libAudio) { try { libAudio.pause() } catch {} }
      libAudio = null
      libAudioUrl = ''
      libraryEl.querySelectorAll('[data-libmusic]').forEach((b) => { b.textContent = '▶ ' + (b.dataset.label || '') })
    }
    async function openLibrary() {
      libraryEl.classList.add('on')
      q('.ng-libinfo').textContent = '正在读取…'
      try {
        const lib = await api('/library')
        const list = lib.cards || []
        const groups = []
        for (const c of list) {
          const sp = c.sprites || []
          if (!sp.length) continue
          groups.push('<div class="ng-libgroup"><b>' + esc(c.name) + ' · ' + sp.length + ' 张</b>' +
            sp.map((s) => '<div class="ng-libitem sprite" title="' + esc(s.label) + '"><img loading="lazy" src="' + esc(s.url) + '" alt=""><span>' + esc(s.label) + '</span></div>').join('') + '</div>')
        }
        q('.ng-libsprites').innerHTML = groups.join('') || '<div class="hint">还没有立绘。</div>'
        const seen = new Set()
        const scenes = []
        for (const c of list) for (const s of (c.scenes || [])) if (s.url && !seen.has(s.url)) { seen.add(s.url); scenes.push(s) }
        q('.ng-libscenes').innerHTML = scenes.map((s) => '<div class="ng-libitem" title="' + esc(s.label) + '"><img loading="lazy" src="' + esc(s.url) + '" alt=""><span>' + esc(s.label) + '</span></div>').join('') || '<div class="hint">还没有背景。</div>'
        const seenM = new Set()
        const musics = []
        for (const c of list) for (const m of (c.bgms || [])) if (m.url && !seenM.has(m.url)) { seenM.add(m.url); musics.push(m) }
        q('.ng-libmusic').innerHTML = musics.map((m) => '<button data-libmusic="' + esc(m.url) + '" data-label="' + esc(m.label) + '">▶ ' + esc(m.label) + '</button>').join('') || '<div class="hint">还没有音乐。</div>'
        q('.ng-libinfo').textContent = '共 ' + list.length + ' 张角色卡 · ' + scenes.length + ' 张背景 · ' + musics.length + ' 首音乐（只读；点音乐试听，再点暂停）'
      } catch (err) {
        q('.ng-libinfo').textContent = '读取失败：' + String((err && err.message) || err)
      }
    }
    libraryEl.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-libmusic]')
      if (!btn) return
      const url = btn.dataset.libmusic
      if (libAudio && libAudioUrl === url) {
        if (libAudio.paused) { libAudio.play().catch(() => {}); btn.textContent = '⏸ ' + (btn.dataset.label || '') }
        else { libAudio.pause(); btn.textContent = '▶ ' + (btn.dataset.label || '') }
        return
      }
      stopLibAudio()
      libAudio = new Audio(url)
      libAudioUrl = url
      libAudio.loop = true
      const vol = Number(settings.bgmVolume)
      libAudio.volume = Number.isFinite(vol) ? Math.max(0, Math.min(1, vol)) : 0.35
      libAudio.play().catch(() => {})
      btn.textContent = '⏸ ' + (btn.dataset.label || '')
    })

    // ---- 预设（块开关 / 排序 / 编辑 / 导入） ----
    let presetData = null
    async function togglePresets(force) {
      const on = typeof force === 'boolean' ? force : !presetEl.classList.contains('on')
      presetEl.classList.toggle('on', on)
      if (on) refreshPresets().catch((err) => showMsg('.ps-msg', '读取预设失败：' + String((err && err.message) || err)))
    }
    async function refreshPresets() {
      presetData = await api('/presets')
      renderPreset()
    }
    function renderPreset() {
      if (!presetData) return
      const sel = q('.ps-select')
      sel.innerHTML = (presetData.presets || []).map((p) => '<option value="' + esc(p.id) + '">' + esc(p.name) + '（' + p.blocks + ' 块）' + (p.id === presetData.currentId ? ' · 当前' : '') + '</option>').join('')
      sel.value = presetData.currentId
      const P = presetData.preset
      q('.ps-info').textContent = P ? ('当前：' + (P.name || '') + ' · ' + P.prompt_order[0].order.length + ' 块（勾选启用，▲▼ 调顺序；标记块的内容由角色卡/世界书/画面指令自动生成）') : ''
      const byId = new Map((P?.prompts || []).map((p) => [p.identifier, p]))
      q('.ps-blocks').innerHTML = (P?.prompt_order[0].order || []).map((item, idx) => {
        const def = byId.get(item.identifier) || { name: item.identifier, marker: true, content: '' }
        return '<div class="ng-psblock" data-idx="' + idx + '" data-ident="' + esc(item.identifier) + '">' +
          '<div class="ps-bhead"><label><input type="checkbox" class="ps-enabled"' + (item.enabled !== false ? ' checked' : '') + '>' + esc(def.name || item.identifier) + ' <small>' + esc(item.identifier) + '</small></label>' +
          '<button class="ps-up" title="上移">▲</button><button class="ps-down" title="下移">▼</button></div>' +
          (def.marker ? '<div class="ps-marker">自动内容（角色卡 / 世界书 / 画面指令）</div>' : '<textarea class="ps-content" spellcheck="false">' + esc(def.content || '') + '</textarea>') +
          '</div>'
      }).join('')
    }
    function syncPresetFromDom() {
      if (!presetData || !presetData.preset) return
      const P = presetData.preset
      const byId = new Map(P.prompts.map((p) => [p.identifier, p]))
      presetEl.querySelectorAll('.ng-psblock').forEach((block) => {
        const idx = Number(block.dataset.idx)
        const ident = block.dataset.ident
        const item = P.prompt_order[0].order[idx]
        if (!item) return
        const cb = block.querySelector('.ps-enabled')
        if (cb) item.enabled = cb.checked
        const def = byId.get(ident)
        if (def) {
          if (cb) def.enabled = cb.checked
          const ta = block.querySelector('.ps-content')
          if (ta) def.content = ta.value
        }
      })
    }
    async function savePreset() {
      syncPresetFromDom()
      try {
        await postJson('/presets/save', { id: presetData.currentId, preset: presetData.preset })
        showMsg('.ps-msg', '预设已保存。', true)
        await refreshPresets()
        showMsg('.ps-msg', '预设已保存。', true)
      } catch (err) {
        showMsg('.ps-msg', '保存失败：' + String((err && err.message) || err))
      }
    }
    function bindPresetEvents() {
      presetEl.addEventListener('change', async (e) => {
        if (!e.target.closest('.ps-select')) return
        try {
          await postJson('/presets/select', { id: q('.ps-select').value })
          await refreshPresets()
          showMsg('.ps-msg', '已切换预设。', true)
        } catch (err) { showMsg('.ps-msg', '切换失败：' + String((err && err.message) || err)) }
      })
      presetEl.addEventListener('click', async (e) => {
        const up = e.target.closest('.ps-up')
        const down = e.target.closest('.ps-down')
        if (up || down) {
          syncPresetFromDom()
          const block = e.target.closest('.ng-psblock')
          const idx = Number(block.dataset.idx)
          const order = presetData.preset.prompt_order[0].order
          const j = up ? idx - 1 : idx + 1
          if (j >= 0 && j < order.length) {
            const t = order[idx]; order[idx] = order[j]; order[j] = t
            renderPreset()
          }
          return
        }
        if (e.target.closest('.ps-save')) { savePreset(); return }
        if (e.target.closest('.ps-import')) { q('.ps-importfile').click(); return }
        if (e.target.closest('.ps-reset')) {
          if (!presetData || !presetData.currentId) return
          try {
            await postJson('/presets/reset', { id: presetData.currentId })
            await refreshPresets()
            showMsg('.ps-msg', '已恢复默认块。', true)
          } catch (err) { showMsg('.ps-msg', '恢复失败：' + String((err && err.message) || err)) }
          return
        }
        if (e.target.closest('.ps-delete')) {
          if (!presetData || !presetData.currentId) return
          try {
            await postJson('/presets/delete', { id: presetData.currentId })
            await refreshPresets()
            showMsg('.ps-msg', '已删除预设。', true)
          } catch (err) { showMsg('.ps-msg', '删除失败：' + String((err && err.message) || err)) }
        }
      })
      q('.ps-importfile').addEventListener('change', async (e) => {
        const file = e.target.files && e.target.files[0]
        e.target.value = ''
        if (!file) return
        try {
          const data = await readFileBase64(file)
          const res = await postJson('/presets/import', { name: file.name.replace(/\.json$/i, ''), data })
          try { await postJson('/presets/select', { id: res.id }) } catch {}
          await refreshPresets()
          showMsg('.ps-msg', '已导入预设。', true)
        } catch (err) { showMsg('.ps-msg', '导入失败：' + String((err && err.message) || err)) }
      })
    }

    function bindPanels() {
      for (const panel of [settingsEl, debugEl, savesEl, cardEditorEl, presetEl, libraryEl, cgEl]) {
        const close = panel.querySelector('.pclose')
        if (close) close.addEventListener('click', () => panel.classList.remove('on'))
      }
    }

    // ---- 角色卡：编辑 / 导入 / 导出 ----
    async function reloadCards(keepSelection) {
      const lib = await api('/library')
      cards = lib.cards || []
      if (keepSelection) selectedCardId = keepSelection
      if (!cards.some((c) => c.id === selectedCardId)) selectedCardId = cards[0] ? cards[0].id : 'dania'
      if (activeCard) activeCard = cards.find((c) => c.id === activeCard.id) || activeCard
      renderSelect()
    }
    let wbDraft = []
    function worldbookEntriesOf(card) {
      const book = card && card.characterBook
      if (!book || typeof book !== 'object') return []
      const list = Array.isArray(book.entries) ? book.entries : Object.values(book).filter((e) => e && typeof e === 'object')
      return list.filter((e) => e && typeof e === 'object').map((e) => ({
        id: e.id || ('wb-' + Math.random().toString(36).slice(2, 8)),
        comment: e.comment || e.name || '',
        keys: Array.isArray(e.keys) ? e.keys.map(String) : (Array.isArray(e.key) ? e.key.map(String) : (typeof e.key === 'string' ? e.key.split(',').map((s) => s.trim()) : [])),
        secondary_keys: Array.isArray(e.secondary_keys) ? e.secondary_keys.map(String) : (Array.isArray(e.keysecondary) ? e.keysecondary.map(String) : []),
        content: e.content || '',
        constant: !!e.constant,
        selective: !!e.selective,
        enabled: e.enabled !== false && e.disable !== true,
        insertion_order: Number(e.insertion_order ?? e.order ?? 100) || 100,
        position: e.position === 'after_char' || e.position === 'after_char_definition' ? 'after_char' : 'before_char',
        probability: Number(e.probability ?? (e.extensions && e.extensions.probability) ?? 1) || 1,
        case_sensitive: !!(e.case_sensitive ?? (e.extensions && e.extensions.case_sensitive)),
        use_regex: !!(e.use_regex ?? (e.extensions && e.extensions.use_regex)),
      }))
    }
    function renderWorldbookEditor() {
      const wrap = q('.cd-wb')
      if (!wrap) return
      if (!wbDraft.length) { wrap.innerHTML = '<div class="hint">还没有条目。</div>'; return }
      wrap.innerHTML = wbDraft.map((e, i) =>
        '<div class="wb-item" data-wbi="' + i + '">' +
        '<div class="wb-head"><label><input type="checkbox" class="wb-enabled"' + (e.enabled !== false ? ' checked' : '') + '>启用</label><input class="wb-comment" placeholder="备注 / 标题" value="' + esc(e.comment || '') + '"><button class="wb-del">删除</button></div>' +
        '<div class="wb-row"><span>关键词</span><input class="wb-keys" placeholder="用逗号分隔" value="' + esc((e.keys || []).join(', ')) + '"></div>' +
        '<div class="wb-row"><span>次要关键词</span><input class="wb-secondary" placeholder="选择性条目需要" value="' + esc((e.secondary_keys || []).join(', ')) + '"></div>' +
        '<textarea class="wb-content" placeholder="条目内容">' + esc(e.content || '') + '</textarea>' +
        '<div class="wb-opts"><label><input type="checkbox" class="wb-constant"' + (e.constant ? ' checked' : '') + '>常驻</label><label><input type="checkbox" class="wb-selective"' + (e.selective ? ' checked' : '') + '>选择性</label><label><input type="checkbox" class="wb-case"' + (e.case_sensitive ? ' checked' : '') + '>区分大小写</label><label><input type="checkbox" class="wb-regex"' + (e.use_regex ? ' checked' : '') + '>正则</label>' +
        '<span>位置</span><select class="wb-position"><option value="before_char"' + (e.position !== 'after_char' ? ' selected' : '') + '>角色前</option><option value="after_char"' + (e.position === 'after_char' ? ' selected' : '') + '>角色后</option></select>' +
        '<span>顺序</span><input class="wb-order" type="number" value="' + Number(e.insertion_order ?? 100) + '">' +
        '<span>概率</span><input class="wb-prob" type="number" min="0" max="1" step="0.05" value="' + Number(e.probability ?? 1) + '"></div>' +
        '</div>').join('')
    }
    function collectWorldbookFromDom() {
      const wrap = q('.cd-wb')
      if (!wrap) return wbDraft
      const out = []
      wrap.querySelectorAll('.wb-item').forEach((node) => {
        const prev = wbDraft[Number(node.dataset.wbi)] || {}
        const val = (sel) => { const n = node.querySelector(sel); return n ? n.value : '' }
        const chk = (sel) => { const n = node.querySelector(sel); return !!(n && n.checked) }
        out.push({
          id: prev.id || ('wb-' + Math.random().toString(36).slice(2, 8)),
          comment: val('.wb-comment'),
          keys: val('.wb-keys').split(/[,，]/).map((s) => s.trim()).filter(Boolean),
          secondary_keys: val('.wb-secondary').split(/[,，]/).map((s) => s.trim()).filter(Boolean),
          content: val('.wb-content'),
          constant: chk('.wb-constant'),
          selective: chk('.wb-selective'),
          enabled: chk('.wb-enabled'),
          insertion_order: Number(val('.wb-order')) || 100,
          position: val('.wb-position') || 'before_char',
          probability: Number(val('.wb-prob')) || 1,
          case_sensitive: chk('.wb-case'),
          use_regex: chk('.wb-regex'),
        })
      })
      wbDraft = out
      return out
    }
    function openCardEditor() {
      const card = cards.find((c) => c.id === selectedCardId)
      if (!card) return
      const set = (sel, value) => { const n = q(sel); if (n) n.value = value == null ? '' : String(value) }
      set('.cd-name', card.name); set('.cd-creator', card.creator); set('.cd-version', card.version)
      set('.cd-tags', (card.tags || []).join(', ')); set('.cd-notes', card.creatorNotes)
      set('.cd-desc', card.description); set('.cd-persona', card.personality); set('.cd-scenario', card.scenario)
      set('.cd-first', card.firstMes); set('.cd-alt', (card.alternateGreetings || []).join('\n---\n'))
      set('.cd-example', card.mesExample); set('.cd-system', card.systemPrompt); set('.cd-post', card.postHistoryInstructions)
      set('.cd-scene', card.defaultScene); set('.cd-music', card.defaultMusic)
      wbDraft = worldbookEntriesOf(card)
      renderWorldbookEditor()
      q('.ng-cdinfo').textContent = (card.id === 'dania' ? '内置达妮娅卡' : (card.source === 'animavn' ? 'AnimaVN 素材卡' : '用户卡')) + ' · ' + card.id + (card.edited ? ' · 已改过' : '')
      const packSel = q('.cd-pack')
      if (packSel) {
        packSel.innerHTML = cards.filter((c) => c.id !== card.id).map((c) =>
          '<option value="' + esc(c.id) + '">' + esc(c.name) + ' · 立绘 ' + ((c.sprites || []).length) + ' / 背景 ' + ((c.scenes || []).length) + ' / 音乐 ' + ((c.bgms || []).length) + '</option>').join('') ||
          '<option value="">（没有其他角色卡）</option>'
      }
      showMsg('.cd-msg', '', true)
      cardEditorEl.classList.add('on')
    }
    async function saveCardEditor() {
      const card = cards.find((c) => c.id === selectedCardId)
      if (!card) return
      const val = (sel) => { const n = q(sel); return n ? n.value : '' }
      const entries = collectWorldbookFromDom()
      const prevBook = card.characterBook && typeof card.characterBook === 'object' ? card.characterBook : {}
      const characterBook = entries.length ? { ...prevBook, entries } : null
      const next = {
        ...card,
        characterBook,
        name: val('.cd-name').trim(),
        creator: val('.cd-creator').trim(),
        version: val('.cd-version').trim(),
        tags: val('.cd-tags').split(/[,，]/).map((s) => s.trim()).filter(Boolean),
        creatorNotes: val('.cd-notes'),
        description: val('.cd-desc'),
        personality: val('.cd-persona'),
        scenario: val('.cd-scenario'),
        firstMes: val('.cd-first'),
        alternateGreetings: val('.cd-alt').split(/\n?\s*---\s*\n?/).map((s) => s.trim()).filter(Boolean),
        mesExample: val('.cd-example'),
        systemPrompt: val('.cd-system'),
        postHistoryInstructions: val('.cd-post'),
        defaultScene: val('.cd-scene').trim(),
        defaultMusic: val('.cd-music').trim(),
      }
      try {
        const data = await postJson('/cards/save', { card: next })
        showMsg('.cd-msg', '已保存：' + data.card.name, true)
        await reloadCards(data.card.id)
        showMsg('.cd-msg', '已保存：' + data.card.name, true)
      } catch (err) {
        showMsg('.cd-msg', '保存失败：' + String((err && err.message) || err))
      }
    }
    async function deleteCard() {
      const card = cards.find((c) => c.id === selectedCardId)
      if (!card) return
      try {
        await postJson('/cards/delete', { id: card.id })
        showMsg('.cd-msg', '已删除用户改动（若素材里有同名卡会恢复成素材版）。', true)
        await reloadCards()
      } catch (err) {
        showMsg('.cd-msg', '删除失败：' + String((err && err.message) || err))
      }
    }
    function readFileBase64(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => {
          const result = String(reader.result || '')
          resolve(result.replace(/^data:[^,]*,/, ''))
        }
        reader.onerror = () => reject(new Error('读文件失败'))
        reader.readAsDataURL(file)
      })
    }
    async function importCardFile(file) {
      try {
        const data = await readFileBase64(file)
        const res = await postJson('/cards/import', { name: file.name, data })
        await reloadCards(res.card.id)
        if (screen === 'select') renderSelect()
        openCardEditor()
        showMsg('.cd-msg', '已导入：' + res.card.name, true)
      } catch (err) {
        if (screen === 'select') {
          const detail = q('.ng-dnotes')
          if (detail) detail.textContent = '导入失败：' + String((err && err.message) || err)
        }
      }
    }
    async function exportCard() {
      const card = cards.find((c) => c.id === selectedCardId)
      if (!card) return
      try {
        const data = await api('/cards/export?id=' + encodeURIComponent(card.id))
        const blob = new Blob([JSON.stringify(data.card, null, 2)], { type: 'application/json' })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = (card.name || 'card').replace(/[\\/:*?"<>|]/g, '_') + '.card.json'
        document.body.appendChild(a)
        a.click()
        setTimeout(() => { try { a.remove(); URL.revokeObjectURL(url) } catch {} }, 1500)
      } catch (err) {
        const detail = q('.ng-dnotes')
        if (detail) detail.textContent = '导出失败：' + String((err && err.message) || err)
      }
    }

    // ---- 角色卡 PNG 导出（V2 JSON → tEXt 'chara' 块）----
    const PNG_CRC_TABLE = (() => {
      const table = new Uint32Array(256)
      for (let n = 0; n < 256; n++) {
        let c = n
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
        table[n] = c >>> 0
      }
      return table
    })()
    function crc32(bytes) {
      let c = 0xffffffff
      for (let i = 0; i < bytes.length; i++) c = PNG_CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
      return (c ^ 0xffffffff) >>> 0
    }
    function pngChunk(type, data) {
      const typeBytes = new TextEncoder().encode(type)
      const len = new Uint8Array(4)
      new DataView(len.buffer).setUint32(0, data.length)
      const crcInput = new Uint8Array(typeBytes.length + data.length)
      crcInput.set(typeBytes)
      crcInput.set(data, typeBytes.length)
      const crc = new Uint8Array(4)
      new DataView(crc.buffer).setUint32(0, crc32(crcInput))
      const out = new Uint8Array(4 + typeBytes.length + data.length + 4)
      out.set(len, 0)
      out.set(typeBytes, 4)
      out.set(data, 8)
      out.set(crc, 8 + typeBytes.length + data.length)
      return out
    }
    function bytesToBase64(bytes) {
      let bin = ''
      const chunk = 0x8000
      for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk))
      return btoa(bin)
    }
    function insertPngText(pngBytes, keyword, text) {
      const enc = new TextEncoder()
      const kw = enc.encode(keyword)
      const tx = enc.encode(text)
      const data = new Uint8Array(kw.length + 1 + tx.length)
      data.set(kw, 0)
      data[kw.length] = 0
      data.set(tx, kw.length + 1)
      const textChunk = pngChunk('tEXt', data)
      let pos = 8
      let iendPos = -1
      while (pos + 12 <= pngBytes.length) {
        const len = new DataView(pngBytes.buffer, pngBytes.byteOffset + pos, 4).getUint32(0)
        const type = String.fromCharCode(pngBytes[pos + 4], pngBytes[pos + 5], pngBytes[pos + 6], pngBytes[pos + 7])
        if (type === 'IEND') { iendPos = pos; break }
        pos += 12 + len
      }
      if (iendPos < 0) throw new Error('PNG 结构不完整')
      const out = new Uint8Array(pngBytes.length + textChunk.length)
      out.set(pngBytes.slice(0, iendPos), 0)
      out.set(textChunk, iendPos)
      out.set(pngBytes.slice(iendPos), iendPos + textChunk.length)
      return out
    }
    async function buildCardPng(card) {
      const url = card.avatarUrl || (BASE + '/asset/icon.png')
      let img = null
      try {
        const res = await fetch(url, { credentials: 'same-origin' })
        if (res.ok) {
          const buf = new Uint8Array(await res.arrayBuffer())
          if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return buf
          img = await new Promise((resolve, reject) => {
            const image = new Image()
            image.onload = () => resolve(image)
            image.onerror = reject
            image.src = URL.createObjectURL(new Blob([buf]))
          })
        }
      } catch {}
      const canvas = document.createElement('canvas')
      canvas.width = 512
      canvas.height = 768
      const ctx = canvas.getContext('2d')
      const grad = ctx.createLinearGradient(0, 0, 512, 768)
      grad.addColorStop(0, '#241b40')
      grad.addColorStop(1, '#0a0c18')
      ctx.fillStyle = grad
      ctx.fillRect(0, 0, 512, 768)
      if (img && img.width > 0) {
        const scale = Math.max(512 / img.width, 640 / img.height)
        const w = img.width * scale
        const h = img.height * scale
        ctx.drawImage(img, (512 - w) / 2, 40 + (640 - h) / 2, w, h)
      }
      ctx.fillStyle = '#ffd6e8'
      ctx.font = '600 30px "Microsoft YaHei", sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText(String(card.name || '角色'), 256, 728)
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
      return new Uint8Array(await blob.arrayBuffer())
    }
    async function exportCardPng() {
      const card = cards.find((c) => c.id === selectedCardId)
      if (!card) return
      try {
        const data = await api('/cards/export?id=' + encodeURIComponent(card.id))
        const png = await buildCardPng(card)
        const json = JSON.stringify(data.card)
        const out = insertPngText(png, 'chara', bytesToBase64(new TextEncoder().encode(json)))
        const blob = new Blob([out], { type: 'image/png' })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = (card.name || 'card').replace(/[\\/:*?"<>|]/g, '_') + '.png'
        document.body.appendChild(a)
        a.click()
        setTimeout(() => { try { a.remove(); URL.revokeObjectURL(url) } catch {} }, 1500)
        showMsg('.cd-msg', '已导出 PNG（内嵌 chara 角色卡）。', true)
      } catch (err) {
        showMsg('.cd-msg', 'PNG 导出失败：' + String((err && err.message) || err))
      }
    }
    async function applyMaterialPack() {
      const card = cards.find((c) => c.id === selectedCardId)
      const packId = q('.cd-pack').value
      const pack = cards.find((c) => c.id === packId)
      if (!card || !pack) { showMsg('.cd-msg', '没有可用的素材包。'); return }
      try {
        const next = {
          ...card,
          sprites: pack.sprites || [],
          scenes: pack.scenes || [],
          bgms: pack.bgms || [],
          defaultScene: card.defaultScene || (pack.scenes && pack.scenes[0] && pack.scenes[0].label) || '',
          defaultMusic: card.defaultMusic || pack.defaultMusic || '',
        }
        const data = await postJson('/cards/save', { card: next })
        await reloadCards(data.card.id)
        openCardEditor()
        showMsg('.cd-msg', '已套用「' + pack.name + '」的素材（立绘/背景/音乐）。', true)
      } catch (err) {
        showMsg('.cd-msg', '套用失败：' + String((err && err.message) || err))
      }
    }

    async function loadAll() {
      try {
        const [st, lib, chatData] = await Promise.all([api('/status'), api('/library'), api('/chat')])
        status = st
        settings = st.settings || settings
        cards = lib.cards || []
        chat = chatData.chat || chat
        activeCard = cards.find((c) => c.id === chat.cardId) || cards.find((c) => c.id === 'dania') || cards[0] || null
        selectedCardId = activeCard ? activeCard.id : (cards[0] ? cards[0].id : 'dania')
        loaded = true
        renderTitle()
        showScreen('title')
        applySettingsToUi()
      } catch (err) {
        loaded = true
        const hint = q('.ng-thintcard')
        if (hint) hint.textContent = '连接不上 galgame 后端：' + String((err && err.message) || err)
      }
    }

    async function resetChat() {
      if (busy || !activeCard) return
      queue = []
      stopMusic()
      try {
        await postJson('/chat/reset', { cardId: activeCard.id })
        const greeting = activeCard.firstMes || (activeCard.alternateGreetings && activeCard.alternateGreetings[0]) || '……'
        const base = { scene: activeCard.defaultScene || '', sprite: (activeCard.sprites && activeCard.sprites[0] && activeCard.sprites[0].label) || '' }
        const saved = await postJson('/chat/save', {
          cardId: activeCard.id, messages: [{ role: 'assistant', content: greeting }], scene: base.scene, sprite: base.sprite,
        })
        chat = saved.chat
        currentUi = { scene: base.scene, sprite: base.sprite }
        const lines = parseReply(greeting, { sprite: base.sprite, scene: base.scene })
        enterGame(lines.length ? lines : [{ sprite: base.sprite, scene: base.scene, text: greeting }])
      } catch (err) {
        stopTyping()
        nameEl.textContent = '系统'
        nameEl.className = 'ng-name you'
        textEl.className = 'ng-text'
        textEl.textContent = '重来失败：' + String((err && err.message) || err)
      }
    }

    // ---- 事件 ----
    titleEl.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-t]')
      if (!btn) return
      const action = btn.dataset.t
      if (action === 'continue') {
        if (chat.messages && chat.messages.length > 0) enterGame()
      } else if (action === 'new' || action === 'cards') {
        renderSelect(); showScreen('select')
      } else if (action === 'load') {
        toggleSaves(true)
      } else if (action === 'settings') {
        toggleSettings(true)
      } else if (action === 'presets') {
        togglePresets(true)
      } else if (action === 'library') {
        openLibrary()
      } else if (action === 'cg') {
        openCg(false)
      } else if (action === 'debug') {
        toggleDebug(true)
      }
    })
    selectEl.addEventListener('click', (e) => {
      const back = e.target.closest('.ng-back')
      if (back) { showScreen('title'); return }
      if (e.target.closest('.ng-import')) { q('.ng-importfile').click(); return }
      if (e.target.closest('.ng-dedit')) { openCardEditor(); return }
      if (e.target.closest('.ng-dexport')) { exportCard(); return }
      const cardEl = e.target.closest('.ng-card')
      if (cardEl) { selectedCardId = cardEl.dataset.id; renderSelect(); return }
      const startBtn = e.target.closest('.ng-dstart')
      if (startBtn) {
        const card = cards.find((c) => c.id === selectedCardId) || cards[0]
        if (card) startCard(card)
      }
    })
    q('.ng-searchin').addEventListener('input', () => renderSelect())
    q('.ng-importfile').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0]
      e.target.value = ''
      if (file) importCardFile(file)
    })
    q('.cd-save').addEventListener('click', () => saveCardEditor())
    q('.cd-delete').addEventListener('click', () => deleteCard())
    q('.cd-exportpng').addEventListener('click', () => exportCardPng())
    q('.cd-applypack').addEventListener('click', () => applyMaterialPack())
    q('.cd-wbadd').addEventListener('click', () => {
      collectWorldbookFromDom()
      wbDraft.push({ id: 'wb-' + Math.random().toString(36).slice(2, 8), comment: '', keys: [], secondary_keys: [], content: '', constant: false, selective: false, enabled: true, insertion_order: 100, position: 'before_char', probability: 1, case_sensitive: false, use_regex: false })
      renderWorldbookEditor()
    })
    cardEditorEl.addEventListener('click', (e) => {
      if (!e.target.closest('.wb-del')) return
      const item = e.target.closest('.wb-item')
      if (!item) return
      collectWorldbookFromDom()
      wbDraft.splice(Number(item.dataset.wbi), 1)
      renderWorldbookEditor()
    })
    selectEl.addEventListener('dblclick', (e) => {
      const cardEl = e.target.closest('.ng-card')
      if (cardEl) { selectedCardId = cardEl.dataset.id; const card = cards.find((c) => c.id === selectedCardId); if (card) startCard(card) }
    })
    dialog.addEventListener('click', (e) => { e.stopPropagation(); advance() })
    q('.ng-stage').addEventListener('click', (e) => {
      if (e.target.closest('.ng-log, .ng-dialog')) return
      if (screen === 'game') advance()
    })
    sendBtn.addEventListener('click', () => sendMessage())
    inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage() }
    })
    for (const b of el.querySelectorAll('.ng-auto, .ng-gauto')) b.addEventListener('click', () => toggleAuto())
    q('.ng-gprev').addEventListener('click', () => switchVariant(-1))
    q('.ng-gnext').addEventListener('click', () => switchVariant(1))
    q('.ng-gregen').addEventListener('click', () => regenerateLast())
    q('.ng-gcg').addEventListener('click', () => openCg(true))
    q('.ng-cgstage').addEventListener('click', (e) => { e.stopPropagation(); hideStageCg() })
    logList.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-branch]')
      if (btn) branchFrom(Number(btn.dataset.branch))
    })
    q('.ng-gtitle').addEventListener('click', () => {
      stopTyping(); clearAuto(); stopMusic(); stopVoice(); autoPlay = false; updateAutoButton()
      renderTitle(); showScreen('title')
    })
    q('.ng-splash').addEventListener('click', enterSplash)
    q('.ng-tt-sprite').addEventListener('click', (e) => { e.stopPropagation(); cycleTitleSprite() })
    q('.ng-setbtn').addEventListener('click', () => toggleSettings())
    q('.ng-logbtn').addEventListener('click', () => toggleLog())
    q('.ng-maxbtn').addEventListener('click', () => {
      el.classList.toggle('max')
      if (el.classList.contains('max')) {
        el.style.left = '0px'; el.style.top = '0px'; el.style.transform = 'none'
      } else {
        el.style.left = ''; el.style.top = ''; el.style.transform = ''
      }
    })
    q('.ng-x').addEventListener('click', () => close())

    // 设置页事件
    q('.gs-open-presets').addEventListener('click', () => { settingsEl.classList.remove('on'); togglePresets(true) })
    q('.gs-open-library').addEventListener('click', () => { settingsEl.classList.remove('on'); openLibrary() })
    q('.gs-open-cg').addEventListener('click', () => { settingsEl.classList.remove('on'); openCg(false) })
    settingsEl.querySelectorAll('.ng-set-tabs button').forEach((btn) => {
      btn.addEventListener('click', () => {
        settingsEl.querySelectorAll('.ng-set-tabs button').forEach((b) => b.classList.toggle('on', b === btn))
        settingsEl.querySelectorAll('.ng-set-pane').forEach((p) => p.classList.toggle('on', p.dataset.pane === btn.dataset.tab))
      })
    })
    settingsEl.querySelectorAll('input,select').forEach((inp) => {
      inp.addEventListener('input', updateSettingsPreview)
      inp.addEventListener('change', updateSettingsPreview)
    })
    el.querySelectorAll('.ng-rail-load').forEach((b) => b.addEventListener('click', () => {
      el.querySelectorAll('.ng-panel').forEach((p) => p.classList.remove('on'))
      toggleSaves(true)
    }))
    el.querySelectorAll('.ng-rail-set').forEach((b) => b.addEventListener('click', () => {
      el.querySelectorAll('.ng-panel').forEach((p) => p.classList.remove('on'))
      toggleSettings(true)
    }))
    el.querySelectorAll('.ng-set-back,.ng-sv-back').forEach((b) => b.addEventListener('click', () => {
      el.querySelectorAll('.ng-panel').forEach((p) => p.classList.remove('on'))
      stopTyping(); clearAuto(); stopMusic(); stopVoice(); autoPlay = false; updateAutoButton()
      renderTitle()
      showScreen('title')
    }))
    q('.gs-source').addEventListener('change', () => {
      q('.gs-connrow').style.display = q('.gs-source').value === 'custom' ? 'flex' : 'none'
      if (q('.gs-source').value === 'custom') fillConnectionForm()
    })
    q('.gs-decision').addEventListener('change', () => {
      q('.gs-decrow').style.display = q('.gs-decision').value === 'custom' ? 'flex' : 'none'
    })
    q('.gs-engine').addEventListener('change', () => applyVoiceEngineUi(true))
    q('.gs-engsave').addEventListener('click', async () => {
      try {
        const data = await postJson('/voice/config', {
          engine: q('.gs-engine').value,
          baseUrl: q('.gs-engbase').value.trim(),
          apiKey: q('.gs-engkey').value,
          model: q('.gs-engmodel').value.trim(),
          voice: q('.gs-engvoice').value.trim(),
          refAudio: q('.gs-engref').value.trim(),
          promptText: q('.gs-engprompt').value,
          lang: q('.gs-englang').value.trim(),
          emoAlpha: Number(q('.gs-emoalpha').value),
        })
        voiceCfg = data.config
        renderVoiceConfig()
        showMsg('.gs-engmsg', '语音引擎已保存。', true)
      } catch (err) {
        showMsg('.gs-engmsg', '保存失败：' + String((err && err.message) || err))
      }
    })
    q('.gs-conn').addEventListener('change', () => fillConnectionForm())
    q('.gs-save').addEventListener('click', async () => {
      try {
        const data = await postJson('/settings', {
          source: q('.gs-source').value,
          connectionId: q('.gs-conn').value,
          temperature: Number(q('.gs-temp').value),
          textSpeed: Number(q('.gs-speed').value),
          autoDelay: Number(q('.gs-autodelay').value),
          fontSize: Number(q('.gs-fontsize').value),
          boxOpacity: Number(q('.gs-opacity').value),
          bgmVolume: Number(q('.gs-bgmvol').value),
          voiceEnabled: q('.gs-voice').value === '1',
          voiceVolume: Number(q('.gs-voicevol').value),
          voiceSpeed: Number(q('.gs-voicespeed').value),
          maxContext: Number(q('.gs-maxctx').value),
          boxSkin: q('.gs-skin').value,
          textFont: q('.gs-font').value,
          duckMusic: q('.gs-duck').value === '1',
          decisionSource: q('.gs-decision').value,
          decisionConnectionId: q('.gs-decconn').value,
        })
        settings = data.settings
        applySettingsToUi()
        showMsg('.gs-msg', '设置已保存。', true)
        await refreshStatus()
      } catch (err) {
        showMsg('.gs-msg', '保存失败：' + String((err && err.message) || err))
      }
    })
    q('.gs-connsave').addEventListener('click', async () => {
      const id = q('.gs-id').value
      try {
        const data = await postJson('/connections', {
          id: id || undefined,
          name: q('.gs-name').value,
          apiType: q('.gs-type').value,
          baseUrl: q('.gs-url').value,
          apiKey: q('.gs-key').value,
          model: q('.gs-model').value,
        })
        showMsg('.gs-connmsg', '连接已保存。', true)
        await refreshStatus()
        const savedId = data.id || id
        if (savedId) {
          q('.gs-conn').value = savedId
          fillConnectionForm()
          if (q('.gs-source').value !== 'custom') {
            q('.gs-source').value = 'custom'
            q('.gs-connrow').style.display = 'flex'
          }
        }
      } catch (err) {
        showMsg('.gs-connmsg', '保存失败：' + String((err && err.message) || err))
      }
    })
    q('.gs-conntest').addEventListener('click', async () => {
      showMsg('.gs-connmsg', '正在测试…', true)
      try {
        const id = q('.gs-id').value
        const data = await postJson('/connections/test', id ? { id } : {
          apiType: q('.gs-type').value, baseUrl: q('.gs-url').value, apiKey: q('.gs-key').value,
        })
        showMsg('.gs-connmsg', data.ok ? '连接可用。' : '连接返回异常。', true)
      } catch (err) {
        showMsg('.gs-connmsg', '测试失败：' + String((err && err.message) || err))
      }
    })
    q('.gs-conndel').addEventListener('click', async () => {
      const id = q('.gs-conn').value
      if (!id) return
      try {
        await postJson('/connections/delete', { id })
        showMsg('.gs-connmsg', '已删除。', true)
        await refreshStatus()
        fillConnectionForm()
      } catch (err) {
        showMsg('.gs-connmsg', '删除失败：' + String((err && err.message) || err))
      }
    })
    q('.gs-backup').addEventListener('click', async () => {
      try {
        const data = await api('/backup/export')
        const blob = new Blob([JSON.stringify(data.data, null, 2)], { type: 'application/json' })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = 'dania-galgame-backup-' + new Date().toISOString().slice(0, 10) + '.json'
        document.body.appendChild(a)
        a.click()
        setTimeout(() => { try { a.remove(); URL.revokeObjectURL(url) } catch {} }, 1500)
        showMsg('.gs-datamsg', '已导出备份（不含 API Key）。', true)
      } catch (err) {
        showMsg('.gs-datamsg', '导出失败：' + String((err && err.message) || err))
      }
    })
    q('.gs-restore').addEventListener('click', () => q('.gs-restorefile').click())
    q('.gs-restorefile').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0]
      e.target.value = ''
      if (!file) return
      try {
        const text = await file.text()
        const parsed = JSON.parse(text)
        const data = parsed && parsed.data && parsed.format === 'dania-galgame-backup' ? parsed.data : parsed
        const res = await postJson('/backup/import', { data })
        showMsg('.gs-datamsg', '已导入：对话 ' + res.counts.chats + ' · 角色卡 ' + res.counts.cards + ' · 预设 ' + res.counts.presets + ' · 连接 ' + res.counts.connections, true)
        await refreshStatus()
        const [lib, c] = await Promise.all([api('/library'), api('/chat')])
        cards = lib.cards || []
        chat = c.chat || chat
        if (activeCard) activeCard = cards.find((x) => x.id === activeCard.id) || cards[0] || activeCard
        renderTitle()
        if (screen === 'select') renderSelect()
      } catch (err) {
        showMsg('.gs-datamsg', '导入失败：' + String((err && err.message) || err))
      }
    })

    // 拖动标题栏
    const head = q('.ng-head')
    head.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return
      if (el.classList.contains('max')) return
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
      const up = () => { head.removeEventListener('pointermove', move); head.removeEventListener('pointerup', up) }
      head.addEventListener('pointermove', move)
      head.addEventListener('pointerup', up)
    })
    el.addEventListener('keydown', (e) => {
      if (screen === 'splash' && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); enterSplash(); return }
      if (e.key === 'Escape' && isOn()) {
        const openPanel = el.querySelector('.ng-panel.on')
        if (openPanel) { e.stopPropagation(); openPanel.classList.remove('on'); return }
        e.stopPropagation(); close()
      }
    })
    bindPanels()
    bindPresetEvents()

    async function open() {
      el.classList.add('on')
      el.setAttribute('aria-hidden', 'false')
      splashReady = false
      splashLeaving = false
      const splash = q('.ng-splash')
      if (splash) splash.classList.remove('leaving')
      updateSplash()
      showScreen('splash')
      if (!loaded) await loadAll()
      else refreshStatus().catch(() => {})
      // loadAll 可能会把屏幕切到标题；开场页留着，等用户点「点击进入游戏」
      showScreen('splash')
      splashReady = true
      updateSplash()
      try { hooks && hooks.onEvent && hooks.onEvent('open') } catch {}
    }
    function close() {
      el.classList.remove('on')
      el.setAttribute('aria-hidden', 'true')
      stopTyping()
      clearAuto()
      stopMusic()
      stopVoice()
      stopLibAudio()
      el.querySelectorAll('.ng-panel').forEach((p) => p.classList.remove('on'))
      hideCgView()
      hideStageCg()
      toggleLog(false)
      try { hooks && hooks.onEvent && hooks.onEvent('close') } catch {}
    }
    return { open, close, isOpen: isOn }
  }

  // -------------------------------------------------------------------------
  // [本地修改] 鸣潮助手：控制面板「鸣潮」分组、助手弹窗（今日 / 日历 / 唤取 / 声骸）、主动提醒
  // -------------------------------------------------------------------------
  const WUWA_LINES = {
    'ww-stamina1': { text: '结晶波片快满啦，再不用掉就要溢出来咯。', sprite: 'teach' },
    'ww-stamina2': { text: '体力满了哦……我可是提醒过你的。', sprite: 'doubt' },
    'ww-stamina3': { text: '刷完啦？那我也可以歇会儿了吧。', sprite: 'sleepy' },
    'ww-daily1': { text: '今天的活跃度还没做满，别忘了哦。', sprite: 'teach' },
    'ww-daily2': { text: '日常全做完了？嗯哼，还挺勤快的嘛。', sprite: 'idea' },
    'ww-weekly1': { text: '周本还没打完，明天就要重置啦。', sprite: 'teach' },
    'ww-sign1': { text: '签到帮你签好了，奖励也收下咯。', sprite: 'greet' },
    'ww-sign2': { text: '今天也签到了哦，要夸夸我吗？', sprite: 'wish' },
    'ww-sign-fail': { text: '签到没成功……是不是登录过期了？', sprite: 'panic' },
    'ww-login': { text: '登录好了，以后这些就交给我吧。', sprite: 'greet' },
    'ww-pool-new': { text: '新卡池开了哦，要去看看吗？', sprite: 'idea' },
    'ww-pool-end': { text: '这期卡池快结束了，想抽的话别拖啦。', sprite: 'teach' },
    'ww-event-new': { text: '有新活动开始了，一起去凑凑热闹？', sprite: 'idea' },
    'ww-event-end': { text: '有个活动快结束了，奖励都领完了吗？', sprite: 'teach' },
    'ww-tower': { text: '明天就要换期了，这期的星星拿满了吗？', sprite: 'doubt' },
    'ww-gacha-import': { text: '唤取记录整理好了，让我看看你的运气……', sprite: 'calc' },
    'ww-gacha-gold': { text: '出金了！嘿嘿，是我带来的好运哦。', sprite: 'wish' },
    'ww-gacha-lucky': { text: '这么少抽就出了？你是不是偷偷许过愿？', sprite: 'idea' },
    'ww-gacha-lose': { text: '歪了啊……没关系，下次一定是你想要的。', sprite: 'cry' },
    'ww-gacha-pity': { text: '已经垫了好多抽了，下一发说不定就出金咯。', sprite: 'teach' },
    'ww-open': { text: '要看鸣潮的数据？好吧，我帮你查查。', sprite: 'wake' },
    'ww-net-fail': { text: '库街区那边没回我……过会儿再试试吧。', sprite: 'tear' },
  }

  const WUWA_CSS = [
    // 面板里的迷你体力卡
    '.wwmini{margin:4px 4px 6px;padding:9px 10px;border-radius:10px;border:1px solid rgba(255,143,190,.26);background:rgba(10,14,30,.55);cursor:pointer}',
    '.wwmini:hover{border-color:rgba(255,143,190,.5)}',
    '.wwmini .l1{display:flex;align-items:baseline;justify-content:space-between}',
    '.wwmini .l1 b{font-size:10px;letter-spacing:.2em;color:#d99bbb;font-weight:500}',
    '.wwmini .l1 span{font-size:15px;color:#ffb3d4;font-variant-numeric:tabular-nums;font-weight:600}',
    '.wwmini .l1 small{font-size:10px;color:#d99bbb;font-weight:400}',
    '.wwmini .l2{display:flex;justify-content:space-between;gap:8px;margin-top:7px;font-size:10px;color:#bf89a5}',
    '.wwmini .ok{color:#7fe0b0}.wwmini .ok::before{content:"●";font-size:7px;margin-right:4px;vertical-align:1px}',
    '.wwmini .no{color:#ff9d8a}',
    '.wwmini .tip{font-size:10.5px;color:#cfd8f0;line-height:1.7}',
    '.w-bar{height:6px;border-radius:999px;background:rgba(120,150,210,.16);box-shadow:inset 0 1px 2px rgba(0,0,0,.55);overflow:hidden;margin-top:6px}',
    '.w-bar i{display:block;height:100%;border-radius:999px;background:linear-gradient(90deg,#ffb0d2,#ff8fbe)}',
    '.w-bar.v i{background:linear-gradient(90deg,#c6a4ff,#9d9cff)}.w-bar.g i{background:linear-gradient(90deg,#a6f0cc,#7fe0b0)}',
    '.orb.ww-full .orb-badge{display:flex}',
    // 气泡里的操作按钮
    '.bubble .bact{display:none;gap:6px;margin-top:8px;pointer-events:auto;flex-wrap:wrap}',
    '.bubble .bact.on{display:flex}',
    '.bubble .bact button{padding:4px 10px;border-radius:8px;border:1px solid rgba(255,143,190,.45);background:rgba(255,143,190,.1);color:#ffd2e5;font-size:11px;font-family:inherit;cursor:pointer;white-space:nowrap}',
    '.bubble .bact button:hover{background:rgba(255,143,190,.2)}',
    // 助手弹窗（沿用拉海洛方块弹窗外框）
    '.ww{box-sizing:border-box;position:fixed;left:50%;top:calc(50% + 16px);transform:translate(-50%,-50%) scale(.97);z-index:2147482940;width:452px;max-width:calc(100vw - 24px);',
    'max-height:max(240px,calc(100vh - 240px));display:flex;flex-direction:column;padding:12px 16px 14px;border-radius:16px;border:1px solid rgba(255,143,190,.42);outline:none;',
    'background:linear-gradient(160deg,rgba(26,22,50,.98),rgba(8,10,22,.98));box-shadow:0 24px 70px rgba(0,0,0,.6),0 0 36px rgba(211,155,255,.14);',
    'opacity:0;pointer-events:none;transition:opacity .18s ease,transform .2s ease;font-family:"PingFang SC","Microsoft YaHei",system-ui,sans-serif;color:#ffe3ef;font-size:12px;overflow:hidden}',
    '.ww.on{opacity:1;pointer-events:auto;transform:translate(-50%,-50%)}',
    '.ww::before{content:"";position:absolute;right:-40px;top:-30px;width:220px;height:160px;background:url(' + BASE + '/asset/panel-bg.webp) center 18%/cover;opacity:.16;',
    '-webkit-mask:radial-gradient(closest-side,#000,transparent);mask:radial-gradient(closest-side,#000,transparent);pointer-events:none}',
    '.ww-head{position:relative;display:flex;align-items:center;justify-content:space-between;gap:12px;margin:0 0 10px;cursor:move;user-select:none;flex:none}',
    '.ww-title{display:flex;align-items:baseline;white-space:nowrap}',
    '.ww-title b{font-size:15px;font-weight:600;letter-spacing:.2em;background:linear-gradient(90deg,#ffa3cc,#c6a4ff 55%,#9d9cff);-webkit-background-clip:text;background-clip:text;color:transparent}',
    '.ww-title small{font-size:9px;letter-spacing:.24em;color:#c78aa9;margin-left:8px}',
    '.ww-acct{display:flex;align-items:center;gap:6px;font-size:10.5px;color:#9fb0cf;white-space:nowrap;min-width:0;overflow:hidden;text-overflow:ellipsis}',
    '.ww-who{display:flex;align-items:center;gap:6px;min-width:0;overflow:hidden;text-overflow:ellipsis}',
    '.ww-acct img{width:20px;height:20px;border-radius:50%;border:1px solid rgba(255,143,190,.5);flex:none;display:block}',
    '.ww-x{border:0;background:transparent;color:#d99bbb;font-size:18px;line-height:1;cursor:pointer;padding:0 2px;margin-left:4px}',
    '.ww-x:hover{color:#ffd2e5}',
    '.ww-tabs{position:relative;display:flex;gap:4px;padding:3px;border-radius:10px;background:rgba(255,255,255,.03);border:1px solid rgba(150,180,240,.14);margin-bottom:12px;flex:none}',
    '.ww-tabs button{flex:1;border:0;background:transparent;color:#e8aac8;font-family:inherit;font-size:11.5px;letter-spacing:.12em;padding:6px 0;border-radius:7px;cursor:pointer}',
    '.ww-tabs button[data-sel="1"]{background:linear-gradient(180deg,rgba(255,143,190,.22),rgba(255,143,190,.1));color:#ffd2e5;box-shadow:inset 0 0 0 1px rgba(255,143,190,.5)}',
    '.ww-body{position:relative;flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;margin:0 -6px;padding:0 6px 2px}',
    // 弹窗里所有滚动区域统一用细的粉色滚动条，去掉系统默认的白底和上下箭头
    '.ww ::-webkit-scrollbar{width:6px;height:6px;background:transparent}',
    '.ww ::-webkit-scrollbar-track{background:transparent;border-radius:3px}',
    '.ww ::-webkit-scrollbar-thumb{background:rgba(255,143,190,.3);border-radius:3px}',
    '.ww ::-webkit-scrollbar-thumb:hover{background:rgba(255,143,190,.55)}',
    '.ww ::-webkit-scrollbar-button{display:none;width:0;height:0}',
    '.ww ::-webkit-scrollbar-corner{background:transparent}',
    '.ww .card{border:1px solid rgba(255,143,190,.28);border-radius:10px;background:rgba(255,255,255,.03);padding:10px 12px;position:relative}',
    '.ww .card + .card{margin-top:10px}',
    '.ww .ct{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:10px;letter-spacing:.24em;color:#d99bbb;font-weight:500;margin-bottom:8px}',
    '.ww .ct span{letter-spacing:.04em;color:#9fb0cf;font-weight:400}',
    '.ww .ct a{letter-spacing:.04em;color:#9fb0cf;cursor:pointer;text-decoration:none}.ww .ct a:hover{color:#ffd2e5}',
    '.ww .btn{padding:5px 11px;border-radius:8px;border:1px solid rgba(255,143,190,.45);background:rgba(255,143,190,.1);color:#ffd2e5;font-size:11px;font-family:inherit;white-space:nowrap;cursor:pointer}',
    '.ww .btn:hover:not(:disabled){background:rgba(255,143,190,.2)}.ww .btn:disabled{opacity:.5;cursor:default}',
    '.ww .btn.ghost{border-color:rgba(150,180,240,.22);background:rgba(255,255,255,.03);color:#cfd8f0}',
    '.ww .btn.big{padding:8px 16px;font-size:12px}',
    '.ww .tag{display:inline-block;padding:0 6px;border-radius:6px;font-size:10px;line-height:17px;border:1px solid rgba(255,143,190,.4);color:#ffb3d4;background:rgba(255,143,190,.08)}',
    '.ww .tag.v{border-color:rgba(198,164,255,.45);color:#d9c6ff;background:rgba(198,164,255,.08)}',
    '.ww .tag.g{border-color:rgba(127,224,176,.45);color:#7fe0b0;background:rgba(127,224,176,.08)}',
    '.ww .tag.r{border-color:rgba(255,157,138,.5);color:#ff9d8a;background:rgba(255,157,138,.08)}',
    '.ww .w-foot{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:10px;font-size:10px;color:#8e7f9d;flex-wrap:wrap}',
    '.ww .say{display:flex;gap:8px;align-items:center;margin-top:12px;padding:8px 10px;border-radius:10px;background:rgba(9,14,28,.7);border:1px dashed rgba(255,143,190,.3);font-size:11.5px;color:#e9eefc}',
    '.ww .say img{width:26px;height:26px;border-radius:50%;flex:none}',
    '.ww .empty{padding:18px 4px;text-align:center;color:#9fb0cf;line-height:1.9}',
    '.ww .msg{margin-top:8px;font-size:11px;color:#9fb0cf;min-height:15px}.ww .msg.err{color:#ff9d8a}.ww .msg.ok{color:#7fe0b0}',
    '.ww .seg{display:flex;gap:4px;flex-wrap:wrap;margin-left:0}',
    '.ww .seg button{flex:none;white-space:nowrap;border:1px solid rgba(150,180,240,.2);background:rgba(255,255,255,.03);color:#e8aac8;border-radius:7px;padding:4px 9px;font-size:10.5px;font-family:inherit;cursor:pointer}',
    '.ww .seg button[data-sel="1"]{border-color:rgba(255,143,190,.6);color:#ffb3d4;background:rgba(255,143,190,.12)}',
    '.ww input.w-in,.ww select.w-in{min-width:0;padding:5px 8px;border-radius:7px;border:1px solid rgba(150,180,240,.22);background:rgba(10,14,30,.7);color:#fff;font:inherit;font-size:11.5px;outline:none}',
    '.ww input.w-in:focus,.ww select.w-in:focus{border-color:rgba(255,143,190,.6)}',
    '.ww select.w-in option{background:#141228}',
    // 今日
    '.ww .hero{display:flex;gap:14px;align-items:center}',
    '.ww .w-ring{width:112px;height:112px;border-radius:50%;flex:none;display:grid;place-items:center;box-shadow:0 0 24px rgba(255,143,190,.18)}',
    '.ww .w-ring > div{width:94px;height:94px;border-radius:50%;background:radial-gradient(circle at 50% 35%,#1a1736,#0a0c1c);display:flex;flex-direction:column;align-items:center;justify-content:center;box-shadow:inset 0 0 0 1px rgba(255,143,190,.25)}',
    '.ww .w-ring b{font-size:24px;color:#ffb3d4;font-weight:600;line-height:1.1;font-variant-numeric:tabular-nums}',
    '.ww .w-ring small{font-size:9.5px;color:#d99bbb;letter-spacing:.14em}',
    '.ww .side{flex:1;min-width:0}',
    '.ww .kv{display:flex;justify-content:space-between;align-items:center;font-size:11.5px;line-height:1.7;color:#e9eefc}',
    '.ww .kv span:last-child{color:#ffb3d4;font-variant-numeric:tabular-nums}',
    '.ww .kv + .w-bar{margin:2px 0 8px}',
    '.ww .tasks{display:grid;grid-template-columns:1fr 1fr;gap:6px}',
    '.ww .task{display:flex;justify-content:space-between;align-items:center;gap:6px;padding:6px 9px;border-radius:8px;background:rgba(10,14,30,.55);border:1px solid rgba(150,180,240,.14);font-size:11px;min-width:0}',
    '.ww .task > span:first-child{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.ww .task .n{color:#ffb3d4;white-space:nowrap;font-variant-numeric:tabular-nums}',
    '.ww .task.done{border-color:rgba(127,224,176,.3)}.ww .task.done .n{color:#7fe0b0}',
    '.ww .days{display:grid;grid-template-columns:repeat(7,1fr);gap:5px}',
    '.ww .day{border-radius:8px;padding:5px 0 4px;text-align:center;background:rgba(10,14,30,.55);border:1px solid rgba(150,180,240,.14);font-size:9.5px;color:#9fb0cf;overflow:hidden}',
    '.ww .day img,.ww .day i{display:block;width:22px;height:22px;margin:0 auto 2px;border-radius:5px;object-fit:contain}',
    '.ww .day i{background:linear-gradient(135deg,#c6a4ff,#9d9cff);opacity:.6}',
    '.ww .day.got{border-color:rgba(255,143,190,.4);color:#ffb3d4}',
    '.ww .day.got .dk{color:#7fe0b0}',
    '.ww .day.today{box-shadow:0 0 0 1px rgba(255,143,190,.7),0 0 12px rgba(255,143,190,.3)}',
    // 日历
    '.ww .banners{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}',
    '.ww .bn{position:relative;border-radius:10px;overflow:hidden;aspect-ratio:416/500;border:1px solid rgba(150,180,240,.2);opacity:.7;cursor:pointer;background:#0c0f20;transition:opacity .15s ease}',
    '.ww .bn:hover{opacity:.9}',
    '.ww .bn img{width:100%;height:100%;object-fit:cover;object-position:50% 12%;display:block}',
    '.ww .bn.sel{opacity:1;border-color:rgba(255,143,190,.75);box-shadow:0 0 0 1px rgba(255,143,190,.4),0 0 18px rgba(255,143,190,.3)}',
    '.ww .bn-n{position:absolute;left:0;right:0;bottom:0;padding:18px 8px 6px;background:linear-gradient(transparent,rgba(6,8,20,.92))}',
    '.ww .bn-n b{display:block;font-size:13px;color:#fff;letter-spacing:.1em}',
    '.ww .bn-n span{font-size:9px;color:#ffd2e5;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:block}',
    '.ww .up4,.ww .wpn{display:flex;align-items:center;gap:8px;margin-top:10px;flex-wrap:wrap}',
    '.ww .wpn{margin-top:0}',
    '.ww .up4 .lab{font-size:9.5px;letter-spacing:.16em;color:#d99bbb}',
    '.ww .ic{display:flex;flex-direction:column;align-items:center;gap:2px;font-size:9.5px;color:#cfd8f0;width:42px;text-align:center;line-height:1.3}',
    '.ww .ic img{width:34px;height:34px;border-radius:8px;background:linear-gradient(160deg,rgba(198,164,255,.35),rgba(10,14,30,.6));border:1px solid rgba(198,164,255,.4)}',
    '.ww .ic.big{width:60px;font-size:10px}',
    '.ww .ic.big img{width:50px;height:50px;background:linear-gradient(160deg,rgba(255,211,140,.35),rgba(10,14,30,.6));border-color:rgba(255,211,140,.45)}',
    '.ww .wpn .w-sep{width:1px;height:40px;background:rgba(150,180,240,.14);margin:0 2px}',
    '.ww .cd{font-size:10.5px;color:#d99bbb;margin-left:auto}.ww .cd b{color:#ffb3d4;font-weight:600;font-size:12px}.ww .cd.r b{color:#ff9d8a}',
    '.ww .gantt{position:relative;margin-top:2px}',
    '.ww .axis{display:grid;grid-template-columns:repeat(6,1fr) auto;font-size:9px;color:#8e7f9d;margin:0 0 4px 126px}',
    '.ww .axis .now{color:#ffb3d4}',
    '.ww .g-row{display:flex;align-items:center;gap:8px;height:22px;cursor:default}',
    '.ww .g-row[data-link]{cursor:pointer}.ww .g-row[data-link]:hover .lbl{color:#ffd2e5}',
    '.ww .g-row .lbl{width:118px;flex:none;font-size:10.5px;color:#e9eefc;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.ww .g-row .track{flex:1;position:relative;height:14px;border-radius:7px;background:rgba(120,150,210,.08)}',
    '.ww .g-row .sg{position:absolute;top:0;bottom:0;border-radius:7px;background:linear-gradient(90deg,rgba(198,164,255,.75),rgba(157,156,255,.55));min-width:6px}',
    '.ww .g-row .gt{position:absolute;top:0;line-height:14px;font-size:9.5px;color:#fff;white-space:nowrap;padding:0 6px;text-shadow:0 0 3px rgba(6,8,20,.95),0 0 6px rgba(6,8,20,.8);pointer-events:none}',
    '.ww .g-row .sg.p{background:linear-gradient(90deg,#ffb0d2,#ff8fbe)}',
    '.ww .g-row .sg.end{background:linear-gradient(90deg,#ffb3a7,#ff9d8a);box-shadow:0 0 10px rgba(255,157,138,.45)}',
    '.ww .nowline{position:absolute;top:16px;bottom:0;width:1px;background:linear-gradient(#ff8fbe,transparent);box-shadow:0 0 6px #ff8fbe;pointer-events:none}',
    // 唤取
    '.ww .big3{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:10px 0}',
    '.ww .big3 > div{padding:8px 10px;border-radius:9px;background:rgba(10,14,30,.55);border:1px solid rgba(150,180,240,.14)}',
    '.ww .big3 small{display:block;font-size:9.5px;letter-spacing:.16em;color:#d99bbb}',
    '.ww .big3 b{font-size:18px;color:#ffb3d4;font-weight:600;font-variant-numeric:tabular-nums}',
    '.ww .big3 b em{font-style:normal;font-size:10px;color:#9fb0cf;margin-left:2px;font-weight:400}',
    '.ww .stat{display:flex;justify-content:space-between;font-size:12px;line-height:1.9;margin-bottom:4px}',
    '.ww .stat span:last-child{color:#ffb3d4;font-variant-numeric:tabular-nums}',
    '.ww .pity{position:relative;height:10px;border-radius:999px;background:rgba(120,150,210,.14);box-shadow:inset 0 1px 2px rgba(0,0,0,.55)}',
    '.ww .pity i{position:absolute;left:0;top:0;bottom:0;border-radius:999px;background:linear-gradient(90deg,#c6a4ff,#ff8fbe)}',
    '.ww .pity .soft{position:absolute;top:-3px;bottom:-3px;width:1px;background:rgba(255,211,229,.7);left:81.25%}',
    '.ww .pity-l{position:relative;height:14px;font-size:9.5px;color:#8e7f9d;margin-top:4px}',
    '.ww .pity-l span{position:absolute;top:0}',
    '.ww .golds{display:flex;flex-wrap:wrap;gap:6px}',
    '.ww .gold{display:flex;align-items:center;gap:6px;padding:3px 8px 3px 3px;border-radius:999px;background:rgba(10,14,30,.6);border:1px solid rgba(255,211,140,.3);font-size:11px}',
    '.ww .gold .av{width:22px;height:22px;border-radius:50%;background:linear-gradient(135deg,#ffe0a3,#ffb36b);display:grid;place-items:center;font-size:10px;color:#3a1c00;font-weight:700}',
    '.ww .gold .c{font-variant-numeric:tabular-nums;font-weight:600}',
    '.ww .gold .c.lo{color:#7fe0b0}.ww .gold .c.mid{color:#ffb3d4}.ww .gold .c.hi{color:#ff9d8a}',
    '.ww .gold .wai{font-size:9px;color:#ff9d8a;border:1px solid rgba(255,157,138,.5);border-radius:5px;padding:0 3px}',
    '.ww .imp{display:flex;gap:6px;flex-wrap:wrap}',
    '.ww .linkrow{display:none;gap:6px;margin-top:8px}.ww .linkrow.on{display:flex}.ww .linkrow input{flex:1}',
    // 声骸
    '.ww .drop{border:1.5px dashed rgba(255,143,190,.45);border-radius:12px;padding:12px;display:flex;gap:12px;align-items:center;cursor:pointer;',
    'background:repeating-linear-gradient(135deg,rgba(255,143,190,.04) 0 8px,transparent 8px 16px)}',
    '.ww .drop:hover,.ww .drop.over{border-color:rgba(255,143,190,.8);background-color:rgba(255,143,190,.05)}',
    '.ww .drop .di{width:40px;height:40px;border-radius:10px;display:grid;place-items:center;font-size:20px;color:#ffb3d4;background:rgba(255,143,190,.1);border:1px solid rgba(255,143,190,.35);flex:none}',
    '.ww .drop b{display:block;font-size:12.5px;color:#fff;font-weight:500}',
    '.ww .drop span{font-size:10.5px;color:#9fb0cf}',
    '.ww .opts{display:flex;flex-direction:column;gap:6px;margin-top:10px;font-size:10.5px;color:#9fb0cf}',
    '.ww .opts > div{display:flex;align-items:center;gap:8px}.ww .opts > div > span:first-child{width:48px;flex:none;letter-spacing:.1em}',
    '.ww .echo{display:flex;gap:12px;margin-top:10px}',
    '.ww .score{width:96px;flex:none;border-radius:12px;padding:10px 0;text-align:center;align-self:flex-start;',
    'background:radial-gradient(circle at 50% 30%,rgba(255,143,190,.25),rgba(10,12,28,.9) 70%);border:1px solid rgba(255,143,190,.5);box-shadow:0 0 20px rgba(255,143,190,.2)}',
    '.ww .grade{font-size:30px;font-weight:800;letter-spacing:.04em;background:linear-gradient(180deg,#fff0f6,#ff8fbe 60%,#c6a4ff);-webkit-background-clip:text;background-clip:text;color:transparent;line-height:1.1}',
    '.ww .pts{font-size:16px;color:#ffb3d4;font-weight:600}.ww .pts small{display:block;font-size:9.5px;color:#d99bbb;letter-spacing:.16em;font-weight:400}',
    '.ww .detail{flex:1;min-width:0}',
    '.ww .emain{display:flex;align-items:center;gap:6px;margin-bottom:6px;padding:4px 8px;border-radius:7px;background:rgba(255,143,190,.1);font-size:11.5px;color:#ffd2e5}',
    '.ww .rgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(54px,1fr));gap:4px;max-height:128px;overflow-y:auto;padding:2px 4px 2px 2px}',
    '.ww .rc{min-width:0;display:flex;flex-direction:column;align-items:center;gap:2px;font-size:9.5px;color:#cfd8f0;cursor:pointer;border-radius:8px;padding:3px 0;border:1px solid transparent}',
    '.ww .rc:hover{background:rgba(255,143,190,.08)}',
    '.ww .rc.sel{border-color:rgba(255,143,190,.7);background:rgba(255,143,190,.12)}',
    '.ww .rc img{width:40px;height:40px;border-radius:50%;object-fit:cover;background:#141a30;border:1px solid rgba(198,164,255,.4)}',
    '.ww .rc.s5 img{border-color:rgba(255,211,140,.7)}',
    '.ww .rc span{max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.ww .rlist{display:flex;flex-direction:column;gap:6px;margin-top:10px}',
    '.ww .rrow{display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:9px;background:rgba(10,14,30,.55);border:1px solid rgba(150,180,240,.14);cursor:pointer}',
    '.ww .rrow:hover{border-color:rgba(255,143,190,.5)}.ww .rrow.low{border-color:rgba(255,157,138,.5)}',
    '.ww .rrow.sel{border-color:rgba(255,143,190,.85);background:rgba(255,143,190,.12);box-shadow:0 0 12px rgba(255,143,190,.18)}',
    '.ww .rrow img{width:30px;height:30px;border-radius:7px;flex:none;object-fit:cover;background:#141a30}',
    '.ww .rrow .ri{flex:1;min-width:0}.ww .rrow .ri b{display:block;font-size:11.5px;color:#fff;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.ww .rrow .ri span{display:block;font-size:9.5px;line-height:1.5;color:#9fb0cf}',
    '.ww .rrow .rs{text-align:right;flex:none}.ww .rrow .rs b{display:block;font-size:14px;color:#ffb3d4}.ww .rrow .rs span{font-size:9.5px;color:#d99bbb}',
    '.ww .esub{display:grid;grid-template-columns:104px 50px 1fr 34px;align-items:center;gap:6px;font-size:11px;line-height:24px}',
    '.ww .esub .w-bar{margin:0;height:5px}',
    '.ww .esub .pp{text-align:right;color:#e9eefc;font-variant-numeric:tabular-nums}',
    '.ww .esub.dim .pp{color:#7d7590}',
    '.ww .esub select,.ww .esub input{width:100%;padding:3px 5px}',
    '.ww .five{display:grid;grid-template-columns:repeat(5,1fr);gap:6px}',
    '.ww .five div{position:relative;text-align:center;padding:6px 0;border-radius:8px;background:rgba(10,14,30,.55);border:1px solid rgba(150,180,240,.14);font-size:9.5px;color:#9fb0cf}',
    '.ww .five div b{display:block;font-size:14px;color:#ffb3d4}',
    '.ww .five div.low{border-color:rgba(255,157,138,.5)}.ww .five div.low b{color:#ff9d8a}',
    '.ww .five div.none{border-style:dashed;color:#5e5870}',
    '.ww .five .rm{position:absolute;right:2px;top:0;border:0;background:transparent;color:#8e7f9d;cursor:pointer;font-size:11px;padding:0 3px}',
    '.ww .five .rm:hover{color:#ffd2e5}',
  ].join('')
  // 模型鉴别弹窗：沿用「鸣潮助手」的外框（.ww），内容换成检测流程
  function createVerify(shadow) {
    const h = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]
    ))
    const FAM = {
      claude: 'Claude', deepseek: 'DeepSeek', gemini: 'Gemini', glm: 'GLM', gpt: 'GPT',
      grok: 'Grok', hunyuan: '混元', kimi: 'Kimi', mimo: 'MiMo', minimax: 'MiniMax',
      muse: 'Muse', openpangu: '盘古', qwen: 'Qwen', seed: '豆包', step: 'Step',
    }
    const BADGE = {
      ok: ['相符', 'g'], okfam: ['家族一致', 'g'],
      modelsus: ['型号存疑', 'v'], famsus: ['存疑', 'v'], bad1: ['可疑', 'v'],
      bad2: ['不一致', 'r'], notlm: ['不像模型写的', 'r'],
      unlisted: ['无法判断', ''], unknownfam: ['无法判断', ''],
    }
    const pct = (p) => (Number(p || 0) * 100).toFixed(1) + '%'

    const el = document.createElement('div')
    el.className = 'ww vf'
    el.tabIndex = -1
    el.setAttribute('aria-hidden', 'true')
    el.innerHTML = [
      '<div class="ww-head"><div class="ww-title"><b>模型鉴别</b><small>MODEL · 真实性核验</small></div>',
      '<button class="ww-x" aria-label="关闭">×</button></div>',
      '<div class="ww-body">',
      '<div class="card">',
      '<div class="ct">当前对话<span class="vf-cur">读取中…</span></div>',
      '<div class="vf-row"><span>对照型号</span><select class="w-in vf-sel" aria-label="对照型号"></select></div>',
      '<div class="vf-btns"><button class="btn vf-run">开始鉴别</button><button class="btn vf-deep">精准 · 3 题</button></div>',
      '<div class="vf-lib"><span class="vf-libtext">指纹库读取中…</span><button class="btn ghost vf-upd">更新</button></div>',
      '</div>',
      '<div class="card vf-out"><div class="empty">选择对照型号后点「开始鉴别」</div></div>',
      '</div>',
    ].join('')
    shadow.appendChild(el)

    const head = el.querySelector('.ww-head')
    const body = el.querySelector('.ww-body')
    const curEl = el.querySelector('.vf-cur')
    const selEl = el.querySelector('.vf-sel')
    const runBtn = el.querySelector('.vf-run')
    const deepBtn = el.querySelector('.vf-deep')
    const updBtn = el.querySelector('.vf-upd')
    const libEl = el.querySelector('.vf-libtext')
    const outEl = el.querySelector('.vf-out')

    let meta = null
    let claim = ''
    let result = null
    let msg = ''
    let msgErr = false
    let busy = false
    let loadingMeta = false

    // ---- 外框：拖动 / 关闭（与鸣潮助手同一套规则）----
    const GAP = 120
    function titleBarBottom() {
      let T = 40
      try {
        const wco = navigator.windowControlsOverlay
        if (wco && wco.visible) {
          const tr = wco.getTitlebarAreaRect()
          if (tr && tr.height > 0) T = Math.ceil(tr.y + tr.height) + 4
        }
      } catch {}
      return T
    }
    function placeAt(x, y) {
      const w = el.offsetWidth || 452
      const keep = 120
      const left = Math.max(keep - w, Math.min(window.innerWidth - keep, x))
      const top = Math.max(titleBarBottom(), Math.min(window.innerHeight - 60, y))
      el.style.left = Math.round(left) + 'px'
      el.style.top = Math.round(top) + 'px'
      el.style.transform = 'none'
      el.style.maxHeight = Math.max(240, window.innerHeight - top - GAP) + 'px'
    }
    function placeDefault() {
      const H = window.innerHeight
      const T = Math.max(titleBarBottom() + 8, Math.min(GAP, Math.max(8, (H - 240) / 2)))
      const w = Math.min(452, window.innerWidth - 24)
      el.style.left = Math.round((window.innerWidth - w) / 2) + 'px'
      el.style.top = Math.round(T) + 'px'
      el.style.transform = 'none'
      el.style.maxHeight = Math.max(240, H - T - GAP) + 'px'
    }
    head.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.ww-x')) return
      const r = el.getBoundingClientRect()
      const ox = e.clientX - r.left
      const oy = e.clientY - r.top
      head.setPointerCapture(e.pointerId)
      const move = (ev) => {
        el.dataset.moved = '1'
        placeAt(ev.clientX - ox, ev.clientY - oy)
      }
      const up = () => {
        head.removeEventListener('pointermove', move)
        head.removeEventListener('pointerup', up)
      }
      head.addEventListener('pointermove', move)
      head.addEventListener('pointerup', up)
    })
    head.addEventListener('dblclick', (e) => {
      if (e.target.closest('.ww-x')) return
      delete el.dataset.moved
      placeDefault()
    })
    window.addEventListener('resize', () => {
      if (!el.dataset.moved) { placeDefault(); return }
      placeAt(parseFloat(el.style.left) || 0, parseFloat(el.style.top) || 0)
    })
    el.querySelector('.ww-x').addEventListener('click', () => close())
    el.addEventListener('keydown', (e) => { if (e.key === 'Escape') close() })

    // ---- 数据 ----
    function fillSelect() {
      const models = (meta && meta.models) || []
      const cur = meta && meta.current ? meta.current.model : ''
      const fams = [...new Set(models.map((m) => m.f))]
      const parts = ['<option value="">跟随当前对话' + (cur ? '（' + h(cur) + '）' : '') + '</option>']
      for (const f of fams) {
        parts.push('<optgroup label="' + h(FAM[f] || f) + '">')
        for (const m of models) {
          if (m.f === f) parts.push('<option value="' + h(m.id) + '">' + h(m.id) + '</option>')
        }
        parts.push('</optgroup>')
      }
      selEl.innerHTML = parts.join('')
      selEl.value = claim
      if (selEl.value !== claim) { claim = ''; selEl.value = '' }
    }

    function resultHtml(r) {
      if (!r || r.ok !== true) {
        return '<div class="empty err">' + h((r && r.error) || '检测失败') + '</div>'
      }
      const v = r.verdict || {}
      const b = BADGE[v.kind] || ['未知', '']
      const list = r.top || []
      const fams = (r.families || []).slice(0, 3)
      const rounds = r.rounds || []
      const inBank = !!(v.claim && v.claim.model != null)
      const out = []

      // 结论横幅
      out.push('<div class="vf-hero ' + b[1] + '">')
      out.push('<div class="vf-htxt">')
      out.push('<div class="vf-htitle">' + h(v.text || '') + '</div>')
      out.push('<div class="vf-hsub">对照型号 ' + h(r.claim || r.model) + (inBank ? '' : ' · 指纹库未收录') + '</div>')
      out.push('</div><span class="tag ' + b[1] + '">' + b[0] + '</span></div>')

      // 相似型号
      const cands = list.slice(0, list[1] && Number(list[1].p) >= 0.02 ? 3 : 1)
      if (cands.length) {
        out.push('<div class="vf-sec"><span>相似型号</span><em>合并指纹</em></div><div class="vf-cands">')
        cands.forEach((m, i) => {
          const rank = i === 0 ? '最像' : i === 1 ? '其次' : '第三'
          out.push('<div class="vf-cand' + (i === 0 ? ' is-top' : '') + '">')
          out.push('<span class="vf-rk">' + rank + '</span>')
          out.push('<span class="vf-mid" title="' + h(m.id) + '">' + h(m.id) + '</span>')
          out.push('<span class="vf-mp">' + pct(m.p) + '</span></div>')
        })
        out.push('</div>')
      }

      // 家族分布
      if (fams.length) {
        const per = v.famPs && v.famPs.length > 1
        out.push('<div class="vf-sec"><span>家族分布</span>' +
          (per ? '<em>每题 ' + v.famPs.map((p) => pct(p)).join(' / ') + '</em>' : '') + '</div>')
        out.push('<div class="vf-fams">')
        fams.forEach((f, i) => {
          out.push('<div class="vf-fam' + (i === 0 ? ' is-top' : '') + '">')
          out.push('<span class="vf-fn">' + h(FAM[f.f] || f.f) + '</span>')
          out.push('<span class="vf-bar"><i style="width:' + Math.max(1, Math.round(Number(f.p) * 100)) + '%"></i></span>')
          out.push('<span class="vf-fp">' + pct(f.p) + '</span></div>')
        })
        out.push('</div>')
      }

      // 统计：多轮要累加，只看第一轮会把用时和 token 算少
      const nums = rounds.reduce((s, x) => s + (Number(x.numbers) || 0), 0)
      const ms = rounds.reduce((s, x) => s + (Number(x.ms) || 0), 0)
      const tin = rounds.reduce((s, x) => s + ((x.usage && Number(x.usage.inputTokens)) || 0), 0)
      const tout = rounds.reduce((s, x) => s + ((x.usage && Number(x.usage.outputTokens)) || 0), 0)
      const bits = []
      if (nums) bits.push(nums + ' 个数字')
      if (ms) bits.push((ms / 1000).toFixed(1) + ' 秒')
      if (rounds.length > 1) bits.push(rounds.length + ' 题')
      if (tin || tout) bits.push('token ' + tin + '+' + tout)
      out.push('<div class="w-foot"><span>指纹库 ' + h((r.bank && r.bank.built) || '') + ' · 本机比对</span><span>' + h(bits.join(' · ')) + '</span></div>')

      let note = ''
      if (v.kind === 'okfam' || v.kind === 'unlisted' || v.kind === 'unknownfam') {
        note = '指纹库只收录 70 个公开型号，没收录的只能确认到家族；想更稳可以点「精准 · 3 题」。'
      } else if (v.kind === 'bad1' || v.kind === 'famsus') {
        note = '单题结论只算线索，建议换个时间再做一次；两题都对不上才说明确实有问题。'
      } else if (v.kind === 'bad2') {
        note = '两轮指纹都和声称的模型对不上，建议换个时间复核。'
      }
      if (note) out.push('<div class="vf-note">' + note + '</div>')
      return out.join('')
    }

    function paint() {
      const cur = meta && meta.current ? meta.current : null
      if (cur && (cur.name || cur.model)) {
        curEl.textContent = (cur.name || cur.model) + (cur.effortName ? ' ' + cur.effortName : '')
        curEl.title = [cur.provider, cur.model].filter(Boolean).join(' / ')
      } else {
        curEl.textContent = '还没开始对话'
        curEl.title = ''
      }
      if (meta && meta.bank) libEl.textContent = '指纹库 ' + meta.bank.models + ' 个 · ' + meta.bank.built
      else if (meta && meta.error) libEl.textContent = '指纹库准备失败'
      else libEl.textContent = '指纹库准备中…'
      runBtn.disabled = busy
      deepBtn.disabled = busy
      updBtn.disabled = busy
      if (msg) outEl.innerHTML = '<div class="empty' + (msgErr ? ' err' : '') + '">' + h(msg) + '</div>'
      else if (result) outEl.innerHTML = resultHtml(result)
      else outEl.innerHTML = '<div class="empty">选择对照型号后点「开始鉴别」</div>'
    }

    async function loadMeta() {
      if (loadingMeta) return
      loadingMeta = true
      try {
        const r = await fetch(BASE + '/api/verify/meta', { cache: 'no-store', credentials: 'same-origin' })
        const j = await r.json()
        if (j && j.ok) {
          meta = j
          fillSelect()
        } else if (j && j.error) {
          msg = '读取指纹库失败：' + j.error
          msgErr = true
        }
      } catch (err) {
        msg = '读取失败：' + ((err && err.message) || err)
        msgErr = true
      } finally {
        loadingMeta = false
        paint()
      }
    }

    async function start(rounds) {
      if (busy) return
      busy = true
      result = null
      msg = '正在让模型写数字…（' + (rounds > 1 ? '3 题' : '1 题') + '，大约 20–60 秒）'
      msgErr = false
      paint()
      try {
        const payload = { rounds }
        if (claim) payload.claim = claim
        const r = await fetch(BASE + '/api/verify/run', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
        result = await r.json()
        if (result && result.model) loadMeta()
        msg = ''
      } catch (err) {
        msg = '检测失败：' + ((err && err.message) || err)
        msgErr = true
      } finally {
        busy = false
        paint()
      }
    }

    async function updateLib() {
      if (busy) return
      busy = true
      msg = '正在更新指纹库…'
      msgErr = false
      paint()
      try {
        const r = await fetch(BASE + '/api/verify/refresh', { method: 'POST', credentials: 'same-origin' })
        const j = await r.json()
        if (!j || !j.ok) throw new Error((j && j.error) || '更新失败')
        meta = { ...(meta || {}), bank: j.bank, models: j.models, ready: true, error: '', fetchedAt: j.fetchedAt }
        result = null
        fillSelect()
        msg = '指纹库已更新：' + j.bank.models + ' 个型号 · ' + j.bank.built
      } catch (err) {
        msg = '更新失败：' + ((err && err.message) || err)
        msgErr = true
      } finally {
        busy = false
        paint()
      }
    }

    selEl.addEventListener('change', () => { claim = selEl.value; paint() })
    runBtn.addEventListener('click', () => start(1))
    deepBtn.addEventListener('click', () => start(3))
    updBtn.addEventListener('click', () => updateLib())

    function isOpen() { return el.classList.contains('on') }
    function open() {
      const first = !isOpen()
      if (first && !el.dataset.moved) placeDefault()
      el.classList.add('on')
      el.setAttribute('aria-hidden', 'false')
      setTimeout(() => { try { el.focus({ preventScroll: true }) } catch {} }, 0)
      if (!busy) loadMeta()
      else paint()
    }
    function close() {
      el.classList.remove('on')
      el.setAttribute('aria-hidden', 'true')
    }
    paint()
    return { open, close, isOpen, reload: loadMeta, state: () => ({ meta, claim, result }) }
  }

  function createWuwa(shadow, hooks) {
    const h = (s) => esc(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    const api = (name, body) => {
      const opt = body === undefined
        ? { cache: 'no-store', credentials: 'same-origin' }
        : { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      return fetch(BASE + '/api/wuwa/' + name, opt).then((r) => r.json())
    }
    const imgUrl = (u) => (u ? BASE + '/api/wuwa/img?u=' + encodeURIComponent(u) : '')
    const AVATAR = BASE + '/asset/icon.png'
    const loadedAt = Date.now()
    let st = null
    let cal = null
    let gacha = null
    let roles = null
    let roleSel = ''
    let roleEcho = null
    let roleBusy = false
    let echoSel = 0
    let tab = 'today'
    let poolSel = 0
    let gachaType = '1'
    let lastSeq = -1
    let queue = []
    let queueTimer = 0
    let msgs = { today: '', gacha: '', echo: '', cal: '' }

    function fmtLeft(ms) {
      if (!(ms > 0)) return '已结束'
      const m = Math.round(ms / 60000)
      const d = Math.floor(m / 1440)
      const hh = Math.floor((m % 1440) / 60)
      if (d) return d + ' 天 ' + hh + ' 时'
      if (hh) return hh + ' 时 ' + (m % 60) + ' 分'
      return (m % 60) + ' 分钟'
    }
    function fmtClock(ts) {
      if (!ts) return '—'
      const d = new Date(ts)
      const t = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')
      const today = new Date(); today.setHours(0, 0, 0, 0)
      const diff = Math.floor((new Date(d).setHours(0, 0, 0, 0) - today.getTime()) / 86400000)
      if (diff === 0) return '今天 ' + t
      if (diff === 1) return '明天 ' + t
      return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + t
    }
    function md(ts) { const d = new Date(ts); return (d.getMonth() + 1) + '/' + d.getDate() }

    // 播一句鸣潮台词：表情 + 气泡 + 语音（语音跟随「功能语音」开关）
    function speak(id, meta, opts) {
      const L = WUWA_LINES[id]
      if (!L) return
      const o = opts || {}
      if (o.passive && hooks.inFocus()) return
      hooks.setSprite(L.sprite, 3600)
      playFxLine({ file: id + '.ogg', text: L.text, gain: 0.75 })
      hooks.say(L.text, meta || '', o.ms || 7500, o.actions || null)
    }
    function noticeActions(n) {
      if (n.kind === 'stamina' || n.kind === 'daily' || n.kind === 'weekly' || n.kind === 'tower') return [{ label: '打开助手', run: () => open('today') }]
      if (n.kind === 'pool' || n.kind === 'event') return [{ label: '看看日历', run: () => open('cal') }]
      if (n.kind === 'expired' || (n.kind === 'sign' && n.line === 'ww-sign-fail')) return [{ label: '去重新登录', run: () => open('today') }]
      if (n.kind === 'sign') return [{ label: '打开助手', run: () => open('today') }]
      return null
    }
    function pumpQueue() {
      if (queueTimer || !queue.length) return
      const n = queue.shift()
      speak(n.line, n.meta, { passive: true, actions: noticeActions(n) })
      queueTimer = setTimeout(() => { queueTimer = 0; pumpQueue() }, 9000)
    }
    // ---- 弹窗骨架 ----
    const el = document.createElement('div')
    el.className = 'ww'
    el.tabIndex = -1
    el.setAttribute('aria-hidden', 'true')
    el.innerHTML = [
      '<div class="ww-head"><div class="ww-title"><b>鸣潮助手</b><small>WUTHERING · 黑海岸终端</small></div>',
      '<div class="ww-acct"><span class="ww-who"></span><button class="ww-x" aria-label="关闭">×</button></div></div>',
      '<div class="ww-tabs"><button data-t="today">今日</button><button data-t="cal">日历</button><button data-t="gacha">唤取</button><button data-t="echo">声骸</button></div>',
      '<div class="ww-body"></div>',
      '<input class="ww-json" type="file" accept=".json,application/json" hidden>',
    ].join('')
    shadow.appendChild(el)
    const body = el.querySelector('.ww-body')
    const who = el.querySelector('.ww-who')
    const jsonIn = el.querySelector('.ww-json')
    const head = el.querySelector('.ww-head')
    head.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.ww-x')) return
      const r = el.getBoundingClientRect()
      const ox = e.clientX - r.left
      const oy = e.clientY - r.top
      head.setPointerCapture(e.pointerId)
      const move = (ev) => {
        el.dataset.moved = '1'
        placeAt(ev.clientX - ox, ev.clientY - oy)
      }
      const up = () => { head.removeEventListener('pointermove', move); head.removeEventListener('pointerup', up) }
      head.addEventListener('pointermove', move)
      head.addEventListener('pointerup', up)
    })
    // 窗口顶部是 DSH 的标题栏（可拖动区域会吃掉鼠标事件），弹窗标题不能拖进去，否则就再也抓不住了
    function titleBarBottom() {
      let T = 40
      try {
        const wco = navigator.windowControlsOverlay
        if (wco && wco.visible) {
          const tr = wco.getTitlebarAreaRect()
          if (tr && tr.height > 0) T = Math.ceil(tr.y + tr.height) + 4
        }
      } catch {}
      return T
    }
    function placeAt(x, y) {
      const w = el.offsetWidth || 452
      const keep = 120
      const left = Math.max(keep - w, Math.min(window.innerWidth - keep, x))
      const top = Math.max(titleBarBottom(), Math.min(window.innerHeight - 60, y))
      el.style.left = Math.round(left) + 'px'
      el.style.top = Math.round(top) + 'px'
      el.style.transform = 'none'
      el.style.maxHeight = Math.max(240, window.innerHeight - top - GAP) + 'px'
    }
    window.addEventListener('resize', () => {
      if (!el.dataset.moved) { placeDefault(); return }
      placeAt(parseFloat(el.style.left) || 0, parseFloat(el.style.top) || 0)
    })
    head.addEventListener('dblclick', (e) => {
      if (e.target.closest('.ww-x')) return
      delete el.dataset.moved
      placeDefault()
    })
    el.querySelector('.ww-x').addEventListener('click', () => close())
    el.addEventListener('keydown', (e) => { if (e.key === 'Escape') close() })
    for (const b of el.querySelectorAll('.ww-tabs button')) b.addEventListener('click', () => switchTab(b.dataset.t))

    function isOpen() { return el.classList.contains('on') }
    // 弹窗上下至少各留 120px；窗口太矮时先保证弹窗至少 240px 高
    const GAP = 120
    function placeDefault() {
      const H = window.innerHeight
      const T = Math.max(titleBarBottom() + 8, Math.min(GAP, Math.max(8, (H - 240) / 2)))
      const w = Math.min(452, window.innerWidth - 24)
      el.style.left = Math.round((window.innerWidth - w) / 2) + 'px'
      el.style.top = Math.round(T) + 'px'
      el.style.transform = 'none'
      el.style.maxHeight = Math.max(240, H - T - GAP) + 'px'
    }
    function open(t) {
      const first = !isOpen()
      if (first && !el.dataset.moved) placeDefault()
      el.classList.add('on')
      el.setAttribute('aria-hidden', 'false')
      switchTab(t || tab)
      if (first && !t) speak('ww-open', '', { ms: 4200 })
      setTimeout(() => { try { el.focus({ preventScroll: true }) } catch {} }, 0)
    }
    function close() {
      el.classList.remove('on')
      el.setAttribute('aria-hidden', 'true')
    }
    function switchTab(t) {
      tab = t
      for (const b of el.querySelectorAll('.ww-tabs button')) b.dataset.sel = b.dataset.t === t ? '1' : '0'
      render()
      if (t === 'today') refreshState(true)
      if (t === 'cal' && (!cal || Date.now() - cal.at > 30 * 60000)) loadCal(false)
      if (t === 'gacha' && !gacha) loadGacha()
      if (t === 'echo' && !roles && !roleBusy && st && st.account && st.account.logged && !st.account.invalid) loadRoles(false)
    }
    // DSH 桌面版不允许弹窗，页面内嵌又加载不出人机验证，所以登录页用系统默认浏览器打开
    let loginPoll = 0
    function watchLogin() {
      clearInterval(loginPoll)
      const until = Date.now() + 5 * 60000
      loginPoll = setInterval(async () => {
        if (Date.now() > until) { clearInterval(loginPoll); return }
        await refreshState(false)
        if (st && st.account && st.account.logged && !st.account.invalid) onLoggedIn()
      }, 3000)
    }
    async function onLoggedIn() {
      clearInterval(loginPoll)
      msgs.today = '登录成功'
      await refreshState(true, true)
      if (!isOpen()) open('today'); else render()
    }
    async function openLogin() {
      if (!isOpen() || tab !== 'today') open('today')
      msgs.today = '正在打开登录页…'
      render()
      try {
        const r = await api('login/open', { origin: location.origin })
        if (!r || !r.ok) throw new Error((r && r.error) || '')
        msgs.today = '已在浏览器里打开登录页，登录完成后这里会自动刷新'
      } catch {
        const full = (st && st.loginUrl) || ''
        let copied = false
        if (full) { try { await navigator.clipboard.writeText(full); copied = true } catch {} }
        msgs.today = full ? '没能自动打开浏览器。' + (copied ? '登录地址已复制，' : '') + '请在浏览器里打开：' + full : '没能自动打开浏览器，请重启 DSH 后再试'
      }
      render()
      watchLogin()
    }
    window.addEventListener('message', (e) => {
      if (e && e.data && e.data.type === 'dania-wuwa-login') onLoggedIn()
    })
    // ---- 状态轮询：迷你卡、状态胶囊、悬浮球角标、主动提醒 ----
    let stateBusy = false
    async function refreshState(forceDaily, announce) {
      if (stateBusy) return
      stateBusy = true
      try {
        if (forceDaily) { try { await api('daily?force=1') } catch {} }
        const next = await api('state')
        if (!next || !next.ok) return
        const wasLogged = st && st.account && st.account.logged
        st = next
        const n = st.notices || { seq: 0, list: [] }
        if (lastSeq < 0) lastSeq = 0
        for (const x of n.list) {
          if (x.seq <= lastSeq) continue
          if (x.at < loadedAt - 60000) continue
          if (x.kind === 'login' && !announce && wasLogged) continue
          queue.push(x)
        }
        lastSeq = Math.max(lastSeq, n.seq || 0)
        pumpQueue()
        paintMini()
        if (isOpen() && tab === 'today') render()
      } catch {} finally { stateBusy = false }
    }
    // 库街区给的体力是快照：cur 与 refresh 同一时刻生成，可能几小时不更新。
    // 用 refresh 反推快照时刻，把之后 6 分钟 +1 的自然回复补上（cur 已经是新值时也不会重复加）。
    const ENERGY_STEP = 6 * 60 * 1000
    function liveEnergy(e) {
      if (!e || !e.total) return e
      const snapAt = e.refresh ? e.refresh - (e.total - e.cur) * ENERGY_STEP : 0
      if (!snapAt) return e
      const dt = Date.now() - snapAt
      if (!(dt > 0)) return { ...e, snapAt }
      const cur = Math.min(e.total, e.cur + Math.floor(dt / ENERGY_STEP))
      return { ...e, cur, snapAt }
    }
    function energy() { return st && st.daily ? liveEnergy(st.daily.energy) : null }
    function paintMini() {
      const box = hooks.miniEl
      if (box) {
        const a = st && st.account
        if (!a || !a.logged) {
          box.innerHTML = '<div class="tip">登录库街区后，这里显示体力和签到状态</div><div class="l2"><span></span><span class="ok" style="color:#ffb3d4">打开助手 ›</span></div>'
        } else if (a.invalid) {
          box.innerHTML = '<div class="tip">库街区登录已过期</div><div class="l2"><span>' + h(a.roleName) + '</span><span class="no">重新登录 ›</span></div>'
        } else {
          const e = energy()
          const signed = st.daily && st.daily.hasSignIn
          const s = st.sign
          const signTxt = signed || (s && s.game) ? '<span class="ok">今日已签到</span>' : '<span class="no">今日未签到</span>'
          if (e && e.total) {
            const left = e.refresh - Date.now()
            box.innerHTML = '<div class="l1"><b>结晶波片</b><span>' + e.cur + '<small> / ' + e.total + '</small></span></div>' +
              '<div class="w-bar"><i style="width:' + Math.min(100, (e.cur / e.total) * 100).toFixed(1) + '%"></i></div>' +
              '<div class="l2"><span>' + (e.cur >= e.total ? '已经回满' : left > 0 ? '约 ' + fmtLeft(left) + '后回满' : '') + '</span>' + signTxt + '</div>'
          } else {
            box.innerHTML = '<div class="tip">' + (st.dailyError ? h(st.dailyError) : '正在读取体力…') + '</div><div class="l2"><span>' + h(a.roleName) + '</span>' + signTxt + '</div>'
          }
        }
        const acct = hooks.acctVal
        if (acct) acct.textContent = a && a.logged ? (a.invalid ? '已过期 ›' : (a.roleId || '') + ' ›') : '未登录 ›'
        for (const row of hooks.toggleRows || []) row.dataset.on = st && st.settings && st.settings[row.dataset.wk] ? '1' : '0'
        for (const b of hooks.thresholdBtns || []) b.dataset.sel = st && st.settings && Number(st.settings.threshold) === Number(b.dataset.wth) ? '1' : '0'
      }
      const e = energy()
      const orb = hooks.orbEl
      if (orb) {
        const full = !!(e && st.settings && st.settings.staminaRemind && e.cur >= Math.min(e.total, Number(st.settings.threshold) || 220))
        orb.classList.toggle('ww-full', full)
        const badge = orb.querySelector('.orb-badge')
        if (badge) badge.textContent = full && !orb.classList.contains('waiting') ? '满' : '!'
      }
    }
    async function saveSetting(patch) {
      try {
        const r = await api('settings', patch)
        if (r && r.ok && st) st.settings = r.settings
      } catch {}
      paintMini()
      if (isOpen()) render()
    }
    // ---- 渲染 ----
    const say = (text) => '<div class="say"><img src="' + AVATAR + '" alt="">' + h(text) + '</div>'
    const msgLine = (key) => {
      const m = msgs[key]
      if (!m) return '<div class="msg"></div>'
      const err = /失败|错误|过期|没|不|异常|拦截/.test(m)
      return '<div class="msg ' + (err ? 'err' : 'ok') + '">' + h(m) + '</div>'
    }
    function render() {
      const a = st && st.account
      who.innerHTML = a && a.logged ? '<img src="' + AVATAR + '" alt="">' + h(a.roleName + (a.level ? ' · Lv.' + a.level : '')) : (tab === 'cal' ? '数据来自库街区 wiki' : '')
      const scroll = body.scrollTop
      if (tab === 'today') body.innerHTML = viewToday()
      else if (tab === 'cal') body.innerHTML = viewCal()
      else if (tab === 'gacha') body.innerHTML = viewGacha()
      else body.innerHTML = viewEcho()
      body.scrollTop = scroll
    }
    function viewToday() {
      if (!st) return '<div class="empty">正在读取…</div>'
      const a = st.account
      if (!a.logged || a.invalid) {
        return '<div class="card"><div class="ct">库街区账号</div><div class="empty">' +
          (a.invalid ? '登录已经过期了，重新登录一下吧。' : '登录库街区以后，可以看体力、日常、周本，还能每天自动签到。') +
          '<br><button class="btn big" data-do="login" style="margin-top:10px">登录库街区</button></div>' + msgLine('today') + '</div>' +
          say('登录页会在浏览器里打开，填好手机号和验证码就行，剩下的交给我。')
      }
      const d = st.daily
      if (!d) {
        return '<div class="card"><div class="empty">' + (st.dailyError ? h(st.dailyError) : '正在读取体力…') +
          '<br><button class="btn" data-do="reload" style="margin-top:10px">重新读取</button></div></div>'
      }
      const e = liveEnergy(d.energy) || { cur: 0, total: 240 }
      const pct = e.total ? Math.min(100, (e.cur / e.total) * 100) : 0
      const ring = '<div class="w-ring" style="background:conic-gradient(from -90deg,#ffb0d2,#ff8fbe ' + pct.toFixed(1) + '%,rgba(120,150,210,.14) 0)"><div><b>' + e.cur + '</b><small>/ ' + e.total + '</small></div></div>'
      const bar = (x, cls) => x && x.total ? '<div class="w-bar ' + cls + '"><i style="width:' + Math.min(100, (x.cur / x.total) * 100).toFixed(1) + '%"></i></div>' : ''
      const side = '<div class="side">' +
        '<div class="kv"><span>回满时间</span><span>' + (e.cur >= e.total ? '已回满' : fmtClock(e.refresh)) + '</span></div>' +
        (d.store ? '<div class="kv"><span>结晶单质</span><span>' + d.store.cur + ' / ' + d.store.total + '</span></div>' + bar(d.store, 'v') : '') +
        (d.liveness ? '<div class="kv"><span>活跃度</span><span>' + d.liveness.cur + ' / ' + d.liveness.total + '</span></div>' + bar(d.liveness, 'g') : '') +
        '</div>'
      const tasks = []
      const task = (name, x, fallback) => {
        if (!x) return
        const done = x.total && x.cur >= x.total
        tasks.push('<div class="task' + (done ? ' done' : '') + '"><span title="' + h(x.name || fallback) + '">' + h(fallback) + '</span><span class="n">' + (done ? '已完成' : x.cur + ' / ' + x.total) + '</span></div>')
      }
      task('weekly', d.weekly, '周本挑战')
      task('frame', d.frame, '周度游历')
      task('rouge', d.rouge && d.rouge.total ? d.rouge : null, '千道门扉')
      if (d.battlePass) tasks.push('<div class="task"><span>先约电台</span><span class="n">Lv.' + d.battlePass.level + (d.battlePass.exp && d.battlePass.exp.total ? ' · ' + d.battlePass.exp.cur + '/' + d.battlePass.exp.total : '') + '</span></div>')
      for (const [key, label] of [['tower', '逆境深塔'], ['slash', '冥歌海墟']]) {
        const x = d[key]
        if (!x) continue
        const left = x.refresh ? x.refresh - Date.now() : 0
        tasks.push('<div class="task' + (x.total && x.cur >= x.total ? ' done' : '') + '"><span>' + label + '</span><span class="n">' + x.cur + '/' + x.total + (left > 0 ? ' · ' + Math.ceil(left / 86400000) + ' 天' : '') + '</span></div>')
      }
      const resetLeft = (() => { const t = new Date(); const day = t.getDay(); const add = ((8 - day) % 7) || 7; const r = new Date(t); r.setDate(t.getDate() + (day === 1 && t.getHours() < 4 ? 0 : add)); r.setHours(4, 0, 0, 0); return r.getTime() - Date.now() })()
      // 库街区给的是快照时，「刷新于」只是本地拉取时间，会让人以为数据是新的；把快照时间一起标出来
      const snapAge = e && e.snapAt ? Date.now() - e.snapAt : 0
      const snapTxt = snapAge > 15 * 60000 ? '（数据 ' + fmtClock(e.snapAt).replace('今天 ', '') + '，已按回复推算）' : ''
      return '<div class="card"><div class="ct">体力<a data-do="reload">刷新于 ' + fmtClock(st.dailyAt).replace('今天 ', '') + snapTxt + ' · ⟳</a></div><div class="hero">' + ring + side + '</div></div>' +
        (tasks.length ? '<div class="card"><div class="ct">日常与周本<span>每周一 04:00 重置 · 还剩 ' + fmtLeft(resetLeft) + '</span></div><div class="tasks">' + tasks.join('') + '</div></div>' : '') +
        viewSign() + msgLine('today') +
        '<div class="w-foot"><span>' + h((a.serverName ? a.serverName + ' · ' : '') + (a.roleId || '')) + '</span><a class="btn ghost" data-do="logout">退出登录</a></div>' +
        say(d.liveness && d.liveness.cur < d.liveness.total ? WUWA_LINES['ww-daily1'].text : WUWA_LINES['ww-daily2'].text)
    }
    function viewSign() {
      const s = st.sign || {}
      const gameOk = !!(st.daily && st.daily.hasSignIn) || !!s.game
      const info = st.signInfo
      let strip = ''
      if (info && Array.isArray(info.days) && info.days.length) {
        const todayIdx = Math.min(info.days.length - 1, gameOk ? Math.max(0, info.count - 1) : info.count)
        const startIdx = Math.max(0, Math.min(info.days.length - 7, todayIdx - 3))
        strip = '<div class="days">' + info.days.slice(startIdx, startIdx + 7).map((g, k) => {
          const i = startIdx + k
          const got = i < info.count
          return '<div class="day' + (got ? ' got' : '') + (i === todayIdx ? ' today' : '') + '" title="' + h(g.name + ' ×' + g.num) + '">' +
            (g.img ? '<img src="' + imgUrl(g.img) + '" alt="">' : '<i></i>') +
            '<span class="dk">' + (i === todayIdx ? '今天' : got ? '✓' : '第' + (i + 1) + '天') + '</span><br>×' + g.num + '</div>'
        }).join('') + '</div>'
      }
      const bbs = st.settings && st.settings.bbsSign ? ' · 库街区签到 ' + (s.bbs ? '✓' : '✗') : ''
      return '<div class="card"><div class="ct">签到<span>' + (info && info.count ? '本月已签 ' + info.count + ' 天' : '游戏签到奖励') + '</span></div>' + strip +
        '<div class="w-foot"><span>游戏签到 ' + (gameOk ? '✓' : '✗') + bbs + '</span>' +
        '<button class="btn" data-do="sign">' + (gameOk ? '重新签到' : '立即签到') + '</button></div></div>'
    }
    function viewCal() {
      if (!cal) return '<div class="empty">' + (msgs.cal ? h(msgs.cal) + '<br><button class="btn" data-do="cal-reload" style="margin-top:10px">重试</button>' : '正在读取活动日历…') + '</div>'
      const nowT = Date.now()
      const chars = cal.pools.char || []
      const weapons = cal.pools.weapon || []
      if (poolSel >= chars.length) poolSel = 0
      const sel = chars[poolSel]
      let html = ''
      if (chars.length) {
        const left = sel.end - nowT
        html += '<div class="card"><div class="ct">' + h(sel.title || '角色活动唤取') + '<span>' + md(sel.start) + ' – ' + md(sel.end) + ' ' + String(new Date(sel.end).getHours()).padStart(2, '0') + ':' + String(new Date(sel.end).getMinutes()).padStart(2, '0') + '</span></div>' +
          '<div class="banners" style="grid-template-columns:repeat(' + Math.min(3, chars.length) + ',1fr)">' + chars.slice(0, 3).map((p, i) =>
            '<div class="bn' + (i === poolSel ? ' sel' : '') + '" data-do="pool" data-i="' + i + '"><img src="' + imgUrl(p.five.img) + '" alt="" loading="lazy">' +
            '<div class="bn-n"><b>' + h(p.five.name) + '</b><span>' + h(p.pool) + '</span></div></div>').join('') + '</div>' +
          '<div class="up4"><span class="lab">四星 UP</span>' + sel.fours.map((f) => '<span class="ic"><img src="' + imgUrl(f.img) + '" alt="">' + h(f.name) + '</span>').join('') +
          '<span class="cd' + (left < 3 * 86400000 ? ' r' : '') + '">剩余 <b>' + fmtLeft(left) + '</b></span></div></div>'
      }
      if (weapons.length) {
        html += '<div class="card"><div class="ct">' + h(weapons[0].title || '武器活动唤取') + '<span>剩余 ' + fmtLeft(weapons[0].end - nowT) + '</span></div><div class="wpn">' +
          weapons.slice(0, 4).map((p) => '<span class="ic big" title="' + h(p.pool) + '"><img src="' + imgUrl(p.five.img) + '" alt="">' + h(p.five.name) + '</span>').join('') +
          (weapons[0].fours.length ? '<i class="w-sep"></i>' + weapons[0].fours.map((f) => '<span class="ic"><img src="' + imgUrl(f.img) + '" alt="">' + h(f.name) + '</span>').join('') : '') + '</div></div>'
      }
      const t0 = new Date(); t0.setHours(0, 0, 0, 0)
      const span = 21 * 86400000
      const start = t0.getTime()
      const rows = [...(cal.events || []), ...(cal.periods || [])].filter((x) => x.end > nowT && x.start < start + span)
        .sort((a, b) => (a.kind === 'period') - (b.kind === 'period') || a.end - b.end)
      const marks = [0, 3, 7, 10, 14, 17, 21].map((d) => '<span' + (d === 0 ? ' class="now"' : '') + '>' + md(start + d * 86400000) + '</span>').join('')
      const nowPct = ((nowT - start) / span) * 100
      html += '<div class="card"><div class="ct">版本活动<span>' + md(start) + ' – ' + md(start + span) + '</span></div><div class="gantt"><div class="axis">' + marks + '</div>' +
        rows.map((x) => {
          const l = Math.max(0, ((x.start - start) / span) * 100)
          const r = Math.min(100, ((x.end - start) / span) * 100)
          const started = x.start <= nowT
          const cls = started && x.end - nowT < 3 * 86400000 ? 'end' : started && x.kind !== 'period' ? 'p' : ''
          const txt = started ? '剩 ' + fmtLeft(x.end - nowT) : md(x.start) + ' 开启'
          return '<div class="g-row"' + (x.link ? ' data-do="link" data-link="' + h(x.link) + '"' : '') + ' title="' + h(x.title + '：' + md(x.start) + ' – ' + md(x.end)) + '"><span class="lbl">' + h(x.title) + '</span>' +
            '<div class="track"><div class="sg ' + cls + '" style="left:' + l.toFixed(1) + '%;width:' + Math.max(1.5, r - l).toFixed(1) + '%"></div>' +
            '<span class="gt" style="' + (l > 70 ? 'right:' + (100 - r).toFixed(1) + '%' : 'left:' + l.toFixed(1) + '%') + '">' + txt + '</span></div></div>'
        }).join('') +
        '<div class="nowline" style="left:calc(126px + (100% - 126px) * ' + (nowPct / 100).toFixed(4) + ')"></div></div>' +
        '<div class="w-foot"><span><span class="tag r">橙</span> 3 天内结束　<span class="tag">粉</span> 进行中　<span class="tag v">紫</span> 未开始 / 周期玩法</span><a class="btn ghost" data-do="cal-reload">刷新</a></div></div>'
      return html
    }
    function viewGacha() {
      const imp = '<div class="card"><div class="ct">导入<span>记录只保存在本机</span></div><div class="imp">' +
        '<button class="btn" data-do="g-log">从游戏日志自动读取</button><button class="btn ghost" data-do="g-dir">选择游戏目录</button>' +
        '<button class="btn ghost" data-do="g-linkrow">粘贴抽卡链接</button><button class="btn ghost" data-do="g-json">导入 JSON</button>' +
        (gacha && gacha.stats ? '<button class="btn ghost" data-do="g-export">导出 JSON</button>' : '') + '</div>' +
        '<div class="linkrow"><input class="w-in g-link" placeholder="粘贴包含 record_id 的唤取记录链接"><button class="btn" data-do="g-link">读取</button></div>' +
        msgLine('gacha') + '</div>'
      if (!gacha) return '<div class="empty">正在读取…</div>'
      if (!gacha.stats) {
        return '<div class="card"><div class="empty">还没有唤取记录。<br>先在游戏里打开一次「唤取 → 唤取记录」，再点下面的「从游戏日志自动读取」。</div></div>' + imp
      }
      const stats = gacha.stats
      const types = ['1', '2', '3', '4', '5', '6', '7'].filter((t) => t === '1' || t === '2' || t === '3' || t === '4' || (stats[t] && stats[t].total))
      if (!stats[gachaType]) gachaType = '1'
      const s = stats[gachaType]
      const hard = 80
      const golds = s.golds.length
        ? s.golds.map((g) => '<div class="gold" title="' + h(g.time) + '"><span class="av">' + h(String(g.name || '?').slice(0, 1)) + '</span>' + h(g.name) +
          '<span class="c ' + (g.pulls <= 50 ? 'lo' : g.pulls <= 70 ? 'mid' : 'hi') + '">' + g.pulls + '</span>' + (g.wai ? '<span class="wai">歪</span>' : '') + '</div>').join('')
        : '<span style="color:#9fb0cf">这个卡池还没有出过五星</span>'
      const third = gachaType === '1'
        ? '<div><small>不歪率</small><b>' + (s.upRate == null ? '—' : s.upRate + '<em>%</em>') + '</b></div>'
        : '<div><small>五星数</small><b>' + s.five + '<em>个</em></b></div>'
      return '<div class="seg">' + types.map((t) => '<button data-do="g-type" data-t="' + t + '" data-sel="' + (t === gachaType ? '1' : '0') + '">' + h(stats[t].name) + '</button>').join('') + '</div>' +
        '<div class="big3"><div><small>总抽数</small><b>' + s.total + '<em>抽</em></b></div><div><small>平均出金</small><b>' + (s.avg || '—') + (s.avg ? '<em>抽</em>' : '') + '</b></div>' + third + '</div>' +
        '<div class="card"><div class="ct">当前垫抽<span>' + (gachaType === '1' ? (s.guaranteed ? '下一个五星必是 UP' : '下一个五星有一半概率是 UP') : '记录截至 ' + h(String(s.last || '').slice(0, 16)) ) + '</span></div>' +
        '<div class="stat"><span>已垫</span><span>' + s.pity + ' / ' + hard + '</span></div>' +
        '<div class="pity"><i style="width:' + Math.min(100, (s.pity / hard) * 100).toFixed(1) + '%"></i><span class="soft"></span></div>' +
        '<div class="pity-l"><span style="left:0">0</span><span style="left:calc(81.25% - 40px)">65 起概率提升</span><span style="right:0">80</span></div></div>' +
        '<div class="card"><div class="ct">五星记录<span>绿 ≤ 50 · 粉 51–70 · 橙 &gt; 70</span></div><div class="golds">' + golds + '</div></div>' +
        imp + say(stats['1'].pity >= 50 ? WUWA_LINES['ww-gacha-pity'].text : WUWA_LINES['ww-gacha-import'].text)
    }
    function viewEcho() {
      const settings = (st && st.settings) || { weightTpl: 'atk', dmgType: 'skill' }
      const tpls = [['atk', '攻击输出'], ['hp', '生命输出'], ['def', '防御输出'], ['support', '辅助']]
      const dmgs = [['none', '不限'], ['basic', '普攻'], ['heavy', '重击'], ['skill', '共鸣技能'], ['ult', '共鸣解放']]
      const opts = '<div class="opts" style="margin:0 0 10px"><div><span>权重</span><span class="seg">' + tpls.map(([k, n]) => '<button data-do="e-tpl" data-k="' + k + '" data-sel="' + (settings.weightTpl === k ? '1' : '0') + '">' + n + '</button>').join('') + '</span></div>' +
        (settings.weightTpl === 'support' ? '' : '<div><span>伤害类型</span><span class="seg">' + dmgs.map(([k, n]) => '<button data-do="e-dmg" data-k="' + k + '" data-sel="' + (settings.dmgType === k ? '1' : '0') + '">' + n + '</button>').join('') + '</span></div>') + '</div>'
      const acct = st && st.account
      if (!acct || !acct.logged || acct.invalid) {
        return '<div class="card"><div class="empty">声骸评分要读取库街区的角色展示柜。<br>先在「今日」页登录库街区吧。<br><button class="btn" data-do="go-today" style="margin-top:10px">去登录</button></div></div>'
      }
      return opts + viewRoles() + msgLine('echo')
    }
    function viewRoles() {
      let inner = ''
      if (!roles) {
        inner = '<div class="w-foot" style="margin-top:0"><span>已登录库街区，可以直接读角色身上的声骸</span><button class="btn" data-do="r-load"' + (roleBusy ? ' disabled' : '') + '>' + (roleBusy ? '读取中…' : '读取我的角色') + '</button></div>'
      } else if (!roles.length) {
        inner = '<div class="empty">库街区的角色展示柜里没有角色</div>'
      } else {
        inner = '<div class="rgrid">' + roles.map((r) => '<div class="rc' + (r.star >= 5 ? ' s5' : '') + (r.id === roleSel ? ' sel' : '') + '" data-do="r-pick" data-id="' + h(r.id) + '" title="' + h(r.name + ' Lv.' + r.level + (r.chain ? ' · ' + r.chain + ' 链' : '')) + '">' +
          '<img src="' + imgUrl(r.icon) + '" alt="" loading="lazy"><span>' + h(r.name) + '</span></div>').join('') + '</div>'
        if (roleBusy && roleSel) inner += '<div class="empty" style="padding:10px">正在读取声骸…</div>'
        else if (roleEcho) {
          if (!roleEcho.echoes.length) inner += '<div class="empty" style="padding:10px">' + h(roleEcho.role.name) + ' 还没有装备声骸</div>'
          else {
            inner += '<div class="rlist">' + roleEcho.echoes.map((e, i) => '<div class="rrow' + (i === echoSel ? ' sel' : '') + (i === roleEcho.worst && roleEcho.echoes.length === 5 ? ' low' : '') + '" data-do="r-echo" data-i="' + i + '">' +
              '<img src="' + imgUrl(e.icon) + '" alt=""><div class="ri"><b>' + h(e.name) + ' <span style="display:inline;color:#9fb0cf">' + e.cost + 'C · ' + h(e.sonata) + '</span></b>' +
              '<span>' + e.subs.map((x) => h(String(x.key).replace('%', '')) + ' ' + x.value + (/%$|暴击|效率|加成/.test(x.key) ? '%' : '')).join(' · ') + '</span></div>' +
              '<div class="rs"><b>' + e.result.score + '</b><span>' + h(e.result.grade) + '</span></div></div>').join('') + '</div>' +
              viewEchoDetail(roleEcho.echoes[Math.min(echoSel, roleEcho.echoes.length - 1)]) +
              '<div class="w-foot"><span>' + h(roleEcho.role.name) + ' 整套 ' + roleEcho.total + ' 分' + (roleEcho.grade ? ' · ' + roleEcho.grade : '') +
              (roleEcho.echoes.length === 5 && roleEcho.worst >= 0 ? ' · 建议先换第 ' + (roleEcho.worst + 1) + ' 件' : '') + '</span></div>'
          }
        }
      }
      return '<div class="card" style="margin-bottom:10px"><div class="ct">我的角色<span>来自库街区角色展示柜' + (roles ? ' · <a data-do="r-load">刷新</a>' : '') + '</span></div>' + inner + '</div>'
    }
    const pctKey = (k) => /%$|暴击|效率|加成/.test(k)
    const keyName = (k) => String(k).replace('%', '')
    function viewEchoDetail(e) {
      if (!e) return ''
      const r = e.result || { score: 0, grade: '-', subs: [] }
      const main = e.main ? keyName(e.main.key) + ' ' + e.main.value + (pctKey(e.main.key) ? '%' : '') : '—'
      const fixed = e.fixed ? keyName(e.fixed.key) + ' ' + e.fixed.value + (pctKey(e.fixed.key) ? '%' : '') : ''
      const rows = e.subs.map((x, i) => {
        const rs = r.subs[i] || { ratio: 0, points: 0, weight: 0 }
        return '<div class="esub' + (rs.weight ? '' : ' dim') + '"><span>' + h(keyName(x.key)) + '</span><span>' + x.value + (pctKey(x.key) ? '%' : '') + '</span>' +
          '<div class="w-bar' + (/共鸣效率/.test(x.key) ? ' v' : '') + '"><i style="width:' + (rs.weight ? Math.round(rs.ratio * 100) : 0) + '%"></i></div><span class="pp">' + rs.points + '</span></div>'
      }).join('')
      return '<div class="echo"><div class="score"><div class="grade">' + h(r.grade) + '</div><div class="pts">' + r.score + '<small>单件评分</small></div></div>' +
        '<div class="detail"><div class="emain"><span>' + h(e.name) + ' · ' + e.cost + 'C</span><span style="margin-left:auto">' + h(main) + (fixed ? ' · ' + h(fixed) : '') + '</span></div>' + rows + '</div></div>'
    }
    async function loadRoles(force) {
      roleBusy = true; render()
      try {
        const r = await api('roles' + (force ? '?force=1' : ''))
        if (r && r.ok) { roles = r.list; if (roles.length && !roleSel) { roleBusy = false; loadRoleEcho(roles[0].id, true); return } }
        else { msgs.echo = (r && r.error) || '读取角色失败' }
      } catch { msgs.echo = '读取角色失败：网络错误' }
      roleBusy = false; render()
    }
    async function loadRoleEcho(id) {
      if (id !== roleSel) echoSel = 0
      roleSel = id; roleBusy = true; render()
      try {
        const r = await api('roles/echo', { id })
        if (r && r.ok) { roleEcho = r; msgs.echo = '' }
        else msgs.echo = (r && r.error) || '读取声骸失败'
      } catch { msgs.echo = '读取声骸失败：网络错误' }
      roleBusy = false; render()
    }
    // ---- 数据加载 ----
    async function loadCal(force) {
      try {
        const r = await api('calendar' + (force ? '?force=1' : ''))
        if (r && r.ok && r.data) { cal = r.data; msgs.cal = '' } else msgs.cal = (r && r.error) || '读取日历失败'
      } catch { msgs.cal = '读取日历失败：网络错误' }
      if (isOpen() && tab === 'cal') render()
    }
    async function loadGacha() {
      try {
        const r = await api('gacha')
        gacha = r && r.ok ? r : { stats: null }
      } catch { gacha = { stats: null } }
      if (isOpen() && tab === 'gacha') render()
    }
    function afterSay(r) {
      if (r && r.say && r.say.line) speak(r.say.line, r.say.meta)
    }
    async function runGacha(name, body, busyText) {
      msgs.gacha = busyText
      render()
      try {
        const r = await api(name, body || {})
        if (r && r.ok) {
          if (r.cancelled) { msgs.gacha = ''; render(); return }
          gacha = { ok: true, uid: r.uid, updatedAt: r.updatedAt, stats: r.stats }
          msgs.gacha = r.added != null ? '读取完成，新增 ' + r.added + ' 条记录' : '导入完成'
          afterSay(r)
        } else {
          msgs.gacha = (r && r.error) || '读取失败'
          if (r && r.cancelled) msgs.gacha = ''
        }
      } catch { msgs.gacha = '读取失败：网络错误'; speak('ww-net-fail') }
      render()
    }
    async function doSign() {
      msgs.today = '正在签到…'
      render()
      try {
        const r = await api('sign', {})
        msgs.today = r && r.ok ? '签到完成' : (r && r.error) || '签到失败'
        if (r && !r.ok) speak('ww-sign-fail', msgs.today)
      } catch { msgs.today = '签到失败：网络错误' }
      await refreshState(false)
      render()
    }
    body.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && ev.target.classList.contains('g-link')) body.querySelector('[data-do="g-link"]').click()
    })
    body.addEventListener('click', async (ev) => {
      const t = ev.target.closest('[data-do]')
      if (!t) return
      const act = t.dataset.do
      if (act === 'login') openLogin()
      else if (act === 'reload') { msgs.today = ''; await refreshState(true); render() }
      else if (act === 'sign') doSign()
      else if (act === 'logout') {
        if (!window.confirm('退出库街区登录？本机保存的 token 会被删除。')) return
        try { await api('logout', {}) } catch {}
        msgs.today = ''
        await refreshState(false)
        render()
      }
      else if (act === 'pool') { poolSel = Number(t.dataset.i) || 0; render() }
      else if (act === 'link') { try { window.open(t.dataset.link, '_blank', 'noopener') } catch {} }
      else if (act === 'cal-reload') { msgs.cal = ''; cal = null; render(); loadCal(true) }
      else if (act === 'g-type') { gachaType = t.dataset.t; render() }
      else if (act === 'g-log') runGacha('gacha/log', {}, '正在读取游戏日志里的唤取链接…')
      else if (act === 'g-dir') runGacha('gacha/pickdir', {}, '请在弹出的窗口里选择鸣潮的安装目录…')
      else if (act === 'g-linkrow') { const r = body.querySelector('.linkrow'); if (r) { r.classList.toggle('on'); const i = r.querySelector('input'); if (i) i.focus() } }
      else if (act === 'g-link') {
        const v = (body.querySelector('.g-link') || {}).value || ''
        if (v.trim()) runGacha('gacha/link', { link: v.trim() }, '正在读取唤取记录…')
      }
      else if (act === 'g-json') jsonIn.click()
      else if (act === 'g-export') {
        try {
          const r = await api('gacha/export', {})
          if (!r || !r.ok) throw new Error((r && r.error) || '导出失败')
          const blob = new Blob([JSON.stringify(r.data, null, 2)], { type: 'application/json' })
          const a = document.createElement('a')
          a.href = URL.createObjectURL(blob)
          a.download = 'wuwa-gacha-' + (r.data.info.uid || 'export') + '.json'
          document.body.appendChild(a); a.click(); a.remove()
          setTimeout(() => URL.revokeObjectURL(a.href), 4000)
        } catch (err) { msgs.gacha = (err && err.message) || '导出失败'; render() }
      }
      else if (act === 'r-load') loadRoles(true)
      else if (act === 'r-pick') loadRoleEcho(t.dataset.id)
      else if (act === 'r-echo') { echoSel = Number(t.dataset.i) || 0; render() }
      else if (act === 'e-tpl' || act === 'e-dmg') {
        await saveSetting(act === 'e-tpl' ? { weightTpl: t.dataset.k } : { dmgType: t.dataset.k })
        if (roleSel) loadRoleEcho(roleSel, true)
      }
      else if (act === 'go-today') switchTab('today')
    })
    jsonIn.addEventListener('change', async () => {
      const f = jsonIn.files && jsonIn.files[0]
      jsonIn.value = ''
      if (!f) return
      try {
        const data = JSON.parse(await f.text())
        runGacha('gacha/import', { data }, '正在导入…')
      } catch { msgs.gacha = '导入失败：不是有效的 JSON 文件'; render() }
    })
    refreshState(false)
    setInterval(() => refreshState(false), 30000)
    return { open, close, isOpen, openLogin, saveSetting, refresh: () => refreshState(true), state: () => st }
  }


  function createWidget() {
    const host = document.createElement('div')
    host.id = 'dn-widget-host'
    host.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;z-index:2147482800'
    document.body.appendChild(host)
    const shadow = host.attachShadow({ mode: 'open' })
    const style = document.createElement('style')
    style.textContent = WIDGET_CSS + GALLERY_CSS + TETRIS_CSS + WUWA_CSS + GALGAME_CSS + NATIVE_GALGAME_CSS
    shadow.appendChild(style)
    const wrap = document.createElement('div')
    wrap.className = 'wrap'
    wrap.innerHTML = [
      '<div class="bubble"><img class="avatar" alt="达妮娅" src="' + BASE + '/asset/icon.png"><div class="bcontent"><div class="text"></div><div class="meta"></div><div class="bact"></div></div><i class="tail"></i></div>',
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
      '<div class="grp" data-grp="鸣潮">鸣潮<span class="gchev">▾</span></div>',
      '<div class="wwmini" title="打开鸣潮助手"><div class="tip">正在读取…</div></div>',
      '<button class="row" data-act="wuwa"><span>鸣潮助手</span><span class="val">›</span></button>',
      '<button class="row" data-wk="autoSign"><span>开机自动签到</span><span class="val sw"></span></button>',
      '<button class="row" data-wk="staminaRemind"><span>体力提醒</span><span class="val sw"></span></button>',
      '<div class="row" style="cursor:default"><span>提醒阈值</span><span class="seg wwth"><button data-wth="200">200</button><button data-wth="220">220</button><button data-wth="240">回满</button></span></div>',
      '<button class="row" data-wk="eventRemind"><span>活动 / 卡池到期提醒</span><span class="val sw"></span></button>',
      '<button class="row" data-act="wwacct"><span>账号与登录</span><span class="val wwacct">未登录 ›</span></button>',
      '<div class="grp" data-grp="功能">功能<span class="gchev">▾</span></div>',
      '<button class="row" data-k="focus"><span>专注模式</span><span class="val sw"></span></button>',
      '<button class="row" data-act="music"><span>音乐播放器</span><span class="val">♪</span></button>',
      '<button class="row" data-act="chat"><span>闲聊</span><span class="val">◌</span></button>',
      '<button class="row" data-act="verifypage"><span>模型鉴别</span><span class="val qvval">◈</span></button>',
      '<div class="grp" data-grp="悬浮球设置">悬浮球设置<span class="gchev">▾</span></div>',
      '<button class="row" data-act="reset"><span>重置位置</span><span class="val">↺</span></button>',
      '<button class="row" data-act="collapse"><span>收起为悬浮球</span><span class="val">◍</span></button>',
      '<button class="row" data-act="orbreset"><span>重启悬浮球</span><span class="val">◉</span></button>',
      '<button class="row" data-act="hotkey"><span>快捷键</span><span class="val hk">Alt+Shift+D</span></button>',
      '<div class="grp" data-grp="系统">系统<span class="gchev">▾</span></div>',
      '<button class="row" data-act="tetris"><span>拉海洛方块</span><span class="val">▦</span></button>',
      '<button class="row" data-act="galgame"><span>达妮娅 Galgame</span><span class="val">▣</span></button>',
      '<button class="row" data-act="galgame-native"><span>达妮娅 Galgame（自家版）</span><span class="val">▣</span></button>',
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

    let searchSeq = 0
    async function doSearch() {
      const q = String(mq.value || '').trim()
      const seq = ++searchSeq
      if (!q) {
        // 空输入回车：清空之前的搜索结果（并停掉结果里的试听）
        if (previewBvid) stopPreview()
        mq.value = ''
        mResults.innerHTML = ''
        delete mResults.dataset.loaded
        return
      }
      mResults.innerHTML = '<div class="mempty">正在 B 站搜索…</div>'
      try {
        const res = await fetch(BASE + '/api/music/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ query: q }),
        })
        const json = await res.json()
        if (seq !== searchSeq) return
        if (!json.ok) throw new Error(json.error || '搜索失败')
        renderSearchResults(json.results)
      } catch (err) {
        if (seq !== searchSeq) return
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

    function say(text, meta, ms, actions) {
      if (!prefs.bubble) return
      const bubbleAct = bubble.querySelector('.bact')
      bubbleText.textContent = text
      bubbleMeta.textContent = meta || ''
      bubbleMeta.style.display = meta ? '' : 'none'
      // [本地修改] 鸣潮提醒可以在气泡里带操作按钮
      if (bubbleAct) {
        bubbleAct.textContent = ''
        bubbleAct.classList.toggle('on', !!(actions && actions.length))
        for (const a of actions || []) {
          const b = document.createElement('button')
          b.textContent = a.label
          b.addEventListener('click', (e) => { e.stopPropagation(); bubble.classList.remove('on'); try { a.run() } catch {} })
          bubbleAct.appendChild(b)
        }
      }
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
    // [本地修改] 鸣潮助手
    const wuwa = createWuwa(shadow, {
      say, setSprite, inFocus,
      miniEl: menu.querySelector('.wwmini'),
      acctVal: menu.querySelector('.wwacct'),
      toggleRows: Array.from(menu.querySelectorAll('[data-wk]')),
      thresholdBtns: Array.from(menu.querySelectorAll('.wwth button')),
      orbEl: orb,
      stageEl: stage,
    })
    const openWuwa = (t) => { openMenu(false); wuwa.open(t) }
    const verifyPanel = createVerify(shadow)
    const qvRow = menu.querySelector('[data-act="verifypage"]')
    if (qvRow) qvRow.addEventListener('click', () => { openMenu(false); verifyPanel.open() })
    menu.querySelector('.wwmini').addEventListener('click', () => openWuwa('today'))
    menu.querySelector('[data-act="wuwa"]').addEventListener('click', () => openWuwa())
    menu.querySelector('[data-act="wwacct"]').addEventListener('click', () => openWuwa('today'))
    for (const row of menu.querySelectorAll('[data-wk]')) {
      row.addEventListener('click', () => {
        const s = wuwa.state()
        const cur = !!(s && s.settings && s.settings[row.dataset.wk])
        row.dataset.on = cur ? '0' : '1'
        wuwa.saveSetting({ [row.dataset.wk]: !cur })
      })
    }
    for (const b of menu.querySelectorAll('.wwth button')) b.addEventListener('click', () => wuwa.saveSetting({ threshold: Number(b.dataset.wth) }))
    const tetrisRow = menu.querySelector('[data-act="tetris"]')
    if (tetrisRow) tetrisRow.addEventListener('click', () => { openMenu(false); tetris.open() })
    // [本地修改] 达妮娅 Galgame（AnimaVN）弹窗
    const galgame = createGalgame(shadow, {
      onEvent: (type) => {
        if (type === 'open') setSprite('greet', 0)
        else if (type === 'close') setSprite('idle', 0)
      },
    })
    const galgameRow = menu.querySelector('[data-act="galgame"]')
    if (galgameRow) galgameRow.addEventListener('click', () => { openMenu(false); nativeGalgame.close(); galgame.open() })

    // [本地修改] 达妮娅 Galgame（自家版）弹窗
    const nativeGalgame = createGalgameNative(shadow, {
      onEvent: (type) => {
        if (type === 'open') setSprite('greet', 0)
        else if (type === 'close') setSprite('idle', 0)
      },
    })
    const nativeGalgameRow = menu.querySelector('[data-act="galgame-native"]')
    if (nativeGalgameRow) nativeGalgameRow.addEventListener('click', () => { openMenu(false); galgame.close(); nativeGalgame.open() })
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
