import type { AiConversationRow } from './types'

export const PAGE_SIZE = 10

/** 当前版本不提供 AI 问答；保留导出签名以便后续恢复。 */
export async function askAi(_question: string): Promise<string> {
  throw new Error('AI 功能暂未开放')
}

/** 本地无云端对话记录，返回空列表。 */
export async function fetchConversations(
  _userId: string,
  _offset = 0,
  _limit = PAGE_SIZE,
): Promise<AiConversationRow[]> {
  return []
}
