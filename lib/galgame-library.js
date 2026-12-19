// [本地修改] 达妮娅 Galgame 素材库：把 AnimaVN seed_data 里的角色卡、立绘、背景、音乐
// 读成我们自己的卡片目录（只读索引，不跑 AnimaVN）。素材文件本身在
// ~/.dsh/dania-galgame/library/animavn/（tools/import-animavn-assets.mjs 搬进来）。
import fs from 'node:fs'
import path from 'node:path'
import { DANIA_SYSTEM_PROMPT } from './galgame.js'

const THEME_ASSET = '/dsh-dania/asset/'
const LIBRARY_URL = '/dsh-dania/api/galgame-native/library-file?p='

// 达妮娅的 20 张表情（主题自带 assets/mascot，256×256 chibi）
const DANIA_SPRITES = [
  ['待机', ['默认', '平静', '普通'], '01-idle', '安静地待着，平常说话'],
  ['微笑', ['打招呼', '招呼', '开心', '高兴', '友好', '笑'], '02-greet', '抬手打招呼，心情不错'],
  ['醒来', ['迷糊', '刚醒'], '03-wake', '刚睡醒、迷迷糊糊'],
  ['撒娇', ['抓住', '粘人'], '04-grab', '伸手抓住你，想靠近'],
  ['认真', ['看书', '读书'], '05-read', '低头看书，认真安静'],
  ['得意', ['灵光', '想到', '兴奋'], '06-idea', '想到什么主意，有点得意'],
  ['贪吃', ['吃东西', '好吃'], '07-eat', '吃东西，被投喂'],
  ['调皮', ['吹泡泡', '泡泡'], '08-bubble', '吹泡泡，轻松调皮'],
  ['难过', ['低落', '失落', '沮丧'], '09-gloom', '情绪低落'],
  ['无聊', ['捏泡泡纸', '放松'], '10-bubblewrap', '捏泡泡纸，无聊放松'],
  ['悠闲', ['喝水'], '11-drink', '喝水，悠闲歇着'],
  ['睡觉', ['困', '累了'], '12-sleep', '睡着了'],
  ['困倦', ['打哈欠'], '13-yawn', '打哈欠，犯困'],
  ['疑惑', ['怀疑', '不解'], '14-doubt', '歪头打量，疑惑'],
  ['吐槽', ['指', '提醒'], '15-point', '伸手指你，吐槽'],
  ['生气', ['恼火'], '16-angry', '生气'],
  ['含泪', ['委屈', '想哭'], '17-tear', '眼里含着泪'],
  ['慌张', ['紧张', '慌了'], '18-panic', '慌张，被戳穿'],
  ['大哭', ['哭', '崩溃'], '19-cry', '大哭'],
  ['摸鱼', ['玩方块', '发呆', '俄罗斯方块'], '20-tetris', '玩方块，摸鱼发呆'],
]

const DANIA_FIRST_MES = [
  '[场景:卧室]',
  '[表情:微笑]',
  '「漂泊者同学，你终于来了。」',
  '[表情:调皮]',
  '「我还以为你把我一个人丢在星炬学院里，自己偷偷溜掉呢。……Meow~ 开个玩笑。」',
  '[表情:待机]',
  '「那么，今天想聊什么？我待会儿还有事，所以——趁现在，把想说的都说出来吧。」',
].join('\n')

// 主题自带 CG 插画当额外场景（做「梦」之类的过场）
const CG_SCENE_PACK = {
  id: 'dania-cg',
  name: '达妮娅插画',
  description: '主题自带的开机 CG，当额外场景用',
  bgs: [
    ['仲夏午后', 'dania-summer.webp', ['夏天', '午后', '阳光']],
    ['晨曦的泡', 'dania-dawn.webp', ['清晨', '晨曦', '早晨']],
    ['泡影的梦', 'dania-bubble.webp', ['梦', '泡影', '夜里']],
    ['光影双生', 'dania-twins.webp', ['双生', '影子']],
    ['绮丽幻梦', 'dania-fantasy.webp', ['幻梦', '绮丽']],
  ].map(([label, file, aliases]) => ({
    label, aliases, description: label, url: THEME_ASSET + file, file,
  })),
  bgms: [],
}

