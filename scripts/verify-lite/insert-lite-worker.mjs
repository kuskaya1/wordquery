#!/usr/bin/env node
/**
 * verify-lite/insert-lite-worker.mjs —— 把轻量翻译引擎（Worker 侧）插入 translate-template.html：
 *   A1 在 handleLoad 之前插入完整 lite 引擎块（含归一化表，读 verify-lite/lite-norm-table.js）
 *   A2 handleTranslate 开头加 lite 分支（m.lite → translateLite）
 *   A3 handleRelease 加 lite 会话释放分支
 *   A4 onmessage 的 'load' 分支合并为 'load'/'load-lite'（并修复 noStream 字段丢失）
 *   A5 handleLoad 的残留管线释放改为 lite 感知（两处）
 * 每个锚点 count==1 断言，替换后写回。用法：node scripts/verify-lite/insert-lite-worker.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const TPL = path.join(ROOT, 'scripts', 'translate-template.html')
const TABLES = path.join(HERE, 'lite-norm-table.js')

const tables = fs.readFileSync(TABLES, 'utf8').split('\n').filter((l) => l.startsWith('var '))
if (tables.length < 2) throw new Error('lite-norm-table.js 缺少 LITE_DELTA / LITE_SUPPRESS_SRC 行')
const DELTA_LINE = tables.find((l) => l.startsWith('var LITE_DELTA'))
const SUPPRESS_LINE = tables.find((l) => l.startsWith('var LITE_SUPPRESS_SRC'))
if (!DELTA_LINE || !SUPPRESS_LINE) throw new Error('lite-norm-table.js 行缺失')

let html = fs.readFileSync(TPL, 'utf8')

/* ---------------- lite 引擎块（Worker 内运行；ES2020 允许） ---------------- */
const LITE_BLOCK = String.raw`/* ============ v3.3.0 轻量翻译引擎（Bergamot 学生模型，ORT 直跑 int8 ONNX） ============
   仅 Worker 内运行：主线程 useLiteFor() 判定 en→zh + 轻量开关 + Worker 引擎后经 'load-lite' 进入。
   模型 marcosremar2/firefox-translations-ucast-onnx 的 en-zh 目录（Firefox Translations 同源学生模型
   的 ONNX int8 转换，MPL-2.0）：encoder int8 + SSRU 单步 decoder int8，5 文件共约 55.7MB。
   自建下载（复用 guardedFetch 停顿重试）/缓存（Cache Storage / IndexedDB，URL 同键格式）/
   分词（SentencePiece unigram Viterbi + byte fallback）/解码（SSRU 贪心）链路，不经 transformers.js。
   推理协议与 scripts/verify-lite/ref-pipeline.py（金标准来源）逐项对齐：
   - encoder：input_ids / attention_mask（int64 [1,W]）→ last_hidden_state（float32 [1,W,384]）
   - decoder 单步：input_ids（int64 [1,1]，首步 32000=<pad>）、encoder_attention_mask、
     encoder_hidden_states、use_cache_branch（bool [1]=false）、past_key_values.0-3.decoder.key
     （float32 [1,1,T,384]，SSRU cell 原位状态，起步空 [1,1,0,384]）、past_key_values.4.decoder.key
     （float32 [1,1,P,1] 位置累计）→ logits [1,1,32001] + present.*；输出 id 0=</s> 终止。 */
var LITE_REPO = 'marcosremar2/firefox-translations-ucast-onnx/en-zh';
var LITE_MODEL_LABEL = 'Bergamot en→zh（ucast int8 轻量）';
var LITE_TRACKED = {
  'lite/encoder_model.int8.onnx': 23135745,
  'lite/decoder_model_merged.int8.onnx': 33146027,
  'lite/vocab.json': 621460,
  'lite/target_vocab.json': 586520,
  'lite/source.tsv': 939409
};
var LITE_FILES = [
  { key: 'lite/encoder_model.int8.onnx', name: 'encoder_model.int8.onnx' },
  { key: 'lite/decoder_model_merged.int8.onnx', name: 'decoder_model_merged.int8.onnx' },
  { key: 'lite/vocab.json', name: 'vocab.json' },
  { key: 'lite/target_vocab.json', name: 'target_vocab.json' },
  { key: 'lite/source.tsv', name: 'source.tsv' }
];
/* ORT JS API（onnxruntime-web 1.22.0，与 vendored wasm 运行库内嵌版本一致）多镜像：
   动态 import ort.min.mjs（ESM API 壳约 350KB）；实际 wasm 运行库指向 wasmPaths
   （复用常规引擎已就位的路径，或内嵌 Blob 解压）。 */
var LITE_ORT_CDN = [
  'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/ort.min.mjs',
  'https://fastly.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/ort.min.mjs',
  'https://gcore.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/ort.min.mjs',
  'https://unpkg.com/onnxruntime-web@1.22.0/dist/ort.min.mjs'
];
@DELTA@
@SUPPRESS@
var LITE_DELTA_KEYS = Object.keys(LITE_DELTA).sort(function (a, b) { return b.length - a.length; });
var LITE_SUPPRESS_SET = new Set(Array.from(LITE_SUPPRESS_SRC));
var LITE_SESSION_OPTIONS = {
  executionProviders: ['wasm'],
  graphOptimizationLevel: 'all',
  enableCpuMemArena: false,
  enableMemPattern: false,
  executionMode: 'sequential'
};
var liteEng = {
  ort: null, ortPromise: null,
  loaded: false, host: '',
  vocab: null, id2piece: null, scores: null, minScore: 0,
  enc: null, dec: null
};

/* ---- 归一化：NFKC + charsmap 差集（delta 最长匹配优先，suppress 字符保持原样）----
   与 scripts/verify-lite/norm-delta.py（对 spm nmt_nfkc 归一化对拍 30/30）同一逻辑。
   Python 侧 ' '.join(s.split(' ')) 为恒等变换，仅 strip(' ') 生效——内部连续空格不折叠。
   码点按 UTF-16 处理时对 SMP 字符（emoji 等）合并代理对，与 Python 按码点索引等价。 */
function liteNormalize(text) {
  var out = [];
  var i = 0;
  var n = text.length;
  while (i < n) {
    var m = null;
    for (var k = 0; k < LITE_DELTA_KEYS.length; k++) {
      var key = LITE_DELTA_KEYS[k];
      if (text.startsWith(key, i)) { m = key; break; }
    }
    if (m !== null) { out.push(LITE_DELTA[m]); i += m.length; continue; }
    var c0 = text.charCodeAt(i);
    var ch, step;
    if (c0 >= 0xD800 && c0 <= 0xDBFF && i + 1 < n && text.charCodeAt(i + 1) >= 0xDC00 && text.charCodeAt(i + 1) <= 0xDFFF) {
      ch = text.substring(i, i + 2); step = 2;
    } else {
      ch = text.charAt(i); step = 1;
    }
    out.push(LITE_SUPPRESS_SET.has(ch) ? ch : ch.normalize('NFKC'));
    i += step;
  }
  var s = out.join('');
  s = s.replace(/^ +/, '').replace(/ +$/, '');
  if (!s) return '';
  return '\u2581' + s.split(' ').join('\u2581');
}

/* ---- SentencePiece unigram Viterbi 分词（max_len 32，UTF-8 byte fallback，未登录 piece → <unk>=1）----
   与 ref-pipeline.py 的 viterbi() 同一算法与分数语义。 */
function liteViterbiIds(norm) {
  var n = norm.length;
  var best = new Array(n + 1);
  best[0] = { s: 0, ids: [] };
  var scores = liteEng.scores;
  var vocab = liteEng.vocab;
  var floor = liteEng.minScore - 10;
  for (var i = 0; i < n; i++) {
    if (!best[i]) continue;
    var bs = best[i].s;
    var basePath = best[i].ids;
    var cp = norm.codePointAt(i);
    var cpStep = cp > 0xFFFF ? 2 : 1;
    var maxL = Math.min(32, n - i);
    for (var l = 1; l <= maxL; l++) {
      var piece = norm.substr(i, l);
      var sc = scores.get(piece);
      if (sc === undefined) continue;
      var cand = bs + sc;
      var pid = vocab.get(piece);
      if (!best[i + l] || cand > best[i + l].s) best[i + l] = { s: cand, ids: basePath.concat([pid != null ? pid : 1]) };
    }
    /* byte fallback：无任何 piece 命中到下一码点位置时，整码点取 UTF-8 字节 piece（分数和 - 10） */
    if (!best[i + cpStep]) {
      var enc = [];
      if (cp < 0x80) enc = [cp];
      else if (cp < 0x800) enc = [0xC0 | (cp >> 6), 0x80 | (cp & 63)];
      else if (cp < 0x10000) enc = [0xE0 | (cp >> 12), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63)];
      else enc = [0xF0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63)];
      var fsc = -10;
      var fbIds = [];
      for (var bi = 0; bi < enc.length; bi++) {
        var bp = '<0x' + enc[bi].toString(16).toUpperCase().padStart(2, '0') + '>';
        var bsc = scores.get(bp);
        fsc += bsc !== undefined ? bsc : floor;
        var bpid = vocab.get(bp);
        fbIds.push(bpid != null ? bpid : 1);
      }
      best[i + cpStep] = { s: bs + fsc, ids: basePath.concat(fbIds) };
    }
  }
  return best[n] ? best[n].ids : [];
}

function liteEncodeIds(text) {
  var norm = liteNormalize(text);
  if (!norm) return [0];
  return liteViterbiIds(norm).concat([0]);
}

/* ---- 目标侧解码：piece 拼接 + <0xXX> byte 还原（errors='replace'）+ ▁→空格 + 首尾裁剪 ---- */
var LITE_TD = null;
function liteDecodeBytes(bytesArr) {
  if (!LITE_TD) LITE_TD = new TextDecoder('utf-8');
  return LITE_TD.decode(new Uint8Array(bytesArr));
}
function liteDetok(ids) {
  var buf = [];
  var bytesBuf = [];
  for (var i = 0; i < ids.length; i++) {
    var p = liteEng.id2piece.get(ids[i]);
    if (p === undefined) p = '<unk>';
    if (p.length === 6 && /^<0x[0-9A-Fa-f]{2}>$/.test(p)) {
      bytesBuf.push(parseInt(p.substring(3, 5), 16));
      continue;
    }
    if (bytesBuf.length) { buf.push(liteDecodeBytes(bytesBuf)); bytesBuf = []; }
    buf.push(p);
  }
  if (bytesBuf.length) buf.push(liteDecodeBytes(bytesBuf));
  return buf.join('').split('\u2581').join(' ').trim();
}

/* ---- ORT JS API 就位（CDN 4 镜像 → 内嵌 ort-api 回退；wasm 指向 vendored 运行库）---- */
async function ensureLiteOrt(id, dir) {
  if (liteEng.ort) return liteEng.ort;
  if (liteEng.ortPromise) return liteEng.ortPromise;
  liteEng.ortPromise = (async function () {
    var mod = null, lastErr = null;
    for (var i = 0; i < LITE_ORT_CDN.length; i++) {
      try {
        post({ t: 'phase', id: id, dir: dir, phase: 'engine', label: '正在加载轻量推理引擎（CDN ' + (i + 1) + '/' + LITE_ORT_CDN.length + '）' });
        mod = await withTimeout(import(LITE_ORT_CDN[i]), CDN_TIMEOUT, 'CDN 超时');
        if (!mod || !mod.InferenceSession || !mod.Tensor || !mod.env) throw new Error('ORT 模块不完整');
        break;
      } catch (e) { lastErr = e; mod = null; }
    }
    if (!mod) {
      post({ t: 'phase', id: id, dir: dir, phase: 'engine', label: '正在加载内嵌轻量引擎…' });
      var b64 = await needInline('ort-api');
      if (!b64) throw new Error('轻量推理引擎缺失' + (lastErr ? '，且 CDN 不可用：' + errText(lastErr) : ''));
      var bytes = b64ToBytes(b64); b64 = null;
      var gz = await gunzip(bytes); bytes = null;
      var blob = new Blob([gz], { type: 'text/javascript' }); gz = null;
      var url = URL.createObjectURL(blob);
      try { mod = await import(url); } finally { setTimeout(function () { try { URL.revokeObjectURL(url); } catch (e) {} }, 30000); }
      if (!mod || !mod.InferenceSession || !mod.Tensor || !mod.env) throw new Error('页面内嵌轻量引擎无法执行');
    }
    var wasmEnv = mod.env.wasm;
    wasmEnv.numThreads = 1;
    if (wasmState.mode && wasmState.paths) {
      wasmEnv.wasmPaths = wasmState.paths;
    } else {
      post({ t: 'phase', id: id, dir: dir, phase: 'engine', label: '正在准备轻量 WASM 运行库…' });
      var mjsB64 = await needInline('mjs');
      var wasmB64 = await needInline('wasm');
      if (!mjsB64 || !wasmB64) throw new Error('页面内嵌 WASM 运行库缺失');
      var mjsBytes = b64ToBytes(mjsB64); mjsB64 = null;
      var mjsBlob = new Blob([mjsBytes], { type: 'text/javascript' }); mjsBytes = null;
      var gzb = b64ToBytes(wasmB64); wasmB64 = null;
      var wasmBytes = await gunzip(gzb); gzb = null;
      var wasmBlob = new Blob([wasmBytes], { type: 'application/wasm' });
      var mjsUrl = URL.createObjectURL(mjsBlob); mjsBlob = null;
      var wasmUrl = URL.createObjectURL(wasmBlob); wasmBlob = null;
      wasmState.urls = { mjs: mjsUrl, wasm: wasmUrl };
      wasmState.paths = { mjs: mjsUrl, wasm: wasmUrl };
      wasmState.mode = 'inline';
      wasmState.label = '页面内嵌（解压 ' + fmtMB(wasmBytes.length) + '）';
      wasmBytes = null;
      wasmEnv.wasmPaths = wasmState.paths;
      post({ t: 'wasm', id: id, dir: dir, mode: 'inline', label: wasmState.label });
    }
    liteEng.ort = mod;
    return mod;
  })();
  liteEng.ortPromise.catch(function () { liteEng.ortPromise = null; });
  return liteEng.ortPromise;
}

/* ---- 缓存（与常规引擎同 Cache Storage / IndexedDB，键 = 完整模型 URL，互不冲突）---- */
function liteUrlOf(host, name) {
  var h = String(host || '');
  if (h.slice(-1) !== '/') h += '/';
  return h + LITE_REPO + '/resolve/main/' + name;
}
async function liteCacheGet(url) {
  if (CFG.cacheMode === 'cache' && typeof caches !== 'undefined' && caches.open) {
    try {
      var cache = await caches.open(CACHE_NAME);
      var hit = await cache.match(url);
      if (hit) return hit;
    } catch (e) {}
  }
  if (CFG.cacheMode === 'idb' && hasIdb()) {
    var rec = await idbGet(url);
    if (rec && rec.body) {
      try {
        var headers = new Headers();
        if (rec.headers) {
          for (var i = 0; i < rec.headers.length; i++) {
            try { headers.set(rec.headers[i][0], rec.headers[i][1]); } catch (e2) {}
          }
        }
        return new Response(rec.body, { status: rec.status || 200, statusText: rec.statusText || 'OK', headers: headers });
      } catch (e3) { return null; }
    }
  }
  return null;
}
async function liteCachePut(url, bytes) {
  try {
    if (CFG.cacheMode === 'cache' && typeof caches !== 'undefined' && caches.open) {
      var cache = await caches.open(CACHE_NAME);
      await cache.put(url, new Response(bytes, { status: 200, statusText: 'OK', headers: { 'Content-Type': 'application/octet-stream' } }));
    } else if (CFG.cacheMode === 'idb' && hasIdb()) {
      await idbPut(url, { body: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), status: 200, statusText: 'OK', headers: [['Content-Type', 'application/octet-stream']], ts: Date.now() });
    }
  } catch (e) {}
}

/* ---- 模型源：全 5 文件已缓存优先，其次按序探测 model.yml ---- */
async function liteCachedHost(host) {
  for (var i = 0; i < LITE_FILES.length; i++) {
    var hit = await liteCacheGet(liteUrlOf(host, LITE_FILES[i].name));
    if (!hit) return false;
    try { await hit.cancel(); } catch (e) {}
  }
  return true;
}
async function liteProbeHost(host) {
  return headOk(liteUrlOf(host, 'model.yml'), PROBE_TIMEOUT);
}
async function liteChooseHost() {
  var order = (CFG.hosts || []).slice();
  if (!order.length) order = ['https://huggingface.co/', 'https://hf-mirror.com/'];
  var remembered = CFG.rememberedHost;
  if (remembered && order.indexOf(remembered) > 0) {
    order.splice(order.indexOf(remembered), 1);
    order.unshift(remembered);
  }
  for (var i = 0; i < order.length; i++) {
    if (await liteCachedHost(order[i])) return { host: order[i], cached: true, remember: false };
  }
  for (var j = 0; j < order.length; j++) {
    if (await liteProbeHost(order[j])) return { host: order[j], cached: false, remember: true };
  }
  throw new Error('模型源不可达（' + order.map(hostOf).join(' / ') + ' 均无法访问）。首次使用需联网下载模型，请检查网络后重试。');
}

/* ---- 文件下载：content-length 预分配单缓冲（下载峰值 = 1×文件大小），guardedFetch 自带停顿重试 ---- */
async function liteFetchFile(id, dir, url, key) {
  post({ t: 'file', id: id, dir: dir, file: key, status: 'initiate', loaded: 0, total: LITE_TRACKED[key] || 0 });
  var res = await fetch(url);
  if (!res || !res.ok) throw new Error('HTTP ' + (res ? res.status : 'no response') + '：' + key);
  var total = Number(res.headers.get('content-length')) || LITE_TRACKED[key] || 0;
  var bytes = null;
  if (res.body && res.body.getReader && total > 0) {
    bytes = new Uint8Array(total);
    var reader = res.body.getReader();
    var got = 0, lastSent = 0;
    while (true) {
      var r = await reader.read();
      if (r.done) break;
      if (got + r.value.length > bytes.length) {
        var grown = new Uint8Array(Math.max(bytes.length * 2, got + r.value.length));
        grown.set(bytes.subarray(0, got), 0);
        bytes = grown; grown = null;
      }
      bytes.set(r.value, got);
      got += r.value.length;
      var now = Date.now();
      if (now - lastSent >= 100) { lastSent = now; post({ t: 'file', id: id, dir: dir, file: key, status: 'progress', loaded: got, total: bytes.length }); }
    }
    if (got !== bytes.length) bytes = bytes.subarray(0, got);
  } else {
    var buf = await res.arrayBuffer();
    bytes = new Uint8Array(buf);
    buf = null;
  }
  post({ t: 'file', id: id, dir: dir, file: key, status: 'done', loaded: bytes.length, total: bytes.length });
  await liteCachePut(url, bytes);
  return bytes;
}
async function liteGetFile(id, dir, host, file) {
  var url = liteUrlOf(host, file.name);
  var hit = await liteCacheGet(url);
  if (hit) {
    var ab = await hit.arrayBuffer();
    var bytes = new Uint8Array(ab);
    ab = null;
    post({ t: 'file', id: id, dir: dir, file: file.key, status: 'done', loaded: bytes.length, total: bytes.length });
    return bytes;
  }
  return await liteFetchFile(id, dir, url, file.key);
}

/* ---- 词表/分数表解析（vocab piece→id、target_vocab id→piece、source.tsv piece→score）---- */
function liteParseTables(vocabBytes, tvocabBytes, tsvBytes) {
  var td = new TextDecoder('utf-8');
  var vocab = new Map();
  try {
    var vo = JSON.parse(td.decode(vocabBytes));
    for (var k in vo) { if (Object.prototype.hasOwnProperty.call(vo, k)) vocab.set(k, vo[k]); }
  } catch (e) { throw new Error('源词表解析失败：' + errText(e)); }
  var id2piece = new Map();
  try {
    var to = JSON.parse(td.decode(tvocabBytes));
    for (var k2 in to) { if (Object.prototype.hasOwnProperty.call(to, k2)) id2piece.set(to[k2], k2); }
  } catch (e2) { throw new Error('目标词表解析失败：' + errText(e2)); }
  var scores = new Map();
  var min = Infinity;
  try {
    var lines = td.decode(tsvBytes).split('\n');
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (!line) continue;
      var tab = line.indexOf('\t');
      if (tab < 0) continue;
      var sc = parseFloat(line.substring(tab + 1));
      if (!isFinite(sc)) continue;
      scores.set(line.substring(0, tab), sc);
      if (sc < min) min = sc;
    }
  } catch (e3) { throw new Error('分词分数表解析失败：' + errText(e3)); }
  if (!vocab.size || !id2piece.size || !scores.size) throw new Error('轻量模型词表为空');
  liteEng.vocab = vocab;
  liteEng.id2piece = id2piece;
  liteEng.scores = scores;
  liteEng.minScore = min;
}

/* ---- 轻量会话释放：ORT 会话 + 词表一并归还（重载走本地缓存，重解析毫秒级）---- */
async function liteDispose(pipe) {
  var errors = [];
  if (!pipe || !pipe.__lite) return { disposed: false, errors: errors };
  var disposed = false;
  try { if (liteEng.enc && liteEng.enc.release) { await liteEng.enc.release(); disposed = true; } } catch (e1) { errors.push('enc.release: ' + errText(e1)); }
  try { if (liteEng.dec && liteEng.dec.release) { await liteEng.dec.release(); disposed = true; } } catch (e2) { errors.push('dec.release: ' + errText(e2)); }
  liteEng.enc = null;
  liteEng.dec = null;
  liteEng.loaded = false;
  liteEng.vocab = null;
  liteEng.id2piece = null;
  liteEng.scores = null;
  liteEng.minScore = 0;
  return { disposed: disposed, errors: errors };
}

/* ---- 轻量加载主流程（对应常规 handleLoad；阶段/进度/主机消息协议完全一致）---- */
async function handleLoadLite(m) {
  CURRENT_ID = m.id;
  CURRENT_DIR = m.dir;
  var dir = m.dir;
  try {
    /* 防御性释放其他方向残留管线（同 handleLoad：仅低内存设备 keepOthers=false 时执行） */
    if (!CFG.keepOthers) {
      for (var other in pipes) {
        if (!Object.prototype.hasOwnProperty.call(pipes, other)) continue;
        if (other === dir || !pipes[other]) continue;
        var rel = pipes[other].__lite ? await liteDispose(pipes[other]) : await disposePipe(pipes[other]);
        delete pipes[other];
        post({ t: 'released', id: 0, dir: other, disposed: rel.disposed, errors: rel.errors, auto: true });
      }
    }
    post({ t: 'phase', id: m.id, dir: dir, phase: 'engine', label: '正在加载轻量推理引擎' });
    var ort = await ensureLiteOrt(m.id, dir);
    post({ t: 'phase', id: m.id, dir: dir, phase: 'probe', label: '正在探测模型源（huggingface.co → hf-mirror.com）' });
    var pick = await liteChooseHost();
    post({ t: 'host', id: m.id, dir: dir, host: pick.host, cached: pick.cached, remember: pick.remember });
    if (pick.cached) {
      post({ t: 'phase', id: m.id, dir: dir, phase: 'cache', label: '正在读取本地缓存模型文件' });
    } else {
      post({ t: 'phase', id: m.id, dir: dir, phase: 'download', label: '正在下载轻量模型（约 56MB）' });
    }
    var t0 = Date.now();
    var encBytes = null, decBytes = null, vocabBytes = null, tvocabBytes = null, tsvBytes = null;
    for (var i = 0; i < LITE_FILES.length; i++) {
      var f = LITE_FILES[i];
      var bytes = await liteGetFile(m.id, dir, pick.host, f);
      if (f.name === 'encoder_model.int8.onnx') encBytes = bytes;
      else if (f.name === 'decoder_model_merged.int8.onnx') decBytes = bytes;
      else if (f.name === 'vocab.json') vocabBytes = bytes;
      else if (f.name === 'target_vocab.json') tvocabBytes = bytes;
      else if (f.name === 'source.tsv') tsvBytes = bytes;
      bytes = null;
    }
    post({ t: 'phase', id: m.id, dir: dir, phase: 'session', label: '正在解析并初始化轻量模型（约 56MB）' });
    liteParseTables(vocabBytes, tvocabBytes, tsvBytes);
    vocabBytes = null; tvocabBytes = null; tsvBytes = null;
    /* 会话串行创建（内存峰值 = 单模型权重 + 一份文件字节）；创建完成即弃字节引用 */
    liteEng.enc = await ort.InferenceSession.create(encBytes, LITE_SESSION_OPTIONS);
    encBytes = null;
    liteEng.dec = await ort.InferenceSession.create(decBytes, LITE_SESSION_OPTIONS);
    decBytes = null;
    if (pipes[dir]) { try { await (pipes[dir].__lite ? liteDispose(pipes[dir]) : disposePipe(pipes[dir])); } catch (eOld) {} }
    pipes[dir] = { __lite: true, dir: dir };
    liteEng.loaded = true;
    liteEng.host = pick.host;
    /* v3.2.6 同款：就绪即 revoke 内嵌 WASM Blob URL（编译进 wasm 堆后字节副本可回收） */
    try { revokeWorkerInlineWasmBlobs(); } catch (eRev) {}
    post({ t: 'ready', id: m.id, dir: dir, host: pick.host, cached: pick.cached, ms: Date.now() - t0, modelId: LITE_MODEL_LABEL, lite: true });
  } catch (e) {
    post({ t: 'load-error', id: m.id, dir: dir, message: errText(e) });
  }
}

/* ---- 轻量推理：编码 → encoder → SSRU 贪心解码（首步 <pad>=32000，id 0=</s> 终止，上限 256 步）---- */
async function liteTranslateSentence(text) {
  var ort = liteEng.ort;
  var ids = liteEncodeIds(String(text || ''));
  var W = ids.length;
  if (W <= 1) return '';
  var maskData = new BigInt64Array(W);
  for (var i = 0; i < W; i++) maskData[i] = 1n;
  var mask = new ort.Tensor('int64', maskData, [1, W]);
  var encOut = await liteEng.enc.run({
    input_ids: new ort.Tensor('int64', BigInt64Array.from(ids, function (v) { return BigInt(v); }), [1, W]),
    attention_mask: mask
  });
  var ehs = encOut.last_hidden_state;
  var pasts = [null, null, null, null];
  var pos = new ort.Tensor('float32', new Float32Array(0), [1, 1, 0, 1]);
  var tok = 32000;
  var outIds = [];
  for (var step = 0; step < 256; step++) {
    var feeds = {
      input_ids: new ort.Tensor('int64', BigInt64Array.of(BigInt(tok)), [1, 1]),
      encoder_attention_mask: mask,
      encoder_hidden_states: ehs,
      use_cache_branch: new ort.Tensor('bool', new Uint8Array([0]), [1]),
      'past_key_values.4.decoder.key': pos
    };
    for (var l = 0; l < 4; l++) {
      feeds['past_key_values.' + l + '.decoder.key'] = pasts[l] || new ort.Tensor('float32', new Float32Array(0), [1, 1, 0, 384]);
    }
    var r = await liteEng.dec.run(feeds);
    var lg = r.logits.data;
    var am = 0;
    for (var j = 1; j < lg.length; j++) { if (lg[j] > lg[am]) am = j; }
    tok = am;
    if (tok === 0) break;
    outIds.push(tok);
    for (var l2 = 0; l2 < 4; l2++) pasts[l2] = r['present.' + l2 + '.decoder.key'];
    pos = r['present.4.decoder.key'];
  }
  return liteDetok(outIds);
}

async function translateLite(m) {
  if (!liteEng.loaded || !liteEng.enc || !liteEng.dec) {
    post({ t: 'translate-error', id: m.id, message: '轻量模型尚未加载' });
    return;
  }
  var total = m.items.length;
  var out = new Array(total);
  try {
    for (var i = 0; i < total; i++) {
      var it = m.items[i];
      try {
        out[i] = await liteTranslateSentence(it.text);
      } catch (e) {
        throw new Error('推理失败：' + errText(e));
      }
      post({ t: 'sentence', id: m.id, done: i + 1, total: total });
    }
    post({ t: 'translated', id: m.id, texts: out });
  } catch (e) {
    post({ t: 'translate-error', id: m.id, message: errText(e) });
  }
}`

