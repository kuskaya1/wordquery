#!/usr/bin/env node
/**
 * verify-lite/diag-3.mjs —— 在产物 translate.html 页面上下文里复刻 worker 的编码链路：
 *   fetch 页面自身 HTML → 提取 lite 引擎块 → eval（与 worker 同一份代码、同一份内嵌归一化表）；
 *   从 mirror 下载 vocab/target_vocab/source.tsv（与 worker 相同 URL、相同字节）→ 构造词表；
 *   对 16 句跑 liteEncodeIds，dump ids。用于对比 node check-tokenizer 的结果。
 * 用法：node scripts/verify-lite/diag-3.mjs
 */
import { spawn } from 'node:child_process'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const CDP_PORT = 9550
const WEB_PORT = 9551
const PROFILE = path.join(HERE, 'edge-profile-diag3-' + Date.now())
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const gold = JSON.parse(fs.readFileSync(path.join(HERE, 'gold-enzh.json'), 'utf8'))
const SRC = gold.map((g) => g.src)

const MIME = { '.html': 'text/html; charset=utf-8', '.json': 'application/json', '.yml': 'text/yaml', '.tsv': 'text/plain' }
const web = await new Promise((resolve) => {
  const s = http.createServer((req, res) => {
    const u = decodeURIComponent((req.url || '/').split('?')[0])
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'Content-Length' }
    if (u === '/' || u === '/index.html') {
      res.writeHead(200, { ...cors, 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store' })
      fs.createReadStream(path.join(ROOT, 'translate.html')).pipe(res)
      return
    }
    const mLITE = /^\/marcosremar2\/firefox-translations-ucast-onnx\/en-zh\/resolve\/main\/(.+)$/.exec(u)
    if (mLITE) {
      const f = path.join(HERE, 'model-enzh', mLITE[1])
      if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404, cors); res.end('nf'); return }
      res.writeHead(200, { ...cors, 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Content-Length': fs.statSync(f).size, 'Cache-Control': 'no-store' })
      fs.createReadStream(f).pipe(res)
      return
    }
    res.writeHead(404, cors)
    res.end('nf')
  })
  s.listen(WEB_PORT, '127.0.0.1', () => resolve(s))
})

const child = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions', '--disable-background-networking', '--disable-features=Translate',
  `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${PROFILE}`, 'about:blank'], { stdio: 'ignore' })

