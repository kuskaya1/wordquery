#!/usr/bin/env node
/**
 * verify-lite/diag-2.mjs —— 定位 "Hello, world!" 在验收 Worker 中解码分歧的环境因素：
 *   A) 主线程 + http wasmPaths（已证与 Python 一致，作对照）
 *   B) 主线程 + Blob URL wasmPaths（模拟验收内嵌回退）
 *   C) module Worker + Blob URL wasmPaths（复刻验收 worker 环境）
 * 三模式对比 ehs 摘要与解码文本。
 * 用法：node scripts/verify-lite/diag-2.mjs
 */
import { spawn } from 'node:child_process'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const CDP_PORT = 9548
const WEB_PORT = 9549
const PROFILE = path.join(HERE, 'edge-profile-diag2-' + Date.now())
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const RUN_FN = String.raw`
async function runOnce(ort, wasmPaths, ids) {
  const w = ort.env.wasm;
  w.wasmPaths = wasmPaths;
  w.numThreads = 1;
  const encBuf = await (await fetch('http://127.0.0.1:__WEB__/model-enzh/encoder_model.int8.onnx')).arrayBuffer();
  const decBuf = await (await fetch('http://127.0.0.1:__WEB__/model-enzh/decoder_model_merged.int8.onnx')).arrayBuffer();
  const tvocab = await (await fetch('http://127.0.0.1:__WEB__/model-enzh/target_vocab.json')).json();
  const id2piece = {}; for (const k in tvocab) id2piece[tvocab[k]] = k;
  const so = { executionProviders: ['wasm'], graphOptimizationLevel: 'all', enableCpuMemArena: false, enableMemPattern: false, executionMode: 'sequential' };
  const enc = await ort.InferenceSession.create(encBuf, so);
  const dec = await ort.InferenceSession.create(decBuf, so);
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
  const pasts = [null, null, null, null];
  let pos = new ort.Tensor('float32', new Float32Array(0), [1, 1, 0, 1]);
  let tok = 32000;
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
    let a1 = 0;
    for (let j = 1; j < lg.length; j++) { if (lg[j] > lg[a1]) a1 = j; }
    tok = a1;
    if (tok === 0) break;
    outIds.push(tok);
    for (let l2 = 0; l2 < 4; l2++) pasts[l2] = r['present.' + l2 + '.decoder.key'];
    pos = r['present.4.decoder.key'];
  }
  const text = outIds.map(t => id2piece[t] || '?').join('').split('▁').join(' ').trim();
  return { ehSummary, text, outIds };
}`

