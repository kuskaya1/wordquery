#!/usr/bin/env node
/**
 * verify-lite/fetch-model.mjs —— 从 hf-mirror.com 下载 marcosremar2/firefox-translations-ucast-onnx
 * 的 en-zh 与 zh-en 全套文件到 verify-lite/model-enzh / model-zhen，记录逐文件字节数与 SHA-256。
 *
 * 用法：node scripts/verify-lite/fetch-model.mjs [en-zh|zh-en|all]
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const BASE = 'https://hf-mirror.com/marcosremar2/firefox-translations-ucast-onnx/resolve/main/'
const PATIENCE = 6

const EN_ZH = ['encoder_model.int8.onnx', 'decoder_model_merged.int8.onnx', 'vocab.json', 'target_vocab.json', 'source.tsv', 'source.spm', 'target.spm', 'model.yml']
const ZH_EN = ['encoder_model.int8.onnx', 'decoder_model_merged.int8.onnx', 'vocab.json', 'target_vocab.json', 'source.tsv']
const CONV = ['bergamot_model.py', 'bergamot_parity.py', 'export_bergamot.py']

function fetchOnce(url, out, expectBytes) {
  return new Promise((resolve) => {
    // node 22 自带 fetch；跟随重定向（hf-mirror resolve → CDN）
    fetch(url, { redirect: 'follow' }).then(async (res) => {
      if (!res.ok) { resolve({ ok: false, status: res.status }); return }
      const buf = Buffer.from(await res.arrayBuffer())
      if (expectBytes > 0 && buf.length !== expectBytes) { resolve({ ok: false, status: `size ${buf.length} != ${expectBytes}` }); return }
      if (expectBytes === -1 && buf.length < 200 && (buf[0] === 0x7b || buf[0] === 0x5b || /^[\s]*Error|Entry not found/i.test(buf.toString('utf8', 0, 60)))) {
        resolve({ ok: false, status: 'lfs pointer / error page: ' + buf.toString('utf8', 0, 80) }); return
      }
      fs.writeFileSync(out, buf)
      resolve({ ok: true, bytes: buf.length, sha: crypto.createHash('sha256').update(buf).digest('hex') })
    }).catch((e) => resolve({ ok: false, status: e.message }))
  })
}

async function fetchFile(dir, url, out, expectBytes) {
  fs.mkdirSync(path.dirname(out), { recursive: true })
  let last = null
  for (let i = 0; i < PATIENCE; i++) {
    const r = await fetchOnce(url, out, expectBytes)
    if (r.ok) return r
    last = r
    await new Promise((res) => setTimeout(res, 800 + i * 600))
  }
  throw new Error(`下载失败 ${url}: ${JSON.stringify(last)}`)
}

async function fetchDir(repoDir, files, outDir, expect) {
  const rows = []
  for (const f of files) {
    const url = BASE + repoDir + '/' + f + (f.endsWith('.py') ? '' : '?download=true')
    const out = path.join(outDir, f)
    if (fs.existsSync(out) && fs.statSync(out).size > 0 && expect[f] && fs.statSync(out).size === expect[f]) {
      const sha = crypto.createHash('sha256').update(fs.readFileSync(out)).digest('hex')
      rows.push([f, fs.statSync(out).size, sha, 'cached'])
      continue
    }
    const r = await fetchFile(outDir, url, out, expect[f] || -1)
    if (f === 'LICENSE' && !fs.existsSync(path.join(outDir, f))) { /* skip */ }
    rows.push([f, r.bytes, r.sha, 'ok'])
  }
  return rows
}

// 期望体积表：先 HEAD 探测一次写入 expectations.json，重跑时校验
function loadExpect(dir) {
  const p = path.join(HERE, dir, 'expectations.json')
  try { return JSON.parse(fs.readFileSync(p, 'utf8')) } catch (e) { return {} }
}

const target = process.argv[2] || 'all'
const manifest = {}

if (target === 'en-zh' || target === 'all') {
  const rows = await fetchDir('en-zh', EN_ZH, path.join(HERE, 'model-enzh'), loadExpect('model-enzh'))
  manifest['en-zh'] = rows
}
if (target === 'zh-en' || target === 'all') {
  const rows = await fetchDir('zh-en', ZH_EN, path.join(HERE, 'model-zhen'), loadExpect('model-zhen'))
  manifest['zh-en'] = rows
}
if (target === 'conv') {
  const rows = await fetchDir('conversion', CONV, path.join(HERE, 'conversion'), loadExpect('conversion'))
  manifest['conversion'] = rows
}

for (const [dir, rows] of Object.entries(manifest)) {
  console.log(`\n== ${dir}`)
  let total = 0
  for (const [f, bytes, sha] of rows) {
    total += bytes
    console.log(`  ${f.padEnd(34)} ${String(bytes).padStart(12)}  ${sha.slice(0, 16)}`)
  }
  console.log(`  TOTAL ${total} (${(total / 1048576).toFixed(2)} MB)`)
  fs.mkdirSync(path.join(HERE, dir), { recursive: true })
  fs.writeFileSync(path.join(HERE, dir, 'manifest.json'), JSON.stringify(rows, null, 2))
}
