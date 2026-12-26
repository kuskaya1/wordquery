/**
 * 静态词库查询：按查询词首字母按需拉取 public/dict/ 下的 gzip 分片，
 * 解压后常驻内存 LRU + IndexedDB 缓存；完全不依赖 Supabase。
 *
 * 查询语义与旧版 Supabase 实现保持一致：
 *   精确匹配优先（小写），未命中则做大小写不敏感的前缀匹配取首字母序最小者；查不到返回 null。
 * 由于精确匹配与前缀匹配的首字符都与查询词首字符一致，一次只需加载一个分片。
 */

import type { WordRecord } from './types'

/** 与 scripts/build-dict.mjs 产出的元组列顺序一致。 */
type DictTuple = [
  word: string,
  phonetic: string | null,
  meaning: string | null,
  definition_en: string | null,
  collins: number | null,
  oxford: number | null,
  tag: string | null,
  bnc: number | null,
  frq: number | null,
  exchange: string | null,
  id: number,
]

interface DictManifest {
  version: string
  shards: Record<string, string>
}

interface ShardIndex {
  /** 按小写词升序，用于二分查找前缀匹配的首个词。 */
  words: string[]
  exact: Map<string, number>
  tuples: DictTuple[]
}

const CACHE_DB = 'wordquery-dict'
const CACHE_STORE = 'shards'
const CACHE_VERSION = 1
const MAX_MEMORY_SHARDS = 4

const memoryCache = new Map<string, ShardIndex>()
const inflight = new Map<string, Promise<ShardIndex | null>>()
let manifestPromise: Promise<DictManifest> | null = null

function dictUrl(file: string): string {
  const base = import.meta.env.BASE_URL || './'
  return new URL(`${base}dict/${encodeURIComponent(file)}`, document.baseURI).href
}

function loadManifest(): Promise<DictManifest> {
  if (!manifestPromise) {
    manifestPromise = fetch(dictUrl('manifest.json'), { cache: 'no-cache' })
      .then((response) => {
        if (!response.ok) throw new Error(`词库索引加载失败（HTTP ${response.status}）`)
        return response.json() as Promise<DictManifest>
      })
      .catch((error: unknown) => {
        manifestPromise = null
        throw error
      })
  }
  return manifestPromise
}

export function shardKeyOf(query: string): string {
  const first = query[0].toLowerCase()
  return first >= 'a' && first <= 'z' ? first : '_other'
}

function openCacheDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(CACHE_DB, CACHE_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(CACHE_STORE)) {
        db.createObjectStore(CACHE_STORE, { keyPath: 'key' })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('词库缓存打开失败'))
    request.onblocked = () => reject(new Error('词库缓存被其他标签页占用'))
  })
}

async function readCachedShard(key: string): Promise<ArrayBuffer | null> {
  try {
    const db = await openCacheDb()
    try {
      return await new Promise<ArrayBuffer | null>((resolve, reject) => {
        const tx = db.transaction(CACHE_STORE, 'readonly')
        const request = tx.objectStore(CACHE_STORE).get(key)
        request.onsuccess = () => {
          const value = request.result as { bytes?: ArrayBuffer } | undefined
          resolve(value?.bytes ?? null)
        }
        request.onerror = () => reject(request.error)
      })
    } finally {
      db.close()
    }
  } catch {
    // 隐私模式或缓存被禁用时直接走网络，不影响查词。
    return null
  }
}

async function writeCachedShard(key: string, bytes: ArrayBuffer): Promise<void> {
  try {
    const db = await openCacheDb()
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(CACHE_STORE, 'readwrite')
        tx.objectStore(CACHE_STORE).put({ key, bytes })
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error)
        tx.onabort = () => reject(tx.error)
      })
    } finally {
      db.close()
    }
  } catch {
    // 缓存写入失败不影响当前查询。
  }
}

/** 优先用浏览器原生 DecompressionStream 解压 gzip；若服务端已解压则直接按文本解析。 */
async function decodeShard(bytes: ArrayBuffer): Promise<DictTuple[]> {
  const view = new Uint8Array(bytes)
  const isGzip = view.length >= 2 && view[0] === 0x1f && view[1] === 0x8b
  let text: string
  if (!isGzip) {
    text = new TextDecoder().decode(bytes)
  } else if (typeof DecompressionStream === 'undefined') {
    throw new Error('当前浏览器不支持解压词库，请升级到较新版本浏览器')
  } else {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
    text = await new Response(stream).text()
  }
  return JSON.parse(text) as DictTuple[]
}

function buildIndex(tuples: DictTuple[]): ShardIndex {
  const words: string[] = new Array(tuples.length)
  const exact = new Map<string, number>()
  for (let i = 0; i < tuples.length; i += 1) {
    const lower = tuples[i][0].toLowerCase()
    words[i] = lower
    exact.set(lower, i)
  }
  return { words, exact, tuples }
}

function toWordRecord(tuple: DictTuple): WordRecord {
  return {
    id: tuple[10],
    word: tuple[0],
    phonetic: tuple[1],
    meaning: tuple[2],
    definition_en: tuple[3],
    collins: tuple[4],
    oxford: tuple[5],
    tag: tuple[6],
    bnc: tuple[7] === null ? null : String(tuple[7]),
    frq: tuple[8] === null ? null : String(tuple[8]),
    exchange: tuple[9],
    created_at: null,
  }
}

function remember(shardKey: string, index: ShardIndex): ShardIndex {
  memoryCache.delete(shardKey)
  memoryCache.set(shardKey, index)
  while (memoryCache.size > MAX_MEMORY_SHARDS) {
    const oldest = memoryCache.keys().next().value
    if (oldest === undefined) break
    memoryCache.delete(oldest)
  }
  return index
}

async function loadShard(shardKey: string): Promise<ShardIndex | null> {
  const cached = memoryCache.get(shardKey)
  if (cached) return remember(shardKey, cached)

  const pending = inflight.get(shardKey)
  if (pending) return pending

  const task = (async (): Promise<ShardIndex | null> => {
    const manifest = await loadManifest()
    const file = manifest.shards[shardKey]
    if (!file) return null

    const cacheKey = `${manifest.version}:${file}`
    const bytes = (await readCachedShard(cacheKey)) ?? await (async () => {
      const response = await fetch(dictUrl(file))
      if (!response.ok) throw new Error(`词库分片加载失败（HTTP ${response.status}）`)
      const buffer = await response.arrayBuffer()
      void writeCachedShard(cacheKey, buffer)
      return buffer
    })()

    return remember(shardKey, buildIndex(await decodeShard(bytes)))
  })().finally(() => {
    inflight.delete(shardKey)
  })

  inflight.set(shardKey, task)
  return task
}

/** 精确匹配优先，未命中再做大小写不敏感的前缀匹配（取升序第一个）。 */
export async function findWord(rawQuery: string): Promise<WordRecord | null> {
  const query = rawQuery.trim().toLowerCase()
  if (!query) return null

  const shard = await loadShard(shardKeyOf(query))
  if (!shard) return null

  const exactIndex = shard.exact.get(query)
  if (exactIndex !== undefined) return toWordRecord(shard.tuples[exactIndex])

  // 二分找第一个 >= query 的小写词，再判断是否以 query 开头。
  let lo = 0
  let hi = shard.words.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (shard.words[mid] < query) lo = mid + 1
    else hi = mid
  }
  if (lo < shard.words.length && shard.words[lo].startsWith(query)) {
    return toWordRecord(shard.tuples[lo])
  }
  return null
}
