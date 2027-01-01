#!/usr/bin/env node
/**
 * verify-lite/diag-5.mjs —— worker 侧对 #10 句记录逐步 argmax/piece/gap，
 * 与 diag-10-py.json（Python 序列）对比，确认首个分歧步及其两侧 gap。
 * 用法：node scripts/verify-lite/diag-5.mjs
 */
import { spawn } from 'node:child_process'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const CDP_PORT = 9558
const WEB_PORT = 9559
const PROFILE = path.join(HERE, 'edge-profile-diag5-' + Date.now())
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const SRC10 = 'Prof. Zhang\u2019s team published 3 papers in Nature & Science (impact factor: 50+).'
const PROBE_BODY = [
  ';',
  'self.addEventListener("message", function (ev) {',
  '  if (!ev.data || ev.data.t !== "diag-probe") return;',
  '  (async function () {',
  '    const ort = liteEng.ort;',
  '    const ids = liteEncodeIds(' + JSON.stringify(SRC10) + ');',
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
  '    const eh = { min: mn, max: mx, mean: sum / ehs.data.length };',
  '    const tvocab = await (await fetch("http://127.0.0.1:' + WEB_PORT + '/marcosremar2/firefox-translations-ucast-onnx/en-zh/resolve/main/target_vocab.json")).json();',
  '    const id2piece = {}; for (const k in tvocab) id2piece[tvocab[k]] = k;',
  '    const pasts = [null, null, null, null];',
  '    let pos = new ort.Tensor("float32", new Float32Array(0), [1, 1, 0, 1]);',
  '    let tok = 32000;',
  '    const steps = [];',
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
  '      let a1 = 0, a2 = 1;',
  '      for (let j = 1; j < lg.length; j++) { if (lg[j] > lg[a1]) { a2 = a1; a1 = j; } else if (lg[j] > lg[a2]) a2 = j; }',
  '      steps.push({ step: step, argmax: a1, piece: id2piece[a1] || "?", gap: Math.round((lg[a1] - lg[a2]) * 1e6) / 1e6, top2piece: id2piece[a2] || "?" });',
  '      tok = a1;',
  '      if (tok === 0) break;',
  '      for (let l2 = 0; l2 < 4; l2++) pasts[l2] = r["present." + l2 + ".decoder.key"];',
  '      pos = r["present.4.decoder.key"];',
  '    }',
  '    return { eh: eh, ids: ids, steps: steps };',
  '  })().then(function (r) { self.postMessage({ t: "diag-result", r: r }); })',
  '    .catch(function (e) { self.postMessage({ t: "diag-result", err: String(e && (e.message || e)), stack: String(e && e.stack || "") }); });',
  '});'
].join('\n')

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
      const u2 = origCreate(new Blob([src + PROBE_TAIL], { type: 'text/javascript' }));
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
  await ev(`localStorage.setItem('wq-neural-lite','1'); localStorage.setItem('wq-neural-hosts', JSON.stringify(['http://127.0.0.1:${WEB_PORT}/'])); localStorage.removeItem('wq-neural-host'); 'ok'`)
  await send('Page.navigate', { url: `http://127.0.0.1:${WEB_PORT}/` })
  for (let i = 0; i < 120; i++) { await sleep(250); try { if (await ev('!!window.__wqNeural')) break } catch {} }
  await ev("window.__wqNeural.setMode('en-zh'); window.__wqNeural.loadModel('en-zh'); 'loading'")
  let st = null
  for (let i = 0; i < 900; i++) {
    await sleep(500)
    try { st = JSON.parse(await ev(`JSON.stringify((function(){var s=window.__wqNeural.state().models['en-zh'];return {status:s.status,lite:s.lite,error:s.error}})())`)) } catch (e2) { continue }
    if (st.status === 'ready' || st.status === 'error') break
  }
  if (!st || st.status !== 'ready') throw new Error('加载失败 ' + JSON.stringify(st))
  const probePromise = ev("new Promise(function (resolve) { window.__diagResolve = resolve; window.__diagWorker.postMessage({ t: 'diag-probe' }); })", true)
  const result = await Promise.race([probePromise, sleep(120000).then(() => ({ err: 'probe timeout' }))])
  const R = result && (result.r || result)
  if (!R || R.err) throw new Error('probe 失败: ' + (R && (R.err + ' ' + (R.stack || '')) || JSON.stringify(result)))
  const py = JSON.parse(fs.readFileSync(path.join(HERE, 'diag-10-py.json'), 'utf8'))
  console.log('===== #10 逐步对比：worker(wasm) vs python(CPU) =====')
  console.log('ehs mean JS:', R.eh.mean.toFixed(9), 'PY: 0.005355042')
  console.log('step | JS argmax/piece/gap        | PY argmax/piece/gap')
  let firstDiff = -1
  const n = Math.max(R.steps.length, py.steps.length)
  for (let i = 0; i < n; i++) {
    const js = R.steps[i], pk = py.steps[i]
    if (!js || !pk) { console.log(i, JSON.stringify(js || null), JSON.stringify(pk || null)); continue }
    const ok = js.argmax === pk.argmax
    if (!ok && firstDiff < 0) firstDiff = i
    console.log(`${String(i).padEnd(4)} | ${js.argmax}/${js.piece} gap=${js.gap} | ${pk.argmax}/${pk.piece} gap=${pk.gap} ${ok ? '' : '← 分歧'}`)
  }
  console.log('首个分歧 step:', firstDiff, '（该步两侧 gap：JS', R.steps[firstDiff] && R.steps[firstDiff].gap, '/ PY', py.steps[firstDiff] && py.steps[firstDiff].gap, '）')
} catch (e) {
  console.log('DIAG5_FAIL:', e && (e.message || String(e)))
  process.exitCode = 1
} finally {
  try { if (ws) ws.close() } catch {}
  child.kill()
  web.close()
  setTimeout(() => { try { fs.rmSync(PROFILE, { recursive: true, force: true }) } catch {} process.exit(process.exitCode || 0) }, 200)
}
