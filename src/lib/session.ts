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

/** 全局唯一的会话初始化：先订阅 live 事件，再读 getSession，避免旧快照覆盖新会话。 */
export function initAuth(): Promise<void> {
  if (!initPromise) initPromise = bootstrap()
  return initPromise
}

async function bootstrap(): Promise<void> {
  let liveReceived = false
  supabase.auth.onAuthStateChange((_event, session) => {
    liveReceived = true
    state.user = session?.user ?? null
    state.ready = true
  })
  try {
    const { data } = await supabase.auth.getSession()
    if (!liveReceived) {
      state.user = data.session?.user ?? null
      state.ready = true
    }
  } catch {
    state.ready = true
  }
}

export async function signOut(): Promise<void> {
  const { error } = await supabase.auth.signOut()
  if (error) throw error
  state.user = null
}
