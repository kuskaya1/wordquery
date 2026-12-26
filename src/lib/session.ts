import { computed, reactive, readonly } from 'vue'
import type { User } from '@supabase/supabase-js'
import { supabase } from './supabase'

interface AuthState {
  ready: boolean
  user: User | null
}

const state = reactive<AuthState>({ ready: false, user: null })

export const authState = readonly(state)
export const isLoggedIn = computed(() => state.user !== null)
export const userEmail = computed(() => state.user?.email ?? '')
export const currentUserId = computed(() => state.user?.id ?? '')

let initPromise: Promise<void> | null = null

const AUTH_BOOTSTRAP_TIMEOUT_MS = 4_000

/** 全局唯一的会话初始化：先订阅 live 事件，再读 getSession，避免旧快照覆盖新会话。 */
export function initAuth(): Promise<void> {
  if (!initPromise) initPromise = bootstrap()
  return initPromise
}

async function bootstrap(): Promise<void> {
  let liveReceived = false
  let timer: ReturnType<typeof setTimeout> | undefined
  supabase.auth.onAuthStateChange((_event, session) => {
    liveReceived = true
    state.user = session?.user ?? null
    state.ready = true
  })
  try {
    const { data } = await Promise.race([
      supabase.auth.getSession(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('会话初始化超时')), AUTH_BOOTSTRAP_TIMEOUT_MS)
      }),
    ])
    if (!liveReceived) {
      state.user = data.session?.user ?? null
      state.ready = true
    }
  } catch {
    // 超时或网络异常时按未登录处理并静默结束；onAuthStateChange 后续仍会同步真实会话。
    if (!liveReceived) state.user = null
    state.ready = true
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

export async function signOut(): Promise<void> {
  const { error } = await supabase.auth.signOut()
  if (error) throw error
  state.user = null
}
