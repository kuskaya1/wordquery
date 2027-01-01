import fs from 'node:fs'
const src = fs.readFileSync(new URL('./diag-4.mjs', import.meta.url), 'utf8')
const ticks = []
for (let i = 0; i < src.length; i++) if (src[i] === '`') ticks.push(i)
console.log('backtick positions:', JSON.stringify(ticks))
const open = ticks[0] + 1
const close = ticks.find((p) => p > open && p > 3000)
const hook = src.slice(open, ticks[1] === undefined ? src.length : ticks[1])
console.log('HOOK slice length (to first closing tick):', hook.length)
try {
  new Function(hook)
  console.log('HOOK[0..first tick] syntax OK')
} catch (e) {
  console.log('ERR:', e.message)
}
console.log('--- tail of that slice ---')
console.log(JSON.stringify(hook.slice(-120)))
