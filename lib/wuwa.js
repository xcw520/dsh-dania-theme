// dsh-dania · 鸣潮助手（Host 侧）
//
// 只做本机单人使用：库街区登录、游戏/社区签到、体力与日常、活动卡池日历、唤取记录、声骸评分。
// 接口地址与请求格式参考 XutheringWavesUID / RoverSign 公开的调用方式，代码为独立实现。
// token 只保存在本机 %USERPROFILE%\.dsh\.dania-wuwa.json，不会通过任何接口返回给前端。

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawn } from 'node:child_process'

const KURO = 'https://api.kurobbs.com'
const GACHA_URL = 'https://gmserver-api.aki-game2.com/gacha/record/query'
const GAME_ID = 3
const SERVER_ID = '76402e5b20be2c39f095a152090afddc'
const KURO_VERSION = '3.5.0'
const IOS_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)  KuroGameBox/3.5.0'
const FORM = 'application/x-www-form-urlencoded; charset=utf-8'
const IMG_HOST_RE = /^https:\/\/[a-z0-9.-]+\.kurobbs\.com\//i
// 结晶波片自然回复：6 分钟 +1（240 满正好 24 小时）。库街区接口返回的是快照，
// cur 和 refreshTimeStamp 是同一时刻算出来的，可以用 refresh 反推快照时刻。
const ENERGY_STEP_MS = 6 * 60 * 1000
const POOL_TYPES = {
  1: '角色活动', 2: '武器活动', 3: '常驻角色', 4: '常驻武器', 5: '新手', 6: '新手自选', 7: '感恩自选',
}
// 常驻五星角色：角色活动池抽到这几位记为「歪」
const STANDARD_FIVE = ['鉴心', '卡卡罗', '安可', '维里奈', '凌阳']
const DEFAULT_SETTINGS = {
  autoSign: true,
  bbsSign: true,
  staminaRemind: true,
  threshold: 220,
  eventRemind: true,
  weightTpl: 'atk',
  dmgType: 'skill',
}

function now() { return Date.now() }
// 系统悬浮球（orb.ps1）不跑前端代码，台词文字在这里也存一份
const LINE_TEXT = {
  'ww-stamina1': '结晶波片快满啦，再不用掉就要溢出来咯。', 'ww-stamina2': '体力满了哦……我可是提醒过你的。',
  'ww-stamina3': '刷完啦？那我也可以歇会儿了吧。', 'ww-daily1': '今天的活跃度还没做满，别忘了哦。',
  'ww-daily2': '日常全做完了？嗯哼，还挺勤快的嘛。', 'ww-weekly1': '周本还没打完，明天就要重置啦。',
  'ww-sign1': '签到帮你签好了，奖励也收下咯。', 'ww-sign2': '今天也签到了哦，要夸夸我吗？',
  'ww-sign-fail': '签到没成功……是不是登录过期了？', 'ww-login': '登录好了，以后这些就交给我吧。',
  'ww-pool-new': '新卡池开了哦，要去看看吗？', 'ww-pool-end': '这期卡池快结束了，想抽的话别拖啦。',
  'ww-event-new': '有新活动开始了，一起去凑凑热闹？', 'ww-event-end': '有个活动快结束了，奖励都领完了吗？',
  'ww-tower': '明天就要换期了，这期的星星拿满了吗？',
}
function rand(n) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  let s = ''
  const bytes = crypto.randomBytes(n)
  for (let i = 0; i < n; i += 1) s += chars[bytes[i] % chars.length]
  return s
}
function dayKey(t = new Date()) {
  const d = new Date(t)
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
}
function parseTime(s) {
  // 库街区时间是北京时间 'YYYY-MM-DD HH:mm'
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(String(s || ''))
  if (!m) return 0
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 8, +m[5], +(m[6] || 0))
}
function errMsg(err) { return String((err && err.message) || err || '未知错误').slice(0, 200) }
// ---------------------------------------------------------------------------
// 声骸评分：副词条单条最高档位（5 星声骸）
// ---------------------------------------------------------------------------
const SUB_MAX = {
  '暴击': 10.5, '暴击伤害': 21, '攻击%': 11.6, '生命%': 11.6, '防御%': 14.7,
  '攻击': 60, '生命': 580, '防御': 70, '共鸣效率': 12.4,
  '普攻伤害加成': 11.6, '重击伤害加成': 11.6, '共鸣技能伤害加成': 11.6, '共鸣解放伤害加成': 11.6,
}
const DMG_KEYS = { basic: '普攻伤害加成', heavy: '重击伤害加成', skill: '共鸣技能伤害加成', ult: '共鸣解放伤害加成' }
const WEIGHT_TPLS = {
  atk: { name: '攻击输出', w: { '暴击': 1, '暴击伤害': 1, '攻击%': 0.8, '攻击': 0.25, '共鸣效率': 0.25 } },
  hp: { name: '生命输出', w: { '暴击': 1, '暴击伤害': 1, '生命%': 0.8, '生命': 0.25, '共鸣效率': 0.25 } },
  def: { name: '防御输出', w: { '暴击': 1, '暴击伤害': 1, '防御%': 0.8, '防御': 0.25, '共鸣效率': 0.25 } },
  support: { name: '辅助（共鸣效率）', w: { '共鸣效率': 1, '暴击': 0.4, '暴击伤害': 0.4, '攻击%': 0.5, '生命%': 0.5, '攻击': 0.15, '生命': 0.15 } },
}
const STAT_NAMES = [
  '共鸣技能伤害加成', '共鸣解放伤害加成', '普攻伤害加成', '重击伤害加成', '治疗效果加成',
  '冷凝伤害加成', '热熔伤害加成', '导电伤害加成', '气动伤害加成', '衍射伤害加成', '湮灭伤害加成',
  '暴击伤害', '暴击', '共鸣效率', '攻击', '生命', '防御',
]

function statKey(name, value, percent) {
  if ((name === '攻击' || name === '生命' || name === '防御') && percent) return name + '%'
  return name
}

function gradeOf(score) {
  if (score >= 30) return 'SSS'
  if (score >= 25) return 'SS'
  if (score >= 20) return 'S'
  if (score >= 15) return 'A'
  if (score >= 10) return 'B'
  return 'C'
}

export function scoreEcho(echo, tplKey, dmgType) {
  const tpl = WEIGHT_TPLS[tplKey] || WEIGHT_TPLS.atk
  const weights = { ...tpl.w }
  if (tplKey !== 'support') {
    const dk = DMG_KEYS[dmgType]
    if (dk) weights[dk] = 0.6
  }
  const subs = (Array.isArray(echo && echo.subs) ? echo.subs : []).slice(0, 5).map((s) => {
    const key = String(s.key || '')
    const value = Number(s.value) || 0
    const max = SUB_MAX[key] || 0
    const w = weights[key] || 0
    const ratio = max ? Math.min(1, value / max) : 0
    return { key, value, ratio, weight: w, points: +(w * ratio * 10).toFixed(2) }
  })
  const score = +subs.reduce((a, s) => a + s.points, 0).toFixed(1)
  return { score, grade: gradeOf(score), subs, tpl: tplKey in WEIGHT_TPLS ? tplKey : 'atk', tplName: tpl.name, dmgType }
}

