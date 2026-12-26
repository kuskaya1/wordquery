#!/usr/bin/env node
/**
 * build-standalone.mjs —— 生成完全自包含的单文件 index.html（零外部请求）。
 *
 * 用法：
 *   node scripts/build-standalone.mjs [csv 路径] [--limit=30000]
 *   默认 CSV：C:/Users/吴永辉/Downloads/ecdict.csv
 *   默认入选词数：30000
 *
 * 产物：项目根目录 index.html
 *   - <style> 内联全部 CSS
 *   - <script id="dict-b64" type="text/plain"> 内联 gzip(level 9) → base64 词库
 *   - <script> 内联全部应用 JS（atob → Uint8Array → DecompressionStream 解码 +
 *     精确/前缀/子串/拼写容错搜索 + 本地历史）
 *   - 无 <script src> / <link rel="stylesheet"> / fetch / 外链资源
 *
 * 字段映射与 scripts/build-dict.mjs 一致（丢弃 pos/detail/audio）：
 *   [word, phonetic, meaning, definition_en, collins, oxford, tag, bnc, frq, exchange, id]
 * 其中 translation -> meaning，definition -> definition_en，
 * 字面两字符 \n 还原为真实换行，空串转 null，id 为 CSV 数据行序号（从 1 开始）。
 *
 * 筛选规则：综合词频 = min(COCA frq, BNC bnc)（缺失记 60000），
 * 叠加柯林斯星级 / 牛津 / 中小学与考试 tag 的加权，按综合词频升序取前 N 词。
 */

import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_CSV = 'C:/Users/吴永辉/Downloads/ecdict.csv'
const TEMPLATE = path.join(ROOT, 'scripts', 'standalone-template.html')
const OUT = path.join(ROOT, 'index.html')
const HEADER = 'word,phonetic,definition,translation,pos,collins,oxford,tag,bnc,frq,exchange,detail,audio'
const PLACEHOLDER = '__DICT_B64__'
const DEFAULT_LIMIT = 30000
const MISSING_RANK = 60000

const args = process.argv.slice(2)
const limitArg = args.find((a) => a.startsWith('--limit='))
const DEFAULT_LIMIT_OVERRIDE = limitArg ? Number(limitArg.slice('--limit='.length)) : NaN
const LIMIT = Number.isInteger(DEFAULT_LIMIT_OVERRIDE) && DEFAULT_LIMIT_OVERRIDE > 0
  ? DEFAULT_LIMIT_OVERRIDE
  : DEFAULT_LIMIT
const csvArg = args.find((a) => !a.startsWith('--limit='))
const csvPath = csvArg ? path.resolve(csvArg) : DEFAULT_CSV

if (!fs.existsSync(csvPath)) {
  console.error(`[build-standalone] CSV 不存在：${csvPath}`)
  process.exit(1)
}
if (!fs.existsSync(TEMPLATE)) {
  console.error(`[build-standalone] 模板不存在：${TEMPLATE}`)
  process.exit(1)
}

/** 逐行解析 RFC4180 CSV（引号包裹逗号、"" 转义双引号）。 */
function* parseRows(text) {
  const len = text.length
  let i = 0
  let field = ''
  let row = []
  let quoted = false

  while (i < len) {
    const code = text.charCodeAt(i)
    if (quoted) {
      if (code === 34 /* " */) {
        if (text.charCodeAt(i + 1) === 34) {
          field += '"'
          i += 2
          continue
        }
        quoted = false
        i += 1
        continue
      }
      const start = i
      while (i < len && text.charCodeAt(i) !== 34) i += 1
      field += text.slice(start, i)
      continue
    }
    if (code === 34 && field === '') {
      quoted = true
      i += 1
      continue
    }
    if (code === 44 /* , */) {
      row.push(field)
      field = ''
      i += 1
      continue
    }
    if (code === 13 /* \r */ || code === 10 /* \n */) {
      if (code === 13 && text.charCodeAt(i + 1) === 10) i += 1
      row.push(field)
      yield row
      row = []
      field = ''
      i += 1
      continue
    }
    const start = i
    while (i < len) {
      const c = text.charCodeAt(i)
      if (c === 34 || c === 44 || c === 10 || c === 13) break
      i += 1
    }
    field += text.slice(start, i)
  }
  if (field !== '' || row.length > 0) {
    row.push(field)
    yield row
  }
}

