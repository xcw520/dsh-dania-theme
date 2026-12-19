// [本地修改] Galgame 提示词组装：宏、世界书、Token 预算（估算）与检查结果
// 参考 SillyTavern / AnimaVN 的块顺序，但我们自己实现、供自己的前端/调试台用。
import { buildFormatInstructions, GALGAME_LIMITS } from './galgame.js'

/** 粗略 Token 估算：CJK 约 1 token/字，其他约 3.6 字符/token（仅用于预算显示）。 */
export function estimateTokens(text) {
  const s = String(text || '')
  let cjk = 0
  let other = 0
  for (const ch of s) {
    const c = ch.codePointAt(0)
    if ((c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3040 && c <= 0x30ff) || (c >= 0xac00 && c <= 0xd7af)) cjk += 1
    else other += 1
  }
  return Math.max(1, Math.round(cjk * 1.05 + other / 3.6))
}

function pad2(n) { return String(n).padStart(2, '0') }
function timeContext(now = new Date()) {
  const weekdays = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']
  return {
    time: pad2(now.getHours()) + ':' + pad2(now.getMinutes()),
    date: now.getFullYear() + '-' + pad2(now.getMonth() + 1) + '-' + pad2(now.getDate()),
    weekday: weekdays[now.getDay()],
    isotime: pad2(now.getHours()) + ':' + pad2(now.getMinutes()) + ':' + pad2(now.getSeconds()),
    isodate: now.getFullYear() + '-' + pad2(now.getMonth() + 1) + '-' + pad2(now.getDate()),
  }
}

/** 常用宏：{{char}} {{user}} {{description}} {{time}} {{random:a,b}} {{pick:a,b}} {{roll:1d6}} 等。 */
function rollFormula(formula) {
  const text = String(formula || '').trim()
  if (/^\d+$/.test(text)) return String(1 + Math.floor(Math.random() * Math.max(1, Number(text))))
  const m = /^(\d*)d(\d+)([+-]\d+)?$/i.exec(text.replace(/\s+/g, ''))
  if (!m) return ''
  const count = Math.min(50, Math.max(1, Number(m[1]) || 1))
  const sides = Math.min(10000, Math.max(2, Number(m[2]) || 6))
  let sum = 0
  for (let i = 0; i < count; i++) sum += 1 + Math.floor(Math.random() * sides)
  if (m[3]) sum += Number(m[3])
  return String(sum)
}

/** AnimaVN 里这些宏恒为空或固定值（我们没有文本补全、总结、作者注释等）。 */
const EMPTY_MACROS = new Set([
  'instructstorystringprefix', 'instructstorystringsuffix', 'instructuserprefix', 'instructinput', 'instructusersuffix',
  'instructassistantprefix', 'instructoutput', 'instructassistantsuffix', 'instructseparator', 'instructsystemprefix',
  'instructsystemsuffix', 'instructfirstassistantprefix', 'instructfirstoutputprefix', 'instructlastassistantprefix',
  'instructlastoutputprefix', 'instructstop', 'instructuserfiller', 'instructsysteminstructionprefix', 'instructfirstuserprefix',
  'instructfirstinput', 'instructlastuserprefix', 'instructlastinput', 'defaultsystemprompt', 'instructsystem',
  'instructsystemprompt', 'systemprompt', 'original', 'outlet', 'summary', 'authorsnote', 'charauthorsnote',
  'defaultauthorsnote', 'charprefix', 'charnegativeprefix', 'chardepthprompt', 'group', 'groupnotmuted',
])