export function setGrade(total) {
  // 整套按 5 件平均分评级
  return gradeOf(total / 5)
}
// OCR 行 → 声骸词条。lines: [{ text, x, y, w, h }]，坐标为像素
export function parseEchoLines(lines) {
  const namesRe = STAT_NAMES.join('|')
  const fullRe = new RegExp('^(' + namesRe + ')\\+?(\\d+(?:\\.\\d+)?)(%?)$')
  const nameRe = new RegExp('^(' + namesRe + ')$')
  const numRe = /^\+?(\d+(?:\.\d+)?)(%?)$/
  const stats = []
  const names = []
  const nums = []
  let cost = 0
  let level = 0
  for (const raw of lines || []) {
    const text = String(raw.text || '').replace(/\s+/g, '').replace(/％/g, '%').replace(/[．。，,、·・]/g, '.').replace(/[Oo]/g, (c, i, str) => (/\d/.test(str[i - 1] || '') || /\d/.test(str[i + 1] || '') ? '0' : c))
      .replace(/^[·•・\-—]+/, '')
    if (!text) continue
    const cy = (Number(raw.y) || 0) + (Number(raw.h) || 0) / 2
    const box = { x: Number(raw.x) || 0, cy, h: Number(raw.h) || 10 }
    const c = /COST(\d)|(\d)COST/i.exec(text)
    if (c) cost = Number(c[1] || c[2]) || cost
    const lv = /^\+(\d{1,2})$/.exec(text)
    if (lv) { level = Number(lv[1]); continue }
    let m = fullRe.exec(text)
    if (m) { stats.push({ name: m[1], value: Number(m[2]), percent: !!m[3], ...box }); continue }
    m = nameRe.exec(text)
    if (m) { names.push({ name: m[1], ...box }); continue }
    m = numRe.exec(text)
    if (m) nums.push({ value: Number(m[1]), percent: !!m[2], used: false, ...box })
  }
  // 名称和数值分成两段识别时，按同一行、数值在右侧配对
  for (const n of names) {
    let best = null
    for (const v of nums) {
      if (v.used || v.x <= n.x) continue
      if (Math.abs(v.cy - n.cy) > Math.max(n.h, v.h) * 0.7) continue
      if (!best || v.x - n.x < best.x - n.x) best = v
    }
    if (best) { best.used = true; stats.push({ name: n.name, value: best.value, percent: best.percent, x: n.x, cy: n.cy, h: n.h }) }
  }
  stats.sort((a, b) => a.cy - b.cy)
  // 小数点被 OCR 吃掉时（9.3% → 93%），超过单条上限就按缺了一位小数处理
  const fixValue = (key, v) => {
    const max = SUB_MAX[key]
    if (max && v > max * 1.05 && v / 10 <= max * 1.05) return +(v / 10).toFixed(1)
    return v
  }
  const list = stats.map((s) => { const key = statKey(s.name, s.value, s.percent); return { key, value: s.value } })
  const MAIN_MAX = { '暴击': 22, '暴击伤害': 44, '攻击%': 33, '生命%': 33, '防御%': 41.8, '共鸣效率': 32, '治疗效果加成': 26.4 }
  for (const s of list) {
    const mx = MAIN_MAX[s.key]
    if (mx && s.value > mx * 1.05 && s.value / 10 <= mx * 1.05) s.value = +(s.value / 10).toFixed(1)
  }
  // 固定主词条：4C 攻击 150 / 3C 攻击 100 / 1C 生命 2280
  let fixedAt = list.findIndex((s, i) => i < 3 && ((s.key === '攻击' && (s.value === 150 || s.value === 100)) || (s.key === '生命' && s.value === 2280)))
  let main = null
  let fixed = null
  let subs = list
  if (fixedAt >= 0) {
    fixed = list[fixedAt]
    if (!cost) cost = fixed.key === '生命' ? 1 : fixed.value === 150 ? 4 : 3
    const mainAt = fixedAt > 0 ? fixedAt - 1 : (list.length > 1 ? 1 : -1)
    main = mainAt >= 0 ? list[mainAt] : null
    subs = list.filter((_, i) => i !== fixedAt && i !== mainAt)
  } else if (list.length >= 7) {
    main = list[0]; fixed = list[1]; subs = list.slice(2)
  } else if (list.length === 6) {
    main = list[0]; subs = list.slice(1)
  }
  subs = subs.filter((s) => SUB_MAX[s.key]).slice(-5).map((s) => ({ key: s.key, value: fixValue(s.key, s.value) }))
  return { cost, level, main, fixed, subs, raw: list }
}
// ---------------------------------------------------------------------------
// 唤取统计（记录按时间从早到晚）
// ---------------------------------------------------------------------------
export function gachaStats(pools) {
  const out = {}
  for (const type of Object.keys(POOL_TYPES)) {
    const list = Array.isArray(pools && pools[type]) ? pools[type] : []
    let counter = 0
    let guaranteed = false
    let fifty = 0
    let wai = 0
    let sumPulls = 0
    const golds = []
    let four = 0
    for (const r of list) {
      counter += 1
      if (Number(r.qualityLevel) === 4) four += 1
      if (Number(r.qualityLevel) !== 5) continue
      let isWai = false
      if (type === '1') {
        if (guaranteed) {
          guaranteed = false
        } else {
          fifty += 1
          if (STANDARD_FIVE.includes(r.name)) { isWai = true; wai += 1; guaranteed = true }
        }
      }
      golds.push({ name: r.name, pulls: counter, wai: isWai, time: r.time, kind: r.resourceType })
      sumPulls += counter
      counter = 0
    }
    out[type] = {
      name: POOL_TYPES[type],
      total: list.length,
      five: golds.length,
      four,
      pity: counter,
      guaranteed: type === '1' ? guaranteed : false,
      avg: golds.length ? +(sumPulls / golds.length).toFixed(1) : 0,
      upRate: type === '1' && fifty ? Math.round(((fifty - wai) / fifty) * 100) : null,
      golds: golds.slice().reverse(),
      last: list.length ? list[list.length - 1].time : '',
    }
  }
  return out
}

