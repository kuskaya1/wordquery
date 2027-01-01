#!/usr/bin/env node
/**
 * verify-lite/check-tokenizer.mjs —— 从 translate-template.html 提取 v3.3.0 lite 引擎块，
 * 在 node 里原样 eval，对 ref-tokenize-enzh.json（sentencepiece 对拍基准）逐句对拍分词结果。
 * 用法：node scripts/verify-lite/check-tokenizer.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const TPL = path.join(ROOT, 'scripts', 'translate-template.html')
const html = fs.readFileSync(TPL, 'utf8')
const START = '/* ============ v3.3.0 轻量翻译引擎'
const END = 'async function translateLite(m) {'
const i0 = html.lastIndexOf(START)
const i1 = html.indexOf(END)
if (i0 < 0 || i1 < 0 || i1 <= i0) throw new Error('lite 块提取失败')
// 取到 translateLite 函数体结束（紧随其后的 handleLoad 之前）
let seg = html.slice(i0, i1)
const rest = html.slice(i1)
const stop = rest.indexOf('\n\nasync function handleLoad')
if (stop < 0) throw new Error('translateLite 函数体边界未找到')
seg += rest.slice(0, stop)

// eval 块（node 全局；块内引用 post/fetch 等仅在被调用函数里，不触发）
globalThis.self = undefined
const liteEngHolder = {}
const factory = new Function(seg + '\nreturn { liteNormalize, liteEncodeIds, liteEng: liteEng, LITE_TRACKED: LITE_TRACKED };')
const api = factory()

// 装载词表与分数表（与 worker liteParseTables 同源文件）
const vocab = JSON.parse(fs.readFileSync(path.join(HERE, 'model-enzh', 'vocab.json'), 'utf8'))
const tvocab = JSON.parse(fs.readFileSync(path.join(HERE, 'model-enzh', 'target_vocab.json'), 'utf8'))
const id2piece = {}
for (const k in tvocab) id2piece[tvocab[k]] = k
const scores = new Map()
let min = Infinity
for (const line of fs.readFileSync(path.join(HERE, 'model-enzh', 'source.tsv'), 'utf8').split('\n')) {
  if (!line) continue
  const tab = line.indexOf('\t')
  if (tab < 0) continue
  const sc = parseFloat(line.slice(tab + 1))
  if (!isFinite(sc)) continue
  scores.set(line.slice(0, tab), sc)
  if (sc < min) min = sc
}
api.liteEng.vocab = new Map(Object.entries(vocab))
api.liteEng.id2piece = new Map(Object.entries(id2piece))
api.liteEng.scores = scores
api.liteEng.minScore = min

const ref = JSON.parse(fs.readFileSync(path.join(HERE, 'ref-tokenize-enzh.json'), 'utf8'))
let pass = 0
const entries = Object.entries(ref)
for (const [src, r] of entries) {
  const got = api.liteEncodeIds(src).slice(0, -1) // 去掉尾部 </s>
  const ok = got.length === r.ids.length && got.every((v, i) => v === r.ids[i])
  if (ok) pass++
  console.log(ok ? 'PASS' : 'FAIL', JSON.stringify(src))
  if (!ok) console.log('  ref:', JSON.stringify(r.ids), 'pieces:', JSON.stringify(r.pieces))
  else console.log('  got:', JSON.stringify(got))
}
console.log(`分词对拍：${pass}/${entries.length} 一致`)
// 16 句金标准源句的分词（检查 byte fallback / 专名路径）
const gold = JSON.parse(fs.readFileSync(path.join(HERE, 'gold-enzh.json'), 'utf8'))
for (const g of gold) {
  const ids = api.liteEncodeIds(g.src)
  const detok = []
  let bb = []
  for (const t of ids) {
    const p = id2piece[t]
    if (!p) { detok.push('<unk>'); continue }
    if (p.length === 6 && /^<0x[0-9A-Fa-f]{2}>$/.test(p)) { bb.push(parseInt(p.slice(3, 5), 16)); continue }
    if (bb.length) { detok.push(Buffer.from(bb).toString('utf8')); bb = [] }
    detok.push(p)
  }
  if (bb.length) detok.push(Buffer.from(bb).toString('utf8'))
  const norm = detok.join('').split('▁').join(' ').trim()
  console.log('ROUNDTRIP', JSON.stringify(g.src), '→', JSON.stringify(norm))
}
process.exitCode = pass === entries.length ? 0 : 1
