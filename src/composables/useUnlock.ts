import { reactive, readonly } from 'vue'
import { newId } from '@/lib/id'
import { fetchUnlockStatus, registerPresentClick } from '@/lib/unlockApi'
import type { UnlockStatus } from '@/lib/types'

const state = reactive({
  status: { click_count: 0, unlocked: false } as UnlockStatus,
  loading: false,
  loaded: false,
  error: '',
})

export const unlockState = readonly(state)

/** 仅读取本地解锁桩状态，不发起网络请求。 */
export async function loadUnlockStatus(_force = false): Promise<void> {
  state.status = await fetchUnlockStatus('')
  state.loaded = true
  state.loading = false
  state.error = ''
}

export function setUnlockStatus(status: UnlockStatus): void {
  state.status = status
  state.loaded = true
}

/** 清空本地解锁状态。 */
export function resetUnlockState(): void {
  state.status = { click_count: 0, unlocked: false }
  state.loaded = false
  state.error = ''
  state.loading = false
}

export function clearUnlockError(): void {
  state.error = ''
}

/** 本地点击桩：不发请求、不显示次数、始终未解锁。 */
export function presentClick(): void {
  void registerPresentClick(newId()).then((status) => {
    state.status = status
    state.loaded = true
  })
}

/** 当前是否已解锁（当前版本恒为 false）。 */
export function isUnlocked(): boolean {
  return false
}
