import type { LocalSearchRecord, SearchHistoryRow } from './types'

/** 当前版本仅使用 IndexedDB 本地历史；云端上传为 no-op。 */
export async function uploadHistory(_records: LocalSearchRecord[], _userId: string): Promise<void> {
  // 无网络请求
}

/** 当前版本无云端记录可拉取，返回空数组。 */
export async function downloadHistory(_userId: string): Promise<SearchHistoryRow[]> {
  return []
}
