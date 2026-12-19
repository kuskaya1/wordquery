<script setup lang="ts">
import { ref } from 'vue'

const model = defineModel<string>({ default: '' })
const emit = defineEmits<{ submit: [value: string] }>()

const error = ref('')
const MAX_LENGTH = 64

function handleSubmit(): void {
  const value = model.value.trim()
  if (!value) {
    error.value = '请输入要查询的单词'
    return
  }
  if (value.length > MAX_LENGTH) {
    error.value = `查询内容不能超过 ${MAX_LENGTH} 个字符`
    return
  }
  error.value = ''
  model.value = value
  emit('submit', value)
}
</script>

<template>
  <form class="search-box" novalidate @submit.prevent="handleSubmit">
    <label class="sr-only" for="word-input">输入单词</label>
    <div class="search-box__row" :class="{ 'search-box__row--error': error }">
      <span class="search-box__icon" aria-hidden="true">🔍</span>
      <input
        id="word-input"
        v-model="model"
        class="search-box__input"
        type="search"
        autocomplete="off"
        spellcheck="false"
        placeholder="输入英文单词，例如 serendipity"
        :aria-invalid="error ? 'true' : 'false'"
        aria-describedby="word-input-error"
        @input="error = ''"
      />
      <button class="btn btn--primary search-box__submit" type="submit">查询</button>
    </div>
    <p v-if="error" id="word-input-error" class="field-error" role="alert">{{ error }}</p>
  </form>
</template>
