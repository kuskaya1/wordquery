import { supabase } from './supabase'
import type { WordRecord } from './types'

/** 精确匹配优先，未命中再做大小写不敏感的前缀匹配；查不到由调用方走空态。 */
export async function findWord(rawQuery: string): Promise<WordRecord | null> {
  const query = rawQuery.trim().toLowerCase()
  if (!query) return null

  const exact = await supabase.from('words').select('*').eq('word', query).maybeSingle()
  if (exact.error) throw exact.error
  if (exact.data) return exact.data

  const prefix = await supabase
    .from('words')
    .select('*')
    .ilike('word', `${query}%`)
    .order('word', { ascending: true })
    .limit(1)
    .maybeSingle()
  if (prefix.error) throw prefix.error
  return prefix.data ?? null
}
