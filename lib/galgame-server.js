// [本地修改] 达妮娅 Galgame 后端：对话、模型（DSH llm + 自定义 Key API）、连接与 JSON 存储
//
// 不依赖 AnimaVN 运行时。数据在 ~/.dsh/dania-galgame/：
//   settings.json      模型来源、温度、maxTokens
//   connections.json   自定义连接（OpenAI 兼容 / Anthropic），apiKey 只留在本机
//   chats/current.json 当前对话（messages + 画面状态）
//
// 路由前缀 /dsh-dania/api/galgame-native（index.js 用 prefix 注册一次；与 AnimaVN 的 /api/galgame 并存）。
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { inflateSync, inflateRawSync } from 'node:zlib'
import { buildFormatInstructions, GALGAME_LIMITS } from './galgame.js'
import { createLibrary } from './galgame-library.js'
import { assemblePrompt, DEFAULT_PRESET, normalizePreset } from './galgame-prompt.js'

export const GALGAME_MOUNT = '/dsh-dania/api/galgame-native'

const DEFAULT_SETTINGS = {
  source: 'dsh', // 'dsh' | 'custom'
  connectionId: '',
  temperature: 0.9,
  maxTokens: GALGAME_LIMITS.maxTokens,
  textSpeed: 24,      // 打字机 ms/字；0 = 瞬间
  autoDelay: 1.6,     // 自动播放每句间隔（秒）
  boxOpacity: 0.86,   // 对话框不透明度
  fontSize: 15,       // 台词字号
  bgmVolume: 0.35,    // BGM 音量（0~1）
  voiceEnabled: true, // 逐句语音（GPT-SoVITS）
  voiceVolume: 1,     // 语音音量
  voiceSpeed: 1,      // 语速（speed_factor）
  maxContext: 16384,  // 上下文预算（估算 token）
  currentPreset: 'default', // 预设（prompts + 块顺序）
  boxSkin: 'glass-dark', // 对话框皮肤：classic / glass-dark / glass-light
  textFont: 'sans',   // 台词字体：serif / sans / round / kai
  duckMusic: true,    // 语音播放时压低 BGM
  decisionSource: 'off', // Decision 标注：off / dsh / custom
  decisionConnectionId: '', // custom 时用哪条连接
}

function clampNumber(value, min, max, fallback) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = file + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8')
  fs.renameSync(tmp, file)
}

function timeoutSignal(signal, ms) {
  const timeout = AbortSignal.timeout(ms)
  try {
    return signal ? AbortSignal.any([signal, timeout]) : timeout
  } catch {
    return timeout
  }
}