/** 常用宏（参考 AnimaVN 的 macroDefs；含 :: 参数写法与 {{if}}）。 */
export function applyMacros(text, ctx = {}) {
  let s = String(text || '')
  if (!s.includes('{{')) return s
  const now = new Date(ctx.nowMs || Date.now())
  const pad = (n) => String(n).padStart(2, '0')
  const weekdays = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']
  const fmt = (format) => String(format || '')
    .replace(/YYYY/g, now.getFullYear()).replace(/MM/g, pad(now.getMonth() + 1)).replace(/DD/g, pad(now.getDate()))
    .replace(/HH/g, pad(now.getHours())).replace(/mm/g, pad(now.getMinutes())).replace(/ss/g, pad(now.getSeconds()))
    .replace(/dddd/g, weekdays[now.getDay()]).replace(/LT/g, pad(now.getHours()) + ':' + pad(now.getMinutes()))
  const messages = Array.isArray(ctx.messages) ? ctx.messages : []
  const lastMsg = messages[messages.length - 1]
  let lastUser = ''
  let lastChar = ''
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') { if (!lastUser) lastUser = String(messages[i].content || ''); }
    else if (messages[i].role === 'assistant') { if (!lastChar) lastChar = String(messages[i].content || ''); }
    if (lastUser && lastChar) break
  }
  const variables = {
    user: ctx.user ?? '漂泊者同学', char: ctx.char ?? '角色', group: ctx.char ?? '', groupNotMuted: ctx.char ?? '', notChar: ctx.user ?? '漂泊者同学',
    charDescription: ctx.description ?? '', description: ctx.description ?? '', charPersonality: ctx.personality ?? '', personality: ctx.personality ?? '',
    charScenario: ctx.scenario ?? '', scenario: ctx.scenario ?? '', persona: ctx.persona ?? ctx.user ?? '',
    charPrompt: ctx.system ?? '', charInstruction: ctx.postHistory ?? '', mesExamplesRaw: ctx.mesExample ?? '',
    mesExamples: String(ctx.mesExample || '').split(/<START>/gi).map((b) => b.trim()).filter(Boolean).map((b) => '<START>\n' + b + '\n').join(''),
    charCreatorNotes: ctx.creatorNotes ?? '', creatorNotes: ctx.creatorNotes ?? '',
    charVersion: ctx.version ?? '', version: ctx.version ?? '', char_version: ctx.version ?? '',
    lastMessage: lastMsg ? String(lastMsg.content || '') : '', lastMessageId: messages.length ? String(messages.length - 1) : '',
    lastUserMessage: lastUser, lastCharMessage: lastChar, allChatRange: messages.length ? '0-' + (messages.length - 1) : '',
    lastSwipeId: '', currentSwipeId: '', firstIncludedMessageId: '', firstDisplayedMessageId: '',
    model: ctx.model ?? '', maxPrompt: ctx.maxPrompt ?? '', maxPromptTokens: ctx.maxPrompt ?? '',
    maxContext: ctx.maxContext ?? '', maxContextTokens: ctx.maxContext ?? '', maxResponse: ctx.maxResponse ?? '', maxResponseTokens: ctx.maxResponse ?? '',
    isMobile: 'false', lastGenerationType: 'normal', input: lastUser,
    reasoningPrefix: '<think>', reasoningSuffix: '</think>', reasoningSeparator: '\n', exampleSeparator: '***', chatStart: '***',
    time: ctx.time ?? (pad(now.getHours()) + ':' + pad(now.getMinutes())), date: ctx.date ?? fmt('YYYY-MM-DD'),
    weekday: weekdays[now.getDay()], isotime: ctx.isotime ?? (pad(now.getHours()) + ':' + pad(now.getMinutes())), isodate: fmt('YYYY-MM-DD'),
  }
  const lower = {}
  for (const [k, v] of Object.entries(variables)) lower[k.toLowerCase()] = v

  // 成对 {{trim}} ... {{/trim}}
  s = s.replace(/\{\{\s*trim\s*\}\}([\s\S]*?)\{\{\s*\/trim\s*\}\}/gi, (m, inner) => inner.trim())
  s = s.replace(/\{\{\s*\/trim\s*\}\}/gi, '')
  s = s.replace(/\{\{\s*\/\/[\s\S]*?\}\}/g, '')
  // {{if 条件}}…{{else}}…{{/if}}
  for (let pass = 0; pass < 8; pass++) {
    let changed = false
    s = s.replace(/\{\{\s*if\s+([^}]+?)\s*\}\}([\s\S]*?)\{\{\s*\/if\s*\}\}/gi, (m, cond, body) => {
      changed = true
      let c = String(cond).trim()
      let inverted = false
      if (c.startsWith('!')) { inverted = true; c = c.slice(1).trim() }
      let value = ''
      if (/^[.$]/.test(c)) value = String((ctx.vars && (ctx.vars[c.slice(1)] ?? '')) ?? '')
      else if (/^\{\{.*\}\}$/.test(c)) value = c
      else value = Object.prototype.hasOwnProperty.call(lower, c.toLowerCase()) ? String(lower[c.toLowerCase()] ?? '') : ''
      let truthy = !(value === '' || value === 'false' || value === 'off' || value === '0')
      if (inverted) truthy = !truthy
      const parts = body.split(/\{\{\s*else\s*\}\}/i)
      return truthy ? parts[0] : (parts[1] || '')
    })
    if (!changed) break
  }
  // 参数宏
  s = s.replace(/\{\{\s*roll\s*(?:::|:|\s)\s*([^}]+?)\s*\}\}/gi, (m, formula) => rollFormula(formula))
  s = s.replace(/\{\{\s*roll\s*\}\}/gi, () => String(1 + Math.floor(Math.random() * 20)))
  const pickItems = (raw) => {
    const str = String(raw || '')
    const parts = str.includes('::') ? str.split('::') : (str.includes('|') ? str.split('|') : str.split(','))
    return parts.map((x) => x.trim()).filter(Boolean)
  }
  s = s.replace(/\{\{\s*(random|pick)\s*(?:::|:)\s*([^}]*?)\s*\}\}/gi, (m, kind, raw) => {
    const arr = pickItems(raw)
    return arr.length ? arr[Math.floor(Math.random() * arr.length)] : ''
  })
  s = s.replace(/\{\{\s*newline(?:\s*::\s*([^}]+?))?\s*\}\}/gi, (m, n) => '\n'.repeat(Math.max(0, Math.min(50, Number(n) || 1))))
  s = s.replace(/\{\{\s*space(?:\s*::\s*([^}]+?))?\s*\}\}/gi, (m, n) => ' '.repeat(Math.max(0, Math.min(200, Number(n) || 1))))
  s = s.replace(/\{\{\s*reverse\s*::\s*([^}]*?)\s*\}\}/gi, (m, v) => Array.from(String(v)).reverse().join(''))
  s = s.replace(/\{\{\s*banned\s*::[^}]*\}\}/gi, '')
  s = s.replace(/\{\{\s*hasExtension\s*::[^}]*\}\}/gi, 'false')
  s = s.replace(/\{\{\s*(?:greeting|charFirstMessage)\s*(?:::\s*(\d+))?\s*\}\}/gi, (m, n) => {
    const i = Number(n) || 0
    return i === 0 ? String(ctx.firstMes || '') : String((ctx.alternateGreetings || [])[i - 1] || '')
  })
  s = s.replace(/\{\{\s*time(?:\s*::\s*([^}]+?))?\s*\}\}/gi, (m, spec) => {
    const t = spec ? /^UTC([+-]\d+)$/i.exec(String(spec).trim()) : null
    if (!t) return variables.time
    const d = new Date((ctx.nowMs || Date.now()) + Number(t[1]) * 3600000)
    return pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes())
  })
  s = s.replace(/\{\{\s*date\s*\}\}/gi, () => fmt('YYYY-MM-DD'))
  s = s.replace(/\{\{\s*weekday\s*\}\}/gi, () => weekdays[now.getDay()])
  s = s.replace(/\{\{\s*isotime\s*\}\}/gi, () => fmt('HH:mm'))
  s = s.replace(/\{\{\s*isodate\s*\}\}/gi, () => fmt('YYYY-MM-DD'))
  s = s.replace(/\{\{\s*datetimeformat\s*::\s*([^}]+?)\s*\}\}/gi, (m, f) => fmt(f))
  s = s.replace(/\{\{\s*noop\s*\}\}/gi, '')
  // 简单宏（多跑几遍让宏里套宏也能展开）
  for (let pass = 0; pass < 3; pass++) {
    s = s.replace(/\{\{\s*([a-zA-Z_][\w-]*)\s*\}\}/g, (m, key) => {
      const k = key.toLowerCase()
      if (Object.prototype.hasOwnProperty.call(lower, k)) return lower[k] == null ? '' : String(lower[k])
      return m
    })
  }
  s = s.replace(/\{\{\s*([a-zA-Z_][\w-]*)\s*\}\}/g, (m, key) => (EMPTY_MACROS.has(key.toLowerCase()) ? '' : m))
  s = s.replace(/<START>/gi, '')
  return s
}

