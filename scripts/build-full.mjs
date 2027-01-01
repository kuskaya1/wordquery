#!/usr/bin/env node
/**
 * build-full.mjs —— 生成完全自包含的单文件 wordquery-full.html（零外部请求、ES5 兼容）。
 *
 * 用法：node scripts/build-full.mjs [csv 路径]
 *   默认 CSV：C:/Users/吴永辉/Downloads/ecdict.csv
 *
 * 数据布局（gzip level 9 → base64）：
 *   1. 核心索引：全量词的小写词形按升序以 \n 分隔，拆成 100 片 <script type="text/plain" class="dict-part">，
 *      每片后紧跟进度调用；应用脚本在索引之后立即执行，使搜索尽早可用。
 *   2. 词条扩展字段：按 2048 词分块 gzip，放在应用脚本之后，按需解码并 LRU 缓存（上限 24 块）。
 *      与原版 86MB 原生 JSON 相比，体积大幅下降且不再一次性 JSON.parse 76MB 文本。
 *
 * 运行时解压优先 DecompressionStream('gzip')，老浏览器回退 scripts/es5-inflate.js（纯 ES5 inflate）。
 */

import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { APP_VERSION } from './version.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_CSV = 'C:/Users/吴永辉/Downloads/ecdict.csv'
const TEMPLATE = path.join(ROOT, 'scripts', 'full-template.html')
const CODEC = path.join(ROOT, 'scripts', 'es5-inflate.js')
const OUT = path.join(ROOT, 'wordquery-full.html')
const HEADER = 'word,phonetic,definition,translation,pos,collins,oxford,tag,bnc,frq,exchange,detail,audio'
const PART_COUNT = 100
const DETAIL_BLOCK_SIZE = 2048

const csvPath = process.argv[2] ? path.resolve(process.argv[2]) : DEFAULT_CSV
if (!fs.existsSync(csvPath)) {
  console.error(`[build-full] CSV 不存在：${csvPath}`)
  process.exit(1)
}

/** 逐行解析 RFC4180 CSV（引号包裹逗号、"" 转义双引号）。 */
function* parseRows(text) {
  const len = text.length
  let i = 0, field = '', row = [], quoted = false
  while (i < len) {
    const code = text.charCodeAt(i)
    if (quoted) {
      if (code === 34) {
        if (text.charCodeAt(i + 1) === 34) { field += '"'; i += 2; continue }
        quoted = false; i += 1; continue
      }
      const start = i
      while (i < len && text.charCodeAt(i) !== 34) i += 1
      field += text.slice(start, i)
      continue
    }
    if (code === 34 && field === '') { quoted = true; i += 1; continue }
    if (code === 44) { row.push(field); field = ''; i += 1; continue }
    if (code === 13 || code === 10) {
      if (code === 13 && text.charCodeAt(i + 1) === 10) i += 1
      row.push(field); yield row
      row = []; field = ''; i += 1; continue
    }
    const start = i
    while (i < len) {
      const c = text.charCodeAt(i)
      if (c === 34 || c === 44 || c === 10 || c === 13) break
      i += 1
    }
    field += text.slice(start, i)
  }
  if (field !== '' || row.length > 0) { row.push(field); yield row }
}

const textToNull = (v) => (v === '' ? null : v.replace(/\\n/g, '\n'))
const intToNull = (v) => (v === '' ? null : Number(v))

console.log(`[build-full] 读取 ${csvPath} …`)
const raw = fs.readFileSync(csvPath, 'utf8')
if (raw.charCodeAt(0) === 0xfeff) throw new Error('CSV 含 BOM，请先去掉 BOM 再运行')
const iter = parseRows(raw)
const header = iter.next().value
if (!header || header.join(',') !== HEADER) throw new Error(`表头不符：${header?.join(',')}`)

const tuples = []
let id = 0, badRows = 0
for (const row of iter) {
  if (row.length !== 13 || !row[0]) { badRows += 1; continue }
  // [word, phonetic, meaning(translation), definition_en(definition), collins, oxford, tag, bnc, frq, exchange, id]
  tuples.push([
    row[0],
    textToNull(row[1]),
    textToNull(row[3]),
    textToNull(row[2]),
    intToNull(row[5]),
    intToNull(row[6]),
    textToNull(row[7]),
    intToNull(row[8]),
    intToNull(row[9]),
    textToNull(row[10]),
    ++id,
  ])
}
console.log(`[build-full] 有效词 ${tuples.length}（跳过异常 ${badRows}），按小写词升序排列 …`)
tuples.sort((a, b) => {
  const ka = a[0].toLowerCase(), kb = b[0].toLowerCase()
  return ka < kb ? -1 : ka > kb ? 1 : a[10] - b[10]
})