const WORKER_SRC = `
import('http://127.0.0.1:${'__WEB__'}/ort.min.mjs').then(async (mod) => {
  const ort = mod;
  ${RUN_FN}
  try {
    const mjs = await (await fetch('http://127.0.0.1:__WEB__/vendor/ort-wasm-simd-threaded.jsep.mjs')).text();
    const wasm = await (await fetch('http://127.0.0.1:__WEB__/vendor/ort-wasm-simd-threaded.jsep.wasm')).arrayBuffer();
    const mjsUrl = URL.createObjectURL(new Blob([mjs], { type: 'text/javascript' }));
    const wasmUrl = URL.createObjectURL(new Blob([wasm], { type: 'application/wasm' }));
    const r = await runOnce(ort, { mjs: mjsUrl, wasm: wasmUrl }, [15090, 264, 357, 470, 0]);
    self.postMessage({ t: 'C', r });
  } catch (e) {
    self.postMessage({ t: 'C', err: String(e && (e.message || e)) });
  }
});
`

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>lite-diag2</title></head>
<body><div id="st">running</div>
<script type="module">
const log = [];
window.__log = log;
window.__result = {};
function p(...a){ log.push(a.join(' ')); }
const ort = await import('/ort.min.mjs');
${RUN_FN}
const IDS = [15090, 264, 357, 470, 0];
try {
  // A: 主线程 + http wasmPaths
  const a = await runOnce(ort, { mjs: 'http://127.0.0.1:__WEB__/vendor/ort-wasm-simd-threaded.jsep.mjs', wasm: 'http://127.0.0.1:__WEB__/vendor/ort-wasm-simd-threaded.jsep.wasm' }, IDS);
  window.__result.A = a;
  p('A text:', a.text, 'ehs.mean:', a.ehSummary.mean.toFixed(8));
} catch (e) { window.__result.A = { err: String(e && (e.message || e)) }; p('A FAIL', String(e)); }
try {
  // B: 主线程 + Blob wasmPaths
  const mjs = await (await fetch('http://127.0.0.1:__WEB__/vendor/ort-wasm-simd-threaded.jsep.mjs')).text();
  const wasm = await (await fetch('http://127.0.0.1:__WEB__/vendor/ort-wasm-simd-threaded.jsep.wasm')).arrayBuffer();
  const mjsUrl = URL.createObjectURL(new Blob([mjs], { type: 'text/javascript' }));
  const wasmUrl = URL.createObjectURL(new Blob([wasm], { type: 'application/wasm' }));
  const b = await runOnce(ort, { mjs: mjsUrl, wasm: wasmUrl }, IDS);
  window.__result.B = b;
  p('B text:', b.text, 'ehs.mean:', b.ehSummary.mean.toFixed(8));
} catch (e) { window.__result.B = { err: String(e && (e.message || e)) }; p('B FAIL', String(e)); }
try {
  // C: module Worker + Blob wasmPaths（复刻验收 worker 环境）
  const src = ${JSON.stringify(WORKER_SRC)};
  const wUrl = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
  const worker = new Worker(wUrl, { type: 'module' });
  const c = await new Promise((resolve, reject) => {
    worker.onmessage = (ev) => { if (ev.data && ev.data.t === 'C') resolve(ev.data.r || { err: ev.data.err }); };
    worker.onerror = (ev) => reject(new Error('worker error: ' + (ev.message || 'unknown')));
    setTimeout(() => reject(new Error('worker timeout')), 180000);
  });
  window.__result.C = c;
  p('C text:', c.text || ('ERR: ' + c.err), c.ehSummary ? 'ehs.mean: ' + c.ehSummary.mean.toFixed(8) : '');
} catch (e) { window.__result.C = { err: String(e && (e.message || e)) }; p('C FAIL', String(e)); }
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
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + JSON.stringify(r.exceptionDetails.exception || {}).slice(0, 300))
    return r.result.value
  }
  await send('Page.enable'); await send('Runtime.enable')
  await send('Page.navigate', { url: `http://127.0.0.1:${WEB_PORT}/diag.html` })
  let done = false
  for (let i = 0; i < 800; i++) {
    await sleep(250)
    try { done = await ev('window.__done === true') } catch {}
    if (done) break
  }
  for (const line of JSON.parse(await ev('JSON.stringify(window.__log || [])'))) console.log('LOG:', line)
  const res = JSON.parse(await ev('JSON.stringify(window.__result)'))
  const pyEhs = { min: -2.2821147441864014, max: 3.1227633953094482, mean: 0.005355041939765215 }
  for (const k of ['A', 'B', 'C']) {
    const r = res[k]
    if (!r || r.err) { console.log(k, ': ERR', r && r.err); continue }
    const ehDiff = Math.abs(r.ehSummary.mean - pyEhs.mean)
    console.log(`${k}: text=${JSON.stringify(r.text)} ehs.mean=${r.ehSummary.mean.toFixed(8)}（vs PY 差 ${ehDiff.toExponential(2)}） ehs.head[1]=${r.ehSummary.head[1]}`)
  }
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  console.log('A==B:', same(res.A && res.A.text, res.B && res.B.text) && same(res.A && res.A.ehSummary, res.B && res.B.ehSummary))
  console.log('B==C:', same(res.B && res.B.text, res.C && res.C.text) && same(res.B && res.B.ehSummary, res.C && res.C.ehSummary))
  console.log('A text 与金标准（你好,世界!）一致:', res.A && res.A.text === '你好,世界!')
  console.log('B text 与金标准一致:', res.B && res.B.text === '你好,世界!')
  console.log('C text 与金标准一致:', res.C && res.C.text === '你好,世界!')
} catch (e) {
  console.log('DIAG2_FAIL:', e && (e.message || String(e)))
  for (const line of JSON.parse(await ev('JSON.stringify(window.__log || [])')).catch?.(() => []) || []) console.log('LOG:', line)
  process.exitCode = 1
} finally {
  try { if (ws) ws.close() } catch {}
  child.kill()
  web.close()
  setTimeout(() => { try { fs.rmSync(PROFILE, { recursive: true, force: true }) } catch {} process.exit(process.exitCode || 0) }, 200)
}
