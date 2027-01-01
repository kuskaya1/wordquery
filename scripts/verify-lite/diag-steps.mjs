#!/usr/bin/env node
/**
 * verify-lite/diag-steps.mjs —— 浏览器(wasm)侧对 "Hello, world!" 的逐步解码诊断：
 *   ehs 摘要 + 每步 argmax/piece/top1/top2/gap，输出与 diag-py.json 的逐项对比。
 * ORT API 用 verify-lite/ort.min.mjs（与产物内嵌同一文件），wasm 用 vendored 1.22.0（与验收相同）。
 * 用法：node scripts/verify-lite/diag-steps.mjs
 */
import { spawn } from 'node:child_process'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const CDP_PORT = 9546
const WEB_PORT = 9547
const PROFILE = path.join(HERE, 'edge-profile-diag-' + Date.now())
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>lite-diag</title></head>
<body><div id="st">running</div>
<script type="module">
const log = [];
window.__log = log;
window.__result = null;
function p(...a){ log.push(a.join(' ')); }
try {
  const ort = await import('/ort.min.mjs');
  const w = ort.env.wasm;
  w.wasmPaths = { mjs: 'http://127.0.0.1:__WEB__/vendor/ort-wasm-simd-threaded.jsep.mjs', wasm: 'http://127.0.0.1:__WEB__/vendor/ort-wasm-simd-threaded.jsep.wasm' };
  w.numThreads = 1;
  p('ort version:', ort.env.versions ? JSON.stringify(ort.env.versions) : 'unknown');
  const encBuf = await (await fetch('/model-enzh/encoder_model.int8.onnx')).arrayBuffer();
  const decBuf = await (await fetch('/model-enzh/decoder_model_merged.int8.onnx')).arrayBuffer();
  const tvocab = await (await fetch('/model-enzh/target_vocab.json')).json();
  const id2piece = {}; for (const k in tvocab) id2piece[tvocab[k]] = k;
  const so = { executionProviders: ['wasm'], graphOptimizationLevel: 'all', enableCpuMemArena: false, enableMemPattern: false, executionMode: 'sequential' };
  const enc = await ort.InferenceSession.create(encBuf, so);
  const dec = await ort.InferenceSession.create(decBuf, so);
  p('sessions ready');

  const ids = [15090, 264, 357, 470, 0];
  const N = ids.length;
  const maskData = new BigInt64Array(N);
  for (let i = 0; i < N; i++) maskData[i] = 1n;
  const mask = new ort.Tensor('int64', maskData, [1, N]);
  const encOut = await enc.run({
    input_ids: new ort.Tensor('int64', BigInt64Array.from(ids, v => BigInt(v)), [1, N]),
    attention_mask: mask
  });
  const ehs = encOut.last_hidden_state;
  let mn = Infinity, mx = -Infinity, sum = 0;
  for (let i = 0; i < ehs.data.length; i++) { const v = ehs.data[i]; if (v < mn) mn = v; if (v > mx) mx = v; sum += v; }
  const ehSummary = { min: mn, max: mx, mean: sum / ehs.data.length, head: Array.from(ehs.data.slice(0, 8)).map(v => Math.round(v * 1e6) / 1e6) };
  p('ehs min/max/mean:', mn.toFixed(6), mx.toFixed(6), (sum / ehs.data.length).toFixed(8));
  p('ehs head[0,:8]:', ehSummary.head.join(','));

  const pasts = [null, null, null, null];
  let pos = new ort.Tensor('float32', new Float32Array(0), [1, 1, 0, 1]);
  let tok = 32000;
  const steps = [];
  const outIds = [];
  for (let step = 0; step < 64; step++) {
    const feeds = {
      input_ids: new ort.Tensor('int64', BigInt64Array.of(BigInt(tok)), [1, 1]),
      encoder_attention_mask: mask,
      encoder_hidden_states: ehs,
      use_cache_branch: new ort.Tensor('bool', new Uint8Array([0]), [1]),
      'past_key_values.4.decoder.key': pos
    };
    for (let l = 0; l < 4; l++) {
      feeds['past_key_values.' + l + '.decoder.key'] = pasts[l] || new ort.Tensor('float32', new Float32Array(0), [1, 1, 0, 384]);
    }
    const r = await dec.run(feeds);
    const lg = r.logits.data;
    let a1 = 0, a2 = 1;
    for (let j = 1; j < lg.length; j++) { if (lg[j] > lg[a1]) { a2 = a1; a1 = j; } else if (lg[j] > lg[a2]) a2 = j; }
    const rec = { step, input: tok, argmax: a1, piece: id2piece[a1] || '?', top1: Math.round(lg[a1] * 1e5) / 1e5, top2id: a2, top2piece: id2piece[a2] || '?', top2: Math.round(lg[a2] * 1e5) / 1e5, gap: Math.round((lg[a1] - lg[a2]) * 1e5) / 1e5 };
    steps.push(rec);
    p(JSON.stringify(rec));
    tok = a1;
    if (tok === 0) break;
    outIds.push(tok);
    for (let l2 = 0; l2 < 4; l2++) pasts[l2] = r['present.' + l2 + '.decoder.key'];
    pos = r['present.4.decoder.key'];
  }
  const text = outIds.map(t => id2piece[t] || '?').join('').split('\\u2581').join(' ').trim();
  p('text:', text);
  window.__result = { ehSummary, steps, outIds, text };
} catch (e) {
  p('DIAG_FAIL', e && (e.message || String(e)), e && e.stack ? e.stack.split('\\n').slice(0, 4).join(' | ') : '');
}
window.__done = true;
document.getElementById('st').textContent = 'done';
</script></body></html>`

const web = await new Promise((resolve) => {
  const s = http.createServer((req, res) => {
    const u = decodeURIComponent((req.url || '/').split('?')[0])
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'Content-Length' }
    if (u === '/' || u === '/diag.html') {
      res.writeHead(200, { ...cors, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(PAGE.split('__WEB__').join(String(WEB_PORT))); return
    }
    let f = null
    if (u.startsWith('/vendor/')) f = path.join(ROOT, 'scripts', 'vendor', u.slice('/vendor/'.length))
    else f = path.join(HERE, u.slice(1))
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404, cors); res.end('nf'); return }
    const ct = f.endsWith('.js') || f.endsWith('.mjs') || f.endsWith('.json') ? 'text/javascript; charset=utf-8' : 'application/octet-stream'
    res.writeHead(200, { ...cors, 'Content-Type': ct, 'Content-Length': fs.statSync(f).size, 'Cache-Control': 'no-store' })
    fs.createReadStream(f).pipe(res)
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
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + JSON.stringify(r.exceptionDetails.exception || {}).slice(0, 200))
    return r.result.value
  }
  await send('Page.enable'); await send('Runtime.enable')
  await send('Page.navigate', { url: `http://127.0.0.1:${WEB_PORT}/diag.html` })
  let done = false
  for (let i = 0; i < 600; i++) {
    await sleep(250)
    try { done = await ev('window.__done === true') } catch {}
    if (done) break
  }
  const res = JSON.parse(await ev('JSON.stringify(window.__result)'))
  const logLines = JSON.parse(await ev('JSON.stringify(window.__log || [])'))
  for (const line of logLines) console.log('LOG:', line)
  if (!res) throw new Error('页面推理失败（见 LOG）')
  const py = JSON.parse(fs.readFileSync(path.join(HERE, 'diag-py.json'), 'utf8'))
  console.log('===== JS(wasm) vs Python(CPU) 逐步对比："Hello, world!" =====')
  console.log('ehs JS :', JSON.stringify(res.ehSummary))
  console.log('ehs PY :', JSON.stringify(py.ehs))
  const ehHeadDiff = res.ehSummary.head.map((v, i) => Math.abs(v - py.ehs.head[i])).reduce((a, b) => Math.max(a, b), 0)
  console.log('ehs head 最大偏差:', ehHeadDiff.toExponential(3))
  console.log('step | JS argmax/piece/gap        | PY argmax/piece/gap        | 一致')
  const n = Math.max(res.steps.length, py.steps.length)
  let firstDiff = -1
  for (let i = 0; i < n; i++) {
    const js = res.steps[i], pk = py.steps[i]
    if (!js || !pk) { console.log(i, js ? JSON.stringify(js) : '-', pk ? JSON.stringify(pk) : '-'); continue }
    const ok = js.argmax === pk.argmax
    if (!ok && firstDiff < 0) firstDiff = i
    console.log(`${i}    | ${js.argmax}/${js.piece} gap=${js.gap} | ${pk.argmax}/${pk.piece} gap=${pk.gap} | ${ok ? 'Y' : 'N'}`)
  }
  console.log('JS text:', JSON.stringify(res.text), '| PY text:', JSON.stringify(py.steps ? '你好,世界!' : ''))
  console.log('首个分歧 step:', firstDiff)
} catch (e) {
  console.log('DIAG_FAIL:', e && (e.message || String(e)))
  process.exitCode = 1
} finally {
  try { if (ws) ws.close() } catch {}
  child.kill()
  web.close()
  setTimeout(() => { try { fs.rmSync(PROFILE, { recursive: true, force: true }) } catch {} process.exit(process.exitCode || 0) }, 200)
}