/* ---------------- 锚点与替换 ---------------- */
function replaceOnce(src, oldStr, newStr, tag) {
  const parts = src.split(oldStr)
  if (parts.length !== 2) throw new Error(`锚点 ${tag} 命中 ${parts.length - 1} 次（应为 1）`)
  return parts[0] + newStr + parts[1]
}

const A1 = '\nasync function handleLoad(m) {'
const A2 = 'async function handleTranslate(m) {\n  var pipe = pipes[m.dir];'
const A3 = `async function handleRelease(m) {
  try {
    var pipe = pipes[m.dir];
    var res = { disposed: false, errors: [] };
    if (pipe) {
      res = await disposePipe(pipe);
      delete pipes[m.dir];
    }
    post({ t: 'released', id: m.id, dir: m.dir, disposed: res.disposed, errors: res.errors });
  } catch (e) {
    post({ t: 'released', id: m.id, dir: m.dir, disposed: false, errors: [errText(e)] });
  }
}`
const A4 = `  if (m.t === 'load') {
    var cfg = m.cfg || {};
    CFG = {
      cdn: cfg.cdn || [],
      hosts: cfg.hosts || [],
      rememberedHost: cfg.rememberedHost || null,
      tracked: cfg.tracked || {},
      stallMs: (cfg.stallMs && cfg.stallMs >= 200) ? cfg.stallMs : STALL_MS,
      cacheMode: cfg.cacheMode || 'none',
      keepOthers: !!cfg.keepOthers
    };
    TRACKED = CFG.tracked;
    STALL_LIMIT = CFG.stallMs;
    NO_STREAM = !!CFG.noStream; /* v3.2.5：无流式下载环境开关（下载禁停顿计时 / 180s 总上限） */
    enqueue(function () { return handleLoad(m); });
    return;
  }`
