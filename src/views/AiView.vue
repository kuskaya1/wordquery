<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import ChatPanel from '@/components/ChatPanel.vue'
import { loadUnlockStatus, unlockState } from '@/composables/useUnlock'
import { askAi, fetchConversations, PAGE_SIZE } from '@/lib/aiApi'
import { friendlyMessage } from '@/lib/errors'
import { currentUserId } from '@/lib/session'
import type { AiConversationRow } from '@/lib/types'

const router = useRouter()

const loading = ref(true)
const conversations = ref<AiConversationRow[]>([])
const listLoading = ref(false)
const loadingMore = ref(false)
const hasMore = ref(false)
const sending = ref(false)
const chatError = ref('')
const failedQuestion = ref('')

async function loadConversations(): Promise<void> {
  const userId = currentUserId.value
  if (!userId) return
  listLoading.value = true
  try {
    conversations.value = await fetchConversations(userId, 0, PAGE_SIZE)
    hasMore.value = conversations.value.length === PAGE_SIZE
  } catch (cause) {
    chatError.value = friendlyMessage(cause, '对话记录加载失败')
  } finally {
    listLoading.value = false
  }
}

async function initialize(): Promise<void> {
  loading.value = true
  await loadUnlockStatus(true)
  // 前端守卫：未解锁直接访问 /ai 弹回首页；真正的闸门在服务端 EF。
  if (!unlockState.status.unlocked) {
    await router.replace({ name: 'query' })
    return
  }
  await loadConversations()
  loading.value = false
}

async function loadMore(): Promise<void> {
  const userId = currentUserId.value
  if (loadingMore.value || !userId) return
  loadingMore.value = true
  try {
    const rows = await fetchConversations(userId, conversations.value.length, PAGE_SIZE)
    conversations.value = [...conversations.value, ...rows]
    hasMore.value = rows.length === PAGE_SIZE
  } catch (cause) {
    chatError.value = friendlyMessage(cause, '加载更多失败，请重试')
  } finally {
    loadingMore.value = false
  }
}

async function handleAsk(question: string): Promise<void> {
  if (sending.value) return
  sending.value = true
  chatError.value = ''
  failedQuestion.value = question
  try {
    await askAi(question)
    failedQuestion.value = ''
    await loadConversations()
  } catch (cause) {
    chatError.value = friendlyMessage(cause, 'AI 回答失败，请重试')
  } finally {
    sending.value = false
  }
}

function handleRetry(): void {
  if (failedQuestion.value) void handleAsk(failedQuestion.value)
}

onMounted(initialize)
onUnmounted(() => { failedQuestion.value = '' })
</script>

<template>
  <div class="page page--ai">
    <div class="page__intro">
      <p class="eyebrow">AI ASSISTANT</p>
      <h1>把一个词，问到彻底明白。</h1>
      <p class="page__lead">词义辨析、使用场景、地道例句——你的专属英语助教。</p>
    </div>

    <div v-if="loading" class="panel state-panel" role="status">
      <div class="spinner" aria-hidden="true"></div>
      <h2>正在检查访问权限…</h2>
    </div>

    <ChatPanel
      v-else
      :conversations="conversations"
      :loading="listLoading"
      :loading-more="loadingMore"
      :has-more="hasMore"
      :sending="sending"
      :error="chatError"
      @ask="handleAsk"
      @load-more="loadMore"
      @retry="handleRetry"
      @dismiss-error="chatError = ''; failedQuestion = ''"
    />
  </div>
</template>
