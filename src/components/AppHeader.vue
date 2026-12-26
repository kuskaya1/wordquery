<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { friendlyMessage } from '@/lib/errors'
import { isLoggedIn, signOut, userEmail } from '@/lib/session'
import { pushToast } from '@/lib/toast'
import {
  clearUnlockError,
  isUnlocked,
  loadUnlockStatus,
  presentClick,
  resetUnlockState,
  unlockState,
} from '@/composables/useUnlock'

const router = useRouter()
const busy = ref(false)
/** 仅本会话内由 WQ 连点触发解锁时才自动跳转 AI，避免已解锁用户打开首页被迫跳走。 */
const clickInitiated = ref(false)

onMounted(() => {
  void loadUnlockStatus()
})

watch(
  () => unlockState.status.unlocked,
  (now, before) => {
    if (now && !before && clickInitiated.value) {
      clickInitiated.value = false
      void router.push({ name: 'ai' })
    }
  },
)

watch(
  () => unlockState.error,
  (message) => {
    if (message) {
      pushToast('error', message)
      clearUnlockError()
    }
  },
)

function handleBrandClick(): void {
  if (!isLoggedIn.value) {
    pushToast('info', '请先登录后再进入 AI 功能')
    void router.push({ name: 'login', query: { redirect: '/', hint: 'ai' } })
    return
  }
  if (isUnlocked()) {
    void router.push({ name: 'ai' })
    return
  }
  clickInitiated.value = true
  presentClick()
}

async function handleLogout(): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    await signOut()
    resetUnlockState()
    clickInitiated.value = false
    pushToast('info', '已安全退出')
    await router.push({ name: 'query' })
  } catch (error) {
    pushToast('error', friendlyMessage(error, '退出失败，请重试'))
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <header class="app-header">
    <div class="app-header__inner">
      <button
        class="brand brand--button"
        type="button"
        aria-label="WordQuery"
        title="点击进入 AI 功能"
        @click="handleBrandClick"
      >
        <span class="brand__mark" aria-hidden="true">WQ</span>
        <span class="brand__name">WordQuery</span>
      </button>
      <div class="app-header__right">
        <template v-if="isLoggedIn">
          <span class="email-chip" :title="userEmail">{{ userEmail }}</span>
          <button class="btn btn--ghost btn--sm" type="button" :disabled="busy" @click="handleLogout">
            {{ busy ? '退出中…' : '退出登录' }}
          </button>
        </template>
        <RouterLink v-else class="btn btn--ghost btn--sm" :to="{ name: 'login', query: { redirect: '/' } }">
          登录
        </RouterLink>
      </div>
    </div>
  </header>
</template>
