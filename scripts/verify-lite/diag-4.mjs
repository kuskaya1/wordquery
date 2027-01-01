#!/usr/bin/env node
/**
 * verify-lite/diag-4.mjs —— 产物页面 + 真实 Worker 插桩：
 *   addScriptToEvaluateOnNewDocument 注入 Worker 构造 hook（DOM 取 #neural-worker-src 源码，
 *   追加 probe 尾巴后重建 Blob）→ 在 worker 的 module 作用域里 eval probe 函数：
 *   dump liteEncodeIds / ehs 摘要 / 逐步 argmax / liteTranslateSentence 直出。
 * 用法：node scripts/verify-lite/diag-4.mjs
 */
import { spawn } from 'node:child_process'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const CDP_PORT = 9554
const WEB_PORT = 9555
const PROFILE = path.join(HERE, 'edge-profile-diag4-' + Date.now())
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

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

const RULES = 'MAP cdn.jsdelivr.net 127.0.0.1,MAP fastly.jsdelivr.net 127.0.0.1,MAP gcore.jsdelivr.net 127.0.0.1,MAP unpkg.com 127.0.0.1'
const PROBE_BODY = [
  ';',
  'self.addEventListener("message", function (ev) {',
  '  if (!ev.data || ev.data.t !== "diag-probe") return;',
  '  (async function () {',
  '    const ort = liteEng.ort;',
  '    const ids = liteEncodeIds("Hello, world!");',
  '    const W = ids.length;',
  '    const maskData = new BigInt64Array(W);',
  '    for (let i = 0; i < W; i++) maskData[i] = 1n;',
  '    const mask = new ort.Tensor("int64", maskData, [1, W]);',
  '    const encOut = await liteEng.enc.run({',
  '      input_ids: new ort.Tensor("int64", BigInt64Array.from(ids, v => BigInt(v)), [1, W]),',
  '      attention_mask: mask',
  '    });',
  '    const ehs = encOut.last_hidden_state;',
  '    let mn = Infinity, mx = -Infinity, sum = 0;',
  '    for (let i = 0; i < ehs.data.length; i++) { const v = ehs.data[i]; if (v < mn) mn = v; if (v > mx) mx = v; sum += v; }',
  '    const eh = { min: mn, max: mx, mean: sum / ehs.data.length, head: Array.from(ehs.data.slice(0, 8)).map(v => Math.round(v * 1e6) / 1e6) };',
  '    const pasts = [null, null, null, null];',
  '    let pos = new ort.Tensor("float32", new Float32Array(0), [1, 1, 0, 1]);',
  '    let tok = 32000;',
  '    const argmaxSeq = [];',
  '    for (let step = 0; step < 64; step++) {',
  '      const feeds = {',
  '        input_ids: new ort.Tensor("int64", BigInt64Array.of(BigInt(tok)), [1, 1]),',
  '        encoder_attention_mask: mask,',
  '        encoder_hidden_states: ehs,',
  '        use_cache_branch: new ort.Tensor("bool", new Uint8Array([0]), [1]),',
  '        "past_key_values.4.decoder.key": pos',
  '      };',
  '      for (let l = 0; l < 4; l++) {',
  '        feeds["past_key_values." + l + ".decoder.key"] = pasts[l] || new ort.Tensor("float32", new Float32Array(0), [1, 1, 0, 384]);',
  '      }',
  '      const r = await liteEng.dec.run(feeds);',
  '      const lg = r.logits.data;',
  '      let a1 = 0;',
  '      for (let j = 1; j < lg.length; j++) { if (lg[j] > lg[a1]) a1 = j; }',
  '      argmaxSeq.push(a1);',
  '      tok = a1;',
  '      if (tok === 0) break;',
  '      for (let l2 = 0; l2 < 4; l2++) pasts[l2] = r["present." + l2 + ".decoder.key"];',
  '      pos = r["present.4.decoder.key"];',
  '    }',
  '    const direct = await liteTranslateSentence("Hello, world!");',
  '    const idsNorm = liteNormalize("Hello, world!");',
  '    return { ids: ids, idsNorm: idsNorm, eh: eh, argmaxSeq: argmaxSeq, direct: direct, wasmMode: (typeof wasmState !== "undefined" && wasmState.mode) || null, wasmLabel: (typeof wasmState !== "undefined" && wasmState.label) || null };',
  '  })().then(function (r) { self.postMessage({ t: "diag-result", r: r }); })',
  '    .catch(function (e) { self.postMessage({ t: "diag-result", err: String(e && (e.message || e)), stack: String(e && e.stack || "") }); });',
  '});'
].join('\n');

