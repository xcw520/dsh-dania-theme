// Galgame 后端自检：对话存盘、DSH llm、自定义 OpenAI 兼容 / Anthropic 连接。
// 运行：node --test tools/galgame.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { deflateRawSync } from 'node:zlib'
import { mkdtempSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { createGalgame, GALGAME_MOUNT } from '../lib/galgame-server.js'
import { assemblePrompt, applyMacros } from '../lib/galgame-prompt.js'

const freshHome = () => mkdtempSync(join(tmpdir(), 'dania-galgame-test-'))

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) { reject(new Error('too large')); return }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function makeGal(options = {}) {
  const llmCalls = []
  const llm = {
    async *stream(opts) {
      llmCalls.push(opts)
      if (String(opts.system || '').includes('视觉小说导播')) {
        yield { type: 'text-delta', text: '{"lines":[{"i":1,"speaker":"char","emotion":"微笑","scene":"仲夏午后","music":"坠入虚无"}]}' }
        yield { type: 'finish', reason: { kind: 'stop' } }
        return
      }
      yield { type: 'text-delta', text: '[表情:微笑]\n「你好呀，漂泊者同学。」' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const gal = createGalgame({
    dshHome: options.home || freshHome(),
    getLlm: () => (options.brokenLlm ? null : llm),
    getModel: () => options.model || { provider: 'mock-provider', model: 'mock-model' },
    readBody,
    log: () => {},
  })
  return { gal, llmCalls }
}

function call(gal, sub, { method = 'GET', body } = {}) {
  return new Promise((resolve) => {
    const res = {
      statusCode: 200,
      writeHead(code) { this.statusCode = code },
      end(data) {
        let parsed = null
        try { parsed = data ? JSON.parse(String(data)) : null } catch {}
        resolve({ status: this.statusCode, body: parsed })
      },
    }
    const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))]
    const req = {
      method,
      url: GALGAME_MOUNT + sub,
      headers: { host: '127.0.0.1:1' },
      on(event, cb) { if (event === 'data') chunks.forEach(cb); if (event === 'end') cb(); return req },
      destroy() {},
    }
    gal.handle(req, res)
  })
}

async function startMockHttp(handler) {
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    let body = null
    try { body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null } catch {}
    const out = await handler(req, body)
    res.writeHead(out.status || 200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(out.body ?? {}))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { server, port: server.address().port }
}

test('DSH llm：聊天、历史、存盘与重置', async () => {
  const { gal, llmCalls } = makeGal()
  const st = await call(gal, '/status')
  assert.equal(st.body.dsh.model, 'mock-model')
  assert.equal(st.body.settings.source, 'dsh')

  const first = await call(gal, '/chat/send', { method: 'POST', body: { text: '你好' } })
  assert.equal(first.body.ok, true)
  assert.match(first.body.reply, /你好呀/)
  assert.equal(first.body.chat.messages.length, 2)
  assert.equal(llmCalls.length, 1)
  assert.match(llmCalls[0].system, /达妮娅/)
  assert.equal(llmCalls[0].provider, 'mock-provider')
  assert.equal(llmCalls[0].messages[0].role, 'user')
  assert.equal(llmCalls[0].messages[0].content[0].text, '你好')

  await call(gal, '/chat/send', { method: 'POST', body: { text: '再来一句' } })
  assert.equal(llmCalls.length, 2)
  const roles = llmCalls[1].messages.map((m) => m.role)
  assert.deepEqual(roles, ['user', 'assistant', 'user'])
  assert.equal(llmCalls[1].messages[1].source.kind, 'model')

  const saved = await call(gal, '/chat/save', { method: 'POST', body: { scene: '晨曦的泡', sprite: 'greet' } })
  assert.equal(saved.body.chat.scene, '晨曦的泡')
  const got = await call(gal, '/chat')
  assert.equal(got.body.chat.sprite, 'greet')

  const reset = await call(gal, '/chat/reset', { method: 'POST' })
  assert.equal(reset.body.chat.messages.length, 0)

  const bad = await call(gal, '/chat/send', { method: 'POST', body: { text: '' } })
  assert.equal(bad.body.ok, false)
})