function entryList(book) {
  if (!book || typeof book !== 'object') return []
  if (Array.isArray(book.entries)) return book.entries
  return Object.values(book).filter((e) => e && typeof e === 'object')
}
function entryKeys(entry) {
  if (Array.isArray(entry.keys)) return entry.keys.map(String)
  if (Array.isArray(entry.key)) return entry.key.map(String)
  if (typeof entry.key === 'string') return entry.key.split(',').map((s) => s.trim())
  if (typeof entry.keys === 'string') return entry.keys.split(',').map((s) => s.trim())
  return []
}
function entrySecondary(entry) {
  if (Array.isArray(entry.secondary_keys)) return entry.secondary_keys.map(String)
  if (Array.isArray(entry.keysecondary)) return entry.keysecondary.map(String)
  return []
}
function matchesKey(text, key, regex, caseSensitive) {
  if (!key) return false
  if (regex) {
    try { return new RegExp(key, caseSensitive ? '' : 'i').test(text) } catch { return false }
  }
  return caseSensitive ? text.includes(key) : text.toLowerCase().includes(key.toLowerCase())
}

/** 扫世界书：constant 或关键词命中（选择性条目同时检查 secondary keys）。 */
export function scanWorldbook(book, messages, scanDepth = 4) {
  const entries = entryList(book)
  const scanText = messages.slice(-Math.max(1, scanDepth)).map((m) => String(m.content || '')).join('\n')
  const hits = []
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object' || entry.enabled === false || entry.disable === true) continue
    const ext = entry.extensions && typeof entry.extensions === 'object' ? entry.extensions : {}
    const keys = entryKeys(entry)
    const regex = !!(entry.use_regex ?? ext.use_regex)
    const cs = !!(entry.case_sensitive ?? ext.case_sensitive)
    if (!entry.constant) {
      if (!keys.length || !keys.some((k) => matchesKey(scanText, k, regex, cs))) continue
      const sec = entrySecondary(entry)
      if ((entry.selective || sec.length) && sec.length && !sec.some((k) => matchesKey(scanText, k, regex, cs))) continue
    }
    const prob = Number(entry.probability ?? ext.probability ?? 1)
    if (prob < 1 && Math.random() > prob) continue
    hits.push(entry)
  }
  hits.sort((a, b) => (Number(b.insertion_order ?? b.order ?? 100) || 0) - (Number(a.insertion_order ?? a.order ?? 100) || 0))
  return hits
}

