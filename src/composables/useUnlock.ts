import { computed, reactive, readonly } from 'vue'
import { friendlyMessage } from '@/lib/errors'
import { newId } from '@/lib/id'
import { currentUserId } from '@/lib/session'
import { fetchUnlockStatus, registerPresentClick } from '@/lib/unlockApi'
import type { UnlockStatus } from '@/lib/types'

const state = reactive({
  status: { click_count: 0, unlocked: false } as UnlockStatus,
  loading: false,
  loaded: false,
  error: '',
})

export const unlockState = readonly(state)

let inflight: Promise<void> | null = null

/** 导航徽标与 AI 页共用同一份解锁状态，去重请求。 */
export function loadUnlockStatus(force = false): Promise<void> {
  if (state.loaded && !force) return Promise.resolve()
  if (inflight) return inflight
  const userId = currentUserId.value
  if (!userId) return Promise.resolve()

  state.loading = true
  state.error = ''
  inflight = fetchUnlockStatus(userId)
    .then((status) => {
      state.status = status
      state.loaded = true
    })
    .catch((error: unknown) => {
      state.error = friendlyMessage(error, '解锁状态加载失败')
    })
    .finally(() => {
      state.loading = false
      inflight = null
    })
  return inflight
}

export function setUnlockStatus(status: UnlockStatus): void {
  state.status = status
  state.loaded = true
}

// ---- 连点 WQ 图标计数：串行队列保证幂等事件逐个落库，乐观进度即时反馈 ----
const clickQueue: string[] = []
let flushing = false

/** 乐观进度 = 服务端权威计数 + 排队中/发送中的点击数。 */
export const pendingClicks = computed(() => state.status.click_count + clickQueue.length)

async function flushQueue(): Promise<void> {
  if (flushing) return
  flushing = true
  while (clickQueue.length) {
    const eventId = clickQueue[0]
    try {
      const result = await registerPresentClick(eventId)
      state.status = result
      state.loaded = true
      state.error = ''
      clickQueue.shift()
    } catch (error) {
      clickQueue.shift()
      state.error = friendlyMessage(error, '记录失败，请重试')
      break
    }
  }
  flushing = false
}

/** 每次点击生成一个独立 event_id 入队；返回当前乐观进度。已解锁时返回 -1。 */
export function presentClick(): number {
  if (state.status.unlocked) return -1
  clickQueue.push(newId())
  void flushQueue()
  return pendingClicks.value
}

/** 当前是否已解锁（权威状态）。 */
export function isUnlocked(): boolean {
  return state.status.unlocked
}