// 1) 核心索引：小写词序列（已升序）
const wordsText = tuples.map((t) => t[0].toLowerCase()).join('\n')
const wordsGzip = zlib.gzipSync(Buffer.from(wordsText, 'utf8'), { level: 9 })
const wordsB64 = wordsGzip.toString('base64')
const partSize = Math.ceil(wordsB64.length / PART_COUNT)
const parts = []
for (let off = 0; off < wordsB64.length; off += partSize) parts.push(wordsB64.slice(off, off + partSize))
const N = parts.length
const partLines = [
  `<script>window.__dictPartChars=${partSize};window.__dictProgress(0,${N},"loading")</script>`,
]
for (let i = 0; i < N; i++) {
  partLines.push(`<script type="text/plain" class="dict-part">${parts[i]}</script>`)
  partLines.push(`<script>window.__dictProgress(${i + 1},${N},"loading")</script>`)
}
const partsHtml = partLines.join('\n')

// 2) 扩展字段块：丢弃冗余 id（运行时按升序位置 +1 还原）
const detailLines = []
let restGzipBytes = 0
for (let off = 0; off < tuples.length; off += DETAIL_BLOCK_SIZE) {
  const blockIdx = off / DETAIL_BLOCK_SIZE
  const chunk = tuples.slice(off, off + DETAIL_BLOCK_SIZE).map((t) => t.slice(0, 10))
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify(chunk), 'utf8'), { level: 9 })
  restGzipBytes += gz.length
  detailLines.push(`<script type="text/plain" class="dict-detail" id="dict-detail-${blockIdx}">${gz.toString('base64')}</script>`)
}
const detailBlocks = Math.ceil(tuples.length / DETAIL_BLOCK_SIZE)
const blocksHtml = detailLines.join('\n')

const template = fs.readFileSync(TEMPLATE, 'utf8')
const codec = fs.readFileSync(CODEC, 'utf8')
const TRANSLATE_FILES = ['translate-dict.js', 'translate-engine.js', 'translate-engine-enzh.js', 'translate-ui.js']
const translateScripts = TRANSLATE_FILES.map((f) =>
  `<script>\n${fs.readFileSync(path.join(ROOT, 'scripts', f), 'utf8')}\n</script>`
).join('\n')
for (const ph of ['__ES5_CODEC__', '__DETAIL_BLOCKS__', '__DICT_PARTS__', '__DICT_BLOCKS__', '__APP_VERSION__', '__TRANSLATE_SCRIPTS__']) {
  if (!template.includes(ph)) throw new Error(`模板缺少占位符 ${ph}`)
}
const html = template
  .replace('__ES5_CODEC__', () => codec)
  .replace('__TRANSLATE_SCRIPTS__', () => translateScripts)
  .replace('__DETAIL_BLOCKS__', () => String(detailBlocks))
  .replace(/__APP_VERSION__/g, () => APP_VERSION)
  .replace('__DICT_PARTS__', () => partsHtml)
  .replace('__DICT_BLOCKS__', () => blocksHtml)
const MAX_HTML_BYTES = 100 * 1024 * 1024
const htmlBytes = Buffer.byteLength(html, 'utf8')
if (htmlBytes > MAX_HTML_BYTES) {
  throw new Error(
    `wordquery-full.html 体积 ${(htmlBytes / 1048576).toFixed(2)} MB 超过 100 MB 上限；` +
    `请另开独立 HTML 文件拆分词典或翻译模块后再构建。`
  )
}
fs.writeFileSync(OUT, html, 'utf8')


const htmlGzipBytes = zlib.gzipSync(Buffer.from(html, 'utf8'), { level: 9 }).length
console.log(
  `[build-full] 完成：${tuples.length} 词，` +
  `核心索引 ${(Buffer.byteLength(wordsText) / 1048576).toFixed(2)} MB → gzip ${(wordsGzip.length / 1048576).toFixed(2)} MB → base64 ${(wordsB64.length / 1048576).toFixed(2)} MB（${N} 片），` +
  `扩展字段 ${detailBlocks} 块 gzip ${(restGzipBytes / 1048576).toFixed(2)} MB，` +
  `wordquery-full.html ${(htmlBytes / 1048576).toFixed(2)} MB` +
  `（服务端 gzip 约 ${(htmlGzipBytes / 1048576).toFixed(2)} MB）`,
)
