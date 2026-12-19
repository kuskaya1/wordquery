import { supabase } from './supabase'
import type { AiConversationRow } from './types'

export const PAGE_SIZE = 10

/** 调用 Edge Function；返回文本答案。 */
export async function askAi(question: string): Promise<string> {
  const { data, error } = await supabase.functions.invoke<{ answer: string }>('ai-chat', {
    body: { question },
  })
  if (error) throw error
  if (!data || typeof data.answer !== 'string' || !data.answer.trim()) {
    throw new Error('AI 服务返回异常，请重试')
  }
  return data.answer
}

/**
 * 倒序分页：首屏 limit(10)，加载更多用 offset 再取 10 条。
 * 排序键 created_at + id 与服务端契约一致，保证分页稳定。
 */
export async function fetchConversations(
  userId: string,
  offset = 0,
  limit = PAGE_SIZE,
): Promise<AiConversationRow[]> {
  const query = supabase
    .from('ai_conversations')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
  const paged = offset > 0 ? query.range(offset, offset + limit - 1) : query.limit(limit)
  const { data, error } = await paged
  if (error) throw error
  return data
}
