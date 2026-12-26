<script setup lang="ts">
import { unlockState } from '@/composables/useUnlock'
import { isLoggedIn } from '@/lib/session'
</script>

<template>
  <nav class="app-nav" aria-label="主导航">
    <div class="app-nav__inner">
      <RouterLink class="nav-tab" to="/" active-class="nav-tab--active">
        <span aria-hidden="true">🔍</span> 单词查询
      </RouterLink>
      <RouterLink
        v-if="isLoggedIn && unlockState.status.unlocked"
        class="nav-tab"
        to="/ai"
        active-class="nav-tab--active"
      >
        <span aria-hidden="true">✨</span> AI 问答
      </RouterLink>
    </div>
  </nav>
</template>
