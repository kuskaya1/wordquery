import { computed, reactive, readonly } from 'vue'

interface AuthState {
  ready: boolean
  user: null
}

const state = reactive<AuthState>({ ready: true, user: null })

export const authState = readonly(state)
export const isLoggedIn = computed(() => false)
export const userEmail = computed(() => '')
export const currentUserId = computed(() => '')

/** 当前版本为纯本地查词工具，会话初始化直接完成，不发起任何网络请求。 */
export function initAuth(): Promise<void> {
  return Promise.resolve()
}

/** 保留导出符号以便后续恢复登录能力时 UI 骨架可编译。 */
export function signOut(): Promise<void> {
  return Promise.resolve()
}
