<script setup lang="ts">
import { ref } from 'vue'
import SearchBox from '@/components/SearchBox.vue'
import SearchHistory from '@/components/SearchHistory.vue'
import WordResult from '@/components/WordResult.vue'
import { upsertLocalWord } from '@/lib/db'
import { friendlyMessage } from '@/lib/errors'
import { findWord } from '@/lib/wordApi'
import type { SearchState, WordRecord } from '@/lib/types'

const keyword = ref('')
const lastQuery = ref('')
const state = ref<SearchState>('idle')
const word = ref<WordRecord | null>(null)
const error = ref('')
const historyRef = ref<InstanceType<typeof SearchHistory> | null>(null)

let requestSeq = 0

async function doSearch(value: string): Promise<void> {
  const query = value.trim()
  if (!query) return
  const current = ++requestSeq
  lastQuery.value = query
  state.value = 'loading'
  word.value = null
  error.value = ''
  try {
    const found = await findWord(query)
    if (current !== requestSeq) return
    if (!found) {
      state.value = 'not-found'
      return
    }
    word.value = found
    state.value = 'success'
    // 本地草稿写入失败不影响查询结果展示。
    try {
      await upsertLocalWord(found.word)
      await historyRef.value?.refresh()
    } catch {
      // 折叠本地存储错误，结果区仍为 success。
    }
  } catch (cause) {
    if (current !== requestSeq) return
    error.value = friendlyMessage(cause, '查询失败，请稍后重试')
    state.value = 'error'
  }
}

function handleHistorySelect(value: string): void {
  keyword.value = value
  void doSearch(value)
}

function handleRetry(): void {
  void doSearch(lastQuery.value)
}
</script>

<template>
  <div class="page page--query">
    <div class="page__intro">
      <p class="eyebrow">LOOK IT UP</p>
      <h1>查一个词，读懂它的全部。</h1>
      <p class="page__lead">释义、发音、词频与例句，一次呈现；查过的词自动留痕。</p>
    </div>

    <SearchBox v-model="keyword" @submit="doSearch" />
    <WordResult
      :state="state"
      :word="word"
      :query="lastQuery"
      :error="error"
      @retry="handleRetry"
    />
    <SearchHistory ref="historyRef" @select="handleHistorySelect" />
  </div>
</template>
