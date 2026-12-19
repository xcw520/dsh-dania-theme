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
export function applyMacros(text, ctx = {}) {
  let s = String(text || '')
  if (!s.includes('{{')) return s
  const vars = {
    user: ctx.user, char: ctx.char,
    description: ctx.description, personality: ctx.personality, scenario: ctx.scenario,
    system: ctx.system, mes_example: ctx.mesExample, first_mes: ctx.firstMes,
    persona: ctx.persona || ctx.user, time: ctx.time, date: ctx.date, weekday: ctx.weekday,
    isotime: ctx.isotime, isodate: ctx.isodate, newline: '\n', trim: '',
  }
  for (let pass = 0; pass < 3; pass++) {
    s = s.replace(/\{\{\s*([a-zA-Z_][\w-]*)\s*\}\}/g, (m, key) => (Object.prototype.hasOwnProperty.call(vars, key) && vars[key] != null ? String(vars[key]) : m))
  }
  s = s.replace(/\{\{\s*random\s*:([^}]*)\}\}/gi, (m, list) => {
    const arr = list.split(',').map((x) => x.trim()).filter(Boolean)
    return arr.length ? arr[Math.floor(Math.random() * arr.length)] : ''
  })
  s = s.replace(/\{\{\s*pick\s*:([^}]*)\}\}/gi, (m, list) => {
    const arr = list.split(',').map((x) => x.trim()).filter(Boolean)
    return arr.length ? arr[Math.floor(Math.random() * arr.length)] : ''
  })
  s = s.replace(/\{\{\s*roll\s*:(\d*)d(\d+)\s*\}\}/gi, (m, a, b) => {
    const n = Math.max(1, Math.min(20, Number(a) || 1))
    const sides = Math.max(2, Math.min(1000, Number(b) || 6))
    let sum = 0
    for (let i = 0; i < n; i++) sum += 1 + Math.floor(Math.random() * sides)
    return String(sum)
  })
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
