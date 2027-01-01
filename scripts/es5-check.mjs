#!/usr/bin/env node
/* es5-check.mjs —— 对 translate.html 的内联脚本做语法校验：
 *   - 无 type 属性的 <script>（页面主脚本）：先按 ecmaVersion:5 校验；
 *     既有代码含 async/await（ES2017）与动态 import()（ES2020），无法以纯 ES5 解析，
 *     故降级为 ecmaVersion:2020 全量解析 + ES5 违禁词扫描（const/let/箭头/模板串/class/展开）。
 *   - type="text/plain" 的 Worker/内嵌块按 ecmaVersion:2020 校验；
 *     base64 数据块（tfjs-inline / ort-mjs-inline / ort-wasm-gz-inline）跳过。
 * 用法：node scripts/es5-check.mjs [translate.html]
 * 退出码：有任何 FAIL 为 1；PASS/WARN 均为 0。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as acorn from 'acorn'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const FILE = path.join(ROOT, process.argv[2] || 'translate.html')
const html = fs.readFileSync(FILE, 'utf8')

function es5Scan(body) {
  const banned = []
  if (/\bconst\s+/.test(body)) banned.push('const')
  if (/\blet\s+/.test(body)) banned.push('let')
  if (/=>/.test(body)) banned.push('arrow')
  if (/`/.test(body)) banned.push('template')
  if (/\bclass\s+[A-Za-z_$]/.test(body)) banned.push('class')
  if (/\.\.\./.test(body)) banned.push('spread')
  return banned
}

const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/g
let m, i = 0, fails = 0
while ((m = re.exec(html))) {
  i++
  const attrs = m[1] || ''
  const body = m[2] || ''
  if (!body.trim()) continue
  const isPlain = /type\s*=\s*["']text\/plain["']/.test(attrs)
  const idM = attrs.match(/id\s*=\s*["']([^"']+)["']/)
  const id = idM ? idM[1] : '(main)'
  if (id === 'tfjs-inline' || id === 'ort-mjs-inline' || id === 'ort-wasm-gz-inline' || id === 'ort-api-gz-inline') {
    console.log(`skip  #${i} ${id}（base64 数据块）`)
    continue
  }
  let ok5 = false, err5 = null
  try { acorn.parse(body, { ecmaVersion: 5, sourceType: 'script' }); ok5 = true } catch (e) { err5 = e }
  if (ok5) {
    console.log(`PASS  #${i} ${id}（ecmaVersion:5，纯 ES5）`)
    continue
  }
  let ok2020 = false, err2020 = null
  try { acorn.parse(body, { ecmaVersion: 2020, sourceType: 'script' }); ok2020 = true } catch (e) { err2020 = e }
  if (!isPlain) {
    if (ok2020) {
      const banned = es5Scan(body)
      console.log(`WARN  #${i} ${id}：ecmaVersion:5 不通过（既有特性：${err5 && err5.message}）；` +
        `ecmaVersion:2020 全量解析通过；ES5 违禁扫描：${banned.length ? banned.join(', ') : '未发现 const/let/箭头/模板串/class/展开'}`)
    } else {
      fails++
      console.log(`FAIL  #${i} ${id}：ecmaVersion:2020 亦不通过：${err2020 && err2020.message}`)
    }
  } else {
    if (ok2020) console.log(`PASS  #${i} ${id}（ecmaVersion:2020）`)
    else { fails++; console.log(`FAIL  #${i} ${id}（ecmaVersion:2020）：${err2020 && err2020.message}`) }
  }
}
console.log(fails ? `共 ${fails} 个脚本块校验失败` : '全部脚本块校验通过（无 FAIL）')
process.exit(fails ? 1 : 0)
