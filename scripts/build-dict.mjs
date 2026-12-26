#!/usr/bin/env node
/**
 * build-dict.mjs —— 将 ECDICT 全量 CSV 预处理为按前两个字符分片的静态词库。
 *
 * 用法：
 *   node scripts/build-dict.mjs [csv 路径]
 *   不传参数时默认读取 C:/Users/吴永辉/Downloads/ecdict.csv
 *
 * 产物写入 public/dict/（Vite build 会原样复制到 dist/dict/）：
 *   manifest.json              分片索引、单字母/首字母索引与版本号
 *   <shard>.json.gz            gzip 压缩的紧凑元组数组
 *
 * 分片规则：word 小写后取前两字符 c1、c2；
 *   c1、c2 均在 a-z → `${c1}${c2}`（如 hood → ho）；
 *   仅 c1 在 a-z → `${c1}_`（如 a、a1 → a_；'hood 首字符为撇号则归入 _other）；
 *   其余 → _other。
 * 前端按查询词前两字符只取对应分片，单字母查询直接从 manifest 索引命中，
 * 配合 DecompressionStream + IndexedDB 缓存。
 *
 * 元组列顺序（与 supabase/seed/import_words.sql 字段映射一致，丢弃 pos/detail/audio）：
 *   [word, phonetic, meaning, definition_en, collins, oxford, tag, bnc, frq, exchange, id]
 * 其中 translation -> meaning，definition -> definition_en，
 * 字面两字符 \n 还原为真实换行，空串转 null，id 为 CSV 数据行序号（从 1 开始）。
 */

import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_CSV = 'C:/Users/吴永辉/Downloads/ecdict.csv'
const OUT_DIR = path.join(ROOT, 'public', 'dict')
const VERSION = 'ecdict-tuple-v2'
const HEADER = 'word,phonetic,definition,translation,pos,collins,oxford,tag,bnc,frq,exchange,detail,audio'

const csvPath = process.argv[2] ? path.resolve(process.argv[2]) : DEFAULT_CSV
if (!fs.existsSync(csvPath)) {
  console.error(`[build-dict] CSV 不存在：${csvPath}`)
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
const isAsciiLower = (ch) => typeof ch === 'string' && ch >= 'a' && ch <= 'z'
const shardKeyOf = (word) => {
  const lower = word.toLowerCase()
  const c1 = lower[0]
  const c2 = lower[1]
  if (!isAsciiLower(c1)) return '_other'
  return isAsciiLower(c2) ? `${c1}${c2}` : `${c1}_`
}

function compareLower(a, b) {
  if (a.key < b.key) return -1
  if (a.key > b.key) return 1
  return a.tuple[0] < b.tuple[0] ? -1 : a.tuple[0] > b.tuple[0] ? 1 : 0
}

console.log(`[build-dict] 读取 ${csvPath} …`)
const raw = fs.readFileSync(csvPath, 'utf8')
if (raw.charCodeAt(0) === 0xfeff) throw new Error('CSV 含 BOM，请先去掉 BOM 再运行')
const iter = parseRows(raw)
const header = iter.next().value
if (!header || header.join(',') !== HEADER) {
  throw new Error(`表头不符：${header?.join(',')}`)
}

const shards = new Map()
const singleLetters = {}
const firstByLetter = new Map()
let total = 0
let id = 0
let badRows = 0

for (const row of iter) {
  if (row.length !== 13) {
    badRows += 1
    continue
  }
  // 列：word, phonetic, definition, translation, pos, collins, oxford, tag, bnc, frq, exchange, detail, audio
  const word = row[0]
  if (!word) {
    badRows += 1
    continue
  }
  const key = shardKeyOf(word)
  let bucket = shards.get(key)
  if (!bucket) {
    bucket = []
    shards.set(key, bucket)
  }
  // 元组：[word, phonetic, meaning, definition_en, collins, oxford, tag, bnc, frq, exchange, id]
  // 映射：translation(row[3]) -> meaning，definition(row[2]) -> definition_en
  const entry = {
    key: word.toLowerCase(),
    tuple: [
      word,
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
    ],
  }
  bucket.push(entry)

  // 单字母查询不从分片读取，直接由 manifest 的极小索引精确命中。
  if (entry.key.length === 1 && isAsciiLower(entry.key)) {
    const prev = singleLetters[entry.key]
    if (!prev || (word === entry.key && prev[0] !== entry.key)) {
      singleLetters[entry.key] = entry.tuple
    }
  }
  // 单字母前缀查询取该字母开头的字典序最小词（与分片升序排序一致）。
  const c1 = entry.key[0]
  if (isAsciiLower(c1)) {
    const prev = firstByLetter.get(c1)
    if (!prev || compareLower(entry, { key: prev[0].toLowerCase(), tuple: prev }) < 0) {
      firstByLetter.set(c1, entry.tuple)
    }
  }
  total += 1
}

if (badRows > 0) console.warn(`[build-dict] 跳过 ${badRows} 行异常数据`)

fs.rmSync(OUT_DIR, { recursive: true, force: true })
fs.mkdirSync(OUT_DIR, { recursive: true })

const manifestShards = {}
let totalGz = 0
let totalRaw = 0

for (const [key, bucket] of [...shards.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
  // 按小写词升序，保证前缀匹配取首个的结果稳定可预期
  bucket.sort(compareLower)
  const tuples = bucket.map((entry) => entry.tuple)
  const json = JSON.stringify(tuples)
  const gz = zlib.gzipSync(Buffer.from(json, 'utf8'), { level: 9 })
  const file = `${key}.json.gz`
  fs.writeFileSync(path.join(OUT_DIR, file), gz)
  manifestShards[key] = file
  totalGz += gz.length
  totalRaw += Buffer.byteLength(json)
  console.log(`[build-dict] ${file.padEnd(18)} ${String(tuples.length).padStart(7)} 词  ${(gz.length / 1024 / 1024).toFixed(2)} MB`)
}

const firstWord = {}
for (const ch of 'abcdefghijklmnopqrstuvwxyz') {
  const tuple = firstByLetter.get(ch)
  if (tuple) firstWord[ch] = tuple
}

const manifest = {
  version: VERSION,
  format: 'tuple-v1',
  encoding: 'gzip',
  fields: ['word', 'phonetic', 'meaning', 'definition_en', 'collins', 'oxford', 'tag', 'bnc', 'frq', 'exchange', 'id'],
  total,
  shards: manifestShards,
  singleLetters,
  firstWord,
}
fs.writeFileSync(path.join(OUT_DIR, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)

const largest = Object.values(manifestShards)
  .map((file) => ({ file, bytes: fs.statSync(path.join(OUT_DIR, file)).size }))
  .sort((a, b) => b.bytes - a.bytes)[0]
console.log(
  `[build-dict] 完成：${total} 词，${Object.keys(manifestShards).length} 个分片，` +
  `JSON ${(totalRaw / 1024 / 1024).toFixed(2)} MB → gzip ${(totalGz / 1024 / 1024).toFixed(2)} MB` +
  `，最大单片 ${largest.file} ${(largest.bytes / 1024).toFixed(1)} KB` +
  `（产物目录 ${OUT_DIR}）`,
)
