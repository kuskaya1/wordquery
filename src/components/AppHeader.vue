<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { friendlyMessage } from '@/lib/errors'
import { signOut, userEmail } from '@/lib/session'
import { pushToast } from '@/lib/toast'
import { isUnlocked, loadUnlockStatus, pendingClicks, presentClick, unlockState } from '@/composables/useUnlock'

const router = useRouter()
const busy = ref(false)
const showCount = ref(false)

onMounted(() => {
  void loadUnlockStatus()
})

// 解锁完成后自动跳到 AI 页（无论计数来自本页还是别处）。
watch(
  () => unlockState.status.unlocked,
  (now, before) => {
    if (now && !before) {
      pushToast('success', '已解锁，正在进入 AI 功能…')
      void router.push({ name: 'ai' })
    }
  },
)

function handleBrandClick(): void {
  if (isUnlocked()) {
    void router.push({ name: 'query' })
    return
  }
  const progress = presentClick()
  if (progress < 0) return
  showCount.value = true
  if (progress >= 10) {
    pushToast('success', '解锁成功！')
  } else {
    pushToast('info', `再点击 ${10 - progress} 次进入 AI 功能`)
  }
}

async function handleLogout(): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    await signOut()
    pushToast('info', '已安全退出')
    await router.push({ name: 'login' })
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
        aria-label="WordQuery 首页"
        :title="unlockState.status.unlocked ? '返回首页' : '点击进入 AI 功能'"
        @click="handleBrandClick"
      >
        <span class="brand__mark" aria-hidden="true">WQ</span>
        <span class="brand__name">WordQuery</span>
        <span
          v-if="showCount && !unlockState.status.unlocked"
          class="brand__counter"
          role="status"
          aria-live="polite"
        >{{ Math.min(pendingClicks, 10) }}/10</span>
      </button>
      <div class="app-header__right">
        <span class="email-chip" :title="userEmail">{{ userEmail }}</span>
        <button class="btn btn--ghost btn--sm" type="button" :disabled="busy" @click="handleLogout">
          {{ busy ? '退出中…' : '退出登录' }}
        </button>
      </div>
    </div>
  </header>
</template>