/** 我们自己的默认预设（块顺序参考 AnimaVN / SillyTavern 的 Chat Completion 预设）。 */
export const DEFAULT_PRESET = {
  name: '默认预设',
  prompts: [
    { identifier: 'main', name: '主系统提示', role: 'system', marker: false, system_prompt: true, enabled: true,
      content: '你正在和 {{user}} 进行一场视觉小说（galgame）式的角色扮演。你要完全代入 {{char}}，用她的语气、性格和知识范围说话、行动，绝不能跳出角色，不要暴露自己是语言模型，也不要替 {{user}} 说话或决定 {{user}} 的想法。回复请使用中文。' },
    { identifier: 'charSystemPrompt', name: '角色系统提示', role: 'system', marker: true, enabled: true, content: '' },
    { identifier: 'worldInfoBefore', name: '世界书（前）', role: 'system', marker: true, enabled: true, content: '' },
    { identifier: 'charDescription', name: '角色描述', role: 'system', marker: true, enabled: true, content: '' },
    { identifier: 'charPersonality', name: '角色性格', role: 'system', marker: true, enabled: true, content: '' },
    { identifier: 'scenario', name: '场景', role: 'system', marker: true, enabled: true, content: '' },
    { identifier: 'personaDescription', name: '玩家人设', role: 'system', marker: true, enabled: true, content: '' },
    { identifier: 'worldInfoAfter', name: '世界书（后）', role: 'system', marker: true, enabled: true, content: '' },
    { identifier: 'dialogueExamples', name: '示例对话', role: 'system', marker: true, enabled: true, content: '' },
    { identifier: 'anima_sprite', name: '立绘/画面指令', role: 'system', marker: true, enabled: true, content: '' },
    { identifier: 'chatHistory', name: '对话历史', role: 'system', marker: true, enabled: true, content: '' },
    { identifier: 'jailbreak', name: '结尾指令', role: 'system', marker: false, enabled: true, content: '[提醒：继续以 {{char}} 的身份、语气和视角完成这一轮回复。只写 {{char}} 说出口的话，不写动作、旁白，不总结设定。一次回复一般不超过 6 行台词。]' },
  ],
  prompt_order: [{ order: [
    { identifier: 'main', enabled: true }, { identifier: 'charSystemPrompt', enabled: true },
    { identifier: 'worldInfoBefore', enabled: true }, { identifier: 'charDescription', enabled: true },
    { identifier: 'charPersonality', enabled: true }, { identifier: 'scenario', enabled: true },
    { identifier: 'personaDescription', enabled: true }, { identifier: 'worldInfoAfter', enabled: true },
    { identifier: 'dialogueExamples', enabled: true }, { identifier: 'anima_sprite', enabled: true },
    { identifier: 'chatHistory', enabled: true }, { identifier: 'jailbreak', enabled: true },
  ] }],
  formats: {
    scenario_format: '{{scenario}}',
    personality_format: '{{personality}}',
    wi_format: '{0}',
  },
}