let ws = null
const pending = new Map()
let seq = 0
try {
  let target = null
  for (let i = 0; i < 100; i++) {
    try { const l = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json(); target = l.find((x) => x.type === 'page' && x.webSocketDebuggerUrl); if (target) break } catch {}
    await sleep(150)
  }
  if (!target) throw new Error('no CDP target')
  ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((r) => ws.addEventListener('open', r))
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data)
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result) }
  })
  const send = (method, params = {}) => new Promise((res, rej) => { const mid = ++seq; pending.set(mid, { res, rej }); ws.send(JSON.stringify({ id: mid, method, params })) })
  const ev = async (expr, awaitPromise = false) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + JSON.stringify(r.exceptionDetails.exception || {}).slice(0, 400))
    return r.result.value
  }
  await send('Page.enable'); await send('Runtime.enable')
  await send('Page.navigate', { url: `http://127.0.0.1:${WEB_PORT}/` })
  for (let i = 0; i < 120; i++) { await sleep(250); try { if (await ev('!!window.__wqNeural')) break } catch {} }

  const result = await ev(`(async () => {
    // 1) 取页面自身源码，提取 lite 引擎块（与 worker 同一份代码）
    const html = await (await fetch('/', { cache: 'no-store' })).text();
    const START = '/* ============ v3.3.0 轻量翻译引擎';
    const END = 'async function translateLite(m) {';
    const i0 = html.lastIndexOf(START);
    const i1 = html.indexOf(END);
    if (i0 < 0 || i1 < 0) return { err: 'lite block not found' };
    let seg = html.slice(i0, i1);
    const rest = html.slice(i1);
    const stop = rest.indexOf('\\n\\nasync function handleLoad');
    if (stop < 0) return { err: 'end anchor not found' };
    seg += rest.slice(0, stop);
    // 2) mirror 下载词表（与 worker 相同 URL/字节）
    const base = location.origin + '/marcosremar2/firefox-translations-ucast-onnx/en-zh/resolve/main/';
    const [vocab, tvocab, tsvText] = await Promise.all([
      (await fetch(base + 'vocab.json')).json(),
      (await fetch(base + 'target_vocab.json')).json(),
      (await fetch(base + 'source.tsv')).text()
    ]);
    const id2piece = {}; for (const k in tvocab) id2piece[tvocab[k]] = k;
    // 3) eval lite 块（提供块依赖的 stub，避免引用未定义的全局）
    const fake = { post: () => {}, needInline: async () => '', wasmState: {}, CFG: { cacheMode: 'none' }, caches: undefined, hasIdb: () => false, idbGet: async () => null, idbPut: async () => false, CACHE_NAME: 'x', headOk: async () => true, hostOf: (u) => u, withTimeout: (p) => p, CDN_TIMEOUT: 12000, PROBE_TIMEOUT: 4000, CURRENT_ID: 0, CURRENT_DIR: '', pipes: {}, disposePipe: async () => ({}), revokeWorkerInlineWasmBlobs: () => {}, fmtMB: () => '', b64ToBytes: () => new Uint8Array(0), gunzip: async () => new Uint8Array(0), errText: (e) => String(e), fetch: fetch };
    const keys = Object.keys(fake);
    const vals = keys.map((k) => fake[k]);
    const factory = new Function(...keys, seg + '\\n;return { liteNormalize, liteEncodeIds, liteEng };');
    const api = factory(...vals);
    const scores = new Map();
    let min = Infinity;
    for (const line of tsvText.split('\\n')) {
      if (!line) continue;
      const tab = line.indexOf('\\t');
      if (tab < 0) continue;
      const sc = parseFloat(line.slice(tab + 1));
      if (!isFinite(sc)) continue;
      scores.set(line.slice(0, tab), sc);
      if (sc < min) min = sc;
    }
    api.liteEng.vocab = new Map(Object.entries(vocab));
    api.liteEng.id2piece = new Map(Object.entries(id2piece));
    api.liteEng.scores = scores;
    api.liteEng.minScore = min;
    // 4) encode 16 句
    const srcs = ${JSON.stringify(SRC)};
    const out = srcs.map((s) => ({ src: s, ids: api.liteEncodeIds(s), norm: api.liteNormalize(s) }));
    return { deltaCount: Object.keys(api.LITE_DELTA || {}).length || api.liteEng.deltaCount || -1, out };
  })()`, true)

  if (result.err) throw new Error(result.err)
  console.log('===== 浏览器内复刻 worker 编码链路（产物 HTML 的 lite 代码 + mirror 词表）=====')
  for (const o of result.out) {
    console.log('ids:', JSON.stringify(o.ids), '| norm head:', JSON.stringify(o.norm.slice(0, 24)), '| src:', JSON.stringify(o.src))
  }
  // 与 node check-tokenizer 已知正确值对比（第 1 句）
  const first = result.out[0]
  console.log('第 1 句 ids === [15090,264,357,470,0]:', JSON.stringify(first.ids) === '[15090,264,357,470,0]')
  fs.writeFileSync(path.join(HERE, 'diag-3-ids.json'), JSON.stringify(result.out, null, 1))
  console.log('saved diag-3-ids.json')
} catch (e) {
  console.log('DIAG3_FAIL:', e && (e.message || String(e)))
  process.exitCode = 1
} finally {
  try { if (ws) ws.close() } catch {}
  child.kill()
  web.close()
  setTimeout(() => { try { fs.rmSync(PROFILE, { recursive: true, force: true }) } catch {} process.exit(process.exitCode || 0) }, 200)
}