// 把接口返回（新→旧）合并进本地（旧→新）
export function mergeGacha(local, incomingNewestFirst) {
  const base = Array.isArray(local) ? local.slice() : []
  const inc = (Array.isArray(incomingNewestFirst) ? incomingNewestFirst : []).slice().reverse()
  if (!base.length) return { list: inc, added: inc.length }
  const lastT = base[base.length - 1].time
  const localAtT = base.filter((r) => r.time === lastT).length
  const incAtT = inc.filter((r) => r.time === lastT)
  const add = []
  if (incAtT.length > localAtT) add.push(...incAtT.slice(localAtT))
  for (const r of inc) if (r.time > lastT) add.push(r)
  return { list: base.concat(add), added: add.length }
}
// ---------------------------------------------------------------------------
// 服务
// ---------------------------------------------------------------------------
export function createWuwa({ dshHome, assetRoot, log, getOrigin, getLoginTicket }) {
  const STORE_FILE = path.join(dshHome, '.dania-wuwa.json')
  const DATA_DIR = path.join(dshHome, 'dania-wuwa')
  const IMG_DIR = path.join(DATA_DIR, 'img')
  const say = (msg) => { try { log && log(msg) } catch {} }

  let store = loadStore()
  let calendarCache = { at: 0, data: null }
  let dailyCache = { at: 0, data: null, error: '' }
  let notices = { seq: 0, list: [] }
  let timers = []
  let busy = { sign: false, daily: false, gacha: false, calendar: false }
  // 战绩详情（深塔 / 海墟 / 矩阵）按类型缓存 5 分钟
  let battleCache = { tower: { at: 0, data: null }, slash: { at: 0, data: null }, matrix: { at: 0, data: null } }

  function loadStore() {
    let raw = {}
    try { raw = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8')) } catch {}
    return {
      settings: { ...DEFAULT_SETTINGS, ...(raw.settings || {}) },
      account: raw.account || null,
      sign: raw.sign || {},
      notified: raw.notified || {},
      names: raw.names || {},
      echoSet: Array.isArray(raw.echoSet) ? raw.echoSet.slice(0, 5) : [],
      seenPools: Array.isArray(raw.seenPools) ? raw.seenPools : null,
      seenEvents: Array.isArray(raw.seenEvents) ? raw.seenEvents : null,
    }
  }
  function saveStore() {
    try {
      fs.mkdirSync(path.dirname(STORE_FILE), { recursive: true })
      const tmp = STORE_FILE + '.tmp'
      fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8')
      fs.renameSync(tmp, STORE_FILE)
    } catch (err) { say('[dania-wuwa] 保存失败 ' + errMsg(err)) }
  }

  function notify(kind, line, meta, extra) {
    notices.seq += 1
    notices.list.push({ seq: notices.seq, kind, line, meta: meta || '', at: now(), ...(extra || {}) })
    if (notices.list.length > 20) notices.list.splice(0, notices.list.length - 20)
  }

  // ---- HTTP ----
  async function kuroPost(url, data, headers, timeoutMs = 15000) {
    const body = new URLSearchParams()
    for (const [k, v] of Object.entries(data || {})) body.append(k, v == null ? '' : String(v))
    const res = await fetch(url.startsWith('http') ? url : KURO + url, {
      method: 'POST',
      headers: { 'Content-Type': FORM, ...headers },
      body: body.toString(),
      signal: AbortSignal.timeout(timeoutMs),
    })
    const text = await res.text()
    let json
    try { json = JSON.parse(text) } catch { throw new Error('库街区返回异常（HTTP ' + res.status + '）') }
    if (json && typeof json.data === 'string') { try { json.data = JSON.parse(json.data) } catch {} }
    json.ok = json.code === 0 || json.code === 200
    return json
  }
  function baseHeaders(devCode) {
    return { source: 'ios', 'User-Agent': IOS_UA, version: KURO_VERSION, devCode: devCode || rand(40) }
  }
  function h5Headers() {
    return { source: 'h5', 'User-Agent': IOS_UA, version: KURO_VERSION, devCode: rand(40) }
  }
  function authHeaders(noToken) {
    const a = store.account || {}
    const h = { ...baseHeaders(a.did), did: a.did || '', 'b-at': a.bat || '' }
    // 角色展示柜（aki/roleBox）接口只认 did + b-at，带上 token 反而返回「参数错误」
    if (!noToken) h.token = a.token || ''
    return h
  }
  function requireAccount() {
    const a = store.account
    if (!a || !a.token || !a.roleId) throw Object.assign(new Error('还没有登录库街区'), { code: 'nologin' })
    if (a.invalid) throw Object.assign(new Error('登录已过期，请重新登录'), { code: 'expired' })
    return a
  }
  function markInvalid() {
    if (store.account) { store.account.invalid = true; saveStore() }
  }
  async function refreshBat() {
    const a = store.account
    const r = await kuroPost('/aki/roleBox/requestToken', { serverId: a.serverId || SERVER_ID, roleId: a.roleId },
      { ...baseHeaders(a.did), token: a.token, did: a.did, 'b-at': '' })
    if (r.ok && r.data && r.data.accessToken) { a.bat = r.data.accessToken; saveStore(); return true }
    return false
  }
  // 带登录态的请求：数据令牌失效时刷新一次重试；登录失效时标记账号
  async function authed(url, data, extraHeaders) {
    requireAccount()
    const noToken = /^\/aki\/roleBox\/akiBox\//.test(url)
    let r = await kuroPost(url, data, { ...authHeaders(noToken), ...(extraHeaders || {}) })
    if (r.code === 10903 || r.msg === '数据令牌已失效') {
      if (await refreshBat()) r = await kuroPost(url, data, { ...authHeaders(noToken), ...(extraHeaders || {}) })
    }
    if (r.code === 220 || /重新登录|登录已过期/.test(String(r.msg || ''))) {
      markInvalid()
      throw Object.assign(new Error('登录已过期，请重新登录'), { code: 'expired' })
    }
    return r
  }

  // ---- 登录 ----
  async function sendSms(mobile, geeTestData) {
    if (!/^1[3-9]\d{9}$/.test(String(mobile || ''))) throw new Error('手机号格式不对')
    const r = await kuroPost('/user/getSmsCodeForH5', { mobile, geeTestData: typeof geeTestData === 'string' ? geeTestData : JSON.stringify(geeTestData || {}) }, h5Headers())
    if (!r.ok) throw new Error(r.msg || '验证码发送失败')
    return { ok: true }
  }
  async function loginBySms(mobile, code) {
    if (!/^1[3-9]\d{9}$/.test(String(mobile || ''))) throw new Error('手机号格式不对')
    if (!/^\d{6}$/.test(String(code || ''))) throw new Error('验证码是 6 位数字')
    const did = crypto.randomUUID().toUpperCase()
    const r = await kuroPost('/user/sdkLogin', { mobile, code, devCode: did }, baseHeaders(did))
    if (!r.ok || !r.data || !r.data.token) throw new Error(r.msg && r.msg !== '请求成功' ? r.msg : '登录失败：请确认这个手机号注册过库街区')
    return bindToken(r.data.token, did)
  }
  async function bindToken(token, did) {
    token = String(token || '').trim()
    did = String(did || '').trim() || crypto.randomUUID().toUpperCase()
    if (token.length < 20) throw new Error('token 看起来不完整')
    const r = await kuroPost('/gamer/role/list', { gameId: GAME_ID }, { ...baseHeaders(did), token, devCode: did })
    if (r.code === 220) throw new Error('token 已失效')
    if (!r.ok) throw new Error(r.msg || '读取鸣潮角色失败')
    const roles = Array.isArray(r.data) ? r.data.filter((x) => Number(x.gameId) === GAME_ID) : []
    if (!roles.length) throw new Error('这个库街区账号下没有绑定鸣潮角色')
    const role = roles.find((x) => x.isDefault) || roles[0]
    store.account = {
      token, did, bat: '',
      roleId: String(role.roleId), roleName: String(role.roleName || ''), level: Number(role.gameLevel) || 0,
      serverId: String(role.serverId || SERVER_ID), serverName: String(role.serverName || ''),
      userId: String(role.userId || ''), loginAt: now(), invalid: false,
    }
    saveStore()
    try { await refreshBat() } catch {}
    dailyCache = { at: 0, data: null, error: '' }
    rolesCache = { at: 0, list: null }
    resetBattleCache()
    notify('login', 'ww-login', role.roleName ? '已登录 ' + role.roleName : '')
    refreshDaily(true).catch(() => {})
    return { ok: true, account: publicAccount() }
  }
  function logout() {
    store.account = null
    dailyCache = { at: 0, data: null, error: '' }
    rolesCache = { at: 0, list: null }
    resetBattleCache()
    saveStore()
  }
  function publicAccount() {
    const a = store.account
    if (!a) return { logged: false }
    const id = a.roleId || ''
    return {
      logged: true, invalid: !!a.invalid, roleName: a.roleName, level: a.level,
      roleId: id.length > 6 ? id.slice(0, 4) + '****' + id.slice(-2) : id, serverName: a.serverName,
    }
  }
  // ---- 体力 / 日常 ----
  function pickProgress(x) {
    if (!x || typeof x !== 'object') return null
    return {
      name: String(x.name || ''), cur: Number(x.cur) || 0, total: Number(x.total) || 0,
      refresh: Number(x.refreshTimeStamp) ? Number(x.refreshTimeStamp) * 1000 : 0,
      expire: Number(x.expireTimeStamp) ? Number(x.expireTimeStamp) * 1000 : 0,
    }
  }
  // 库街区的 game3 widget 返回的是「快照」：game 侧不上报时 cur 会一直停在同一个数（serverTime 也不动）。
  // 用 refreshTimeStamp 反推快照时刻，把之后自然回复的波片补上，并带上 snapAt 给前端显示。
  function liveEnergy(e) {
    if (!e || !e.total) return e
    const snapAt = e.refresh ? e.refresh - (e.total - e.cur) * ENERGY_STEP_MS : 0
    if (!snapAt) return e
    const dt = now() - snapAt
    if (!(dt > 0)) return { ...e, snapAt }
    const cur = Math.min(e.total, e.cur + Math.floor(dt / ENERGY_STEP_MS))
    return { ...e, cur, snapAt, baseCur: e.cur }
  }
  function normalizeDaily(d) {
    const bp = Array.isArray(d.battlePassData) ? d.battlePassData : []
    return {
      roleName: String(d.roleName || ''),
      hasSignIn: !!d.hasSignIn,
      energy: liveEnergy(pickProgress(d.energyData)),
      store: pickProgress(d.storeEnergyData),
      liveness: pickProgress(d.livenessData),
      battlePass: bp.length ? { level: Number(bp[0].cur) || 0, exp: bp[1] ? pickProgress(bp[1]) : null } : null,
      weekly: pickProgress(d.weeklyData),
      frame: pickProgress(d.weeklyFrameData),
      // 千道门扉已从游戏移除（接口仍返回 weeklyRougeData 的旧数据），改为读取终焉矩阵的分数
      matrix: pickProgress(d.newTowerData),
      tower: pickProgress(d.towerData),
      slash: pickProgress(d.slashTowerData),
    }
  }
  // 库街区的 getData 只是「读上一次生成的数据文档」，不会自己去拉新；
  // 真正让服务端重新更新的是 /gamer/widget/game3/refresh（官方 App 的刷新按钮就是它）。
  // 所以读到旧快照时补一次 refresh，否则面板会几小时停在同一个数。
  async function widgetData(a, force) {
    const body = { type: '2', sizeType: '1', gameId: GAME_ID, serverId: a.serverId || SERVER_ID, roleId: a.roleId }
    let r = await authed('/gamer/widget/game3/getData', body)
    if (!r.ok || !r.data) return r
    const e = pickProgress(r.data.energyData)
    const snapAt = e && e.refresh ? e.refresh - (e.total - e.cur) * ENERGY_STEP_MS : 0
    if (force || !snapAt || now() - snapAt > 5 * 60_000) {
      const r2 = await authed('/gamer/widget/game3/refresh', body)
      if (r2 && r2.ok && r2.data && r2.data.energyData) r = r2
    }
    return r
  }
  async function refreshDaily(force) {
    if (!store.account || store.account.invalid) return dailyCache
    if (!force && dailyCache.data && now() - dailyCache.at < 5 * 60_000) return dailyCache
    if (busy.daily) return dailyCache
    busy.daily = true
    try {
      const a = requireAccount()
      const r = await widgetData(a, force)
      if (!r.ok || !r.data) throw new Error(r.msg || '读取体力失败')
      const prev = dailyCache.data
      dailyCache = { at: now(), data: normalizeDaily(r.data), error: '' }
      checkDailyNotices(prev, dailyCache.data)
      // 签到奖励日历：没有或者不是今天的就顺手拉一次，打开「今日」页就能看到
      const si = store.lastSignInfo
      if (!si || si.day !== dayKey() || (dailyCache.data.hasSignIn && !si.signed)) {
        try { store.lastSignInfo = { ...(await signInfo()), day: dayKey() }; saveStore() } catch {}
      }
    } catch (err) {
      dailyCache = { ...dailyCache, error: errMsg(err), errorAt: now() }
      if (err && err.code === 'expired') notify('expired', 'ww-sign-fail', '库街区登录已过期')
    } finally { busy.daily = false }
    return dailyCache
  }
  function checkDailyNotices(prev, d) {
    const s = store.settings
    const n = store.notified
    const today = dayKey()
    const e = d.energy
    if (e && e.total && s.staminaRemind) {
      const th = Math.min(e.total, Number(s.threshold) || 220)
      n.stamina = n.stamina || { above: false, full: false, peak: 0 }
      const st = n.stamina
      if (e.cur >= e.total && !st.full) {
        st.full = true; st.above = true
        notify('stamina', 'ww-stamina2', '结晶波片 ' + e.cur + '/' + e.total, { cur: e.cur })
      } else if (e.cur >= th && !st.above) {
        st.above = true
        notify('stamina', 'ww-stamina1', '结晶波片 ' + e.cur + '/' + e.total + (e.refresh ? ' · ' + fmtLeft(e.refresh - now()) + '后回满' : ''), { cur: e.cur })
      } else if (e.cur < th - 20) {
        if (st.above && st.peak - e.cur >= 40) notify('stamina', 'ww-stamina3', '结晶波片 ' + e.cur + '/' + e.total)
        st.above = false; st.full = false
      }
      st.peak = st.above ? Math.max(st.peak || 0, e.cur) : e.cur
    }
    const lv = d.liveness
    if (lv && lv.total) {
      n.daily = n.daily && n.daily.day === today ? n.daily : { day: today, remind: false, done: false, seenLow: false }
      if (lv.cur < lv.total) n.daily.seenLow = true
      if (lv.cur >= lv.total && n.daily.seenLow && !n.daily.done) { n.daily.done = true; notify('daily', 'ww-daily2', '活跃度 ' + lv.cur + '/' + lv.total) }
      if (lv.cur < lv.total && new Date().getHours() >= 21 && !n.daily.remind) { n.daily.remind = true; notify('daily', 'ww-daily1', '活跃度 ' + lv.cur + '/' + lv.total) }
    }
    const wk = d.weekly
    if (wk && wk.total && wk.cur < wk.total && new Date().getDay() === 0 && new Date().getHours() >= 12 && n.weekly !== today) {
      n.weekly = today
      notify('weekly', 'ww-weekly1', (wk.name || '周本') + ' ' + wk.cur + '/' + wk.total)
    }
    for (const key of ['tower', 'slash']) {
      const t = d[key]
      if (!t || !t.refresh) continue
      const left = t.refresh - now()
      const tag = key + ':' + t.refresh
      if (left > 0 && left < 24 * 3600_000 && !(n.towerTags || []).includes(tag)) {
        n.towerTags = (n.towerTags || []).concat(tag).slice(-10)
        notify('tower', 'ww-tower', (t.name || (key === 'tower' ? '逆境深塔' : '冥歌海墟')) + ' ' + t.cur + '/' + t.total)
      }
    }
    saveStore()
  }
  function fmtLeft(ms) {
    if (!(ms > 0)) return '0 分钟'
    const m = Math.round(ms / 60000)
    const d = Math.floor(m / 1440)
    const h = Math.floor((m % 1440) / 60)
    if (d) return d + ' 天 ' + h + ' 小时'
    if (h) return h + ' 小时 ' + (m % 60) + ' 分'
    return (m % 60) + ' 分钟'
  }
  // ---- 签到 ----
  async function signInfo() {
    const a = requireAccount()
    const r = await authed('/encourage/signIn/initSignInV2',
      { gameId: GAME_ID, serverId: a.serverId || SERVER_ID, roleId: a.roleId }, { devcode: '' })
    if (!r.ok || !r.data) throw new Error(r.msg || '读取签到状态失败')
    const d = r.data
    const count = Number(d.sigInNum) || 0
    const goods = Array.isArray(d.signInGoodsConfigs) ? d.signInGoodsConfigs : []
    return {
      signed: !!d.isSigIn,
      count,
      days: goods.map((g, i) => ({
        day: Number(g.serialNum) || i + 1,
        name: String(g.goodsName || ''), num: Number(g.goodsNum) || 0,
        img: String(g.goodsUrl || ''), got: i < count,
      })),
    }
  }
  async function signGame() {
    const a = requireAccount()
    let info = await signInfo()
    if (info.signed) return { ok: true, already: true, info }
    const r = await authed('/encourage/signIn/v2', {
      gameId: GAME_ID, serverId: a.serverId || SERVER_ID, roleId: a.roleId,
      reqMonth: String(new Date().getMonth() + 1).padStart(2, '0'),
    }, { devcode: '' })
    if (!r.ok && r.code !== 1511) return { ok: false, msg: r.msg || '签到失败', info }
    try { info = await signInfo() } catch {}
    return { ok: true, already: r.code === 1511, info }
  }
  async function signBbs() {
    const a = requireAccount()
    const r = await authed('/user/signIn', { gameId: 2 }, { devCode: a.did })
    if (r.ok) return { ok: true, already: false, msg: r.msg || '' }
    if (/已签到|重复/.test(String(r.msg || ''))) return { ok: true, already: true, msg: r.msg }
    return { ok: false, msg: r.msg || '社区签到失败' }
  }
  async function doSign(auto) {
    requireAccount()
    if (busy.sign) throw new Error('正在签到中')
    busy.sign = true
    const today = dayKey()
    try {
      const out = { game: null, bbs: null, day: today, at: now() }
      try { out.game = await signGame() } catch (err) { out.game = { ok: false, msg: errMsg(err), code: err && err.code } }
      if (store.settings.bbsSign) {
        try { out.bbs = await signBbs() } catch (err) { out.bbs = { ok: false, msg: errMsg(err) } }
      }
      const prev = store.sign[today] || {}
      store.sign = { [today]: { game: !!(out.game && out.game.ok), bbs: !!(out.bbs && out.bbs.ok), at: now(),
        count: out.game && out.game.info ? out.game.info.count : prev.count || 0,
        msg: out.game && !out.game.ok ? out.game.msg : '', tries: prev.tries || 0 } }
      store.lastSignInfo = out.game && out.game.info ? { ...out.game.info, day: today } : store.lastSignInfo || null
      saveStore()
      const newly = (out.game && out.game.ok && !out.game.already) || (out.bbs && out.bbs.ok && !out.bbs.already)
      if (out.game && !out.game.ok) {
        notify('sign', 'ww-sign-fail', out.game.msg || '签到失败')
      } else if (newly || !auto) {
        const info = out.game && out.game.info
        const g = info && info.days[info.count - 1]
        const meta = [info && info.count ? '本月第 ' + info.count + ' 天' : '', g && g.name ? g.name + ' ×' + g.num : ''].filter(Boolean).join(' · ')
        notify('sign', Math.random() < 0.5 ? 'ww-sign1' : 'ww-sign2', meta)
      }
      if (dailyCache.data && out.game && out.game.ok) dailyCache.data.hasSignIn = true
      return out
    } finally { busy.sign = false }
  }
  function signedToday() {
    const s = store.sign[dayKey()]
    return !!(s && s.game && (!store.settings.bbsSign || s.bbs))
  }
  // ---- 活动与卡池日历（库街区 wiki 首页，不需要登录） ----
  async function entryName(id) {
    if (!id) return ''
    if (store.names[id]) return store.names[id]
    try {
      const r = await kuroPost('/wiki/core/catalogue/item/getEntryDetail', { id }, { ...h5Headers(), wiki_type: '9' })
      const name = r.ok && r.data && r.data.name ? String(r.data.name) : ''
      if (name) { store.names[id] = name; saveStore() }
      return name
    } catch { return '' }
  }
  function range(cd) {
    const r = cd && Array.isArray(cd.dateRange) ? cd.dateRange : []
    return { start: parseTime(r[0]), end: parseTime(r[1]) }
  }
  function periodNode(title, startUtc, days) {
    const span = days * 86400_000
    const idx = Math.floor((now() - startUtc) / span)
    const start = startUtc + idx * span
    return { title, start, end: start + span, kind: 'period' }
  }
  async function loadCalendar(force) {
    if (!force && calendarCache.data && now() - calendarCache.at < 30 * 60_000) return calendarCache.data
    if (busy.calendar) return calendarCache.data
    busy.calendar = true
    try {
      const r = await kuroPost('/wiki/core/homepage/getPage', {}, { ...h5Headers(), wiki_type: '9' })
      if (!r.ok || !r.data) throw new Error(r.msg || '读取 wiki 失败')
      const mods = (r.data.contentJson && r.data.contentJson.sideModules) || []
      const pools = { char: [], weapon: [] }
      const events = []
      for (const m of mods) {
        const title = String(m.title || '')
        const kind = /角色/.test(title) && /唤取/.test(title) ? 'char' : /武器/.test(title) && /唤取/.test(title) ? 'weapon' : ''
        if (kind && m.content && Array.isArray(m.content.tabs)) {
          for (const tab of m.content.tabs) {
            const imgs = Array.isArray(tab.imgs) ? tab.imgs : []
            const names = await Promise.all(imgs.map((x) => entryName(x && x.linkConfig && x.linkConfig.entryId)))
            const rg = range(tab.countDown)
            pools[kind].push({
              title, pool: String(tab.name || ''), ...rg,
              five: { name: names[0] || String(tab.name || ''), img: imgs[0] ? String(imgs[0].img || '') : '' },
              fours: imgs.slice(1).map((x, i) => ({ name: names[i + 1] || '', img: String(x.img || '') })),
            })
          }
        } else if (m.type === 'hot-content-side' && Array.isArray(m.content)) {
          for (const c of m.content) {
            const rg = range(c.countDown)
            if (!rg.end) continue
            const lc = c.linkConfig || {}
            events.push({
              title: String(c.title || '').trim(), img: String(c.contentUrl || ''), ...rg, kind: 'event',
              link: lc.linkUrl ? String(lc.linkUrl) : lc.entryId ? 'https://wiki.kurobbs.com/mc/item/' + lc.entryId : '',
            })
          }
        }
      }
      const periods = [
        periodNode('逆境深塔', Date.UTC(2025, 1, 2, 20, 0), 28),
        periodNode('冥歌海墟', Date.UTC(2025, 2, 16, 20, 0), 28),
      ]
      const data = { pools, events: events.filter((e) => e.end > now()), periods, at: now() }
      calendarCache = { at: now(), data }
      checkCalendarNotices(data)
      return data
    } finally { busy.calendar = false }
  }
  function checkCalendarNotices(data) {
    if (!store.settings.eventRemind) return
    const n = store.notified
    n.ending = Array.isArray(n.ending) ? n.ending : []
    const first = store.seenPools === null
    const poolKeys = [...data.pools.char, ...data.pools.weapon].map((p) => p.title + ':' + p.pool + ':' + p.start)
    const freshPools = first ? [] : poolKeys.filter((k) => !store.seenPools.includes(k))
    store.seenPools = poolKeys.slice(-40)
    const evKeys = data.events.filter((e) => e.start <= now()).map((e) => e.title + ':' + e.start)
    const freshEvents = store.seenEvents === null ? [] : evKeys.filter((k) => !store.seenEvents.includes(k))
    store.seenEvents = Array.from(new Set([...(store.seenEvents || []), ...evKeys])).slice(-80)
    if (freshPools.length) {
      const names = data.pools.char.filter((p) => freshPools.includes(p.title + ':' + p.pool + ':' + p.start)).map((p) => p.five.name)
      notify('pool', 'ww-pool-new', names.length ? names.join(' / ') : '新的唤取活动')
    }
    if (freshEvents.length) notify('event', 'ww-event-new', freshEvents.map((k) => k.split(':')[0]).slice(0, 3).join(' / '))
    const soon = 3 * 86400_000
    const charPools = data.pools.char
    if (charPools.length) {
      const end = Math.min(...charPools.map((p) => p.end))
      const tag = 'pool:' + end
      if (end - now() < soon && end > now() && !n.ending.includes(tag)) {
        n.ending.push(tag)
        notify('pool', 'ww-pool-end', '剩 ' + fmtLeft(end - now()) + ' · ' + charPools.map((p) => p.five.name).join(' / '))
      }
    }
    const endingEvents = data.events.filter((e) => e.start <= now() && e.end - now() < soon && !n.ending.includes('ev:' + e.title + ':' + e.end))
    if (endingEvents.length) {
      for (const e of endingEvents) n.ending.push('ev:' + e.title + ':' + e.end)
      notify('event', 'ww-event-end', endingEvents.slice(0, 2).map((e) => e.title).join(' / ') + ' · 剩 ' + fmtLeft(Math.min(...endingEvents.map((e) => e.end)) - now()))
    }
    n.ending = n.ending.slice(-60)
    saveStore()
  }
  // ---- 库街区图片：本地缓存后再给前端，避免防盗链和重复下载 ----
  async function cachedImage(url) {
    if (!IMG_HOST_RE.test(String(url || ''))) throw new Error('bad image host')
    const ext = (/\.(png|jpe?g|webp|gif)(?:$|\?)/i.exec(url) || [, 'png'])[1].toLowerCase()
    const file = path.join(IMG_DIR, crypto.createHash('sha1').update(url).digest('hex') + '.' + ext)
    if (fs.existsSync(file)) return file
    const res = await fetch(url, { headers: { 'User-Agent': IOS_UA, Referer: 'https://www.kurobbs.com/' }, signal: AbortSignal.timeout(20000) })
    if (!res.ok) throw new Error('image http ' + res.status)
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.length > 8 * 1024 * 1024) throw new Error('image too large')
    fs.mkdirSync(IMG_DIR, { recursive: true })
    fs.writeFileSync(file, buf)
    return file
  }

  // ---- 唤取记录 ----
  const GACHA_LINK_RE = /https:\/\/aki-gm-resources(?:-oversea)?\.aki-game\.(?:com|net)\/aki\/gacha\/index\.html#\/record\?[^"'\s<>]+/g
  function gachaFile(uid) { return path.join(DATA_DIR, 'gacha-' + String(uid).replace(/\D/g, '') + '.json') }
  function loadGacha(uid) {
    if (!uid) return null
    try { return JSON.parse(fs.readFileSync(gachaFile(uid), 'utf8')) } catch { return null }
  }
  function saveGacha(g) {
    fs.mkdirSync(DATA_DIR, { recursive: true })
    const f = gachaFile(g.uid)
    fs.writeFileSync(f + '.tmp', JSON.stringify(g), 'utf8')
    fs.renameSync(f + '.tmp', f)
  }
  function gachaUid() {
    return store.gachaUid || (store.account && store.account.roleId) || ''
  }
  function parseGachaLink(text) {
    const s = String(text || '')
    const pick = (re) => { const m = re.exec(s); return m ? m[1] : '' }
    const recordId = pick(/record_?[Ii]d[=:"\s]+([a-zA-Z0-9]{32})/)
    const playerId = pick(/player_?[Ii]d[=:"\s]+(\d{6,12})/)
    const serverId = pick(/svr_?[Ii]d[=:"\s]+([a-f0-9]{32})/) || SERVER_ID
    if (!recordId || !playerId) return null
    return { recordId, playerId, serverId, net: /aki-game\.net|oversea/.test(s) }
  }
  async function gameLogCandidates() {
    const list = []
    const add = (p) => { if (p && !list.includes(p)) list.push(p) }
    const roots = []
    if (store.settings.gamePath) roots.push(store.settings.gamePath)
    if (process.platform === 'win32') {
      for (const letter of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
        const drive = letter + ':\\'
        if (!fs.existsSync(drive)) continue
        for (const sub of ['Wuthering Waves', 'Program Files\\Wuthering Waves', 'Program Files (x86)\\Wuthering Waves',
          'Games\\Wuthering Waves', 'Game\\Wuthering Waves', '鸣潮', 'Program Files\\鸣潮', 'Games\\鸣潮', 'Game\\鸣潮',
          'Program Files\\Kuro\\Wuthering Waves', 'WutheringWaves']) roots.push(drive + sub)
      }
    }
    for (const root of roots) {
      if (/\.log$/i.test(root)) { add(root); continue }
      for (const game of [root, path.join(root, 'Wuthering Waves Game')]) {
        add(path.join(game, 'Client', 'Saved', 'Logs', 'Client.log'))
        add(path.join(game, 'Client', 'Binaries', 'Win64', 'ThirdParty', 'KrPcSdk_Mainland', 'KRSDKRes', 'KRSDKWebView', 'debug.log'))
      }
    }
    return list.filter((p) => { try { return fs.statSync(p).isFile() } catch { return false } })
  }
  function readTail(file, bytes) {
    const fd = fs.openSync(file, 'r')
    try {
      const size = fs.fstatSync(fd).size
      const len = Math.min(size, bytes)
      const buf = Buffer.alloc(len)
      fs.readSync(fd, buf, 0, len, size - len)
      return buf.toString('utf8')
    } finally { fs.closeSync(fd) }
  }
  async function linkFromGameLog() {
    const files = await gameLogCandidates()
    let best = null
    for (const f of files) {
      let text = ''
      try { text = readTail(f, 16 * 1024 * 1024) } catch { continue }
      const all = text.match(GACHA_LINK_RE)
      if (!all || !all.length) continue
      const link = parseGachaLink(all[all.length - 1])
      const mtime = fs.statSync(f).mtimeMs
      if (link && (!best || mtime > best.mtime)) best = { ...link, file: f, mtime }
    }
    if (!best) {
      throw Object.assign(new Error(files.length
        ? '游戏日志里没找到唤取链接：先在游戏里打开一次「唤取 → 唤取记录」，再回来读取'
        : '没找到鸣潮的安装目录：可以手动选择游戏目录，或粘贴抽卡链接'), { code: files.length ? 'nolink' : 'nogame' })
    }
    return best
  }
  async function fetchGacha(link) {
    if (busy.gacha) throw new Error('正在读取唤取记录')
    busy.gacha = true
    try {
      const url = link.net ? GACHA_URL.replace('aki-game2.com', 'aki-game2.net') : GACHA_URL
      const old = loadGacha(link.playerId) || { uid: link.playerId, pools: {} }
      const before = gachaStats(old.pools)
      const pools = { ...old.pools }
      let added = 0
      for (const type of Object.keys(POOL_TYPES)) {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json;charset=UTF-8', 'User-Agent': IOS_UA },
          body: JSON.stringify({ playerId: link.playerId, cardPoolType: type, serverId: link.serverId, languageCode: 'zh-Hans', recordId: link.recordId }),
          signal: AbortSignal.timeout(15000),
        })
        const json = await res.json().catch(() => ({}))
        if (json.code !== 0) {
          if (type === '1') throw new Error(json.message || json.msg || '抽卡链接已过期：请在游戏里重新打开一次唤取记录')
          continue
        }
        const rows = (Array.isArray(json.data) ? json.data : []).map((r) => ({
          name: String(r.name || ''), qualityLevel: Number(r.qualityLevel) || 0, resourceType: String(r.resourceType || ''),
          resourceId: Number(r.resourceId) || 0, time: String(r.time || ''),
        }))
        const m = mergeGacha(pools[type], rows)
        pools[type] = m.list
        added += m.added
        await new Promise((r) => setTimeout(r, 250))
      }
      const g = { uid: link.playerId, updatedAt: now(), pools }
      saveGacha(g)
      store.gachaUid = link.playerId
      saveStore()
      const after = gachaStats(pools)
      return { added, stats: after, uid: link.playerId, updatedAt: g.updatedAt, say: gachaLine(before, after) }
    } finally { busy.gacha = false }
  }
  function gachaLine(before, after) {
    const fresh = []
    for (const t of ['1', '2', '3', '4']) {
      const n = after[t].five - (before[t] ? before[t].five : 0)
      if (n > 0) fresh.push(...after[t].golds.slice(0, n).map((x) => ({ ...x, pool: t })))
    }
    if (fresh.length) {
      const g = fresh[0]
      const meta = g.name + ' · 第 ' + g.pulls + ' 抽'
      if (g.wai) return { line: 'ww-gacha-lose', meta }
      if (g.pulls <= 50) return { line: 'ww-gacha-lucky', meta }
      return { line: 'ww-gacha-gold', meta }
    }
    if (after['1'].pity >= 65) return { line: 'ww-gacha-pity', meta: '角色活动已垫 ' + after['1'].pity + ' 抽' }
    return { line: 'ww-gacha-import', meta: '共 ' + Object.values(after).reduce((a, s) => a + s.total, 0) + ' 抽' }
  }
  const POOL_NAME_TO_TYPE = {
    '角色精准调谐': '1', '武器精准调谐': '2', '角色调谐（常驻池）': '3', '武器调谐（常驻池）': '4',
    '新手调谐': '5', '新手自选唤取': '6', '新手自选唤取（感恩定向唤取）': '7',
  }
  function exportGacha() {
    const uid = gachaUid()
    const g = loadGacha(uid)
    if (!g) throw new Error('还没有唤取记录')
    const typeName = Object.fromEntries(Object.entries(POOL_NAME_TO_TYPE).map(([k, v]) => [v, k]))
    const list = []
    for (const [t, rows] of Object.entries(g.pools)) for (const r of rows) list.push({ cardPoolType: typeName[t] || t, resourceId: r.resourceId, qualityLevel: r.qualityLevel, resourceType: r.resourceType, name: r.name, count: 1, time: r.time })
    return { info: { export_time: new Date().toISOString(), export_app: 'dsh-dania', export_app_version: '1', export_timestamp: Math.floor(now() / 1000), version: 'v1.0', uid }, list }
  }
  function importGachaJson(obj) {
    const uid = String((obj && obj.info && obj.info.uid) || gachaUid() || '').replace(/\D/g, '')
    if (!uid) throw new Error('文件里没有 UID')
    const rows = Array.isArray(obj && obj.list) ? obj.list : []
    if (!rows.length) throw new Error('文件里没有记录')
    const pools = {}
    for (const r of rows) {
      const t = POOL_NAME_TO_TYPE[r.cardPoolType] || (POOL_TYPES[r.cardPoolType] ? String(r.cardPoolType) : '')
      if (!t) continue
      ;(pools[t] = pools[t] || []).push({ name: String(r.name || ''), qualityLevel: Number(r.qualityLevel) || 0, resourceType: String(r.resourceType || ''), resourceId: Number(r.resourceId) || 0, time: String(r.time || '') })
    }
    for (const t of Object.keys(pools)) pools[t].sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0))
    const old = loadGacha(uid)
    const merged = { ...(old ? old.pools : {}) }
    for (const t of Object.keys(pools)) {
      // 导入的文件按时间从早到晚；本地已有时只补更晚的记录
      merged[t] = merged[t] && merged[t].length ? mergeGacha(merged[t], pools[t].slice().reverse()).list : pools[t]
    }
    saveGacha({ uid, updatedAt: now(), pools: merged })
    store.gachaUid = uid
    saveStore()
    return { uid, stats: gachaStats(merged), say: { line: 'ww-gacha-import', meta: '导入 ' + rows.length + ' 条记录' } }
  }
  function pickFolder() {
    return new Promise((resolve) => {
      const script = path.join(assetRoot, 'pickdir.ps1')
      const out = path.join(dshHome, '.dania-wuwa-pickdir.txt')
      try { fs.unlinkSync(out) } catch {}
      let child
      try {
        child = spawn('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden',
          '-File', script, '-Out', out, '-Start', store.settings.gamePath || 'C:\\', '-Desc', '选择鸣潮的安装目录（包含 Wuthering Waves Game 的文件夹）'], { windowsHide: true, stdio: 'ignore' })
      } catch { resolve(''); return }
      child.on('exit', () => {
        let chosen = ''
        try { chosen = fs.readFileSync(out, 'utf8').replace(/^\uFEFF/, '').trim() } catch {}
        try { fs.unlinkSync(out) } catch {}
        resolve(chosen && path.isAbsolute(chosen) ? chosen : '')
      })
      child.on('error', () => resolve(''))
    })
  }
  // ---- 声骸 OCR（Windows 自带 OCR，本机识别，不上传图片） ----
  function runOcr(file) {
    return new Promise((resolve, reject) => {
      const script = path.join(assetRoot, 'ocr.ps1')
      const out = file + '.json'
      if (!fs.existsSync(script)) { reject(new Error('缺少 ocr.ps1')); return }
      const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden',
        '-File', script, '-Image', file, '-Out', out], { windowsHide: true, stdio: 'ignore' })
      const timer = setTimeout(() => { try { child.kill() } catch {} }, 45000)
      child.on('error', (err) => { clearTimeout(timer); reject(err) })
      child.on('exit', () => {
        clearTimeout(timer)
        try {
          const raw = fs.readFileSync(out, 'utf8').replace(/^\uFEFF/, '')
          const json = JSON.parse(raw)
          if (json.error) reject(new Error(json.error))
          else resolve(json)
        } catch { reject(new Error('文字识别失败：这台电脑可能没有安装中文 OCR 组件')) } finally { try { fs.unlinkSync(out) } catch {} }
      })
    })
  }
  async function ocrEcho(dataUrl) {
    const m = /^data:image\/(png|jpe?g|webp|bmp|gif);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''))
    if (!m) throw new Error('图片格式不支持（请用 png / jpg）')
    const buf = Buffer.from(m[2], 'base64')
    if (buf.length > 12 * 1024 * 1024) throw new Error('图片太大了')
    const dir = path.join(DATA_DIR, 'tmp')
    fs.mkdirSync(dir, { recursive: true })
    const file = path.join(dir, 'echo-' + now() + '-' + rand(6) + '.' + (m[1] === 'jpeg' ? 'jpg' : m[1]))
    fs.writeFileSync(file, buf)
    try {
      const res = await runOcr(file)
      const parsed = parseEchoLines(res.lines || [])
      if (parsed.subs.length < 2) {
        return { ok: false, parsed, text: (res.lines || []).map((l) => l.text).join(' / ').slice(0, 300), say: { line: 'ww-echo-fail', meta: '只认出 ' + parsed.subs.length + ' 条副词条' } }
      }
      const result = scoreEcho(parsed, store.settings.weightTpl, store.settings.dmgType)
      return { ok: true, parsed, result, say: echoLine(result) }
    } finally { try { fs.unlinkSync(file) } catch {} }
  }
  function echoLine(result) {
    const meta = result.grade + ' · ' + result.score + ' 分'
    if (result.score >= 25) return { line: 'ww-echo-top', meta }
    if (result.score >= 15) return { line: 'ww-echo-good', meta }
    return { line: 'ww-echo-low', meta }
  }
  function cleanEcho(e) {
    const subs = (Array.isArray(e && e.subs) ? e.subs : []).filter((s) => SUB_MAX[s && s.key]).slice(0, 5)
      .map((s) => ({ key: String(s.key), value: Math.max(0, Math.min(999, Number(s.value) || 0)) }))
    const main = e && e.main && e.main.key ? { key: String(e.main.key).slice(0, 12), value: Number(e.main.value) || 0 } : null
    return { cost: [1, 3, 4].includes(Number(e && e.cost)) ? Number(e.cost) : 0, main, subs, name: String((e && e.name) || '').slice(0, 20) }
  }
  function echoSetView() {
    const items = store.echoSet.map((e) => ({ ...e, result: scoreEcho(e, store.settings.weightTpl, store.settings.dmgType) }))
    const total = +items.reduce((a, x) => a + x.result.score, 0).toFixed(1)
    let worst = -1
    items.forEach((x, i) => { if (worst < 0 || x.result.score < items[worst].result.score) worst = i })
    return { items, total, grade: items.length === 5 ? setGrade(total) : '', worst }
  }
  // 登录页地址：DSH 桌面版页面的 origin 是 dsh-app://，浏览器打不开，用 Host 的 http 地址
  function loginUrl(pageOrigin) {
    let origin = ''
    try { origin = String((getOrigin && getOrigin()) || '') } catch {}
    const ok = (o) => /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d{2,5}$/.test(o)
    if (!ok(origin)) origin = ok(String(pageOrigin || '')) ? String(pageOrigin) : ''
    if (!origin) return ''
    let ticket = ''
    try { ticket = String((getLoginTicket && getLoginTicket()) || '') } catch {}
    return origin + '/dsh-dania/wuwa/login' + (ticket ? '?t=' + encodeURIComponent(ticket) : '')
  }
  // ---- 库街区角色展示柜：直接读角色身上的声骸 ----
  let rolesCache = { at: 0, list: null }
  function parseProp(p) {
    const name = String((p && p.attributeName) || '').trim()
    const raw = String((p && p.attributeValue) || '').trim()
    const percent = /%$/.test(raw)
    const value = Number(raw.replace(/[%\s]/g, '')) || 0
    return { key: statKey(name, value, percent), value }
  }
  async function loadRoles(force) {
    if (!force && rolesCache.list && now() - rolesCache.at < 10 * 60_000) return rolesCache.list
    const a = requireAccount()
    const data = { gameId: GAME_ID, serverId: a.serverId || SERVER_ID, roleId: a.roleId }
    try { await authed('/aki/roleBox/akiBox/refreshData', data) } catch (err) { if (err && err.code === 'expired') throw err }
    const r = await authed('/aki/roleBox/akiBox/roleData', data)
    if (!r.ok || !r.data) throw new Error(r.msg || '读取角色列表失败')
    const list = (Array.isArray(r.data.roleList) ? r.data.roleList : []).map((x) => ({
      id: String(x.roleId), name: String(x.roleName || ''), level: Number(x.level) || 0, star: Number(x.starLevel) || 0,
      icon: String(x.roleIconUrl || ''), attr: String(x.attributeName || ''), chain: Number(x.chainUnlockNum) || 0,
    })).sort((x, y) => y.star - x.star || y.level - x.level)
    if (r.data.showToGuest === false && !list.length) throw new Error('库街区里没有公开角色展示柜：请在库街区 App 里打开「角色展示」')
    rolesCache = { at: now(), list }
    return list
  }
  async function roleEchoes(charId) {
    const a = requireAccount()
    const r = await authed('/aki/roleBox/akiBox/getRoleDetail', {
      gameId: GAME_ID, serverId: a.serverId || SERVER_ID, roleId: a.roleId, channelId: '19', countryCode: '1', id: charId,
    })
    if (!r.ok || !r.data) throw new Error(r.msg || '读取角色详情失败')
    const d = r.data
    const list = (d.phantomData && Array.isArray(d.phantomData.equipPhantomList) ? d.phantomData.equipPhantomList : []).filter(Boolean)
    const echoes = list.map((e) => {
      const mains = (e.mainProps || []).map(parseProp)
      const echo = {
        name: String((e.phantomProp && e.phantomProp.name) || ''), cost: Number(e.cost) || 0, level: Number(e.level) || 0,
        icon: String((e.phantomProp && e.phantomProp.iconUrl) || ''), sonata: String((e.fetterDetail && e.fetterDetail.name) || ''),
        main: mains[0] || null, fixed: mains[1] || null,
        subs: (e.subProps || []).map(parseProp).filter((x) => SUB_MAX[x.key]).slice(0, 5),
      }
      return { ...echo, result: scoreEcho(echo, store.settings.weightTpl, store.settings.dmgType) }
    })
    const total = +echoes.reduce((x, e) => x + e.result.score, 0).toFixed(1)
    let worst = -1
    echoes.forEach((e, i) => { if (worst < 0 || e.result.score < echoes[worst].result.score) worst = i })
    const role = d.role || {}
    return {
      role: { id: String(role.roleId || charId), name: String(role.roleName || ''), level: Number(d.level || role.level) || 0, icon: String(role.roleIconUrl || '') },
      echoes, total, grade: echoes.length === 5 ? setGrade(total) : '', worst,
    }
  }

  // ---- 战绩详情：逆境深塔 / 冥歌海墟 / 终焉矩阵（库街区 akiBox 接口） ----
  const BATTLE_URLS = {
    tower: '/aki/roleBox/akiBox/towerDataDetail',
    slash: '/aki/roleBox/akiBox/slashDetail',
    matrix: '/aki/roleBox/akiBox/newTowerDetail',
  }
  function pickBattleRoles(list, icons) {
    const out = []
    for (const r of Array.isArray(list) ? list : []) {
      if (!r) continue
      const id = String(r.roleId || ''), icon = String(r.iconUrl || '')
      if (id || icon) out.push({ id, icon })
    }
    if (!out.length && Array.isArray(icons)) for (const u of icons) if (u) out.push({ id: '', icon: String(u) })
    return out
  }
  function normalizeTower(d) {
    const diffs = Array.isArray(d && d.difficultyList) ? d.difficultyList : []
    // 默认看深境区（残响之塔 / 深境之塔 / 回音之塔），没有时取最高难度
    const diff = diffs.find((x) => x && x.difficultyName === '深境区') || diffs.find((x) => x && Number(x.difficulty) === 3) ||
      diffs.slice().sort((a, b) => (Number(b.difficulty) || 0) - (Number(a.difficulty) || 0))[0] || null
    const areas = diff ? (diff.towerAreaList || []).filter(Boolean).map((a) => ({
      id: Number(a.areaId) || 0, name: String(a.areaName || ''), star: Number(a.star) || 0, maxStar: Number(a.maxStar) || 0,
      floors: (a.floorList || []).filter(Boolean).map((f) => ({
        floor: Number(f.floor) || 0, star: Number(f.star) || 0, roles: pickBattleRoles(f.roleList),
      })).sort((x, y) => x.floor - y.floor),
    })) : []
    return {
      type: 'tower', unlocked: !!(d && d.isUnlock), name: diff ? String(diff.difficultyName || '深境区') : '深境区',
      star: areas.reduce((s, a) => s + a.star, 0), maxStar: areas.reduce((s, a) => s + a.maxStar, 0), areas,
    }
  }
  function normalizeSlash(d) {
    const diffs = Array.isArray(d && d.difficultyList) ? d.difficultyList : []
    // 冥歌海墟看最高难度「再生海域-湍渊」，没有就取 difficulty 最大的
    const diff = diffs.find((x) => x && /湍渊/.test(String(x.difficultyName || ''))) || diffs.find((x) => x && Number(x.difficulty) === 2) ||
      diffs.slice().sort((a, b) => (Number(b.difficulty) || 0) - (Number(a.difficulty) || 0))[0] || null
    const challenges = diff ? (diff.challengeList || []).filter(Boolean).map((c) => ({
      id: Number(c.challengeId) || 0, name: String(c.challengeName || ''), score: Number(c.score) || 0, rank: String(c.rank || ''),
      halves: (c.halfList || []).filter(Boolean).map((h) => ({
        buff: String(h.buffName || ''), quality: Number(h.buffQuality) || 0, icon: String(h.buffIcon || ''), desc: String(h.buffDescription || ''),
        score: Number(h.score) || 0, roles: pickBattleRoles(h.roleList),
      })),
    })) : []
    return {
      type: 'slash', unlocked: !!(d && d.isUnlock), name: diff ? String(diff.difficultyName || '') : '',
      score: diff ? Number(diff.allScore) || 0 : 0, maxScore: diff ? Number(diff.maxScore) || 0 : 0, challenges,
    }
  }
  function normalizeMatrix(d) {
    const modes = Array.isArray(d && d.modeDetails) ? d.modeDetails : []
    // modeId=1 是奇点扩张（累计积分），modeId=0 是稳态协议
    const m = modes.find((x) => x && Number(x.modeId) === 1) || modes[0] || null
    const teams = m ? (m.teams || []).filter(Boolean).map((t) => ({
      round: Number(t.round) || 0, passBoss: Number(t.passBoss) || 0, bossCount: Number(t.bossCount) || 0, score: Number(t.score) || 0,
      buffs: (t.buffs || []).filter(Boolean).map((b) => ({ name: String(b.buffName || ''), icon: String(b.buffIcon || ''), desc: String(b.desc || '') })),
      roles: pickBattleRoles(t.roleList, t.roleIcons),
    })) : []
    return {
      type: 'matrix', unlocked: !!(d && d.isUnlock), seasonEnd: Number(d && d.endTime) || 0,
      score: m ? Number(m.score) || 0 : 0, round: m ? Number(m.round) || 0 : 0,
      passBoss: m ? Number(m.passBoss) || 0 : 0, bossCount: m ? Number(m.bossCount) || 0 : 0,
      rank: m ? Number(m.rank) || 0 : 0, hasRecord: !!(m && m.hasRecord), teams,
    }
  }
  async function loadBattle(type, force) {
    const url = BATTLE_URLS[type]
    if (!url) throw new Error('未知的战绩类型')
    const a = requireAccount()
    const c = battleCache[type]
    if (!force && c.data && now() - c.at < 5 * 60_000) return c.data
    const payload = { gameId: GAME_ID, serverId: a.serverId || SERVER_ID, roleId: a.roleId }
    try { await authed('/aki/roleBox/akiBox/refreshData', payload) } catch (err) { if (err && err.code === 'expired') throw err }
    const r = await authed(url, payload)
    if (!r.ok || !r.data) throw new Error(r.msg || '读取战绩失败')
    const data = type === 'tower' ? normalizeTower(r.data) : type === 'slash' ? normalizeSlash(r.data) : normalizeMatrix(r.data)
    // 顺带用角色展示柜把 roleId 映射成名字 / 共鸣链；展示柜没开或读取失败也不影响战绩本身
    const ids = new Set()
    const addRoles = (list) => { for (const x of list || []) if (x && x.id) ids.add(x.id) }
    if (type === 'tower') for (const area of data.areas) for (const f of area.floors) addRoles(f.roles)
    else if (type === 'slash') for (const ch of data.challenges) for (const h of ch.halves) addRoles(h.roles)
    else for (const t of data.teams) addRoles(t.roles)
    const roleMap = {}
    if (ids.size) {
      try {
        const list = await loadRoles(false)
        for (const x of list) if (ids.has(String(x.id))) roleMap[String(x.id)] = { name: x.name, chain: x.chain, level: x.level, icon: x.icon }
      } catch {}
    }
    data.roleMap = roleMap
    data.at = now()
    battleCache[type] = { at: now(), data }
    return data
  }
  function resetBattleCache() {
    battleCache = { tower: { at: 0, data: null }, slash: { at: 0, data: null }, matrix: { at: 0, data: null } }
  }

  // ---- 状态 / 设置 / 定时 ----
  function settingsPatch(input) {
    const s = store.settings
    for (const k of ['autoSign', 'bbsSign', 'staminaRemind', 'eventRemind']) if (k in input) s[k] = !!input[k]
    if ('threshold' in input) s.threshold = Math.max(60, Math.min(240, Math.round(Number(input.threshold) || 220)))
    if ('weightTpl' in input && WEIGHT_TPLS[input.weightTpl]) s.weightTpl = input.weightTpl
    if ('dmgType' in input && (input.dmgType === 'none' || DMG_KEYS[input.dmgType])) s.dmgType = input.dmgType
    if ('gamePath' in input) s.gamePath = String(input.gamePath || '').slice(0, 400)
    saveStore()
    return { ...s }
  }
  function state() {
    const g = loadGacha(gachaUid())
    const s = store.sign[dayKey()] || null
    return {
      ok: true,
      account: publicAccount(),
      settings: { ...store.settings },
      daily: dailyCache.data, dailyAt: dailyCache.at, dailyError: dailyCache.error || '',
      sign: s, signInfo: store.lastSignInfo || null,
      gacha: g ? { uid: g.uid, updatedAt: g.updatedAt, total: Object.values(g.pools || {}).reduce((a, x) => a + x.length, 0) } : null,
      notices: { seq: notices.seq, list: notices.list.slice(-8) },
      loginUrl: loginUrl(''),
      serverTime: now(),
    }
  }
  async function tick() {
    try { await loadCalendar(false) } catch {}
    if (!store.account || store.account.invalid) return
    await refreshDaily(false).catch(() => {})
    if (store.settings.autoSign && !signedToday() && !(store.sign[dayKey()] && store.sign[dayKey()].tries >= 3)) {
      try { await doSign(true) } catch {}
      const s = store.sign[dayKey()]
      if (s && !s.game) { s.tries = (s.tries || 0) + 1; saveStore() }
    }
  }
  function start() {
    stop()
    timers.push(setTimeout(() => { tick() }, 20_000))
    timers.push(setInterval(() => { tick() }, 10 * 60_000))
  }
  function stop() {
    for (const t of timers) { clearTimeout(t); clearInterval(t) }
    timers = []
  }

  // ---- 接口分发：name → handler(input, query) ----
  const api = {
    'state': async () => state(),
    'settings': async (input) => ({ ok: true, settings: settingsPatch(input || {}) }),
    'calendar': async (_, q) => ({ ok: true, data: await loadCalendar(q.get('force') === '1') }),
    'daily': async (_, q) => { const d = await refreshDaily(q.get('force') === '1'); return { ok: !d.error, data: d.data, at: d.at, error: d.error || '' } },
    'sms': async (input) => sendSms(input.mobile, input.geeTestData),
    'login': async (input) => loginBySms(input.mobile, input.code),
    'token': async (input) => bindToken(input.token, input.did),
    'logout': async () => { logout(); return { ok: true } },
    // DSH 桌面版（Electron）会拦截页面里的弹窗，登录页改用系统默认浏览器打开
    'login/open': async (input) => {
      const url = loginUrl(input && input.origin)
      if (!url) throw new Error('拿不到 DSH 的本机地址')
      const child = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { detached: true, stdio: 'ignore', windowsHide: true })
      child.on('error', () => {})
      child.unref()
      return { ok: true, url }
    },
    'sign': async () => {
      const out = await doSign(false)
      const ok = !!(out.game && out.game.ok)
      return { ok, result: out, info: out.game && out.game.info, error: ok ? '' : (out.game && out.game.msg) || '签到失败' }
    },
    'sign/info': async () => ({ ok: true, info: await signInfo() }),
    'gacha': async () => {
      const g = loadGacha(gachaUid())
      return { ok: true, uid: g ? g.uid : '', updatedAt: g ? g.updatedAt : 0, stats: g ? gachaStats(g.pools) : null }
    },
    'gacha/log': async () => ({ ok: true, ...(await fetchGacha(await linkFromGameLog())) }),
    'gacha/link': async (input) => {
      const link = parseGachaLink(input.link)
      if (!link) throw new Error('链接里没有找到 record_id 和 player_id')
      return { ok: true, ...(await fetchGacha(link)) }
    },
    'gacha/import': async (input) => ({ ok: true, ...importGachaJson(input.data) }),
    'gacha/pickdir': async () => {
      const dir = await pickFolder()
      if (!dir) return { ok: false, cancelled: true, error: '' }
      settingsPatch({ gamePath: dir })
      return { ok: true, gamePath: dir, ...(await fetchGacha(await linkFromGameLog())) }
    },
    'gacha/export': async () => ({ ok: true, data: exportGacha() }),
    'roles': async (_, q) => ({ ok: true, list: await loadRoles(q.get('force') === '1') }),
    'battle': async (input, q) => {
      const type = String((input && input.type) || (q && q.get('type')) || '').trim()
      const force = !!(input && input.force) || (q && q.get('force') === '1')
      return { ok: true, data: await loadBattle(type, force) }
    },
    'roles/echo': async (input) => {
      const id = String((input && input.id) || '').replace(/\D/g, '')
      if (!id) throw new Error('缺少角色')
      const out = await roleEchoes(id)
      return { ok: true, ...out }
    },
    'echo/ocr': async (input) => ocrEcho(input.image),
    'echo/score': async (input) => {
      const e = cleanEcho(input.echo)
      const result = scoreEcho(e, store.settings.weightTpl, store.settings.dmgType)
      return { ok: true, echo: e, result, say: input.quiet ? null : echoLine(result) }
    },
    'echo/set': async (input) => {
      if (input && input.action === 'add' && input.echo) {
        store.echoSet.push(cleanEcho(input.echo))
        if (store.echoSet.length > 5) store.echoSet.splice(0, store.echoSet.length - 5)
        saveStore()
      } else if (input && input.action === 'remove') {
        store.echoSet.splice(Number(input.index) || 0, 1); saveStore()
      } else if (input && input.action === 'clear') {
        store.echoSet = []; saveStore()
      }
      return { ok: true, set: echoSetView() }
    },
  }
  const WRITE_APIS = new Set(['roles/echo', 'login/open', 'gacha/pickdir', 'settings', 'sms', 'login', 'token', 'logout', 'sign', 'gacha/log', 'gacha/link', 'gacha/import', 'echo/ocr', 'echo/score', 'echo/set'])

  // 给系统悬浮球：体力 + 最近一条提醒
  function orbInfo() {
    const e = dailyCache.data && dailyCache.data.energy
    const s = store.settings
    const last = notices.list[notices.list.length - 1]
    return {
      logged: !!(store.account && !store.account.invalid),
      energy: e ? { cur: e.cur, total: e.total, refresh: e.refresh } : null,
      full: !!(e && s.staminaRemind && e.cur >= Math.min(e.total, Number(s.threshold) || 220)),
      notice: last ? { seq: last.seq, at: last.at, text: LINE_TEXT[last.line] || '', meta: last.meta || '', line: last.line } : null,
    }
  }
  return {
    orbInfo, api, WRITE_APIS, start, stop, cachedImage,
    templates: Object.fromEntries(Object.entries(WEIGHT_TPLS).map(([k, v]) => [k, v.name])),
  }
}