/** 把导入的预设收敛成可用的形状（保留自定义块与顺序）。 */
export function normalizePreset(raw) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const sourcePrompts = Array.isArray(src.prompts) ? src.prompts : DEFAULT_PRESET.prompts
  const prompts = sourcePrompts.filter((p) => p && typeof p === 'object').map((p, i) => ({
    identifier: String(p.identifier || p.id || ('block-' + i)),
    name: String(p.name || p.identifier || ('块 ' + i)),
    role: String(p.role || 'system'),
    marker: !!p.marker,
    system_prompt: !!p.system_prompt,
    enabled: p.enabled !== false,
    content: typeof p.content === 'string' ? p.content : (typeof p.text === 'string' ? p.text : ''),
  }))
  if (!prompts.length) prompts.push(...DEFAULT_PRESET.prompts)
  let order = []
  const rawOrders = Array.isArray(src.prompt_order) ? src.prompt_order : []
  const first = rawOrders[0]
  if (first && Array.isArray(first.order)) {
    order = first.order
      .filter((o) => o && o.identifier)
      .map((o) => ({ identifier: String(o.identifier), enabled: o.enabled !== false }))
  }
  if (!order.length) order = prompts.map((p) => ({ identifier: p.identifier, enabled: p.enabled }))
  // 预设里新增但没进 order 的块补在最后
  for (const p of prompts) if (!order.some((o) => o.identifier === p.identifier)) order.push({ identifier: p.identifier, enabled: p.enabled })
  const formats = { ...DEFAULT_PRESET.formats, ...(src.formats && typeof src.formats === 'object' ? src.formats : {}) }
  return { name: String(src.name || '未命名预设').slice(0, 120), prompts, prompt_order: [{ order }], formats }
}

function worldText(hits, side, macro) {
  const list = hits.filter((e) => {
    const pos = e.position === 'after_char' || e.position === 'after_char_definition' ? 'after' : 'before'
    return pos === side
  })
  if (!list.length) return ''
  return list.map((e) => macro(e.content || '')).filter(Boolean).join('\n')
}

/**
 * 组装一次请求：按预设块顺序拼 system + 历史（带预算裁剪） + 统计信息（供调试台看）。
 * @returns {{system:string, messages:Array, stats:object}}
 */
