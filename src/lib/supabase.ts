import { createClient } from '@supabase/supabase-js'
import type { Database } from './types'

const configuredUrl = import.meta.env.VITE_SUPABASE_URL
const configuredKey = import.meta.env.VITE_SUPABASE_ANON_KEY

if (!configuredUrl || !configuredKey) {
  // 缺配置时给出占位值让应用正常挂载（否则 createClient 抛错白屏），并明确告警。
  console.warn('[WordQuery] 缺少 VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY，登录、云端同步与 AI 功能不可用；查词不受影响。')
}

const url = configuredUrl || 'http://127.0.0.1:54321'
const anonKey = configuredKey || 'missing-anon-key'

export const supabase = createClient<Database>(url, anonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
})

export const GOOGLE_ENABLED = import.meta.env.VITE_SUPABASE_GOOGLE_ENABLED === 'true'
