<script setup lang="ts">
import { dismissToast, toasts } from '@/lib/toast'
</script>

<template>
  <Teleport to="body">
    <div class="toast-host" aria-live="polite" aria-atomic="false">
      <TransitionGroup name="toast">
        <div
          v-for="item in toasts"
          :key="item.id"
          class="toast"
          :class="`toast--${item.type}`"
          :role="item.type === 'error' ? 'alert' : 'status'"
        >
          <span class="toast__icon" aria-hidden="true">
            {{ item.type === 'success' ? '✓' : item.type === 'error' ? '!' : 'i' }}
          </span>
          <span class="toast__text">{{ item.message }}</span>
          <button class="toast__close" type="button" aria-label="关闭提示" @click="dismissToast(item.id)">
            ×
          </button>
        </div>
      </TransitionGroup>
    </div>
  </Teleport>
</template>