test('打开失败与空回复都给可读错误', async () => {
  const broken = makeGal({ brokenLlm: true })
  const res = await call(broken.gal, '/chat/send', { method: 'POST', body: { text: '在吗' } })
  assert.equal(res.body.ok, false)
  assert.match(res.body.error, /llm/)

  const noModel = makeGal({ model: { provider: '', model: '' } })
  const res2 = await call(noModel.gal, '/chat/send', { method: 'POST', body: { text: '在吗' } })
  assert.equal(res2.body.ok, false)
  assert.match(res2.body.error, /模型/)
})

test('自定义 OpenAI 兼容连接：保存、测试、切换、对话', async () => {
  let authSeen = ''
  let modelSeen = ''
  let chatBody = null
  const { server, port } = await startMockHttp(async (req, body) => {
    authSeen = req.headers.authorization || ''
    if (req.url === '/v1/models') return { body: { data: [] } }
    if (req.url === '/v1/chat/completions') { chatBody = body; modelSeen = body?.model || ''; return { body: { choices: [{ message: { content: '[表情:得意]\n「自定义连接来了。」' } }] } } }
    return { status: 404, body: {} }
  })
  try {
    const { gal } = makeGal()
    const created = await call(gal, '/connections', {
      method: 'POST',
      body: { name: 'MockAPI', apiType: 'openai_compatible', baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'test-key', model: 'mock-model' },
    })
    assert.equal(created.body.ok, true)
    const id = created.body.id
    assert.ok(id)
    const list = await call(gal, '/connections')
    assert.equal(list.body.connections[0].hasKey, true)
    assert.equal('apiKey' in list.body.connections[0], false)

    const tested = await call(gal, '/connections/test', { method: 'POST', body: { id } })
    assert.equal(tested.body.ok, true)

    await call(gal, '/settings', { method: 'POST', body: { source: 'custom', connectionId: id, temperature: 0.6 } })
    const sent = await call(gal, '/chat/send', { method: 'POST', body: { text: '测试自定义' } })
    assert.equal(sent.body.ok, true)
    assert.match(sent.body.reply, /自定义连接来了/)
    assert.equal(authSeen, 'Bearer test-key')
    assert.equal(modelSeen, 'mock-model')
    assert.equal(chatBody.messages[0].role, 'system')
    assert.match(chatBody.messages[0].content, /达妮娅/)
    assert.equal(chatBody.messages[1].role, 'user')
    assert.equal(chatBody.temperature, 0.6)
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})

test('自定义 Anthropic 连接：请求头与消息格式', async () => {
  let seen = null
  const { server, port } = await startMockHttp(async (req, body) => {
    if (req.url === '/v1/models') return { body: { data: [] } }
    if (req.url === '/v1/messages') {
      seen = { headers: req.headers, body }
      return { body: { content: [{ type: 'text', text: '[表情:微笑]\n「Anthropic 也通了。」' }] } }
    }
    return { status: 404, body: {} }
  })
  try {
    const { gal } = makeGal()
    const created = await call(gal, '/connections', {
      method: 'POST',
      body: { name: 'MockClaude', apiType: 'anthropic', baseUrl: `http://127.0.0.1:${port}`, apiKey: 'sk-test', model: 'claude-test' },
    })
    const id = created.body.id
    const tested = await call(gal, '/connections/test', { method: 'POST', body: { id } })
    assert.equal(tested.body.ok, true)

    await call(gal, '/settings', { method: 'POST', body: { source: 'custom', connectionId: id } })
    const sent = await call(gal, '/chat/send', { method: 'POST', body: { text: '你好' } })
    assert.equal(sent.body.ok, true)
    assert.match(sent.body.reply, /Anthropic 也通了/)
    assert.equal(seen.headers['x-api-key'], 'sk-test')
    assert.ok(seen.headers['anthropic-version'])
    assert.match(seen.body.system, /达妮娅/)
    assert.equal(seen.body.messages[0].role, 'user')
    assert.equal(seen.body.messages[0].content, '你好')
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})

test('多存档：新对话、分叉、上一版/下一版、重来、列表与删除', async () => {
  const { gal } = makeGal()
  const created = await call(gal, '/chats/new', { method: 'POST', body: { cardId: 'dania' } })
  assert.equal(created.body.ok, true)
  const chatId = created.body.chat.id
  assert.equal(created.body.chat.messages.length, 1) // 开场白
  assert.match(created.body.chat.messages[0].content, /\[场景:/)

  const sent = await call(gal, '/chat/send', { method: 'POST', body: { text: '你好' } })
  assert.equal(sent.body.ok, true)
  assert.equal(sent.body.chat.messages.length, 3)

  const regen = await call(gal, '/chat/regenerate', { method: 'POST' })
  assert.equal(regen.body.ok, true)
  const lastAssistant = regen.body.chat.messages[regen.body.chat.messages.length - 1]
  assert.equal(lastAssistant.variants.length, 2)
  assert.equal(lastAssistant.variantIndex, 1)

  const prev = await call(gal, '/chat/variant', { method: 'POST', body: { dir: -1 } })
  assert.equal(prev.body.ok, true)
  assert.equal(prev.body.reply, lastAssistant.variants[0])
  const next = await call(gal, '/chat/variant', { method: 'POST', body: { dir: 1 } })
  assert.equal(next.body.reply, lastAssistant.variants[1])

  const branch = await call(gal, '/chat/branch', { method: 'POST', body: { index: 1 } })
  assert.equal(branch.body.ok, true)
  assert.notEqual(branch.body.chat.id, chatId)
  assert.equal(branch.body.chat.messages.length, 2)
  assert.match(branch.body.chat.title, /分支/)

  const list = await call(gal, '/chats')
  assert.equal(list.body.chats.length, 2)
  assert.equal(list.body.currentId, branch.body.chat.id)

  const back = await call(gal, '/chats/switch', { method: 'POST', body: { id: chatId } })
  assert.equal(back.body.chat.id, chatId)
  const del = await call(gal, '/chats/delete', { method: 'POST', body: { id: chatId } })
  assert.equal(del.body.ok, true)
  const list2 = await call(gal, '/chats')
  assert.equal(list2.body.chats.length, 1)
})

test('素材库：内置达妮娅 + AnimaVN 角色卡/场景/音乐（如有）', async () => {
  const realHome = process.env.DSH_HOME || join(homedir(), '.dsh')
  const gal = createGalgame({
    dshHome: realHome,
    getLlm: () => null,
    getModel: () => ({ provider: 'p', model: 'm' }),
    readBody,
    log: () => {},
  })
  const res = await call(gal, '/library')
  const cards = res.body.cards
  const dania = cards.find((c) => c.id === 'dania')
  assert.ok(dania, 'builtin Dania card')
  assert.equal(dania.sprites.length, 20)
  assert.ok(dania.scenes.length >= 5)
  assert.ok(dania.bgms.length >= 2)
  assert.match(dania.firstMes, /\[场景:/)
  assert.ok(dania.scenes.every((s) => /^(\/dsh-dania\/|\/dsh-dania\/api\/galgame\/library-file\?p=)/.test(s.url)))

  const dbg = await call(gal, '/debug?cardId=dania')
  assert.match(dbg.body.system, /达妮娅/)
  assert.match(dbg.body.system, /\[表情:/)
  assert.match(dbg.body.system, /\[场景:/)

  const anima = cards.filter((c) => c.id.startsWith('animavn-'))
  for (const card of anima) {
    assert.ok(card.scenes.length > 0, card.id + ' scenes')
    assert.ok(card.sprites.length > 0, card.id + ' sprites')
  }
})

test('角色卡：导入酒馆 JSON、编辑保存、导出 V2', async () => {
  const { gal } = makeGal()
  const tavern = {
    spec: 'chara_card_v2', spec_version: '2.0',
    data: { name: '测试角色', description: '描述', personality: '性格', scenario: '场景', first_mes: '[表情:微笑]\n「测试开场」', mes_example: '', system_prompt: '', post_history_instructions: '', alternate_greetings: ['备用开场'], tags: ['测试'], creator: 'tester', character_version: 'v1' },
  }
  const imported = await call(gal, '/cards/import', { method: 'POST', body: { name: 'test.json', data: Buffer.from(JSON.stringify(tavern)).toString('base64') } })
  assert.equal(imported.body.ok, true)
  assert.equal(imported.body.card.name, '测试角色')
  assert.ok(imported.body.card.id.startsWith('user-'))
  const id = imported.body.card.id

  const lib = await call(gal, '/library')
  assert.ok(lib.body.cards.some((c) => c.id === id))

  const edited = await call(gal, '/cards/save', { method: 'POST', body: { card: { ...imported.body.card, name: '改过的名字' } } })
  assert.equal(edited.body.card.name, '改过的名字')
  const dbg = await call(gal, '/debug?cardId=' + id)
  assert.match(dbg.body.system, /改过的名字/)

  const exported = await call(gal, '/cards/export?id=' + id)
  assert.equal(exported.body.card.spec, 'chara_card_v2')
  assert.equal(exported.body.card.data.name, '改过的名字')
  assert.equal(exported.body.card.data.first_mes, imported.body.card.firstMes)

  const del = await call(gal, '/cards/delete', { method: 'POST', body: { id } })
  assert.equal(del.body.removed, true)
})

test('提示词组装：宏、世界书命中、Token 预算裁剪', () => {
  const card = {
    id: 'x', name: '莉娅', description: '{{char}} 是测试角色，喜欢 {{user}}。', personality: '', scenario: '', firstMes: '', mesExample: '', systemPrompt: '', postHistoryInstructions: '',
    characterBook: { entries: [
      { keys: ['蛋糕'], content: '她喜欢橘子蛋糕。', enabled: true },
      { keys: ['不存在'], content: '不应出现的内容', enabled: true },
    ] },
    sprites: [{ label: '微笑' }], scenes: [{ label: '教室' }], bgms: [{ label: '日常' }],
  }
  const r = assemblePrompt({ card, messages: [{ role: 'user', content: '今天做蛋糕吧' }], settings: { maxTokens: 300, maxContext: 4096 } })
  assert.match(r.system, /莉娅 是测试角色/)
  assert.match(r.system, /她喜欢橘子蛋糕/)
  assert.doesNotMatch(r.system, /不应出现的内容/)
  assert.equal(r.stats.worldHits.length, 1)
  assert.match(r.system, /微笑/)

  const long = Array.from({ length: 60 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: '很长的一段对话内容'.repeat(20) }))
  const trimmed = assemblePrompt({ card, messages: long, settings: { maxTokens: 300, maxContext: 1200 } })
  assert.ok(trimmed.stats.dropped > 0)
  assert.ok(trimmed.stats.totalTokens <= 1200)
  assert.ok(applyMacros('{{char}} 和 {{user}} 的 {{random:甲,乙}}', { char: 'A', user: 'B' }).includes('A'))
  assert.equal(applyMacros('{{if user}}有{{else}}无{{/if}}', { user: '' }), '无')
  assert.equal(applyMacros('{{if char}}有{{else}}无{{/if}}', { char: 'A' }), '有')
  assert.match(applyMacros('{{newline::3}}'), /^\n{3}$/)
  assert.match(applyMacros('{{date}}', { nowMs: 0 }), /^\d{4}-\d{2}-\d{2}$/)
  assert.equal(applyMacros('{{charPrompt}}', { system: 'SYS' }), 'SYS')
  assert.equal(applyMacros('{{charVersion}}', { version: 'v1.2' }), 'v1.2')
  assert.equal(applyMacros('{{// 注释}}正文'), '正文')
  assert.equal(applyMacros('{{lastUserMessage}}', { messages: [{ role: 'user', content: '你好' }] }), '你好')
  assert.equal(applyMacros('{{hasExtension::x}}'), 'false')
  assert.equal(applyMacros('{{greeting::1}}', { firstMes: '主', alternateGreetings: ['备用'] }), '备用')
})

test('预设：块开关影响提示词，导入/切换接口可用', async () => {
  const { gal } = makeGal()
  const got = await call(gal, '/presets')
  assert.equal(got.body.ok, true)
  assert.ok(got.body.preset.prompts.length > 0)
  const before = await call(gal, '/debug?cardId=dania')
  assert.match(before.body.system, /视觉小说（galgame）式的角色扮演/)

  const preset = JSON.parse(JSON.stringify(got.body.preset))
  const main = preset.prompts.find((p) => p.identifier === 'main')
  main.enabled = false
  const orderItem = preset.prompt_order[0].order.find((o) => o.identifier === 'main')
  orderItem.enabled = false
  const saved = await call(gal, '/presets/save', { method: 'POST', body: { id: got.body.currentId, preset } })
  assert.equal(saved.body.ok, true)
  const after = await call(gal, '/debug?cardId=dania')
  assert.doesNotMatch(after.body.system, /视觉小说（galgame）式的角色扮演/)
  assert.match(after.body.system, /立绘|表情/)

  const imported = await call(gal, '/presets/import', { method: 'POST', body: { name: 'x', data: Buffer.from(JSON.stringify(preset)).toString('base64') } })
  assert.ok(imported.body.id.startsWith('preset-'))
  const sel = await call(gal, '/presets/select', { method: 'POST', body: { id: imported.body.id } })
  assert.equal(sel.body.currentId, imported.body.id)
})

test('备份：导出包含对话/设置且不含 API Key，导入到新目录可恢复', async () => {
  const { gal } = makeGal()
  await call(gal, '/chats/new', { method: 'POST', body: { cardId: 'dania' } })
  const exported = await call(gal, '/backup/export')
  assert.equal(exported.body.ok, true)
  assert.equal(exported.body.data.format, 'dania-galgame-backup')
  assert.ok(exported.body.data.chats.length >= 1)
  assert.ok(exported.body.data.settings)
  assert.ok(exported.body.data.connections.every((c) => c.apiKey === ''))

  const { gal: gal2 } = makeGal()
  const imported = await call(gal2, '/backup/import', { method: 'POST', body: { data: exported.body.data } })
  assert.equal(imported.body.ok, true)
  assert.ok(imported.body.counts.chats >= 1)
  const chats = await call(gal2, '/chats')
  assert.ok(chats.body.chats.length >= 1)
  const settings = await call(gal2, '/status')
  assert.equal(settings.body.ok, true)
})

test('NovelAI 生图：mock 服务 zip 回包 → 存 CG、列出、删除', async () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
  const name = Buffer.from('image.png')
  const comp = deflateRawSync(png)
  const local = Buffer.alloc(30)
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8)
  local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(png.length, 22); local.writeUInt16LE(name.length, 26)
  const localPart = Buffer.concat([local, name, comp])
  const central = Buffer.alloc(46)
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(8, 10)
  central.writeUInt32LE(comp.length, 20); central.writeUInt32LE(png.length, 24); central.writeUInt16LE(name.length, 28); central.writeUInt32LE(0, 42)
  const centralPart = Buffer.concat([central, name])
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(1, 8); eocd.writeUInt16LE(1, 10); eocd.writeUInt32LE(centralPart.length, 12); eocd.writeUInt32LE(localPart.length, 16)
  const zip = Buffer.concat([localPart, centralPart, eocd])
  let seenAuth = ''
  const server = createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      if (req.url === '/ai/generate-image') {
        seenAuth = req.headers.authorization || ''
        res.writeHead(200, { 'content-type': 'application/zip' })
        res.end(zip)
      } else { res.writeHead(404); res.end('nope') }
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  try {
    const { gal } = makeGal()
    const cfg = await call(gal, '/image/config', { method: 'POST', body: { baseUrl: 'http://127.0.0.1:' + port, apiKey: 'test-key', model: 'nai-diffusion-5-curated', steps: 28, width: 1024, height: 1024 } })
    assert.equal(cfg.body.config.hasKey, true)
    const gen = await call(gal, '/image/generate', { method: 'POST', body: { prompt: '1girl, solo', scene: '教室', seed: 42 } })
    assert.equal(gen.body.ok, true)
    assert.equal(seenAuth, 'Bearer test-key')
    assert.equal(gen.body.cg.seed, 42)
    assert.equal(gen.body.cg.prompt, '1girl, solo')
    assert.match(gen.body.cg.negative, /lowres/)
    const list = await call(gal, '/cg')
    assert.equal(list.body.cg.length, 1)
    const del = await call(gal, '/cg/delete', { method: 'POST', body: { id: gen.body.cg.id } })
    assert.equal(del.body.removed, true)
    assert.equal((await call(gal, '/cg')).body.cg.length, 0)
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})

test('Decision 标注：用 DSH 模型逐句标注并写入消息，关闭后不再多问', async () => {
  const { gal, llmCalls } = makeGal()
  await call(gal, '/chats/new', { method: 'POST', body: { cardId: 'dania' } })
  await call(gal, '/settings', { method: 'POST', body: { source: 'dsh', decisionSource: 'dsh' } })
  const sent = await call(gal, '/chat/send', { method: 'POST', body: { text: '你好' } })
  assert.equal(sent.body.ok, true)
  assert.equal(llmCalls.length, 2)
  const msg = sent.body.chat.messages[sent.body.chat.messages.length - 1]
  assert.ok(Array.isArray(msg.annotations))
  assert.equal(msg.annotations[0].emotion, '微笑')
  assert.equal(msg.annotations[0].scene, '仲夏午后')
  assert.equal(msg.annotations[0].music, '坠入虚无')

  await call(gal, '/settings', { method: 'POST', body: { decisionSource: 'off' } })
  const before = llmCalls.length
  const sent2 = await call(gal, '/chat/send', { method: 'POST', body: { text: '再见' } })
  assert.equal(sent2.body.ok, true)
  assert.equal(llmCalls.length, before + 1)
})

test('多 TTS 引擎：OpenAI 兼容 /audio/speech 与 MiniMax /v1/t2a_v2', async () => {
  const seenPaths = []
  const server = createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      seenPaths.push(req.url)
      if (req.url === '/v1/audio/speech') {
        res.writeHead(200, { 'content-type': 'audio/wav' })
        res.end(Buffer.alloc(600, 1))
      } else if (req.url === '/v1/t2a_v2') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ base_resp: { status_code: 0 }, data: { audio: Buffer.alloc(600, 2).toString('hex') } }))
      } else { res.writeHead(404); res.end('nope') }
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  try {
    const { gal } = makeGal()
    const cfg = await call(gal, '/voice/config', { method: 'POST', body: { engine: 'openai', baseUrl: 'http://127.0.0.1:' + port + '/v1', apiKey: 'k', model: 'tts-1', voice: 'alloy' } })
    assert.equal(cfg.body.config.engine, 'openai')
    assert.equal(cfg.body.config.hasKey, true)
    const t1 = await call(gal, '/tts', { method: 'POST', body: { text: '你好' } })
    assert.equal(t1.body.ok, true)
    assert.match(t1.body.url, /tts-file\?name=[a-f0-9]{16}\.wav$/)

    const cfg2 = await call(gal, '/voice/config', { method: 'POST', body: { engine: 'minimax', baseUrl: 'http://127.0.0.1:' + port, apiKey: 'k', model: 'speech-2.8-hd', voice: 'v1' } })
    assert.equal(cfg2.body.config.engine, 'minimax')
    const t2 = await call(gal, '/tts', { method: 'POST', body: { text: '你好啊' } })
    assert.equal(t2.body.ok, true)
    assert.match(t2.body.url, /tts-file\?name=[a-f0-9]{16}\.mp3$/)
    assert.ok(seenPaths.includes('/v1/audio/speech'))
    assert.ok(seenPaths.includes('/v1/t2a_v2'))
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})

test('世界书：卡编辑器保存 character_book 后进入提示词', async () => {
  const { gal } = makeGal()
  const card = (await call(gal, '/library')).body.cards.find((c) => c.id === 'dania')
  const saved = await call(gal, '/cards/save', {
    method: 'POST',
    body: { card: { ...card, characterBook: { entries: [{ keys: ['蛋糕'], secondary_keys: [], content: '她喜欢橘子蛋糕。', constant: false, selective: false, enabled: true, insertion_order: 100, position: 'before_char', probability: 1 }] } } },
  })
  assert.equal(saved.body.ok, true)
  const back = (await call(gal, '/library')).body.cards.find((c) => c.id === 'dania')
  assert.equal(back.characterBook.entries[0].content, '她喜欢橘子蛋糕。')

  await call(gal, '/chats/new', { method: 'POST', body: { cardId: 'dania' } })
  await call(gal, '/chat/send', { method: 'POST', body: { text: '今天做蛋糕吧' } })
  const dbg = await call(gal, '/debug?cardId=dania')
  assert.match(dbg.body.system, /她喜欢橘子蛋糕。/)
  assert.ok(dbg.body.stats.worldHits.length >= 1)
})

test('连接缺 Key / 缺地址时给可读错误', async () => {
  const { gal } = makeGal()
  const bad = await call(gal, '/connections', { method: 'POST', body: { name: 'x', apiType: 'openai_compatible', baseUrl: '', apiKey: '', model: 'm' } })
  assert.equal(bad.body.ok, true)
  const id = bad.body.id
  await call(gal, '/settings', { method: 'POST', body: { source: 'custom', connectionId: id } })
  const sent = await call(gal, '/chat/send', { method: 'POST', body: { text: 'hi' } })
  assert.equal(sent.body.ok, false)
  assert.match(sent.body.error, /Key|地址/)
})
