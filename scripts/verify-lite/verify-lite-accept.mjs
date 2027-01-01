#!/usr/bin/env node
/**
 * verify-lite/verify-lite-accept.mjs —— v3.3.0 轻量引擎端到端浏览器验收（headless Edge + CDP）：
 *   1) 本地 HTTP 服务：/ 出 translate.html（产物），/marcosremar2/.../resolve/main/<file> 出本地模型 mirror
 *   2) --host-resolver-rules 把 4 个 ORT CDN 域名映射到 127.0.0.1（无 TLS 服务 → 连接快速失败），
 *      强制 ensureLiteOrt 走「内嵌 ort-api 回退 + 内嵌 wasm Blob」这条完全离线的链路
 *   3) Worker 构造 hook 注入 probe（diag-4 同款）——对拍口径为 **worker 原始输出**（liteTranslateSentence），
 *      与 gold-enzh.json（Python 参考管线）逐句对比；主线程 normalizeZh/ensureZhEnd 排版归一是页面
 *      既有行为（常规 opus-mt 路径同样经过），不在引擎对拍范围内，仅作 UI 通路验证
 *   4) UI e2e：setText + translate 一句，验证 lite 标注/译文产出
 *   5) release → 再 loadModel（缓存命中路径）→ 汇总退出码
 * 用法：node scripts/verify-lite/verify-lite-accept.mjs
 */
import { spawn } from 'node:child_process'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const CDP_PORT = 9556
const WEB_PORT = 9557
const PROFILE = path.join(HERE, 'edge-profile-accept-' + Date.now())
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const gold = JSON.parse(fs.readFileSync(path.join(HERE, 'gold-enzh.json'), 'utf8'))
const SRC = gold.map((g) => g.src)

