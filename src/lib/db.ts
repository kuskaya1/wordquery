import { newId } from './id'
import type { LocalSearchRecord, SearchHistoryRow } from './types'

const DB_NAME = 'wordquery'
const DB_VERSION = 1
const STORE = 'history'

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'id' })
        store.createIndex('queried_at', 'queried_at')
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('本地数据库打开失败'))
    request.onblocked = () => reject(new Error('本地数据库被其他标签页占用，请关闭后重试'))
  })
}

async function runRequest<T>(
  mode: IDBTransactionMode,
  make: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDb()
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode)
      const request = make(tx.objectStore(STORE))
      let result: T | undefined
      request.onsuccess = () => { result = request.result }
      tx.oncomplete = () => resolve(result as T)
      tx.onerror = () => reject(tx.error ?? request.error ?? new Error('本地数据库操作失败'))
      tx.onabort = () => reject(tx.error ?? new Error('本地数据库事务中断'))
    })
  } finally {
    db.close()
  }
}

async function putMany(records: LocalSearchRecord[]): Promise<void> {
  if (records.length === 0) return
  const db = await openDb()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite')
      const store = tx.objectStore(STORE)
      records.forEach((record) => store.put(record))
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error ?? new Error('批量写入失败'))
      tx.onabort = () => reject(tx.error ?? new Error('批量写入中断'))
    })
  } finally {
    db.close()
  }
}

export function getAllRecords(): Promise<LocalSearchRecord[]> {
  return runRequest('readonly', (store) => store.getAll() as IDBRequest<LocalSearchRecord[]>)
}

export function putRecord(record: LocalSearchRecord): Promise<void> {
  return runRequest('readwrite', (store) => store.put(record)).then(() => undefined)
}

/** 查询成功后写入本地草稿；同一单词只保留一条记录（更新时间重置 synced 标记）。 */
export async function upsertLocalWord(word: string): Promise<void> {
  const now = new Date().toISOString()
  const all = await getAllRecords()
  const existing = all.find(
    (record) => !record.deleted && record.word.toLowerCase() === word.toLowerCase(),
  )
  if (existing) {
    await putRecord({ ...existing, queried_at: now, updated_at: now, synced: false })
  } else {
    await putRecord({
      id: newId(),
      word,
      queried_at: now,
      updated_at: now,
      deleted: false,
      synced: false,
    })
  }
}

/** 软删除：保留本地记录，上传云端时携带 deleted 标记。 */
export async function markDeleted(id: string): Promise<void> {
  const all = await getAllRecords()
  const record = all.find((item) => item.id === id)
  if (!record) return
  await putRecord({ ...record, deleted: true, updated_at: new Date().toISOString(), synced: false })
}

export async function markAllDeleted(): Promise<void> {
  const now = new Date().toISOString()
  const pending = (await getAllRecords()).filter((record) => !record.deleted)
  await putMany(pending.map((record) => ({ ...record, deleted: true, updated_at: now, synced: false })))
}

/** 云端 → 本地合并：按 updated_at 取较新者（LWW），返回实际写入条数。 */
export async function mergeCloudRows(rows: SearchHistoryRow[], userId: string): Promise<number> {
  const local = await getAllRecords()
  const byId = new Map(local.map((record) => [record.id, record]))
  const winners: LocalSearchRecord[] = []
  for (const row of rows) {
    if (row.user_id !== userId) continue
    const incoming: LocalSearchRecord = {
      id: row.id,
      word: row.word,
      queried_at: row.queried_at,
      updated_at: row.updated_at,
      deleted: row.deleted,
      synced: true,
    }
    const existing = byId.get(row.id)
    if (!existing || incoming.updated_at > existing.updated_at) winners.push(incoming)
  }
  await putMany(winners)
  return winners.length
}

/** 标记已成功上传的本地记录为 synced，避免重复推送。 */
export async function markSynced(ids: string[]): Promise<void> {
  if (ids.length === 0) return
  const idSet = new Set(ids)
  const all = await getAllRecords()
  await putMany(
    all.filter((record) => idSet.has(record.id)).map((record) => ({ ...record, synced: true })),
  )
}
