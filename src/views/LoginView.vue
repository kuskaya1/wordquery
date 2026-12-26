<script setup lang="ts">
import { onUnmounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { friendlyMessage } from '@/lib/errors'
import { authState } from '@/lib/session'
import { GOOGLE_ENABLED, supabase } from '@/lib/supabase'
import { pushToast } from '@/lib/toast'

const route = useRoute()
const router = useRouter()

const email = ref('')
const password = ref('')
const showPassword = ref(false)
const error = ref('')
const busy = ref(false)

function safeRedirect(): string {
  const raw = route.query.redirect
  const target = typeof raw === 'string' ? raw : '/'
  return target.startsWith('/') && !target.startsWith('//') ? target : '/'
}

async function login(): Promise<void> {
  const mail = email.value.trim()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) {
    error.value = '请输入有效的邮箱地址'
    return
  }
  if (!password.value) {
    error.value = '请输入密码'
    return
  }
  busy.value = true
  error.value = ''
  try {
    const { error: authError } = await supabase.auth.signInWithPassword({
      email: mail,
      password: password.value,
    })
    if (authError) throw authError
    pushToast('success', '登录成功')
    await router.replace(safeRedirect())
  } catch (cause) {
    error.value = friendlyMessage(cause, '登录失败，请检查邮箱和密码')
    password.value = ''
  } finally {
    busy.value = false
  }
}

async function googleLogin(): Promise<void> {
  busy.value = true
  error.value = ''
  try {
    const { error: authError } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: `${window.location.origin}${window.location.pathname}` },
    })
    if (authError) throw authError
  } catch (cause) {
    error.value = friendlyMessage(cause, 'Google 登录失败，请重试')
    busy.value = false
  }
}

onUnmounted(() => {
  password.value = ''
})
</script>

<template>
  <div class="login-page">
    <div v-if="!authState.ready" class="login-boot" role="status">正在检查登录状态…</div>
    <section v-else class="login-card">
      <div class="login-card__brand">
        <span class="brand__mark" aria-hidden="true">WQ</span>
        <span class="brand__name">WordQuery</span>
      </div>
      <h1 class="login-card__title">欢迎回来</h1>
      <p class="login-card__subtitle">仅在使用 AI 问答与云端同步时需要登录，查词无需登录。</p>
      <p v-if="route.query.hint === 'ai'" class="login-form__hint" role="status">
        请先登录，登录后即可继续解锁并使用 AI 功能。
      </p>

      <form class="login-form" novalidate @submit.prevent="login">
        <label class="field-label" for="login-email">邮箱地址</label>
        <input
          id="login-email"
          v-model="email"
          class="field-input"
          type="email"
          autocomplete="email"
          placeholder="you@example.com"
          @input="error = ''"
        />
        <label class="field-label" for="login-password">密码</label>
        <input
          id="login-password"
          v-model="password"
          class="field-input"
          :type="showPassword ? 'text' : 'password'"
          autocomplete="current-password"
          placeholder="输入密码"
          @input="error = ''"
        />
        <label class="login-remember">
          <input v-model="showPassword" type="checkbox" /> 显示密码
        </label>
        <p v-if="error" class="field-error" role="alert">{{ error }}</p>
        <button class="btn btn--primary btn--block" type="submit" :disabled="busy">
          {{ busy ? '登录中…' : '登录' }}
        </button>
      </form>

      <template v-if="GOOGLE_ENABLED">
        <div class="login-divider"><span>或</span></div>
        <button class="btn btn--secondary btn--block" type="button" :disabled="busy" @click="googleLogin">
          使用 Google 账号登录
        </button>
      </template>
    </section>
  </div>
</template>