export function createGalgame({ dshHome, getLlm, getModel = () => ({ provider: '', model: '' }), readBody, log = () => {} }) {
  const dir = path.join(dshHome, 'dania-galgame')
  const settingsFile = path.join(dir, 'settings.json')
  const connectionsFile = path.join(dir, 'connections.json')
  const chatFile = path.join(dir, 'chats', 'current.json')
  const library = createLibrary({ galgameDir: dir })

  // ── 角色卡与提示词 ──────────────────────────────────────────────────────
  const MIME = {
    '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
    '.gif': 'image/gif', '.svg': 'image/svg+xml', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg',
    '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.mp4': 'video/mp4', '.webm': 'video/webm',
  }

  /** 酒馆卡里的 {{char}} / {{user}} / <START> 换掉；<sprite:…> 之类的旧标签让前端兼容解析。 */
  function macroReplace(text, card) {
    return String(text || '')
      .replace(/<START>/g, '')
      .replace(/\{\{user\}\}/gi, '漂泊者同学')
      .replace(/\{\{char\}\}/gi, card?.name || '角色')
  }

  function cardBasePrompt(card) {
    if (!card) return ''
    // 内置达妮娅用我们自己的完整人设；其余卡用酒馆卡字段拼
    if (card.id === 'dania') return String(card.systemPrompt || '')
    const parts = []
    if (card.systemPrompt) parts.push(macroReplace(card.systemPrompt, card))
    parts.push('你是「' + card.name + '」。')
    if (card.description) parts.push('# 角色设定\n' + macroReplace(card.description, card))
    if (card.personality) parts.push('# 性格\n' + macroReplace(card.personality, card))
    if (card.scenario) parts.push('# 场景\n' + macroReplace(card.scenario, card))
    if (card.mesExample) parts.push('# 示例对话\n' + macroReplace(card.mesExample, card))
    return parts.join('\n\n')
  }

  function buildSystemPrompt(card) {
    const format = buildFormatInstructions({
      sprites: (card?.sprites || []).map((s) => s.label).filter(Boolean),
      scenes: (card?.scenes || []).map((s) => s.label).filter(Boolean),
      musics: (card?.bgms || []).map((s) => s.label).filter(Boolean),
    })
    return (cardBasePrompt(card) || '你是一个视觉小说角色。') + '\n\n' + format +
      '\n\n用简体中文回答。只写角色说出口的话，不写动作、不写旁白。'
  }

  // ── 用户角色卡（导入 / 编辑，存 cards/<id>.json，覆盖同名素材卡）────────
  const userCardsDir = path.join(dir, 'cards')

  function cardStr(value, max = 60000) {
    return typeof value === 'string' ? value.slice(0, max) : ''
  }
  function normalizeCard(input, base) {
    const src = input && typeof input === 'object' ? input : {}
    const prev = base && typeof base === 'object' ? base : {}
    const pick = (key) => (typeof src[key] === 'string' ? src[key] : (typeof prev[key] === 'string' ? prev[key] : ''))
    const list = (key) => (Array.isArray(src[key]) ? src[key] : (Array.isArray(prev[key]) ? prev[key] : []))
    const id = String(src.id || prev.id || ('user-' + randomUUID().slice(0, 8))).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 60)
    return {
      id,
      source: src.source || prev.source || 'user',
      folder: src.folder || prev.folder || '',
      name: cardStr(src.name ?? prev.name, 120),
      creator: cardStr(src.creator ?? prev.creator, 120),
      version: cardStr(src.version ?? prev.version, 120),
      tags: list('tags').map((t) => String(t).slice(0, 60)),
      creatorNotes: cardStr(src.creatorNotes ?? prev.creatorNotes, 20000),
      description: cardStr(src.description ?? prev.description, 60000),
      personality: cardStr(src.personality ?? prev.personality, 20000),
      scenario: cardStr(src.scenario ?? prev.scenario, 20000),
      firstMes: cardStr(src.firstMes ?? prev.firstMes, 60000),
      alternateGreetings: list('alternateGreetings').map((t) => String(t).slice(0, 60000)),
      mesExample: cardStr(src.mesExample ?? prev.mesExample, 60000),
      systemPrompt: cardStr(src.systemPrompt ?? prev.systemPrompt, 60000),
      postHistoryInstructions: cardStr(src.postHistoryInstructions ?? prev.postHistoryInstructions, 20000),
      characterBook: src.characterBook !== undefined ? src.characterBook : (prev.characterBook || null),
      extensions: src.extensions && typeof src.extensions === 'object' ? src.extensions : (prev.extensions || {}),
      avatarUrl: cardStr(src.avatarUrl ?? prev.avatarUrl, 2000),
      sprites: list('sprites'),
      scenes: list('scenes'),
      bgms: list('bgms'),
      defaultScene: cardStr(src.defaultScene ?? prev.defaultScene, 200),
      defaultMusic: cardStr(src.defaultMusic ?? prev.defaultMusic, 200),
      edited: src.edited === true || prev.edited === true,
    }
  }
  function loadUserCards() {
    let names = []
    try { names = fs.readdirSync(userCardsDir) } catch { return [] }
    const out = []
    for (const name of names) {
      if (!name.endsWith('.json')) continue
      const raw = readJson(path.join(userCardsDir, name), null)
      if (raw && typeof raw === 'object') out.push(normalizeCard(raw, null))
    }
    return out
  }
  function saveUserCard(input, base) {
    const card = normalizeCard(input, base)
    if (!card.id) throw new Error('角色卡 id 无效')
    writeJson(path.join(userCardsDir, card.id + '.json'), card)
    return card
  }
  function deleteUserCard(id) {
    const clean = String(id || '').replace(/[^a-zA-Z0-9_-]/g, '')
    if (!clean) return false
    try { fs.unlinkSync(path.join(userCardsDir, clean + '.json')); return true } catch { return false }
  }
  function allCards() {
    const base = library.cards()
    const user = loadUserCards()
    const overrides = new Map(user.map((c) => [c.id, c]))
    const out = base.map((c) => overrides.get(c.id) || c)
    for (const c of user) if (!out.some((x) => x.id === c.id)) out.push(c)
    return out
  }
  function resolveCard(id) {
    const list = allCards()
    return list.find((c) => c.id === id) || list.find((c) => c.id === 'dania') || list[0] || null
  }

  // ── Decision 标注：一条回复 → 每句的说话人 / 表情 / 场景 / 音乐 ─────────
  /** 与前端 parseReply 的切行规则保持一致（去标签、去空行、去首尾「」）。 */
  function replyPlainLines(text) {
    const out = []
    for (const rawLine of String(text || '').split(/\r?\n/)) {
      let line = rawLine
        .replace(/<sprite\s*[:：]\s*([^>]+)>/g, '[表情:$1]')
        .replace(/<bg\s*[:：]\s*([^>]+)>/g, '[场景:$1]')
        .replace(/<bgm\s*[:：]\s*([^>]+)>/g, '[音乐:$1]')
        .replace(/<我\s*>/g, '')
      line = line.replace(/[\[【]\s*(表情|场景|音乐|特效)\s*[:：]\s*([^\]】]+?)\s*[\]】]/g, '').trim()
      if (!line) continue
      out.push(line.replace(/^[「『]([\s\S]*)[」』]$/, '$1'))
    }
    return out
  }
  function parseDecisionJson(raw) {
    const text = String(raw || '').trim().replace(/^```[a-zA-Z]*\s*\n?/, '').replace(/\n?```$/, '')
    let obj = null
    try { obj = JSON.parse(text) } catch {
      const start = text.indexOf('{')
      const end = text.lastIndexOf('}')
      if (start >= 0 && end > start) { try { obj = JSON.parse(text.slice(start, end + 1)) } catch {} }
    }
    const arr = Array.isArray(obj?.lines) ? obj.lines : (Array.isArray(obj) ? obj : [])
    return arr.filter((a) => a && typeof a === 'object').slice(0, 80)
  }
  async function maybeAnnotate(card, reply, historyMessages, settings) {
    if (settings.decisionSource !== 'dsh' && settings.decisionSource !== 'custom') return null
    const lines = replyPlainLines(reply)
    if (!lines.length) return null
    const sprites = (card.sprites || []).map((s) => s.label).filter(Boolean)
    const scenes = (card.scenes || []).map((s) => s.label).filter(Boolean)
    const musics = [...(card.bgms || []).map((s) => s.label).filter(Boolean), '安静']
    if (!sprites.length && !scenes.length && !musics.length) return null
    let route = null
    try {
      route = settings.decisionSource === 'custom'
        ? resolveRoute({ ...settings, source: 'custom', connectionId: settings.decisionConnectionId })
        : resolveRoute({ ...settings, source: 'dsh' })
    } catch { return null }
    const ctxLines = (historyMessages || []).slice(-6)
      .map((m) => (m.role === 'user' ? '漂泊者同学' : card.name) + '：' + String(m.content || '').replace(/\s+/g, ' ').slice(0, 300))
      .join('\n')
    const system = [
      '你是视觉小说导播，负责给角色回复逐句标注演出。你只输出 JSON，不要解释。',
      '角色：' + card.name,
      '候选表情（只能从这些里选）：' + sprites.join('、'),
      '候选场景（只有需要换场景时才填，否则 null）：' + scenes.join('、'),
      '候选音乐（只有需要换音乐时才填，否则 null；安静=停止音乐）：' + musics.join('、'),
      '每句都要给 speaker（char=角色、user=玩家、narration=旁白）和 emotion；scene/music 不要每句都填，只在真的变化时填。台词里可能有 [表情:…] 标签，你可以忽略它、凭内容判断。',
      '只输出这种 JSON：{"lines":[{"i":1,"speaker":"char","emotion":"微笑","scene":null,"music":null}]}',
    ].join('\n')
    const user = '最近对话（旧→新）：\n' + (ctxLines || '（无）') + '\n\n需要标注的台词（共 ' + lines.length + ' 句，i 从 1 开始）：\n' +
      lines.map((l, i) => (i + 1) + ': ' + l.slice(0, 400)).join('\n')
    try {
      const raw = await callModel(route, { ...settings, temperature: 0.25, maxTokens: 900 }, [{ role: 'user', content: user }], undefined, system)
      const parsed = parseDecisionJson(raw)
      if (!parsed.length) return null
      return parsed.map((a) => ({
        i: Math.round(Number(a.i) || 0),
        speaker: a.speaker === 'user' || a.speaker === 'narration' ? a.speaker : 'char',
        emotion: sprites.includes(a.emotion) ? a.emotion : '',
        scene: scenes.includes(a.scene) ? a.scene : '',
        music: a.music === '安静' ? '安静' : (musics.includes(a.music) ? a.music : ''),
      }))
    } catch { return null }
  }

  // ── 酒馆卡导入（PNG 的 chara/ccv3 或 JSON）─────────────────────────────
  function decodePngCard(buffer) {
    if (!Buffer.isBuffer(buffer) || buffer.length < 24 || buffer.readUInt32BE(0) !== 0x89504e47) return null
    let off = 8
    let found = null
    while (off + 12 <= buffer.length) {
      const len = buffer.readUInt32BE(off)
      const type = buffer.toString('latin1', off + 4, off + 8)
      const data = buffer.subarray(off + 8, Math.min(buffer.length, off + 8 + len))
      off += 12 + len
      if (type === 'tEXt') {
        const z = data.indexOf(0)
        if (z < 0) continue
        const keyword = data.toString('latin1', 0, z)
        if (keyword !== 'chara' && keyword !== 'ccv3') continue
        try {
          const parsed = JSON.parse(Buffer.from(data.toString('utf8', z + 1), 'base64').toString('utf8'))
          found = parsed
          if (keyword === 'chara') break
        } catch {}
      } else if (type === 'iTXt') {
        const z = data.indexOf(0)
        if (z < 0) continue
        const keyword = data.toString('latin1', 0, z)
        if (keyword !== 'chara' && keyword !== 'ccv3') continue
        let p = z + 1
        const compFlag = data[p]
        p += 2
        const langEnd = data.indexOf(0, p)
        if (langEnd < 0) continue
        p = langEnd + 1
        const transEnd = data.indexOf(0, p)
        if (transEnd < 0) continue
        p = transEnd + 1
        let textBuf = data.subarray(p)
        try { if (compFlag === 1) textBuf = inflateSync(textBuf) } catch { continue }
        try {
          found = JSON.parse(textBuf.toString('utf8'))
          if (keyword === 'chara') break
        } catch {}
      } else if (type === 'IEND') break
    }
    return found
  }
  function tavernToCard(raw) {
    const d = raw && typeof raw.data === 'object' && raw.data ? raw.data : raw
    if (!d || typeof d !== 'object') throw new Error('不是有效的酒馆角色卡')
    if (typeof d.firstMes === 'string') {
      // 我们自己导出的 JSON：换新 id 当新卡导入
      const card = normalizeCard({ ...d, id: 'user-' + randomUUID().slice(0, 8), source: 'user' })
      return saveUserCard(card, null)
    }
    const defaults = resolveCard('dania')
    const card = normalizeCard({
      id: 'user-' + randomUUID().slice(0, 8),
      source: 'user',
      name: cardStr(d.name, 120) || '未命名角色',
      creator: cardStr(d.creator, 120),
      version: cardStr(d.character_version, 120),
      tags: Array.isArray(d.tags) ? d.tags.map(String) : [],
      creatorNotes: cardStr(d.creator_notes, 20000),
      description: cardStr(d.description),
      personality: cardStr(d.personality, 20000),
      scenario: cardStr(d.scenario, 20000),
      firstMes: cardStr(d.first_mes),
      alternateGreetings: Array.isArray(d.alternate_greetings) ? d.alternate_greetings.map(String) : [],
      mesExample: cardStr(d.mes_example),
      systemPrompt: cardStr(d.system_prompt),
      postHistoryInstructions: cardStr(d.post_history_instructions, 20000),
      characterBook: d.character_book || null,
      extensions: d.extensions && typeof d.extensions === 'object' ? d.extensions : {},
      sprites: [],
      scenes: (defaults?.scenes || []).filter((s) => s.pack !== 'dania-cg'),
      bgms: defaults?.bgms || [],
      defaultScene: '',
      defaultMusic: (defaults?.bgms && defaults.bgms[0] && defaults.bgms[0].label) || '',
      avatarUrl: '',
    }, null)
    return saveUserCard(card, null)
  }

  // ── settings ────────────────────────────────────────────────────────────
  function loadSettings() {
    const raw = readJson(settingsFile, {}) || {}
    return {
      source: raw.source === 'custom' ? 'custom' : 'dsh',
      connectionId: typeof raw.connectionId === 'string' ? raw.connectionId : '',
      temperature: clampNumber(raw.temperature, 0, 1.5, DEFAULT_SETTINGS.temperature),
      maxTokens: Math.round(clampNumber(raw.maxTokens, 64, 4096, DEFAULT_SETTINGS.maxTokens)),
      textSpeed: Math.round(clampNumber(raw.textSpeed, 0, 120, DEFAULT_SETTINGS.textSpeed)),
      autoDelay: clampNumber(raw.autoDelay, 0.2, 10, DEFAULT_SETTINGS.autoDelay),
      boxOpacity: clampNumber(raw.boxOpacity, 0.2, 1, DEFAULT_SETTINGS.boxOpacity),
      fontSize: Math.round(clampNumber(raw.fontSize, 12, 22, DEFAULT_SETTINGS.fontSize)),
      bgmVolume: clampNumber(raw.bgmVolume, 0, 1, DEFAULT_SETTINGS.bgmVolume),
      voiceEnabled: raw.voiceEnabled !== false,
      voiceVolume: clampNumber(raw.voiceVolume, 0, 1, DEFAULT_SETTINGS.voiceVolume),
      voiceSpeed: clampNumber(raw.voiceSpeed, 0.5, 2, DEFAULT_SETTINGS.voiceSpeed),
      maxContext: Math.round(clampNumber(raw.maxContext, 1024, 200000, DEFAULT_SETTINGS.maxContext)),
      currentPreset: typeof raw.currentPreset === 'string' && raw.currentPreset ? raw.currentPreset.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'default' : 'default',
      boxSkin: ['classic', 'glass-dark', 'glass-light'].includes(raw.boxSkin) ? raw.boxSkin : DEFAULT_SETTINGS.boxSkin,
      textFont: ['serif', 'sans', 'round', 'kai'].includes(raw.textFont) ? raw.textFont : DEFAULT_SETTINGS.textFont,
      duckMusic: raw.duckMusic !== false,
      decisionSource: ['off', 'dsh', 'custom'].includes(raw.decisionSource) ? raw.decisionSource : DEFAULT_SETTINGS.decisionSource,
      decisionConnectionId: typeof raw.decisionConnectionId === 'string' ? raw.decisionConnectionId : '',
    }
  }
  function saveSettings(input) {
    const current = loadSettings()
    const next = {
      source: input?.source === 'custom' ? 'custom' : (input?.source === 'dsh' ? 'dsh' : current.source),
      connectionId: typeof input?.connectionId === 'string' ? input.connectionId.trim().slice(0, 80) : current.connectionId,
      temperature: clampNumber(input?.temperature, 0, 1.5, current.temperature),
      maxTokens: Math.round(clampNumber(input?.maxTokens, 64, 4096, current.maxTokens)),
      textSpeed: Math.round(clampNumber(input?.textSpeed, 0, 120, current.textSpeed)),
      autoDelay: clampNumber(input?.autoDelay, 0.2, 10, current.autoDelay),
      boxOpacity: clampNumber(input?.boxOpacity, 0.2, 1, current.boxOpacity),
      fontSize: Math.round(clampNumber(input?.fontSize, 12, 22, current.fontSize)),
      bgmVolume: clampNumber(input?.bgmVolume, 0, 1, current.bgmVolume),
      voiceEnabled: typeof input?.voiceEnabled === 'boolean' ? input.voiceEnabled : current.voiceEnabled,
      voiceVolume: clampNumber(input?.voiceVolume, 0, 1, current.voiceVolume),
      voiceSpeed: clampNumber(input?.voiceSpeed, 0.5, 2, current.voiceSpeed),
      maxContext: Math.round(clampNumber(input?.maxContext, 1024, 200000, current.maxContext)),
      currentPreset: typeof input?.currentPreset === 'string' && input.currentPreset ? input.currentPreset.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || current.currentPreset : current.currentPreset,
      boxSkin: ['classic', 'glass-dark', 'glass-light'].includes(input?.boxSkin) ? input.boxSkin : current.boxSkin,
      textFont: ['serif', 'sans', 'round', 'kai'].includes(input?.textFont) ? input.textFont : current.textFont,
      duckMusic: typeof input?.duckMusic === 'boolean' ? input.duckMusic : current.duckMusic,
      decisionSource: ['off', 'dsh', 'custom'].includes(input?.decisionSource) ? input.decisionSource : current.decisionSource,
      decisionConnectionId: typeof input?.decisionConnectionId === 'string' ? input.decisionConnectionId.trim().slice(0, 80) : current.decisionConnectionId,
    }
    writeJson(settingsFile, next)
    return next
  }

  // ── 预设（Chat Completion 风格的块顺序；默认预设存 presets/default.json）──
  const presetsDir = path.join(dir, 'presets')
  function presetIdOf(id) {
    return String(id || 'default').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'default'
  }
  function presetPath(id) { return path.join(presetsDir, presetIdOf(id) + '.json') }
  function ensureDefaultPreset() {
    const file = presetPath('default')
    if (fs.existsSync(file)) return
    try { fs.mkdirSync(presetsDir, { recursive: true }); writeJson(file, normalizePreset(DEFAULT_PRESET)) } catch {}
  }
  function listPresets() {
    ensureDefaultPreset()
    let names = []
    try { names = fs.readdirSync(presetsDir).filter((n) => n.endsWith('.json')) } catch { names = [] }
    const out = []
    for (const name of names) {
      const id = name.slice(0, -5)
      const raw = readJson(path.join(presetsDir, name), null)
      if (!raw) continue
      const p = normalizePreset(raw)
      out.push({ id, name: p.name, blocks: p.prompt_order[0].order.length })
    }
    if (!out.some((p) => p.id === 'default')) out.unshift({ id: 'default', name: '默认预设', blocks: 1 })
    out.sort((a, b) => (a.id === 'default' ? -1 : 0) - (b.id === 'default' ? -1 : 0) || a.name.localeCompare(b.name))
    return out
  }
  function readPreset(id) {
    ensureDefaultPreset()
    const raw = readJson(presetPath(id), null)
    return raw ? normalizePreset(raw) : normalizePreset(DEFAULT_PRESET)
  }
  function writePreset(id, raw) {
    const preset = normalizePreset(raw)
    writeJson(presetPath(id), preset)
    return preset
  }
  function currentPreset(settings = loadSettings()) {
    return readPreset(settings.currentPreset || 'default')
  }

  // ── connections（apiKey 只在 host 侧）────────────────────────────────────
  function loadConnections() {
    const raw = readJson(connectionsFile, { connections: [] })
    const list = Array.isArray(raw?.connections) ? raw.connections : []
    return list
      .filter((c) => c && typeof c === 'object' && c.id && (c.apiType === 'openai_compatible' || c.apiType === 'anthropic'))
      .map((c) => ({
        id: String(c.id),
        name: String(c.name || '').slice(0, 80),
        apiType: c.apiType,
        baseUrl: String(c.baseUrl || '').slice(0, 500),
        apiKey: String(c.apiKey || ''),
        model: String(c.model || '').slice(0, 160),
      }))
  }
  function saveConnections(list) {
    writeJson(connectionsFile, { connections: list })
  }
  function publicConnection(c) {
    const { apiKey, ...rest } = c
    return { ...rest, hasKey: !!apiKey }
  }
  function upsertConnection(input) {
    const list = loadConnections()
    const prev = input?.id ? list.find((c) => c.id === input.id) : null
    const apiType = input?.apiType === 'anthropic' ? 'anthropic' : 'openai_compatible'
    const apiKey = typeof input?.apiKey === 'string' && input.apiKey.trim() !== '' ? input.apiKey.trim() : (prev?.apiKey || '')
    const conn = {
      id: prev?.id || randomUUID().slice(0, 12),
      name: String(input?.name || prev?.name || (apiType === 'anthropic' ? 'Anthropic' : 'OpenAI 兼容')).trim().slice(0, 80),
      apiType,
      baseUrl: String(input?.baseUrl ?? prev?.baseUrl ?? '').trim().slice(0, 500),
      apiKey,
      model: String(input?.model ?? prev?.model ?? '').trim().slice(0, 160),
    }
    if (!conn.name) conn.name = apiType === 'anthropic' ? 'Anthropic' : 'OpenAI 兼容'
    const idx = list.findIndex((c) => c.id === conn.id)
    if (idx >= 0) list[idx] = conn
    else list.push(conn)
    saveConnections(list)
    return { list, id: conn.id }
  }
  function deleteConnection(id) {
    const list = loadConnections().filter((c) => c.id !== id)
    saveConnections(list)
    return list
  }

  // ── chat（多存档 JSON：chats/<id>.json，state.json 记当前）──────────────
  const chatsDir = path.join(dir, 'chats')
  const chatStateFile = path.join(chatsDir, 'state.json')

  function safeChatId(id) {
    return String(id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48)
  }
  function chatPath(id) {
    return path.join(chatsDir, safeChatId(id) + '.json')
  }
  function normalizeMessages(list) {
    const out = []
    for (const m of Array.isArray(list) ? list : []) {
      if (!m || (m.role !== 'user' && m.role !== 'assistant') || typeof m.content !== 'string') continue
      const item = { role: m.role, content: m.content.slice(0, 20000) }
      if (m.role === 'assistant' && Array.isArray(m.variants)) {
        const variants = m.variants.filter((v) => typeof v === 'string' && v.trim() !== '').slice(-10).map((v) => v.slice(0, 20000))
        if (variants.length > 0) {
          item.variants = variants
          item.variantIndex = Math.min(Math.max(0, Math.round(Number(m.variantIndex) || 0)), variants.length - 1)
          item.content = variants[item.variantIndex]
        }
      }
      if (m.role === 'assistant' && Array.isArray(m.annotations)) {
        item.annotations = m.annotations.slice(0, 80).map((a) => ({
          i: Math.round(Number(a?.i) || 0),
          speaker: a?.speaker === 'user' || a?.speaker === 'narration' ? a.speaker : 'char',
          emotion: typeof a?.emotion === 'string' ? a.emotion.slice(0, 60) : '',
          scene: typeof a?.scene === 'string' ? a.scene.slice(0, 120) : '',
          music: typeof a?.music === 'string' ? a.music.slice(0, 120) : '',
        }))
      }
      out.push(item)
    }
    return out.slice(-400)
  }
  function normalizeChat(raw) {
    if (!raw || typeof raw !== 'object') return null
    return {
      id: safeChatId(raw.id) || ('chat-' + randomUUID().slice(0, 8)),
      cardId: typeof raw.cardId === 'string' && raw.cardId ? raw.cardId.slice(0, 80) : 'dania',
      title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim().slice(0, 120) : '新的故事',
      createdAt: Number(raw.createdAt) || Date.now(),
      updatedAt: Number(raw.updatedAt) || Date.now(),
      messages: normalizeMessages(raw.messages),
      scene: typeof raw.scene === 'string' ? raw.scene.slice(0, 120) : '',
      sprite: typeof raw.sprite === 'string' ? raw.sprite.slice(0, 120) : 'idle',
    }
  }
  function chatState() {
    const raw = readJson(chatStateFile, { currentId: '' })
    return { currentId: typeof raw?.currentId === 'string' ? safeChatId(raw.currentId) : '' }
  }
  function setChatState(id) {
    writeJson(chatStateFile, { currentId: safeChatId(id) })
  }
  function readChatFile(id) {
    const clean = safeChatId(id)
    if (!clean) return null
    return normalizeChat(readJson(chatPath(clean), null))
  }
  function writeChatFile(chat) {
    const normalized = normalizeChat({ ...chat, updatedAt: Date.now() })
    writeJson(chatPath(normalized.id), normalized)
    return normalized
  }
  function listChats() {
    let names = []
    try { names = fs.readdirSync(chatsDir) } catch { return [] }
    const chats = []
    for (const name of names) {
      if (!name.endsWith('.json') || name === 'state.json' || name === 'index.json' || name === 'current.json') continue
      const raw = readJson(path.join(chatsDir, name), null)
      const chat = normalizeChat(raw)
      if (chat) chats.push(chat)
    }
    chats.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    return chats
  }
  function chatSummary(chat) {
    const card = resolveCard(chat.cardId)
    let preview = ''
    for (let i = chat.messages.length - 1; i >= 0; i--) {
      if (chat.messages[i].role === 'assistant') {
        const lines = String(chat.messages[i].content || '').split(/\r?\n/).map((s) => s.replace(/[[【][^\]】]*[\]】]/g, '').trim()).filter(Boolean)
        preview = (lines[lines.length - 1] || '').slice(0, 80)
        break
      }
    }
    let scene = null
    if (card && Array.isArray(card.scenes)) {
      scene = card.scenes.find((s) => s.label === chat.scene) ||
        (card.defaultScene && card.scenes.find((s) => s.label === card.defaultScene)) ||
        card.scenes[0] || null
    }
    return {
      id: chat.id,
      cardId: chat.cardId,
      cardName: card?.name || chat.cardId,
      avatarUrl: card?.avatarUrl || '',
      title: chat.title,
      updatedAt: chat.updatedAt,
      createdAt: chat.createdAt,
      count: chat.messages.length,
      preview,
      sceneLabel: scene?.label || chat.scene || '',
      sceneUrl: scene?.url || '',
    }
  }
  function loadChat() {
    const st = chatState()
    if (st.currentId) {
      const c = readChatFile(st.currentId)
      if (c) return c
    }
    // 旧版单档迁移：chats/current.json → chats/<id>.json
    const legacy = normalizeChat(readJson(chatFile, null))
    if (legacy && legacy.messages.length > 0) {
      writeChatFile(legacy)
      setChatState(legacy.id)
      try { fs.unlinkSync(chatFile) } catch {}
      return legacy
    }
    return { id: '', cardId: 'dania', title: '新的故事', createdAt: 0, updatedAt: 0, messages: [], scene: '', sprite: 'idle' }
  }
  /** 没有任何当前对话时，建一段空的（不放开场白）。 */
  function ensureCurrentChat(cardId = 'dania') {
    const existing = loadChat()
    if (existing.id) return existing
    const chat = normalizeChat({
      id: 'chat-' + randomUUID().slice(0, 8),
      cardId,
      title: (resolveCard(cardId)?.name || cardId) + ' · ' + new Date().toLocaleString(),
      createdAt: Date.now(), updatedAt: Date.now(), messages: [], scene: '', sprite: 'idle',
    })
    writeChatFile(chat)
    setChatState(chat.id)
    return chat
  }
  function createChatForCard(card) {
    const greeting = card?.firstMes || (card?.alternateGreetings && card.alternateGreetings[0]) || '……'
    const base = {
      scene: card?.defaultScene || (card?.scenes && card.scenes[0] && card.scenes[0].label) || '',
      sprite: (card?.sprites && card.sprites[0] && card.sprites[0].label) || '',
    }
    const chat = normalizeChat({
      id: 'chat-' + randomUUID().slice(0, 8),
      cardId: card?.id || 'dania',
      title: (card?.name || '新的故事') + ' · ' + new Date().toLocaleString(),
      createdAt: Date.now(), updatedAt: Date.now(),
      messages: [{ role: 'assistant', content: greeting }],
      scene: base.scene, sprite: base.sprite,
    })
    writeChatFile(chat)
    setChatState(chat.id)
    return chat
  }
  function saveChat(next) {
    const current = loadChat()
    const id = safeChatId(next.id || current.id) || ('chat-' + randomUUID().slice(0, 8))
    const chat = normalizeChat({
      ...current,
      ...next,
      id,
      cardId: next.cardId || current.cardId,
      title: next.title || current.title,
      messages: Array.isArray(next.messages) ? next.messages : current.messages,
      scene: typeof next.scene === 'string' ? next.scene : current.scene,
      sprite: typeof next.sprite === 'string' ? next.sprite : current.sprite,
      createdAt: current.id === id ? current.createdAt : (next.createdAt || Date.now()),
      updatedAt: Date.now(),
    })
    writeChatFile(chat)
    setChatState(chat.id)
    return chat
  }
  /** 在指定下标后分叉（含该条）；没给下标就放在最后。 */
  function branchChat(index) {
    const chat = loadChat()
    if (!chat.id) throw new Error('还没有对话')
    const at = Number.isFinite(Number(index)) ? Math.min(Math.max(0, Math.round(Number(index))), chat.messages.length - 1) : chat.messages.length - 1
    const copy = normalizeChat({
      id: 'chat-' + randomUUID().slice(0, 8),
      cardId: chat.cardId,
      title: chat.title.replace(/\s*·\s*分支\d*$/, '') + ' · 分支',
      createdAt: Date.now(), updatedAt: Date.now(),
      messages: JSON.parse(JSON.stringify(chat.messages.slice(0, at + 1))),
      scene: chat.scene, sprite: chat.sprite,
    })
    writeChatFile(copy)
    setChatState(copy.id)
    return copy
  }

  // ── model calls ─────────────────────────────────────────────────────────
  function resolveRoute(settings) {
    if (settings.source === 'custom') {
      const conn = loadConnections().find((c) => c.id === settings.connectionId)
      if (!conn) throw new Error('还没选自定义连接（去设置里选一个，或新增连接）')
      if (!conn.apiKey) throw new Error('这个连接还没有填 API Key')
      if (!conn.model) throw new Error('这个连接还没有填模型名')
      return { kind: 'custom', conn }
    }
    const cur = getModel() || {}
    if (!cur.provider || !cur.model) throw new Error('当前 DSH 会话还没有可用模型，去设置里换用自定义连接')
    return { kind: 'dsh', provider: cur.provider, model: cur.model }
  }

  function dshMessages(messages, route) {
    return messages.map((m, i) => (m.role === 'assistant'
      ? {
        id: 'galgame-' + i + '-' + randomUUID().slice(0, 8),
        role: 'assistant',
        content: [{ type: 'text', text: m.content }],
        source: { kind: 'model', provider: route.provider, model: route.model },
      }
      : { role: 'user', content: [{ type: 'text', text: m.content }] }))
  }

  async function callDsh(route, settings, messages, signal, system) {
    const llm = typeof getLlm === 'function' ? getLlm() : null
    if (!llm || typeof llm.stream !== 'function') throw new Error('DSH 的 llm 服务不可用')
    const options = {
      provider: route.provider,
      model: route.model,
      system,
      messages: dshMessages(messages, route),
      temperature: settings.temperature,
      maxTokens: settings.maxTokens,
      signal,
    }
    let text = ''
    let failure = ''
    for await (const chunk of llm.stream(options)) {
      if (!chunk) continue
      if (chunk.type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text
      else if (chunk.type === 'finish') {
        const reason = chunk.reason || {}
        if (reason.kind === 'error' || reason.kind === 'aborted') {
          failure = reason.failure?.message || reason.failure?.code || (reason.kind === 'aborted' ? '已取消' : '模型调用失败')
        }
      }
    }
    if (failure) throw new Error(failure)
    return text
  }

  function joinMessages(messages) {
    const out = []
    for (const m of messages) {
      if (m.role !== 'user' && m.role !== 'assistant') continue
      const last = out[out.length - 1]
      if (last && last.role === m.role) last.content += (last.content ? '\n' : '') + m.content
      else out.push({ role: m.role, content: m.content })
    }
    return out
  }

  async function callOpenAI(conn, settings, messages, signal, system) {
    const base = (conn.baseUrl || '').replace(/\/+$/, '')
    if (!base) throw new Error('连接里没有填 API 地址')
    const body = {
      model: conn.model,
      messages: [{ role: 'system', content: system }, ...joinMessages(messages)],
      temperature: settings.temperature,
      max_tokens: settings.maxTokens,
      stream: false,
    }
    const res = await fetch(base + '/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + conn.apiKey },
      body: JSON.stringify(body),
      signal: timeoutSignal(signal, 90_000),
    })
    const raw = await res.text()
    let data = null
    try { data = JSON.parse(raw) } catch {}
    if (!res.ok) {
      const reason = data?.error?.message || data?.message || raw.slice(0, 300)
      throw new Error(`模型接口 HTTP ${res.status}：${String(reason).slice(0, 300)}`)
    }
    const content = data?.choices?.[0]?.message?.content
    const text = Array.isArray(content)
      ? content.map((part) => part?.text || '').join('')
      : String(content || '')
    return text
  }

  async function callAnthropic(conn, settings, messages, signal, system) {
    const base = (conn.baseUrl || '').replace(/\/+$/, '')
    if (!base) throw new Error('连接里没有填 API 地址')
    const msgs = joinMessages(messages)
    while (msgs.length && msgs[0].role !== 'user') msgs.shift()
    const body = {
      model: conn.model,
      max_tokens: settings.maxTokens,
      system,
      temperature: Math.min(1, settings.temperature),
      messages: msgs,
    }
    const res = await fetch(base + (base.endsWith('/v1') ? '/messages' : '/v1/messages'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': conn.apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify(body),
      signal: timeoutSignal(signal, 90_000),
    })
    const raw = await res.text()
    let data = null
    try { data = JSON.parse(raw) } catch {}
    if (!res.ok) {
      const reason = data?.error?.message || data?.message || raw.slice(0, 300)
      throw new Error(`Anthropic HTTP ${res.status}：${String(reason).slice(0, 300)}`)
    }
    return (data?.content || []).filter((block) => block?.type === 'text').map((block) => block.text || '').join('')
  }

  async function callModel(route, settings, messages, signal, system) {
    if (route.kind === 'dsh') return callDsh(route, settings, messages, signal, system)
    if (route.conn.apiType === 'anthropic') return callAnthropic(route.conn, settings, messages, signal, system)
    return callOpenAI(route.conn, settings, messages, signal, system)
  }

  async function testConnection(input) {
    const list = loadConnections()
    const saved = input?.id ? list.find((c) => c.id === input.id) : null
    const conn = saved || {
      apiType: input?.apiType === 'anthropic' ? 'anthropic' : 'openai_compatible',
      baseUrl: String(input?.baseUrl || '').trim().slice(0, 500),
      apiKey: typeof input?.apiKey === 'string' ? input.apiKey.trim() : '',
    }
    if (!conn.baseUrl) throw new Error('还没填 API 地址')
    if (!conn.apiKey) throw new Error('还没填 API Key')
    const base = conn.baseUrl.replace(/\/+$/, '')
    const url = conn.apiType === 'anthropic'
      ? base + (base.endsWith('/v1') ? '/models' : '/v1/models')
      : base + '/models'
    const headers = conn.apiType === 'anthropic'
      ? { 'x-api-key': conn.apiKey, 'anthropic-version': '2023-06-01' }
      : { authorization: 'Bearer ' + conn.apiKey }
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) })
    if (!res.ok) {
      let reason = ''
      try { reason = (await res.text()).slice(0, 200) } catch {}
      throw new Error(`HTTP ${res.status}${reason ? '：' + reason : ''}`)
    }
    return { ok: true }
  }

  // ── NovelAI 生图 + CG 相册（自己实现，参考 AnimaVN 的请求格式）──────────
  const imageFile = path.join(dir, 'image.json')
  const cgDir = path.join(dir, 'cg')
  const NAI_MODELS = ['nai-diffusion-5-curated', 'nai-diffusion-5-full', 'nai-diffusion-4-5-curated', 'nai-diffusion-4-5-full']
  const NAI_QUALITY = {
    'nai-diffusion-5-curated': { standard: 'very aesthetic, masterpiece, no text', light: 'very aesthetic, amazing quality, no text' },
    'nai-diffusion-5-full': { standard: 'very aesthetic, masterpiece, no text', light: 'very aesthetic, amazing quality, no text' },
    'nai-diffusion-4-5-full': { standard: 'very aesthetic, masterpiece, no text' },
    'nai-diffusion-4-5-curated': { standard: 'very aesthetic, masterpiece, no text, -0.8::feet::, rating:general' },
  }
  const NAI_UC = {
    'nai-diffusion-5-curated': {
      heavy: 'lowres, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, dithering, halftone, screentone, multiple views, logo, too many watermarks, negative space, blank page',
      light: 'lowres, bad hands, bad anatomy, artistic error, sepia, white haze, worst quality, very displeasing, jpeg artifacts, 0::ai-generated::',
      human: 'lowres, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, dithering, halftone, screentone, multiple views, logo, too many watermarks, negative space, blank page, @_@, mismatched pupils, glowing eyes, bad anatomy',
    },
    'nai-diffusion-5-full': {
      heavy: 'lowres, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, dithering, halftone, screentone, multiple views, logo, too many watermarks, negative space, blank page',
      light: 'lowres, bad hands, bad anatomy, artistic error, sepia, white haze, worst quality, very displeasing, jpeg artifacts, 0::ai-generated::',
      human: 'lowres, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, dithering, halftone, screentone, multiple views, logo, too many watermarks, negative space, blank page, @_@, mismatched pupils, glowing eyes, bad anatomy',
    },
    'nai-diffusion-4-5-curated': {
      heavy: 'blurry, lowres, upscaled, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, halftone, multiple views, logo, too many watermarks, negative space, blank page',
      light: 'blurry, lowres, upscaled, artistic error, scan artifacts, jpeg artifacts, logo, too many watermarks, negative space, blank page',
      human: 'blurry, lowres, upscaled, artistic error, film grain, scan artifacts, bad anatomy, bad hands, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, halftone, multiple views, logo, too many watermarks, @_@, mismatched pupils, glowing eyes, negative space, blank page',
    },
    'nai-diffusion-4-5-full': {
      heavy: 'lowres, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, dithering, halftone, screentone, multiple views, logo, too many watermarks, negative space, blank page',
      light: 'lowres, artistic error, scan artifacts, worst quality, bad quality, jpeg artifacts, multiple views, very displeasing, too many watermarks, negative space, blank page',
      human: 'lowres, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, dithering, halftone, screentone, multiple views, logo, too many watermarks, negative space, blank page, @_@, mismatched pupils, glowing eyes, bad anatomy',
    },
  }
  const IMAGE_DEFAULTS = {
    baseUrl: 'https://image.novelai.net', apiKey: '', model: 'nai-diffusion-5-curated',
    width: 1024, height: 1024, steps: 28, scale: 5, sampler: 'k_euler_ancestral',
    qualityPreset: 'standard', ucPreset: 'heavy',
  }
  function normalizeImageConfig(raw) {
    const r = raw && typeof raw === 'object' ? raw : {}
    const width = Math.round(clampNumber(r.width, 64, 2048, IMAGE_DEFAULTS.width))
    const height = Math.round(clampNumber(r.height, 64, 2048, IMAGE_DEFAULTS.height))
    return {
      baseUrl: typeof r.baseUrl === 'string' && r.baseUrl.trim() ? r.baseUrl.trim().replace(/\/+$/, '') : IMAGE_DEFAULTS.baseUrl,
      apiKey: typeof r.apiKey === 'string' ? r.apiKey.trim() : '',
      model: NAI_MODELS.includes(r.model) ? r.model : IMAGE_DEFAULTS.model,
      width, height,
      steps: Math.round(clampNumber(r.steps, 1, 50, IMAGE_DEFAULTS.steps)),
      scale: clampNumber(r.scale, 1, 10, IMAGE_DEFAULTS.scale),
      sampler: typeof r.sampler === 'string' && r.sampler ? r.sampler : IMAGE_DEFAULTS.sampler,
      qualityPreset: ['standard', 'light'].includes(r.qualityPreset) ? r.qualityPreset : IMAGE_DEFAULTS.qualityPreset,
      ucPreset: ['heavy', 'light', 'human'].includes(r.ucPreset) ? r.ucPreset : IMAGE_DEFAULTS.ucPreset,
    }
  }
  function loadImageConfig() { return normalizeImageConfig(readJson(imageFile, {}) || {}) }
  function saveImageConfig(input) {
    const current = loadImageConfig()
    const next = normalizeImageConfig({ ...current, ...(input && typeof input === 'object' ? input : {}) })
    if (input && typeof input.apiKey === 'string' && input.apiKey.trim() === '') next.apiKey = current.apiKey
    writeJson(imageFile, next)
    return next
  }
  function imageConfigPublic(cfg = loadImageConfig()) {
    return { baseUrl: cfg.baseUrl, model: cfg.model, width: cfg.width, height: cfg.height, steps: cfg.steps, scale: cfg.scale, sampler: cfg.sampler, qualityPreset: cfg.qualityPreset, ucPreset: cfg.ucPreset, hasKey: !!cfg.apiKey }
  }
  function naiErrorText(status, text, baseUrl) {
    const low = String(text || '').toLowerCase()
    if (baseUrl && baseUrl !== IMAGE_DEFAULTS.baseUrl) return '生图中转站回了 ' + status + '：' + String(text || '').slice(0, 200)
    if (status === 401) return 'NovelAI token 无效或过期了'
    if (status === 402) return 'NovelAI 的 Anlas 不够了（V5 免费额度用完，或者尺寸/步数超出免费范围）'
    if (status === 403 && low.includes('1010')) return '被 NovelAI 的 Cloudflare 拦了（403 / 1010）'
    if (status === 429) return 'NovelAI 同一个账号一次只能画一张，前一张还没画完'
    return 'NovelAI 回了 ' + status + '：' + String(text || '').slice(0, 200)
  }
  function extractNaiImage(buffer) {
    if (buffer.length > 12 && buffer[0] === 0x89 && buffer[1] === 0x50) return { data: buffer, ext: 'png' }
    if (buffer.length > 4 && buffer[0] === 0xff && buffer[1] === 0xd8) return { data: buffer, ext: 'jpg' }
    if (buffer.toString('latin1', 0, 4) === 'RIFF' && buffer.toString('latin1', 8, 12) === 'WEBP') return { data: buffer, ext: 'webp' }
    let eocd = -1
    for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) {
      if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
    }
    if (eocd < 0) throw new Error('NovelAI 回的既不是图片也不是 zip')
    const count = buffer.readUInt16LE(eocd + 10)
    let ptr = buffer.readUInt32LE(eocd + 16)
    let found = null
    for (let i = 0; i < count && ptr + 46 <= buffer.length; i++) {
      if (buffer.readUInt32LE(ptr) !== 0x02014b50) break
      const method = buffer.readUInt16LE(ptr + 10)
      const compSize = buffer.readUInt32LE(ptr + 20)
      const nameLen = buffer.readUInt16LE(ptr + 28)
      const extraLen = buffer.readUInt16LE(ptr + 30)
      const commentLen = buffer.readUInt16LE(ptr + 32)
      const localOff = buffer.readUInt32LE(ptr + 42)
      const name = buffer.toString('utf8', ptr + 46, ptr + 46 + nameLen)
      if (name.toLowerCase().endsWith('.png') && !name.startsWith('__MACOSX')) { found = { method, compSize, localOff }; break }
      ptr += 46 + nameLen + extraLen + commentLen
    }
    if (!found || found.localOff + 30 > buffer.length) throw new Error('NovelAI 回的 zip 里没找到 PNG')
    const nameLen = buffer.readUInt16LE(found.localOff + 26)
    const extraLen = buffer.readUInt16LE(found.localOff + 28)
    const dataStart = found.localOff + 30 + nameLen + extraLen
    const data = buffer.subarray(dataStart, dataStart + found.compSize)
    let out
    try { out = found.method === 8 ? inflateRawSync(data) : data } catch { throw new Error('NovelAI 的 zip 解压失败') }
    return { data: out, ext: 'png' }
  }
  async function generateNovelAi(input) {
    const cfg = loadImageConfig()
    if (!cfg.apiKey) throw new Error('还没填 NovelAI API Key')
    const prompt = String(input.prompt || '').trim()
    if (!prompt) throw new Error('提示词是空的')
    const model = NAI_MODELS.includes(input.model) ? input.model : cfg.model
    const width = Math.round(clampNumber(input.width, 64, 2048, cfg.width))
    const height = Math.round(clampNumber(input.height, 64, 2048, cfg.height))
    const steps = Math.round(clampNumber(input.steps, 1, 50, cfg.steps))
    const seed = Number.isFinite(Number(input.seed)) && Number(input.seed) >= 0 ? Math.floor(Number(input.seed)) : Math.floor(Math.random() * 4294967295)
    const v5 = model.startsWith('nai-diffusion-5')
    const quality = (NAI_QUALITY[model] || {})[cfg.qualityPreset] || (NAI_QUALITY[model] || {}).standard || ''
    const uc = (NAI_UC[model] || {})[cfg.ucPreset] || ''
    const promptText = [prompt, quality].filter(Boolean).join(', ')
    const negativeText = [uc, String(input.negative || '').trim()].filter(Boolean).join(', ')
    const params = {
      params_version: v5 ? 4 : 3, width, height, scale: cfg.scale, sampler: cfg.sampler, steps, seed, n_samples: 1,
      ucPreset: 3, qualityToggle: false, dynamic_thresholding: false, controlnet_strength: 1, legacy: false,
      add_original_image: false, cfg_rescale: 0, noise_schedule: 'karras', legacy_v3_extend: false, uncond_scale: 1,
      negative_prompt: negativeText, prompt: promptText, reference_image_multiple: [],
      reference_information_extracted_multiple: [], reference_strength_multiple: [], extra_noise_seed: seed,
      use_coords: false, legacy_uc: false, normalize_reference_strength_multiple: true, prefer_brownian: true,
      deliberate_euler_ancestral_bug: false,
      v4_prompt: { use_coords: false, use_order: true, caption: { base_caption: promptText, char_captions: [] } },
      v4_negative_prompt: { legacy_uc: false, caption: { base_caption: negativeText, char_captions: [] } },
      characterPrompts: [],
    }
    const body = { input: promptText, model, action: 'generate', parameters: params }
    let lastError = null
    for (let attempt = 0; attempt < 3; attempt++) {
      let res
      try {
        res = await fetch(cfg.baseUrl + '/ai/generate-image', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36',
            Origin: 'https://novelai.net', Referer: 'https://novelai.net/', Authorization: 'Bearer ' + cfg.apiKey,
          },
          body: JSON.stringify(body), signal: AbortSignal.timeout(180000),
        })
      } catch (err) {
        lastError = new Error('连不上生图服务：' + String((err && err.message) || err))
        if (attempt < 2) { await new Promise((r) => setTimeout(r, 2000)); continue }
        throw lastError
      }
      if (res.ok) {
        const raw = Buffer.from(await res.arrayBuffer())
        const image = extractNaiImage(raw)
        return { image, meta: { prompt, negative: negativeText, scene: String(input.scene || ''), cardId: String(input.cardId || ''), model, width, height, steps, seed } }
      }
      const text = await res.text().catch(() => '')
      if ([429, 502, 503, 504].includes(res.status) && attempt < 2) { await new Promise((r) => setTimeout(r, 2000)); continue }
      throw new Error(naiErrorText(res.status, text, cfg.baseUrl))
    }
    throw lastError || new Error('NovelAI 没画出来')
  }
  function cgMetaPath(id) { return path.join(cgDir, safeChatId(id) + '.json') }
  function readCgMeta(id) {
    const raw = readJson(cgMetaPath(id), null)
    return raw && typeof raw === 'object' ? raw : null
  }
  function listCg() {
    let names = []
    try { names = fs.readdirSync(cgDir).filter((n) => n.endsWith('.json')) } catch { return [] }
    const list = []
    for (const name of names) {
      const raw = readJson(path.join(cgDir, name), null)
      if (!raw || !raw.id) continue
      list.push({ ...raw, url: GALGAME_MOUNT + '/cg-file?id=' + encodeURIComponent(raw.id) })
    }
    list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    return list
  }
  function saveCg(meta, image) {
    fs.mkdirSync(cgDir, { recursive: true })
    const id = 'cg-' + randomUUID().slice(0, 8)
    const filename = id + '.' + image.ext
    fs.writeFileSync(path.join(cgDir, filename), image.data)
    const record = { id, file: filename, mime: 'image/' + (image.ext === 'jpg' ? 'jpeg' : image.ext), createdAt: Date.now(), ...meta }
    writeJson(cgMetaPath(id), record)
    return { ...record, url: GALGAME_MOUNT + '/cg-file?id=' + encodeURIComponent(id) }
  }
  function deleteCg(id) {
    const meta = readCgMeta(id)
    if (!meta) return false
    try { fs.unlinkSync(cgMetaPath(id)) } catch {}
    try { if (meta.file) fs.unlinkSync(path.join(cgDir, path.basename(meta.file))) } catch {}
    return true
  }

  // ── 语音（GPT-SoVITS，读 ~/.dsh/dania-voice/config.json 的部署/音色参数）──
  const voiceCacheDir = path.join(dir, 'tts-cache')
  let voiceChild = null
  let voiceBoot = null
  const voiceLogFile = path.join(dir, 'voice-server.log')

  function voiceSettings() {
    const raw = readJson(path.join(dshHome, 'dania-voice', 'config.json'), {}) || {}
    const baseUrl = String(raw.baseUrl || 'http://127.0.0.1:9880').replace(/\/+$/, '')
    let port = 9880
    try { port = Number(new URL(baseUrl).port) || 80 } catch {}
    const installDir = raw.installDir && String(raw.installDir).trim() ? String(raw.installDir) : path.join(dshHome, 'dania-voice')
    return {
      baseUrl, port,
      root: raw.root && String(raw.root).trim() ? String(raw.root) : path.join(installDir, 'gpt-sovits'),
      pythonPath: raw.pythonPath && String(raw.pythonPath).trim() ? String(raw.pythonPath) : path.join(installDir, 'venv', process.platform === 'win32' ? 'Scripts' : 'bin', process.platform === 'win32' ? 'python.exe' : 'python'),
      refAudio: String(raw.refAudio || 'output/slicer_opt/output.wav_0009342720_0009558400.wav'),
      promptText: String(raw.promptText || '怎么啊？如果有你在也不放心，那就干脆给我也装个限制器或者炸弹喽。'),
      promptLang: String(raw.promptLang || 'zh'),
      textLang: String(raw.textLang || 'zh'),
      speed: clampNumber(raw.speed, 0.5, 2, 1),
      temperature: clampNumber(raw.temperature, 0.05, 2, 0.7),
      topK: Math.round(clampNumber(raw.topK, 1, 100, 10)),
      topP: clampNumber(raw.topP, 0.05, 1, 0.9),
      repetitionPenalty: clampNumber(raw.repetitionPenalty, 1, 2, 1.35),
      fragmentInterval: clampNumber(raw.fragmentInterval, 0, 2, 0.4),
      textSplitMethod: String(raw.textSplitMethod || 'cut2'),
      ffmpegDir: String(raw.ffmpegDir || ''),
    }
  }
  async function voiceUp(port) {
    try {
      const res = await fetch('http://127.0.0.1:' + port + '/docs', { signal: AbortSignal.timeout(1200) })
      return !!res
    } catch { return false }
  }
  function voiceLog(chunk) { try { fs.appendFileSync(voiceLogFile, chunk) } catch {} }
  async function ensureVoiceService() {
    const cfg = voiceSettings()
    if (await voiceUp(cfg.port)) return cfg
    if (voiceBoot) { await voiceBoot; return cfg }
    if (!fs.existsSync(cfg.pythonPath)) throw new Error('语音服务未启动，也找不到 GPT-SoVITS 的 python：' + cfg.pythonPath)
    const script = path.join(cfg.root, 'api_v2.py')
    if (!fs.existsSync(script)) throw new Error('语音服务未启动，也找不到 api_v2.py：' + script)
    voiceBoot = (async () => {
      try { fs.appendFileSync(voiceLogFile, '\n=== ' + new Date().toISOString() + ' voice boot ===\n') } catch {}
      const env = { ...process.env, CUDAGraph: '0' }
      if (cfg.ffmpegDir && cfg.ffmpegDir.trim()) env.PATH = cfg.ffmpegDir + ';' + (process.env.PATH || '')
      try {
        voiceChild = spawn(cfg.pythonPath, ['api_v2.py', '-a', '127.0.0.1', '-p', String(cfg.port), '-c', 'GPT_SoVITS/configs/tts_infer.yaml'], {
          cwd: cfg.root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env,
        })
        const child = voiceChild
        child.stdout?.on('data', voiceLog)
        child.stderr?.on('data', voiceLog)
        child.on('exit', () => { if (voiceChild === child) voiceChild = null })
        child.on('error', () => { if (voiceChild === child) voiceChild = null })
      } catch (err) {
        throw new Error('拉起语音服务失败：' + String((err && err.message) || err))
      }
      const deadline = Date.now() + 180000
      while (Date.now() < deadline) {
        if (await voiceUp(cfg.port)) return true
        if (!voiceChild) throw new Error('语音服务提前退出，详情见 dania-galgame/voice-server.log')
        await new Promise((resolve) => setTimeout(resolve, 1500))
      }
      throw new Error('等待语音服务就绪超时')
    })().finally(() => { voiceBoot = null })
    await voiceBoot
    return cfg
  }
  // ── 多 TTS 引擎：GPT-SoVITS / OpenAI 兼容 / MiniMax / IndexTTS / Fish Audio ──
  const voiceConfigFile = path.join(dir, 'voice.json')
  const VOICE_ENGINES = ['gpt-sovits', 'openai', 'minimax', 'indextts', 'fish']
  function normalizeVoiceConfig(raw) {
    const r = raw && typeof raw === 'object' ? raw : {}
    return {
      engine: VOICE_ENGINES.includes(r.engine) ? r.engine : 'gpt-sovits',
      baseUrl: typeof r.baseUrl === 'string' ? r.baseUrl.trim() : '',
      apiKey: typeof r.apiKey === 'string' ? r.apiKey.trim() : '',
      model: typeof r.model === 'string' ? r.model.trim() : '',
      voice: typeof r.voice === 'string' ? r.voice.trim() : '',
      refAudio: typeof r.refAudio === 'string' ? r.refAudio.trim() : '',
      promptText: typeof r.promptText === 'string' ? r.promptText.trim() : '',
      lang: typeof r.lang === 'string' && r.lang.trim() ? r.lang.trim() : 'zh',
      emoAlpha: clampNumber(r.emoAlpha, 0, 1, 0.8),
    }
  }
  function loadVoiceConfig() { return normalizeVoiceConfig(readJson(voiceConfigFile, {}) || {}) }
  function saveVoiceConfig(input) {
    const current = loadVoiceConfig()
    const raw = input && typeof input === 'object' ? input : {}
    const merged = { ...current, ...raw }
    if (typeof raw.apiKey === 'string' && raw.apiKey.trim() === '') merged.apiKey = current.apiKey
    const next = normalizeVoiceConfig(merged)
    writeJson(voiceConfigFile, next)
    return next
  }
  function voiceConfigPublic(cfg = loadVoiceConfig()) {
    return { engine: cfg.engine, baseUrl: cfg.baseUrl, model: cfg.model, voice: cfg.voice, refAudio: cfg.refAudio, promptText: cfg.promptText, lang: cfg.lang, emoAlpha: cfg.emoAlpha, hasKey: !!cfg.apiKey }
  }
  function audioExtFromMime(mime, buffer) {
    const m = String(mime || '').toLowerCase()
    if (m.includes('wav')) return 'wav'
    if (m.includes('mpeg') || m.includes('mp3')) return 'mp3'
    if (m.includes('ogg')) return 'ogg'
    if (m.includes('flac')) return 'flac'
    if (buffer.length > 4 && buffer.toString('latin1', 0, 4) === 'RIFF') return 'wav'
    if (buffer.length > 3 && buffer.toString('latin1', 0, 3) === 'ID3') return 'mp3'
    if (buffer.length > 4 && buffer.toString('latin1', 0, 4) === 'OggS') return 'ogg'
    if (buffer.length > 4 && buffer.toString('latin1', 0, 4) === 'fLaC') return 'flac'
    return 'wav'
  }
  function findCachedVoice(hash) {
    let names = []
    try { names = fs.readdirSync(voiceCacheDir) } catch { return '' }
    return names.find((n) => n.startsWith(hash + '.')) || ''
  }
  function resolveRefAudio(relPath) {
    if (!relPath) throw new Error('还没填参考音频路径')
    const file = path.isAbsolute(relPath) ? relPath : path.join(voiceSettings().root, relPath)
    if (!fs.existsSync(file)) throw new Error('找不到参考音频：' + file)
    return fs.readFileSync(file)
  }
  function fixFishWav(data) {
    if (data.length < 12 || data.toString('latin1', 0, 4) !== 'RIFF' || data.toString('latin1', 8, 12) !== 'WAVE') return data
    const placeholder = 0xffffff00
    const out = Buffer.from(data)
    if (out.readUInt32LE(4) >= placeholder) out.writeUInt32LE(out.length - 8, 4)
    let pos = 12
    while (pos + 8 <= out.length) {
      const size = out.readUInt32LE(pos + 4)
      if (out.toString('latin1', pos, pos + 4) === 'data') {
        if (size >= placeholder) out.writeUInt32LE(out.length - (pos + 8), pos + 4)
        break
      }
      pos += 8 + size + (size & 1)
    }
    return out
  }
  function msgpackEncode(value) {
    if (value === null || value === undefined) return Buffer.from([0xc0])
    if (typeof value === 'boolean') return Buffer.from([value ? 0xc3 : 0xc2])
    if (typeof value === 'number') {
      if (Number.isInteger(value) && value >= 0 && value < 128) return Buffer.from([value])
      if (Number.isInteger(value) && value >= -32 && value < 0) return Buffer.from([0xe0 | (value + 32)])
      const b = Buffer.alloc(9); b[0] = 0xcb; b.writeDoubleBE(value, 1); return b
    }
    if (typeof value === 'string') {
      const s = Buffer.from(value, 'utf8')
      if (s.length < 32) return Buffer.concat([Buffer.from([0xa0 | s.length]), s])
      if (s.length < 256) return Buffer.concat([Buffer.from([0xd9, s.length]), s])
      if (s.length < 65536) { const h = Buffer.alloc(3); h[0] = 0xda; h.writeUInt16BE(s.length, 1); return Buffer.concat([h, s]) }
      const h = Buffer.alloc(5); h[0] = 0xdb; h.writeUInt32BE(s.length, 1); return Buffer.concat([h, s])
    }
    if (Buffer.isBuffer(value)) {
      if (value.length < 256) return Buffer.concat([Buffer.from([0xc4, value.length]), value])
      if (value.length < 65536) { const h = Buffer.alloc(3); h[0] = 0xc5; h.writeUInt16BE(value.length, 1); return Buffer.concat([h, value]) }
      const h = Buffer.alloc(5); h[0] = 0xc6; h.writeUInt32BE(value.length, 1); return Buffer.concat([h, value])
    }
    if (Array.isArray(value)) {
      let head
      if (value.length < 16) head = Buffer.from([0x90 | value.length])
      else { head = Buffer.alloc(3); head[0] = 0xdc; head.writeUInt16BE(value.length, 1) }
      return Buffer.concat([head, ...value.map(msgpackEncode)])
    }
    if (typeof value === 'object') {
      const entries = Object.entries(value)
      let head
      if (entries.length < 16) head = Buffer.from([0x80 | entries.length])
      else { head = Buffer.alloc(3); head[0] = 0xde; head.writeUInt16BE(entries.length, 1) }
      return Buffer.concat([head, ...entries.flatMap(([k, v]) => [msgpackEncode(k), msgpackEncode(v)])])
    }
    return Buffer.from([0xc0])
  }
  function ttseErrorMessage(status, text) {
    let body = null
    try { body = JSON.parse(text) } catch {}
    if (body && typeof body === 'object') {
      const err = body.error
      const msg = (err && typeof err === 'object' ? err.message : err) || body.message || body.detail || (body.base_resp && body.base_resp.status_msg)
      if (msg) return String(msg).slice(0, 300)
    }
    return ('HTTP ' + status + '：' + String(text || '').slice(0, 200)).replace(/：$/, '')
  }
  async function synthesizeVoice(text) {
    const clean = String(text || '').replace(/[\r\n]+/g, ' ').replace(/[「」『』“”"]/g, '').trim().slice(0, 300)
    if (!clean) throw new Error('没有可朗读的文本')
    const settings = loadSettings()
    const speed = clampNumber(settings.voiceSpeed, 0.5, 2, 1)
    const cfg = loadVoiceConfig()
    const engine = cfg.engine
    const hashOf = (parts) => createHash('sha1').update(parts.join('|')).digest('hex').slice(0, 16)
    let hash = ''
    let buffer = null
    let mime = ''
    if (engine === 'gpt-sovits') {
      const vs = await ensureVoiceService()
      const textSplitMethod = vs.textSplitMethod
      hash = hashOf([engine, clean, speed, vs.temperature, vs.topK, vs.topP, vs.repetitionPenalty, vs.fragmentInterval, textSplitMethod, vs.refAudio, vs.promptText])
      const cached = findCachedVoice(hash)
      if (cached) return { name: cached }
      const body = {
        text: clean, text_lang: vs.textLang, ref_audio_path: vs.refAudio, prompt_text: vs.promptText, prompt_lang: vs.promptLang,
        text_split_method: textSplitMethod, media_type: 'wav', streaming_mode: false, speed_factor: speed, batch_size: 1,
        parallel_infer: true, repetition_penalty: vs.repetitionPenalty, temperature: vs.temperature, top_k: vs.topK,
        top_p: vs.topP, fragment_interval: vs.fragmentInterval,
      }
      const res = await fetch(vs.baseUrl + '/tts', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(120000),
      })
      if (!res.ok) throw new Error('TTS ' + res.status + '：' + String(await res.text().catch(() => '')).slice(0, 200))
      buffer = Buffer.from(await res.arrayBuffer())
      mime = 'audio/wav'
    } else if (engine === 'openai') {
      const base = (cfg.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '')
      hash = hashOf([engine, clean, speed, base, cfg.model, cfg.voice])
      const cached = findCachedVoice(hash)
      if (cached) return { name: cached }
      const res = await fetch(base + '/audio/speech', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(cfg.apiKey ? { Authorization: 'Bearer ' + cfg.apiKey } : {}) },
        body: JSON.stringify({ model: cfg.model || 'tts-1', input: clean, voice: cfg.voice || 'alloy', speed, response_format: 'wav' }),
        signal: AbortSignal.timeout(90000),
      })
      if (!res.ok) throw new Error('TTS ' + ttseErrorMessage(res.status, await res.text().catch(() => '')))
      const ct = res.headers.get('content-type') || ''
      if (ct.toLowerCase().includes('json')) throw new Error('TTS ' + ttseErrorMessage(200, await res.text().catch(() => '')))
      buffer = Buffer.from(await res.arrayBuffer())
      mime = ct
    } else if (engine === 'minimax') {
      const base = (cfg.baseUrl || 'https://api.minimaxi.com').replace(/\/+$/, '')
      hash = hashOf([engine, clean, speed, base, cfg.model, cfg.voice, cfg.lang])
      const cached = findCachedVoice(hash)
      if (cached) return { name: cached }
      const langMap = { zh: 'Chinese', ja: 'Japanese', en: 'English', yue: 'Chinese,Yue', ko: 'Korean' }
      const res = await fetch(base + '/v1/t2a_v2', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(cfg.apiKey ? { Authorization: 'Bearer ' + cfg.apiKey } : {}) },
        body: JSON.stringify({
          model: cfg.model || 'speech-2.8-hd', text: clean, stream: false, output_format: 'hex',
          language_boost: langMap[cfg.lang] || 'auto',
          voice_setting: { voice_id: cfg.voice || '', speed, vol: 1, pitch: 0 },
          audio_setting: { format: 'mp3', sample_rate: 32000, bitrate: 128000, channel: 1 },
        }),
        signal: AbortSignal.timeout(90000),
      })
      const rawText = await res.text().catch(() => '')
      let json = null
      try { json = JSON.parse(rawText) } catch {}
      const code = json && json.base_resp ? json.base_resp.status_code : undefined
      if (!res.ok || (code !== undefined && code !== 0)) {
        const msg = (json && json.base_resp && json.base_resp.status_msg) || ttseErrorMessage(res.status, rawText)
        throw new Error('TTS 失败：' + msg)
      }
      const hex = json && json.data ? json.data.audio : ''
      if (typeof hex !== 'string' || !hex) throw new Error('MiniMax 没回音频')
      buffer = Buffer.from(hex, 'hex')
      mime = 'audio/mpeg'
    } else if (engine === 'indextts') {
      const base = (cfg.baseUrl || 'http://127.0.0.1:7860').replace(/\/+$/, '')
      hash = hashOf([engine, clean, speed, base, cfg.refAudio, cfg.lang, cfg.emoAlpha])
      const cached = findCachedVoice(hash)
      if (cached) return { name: cached }
      const res = await fetch(base + '/tts', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: clean, lang: cfg.lang || 'zh', spk_audio_path: cfg.refAudio || '', emo_audio_path: null, emo_vector: null,
          emo_alpha: cfg.emoAlpha, duration_factor: Math.min(2, Math.max(0.5, 1 / speed)),
        }),
        signal: AbortSignal.timeout(120000),
      })
      if (!res.ok) throw new Error('TTS ' + ttseErrorMessage(res.status, await res.text().catch(() => '')))
      buffer = Buffer.from(await res.arrayBuffer())
      mime = res.headers.get('content-type') || 'audio/wav'
    } else if (engine === 'fish') {
      const base = (cfg.baseUrl || 'https://api.fish.audio').replace(/\/+$/, '')
      hash = hashOf([engine, clean, speed, base, cfg.model, cfg.refAudio, cfg.promptText])
      const cached = findCachedVoice(hash)
      if (cached) return { name: cached }
      const ref = resolveRefAudio(cfg.refAudio)
      const body = msgpackEncode({
        text: clean,
        references: [{ audio: ref, text: cfg.promptText || '' }],
        format: 'wav', temperature: 1.0, top_p: 0.9, latency: 'normal',
      })
      const res = await fetch(base + '/v1/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/msgpack', model: cfg.model || 'drama-3', ...(cfg.apiKey ? { Authorization: 'Bearer ' + cfg.apiKey } : {}) },
        body, signal: AbortSignal.timeout(120000),
      })
      if (!res.ok) throw new Error('TTS ' + ttseErrorMessage(res.status, await res.text().catch(() => '')))
      const ct = (res.headers.get('content-type') || 'audio/wav').split(';')[0].trim()
      let data = Buffer.from(await res.arrayBuffer())
      if (ct.includes('wav')) data = fixFishWav(data)
      buffer = data
      mime = ct
    } else {
      throw new Error('不支持的语音引擎：' + engine)
    }
    if (!buffer || buffer.length < 200) throw new Error('TTS 返回的音频为空')
    const ext = audioExtFromMime(mime, buffer)
    const name = hash + '.' + ext
    fs.mkdirSync(voiceCacheDir, { recursive: true })
    fs.writeFileSync(path.join(voiceCacheDir, name), buffer)
    return { name }
  }

  // ── HTTP ────────────────────────────────────────────────────────────────
  function sendJson(res, value, status = 200) {
    const body = Buffer.from(JSON.stringify(value), 'utf8')
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': String(body.length), 'Cache-Control': 'no-store' })
    res.end(body)
  }

  async function readJsonBody(req) {
    const text = await readBody(req, 512 * 1024)
    if (!text) return {}
    const value = JSON.parse(text)
    return value && typeof value === 'object' ? value : {}
  }

  async function handle(req, res) {
    const method = String(req.method || 'GET').toUpperCase()
    let sub = '/'
    let query = new URLSearchParams()
    try {
      const url = new URL(req.url || '/', 'http://localhost')
      sub = url.pathname.startsWith(GALGAME_MOUNT) ? (url.pathname.slice(GALGAME_MOUNT.length) || '/') : url.pathname
      query = url.searchParams
    } catch {}
    try {
      // --- chat ---
      if (sub === '/status' && method === 'GET') {
        const settings = loadSettings()
        const cur = getModel() || {}
        sendJson(res, {
          ok: true,
          settings,
          connections: loadConnections().map(publicConnection),
          dsh: { provider: cur.provider || '', model: cur.model || '', available: typeof getLlm === 'function' && !!getLlm() },
          chat: (() => { const c = loadChat(); return { count: c.messages.length, updatedAt: c.updatedAt } })(),
        })
        return
      }
      if (sub === '/chat' && method === 'GET') {
        sendJson(res, { ok: true, chat: loadChat() })
        return
      }
      if (sub === '/chat/save' && method === 'POST') {
        const body = await readJsonBody(req)
        const chat = loadChat()
        if (typeof body.cardId === 'string' && body.cardId) chat.cardId = body.cardId
        if (Array.isArray(body.messages)) {
          chat.messages = body.messages
            .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
            .map((m) => ({ role: m.role, content: m.content.slice(0, GALGAME_LIMITS.maxChars) }))
        }
        if (typeof body.scene === 'string') chat.scene = body.scene
        if (typeof body.sprite === 'string') chat.sprite = body.sprite
        sendJson(res, { ok: true, chat: saveChat(chat) })
        return
      }
      if (sub === '/chat/reset' && method === 'POST') {
        const body = await readJsonBody(req)
        const current = loadChat()
        const cardId = typeof body.cardId === 'string' && body.cardId ? body.cardId : current.cardId
        sendJson(res, { ok: true, chat: saveChat({ cardId, messages: [], scene: '', sprite: 'idle' }) })
        return
      }
      if (sub === '/chat/send' && method === 'POST') {
        const body = await readJsonBody(req)
        const text = typeof body.text === 'string' ? body.text.trim() : ''
        if (!text) { sendJson(res, { ok: false, error: '说点什么吧' }, 400); return }
        if (text.length > GALGAME_LIMITS.maxChars) { sendJson(res, { ok: false, error: `一次最多 ${GALGAME_LIMITS.maxChars} 字` }, 400); return }
        const settings = loadSettings()
        const route = resolveRoute(settings)
        const chat = loadChat()
        const card = resolveCard(chat.cardId)
        const assembled = assemblePrompt({ card, messages: [...chat.messages, { role: 'user', content: text }], settings, preset: currentPreset(settings) })
        const reply = (await callModel(route, settings, assembled.messages, undefined, assembled.system)).trim()
        if (!reply) throw new Error('模型返回了空内容')
        const annotations = await maybeAnnotate(card, reply, chat.messages, settings)
        const assistant = { role: 'assistant', content: reply }
        if (annotations && annotations.length) assistant.annotations = annotations
        chat.messages.push({ role: 'user', content: text }, assistant)
        const saved = saveChat(chat)
        sendJson(res, { ok: true, reply, chat: saved })
        return
      }
      // --- 多存档 / 分支 / 版本 / 重来 ---
      if (sub === '/chats' && method === 'GET') {
        sendJson(res, { ok: true, currentId: chatState().currentId, chats: listChats().map(chatSummary) })
        return
      }
      if (sub === '/chats/new' && method === 'POST') {
        const body = await readJsonBody(req)
        const card = resolveCard(typeof body.cardId === 'string' && body.cardId ? body.cardId : 'dania')
        sendJson(res, { ok: true, chat: createChatForCard(card) })
        return
      }
      if (sub === '/chats/switch' && method === 'POST') {
        const body = await readJsonBody(req)
        const chat = readChatFile(String(body.id || ''))
        if (!chat) { sendJson(res, { ok: false, error: '找不到这段对话' }, 404); return }
        setChatState(chat.id)
        sendJson(res, { ok: true, chat })
        return
      }
      if (sub === '/chats/delete' && method === 'POST') {
        const body = await readJsonBody(req)
        const id = safeChatId(body.id)
        const chat = readChatFile(id)
        if (!chat) { sendJson(res, { ok: false, error: '找不到这段对话' }, 404); return }
        try { fs.unlinkSync(chatPath(id)) } catch {}
        let next = null
        if (chatState().currentId === id) {
          const rest = listChats()
          if (rest.length) { setChatState(rest[0].id); next = rest[0] } else setChatState('')
        }
        sendJson(res, { ok: true, nextId: next ? next.id : '', currentId: chatState().currentId })
        return
      }
      if (sub === '/chats/rename' && method === 'POST') {
        const body = await readJsonBody(req)
        const chat = readChatFile(String(body.id || ''))
        if (!chat) { sendJson(res, { ok: false, error: '找不到这段对话' }, 404); return }
        chat.title = String(body.title || '').trim().slice(0, 120) || chat.title
        writeChatFile(chat)
        sendJson(res, { ok: true, chat })
        return
      }
      if (sub === '/chat/branch' && method === 'POST') {
        const body = await readJsonBody(req)
        sendJson(res, { ok: true, chat: branchChat(body.index) })
        return
      }
      if (sub === '/chat/variant' && method === 'POST') {
        const body = await readJsonBody(req)
        const chat = loadChat()
        if (!chat.id) throw new Error('还没有对话')
        let msg = null
        for (let i = chat.messages.length - 1; i >= 0; i--) if (chat.messages[i].role === 'assistant') { msg = chat.messages[i]; break }
        if (!msg) throw new Error('还没有可以切换的回复')
        const variants = Array.isArray(msg.variants) && msg.variants.length ? msg.variants.slice() : [msg.content]
        const cur = Number.isInteger(msg.variantIndex) ? msg.variantIndex : 0
        const dir = Number(body.dir) < 0 ? -1 : 1
        const next = Math.min(variants.length - 1, Math.max(0, cur + dir))
        msg.variants = variants
        msg.variantIndex = next
        msg.content = variants[next]
        delete msg.annotations // 标注只对应生成时的那个版本
        const saved = saveChat(chat)
        sendJson(res, { ok: true, chat: saved, reply: msg.content, index: next, total: variants.length })
        return
      }
      if (sub === '/chat/regenerate' && method === 'POST') {
        const chat = loadChat()
        if (!chat.id) throw new Error('还没有对话')
        let idx = -1
        for (let i = chat.messages.length - 1; i >= 0; i--) if (chat.messages[i].role === 'assistant') { idx = i; break }
        if (idx < 0) throw new Error('还没有可以重来的回复')
        const settings = loadSettings()
        const route = resolveRoute(settings)
        const assembled = assemblePrompt({ card: resolveCard(chat.cardId), messages: chat.messages.slice(0, idx), settings, preset: currentPreset(settings) })
        const reply = (await callModel(route, settings, assembled.messages, undefined, assembled.system)).trim()
        if (!reply) throw new Error('模型返回了空内容')
        const msg = chat.messages[idx]
        const variants = Array.isArray(msg.variants) && msg.variants.length ? msg.variants.slice() : [msg.content]
        variants.push(reply)
        msg.variants = variants
        msg.variantIndex = variants.length - 1
        msg.content = reply
        const annotations = await maybeAnnotate(resolveCard(chat.cardId), reply, chat.messages.slice(0, idx), settings)
        if (annotations && annotations.length) msg.annotations = annotations
        else delete msg.annotations
        const saved = saveChat(chat)
        sendJson(res, { ok: true, chat: saved, reply })
        return
      }
      // --- 备份 / 导入导出（不导出 API Key）---
      if (sub === '/backup/export' && method === 'GET') {
        const presetList = listPresets()
        const presets = {}
        for (const p of presetList) presets[p.id] = readPreset(p.id)
        sendJson(res, {
          ok: true,
          data: {
            format: 'dania-galgame-backup',
            version: 1,
            exportedAt: new Date().toISOString(),
            settings: loadSettings(),
            connections: loadConnections().map(({ apiKey, ...rest }) => ({ ...rest, apiKey: '' })),
            chats: listChats(),
            cards: loadUserCards(),
            presets,
          },
        })
        return
      }
      if (sub === '/backup/import' && method === 'POST') {
        const body = await readJsonBody(req)
        const data = body.data && typeof body.data === 'object' ? body.data : body
        if (!data || data.format !== 'dania-galgame-backup') { sendJson(res, { ok: false, error: '不是达妮娅 galgame 的备份文件' }, 400); return }
        const counts = { chats: 0, cards: 0, presets: 0, connections: 0 }
        if (data.settings && typeof data.settings === 'object') saveSettings(data.settings)
        if (Array.isArray(data.connections)) {
          for (const c of data.connections) {
            if (!c || !c.id) continue
            const existing = loadConnections().find((x) => x.id === c.id)
            if (existing) continue // 不改已有连接（保留本机 key）
            upsertConnection({ ...c, apiKey: '' })
            counts.connections += 1
          }
        }
        if (Array.isArray(data.chats)) {
          for (const raw of data.chats) {
            const chat = normalizeChat(raw)
            if (!chat) continue
            if (fs.existsSync(chatPath(chat.id))) chat.id = 'chat-' + randomUUID().slice(0, 8)
            writeChatFile(chat)
            counts.chats += 1
          }
        }
        if (Array.isArray(data.cards)) {
          for (const raw of data.cards) {
            if (!raw || typeof raw !== 'object') continue
            const card = normalizeCard({ ...raw, id: String(raw.id || ('user-' + randomUUID().slice(0, 8))) }, null)
            writeJson(path.join(userCardsDir, card.id + '.json'), card)
            counts.cards += 1
          }
        }
        if (data.presets && typeof data.presets === 'object') {
          for (const [id, raw] of Object.entries(data.presets)) {
            if (presetIdOf(id) === 'default') continue
            let pid = presetIdOf(id)
            if (fs.existsSync(presetPath(pid))) pid = 'preset-' + randomUUID().slice(0, 8)
            writePreset(pid, raw)
            counts.presets += 1
          }
        }
        sendJson(res, { ok: true, counts })
        return
      }
      // --- NovelAI 生图 / CG 相册 ---
      if (sub === '/image/config' && method === 'GET') {
        sendJson(res, { ok: true, config: imageConfigPublic() })
        return
      }
      if (sub === '/image/config' && method === 'POST') {
        const body = await readJsonBody(req)
        saveImageConfig(body)
        sendJson(res, { ok: true, config: imageConfigPublic() })
        return
      }
      if (sub === '/image/generate' && method === 'POST') {
        const body = await readJsonBody(req)
        const result = await generateNovelAi(body)
        const cg = saveCg(result.meta, result.image)
        sendJson(res, { ok: true, cg })
        return
      }
      if (sub === '/cg' && method === 'GET') {
        sendJson(res, { ok: true, cg: listCg() })
        return
      }
      if (sub === '/cg/delete' && method === 'POST') {
        const body = await readJsonBody(req)
        sendJson(res, { ok: true, removed: deleteCg(String(body.id || '')) })
        return
      }
      if (sub === '/cg-file' && method === 'GET') {
        const meta = readCgMeta(String(query.get('id') || ''))
        const file = meta && meta.file ? path.join(cgDir, path.basename(meta.file)) : ''
        if (!meta || !file || !fs.existsSync(file)) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('not found'); return }
        const data = fs.readFileSync(file)
        res.writeHead(200, { 'Content-Type': meta.mime || 'image/png', 'Content-Length': String(data.length), 'Cache-Control': 'public, max-age=3600' })
        res.end(data)
        return
      }
      // --- 语音 ---
      if (sub === '/voice/config' && method === 'GET') {
        sendJson(res, { ok: true, config: voiceConfigPublic() })
        return
      }
      if (sub === '/voice/config' && method === 'POST') {
        const body = await readJsonBody(req)
        saveVoiceConfig(body)
        sendJson(res, { ok: true, config: voiceConfigPublic() })
        return
      }
      if (sub === '/tts' && method === 'POST') {
        const body = await readJsonBody(req)
        const text = typeof body.text === 'string' ? body.text : ''
        const synthesized = await synthesizeVoice(text)
        sendJson(res, { ok: true, url: GALGAME_MOUNT + '/tts-file?name=' + encodeURIComponent(synthesized.name) })
        return
      }
      if (sub === '/tts-file' && method === 'GET') {
        const name = path.basename(String(query.get('name') || ''))
        const file = path.join(voiceCacheDir, name)
        if (!/^[a-f0-9]{16}\.(wav|mp3|ogg|flac)$/.test(name) || !fs.existsSync(file)) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('not found'); return }
        const ext = name.slice(name.lastIndexOf('.') + 1)
        const mimeTypes = { wav: 'audio/wav', mp3: 'audio/mpeg', ogg: 'audio/ogg', flac: 'audio/flac' }
        const body = fs.readFileSync(file)
        res.writeHead(200, { 'Content-Type': mimeTypes[ext] || 'audio/wav', 'Content-Length': String(body.length), 'Cache-Control': 'public, max-age=3600' })
        res.end(body)
        return
      }
      // --- library ---
      if (sub === '/debug' && method === 'GET') {
        const cardId = query.get('cardId') || 'dania'
        const card = resolveCard(cardId)
        const settings = loadSettings()
        const current = loadChat()
        const history = current.cardId === card.id ? current.messages : []
        const assembled = assemblePrompt({ card, messages: history, settings, preset: currentPreset(settings) })
        sendJson(res, {
          ok: true,
          system: assembled.system,
          messages: assembled.messages,
          stats: assembled.stats,
          card: { id: card?.id, name: card?.name, sprites: card?.sprites?.length || 0, scenes: card?.scenes?.length || 0, bgms: card?.bgms?.length || 0 },
          settings,
        })
        return
      }
      if (sub === '/library' && method === 'GET') {
        sendJson(res, { ok: true, cards: allCards() })
        return
      }
      if (sub === '/library/refresh' && method === 'POST') {
        library.invalidate()
        sendJson(res, { ok: true, cards: allCards().length })
        return
      }
      // --- 角色卡：导入 / 保存 / 删除 / 导出 ---
      if (sub === '/cards/import' && method === 'POST') {
        const body = await readJsonBody(req)
        const base64 = String(body.data || '').replace(/^data:[^,]*,/, '')
        const buffer = Buffer.from(base64, 'base64')
        if (!buffer.length) { sendJson(res, { ok: false, error: '文件是空的' }, 400); return }
        let raw = null
        const looksJson = /^\s*\{/.test(buffer.subarray(0, 20).toString('utf8'))
        if (looksJson) {
          try { raw = JSON.parse(buffer.toString('utf8')) } catch { raw = null }
        } else {
          raw = decodePngCard(buffer)
        }
        if (!raw) { sendJson(res, { ok: false, error: '没识别出角色卡（支持酒馆 PNG / JSON，V1/V2/V3）' }, 400); return }
        const card = tavernToCard(raw)
        sendJson(res, { ok: true, card })
        return
      }
      if (sub === '/cards/save' && method === 'POST') {
        const body = await readJsonBody(req)
        const input = body.card && typeof body.card === 'object' ? body.card : null
        if (!input) { sendJson(res, { ok: false, error: '缺少 card' }, 400); return }
        const base = allCards().find((c) => c.id === input.id) || null
        const saved = saveUserCard({ ...input, edited: true }, base)
        sendJson(res, { ok: true, card: saved })
        return
      }
      if (sub === '/cards/delete' && method === 'POST') {
        const body = await readJsonBody(req)
        const id = String(body.id || '')
        if (id === 'dania') { sendJson(res, { ok: false, error: '内置的达妮娅卡不能删' }, 400); return }
        const removed = deleteUserCard(id)
        sendJson(res, { ok: true, removed })
        return
      }
      if (sub === '/cards/export' && method === 'GET') {
        const card = resolveCard(query.get('id') || 'dania')
        if (!card) { sendJson(res, { ok: false, error: '找不到角色卡' }, 404); return }
        const data = {
          spec: 'chara_card_v2', spec_version: '2.0',
          data: {
            name: card.name, description: card.description, personality: card.personality, scenario: card.scenario,
            first_mes: card.firstMes, mes_example: card.mesExample, creator_notes: card.creatorNotes,
            system_prompt: card.systemPrompt, post_history_instructions: card.postHistoryInstructions,
            alternate_greetings: card.alternateGreetings || [], tags: card.tags || [],
            creator: card.creator, character_version: card.version,
            character_book: card.characterBook || null, extensions: card.extensions || {},
          },
        }
        sendJson(res, { ok: true, card: data })
        return
      }
      if (sub === '/library-file' && method === 'GET') {
        const file = library.resolveFile(query.get('p') || '')
        if (!file) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('not found'); return }
        const body = fs.readFileSync(file)
        res.writeHead(200, {
          'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
          'Content-Length': String(body.length),
          'Cache-Control': 'public, max-age=3600',
        })
        res.end(body)
        return
      }
      // --- settings ---
      if (sub === '/settings' && method === 'POST') {
        const body = await readJsonBody(req)
        sendJson(res, { ok: true, settings: saveSettings(body) })
        return
      }
      // --- 预设 ---
      if (sub === '/presets' && method === 'GET') {
        const settings = loadSettings()
        const id = presetIdOf(settings.currentPreset)
        sendJson(res, { ok: true, currentId: id, presets: listPresets(), preset: readPreset(id) })
        return
      }
      if (sub === '/presets/save' && method === 'POST') {
        const body = await readJsonBody(req)
        const id = presetIdOf(body.id || loadSettings().currentPreset)
        const saved = writePreset(id, body.preset)
        sendJson(res, { ok: true, id, preset: saved, presets: listPresets() })
        return
      }
      if (sub === '/presets/reset' && method === 'POST') {
        const body = await readJsonBody(req)
        const id = presetIdOf(body.id || 'default')
        const saved = writePreset(id, { ...DEFAULT_PRESET, name: id === 'default' ? '默认预设' : '默认预设' })
        sendJson(res, { ok: true, id, preset: saved })
        return
      }
      if (sub === '/presets/import' && method === 'POST') {
        const body = await readJsonBody(req)
        const base64 = String(body.data || '').replace(/^data:[^,]*,/, '')
        let raw = null
        try { raw = JSON.parse(Buffer.from(base64, 'base64').toString('utf8')) } catch {}
        if (!raw) { sendJson(res, { ok: false, error: '不是有效的预设 JSON' }, 400); return }
        const id = 'preset-' + randomUUID().slice(0, 8)
        const preset = writePreset(id, { ...raw, name: String(body.name || raw.name || '导入预设') })
        sendJson(res, { ok: true, id, preset, presets: listPresets() })
        return
      }
      if (sub === '/presets/select' && method === 'POST') {
        const body = await readJsonBody(req)
        const id = presetIdOf(body.id || 'default')
        saveSettings({ currentPreset: id })
        sendJson(res, { ok: true, currentId: id, preset: readPreset(id) })
        return
      }
      if (sub === '/presets/delete' && method === 'POST') {
        const body = await readJsonBody(req)
        const id = presetIdOf(body.id)
        if (id === 'default') { sendJson(res, { ok: false, error: '默认预设不能删' }, 400); return }
        try { fs.unlinkSync(presetPath(id)) } catch {}
        if (loadSettings().currentPreset === id) saveSettings({ currentPreset: 'default' })
        sendJson(res, { ok: true, presets: listPresets() })
        return
      }
      // --- connections ---
      if (sub === '/connections' && method === 'GET') {
        sendJson(res, { ok: true, connections: loadConnections().map(publicConnection) })
        return
      }
      if (sub === '/connections' && method === 'POST') {
        const body = await readJsonBody(req)
        const result = upsertConnection(body)
        sendJson(res, { ok: true, id: result.id, connections: result.list.map(publicConnection) })
        return
      }
      if (sub === '/connections/delete' && method === 'POST') {
        const body = await readJsonBody(req)
        const list = deleteConnection(String(body.id || ''))
        sendJson(res, { ok: true, connections: list.map(publicConnection) })
        return
      }
      if (sub === '/connections/test' && method === 'POST') {
        const body = await readJsonBody(req)
        sendJson(res, { ok: true, ...(await testConnection(body)) })
        return
      }
      sendJson(res, { ok: false, error: 'not found' }, 404)
    } catch (err) {
      log(`galgame: ${(err && err.message) || err}`)
      sendJson(res, { ok: false, error: String((err && err.message) || err).slice(0, 500) }, 500)
    }
  }

  return {
    handle,
    dir,
    stop() {
      try { if (voiceChild) voiceChild.kill() } catch {}
      voiceChild = null
    },
  }
}
