// 把 AnimaVN 的公网素材一次性搬进我们自己的素材库目录（只当素材，不依赖它的运行时代码）。
// 用法：node tools/import-animavn-assets.mjs [--src F:\dsh-downloads\AnimaVN] [--dest <dir>]
// 默认目标：~/.dsh/dania-galgame/library/animavn
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

function arg(name, fallback) {
  const i = process.argv.indexOf('--' + name)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}
const SRC = path.resolve(arg('src', 'F:\\dsh-downloads\\AnimaVN'))
const DSH_HOME = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
const DEST = path.resolve(arg('dest', path.join(DSH_HOME, 'dania-galgame', 'library', 'animavn')))

const COPIES = [
  ['AnimaBackend/app/seed_data', 'seed_data'], // 角色卡、立绘、场景、音乐、默认预设
  ['frontend/public/vn', 'vn'],                // 示例立绘/背景/音乐（Ren'Py The Question、Kevin MacLeod）
  ['docs/images', 'docs-images'],              // 界面截图（参考用）
]

function copyDir(from, to) {
  if (!fs.existsSync(from)) { console.log('skip (missing):', from); return 0 }
  fs.mkdirSync(path.dirname(to), { recursive: true })
  fs.cpSync(from, to, { recursive: true, force: true })
  let bytes = 0
  let count = 0
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else { count += 1; bytes += fs.statSync(full).size }
    }
  }
  walk(to)
  console.log('copied:', path.relative(SRC, from), '->', to, `(${count} files, ${(bytes / 1048576).toFixed(1)} MB)`)
  return count
}

let version = ''
try { version = execFileSync('git', ['-C', SRC, 'log', '-1', '--oneline'], { encoding: 'utf8' }).trim() } catch {}

let total = 0
for (const [rel, name] of COPIES) total += copyDir(path.join(SRC, rel), path.join(DEST, name))

fs.mkdirSync(DEST, { recursive: true })
fs.writeFileSync(path.join(DEST, 'SOURCE.md'), [
  '# AnimaVN 素材副本',
  '',
  '- 来源：https://github.com/JayziLi/AnimaVN （MIT；各素材包自带 CREDITS.txt，署名别删）',
  `- 本地来源：${SRC}`,
  version ? `- 版本：${version}` : '',
  `- 搬运时间：${new Date().toISOString()}`,
  '',
  '这里只有素材（角色卡 / 立绘 / 背景 / 音乐 / 示例卡）。运行时代码不来自这里。',
  '',
].filter(Boolean).join('\n'), 'utf8')

console.log(`done: ${total} files -> ${DEST}`)
