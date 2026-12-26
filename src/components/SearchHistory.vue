<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { friendlyMessage } from '@/lib/errors'
import { downloadHistory, uploadHistory } from '@/lib/historyApi'
import { currentUserId, isLoggedIn } from '@/lib/session'
import { pushToast } from '@/lib/toast'
import { getAllRecords, markAllDeleted, markDeleted, markSynced, mergeCloudRows } from '@/lib/db'
import type { LocalSearchRecord } from '@/lib/types'

const emit = defineEmits<{ select: [word: string] }>()

const records = ref<LocalSearchRecord[]>([])
const loading = ref(false)
const syncing = ref(false)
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

async function handleUpload(): Promise<void> {
  const userId = currentUserId.value
  if (syncing.value || !userId) return
  syncing.value = true
  try {
    const all = await getAllRecords()
    await uploadHistory(all, userId)
    await markSynced(all.map((record) => record.id))
    await refresh()
    pushToast('success', `已上传 ${all.length} 条记录`)
  } catch (cause) {
    pushToast('error', friendlyMessage(cause, '上传失败，请重试'))
  } finally {
    syncing.value = false
  }
}

async function handleDownload(): Promise<void> {
  const userId = currentUserId.value
  if (syncing.value || !userId) return
  syncing.value = true
  try {
    const rows = await downloadHistory(userId)
    const merged = await mergeCloudRows(rows, userId)
    await refresh()
    pushToast('success', merged > 0 ? `已合并 ${merged} 条云端记录` : '已是最新，无需更新')
  } catch (cause) {
    pushToast('error', friendlyMessage(cause, '下载失败，请重试'))
  } finally {
    syncing.value = false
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
        <p class="panel__subtitle">{{ isLoggedIn ? '本地草稿 · 支持云端双向同步' : '本地草稿 · 无需登录，登录后可同步云端' }}</p>
      </div>
      <div class="history-panel__actions">
        <template v-if="isLoggedIn">
          <button class="btn btn--secondary btn--sm" type="button" :disabled="syncing" @click="handleUpload">
            {{ syncing ? '同步中…' : '⬆ 上传到云端' }}
          </button>
          <button class="btn btn--secondary btn--sm" type="button" :disabled="syncing" @click="handleDownload">
            {{ syncing ? '同步中…' : '⬇ 从云端下载' }}
          </button>
        </template>
        <button class="btn btn--ghost btn--sm" type="button" :disabled="syncing || records.length === 0" @click="handleClear">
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
        <span v-if="isLoggedIn && !record.synced" class="history-item__dot" title="尚未上传云端" aria-label="未同步"></span>
        <button class="icon-btn" type="button" :aria-label="`删除 ${record.word} 的记录`" @click="handleDelete(record)">×</button>
      </li>
    </ul>
  </section>
</template>