const HOOK = `(function () {
  const OrigWorker = window.Worker;
  const origCreate = URL.createObjectURL.bind(URL);
  const PROBE_TAIL = ${JSON.stringify(PROBE_BODY)};
  window.__diagResults = [];
  window.__diagResolve = null;
  window.__diagWorker = null;
  window.Worker = function (url, opts) {
    opts = opts || {};
    if (opts.type === 'module') {
      let src = '';
      try { src = document.getElementById('neural-worker-src').textContent; } catch (e) { src = ''; }
      const patched = src + PROBE_TAIL;
      const u2 = origCreate(new Blob([patched], { type: 'text/javascript' }));
      const w = new OrigWorker(u2, opts);
      w.addEventListener('message', function (ev) {
        if (ev.data && ev.data.t === 'diag-result') {
          window.__diagResults.push(ev.data);
          if (window.__diagResolve) { const rsv = window.__diagResolve; window.__diagResolve = null; rsv(ev.data); }
        }
      });
      window.__diagWorker = w;
      return w;
    }
    return new OrigWorker(url, opts);
  };
})();`

const child = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions', '--disable-background-networking', '--disable-features=Translate',
  `--host-resolver-rules=${RULES}`, `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${PROFILE}`, 'about:blank'], { stdio: 'ignore' })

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
  await send('Page.addScriptToEvaluateOnNewDocument', { source: HOOK })

  await send('Page.navigate', { url: `http://127.0.0.1:${WEB_PORT}/` })
  for (let i = 0; i < 120; i++) { await sleep(250); try { if (await ev('!!window.__wqNeural')) break } catch {} }
  if (!(await ev('!!window.__wqNeural'))) throw new Error('__wqNeural 未就绪')
  await ev(`localStorage.setItem('wq-neural-lite','1'); localStorage.setItem('wq-neural-hosts', JSON.stringify(['http://127.0.0.1:${WEB_PORT}/'])); localStorage.removeItem('wq-neural-host'); 'ok'`)
  await send('Page.navigate', { url: `http://127.0.0.1:${WEB_PORT}/` })
  for (let i = 0; i < 120; i++) { await sleep(250); try { if (await ev('!!window.__wqNeural')) break } catch {} }
  if (!(await ev('!!window.__diagResults'))) throw new Error('Worker hook 未生效')
  await ev("window.__wqNeural.setMode('en-zh'); window.__wqNeural.loadModel('en-zh'); 'loading'")
  let st = null
  for (let i = 0; i < 900; i++) {
    await sleep(500)
    try { st = JSON.parse(await ev(`JSON.stringify((function(){var s=window.__wqNeural.state().models['en-zh'];return {status:s.status,phase:s.phase,lite:s.lite,error:s.error}})())`)) } catch (e2) { continue }
    if (st.status === 'ready' || st.status === 'error') break
  }
  console.log('load:', JSON.stringify(st))
  if (!st || st.status !== 'ready') throw new Error('加载失败')

  const probePromise = ev("new Promise(function (resolve) { window.__diagResolve = resolve; window.__diagWorker.postMessage({ t: 'diag-probe' }); })", true)
  const result = await Promise.race([probePromise, sleep(120000).then(() => ({ err: 'probe timeout' }))])
  const R = result.r || result
  if (result.err || R.err) { console.log('PROBE ERR:', result.err || R.err, R.stack || ''); process.exitCode = 1 }
  else {
    console.log('worker ids:', JSON.stringify(R.ids), '（基准 [15090,264,357,470,0]）')
    console.log('worker norm:', JSON.stringify(R.idsNorm))
    console.log('worker ehs:', JSON.stringify(R.eh), '（基准 mean=0.00528979 head[1]=0.279692）')
    console.log('worker argmaxSeq:', JSON.stringify(R.argmaxSeq), '（基准 [264,306,521,263,449,400,0]）')
    console.log('worker liteTranslateSentence 直出:', JSON.stringify(R.direct), '（基准 "你好,世界!"）')
    console.log('wasmState:', R.wasmMode, '|', R.wasmLabel)
    console.log(JSON.stringify(R.direct) === '"你好,世界!"' ? 'WORKER_REPRO: 未复现（worker 输出正确）' : 'WORKER_REPRO: 复现分歧（或输出不同，见上）')
  }
} catch (e) {
  console.log('DIAG4_FAIL:', e && (e.message || String(e)))
  process.exitCode = 1
} finally {
  try { if (ws) ws.close() } catch {}
  child.kill()
  web.close()
  setTimeout(() => { try { fs.rmSync(PROFILE, { recursive: true, force: true }) } catch {} process.exit(process.exitCode || 0) }, 200)
}
