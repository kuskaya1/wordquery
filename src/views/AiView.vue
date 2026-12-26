<script setup lang="ts">
import { RouterLink } from 'vue-router'
</script>

<template>
  <div class="page page--ai">
    <div class="page__intro">
      <p class="eyebrow">AI ASSISTANT</p>
      <h1>AI 功能暂未开放</h1>
      <p class="page__lead">AI 功能暂未开放，当前版本可直接使用单词查询。</p>
    </div>

    <section class="panel state-panel" role="status">
      <RouterLink class="btn btn--primary" :to="{ name: 'query' }">返回首页</RouterLink>
    </section>
  </div>
</template>