const A5a = '        var rel = await disposePipe(pipes[other]);'
const A5b = '    if (pipes[dir]) { try { await disposePipe(pipes[dir]); } catch (eOld) {} }'

const N2 = `async function handleTranslate(m) {
  /* v3.3.0：轻量会话走自建推理链路（translateLite），不进 transformers.js 管线 */
  if (m.lite) { await translateLite(m); return; }
  var pipe = pipes[m.dir];`
const N3 = `async function handleRelease(m) {
  try {
    var pipe = pipes[m.dir];
    var res = { disposed: false, errors: [] };
    if (pipe && pipe.__lite) {
      /* v3.3.0：轻量会话释放（ORT 会话 + 词表） */
      res = await liteDispose(pipe);
      delete pipes[m.dir];
    } else if (pipe) {
      res = await disposePipe(pipe);
      delete pipes[m.dir];
    }
    post({ t: 'released', id: m.id, dir: m.dir, disposed: res.disposed, errors: res.errors });
  } catch (e) {
    post({ t: 'released', id: m.id, dir: m.dir, disposed: false, errors: [errText(e)] });
  }
}`
const N4 = `  /* v3.3.0：'load' / 'load-lite' 合并入口——同一 cfg 结构，轻量走 handleLoadLite */
  if (m.t === 'load' || m.t === 'load-lite') {
    var cfg = m.cfg || {};
    CFG = {
      cdn: cfg.cdn || [],
      hosts: cfg.hosts || [],
      rememberedHost: cfg.rememberedHost || null,
      tracked: cfg.tracked || {},
      stallMs: (cfg.stallMs && cfg.stallMs >= 200) ? cfg.stallMs : STALL_MS,
      /* v3.2.5 修复：noStream 此前在 CFG 构造中被丢弃，NO_STREAM 恒为 false */
      noStream: !!cfg.noStream,
      cacheMode: cfg.cacheMode || 'none',
      keepOthers: !!cfg.keepOthers
    };
    TRACKED = CFG.tracked;
    STALL_LIMIT = CFG.stallMs;
    NO_STREAM = !!CFG.noStream; /* v3.2.5：无流式下载环境开关（下载禁停顿计时 / 180s 总上限） */
    enqueue(function () { return m.t === 'load-lite' ? handleLoadLite(m) : handleLoad(m); });
    return;
  }`
