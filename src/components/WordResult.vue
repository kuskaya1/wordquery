<script setup lang="ts">
import type { SearchState, WordRecord } from '@/lib/types'

const props = defineProps<{
  state: SearchState
  word: WordRecord | null
  query: string
  error: string
}>()

const emit = defineEmits<{ retry: [] }>()

function badge(value: string | number | null, prefix: string): string {
  return value === null || value === '' ? '' : `${prefix} ${value}`
}
</script>

<template>
  <section class="result-card" aria-live="polite" aria-label="查询结果">
    <div v-if="props.state === 'idle'" class="state-panel">
      <div class="state-panel__emoji" aria-hidden="true">📚</div>
      <h2>开始一次查询</h2>
      <p>输入单词，即刻查看释义、发音与用法。</p>
    </div>

    <div v-else-if="props.state === 'loading'" class="state-panel">
      <div class="spinner" aria-hidden="true"></div>
      <h2>正在查找「{{ props.query }}」…</h2>
      <p>正在检索词库，请稍候。</p>
    </div>

    <div v-else-if="props.state === 'error'" class="state-panel state-panel--error" role="alert">
      <div class="state-panel__emoji" aria-hidden="true">⚠️</div>
      <h2>查询失败</h2>
      <p>{{ props.error }}</p>
      <button class="btn btn--secondary btn--sm" type="button" @click="emit('retry')">重试</button>
    </div>

    <div v-else-if="props.state === 'not-found'" class="state-panel">
      <div class="state-panel__emoji" aria-hidden="true">🔎</div>
      <h2>没有找到「{{ props.query }}」</h2>
      <p>检查一下拼写，或试试这个单词的前缀。</p>
    </div>

    <article v-else-if="props.state === 'success' && props.word" class="word-detail">
      <header class="word-detail__head">
        <div>
          <h2 class="word-detail__word">{{ props.word.word }}</h2>
          <p v-if="props.word.phonetic" class="word-detail__phonetic">/{{ props.word.phonetic }}/</p>
        </div>
        <div class="word-detail__badges">
          <span v-if="props.word.tag" class="badge badge--accent">{{ props.word.tag }}</span>
          <span v-if="badge(props.word.collins, 'Collins')" class="badge">{{ badge(props.word.collins, 'Collins') }}</span>
          <span v-if="badge(props.word.oxford, 'Oxford')" class="badge">{{ badge(props.word.oxford, 'Oxford') }}</span>
          <span v-if="badge(props.word.bnc, 'BNC')" class="badge">{{ badge(props.word.bnc, 'BNC') }}</span>
          <span v-if="badge(props.word.frq, 'FRQ')" class="badge">{{ badge(props.word.frq, 'FRQ') }}</span>
        </div>
      </header>

      <section v-if="props.word.meaning" class="word-detail__section">
        <h3>中文释义</h3>
        <p class="word-detail__meaning">{{ props.word.meaning }}</p>
      </section>

      <section v-if="props.word.definition_en" class="word-detail__section">
        <h3>English Definition</h3>
        <p class="word-detail__definition">{{ props.word.definition_en }}</p>
      </section>

      <section v-if="props.word.exchange" class="word-detail__section">
        <h3>词形变化</h3>
        <p class="word-detail__exchange">{{ props.word.exchange }}</p>
      </section>
    </article>
  </section>
</template>
