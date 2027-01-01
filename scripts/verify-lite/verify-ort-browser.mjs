#!/usr/bin/env node
/**
 * verify-lite/verify-ort-browser.mjs —— 用 vendored transformers.js 3.8.1 内嵌的 ORT(1.22.0) wasm
 * 在 headless Edge 里验证 firefox-translations-ucast en-zh int8 模型可运行：
 *   A) encoder session 创建 + 编码前向（输出形状/数值摘要）
 *   B) decoder 单步（SSRU 空缓存起步 → logits/present 形状）+ 第二步（状态增长，位置推进）
 *
 * 用法：node scripts/verify-lite/verify-ort-browser.mjs
 */
import { spawn } from 'node:child_process'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const CDP_PORT = 9541
const WEB_PORT = 9542
const PROFILE = path.join(HERE, 'edge-profile-ort-' + Date.now())
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>ort-lite-verify</title></head>
<body><div id="st">running</div>
<script type="module">
const log = [];
window.__log = log;
function p(...a){ log.push(a.join(' ')); console.log(...a); }
try {
  // ORT JS API 来自 CDN（1.22.0，与 vendored wasm 内嵌版本号一致），
  // 实际 wasm 运行库强制指向本地 vendored 文件（生产页内嵌的那一份）。
  const ort = await import('/ort.min.mjs');
  const w = ort.env.wasm;
  w.wasmPaths = { mjs: 'http://127.0.0.1:__WEB__/vendor/ort-wasm-simd-threaded.jsep.mjs', wasm: 'http://127.0.0.1:__WEB__/vendor/ort-wasm-simd-threaded.jsep.wasm' };
  w.numThreads = 1;
  p('ort js api version:', ort.env.versions ? JSON.stringify(ort.env.versions) : 'unknown');

  const encBuf = await (await fetch('/model-enzh/encoder_model.int8.onnx')).arrayBuffer();
  p('encoder bytes:', encBuf.byteLength);
  const so = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
  const t0 = performance.now();
  const enc = await ort.InferenceSession.create(encBuf, so);
  p('encoder session created in', Math.round(performance.now() - t0), 'ms');

  const text = 'Hello, world!';
  // 与 ref-tokenize 对齐的手工分词（V-JS 尚未接入，这里用已知正确 id）
  const ids = [244, 6, 2182, 4];
  const N = ids.length;
  const inputIds = new ort.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, N]);
  const mask = new ort.Tensor('int64', BigInt64Array.from(new Array(N).fill(1n)), [1, N]);
  const t1 = performance.now();
  const encOut = await enc.run({ input_ids: inputIds, attention_mask: mask });
  p('encoder run in', Math.round(performance.now() - t1), 'ms');
  const ehs = encOut.last_hidden_state;
  p('last_hidden_state dims:', JSON.stringify(ehs.dims), 'type:', ehs.type);
  // 数值摘要
  let mn = Infinity, mx = -Infinity, sum = 0;
  for (let i = 0; i < ehs.data.length; i++) { const v = ehs.data[i]; if (v < mn) mn = v; if (v > mx) mx = v; sum += v; }
  p('ehs min/max/mean:', mn.toFixed(4), mx.toFixed(4), (sum / ehs.data.length).toFixed(5));
  p('ehs head[0..7]:', Array.from(ehs.data.slice(0, 8)).map(v => v.toFixed(5)).join(','));

  const decBuf = await (await fetch('/model-enzh/decoder_model_merged.int8.onnx')).arrayBuffer();
  p('decoder bytes:', decBuf.byteLength);
  const t2 = performance.now();
  const dec = await ort.InferenceSession.create(decBuf, so);
  p('decoder session created in', Math.round(performance.now() - t2), 'ms');

  const DIM = 384;
  function emptyPast(T) { return new ort.Tensor('float32', new Float32Array(0), [1, 1, T, DIM]); }
  function emptyPos(P) { return new ort.Tensor('float32', new Float32Array(0), [1, 1, P, 1]); }

  function decFeeds(inputId, pasts, posP, step) {
    const posData = new Float32Array(posP).fill(1);
    const f = {
      input_ids: new ort.Tensor('int64', BigInt64Array.from([inputId]), [1, 1]),
      encoder_attention_mask: new ort.Tensor('int64', BigInt64Array.from(new Array(N).fill(1n)), [1, N]),
      encoder_hidden_states: ehs,
      use_cache_branch: new ort.Tensor('bool', new Uint8Array([0]), [1]),
      'past_key_values.4.decoder.key': new ort.Tensor('float32', posData, [1, 1, posP, 1])
    };
    for (let l = 0; l < 4; l++) {
      const pk = pasts && pasts[l] ? pasts[l] : new ort.Tensor('float32', new Float32Array(0), [1, 1, step, DIM]);
      f['past_key_values.' + l + '.decoder.key'] = pk;
    }
    return f;
  }

  const t3 = performance.now();
  const r1 = await dec.run(decFeeds(32000n, null, 0, 0));  // 首步：<pad> 32000（全零嵌入）
  p('decoder step1 in', Math.round(performance.now() - t3), 'ms');
  const logits1 = r1.logits;
  p('logits dims:', JSON.stringify(logits1.dims));
  const l1 = logits1.data;
  let am = 0; for (let i = 1; i < l1.length; i++) if (l1[i] > l1[am]) am = i;
  p('step1 argmax:', am, 'top logits:', l1[am].toFixed(4));
  let mn2 = Infinity, mx2 = -Infinity; for (let i = 0; i < l1.length; i++) { if (l1[i] < mn2) mn2 = l1[i]; if (l1[i] > mx2) mx2 = l1[i]; }
  p('logits min/max:', mn2.toFixed(4), mx2.toFixed(4));

  // present 形状
  const presents = ['present.0.decoder.key', 'present.1.decoder.key', 'present.2.decoder.key', 'present.3.decoder.key', 'present.4.decoder.key'];
  const pasts = [];
  for (const k of presents) { p(k, JSON.stringify(r1[k].dims)); }
  for (let l = 0; l < 4; l++) pasts.push(r1['present.' + l + '.decoder.key']);
  const posP1 = r1['present.4.decoder.key'].dims[2];

  // 第二步：用 step1 argmax 作为输入，present 作为 past
  const t4 = performance.now();
  const r2 = await dec.run(decFeeds(BigInt(am), pasts, posP1, 1));
  p('decoder step2 in', Math.round(performance.now() - t4), 'ms');
  const l2 = r2.logits.data;
  let am2 = 0; for (let i = 1; i < l2.length; i++) if (l2[i] > l2[am2]) am2 = i;
  p('step2 argmax:', am2);
  for (let l = 0; l < 4; l++) p('present2.' + l, JSON.stringify(r2['present.' + l + '.decoder.key'].dims));
  p('present2.4', JSON.stringify(r2['present.4.decoder.key'].dims));

  p('VERIFY_OK');
} catch (e) {
  p('VERIFY_FAIL', e && (e.message || String(e)), e && e.stack ? e.stack.split('\\n').slice(0, 4).join(' | ') : '');
}
window.__done = true;
document.getElementById('st').textContent = 'done';
</script></body></html>`

const web = await new Promise((resolve) => {
  const s = http.createServer((req, res) => {
    const u = decodeURIComponent((req.url || '/').split('?')[0])
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'Content-Length' }
    if (u === '/' || u === '/verify.html') {
      res.writeHead(200, { ...cors, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(PAGE.split('__WEB__').join(String(WEB_PORT))); return
    }
    let f = null
    if (u.startsWith('/vendor/')) f = path.join(ROOT, 'scripts', 'vendor', u.slice('/vendor/'.length))
    else f = path.join(HERE, u.slice(1))
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404, cors); res.end('nf'); return }
    const ct = f.endsWith('.js') || f.endsWith('.mjs') ? 'text/javascript; charset=utf-8' : 'application/octet-stream'
    res.writeHead(200, { ...cors, 'Content-Type': ct, 'Content-Length': fs.statSync(f).size, 'Cache-Control': 'no-store' })
    fs.createReadStream(f).pipe(res)
  })
  s.listen(WEB_PORT, '127.0.0.1', () => resolve(s))
})

const child = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions', '--disable-background-networking', '--disable-features=Translate',
  `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${PROFILE}`, 'about:blank'], { stdio: 'ignore' })

let ws = null
const pending = new Map()
let id = 0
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
    if (m.method === 'Runtime.consoleAPICalled') console.log('[page]', m.params.args.map((a) => String(a.value ?? a.description ?? a.type)).join(' '))
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result) }
  })
  const send = (method, params = {}) => new Promise((res, rej) => { const mid = ++id; pending.set(mid, { res, rej }); ws.send(JSON.stringify({ id: mid, method, params })) })
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + JSON.stringify(r.exceptionDetails.exception || {}).slice(0, 200))
    return r.result.value
  }
  await send('Page.enable'); await send('Runtime.enable')
  await send('Page.navigate', { url: `http://127.0.0.1:${WEB_PORT}/verify.html` })
  let done = false
  for (let i = 0; i < 600; i++) {
    await sleep(250)
    try { done = await ev('window.__done === true') } catch {}
    if (done) break
  }
  const log = JSON.parse(await ev('JSON.stringify(window.__log || [])'))
  for (const line of log) console.log('LOG:', line)
  process.exitCode = Array.isArray(log) && log.some((l) => l.includes('VERIFY_OK')) ? 0 : 1
} finally {
  try { if (ws) ws.close() } catch {}
  child.kill()
  web.close()
  setTimeout(() => process.exit(process.exitCode || 0), 200)
}
