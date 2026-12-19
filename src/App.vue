<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import AppHeader from '@/components/AppHeader.vue'
import AppNav from '@/components/AppNav.vue'
import ToastHost from '@/components/ToastHost.vue'
import { authState } from '@/lib/session'

const route = useRoute()
const isAuthPage = computed(() => route.name === 'login')
const showChrome = computed(() => authState.ready && !isAuthPage.value)
</script>

<template>
  <div class="app-shell" :class="{ 'app-shell--auth': isAuthPage }">
    <template v-if="showChrome">
      <AppHeader />
      <AppNav />
    </template>
    <main class="app-main">
      <RouterView />
    </main>
    <ToastHost />
  </div>
</template>
