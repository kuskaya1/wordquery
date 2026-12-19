<script setup lang="ts">
import { ref } from 'vue'
import ChatMessage from '@/components/ChatMessage.vue'
import type { AiConversationRow } from '@/lib/types'

const props = defineProps<{
  conversations: AiConversationRow[]
  loading: boolean
  loadingMore: boolean
  hasMore: boolean
  sending: boolean
  error: string
}>()

const emit = defineEmits<{
  ask: [question: string]
  loadMore: []
  retry: []
  dismissError: []
}>()

const question = ref('')
const localError = ref('')
const MAX_LENGTH = 500

function submit(): void {
  const value = question.value.trim()
  if (!value || props.sending) return
  if (value.length > MAX_LENGTH) {
    localError.value = `问题不能超过 ${MAX_LENGTH} 个字符`
    return
  }
  localError.value = ''
  question.value = ''
  emit('ask', value)
}
</script>

<template>
  <section class="panel chat-panel" aria-label="AI 对话">
    <div class="panel__head">
      <div>
        <h2 class="panel__title">向 AI 提问</h2>
        <p class="panel__subtitle">对话会自动保存在云端，随时回看。</p>
      </div>
      <span class="badge badge--accent">已解锁</span>
    </div>

    <form class="chat-form" novalidate @submit.prevent="submit">
      <label class="sr-only" for="chat-question">你的问题</label>
      <textarea
        id="chat-question"
        v-model="question"
        class="chat-form__input"
        rows="3"
        maxlength="500"
        placeholder="例如：serendipity 和 coincidence 有什么区别？"
        :disabled="props.sending"
        @input="localError = ''"
      ></textarea>
      <div class="chat-form__foot">
        <span class="chat-form__count">{{ question.length }} / {{ MAX_LENGTH }}</span>
        <button class="btn btn--primary btn--sm" type="submit" :disabled="props.sending || !question.trim()">
          {{ props.sending ? '思考中…' : '发送问题' }}
        </button>
      </div>
      <p v-if="localError" class="field-error" role="alert">{{ localError }}</p>
    </form>

    <p v-if="props.error" class="field-error chat-panel__error" role="alert">
      {{ props.error }}
      <button type="button" class="link-btn" :disabled="props.sending" @click="emit('retry')">重试</button>
      <button type="button" class="link-btn" @click="emit('dismissError')">忽略</button>
    </p>

    <div v-if="props.sending" class="chat-thinking" role="status">
      <span class="chat-message__avatar chat-message__avatar--ai" aria-hidden="true">AI</span>
      <span class="chat-thinking__dots" aria-hidden="true"><i></i><i></i><i></i></span>
      <span>AI 正在思考…</span>
    </div>

    <div v-if="props.loading" class="history-list__state">正在加载对话记录…</div>
    <div v-else-if="props.conversations.length === 0 && !props.sending" class="history-list__state">
      还没有对话，先问一个问题吧。
    </div>
    <div v-else class="chat-list">
      <ChatMessage
        v-for="item in props.conversations"
        :key="item.id"
        :question="item.question"
        :answer="item.answer"
        :created-at="item.created_at"
      />
    </div>

    <div v-if="props.hasMore" class="chat-panel__more">
      <button class="btn btn--secondary btn--sm" type="button" :disabled="props.loadingMore" @click="emit('loadMore')">
        {{ props.loadingMore ? '加载中…' : '加载更多' }}
      </button>
    </div>
  </section>
</template>
