<script setup lang="ts">
import { computed } from 'vue'
import type { UnlockStatus } from '@/lib/types'

const props = defineProps<{
  status: UnlockStatus
  busy: boolean
  error: string
}>()

const emit = defineEmits<{ present: [] }>()

const THRESHOLD = 10
const percent = computed(() => Math.min(100, Math.round((props.status.click_count / THRESHOLD) * 100)))
</script>

<template>
  <section class="panel unlock-panel" aria-label="解锁 AI 功能">
    <div class="unlock-panel__intro">
      <div class="unlock-panel__glyph" aria-hidden="true">✨</div>
      <div>
        <h2>解锁 AI 功能</h2>
        <p>完成 10 次「我的呈现」即可开启AI 问答：针对单词追问用法、辨析与例句，对话自动保存。</p>
      </div>
    </div>

    <div class="progress">
      <div class="progress__head">
        <span>解锁进度</span>
        <strong>{{ Math.min(props.status.click_count, THRESHOLD) }} / {{ THRESHOLD }}</strong>
      </div>
      <div
        class="progress__track"
        role="progressbar"
        :aria-valuenow="Math.min(props.status.click_count, THRESHOLD)"
        aria-valuemin="0"
        :aria-valuemax="THRESHOLD"
        aria-label="解锁进度"
      >
        <div class="progress__fill" :style="{ width: `${percent}%` }"></div>
      </div>
    </div>

    <p v-if="props.error" class="field-error" role="alert">
      {{ props.error }}
      <button type="button" class="link-btn" :disabled="props.busy" @click="emit('present')">重试</button>
    </p>

    <button class="btn btn--primary btn--lg" type="button" :disabled="props.busy" @click="emit('present')">
      {{ props.busy ? '正在记录…' : '我的呈现 · 点击 +1' }}
    </button>
    <p class="unlock-panel__note">每次点击仅计一次，重复点击安全。</p>
  </section>
</template>