/* worker 侧 probe：对 16 句跑 liteTranslateSentence（worker 原始输出） */
const PROBE_BODY = [
  ';',
  'self.addEventListener("message", function (ev) {',
  '  if (!ev.data || ev.data.t !== "diag-probe") return;',
  '  (async function () {',
  '    const srcs = ' + JSON.stringify(SRC) + ';',
  '    const t0 = Date.now();',
  '    const raw = [];',
  '    for (let i = 0; i < srcs.length; i++) raw.push(await liteTranslateSentence(srcs[i]));',
  '    return { raw: raw, ms: Date.now() - t0, wasmMode: (typeof wasmState !== "undefined" && wasmState.mode) || null };',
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
const report = { steps: [], mismatch: [], uiDiff: [] }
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

  // 1) 打开页面，注入 localStorage（轻量开关 + 本地模型源），reload
  await send('Page.navigate', { url: `http://127.0.0.1:${WEB_PORT}/` })
  for (let i = 0; i < 120; i++) { await sleep(250); try { if (await ev('!!window.__wqNeural')) break } catch {} }
  report.steps.push('version=' + await ev('window.__wqNeural.version'))
  await ev(`localStorage.setItem('wq-neural-lite','1'); localStorage.setItem('wq-neural-hosts', JSON.stringify(['http://127.0.0.1:${WEB_PORT}/'])); localStorage.removeItem('wq-neural-host'); 'ok'`)
  await send('Page.navigate', { url: `http://127.0.0.1:${WEB_PORT}/` })
  for (let i = 0; i < 120; i++) { await sleep(250); try { if (await ev('!!window.__wqNeural')) break } catch {} }
  report.steps.push('liteMode=' + await ev('window.__wqNeural.state().liteMode'))
  if (!(await ev('window.__wqNeural.state().liteMode === true'))) throw new Error('liteMode 未生效')

  // 2) en-zh 轻量加载
  const tLoad0 = Date.now()
  await ev("window.__wqNeural.setMode('en-zh'); window.__wqNeural.loadModel('en-zh'); 'loading'")
  let st = null, loadErr = ''
  for (let i = 0; i < 900; i++) {
    await sleep(500)
    try { st = JSON.parse(await ev(`JSON.stringify((function(){var s=window.__wqNeural.state().models['en-zh'];return {status:s.status,phase:s.phase,pct:s.pct,lite:s.lite,modelId:s.modelId,host:s.host,cached:s.cached,error:s.error}})())`)) } catch (e2) { loadErr = String(e2.message); continue }
    if (st.status === 'ready' || st.status === 'error') break
  }
  report.steps.push('load(' + Math.round((Date.now() - tLoad0) / 1000) + 's): ' + JSON.stringify(st))
  if (!st || st.status !== 'ready') throw new Error('轻量模型加载失败：' + (st ? st.error || st.status : 'timeout') + (loadErr ? ' | ' + loadErr : ''))
  if (!st.lite) throw new Error('加载成功但 lite 标记为 false')

  // 3) worker 原始输出对拍（引擎级）
  const probePromise = ev("new Promise(function (resolve) { window.__diagResolve = resolve; window.__diagWorker.postMessage({ t: 'diag-probe' }); })", true)
  const result = await Promise.race([probePromise, sleep(300000).then(() => ({ err: 'probe timeout' }))])
  const R = (result && (result.r || result)) || {}
  if (R.err) { console.log('PROBE ERR:', R.err, R.stack || ''); throw new Error('worker probe 失败') }
  report.steps.push(`worker 原始推理 ${SRC.length} 句 ${Math.round((R.ms || 0) / 1000)}s（wasm=${R.wasmMode}）`)
  let pass = 0
  for (let i = 0; i < gold.length; i++) {
    const ok = R.raw[i] === gold[i].translation
    if (ok) pass++
    else report.mismatch.push({ i, src: gold[i].src, gold: gold[i].translation, got: R.raw[i] })
  }
  report.steps.push(`金标准对拍（worker 原始输出）：${pass}/${gold.length}`)

  // 4) UI e2e：一句走完整主线程链路
  const uiText = await ev(`__wqNeural.setText(${JSON.stringify(SRC[0])}); __wqNeural.translate().then(function(){ var r = __wqNeural.state().result; return JSON.stringify({ text: r ? r.text : null, dir: r ? r.dir : null }); })`, true)
  const ui = JSON.parse(uiText)
  const eng = JSON.parse(await ev(`JSON.stringify((function(){var s=window.__wqNeural.state();return {engineMode:s.engineMode,workerAlive:s.workerAlive,hasPipe:s.hasPipe,modelId:s.modelId,lite:s.models['en-zh'].lite,subtitle:s.result?true:false}})())`))
  report.steps.push('UI e2e: ' + JSON.stringify(ui) + ' | engine: ' + JSON.stringify(eng))
  const uiExpected = eng.lite && ui.text && ui.text.length > 0
  if (!uiExpected) throw new Error('UI 通路异常：lite 标注或译文缺失')

  // 5) 释放 + 缓存重载
  const rel = await ev(`__wqNeural.release('en-zh').then(function(){ var s=window.__wqNeural.state().models['en-zh']; return JSON.stringify({status:s.status,hasPipe:s.hasPipe}); })`, true)
  report.steps.push('release: ' + rel)
  const tLoad1 = Date.now()
  await ev("window.__wqNeural.loadModel('en-zh'); 'loading'")
  let st2 = null
  for (let i = 0; i < 900; i++) {
    await sleep(500)
    try { st2 = JSON.parse(await ev(`JSON.stringify((function(){var s=window.__wqNeural.state().models['en-zh'];return {status:s.status,phase:s.phase,lite:s.lite,cached:s.cached,error:s.error}})())`)) } catch (e3) { continue }
    if (st2.status === 'ready' || st2.status === 'error') break
  }
  report.steps.push('reload(' + Math.round((Date.now() - tLoad1) / 1000) + 's): ' + JSON.stringify(st2))
  const reloadOk = st2 && st2.status === 'ready' && st2.lite && st2.cached
  report.steps.push('cache-reload ' + (reloadOk ? 'OK' : 'FAIL'))

  // 汇总
  console.log('===== ACCEPT REPORT =====')
  for (const s of report.steps) console.log('STEP:', s)
  if (report.mismatch.length) {
    console.log('----- MISMATCH（worker 原始输出 vs 金标准）-----')
    for (const d of report.mismatch) console.log(`#${d.i} src=${JSON.stringify(d.src)}\n  gold=${JSON.stringify(d.gold)}\n  got =${JSON.stringify(d.got)}`)
  }
  const finalOk = pass === gold.length && reloadOk
  console.log(finalOk ? 'ACCEPT_OK' : `ACCEPT_PARTIAL（worker 对拍 ${pass}/${gold.length}，缓存重载 ${reloadOk ? 'OK' : 'FAIL'}）`)
  process.exitCode = finalOk ? 0 : 1
} catch (e) {
  console.log('===== ACCEPT REPORT =====')
  for (const s of report.steps) console.log('STEP:', s)
  console.log('ACCEPT_FAIL:', e && (e.message || String(e)))
  process.exitCode = 1
} finally {
  try { if (ws) ws.close() } catch {}
  child.kill()
  web.close()
  setTimeout(() => { try { fs.rmSync(PROFILE, { recursive: true, force: true }) } catch {} process.exit(process.exitCode || 0) }, 200)
}