const N5a = '        var rel = pipes[other].__lite ? await liteDispose(pipes[other]) : await disposePipe(pipes[other]);'
const N5b = '    if (pipes[dir]) { try { await (pipes[dir].__lite ? liteDispose(pipes[dir]) : disposePipe(pipes[dir])); } catch (eOld) {} }'

if (html.includes('handleLoadLite')) throw new Error('lite 引擎块似乎已插入过（模板中已存在 handleLoadLite），拒绝重复插入')

html = replaceOnce(html, A1, '\n' + LITE_BLOCK + '\n' + A1, 'A1(handleLoad 前)')
html = replaceOnce(html, A2, N2, 'A2(handleTranslate)')
html = replaceOnce(html, A3, N3, 'A3(handleRelease)')
html = replaceOnce(html, A4, N4, 'A4(onmessage load)')
html = replaceOnce(html, A5a, N5a, 'A5a(handleLoad other 释放)')
html = replaceOnce(html, A5b, N5b, 'A5b(handleLoad dir 释放)')

html = replaceOnce(html, '@DELTA@', DELTA_LINE, '@DELTA@ 占位符')
html = replaceOnce(html, '@SUPPRESS@', SUPPRESS_LINE, '@SUPPRESS@ 占位符')
if (html.includes('@DELTA@') || html.includes('@SUPPRESS@')) throw new Error('占位符替换失败')
if (!html.includes(DELTA_LINE) || !html.includes(SUPPRESS_LINE)) throw new Error('归一化表未落入模板')

fs.writeFileSync(TPL, html)
console.log('inserted OK：lite 引擎块（' + LITE_BLOCK.length + ' chars）+ 归一化表注入 + 5 处锚点替换完成')
console.log('模板总行数：', html.split('\n').length)