export function assemblePrompt({ card, messages, settings = {}, user = '漂泊者同学', maxContext, preset } = {}) {
  const now = timeContext()
  const ctx = {
    user, char: card?.name || '角色',
    description: card?.description || '', personality: card?.personality || '', scenario: card?.scenario || '',
    system: card?.systemPrompt || '', mesExample: card?.mesExample || '', firstMes: card?.firstMes || '',
    postHistory: card?.postHistoryInstructions || '', alternateGreetings: card?.alternateGreetings || [],
    creatorNotes: card?.creatorNotes || '', version: card?.version || '',
    messages: Array.isArray(messages) ? messages : [], nowMs: Date.now(),
    persona: user, ...now,
  }
  const macro = (text) => applyMacros(text, ctx)
  const format = buildFormatInstructions({
    sprites: (card?.sprites || []).map((s) => s.label).filter(Boolean),
    scenes: (card?.scenes || []).map((s) => s.label).filter(Boolean),
    musics: (card?.bgms || []).map((s) => s.label).filter(Boolean),
  })
  const hits = scanWorldbook(card?.characterBook, messages || [], Number(card?.characterBook?.scan_depth) || 4)
  const beforeText = worldText(hits, 'before', macro)
  const afterText = worldText(hits, 'after', macro)
  const P = normalizePreset(preset || DEFAULT_PRESET)
  const byId = new Map(P.prompts.map((p) => [p.identifier, p]))
  const markerText = (id) => {
    switch (id) {
      case 'charSystemPrompt': return macro(card?.systemPrompt || '')
      case 'worldInfoBefore': return beforeText
      case 'charDescription': return card?.id === 'dania' ? '' : (card?.name ? '你是「' + card.name + '」。' + (card.description ? '\n' + macro(card.description) : '') : '')
      case 'charPersonality': return card?.id === 'dania' ? '' : (card?.personality ? macro(card.personality) : '')
      case 'scenario': return card?.id === 'dania' ? '' : (card?.scenario ? applyMacros(String(P.formats.scenario_format || '{{scenario}}').replace(/\{0\}/g, '{{scenario}}'), ctx) : '')
      case 'personaDescription': return user
      case 'worldInfoAfter': return afterText
      case 'dialogueExamples': return macro(card?.mesExample || '')
      case 'anima_sprite': return format
      case 'chatHistory': return ''
      default: return ''
    }
  }
  const blocks = []
  const included = new Set()
  const push = (name, identifier, text) => {
    if (!text) return
    blocks.push({ name, identifier, text, tokens: estimateTokens(text) })
  }
  for (const item of P.prompt_order[0].order) {
    const def = byId.get(item.identifier)
    if (!def) { if (markerText(item.identifier)) push(item.identifier, item.identifier, markerText(item.identifier)); continue }
    if (item.enabled === false || def.enabled === false) continue
    const text = def.marker ? markerText(def.identifier) : macro(def.content)
    if (!text) continue
    included.add(def.identifier)
    push(def.name, def.identifier, text)
  }
  // AnimaVN 的做法：画面指令是插件块，预设里没有就自动补；角色系统提示同理
  if (!included.has('anima_sprite')) push('立绘/画面指令（自动补）', 'anima_sprite', format)
  if (!included.has('charSystemPrompt') && card?.systemPrompt) push('角色系统提示（自动补）', 'charSystemPrompt', macro(card.systemPrompt))
  const system = blocks.map((b) => b.text).join('\n\n')

  const budget = Math.max(1024, Number(maxContext ?? settings.maxContext) || 16384)
  const reserve = Math.max(256, Math.min(2048, Number(settings.maxTokens) || 900))
  const systemTokens = estimateTokens(system)
  let history = (Array.isArray(messages) ? messages : []).slice(-(Number(settings.maxMessages) || GALGAME_LIMITS.maxMessages))
  let historyTokens = history.reduce((sum, m) => sum + estimateTokens(m.content) + 6, 0)
  let dropped = 0
  while (history.length > 1 && systemTokens + historyTokens + reserve > budget) {
    history = history.slice(1)
    dropped += 1
    historyTokens = history.reduce((sum, m) => sum + estimateTokens(m.content) + 6, 0)
  }
  return {
    system,
    messages: history,
    stats: {
      systemTokens,
      historyTokens,
      totalTokens: systemTokens + historyTokens,
      budget,
      reserve,
      dropped,
      blocks,
      worldHits: hits.map((e) => ({ comment: String(e.comment || e.name || ''), keys: entryKeys(e), tokens: estimateTokens(e.content || ''), position: e.position || 'before_char' })),
      messageCount: history.length,
    },
  }
}