const THEME_MUSIC_PACK = {
  id: 'dania-music',
  name: '达妮娅角色曲',
  description: '主题自带的两首角色曲',
  bgs: [],
  bgms: [
    { label: '坠入虚无', aliases: ['角色曲1'], description: '达妮娅角色曲', url: THEME_ASSET + encodeURIComponent('坠入虚无.mp3'), file: '坠入虚无.mp3' },
    { label: '直到下次再见', aliases: ['角色曲2'], description: '达妮娅角色曲', url: THEME_ASSET + encodeURIComponent('直到下次再见.mp3'), file: '直到下次再见.mp3' },
  ],
}

function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return fallback }
}

export function createLibrary({ galgameDir }) {
  const libraryDir = path.join(galgameDir, 'library')
  const seedDir = path.join(libraryDir, 'animavn', 'seed_data')
  let cache = null

  function libraryUrl(rel) {
    // rel 用 '/' 分隔，相对 libraryDir
    return LIBRARY_URL + encodeURIComponent(rel.split(path.sep).join('/'))
  }

  function scanScenePacks() {
    const packs = {}
    if (fs.existsSync(seedDir)) {
      for (const entry of fs.readdirSync(seedDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue
        const folder = entry.name
        const raw = readJson(path.join(seedDir, folder, 'scene.json'))
        if (!raw) continue
        const baseRel = path.join('animavn', 'seed_data', folder)
        packs[folder] = {
          id: folder,
          name: String(raw.name || folder),
          description: String(raw.description || ''),
          bgs: (Array.isArray(raw.bgs) ? raw.bgs : []).map((bg) => ({
            label: String(bg.label || bg.file || ''),
            aliases: Array.isArray(bg.aliases) ? bg.aliases.map(String) : [],
            description: String(bg.description || ''),
            file: path.join(baseRel, bg.file || ''),
            url: libraryUrl(path.join(baseRel, bg.file || '')),
          })),
          bgms: (Array.isArray(raw.bgms) ? raw.bgms : []).map((bgm) => ({
            label: String(bgm.label || bgm.file || ''),
            aliases: Array.isArray(bgm.aliases) ? bgm.aliases.map(String) : [],
            description: String(bgm.description || ''),
            file: path.join(baseRel, bgm.file || ''),
            url: libraryUrl(path.join(baseRel, bgm.file || '')),
          })),
          titleBgm: String(raw.title_bgm || ''),
        }
      }
    }
    return packs
  }

  function collectScenes(packs, ids, extra = []) {
    const seen = new Set()
    const out = []
    const add = (item, packId) => {
      if (!item || !item.label || seen.has(item.label)) return
      seen.add(item.label)
      out.push({ ...item, pack: packId })
    }
    for (const id of ids) for (const bg of (packs[id]?.bgs || [])) add(bg, id)
    for (const pack of extra) for (const bg of pack.bgs) add(bg, pack.id)
    return out
  }
  function collectBgms(packs, ids, extra = []) {
    const seen = new Set()
    const out = []
    const add = (item, packId) => {
      if (!item || !item.label || seen.has(item.label)) return
      seen.add(item.label)
      out.push({ ...item, pack: packId })
    }
    for (const id of ids) for (const bgm of (packs[id]?.bgms || [])) add(bgm, id)
    for (const pack of extra) for (const bgm of pack.bgms) add(bgm, pack.id)
    return out
  }

  function builtinDania(packs) {
    const ids = ['campus', 'modern-daily']
    const bgmIds = ['music-a', 'music-b', 'music-c']
    const scenes = collectScenes(packs, ids, [CG_SCENE_PACK])
    const bgms = collectBgms(packs, bgmIds, [THEME_MUSIC_PACK])
    const sprites = DANIA_SPRITES.map(([label, aliases, file, description]) => ({
      label, aliases, description, file, url: THEME_ASSET + file + '.webp',
    }))
    return {
      id: 'dania',
      source: 'builtin',
      folder: '',
      name: '达妮娅',
      creator: 'dsh-dania',
      version: 'v1.0 · 本地原生',
      tags: ['达妮娅', '鸣潮', '星炬学院', '角色扮演'],
      creatorNotes: '内置的达妮娅（鸣潮）角色卡。人设取自本地提示词；立绘是主题自带的 20 张表情。',
      description: '达妮娅（鸣潮），星炬学院虚质科学部。被造出来的锚点，体内封着阿列夫一的碎片，正在倒计时里演最后一段日子。',
      personality: '轻快、上扬，爱开玩笑；越亲近越说反话；嘴上说讨厌，心里在数还能见几次。',
      scenario: '星炬学院。对话对象是漂泊者同学。',
      firstMes: DANIA_FIRST_MES,
      alternateGreetings: [],
      mesExample: '',
      systemPrompt: DANIA_SYSTEM_PROMPT,
      postHistoryInstructions: '',
      characterBook: null,
      extensions: {},
      avatarUrl: THEME_ASSET + 'icon.png',
      sprites,
      scenes,
      bgms,
      defaultScene: '卧室',
      defaultMusic: '日常',
      seed: { scene_packs: { bg: ids, bgm: bgmIds } },
    }
  }

  function scan() {
    if (cache) return cache
    const packs = scanScenePacks()
    const cards = [builtinDania(packs)]
    if (fs.existsSync(seedDir)) {
      const folders = fs.readdirSync(seedDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)
      for (const folder of folders) {
        if (folder === 'dania') continue // 达妮娅用内置卡（主题表情）；素材包里那份跳过
        const raw = readJson(path.join(seedDir, folder, 'card.json'))
        if (!raw) continue
        const d = raw.data || raw
        const seed = readJson(path.join(seedDir, folder, 'seed.json'), {}) || {}
        const baseRel = path.join('animavn', 'seed_data', folder)
        const sprites = []
        const spriteRows = readJson(path.join(seedDir, folder, 'sprites.json'), [])
        for (const row of Array.isArray(spriteRows) ? spriteRows : []) {
          sprites.push({
            label: String(row.label || ''),
            aliases: Array.isArray(row.aliases) ? row.aliases.map(String) : [],
            description: String(row.description || ''),
            file: row.file || '',
            url: libraryUrl(path.join(baseRel, 'sprites', String(row.file || ''))),
            effect: row.effect || null,
          })
        }
        const bgIds = Array.isArray(seed.scene_packs?.bg) ? seed.scene_packs.bg : []
        const bgmIds = Array.isArray(seed.scene_packs?.bgm) ? seed.scene_packs.bgm : []
        const scenes = collectScenes(packs, bgIds)
        const bgms = collectBgms(packs, bgmIds)
        cards.push({
          id: 'animavn-' + folder,
          source: 'animavn',
          folder,
          name: String(d.name || folder),
          creator: String(d.creator || 'AnimaVN'),
          version: String(d.character_version || ''),
          tags: Array.isArray(d.tags) ? d.tags.map(String) : [],
          creatorNotes: String(d.creator_notes || ''),
          description: String(d.description || ''),
          personality: String(d.personality || ''),
          scenario: String(d.scenario || ''),
          firstMes: String(d.first_mes || ''),
          alternateGreetings: Array.isArray(d.alternate_greetings) ? d.alternate_greetings.map(String) : [],
          mesExample: String(d.mes_example || ''),
          systemPrompt: String(d.system_prompt || ''),
          postHistoryInstructions: String(d.post_history_instructions || ''),
          characterBook: d.character_book || null,
          extensions: d.extensions && typeof d.extensions === 'object' ? d.extensions : {},
          avatarUrl: libraryUrl(path.join(baseRel, 'avatar.webp')),
          sprites,
          scenes,
          bgms,
          defaultScene: scenes[0]?.label || '',
          defaultMusic: bgms[0]?.label || '',
          seed,
        })
      }
    }
    cache = { cards, packs }
    return cache
  }

  /** 把 library 目录下的相对路径解析成绝对路径；越界或不存在返回 null。 */
  function resolveFile(rel) {
    const clean = String(rel || '').replace(/\\/g, '/').replace(/^\/+/, '')
    if (!clean || clean.includes('..')) return null
    const full = path.resolve(libraryDir, clean)
    const root = path.resolve(libraryDir) + path.sep
    if (!full.startsWith(root)) return null
    try {
      if (!fs.statSync(full).isFile()) return null
      return full
    } catch {
      return null
    }
  }

  function invalidate() { cache = null }

  return {
    libraryDir,
    scan,
    cards: () => scan().cards,
    card: (id) => scan().cards.find((c) => c.id === id) || null,
    packs: () => scan().packs,
    resolveFile,
    invalidate,
  }
}
