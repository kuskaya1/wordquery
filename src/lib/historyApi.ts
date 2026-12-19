import { supabase } from './supabase'
import type { LocalSearchRecord, SearchHistoryRow } from './types'

/** 本地草稿批量 upsert 到云端（按 id 冲突更新）。 */
export async function uploadHistory(records: LocalSearchRecord[], userId: string): Promise<void> {
  if (records.length === 0) return
  const rows: SearchHistoryRow[] = records.map((record) => ({
    id: record.id,
    user_id: userId,
    word: record.word,
    queried_at: record.queried_at,
    updated_at: record.updated_at,
    deleted: record.deleted,
    deleted_at: record.deleted ? record.updated_at : null,
  }))
  const { error } = await supabase.from('search_history').upsert(rows, { onConflict: 'id' })
  if (error) throw error
}

/** 拉取当前用户的全部云端记录，交由本地 LWW 合并。 */
export async function downloadHistory(userId: string): Promise<SearchHistoryRow[]> {
  const { data, error } = await supabase
    .from('search_history')
    .select('*')
    .eq('user_id', userId)
  if (error) throw error
  return data
}
