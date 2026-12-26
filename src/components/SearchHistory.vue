<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { friendlyMessage } from '@/lib/errors'
import { pushToast } from '@/lib/toast'
import { getAllRecords, markAllDeleted, markDeleted } from '@/lib/db'
import type { LocalSearchRecord } from '@/lib/types'

const emit = defineEmits<{ select: [word: string] }>()

const records = ref<LocalSearchRecord[]>([])
const loading = ref(false)
const error = ref('')

async function refresh(): Promise<void> {
  loading.value = true
  try {
    const all = await getAllRecords()
    records.value = all
      .filter((record) => !record.deleted)
      .sort((a, b) => b.queried_at.localeCompare(a.queried_at))
    error.value = ''
  } catch (cause) {
    error.value = friendlyMessage(cause, '本地记录读取失败')
  } finally {
    loading.value = false
  }
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleString('zh-CN', {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  })
}

async function handleDelete(record: LocalSearchRecord): Promise<void> {
  try {
    await markDeleted(record.id)
    await refresh()
    pushToast('info', '已删除该条记录')
  } catch (cause) {
    pushToast('error', friendlyMessage(cause, '删除失败，请重试'))
  }
}

async function handleClear(): Promise<void> {
  if (!window.confirm('确定清空全部本地搜索记录吗？此操作不可撤销。')) return
  try {
    await markAllDeleted()
    await refresh()
    pushToast('success', '本地记录已清空')
  } catch (cause) {
    pushToast('error', friendlyMessage(cause, '清空失败，请重试'))
  }
}

onMounted(refresh)
defineExpose({ refresh })
</script>

<template>
  <section class="panel history-panel" aria-label="搜索记录">
    <div class="panel__head">
      <div>
        <h2 class="panel__title">搜索记录</h2>
        <p class="panel__subtitle">本地草稿 · 仅保存在当前浏览器</p>
      </div>
      <div class="history-panel__actions">
        <button class="btn btn--ghost btn--sm" type="button" :disabled="records.length === 0" @click="handleClear">
          清空
        </button>
      </div>
    </div>

    <p v-if="error" class="field-error" role="alert">{{ error }} <button type="button" class="link-btn" @click="refresh">重试</button></p>

    <div v-if="loading" class="history-list__state">正在读取本地记录…</div>
    <div v-else-if="records.length === 0" class="history-list__state">还没有搜索记录，查一个单词试试。</div>
    <ul v-else class="history-list">
      <li v-for="record in records" :key="record.id" class="history-item">
        <button class="history-item__word" type="button" @click="emit('select', record.word)">
          {{ record.word }}
        </button>
        <span class="history-item__time">{{ formatTime(record.queried_at) }}</span>
        <button class="icon-btn" type="button" :aria-label="`删除 ${record.word} 的记录`" @click="handleDelete(record)">×</button>
      </li>
    </ul>
  </section>
</template>