const textToNull = (v) => (v === '' ? null : v.replace(/\\n/g, '\n'))
const intToNull = (v) => (v === '' ? null : Number(v))

function scoreOf(row) {
  const frq = row.frq > 0 ? row.frq : MISSING_RANK
  const bnc = row.bnc > 0 ? row.bnc : MISSING_RANK
  const base = Math.min(frq, bnc)
  const collinsBonus = row.collins > 0 ? (5 - Math.min(5, row.collins)) * 1500 : 0
  const oxfordBonus = row.oxford === 1 ? 800 : 0
  const tagBonus = row.tag ? 600 : 0
  return base + collinsBonus + oxfordBonus + tagBonus
}

console.log(`[build-standalone] 读取 ${csvPath} …`)
const raw = fs.readFileSync(csvPath, 'utf8')
if (raw.charCodeAt(0) === 0xfeff) throw new Error('CSV 含 BOM，请先去掉 BOM 再运行')
const iter = parseRows(raw)
const header = iter.next().value
if (!header || header.join(',') !== HEADER) {
  throw new Error(`表头不符：${header?.join(',')}`)
}

const entries = []
let id = 0
let badRows = 0

for (const row of iter) {
  if (row.length !== 13 || !row[0]) {
    badRows += 1
    continue
  }
  // 列：word, phonetic, definition, translation, pos, collins, oxford, tag, bnc, frq, exchange, detail, audio
  const collins = intToNull(row[5])
  const oxford = intToNull(row[6])
  const tag = textToNull(row[7])
  const bnc = intToNull(row[8])
  const frq = intToNull(row[9])
  const parsed = {
    word: row[0],
    collins: collins || 0,
    oxford: oxford || 0,
    tag: tag || '',
    bnc: bnc || 0,
    frq: frq || 0,
    // 元组：[word, phonetic, meaning, definition_en, collins, oxford, tag, bnc, frq, exchange, id]
    tuple: [
      row[0],
      textToNull(row[1]),
      textToNull(row[3]),
      textToNull(row[2]),
      collins,
      oxford,
      tag,
      bnc,
      frq,
      textToNull(row[10]),
      ++id,
    ],
  }
  parsed.score = scoreOf(parsed)
  entries.push(parsed)
}

console.log(`[build-standalone] 解析 ${entries.length} 行有效词${badRows ? `（跳过 ${badRows} 行异常）` : ''}，按综合词频筛选前 ${LIMIT} 词 …`)
entries.sort((a, b) => a.score - b.score || (a.word.toLowerCase() < b.word.toLowerCase() ? -1 : a.word.toLowerCase() > b.word.toLowerCase() ? 1 : 0))
const selected = entries.slice(0, LIMIT).map((e) => e.tuple)

// 与参考项目同构：词库以 gzip(level 9) → base64 内嵌，运行时 atob + DecompressionStream 解码。
// base64 仅含 A-Za-z0-9+/=，不会触发 </script> 或 HTML 实体转义问题。
const dictJson = JSON.stringify(selected)
const dictGzip = zlib.gzipSync(Buffer.from(dictJson, 'utf8'), { level: 9 })
const dictB64 = dictGzip.toString('base64')

const template = fs.readFileSync(TEMPLATE, 'utf8')
if (!template.includes(PLACEHOLDER)) throw new Error(`模板缺少占位符 ${PLACEHOLDER}`)
const html = template.replace(PLACEHOLDER, () => dictB64)
fs.writeFileSync(OUT, html, 'utf8')

const htmlBytes = Buffer.byteLength(html, 'utf8')
const jsonBytes = Buffer.byteLength(dictJson, 'utf8')
const htmlGzipBytes = zlib.gzipSync(Buffer.from(html, 'utf8'), { level: 9 }).length
console.log(
  `[build-standalone] 完成：入选 ${selected.length} 词，` +
  `词库 JSON ${(jsonBytes / 1048576).toFixed(2)} MB → gzip ${(dictGzip.length / 1048576).toFixed(2)} MB → base64 ${(dictB64.length / 1048576).toFixed(2)} MB，` +
  `index.html ${(htmlBytes / 1048576).toFixed(2)} MB` +
  `（服务端 gzip 约 ${(htmlGzipBytes / 1048576).toFixed(2)} MB）`,
)
