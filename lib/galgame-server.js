// [本地修改] 达妮娅 Galgame 后端：对话、模型（DSH llm + 自定义 Key API）、连接与 JSON 存储
//
// 不依赖 AnimaVN 运行时。数据在 ~/.dsh/dania-galgame/：
//   settings.json      模型来源、温度、maxTokens
//   connections.json   自定义连接（OpenAI 兼容 / Anthropic），apiKey 只留在本机
//   chats/current.json 当前对话（messages + 画面状态）
//
// 路由前缀 /dsh-dania/api/galgame（index.js 用 prefix 注册一次）。
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { buildFormatInstructions, GALGAME_LIMITS } from './galgame.js'
import { createLibrary } from './galgame-library.js'

export const GALGAME_MOUNT = '/dsh-dania/api/galgame'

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

  function resolveCard(id) {
    return library.card(id) || library.card('dania')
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
    }
    writeJson(settingsFile, next)
    return next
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
  async function synthesizeVoice(text) {
    const clean = String(text || '').replace(/[\r\n]+/g, ' ').replace(/[「」『』“”"]/g, '').trim().slice(0, 300)
    if (!clean) throw new Error('没有可朗读的文本')
    const cfg = await ensureVoiceService()
    const settings = loadSettings()
    const speed = clampNumber(settings.voiceSpeed, 0.5, 2, 1)
    const textSplitMethod = cfg.textSplitMethod
    const fingerprint = [clean, speed, cfg.temperature, cfg.topK, cfg.topP, cfg.repetitionPenalty, cfg.fragmentInterval, textSplitMethod, cfg.refAudio, cfg.promptText].join('|')
    const hash = createHash('sha1').update(fingerprint).digest('hex').slice(0, 16)
    const file = path.join(voiceCacheDir, hash + '.wav')
    if (fs.existsSync(file)) return { name: hash + '.wav' }
    const body = {
      text: clean,
      text_lang: cfg.textLang,
      ref_audio_path: cfg.refAudio,
      prompt_text: cfg.promptText,
      prompt_lang: cfg.promptLang,
      text_split_method: textSplitMethod,
      media_type: 'wav',
      streaming_mode: false,
      speed_factor: speed,
      batch_size: 1,
      parallel_infer: true,
      repetition_penalty: cfg.repetitionPenalty,
      temperature: cfg.temperature,
      top_k: cfg.topK,
      top_p: cfg.topP,
      fragment_interval: cfg.fragmentInterval,
    }
    const res = await fetch(cfg.baseUrl + '/tts', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(120000),
    })
    if (!res.ok) {
      const detail = await res.text().catch(() => '')
      throw new Error('TTS ' + res.status + '：' + String(detail).slice(0, 200))
    }
    const buffer = Buffer.from(await res.arrayBuffer())
    if (buffer.length < 1000) throw new Error('TTS 返回的音频为空')
    fs.mkdirSync(voiceCacheDir, { recursive: true })
    fs.writeFileSync(file, buffer)
    return { name: hash + '.wav' }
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
        const system = buildSystemPrompt(card)
        const history = [...chat.messages, { role: 'user', content: text }].slice(-GALGAME_LIMITS.maxMessages)
        const reply = (await callModel(route, settings, history, undefined, system)).trim()
        if (!reply) throw new Error('模型返回了空内容')
        chat.messages.push({ role: 'user', content: text }, { role: 'assistant', content: reply })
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
        const system = buildSystemPrompt(resolveCard(chat.cardId))
        const context = chat.messages.slice(0, idx).slice(-GALGAME_LIMITS.maxMessages)
        const reply = (await callModel(route, settings, context, undefined, system)).trim()
        if (!reply) throw new Error('模型返回了空内容')
        const msg = chat.messages[idx]
        const variants = Array.isArray(msg.variants) && msg.variants.length ? msg.variants.slice() : [msg.content]
        variants.push(reply)
        msg.variants = variants
        msg.variantIndex = variants.length - 1
        msg.content = reply
        const saved = saveChat(chat)
        sendJson(res, { ok: true, chat: saved, reply })
        return
      }
      // --- 语音 ---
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
        if (!/^[a-f0-9]{16}\.wav$/.test(name) || !fs.existsSync(file)) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('not found'); return }
        const body = fs.readFileSync(file)
        res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': String(body.length), 'Cache-Control': 'public, max-age=3600' })
        res.end(body)
        return
      }
      // --- library ---
      if (sub === '/debug' && method === 'GET') {
        const cardId = query.get('cardId') || 'dania'
        const card = resolveCard(cardId)
        sendJson(res, {
          ok: true,
          system: buildSystemPrompt(card),
          card: { id: card?.id, name: card?.name, sprites: card?.sprites?.length || 0, scenes: card?.scenes?.length || 0, bgms: card?.bgms?.length || 0 },
          settings: loadSettings(),
        })
        return
      }
      if (sub === '/library' && method === 'GET') {
        sendJson(res, { ok: true, cards: library.cards() })
        return
      }
      if (sub === '/library/refresh' && method === 'POST') {
        library.invalidate()
        sendJson(res, { ok: true, cards: library.cards().length })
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
