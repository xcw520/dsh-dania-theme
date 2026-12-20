import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'

// DSH treats a system message as a full snapshot. Combine the game’s prompt
// fragments once so a late instruction cannot replace the character card.
export function gameMessages(input, provider, model) {
  const prompt = []
  const turns = []
  for (const { role, name, content } of input) {
    if (!content) continue
    if (role === 'system') {
      prompt.push(name ? name + ': ' + content : content)
      continue
    }
    if (role !== 'assistant' && role !== 'user') throw new Error('不支持的消息角色')
    turns.push({
      id: randomUUID(), role, content: [{ type: 'text', text: content }],
      ...(role === 'assistant' ? { source: { kind: 'model', provider, model } } : {}),
    })
  }
  if (prompt.length) turns.unshift({
    id: randomUUID(), role: 'system', source: { kind: 'system-prompt' },
    content: [{ type: 'text', text: prompt.join('\n\n') }],
  })
  return turns
}

// Only the spawned AnimaVN process receives this short-lived credential.
export async function openGameBridge(getLlm, getModel, readBody) {
  const token = randomUUID()
  const server = createServer(async (req, res) => {
    if (req.headers.authorization !== 'Bearer ' + token || req.method !== 'POST' || req.url !== '/') {
      res.writeHead(403).end()
      return
    }
    const controller = new AbortController()
    res.on('close', () => controller.abort())
    res.setHeader('Content-Type', 'application/x-ndjson')
    const send = data => res.write(JSON.stringify(data) + '\n')
    try {
      const { messages } = JSON.parse(await readBody(req, 16 * 1024 * 1024))
      const { provider, model } = getModel()
      const llm = getLlm()
      if (!llm?.stream || !provider || !model) throw new Error('请先在 DSH 会话中选择可用模型，或切换自定义 API')
      if (!messages) {
        send({ model: provider + ' / ' + model })
      } else {
        let hasText = false
        const options = { provider, model, messages: gameMessages(messages, provider, model), signal: controller.signal }
        for await (const chunk of llm.stream(options)) {
          if (controller.signal.aborted) break
          if (chunk.type === 'text-delta' && chunk.text) {
            send({ text: chunk.text })
            hasText = true
          }
          if (chunk.type === 'finish') {
            const reason = chunk.reason
            if (reason?.kind === 'error' || reason?.kind === 'aborted') {
              throw new Error(reason.failure?.message || reason.failure?.code || 'DSH 模型请求未完成')
            }
            break
          }
        }
        if (!hasText) throw new Error('DSH 模型没有返回正文')
      }
      send({ done: true })
    } catch (err) {
      if (!res.destroyed) send({ error: err.message || 'DSH 模型调用失败' })
    } finally {
      res.end()
    }
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return {
    env: { ANIMAVN_DSH_PORT: String(server.address().port), ANIMAVN_DSH_TOKEN: token },
    close() { server.close(); server.closeAllConnections() },
  }
}
