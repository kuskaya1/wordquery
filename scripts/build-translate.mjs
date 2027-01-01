#!/usr/bin/env node
/**
 * build-translate.mjs —— 生成独立的神经网络翻译页 translate.html（单文件）。
 *
 * 用法：node scripts/build-translate.mjs [--quiet]
 *
 * 产物：项目根目录 translate.html
 *   - 样式 / 应用脚本 / UI 全部内联，风格与 index.html 一致，不加载主页面词库
 *   - 内嵌回退（CDN 不可用时使用）：
 *       #tfjs-inline        @huggingface/transformers@3.8.1 的 dist/transformers.min.js（base64）
 *       #ort-mjs-inline     ORT wasm 胶水模块 ort-wasm-simd-threaded.jsep.mjs（base64）
 *       #ort-wasm-gz-inline ORT wasm 二进制 ort-wasm-simd-threaded.jsep.wasm（gzip → base64）
 *       #ort-api-gz-inline  onnxruntime-web@1.22.0 的 dist/ort.min.mjs（gzip → base64，v3.3.0 轻量引擎用）
 *   - 模型不内嵌：首次使用时从 huggingface.co / hf-mirror.com 下载，浏览器 Cache Storage 缓存
 *
 * 依赖 scripts/vendor/ 下的发行文件（来源 npm，见 vendor/README.md）。
 */

import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { APP_VERSION } from './version.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const TEMPLATE = path.join(ROOT, 'scripts', 'translate-template.html')
const OUT = path.join(ROOT, 'translate.html')
const VENDOR = path.join(ROOT, 'scripts', 'vendor')
const TFJS = path.join(VENDOR, 'transformers-3.8.1.min.js')
const ORT_MJS = path.join(VENDOR, 'ort-wasm-simd-threaded.jsep.mjs')
const ORT_WASM = path.join(VENDOR, 'ort-wasm-simd-threaded.jsep.wasm')
const ORT_API = path.join(VENDOR, 'ort-web-1.22.0.min.mjs')

const WARN_BYTES = 50 * 1024 * 1024
const MAX_BYTES = 100 * 1024 * 1024

const quiet = process.argv.includes('--quiet')

for (const [label, file] of Object.entries({ TEMPLATE, TFJS, ORT_MJS, ORT_WASM, ORT_API })) {
  if (!fs.existsSync(file)) {
    console.error(`[build-translate] 缺少${label}：${file}`)
    process.exit(1)
  }
}

const template = fs.readFileSync(TEMPLATE, 'utf8')
const placeholders = ['__APP_VERSION__', '__TFJS_INLINE__', '__ORT_MJS_INLINE__', '__ORT_WASM_GZ__', '__ORT_API_GZ_INLINE__']
for (const ph of placeholders) {
  if (!template.includes(ph)) throw new Error(`模板缺少占位符 ${ph}`)
}
const versionCount = template.split('__APP_VERSION__').length - 1
if (versionCount < 2) throw new Error('模板应至少包含两处 __APP_VERSION__（页头版本徽标与脚本内 VERSION）')
for (const ph of ['__TFJS_INLINE__', '__ORT_MJS_INLINE__', '__ORT_WASM_GZ__', '__ORT_API_GZ_INLINE__']) {
  if ((template.split(ph).length - 1) !== 1) throw new Error(`模板里占位符 ${ph} 应恰好出现一次`)
}

const tfjsBytes = fs.readFileSync(TFJS)
const mjsBytes = fs.readFileSync(ORT_MJS)
const wasmBytes = fs.readFileSync(ORT_WASM)
const ortApiBytes = fs.readFileSync(ORT_API)

const tfjsB64 = tfjsBytes.toString('base64')
const mjsB64 = mjsBytes.toString('base64')
const wasmGz = zlib.gzipSync(wasmBytes, { level: 9 })
const wasmGzB64 = wasmGz.toString('base64')
const ortApiGz = zlib.gzipSync(ortApiBytes, { level: 9 })
const ortApiGzB64 = ortApiGz.toString('base64')

const html = template
  .replaceAll('__APP_VERSION__', () => APP_VERSION)
  .replace('__TFJS_INLINE__', () => tfjsB64)
  .replace('__ORT_MJS_INLINE__', () => mjsB64)
  .replace('__ORT_WASM_GZ__', () => wasmGzB64)
  .replace('__ORT_API_GZ_INLINE__', () => ortApiGzB64)

const htmlBytes = Buffer.byteLength(html, 'utf8')
if (htmlBytes > MAX_BYTES) {
  throw new Error(
    `translate.html 体积 ${(htmlBytes / 1048576).toFixed(2)} MB 超过 ${(MAX_BYTES / 1048576).toFixed(0)} MB 上限`
  )
}
if (htmlBytes > WARN_BYTES) {
  console.warn(`[build-translate] 警告：translate.html 体积 ${(htmlBytes / 1048576).toFixed(2)} MB 已超过建议上限 50 MB`)
}

fs.writeFileSync(OUT, html, 'utf8')

/* 静态自检：内嵌块必须是纯 base64，且不允许打断 script 标签 */
function assertB64(name, s) {
  if (/[^A-Za-z0-9+/=]/.test(s)) throw new Error(`${name} 含非 base64 字符，会破坏内嵌脚本块`)
  if (s.includes('</')) throw new Error(`${name} 含 "</" 序列，会打断 script 标签`)
}
assertB64('tfjs-inline', tfjsB64)
assertB64('ort-mjs-inline', mjsB64)
assertB64('ort-wasm-gz-inline', wasmGzB64)
assertB64('ort-api-gz-inline', ortApiGzB64)

const htmlGzipBytes = zlib.gzipSync(Buffer.from(html, 'utf8'), { level: 9 }).length

if (!quiet) {
  const mb = (n) => (n / 1048576).toFixed(2) + ' MB'
  console.log(`[build-translate] 版本 ${APP_VERSION}`)
  console.log(
    `[build-translate] 内嵌引擎：transformers.min.js ${mb(tfjsBytes.length)} → base64 ${mb(tfjsB64.length)}；` +
      `ORT mjs ${(mjsBytes.length / 1024).toFixed(1)} KB → base64 ${(mjsB64.length / 1024).toFixed(1)} KB`
  )
  console.log(
    `[build-translate] 内嵌 WASM：ort-wasm-simd-threaded.jsep.wasm ${mb(wasmBytes.length)} → gzip ${mb(wasmGz.length)} → base64 ${mb(wasmGzB64.length)}`
  )
  console.log(`[build-translate] 产物：translate.html ${mb(htmlBytes)}（服务端 gzip 约 ${mb(htmlGzipBytes)}），模型不内嵌`)
}
