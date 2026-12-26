import type { UnlockStatus } from './types'

let localClickCount = 0

/** 当前版本不校验解锁状态，恒为未解锁。 */
export async function fetchUnlockStatus(_userId: string): Promise<UnlockStatus> {
  return { click_count: localClickCount, unlocked: false }
}

/** 仅在内存中累计点击次数，不触发任何网络请求，也不会解锁。 */
export async function registerPresentClick(_eventId: string): Promise<UnlockStatus> {
  localClickCount += 1
  return { click_count: localClickCount, unlocked: false }
}
