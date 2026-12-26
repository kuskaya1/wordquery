<template>
  <div class="login-page">
    <section class="login-card">
      <div class="login-card__brand">
        <span class="brand__mark" aria-hidden="true">WQ</span>
        <span class="brand__name">WordQuery</span>
      </div>
      <h1 class="login-card__title">当前无需登录</h1>
      <p class="login-card__subtitle">当前版本为纯本地查词工具，直接打开首页即可使用单词查询与本地搜索记录。</p>
      <RouterLink class="btn btn--primary btn--block" :to="{ name: 'query' }">返回首页</RouterLink>
    </section>
  </div>
</template>
