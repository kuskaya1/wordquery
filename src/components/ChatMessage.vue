<script setup lang="ts">
const props = defineProps<{
  question: string
  answer: string
  createdAt: string
}>()

function formatTime(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('zh-CN')
}
</script>

<template>
  <article class="chat-message">
    <div class="chat-message__question">
      <span class="chat-message__avatar" aria-hidden="true">你</span>
      <div class="chat-bubble chat-bubble--question">
        <p>{{ props.question }}</p>
      </div>
    </div>
    <div class="chat-message__answer">
      <span class="chat-message__avatar chat-message__avatar--ai" aria-hidden="true">AI</span>
      <div class="chat-bubble chat-bubble--answer">
        <p>{{ props.answer }}</p>
      </div>
    </div>
    <time v-if="formatTime(props.createdAt)" class="chat-message__time" :datetime="props.createdAt">
      {{ formatTime(props.createdAt) }}
    </time>
  </article>
</template>
