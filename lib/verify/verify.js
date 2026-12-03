// dsh-dania · 模型鉴别
//
// 原理：让模型「凭第一反应」写几百个 1..355 的整数。每个模型的数字分布
// （区间偏好、末位、分块形态）相对稳定，像笔迹。把回复和 ModelBank 的参考
// 指纹库比对，就能看出背后到底是哪个模型。
//
// 算法核心（lib/verify/core.js）来自 ModelBank 的开源参考实现，MIT，
// Copyright (c) 2026 xqy2006，见 LICENSE-reference.txt。
// 参考指纹库（bank.json / rk.bin）不随插件分发，首次使用时从 modelbank.ai
// 下载并缓存在本地，只用于比对，不上传任何内容。

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import './core.js'

const MBV = globalThis.MBV
const SITE = 'https://modelbank.ai'
const TTL_MS = 7 * 24 * 60 * 60 * 1000
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) dsh-dania-verify'

const DEFAULT_DIR = process.env.DANIA_VERIFY_DIR
  || path.join(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'), 'dania-verify')

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null }
}

function writeJson(file, value) {
  const tmp = file + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(value), 'utf8')
  fs.renameSync(tmp, file)
}

export function createVerifier(options = {}) {
  const dir = options.dir || DEFAULT_DIR
  let data = null          // { bank, rk, built, models }
  let loading = null
  let lastError = ''

  function paths() {
    return {
      dir,
      meta: path.join(dir, 'meta.json'),
      bank: path.join(dir, `bank.json`),
      rk: path.join(dir, `rk.bin`),
    }
  }

  /** 读页面里的 vf-cfg，拿到当前指纹库与 ranker 的地址 */
  async function discover() {
    const res = await fetch(SITE + '/zh/verify', {
      headers: { 'user-agent': UA, accept: 'text/html' },
      signal: AbortSignal.timeout(20000),
    })
    if (!res.ok) throw new Error('modelbank.ai 返回 HTTP ' + res.status)
    const html = await res.text()
    const m = html.match(/<script type="application\/json" id="vf-cfg">([\s\S]*?)<\/script>/)
    if (!m) throw new Error('页面结构变了，没找到指纹库地址')
    const cfg = JSON.parse(m[1])
    if (!cfg.bank) throw new Error('指纹库地址缺失')
    return {
      bank: new URL(cfg.bank, SITE).href,
      rk: cfg.rk ? new URL(cfg.rk, SITE).href : '',
      version: String(cfg.version || ''),
    }
  }

  async function download(url, file) {
    const res = await fetch(url, {
      headers: { 'user-agent': UA },
      signal: AbortSignal.timeout(60000),
    })
    if (!res.ok) throw new Error('下载失败 HTTP ' + res.status + '：' + url)
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.length < 1024) throw new Error('下载内容异常：' + url)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const tmp = file + '.download'
    fs.writeFileSync(tmp, buf)
    fs.renameSync(tmp, file)
    return buf.length
  }

  function loadFromDisk() {
    const p = paths()
    const meta = readJson(p.meta)
    if (!meta || !meta.fetchedAt) return null
    if (!fs.existsSync(p.bank) || !fs.existsSync(p.rk)) return null
    try {
      const bank = readJson(p.bank)
      if (!bank || !Array.isArray(bank.models)) return null
      const rkBuf = fs.readFileSync(p.rk)
      const rk = MBV.decodeRanker(
        rkBuf.buffer.slice(rkBuf.byteOffset, rkBuf.byteOffset + rkBuf.byteLength),
      )
      return { bank, rk, meta }
    } catch {
      return null
    }
  }

  /** 确保指纹库就绪：优先磁盘缓存，过期或缺文件才联网 */
  async function ensureData(force = false) {
    if (data && !force) return data
    if (loading && !force) return loading
    loading = (async () => {
      const p = paths()
      if (!force) {
        const cached = loadFromDisk()
        const fresh = cached && Date.now() - Number(cached.meta.fetchedAt) < TTL_MS
        if (fresh) {
          data = { bank: cached.bank, rk: cached.rk, meta: cached.meta }
          return data
        }
      }
      const cfg = await discover()
      fs.mkdirSync(p.dir, { recursive: true })
      const bankBytes = await download(cfg.bank, p.bank)
      const rkBytes = cfg.rk ? await download(cfg.rk, p.rk) : 0
      if (!rkBytes) throw new Error('这个版本的 ModelBank 没有提供评分器')
      const meta = {
        bankUrl: cfg.bank,
        rkUrl: cfg.rk,
        siteVersion: cfg.version,
        bankBytes,
        rkBytes,
        fetchedAt: Date.now(),
      }
      writeJson(p.meta, meta)
      const loaded = loadFromDisk()
      if (!loaded) throw new Error('指纹库加载失败')
      data = { bank: loaded.bank, rk: loaded.rk, meta }
      lastError = ''
      return data
    })().catch((err) => {
      lastError = String((err && err.message) || err).slice(0, 240)
      throw err
    }).finally(() => {
      loading = null
    })
    return loading
  }

  function info() {
    const d = data
    return {
      ready: !!d,
      error: lastError,
      bank: d ? {
        built: d.bank.built,
        models: d.bank.models.length,
        families: [...new Set(d.bank.models.map((m) => m.f))].length,
      } : null,
      cacheDir: dir,
      fetchedAt: d && d.meta ? d.meta.fetchedAt : 0,
    }
  }

  /** 单次模型请求：把一道题发出去，收齐文本 */
  async function ask(llm, provider, model, q, maxTokens, signal) {
    const started = Date.now()
    let text = ''
    let reasoning = ''
    let usage = null
    let finish = null
    const stream = llm.stream({
      provider,
      model,
      system: q.system || undefined,
      messages: [{ role: 'user', content: [{ type: 'text', text: q.user }] }],
      maxTokens,
      signal,
    })
    for await (const chunk of stream) {
      if (!chunk || typeof chunk !== 'object') continue
      if (chunk.type === 'text-delta') text += chunk.text
      else if (chunk.type === 'reasoning-delta') reasoning += chunk.text
      else if (chunk.type === 'usage') usage = chunk.usage
      else if (chunk.type === 'finish') finish = chunk
    }
    if (finish && finish.reason && finish.reason.kind === 'error') {
      const f = finish.reason.failure || {}
      throw new Error(String(f.message || f.code || '模型请求失败'))
    }
    return { text, reasoning, usage, ms: Date.now() - started }
  }

  function familyScores(bank, probs) {
    const map = new Map()
    bank.models.forEach((m, i) => map.set(m.f, (map.get(m.f) || 0) + probs[i]))
    return [...map.entries()]
      .map(([f, p]) => ({ f, p }))
      .sort((a, b) => b.p - a.p)
  }

  function topModels(bank, probs, n) {
    return probs
      .map((p, i) => ({ id: bank.models[i].id, f: bank.models[i].f, p }))
      .sort((a, b) => b.p - a.p)
      .slice(0, n)
  }

  function familyProb(bank, probs, fam) {
    let s = 0
    bank.models.forEach((m, i) => { if (m.f === fam) s += probs[i] })
    return s
  }

  /** 声称的是不带日期的型号时，它的日期快照（-1017 这类）也算同一型号 */
  function claimGroup(bank, mi) {
    const id = bank.models[mi].id
    const out = [mi]
    bank.models.forEach((m, i) => {
      if (i === mi) return
      if (m.id.indexOf(id + '-') !== 0) return
      if (/^\d{3,8}$/.test(m.id.slice(id.length + 1))) out.push(i)
    })
    return out
  }

  /** 判定：一轮只给线索，两轮以上才按 ModelBank 的「两轮都对不上」口径下结论 */
  function judge(bank, claim, rounds, merged, shape) {
    const mc = MBV.matchClaim(bank, claim)
    const th = bank.th
    const fam = mc.family
    const rs = (rounds || []).filter((r) => r && r.probs)
    const n = rs.length
    const famPs = rs.map((r) => (fam ? familyProb(bank, r.probs, fam) : 0))
    const famP = n ? Math.max.apply(null, famPs) : 0

    if (shape && shape.notLM) {
      return {
        kind: 'notlm',
        text: '这些数字不像语言模型写的（可能是程序生成，或被中途处理过）。',
        claim: mc, famP, famPs,
      }
    }
    if (!fam || !mc.familyInBank) {
      return {
        kind: 'unknownfam',
        text: '指纹库没有收录这个模型的家族，结果只能当参考。',
        claim: mc, famP, famPs,
      }
    }

    const bad = famPs.filter((p) => p < th.family_bad).length
    const low = famPs.filter((p) => p < th.family_suspicious).length

    if (mc.model != null) {
      const pm = merged
        ? claimGroup(bank, mc.model).reduce((s, i) => s + (merged[i] || 0), 0)
        : 0
      if (bad === n && n >= 2) {
        return {
          kind: 'bad2',
          text: '两轮都和声称的 ' + bank.models[mc.model].id + ' 对不上，不像这个模型。',
          claim: mc, famP, famPs,
        }
      }
      if (bad >= 1) {
        return {
          kind: 'bad1',
          text: '有一轮和声称的模型对不上。单轮只算线索，建议再测一次。',
          claim: mc, famP, famPs,
        }
      }
      if (low === n) {
        return {
          kind: 'famsus',
          text: '和 ' + fam + ' 家族的吻合度偏低，建议再做两轮确认。',
          claim: mc, famP, famPs,
        }
      }
      if (pm >= th.model_suspicious) {
        return {
          kind: 'ok',
          text: '与声称的 ' + bank.models[mc.model].id + ' 相符。',
          claim: mc, famP, famPs,
        }
      }
      return {
        kind: 'modelsus',
        text: '属于 ' + fam + ' 家族，但和声称的具体型号不太像，可能是同家族的其他型号。',
        claim: mc, famP, famPs,
      }
    }

    // 具体型号没收录：只能确认到家族
    if (bad >= 1) {
      return {
        kind: 'unlisted',
        text: '指纹和 ' + fam + ' 家族对不上。型号本身没收录，这个结论只算提示。',
        claim: mc, famP, famPs,
      }
    }
    return {
      kind: 'okfam',
      text: '属于 ' + fam + ' 家族；具体型号（' + claim + '）不在指纹库，只能确认到家族。',
      claim: mc, famP, famPs,
    }
  }

  /**
   * 跑一次鉴别。
   * @param {{ llm: any, provider: string, model: string, rounds?: number,
   *           maxTokens?: number, signal?: AbortSignal,
   *           onProgress?: (p: { step: string, done: number, total: number }) => void }} opts
   */
  async function run(opts) {
    const { llm, provider, model, rounds = 1 } = opts
    if (!llm || typeof llm.stream !== 'function') throw new Error('DSH 的模型服务不可用')
    if (!provider || !model) throw new Error('没有拿到当前对话的模型')
    const total = Math.max(1, Math.min(3, Number(rounds) || 1))
    const maxTokens = Math.max(2000, Math.min(32000, Number(opts.maxTokens) || 8000))

    opts.onProgress && opts.onProgress({ step: 'bank', done: 0, total })
    const d = await ensureData()

    const qs = MBV.challenges(total)
    const answers = []
    const roundsInfo = []
    for (let i = 0; i < qs.length; i++) {
      const q = qs[i]
      opts.onProgress && opts.onProgress({ step: 'ask', done: i, total })
      const r = await ask(llm, provider, model, q, maxTokens, opts.signal)
      const nums = MBV.parse(r.text)
      answers.push(r.text)
      roundsInfo.push({
        count: q.count,
        lang: q.lang,
        numbers: nums.length,
        chars: r.text.length,
        ms: r.ms,
        usage: r.usage,
        truncated: r.text.length < 40 || nums.length < Math.max(80, Math.ceil(0.55 * q.count)),
      })
    }

    const scored = MBV.rank(d.rk, answers, qs.map((q) => q.count), d.bank.shape)
    if (!scored || !scored.probs) {
      return {
        ok: false,
        error: '模型没有写出足够的有效数字（需要一段 1..355 的整数序列）',
        provider,
        model,
        rounds: roundsInfo,
      }
    }

    // 每轮单独打分：一轮只够认家族，两轮以上才能说「都对不上」
    const perRound = answers.map((a, i) => MBV.rank(d.rk, [a], [qs[i].count], d.bank.shape))
    const verdict = judge(d.bank, opts.claim || model, perRound, scored.probs, scored.shape)
    return {
      ok: true,
      provider,
      model,
      claim: opts.claim || model,
      at: Date.now(),
      rounds: roundsInfo,
      valid: scored.valid,
      shape: scored.shape,
      verdict,
      families: familyScores(d.bank, scored.probs).slice(0, 5),
      top: topModels(d.bank, scored.probs, 5),
      bank: { built: d.bank.built, models: d.bank.models.length },
    }
  }

  /** 指纹库里可选的型号，用于「对照型号」下拉 */
  function listModels() {
    if (!data) return []
    return data.bank.models.map((m) => ({ id: m.id, f: m.f }))
  }

  /** 强制重新下载参考指纹库；下载失败时旧缓存不动 */
  async function refresh() {
    try {
      await ensureData(true)
      return { ok: true, ...info() }
    } catch (err) {
      return { ok: false, error: lastError || String((err && err.message) || err), ...info() }
    }
  }

  return { ensureData, info, run, refresh, listModels, dir }
}
