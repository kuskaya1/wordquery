import { supabase } from './supabase'
import type { UnlockStatus } from './types'

/** 读取服务端解锁状态；无记录时按 0 次未解锁处理。 */
export async function fetchUnlockStatus(userId: string): Promise<UnlockStatus> {
  const { data, error } = await supabase
    .from('user_unlock')
    .select('click_count,unlocked')
    .eq('user_id', userId)
    .maybeSingle()
  if (error) throw error
  return {
    click_count: data?.click_count ?? 0,
    unlocked: data?.unlocked ?? false,
  }
}

/** RPC 可能返回行集或单对象，统一规范化。eventId 由调用方生成并在重试时复用，保证幂等。 */
export async function registerPresentClick(eventId: string): Promise<UnlockStatus> {
  const { data, error } = await supabase.rpc('register_present_click', { p_event_id: eventId })
  if (error) throw error
  const raw: unknown = data
  const value: unknown = Array.isArray(raw) ? raw[0] : raw
  if (!value || typeof value !== 'object') throw new Error('解锁服务返回异常，请重试')
  const result = value as Partial<UnlockStatus>
  const clickCount = Number(result.click_count)
  if (!Number.isFinite(clickCount)) throw new Error('解锁服务返回异常，请重试')
  return { click_count: clickCount, unlocked: Boolean(result.unlocked) }
}
