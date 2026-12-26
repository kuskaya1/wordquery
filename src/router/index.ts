import { createRouter, createWebHashHistory } from 'vue-router'
import type { RouteRecordRaw } from 'vue-router'
import { authState, initAuth } from '@/lib/session'

const routes: RouteRecordRaw[] = [
  {
    path: '/login',
    name: 'login',
    component: () => import('@/views/LoginView.vue'),
    meta: { public: true },
  },
  {
    path: '/',
    name: 'query',
    component: () => import('@/views/QueryView.vue'),
    meta: { public: true },
  },
  {
    path: '/ai',
    name: 'ai',
    component: () => import('@/views/AiView.vue'),
    meta: { requiresAuth: true },
  },
  { path: '/:pathMatch(.*)*', redirect: '/' },
]

export const router = createRouter({
  history: createWebHashHistory(),
  routes,
  scrollBehavior: () => ({ top: 0 }),
})

router.beforeEach(async (to) => {
  // 仅需要登录的页面或登录页才等待会话恢复；首页等 public 路由零等待 Supabase。
  if (to.meta.requiresAuth || to.name === 'login') {
    await initAuth()
  }
  // 仅 AI 页需要登录；首页查词与搜索历史对所有人开放。
  if (to.meta.requiresAuth && !authState.user) {
    return { name: 'login', query: { redirect: to.fullPath } }
  }
  if (to.name === 'login' && authState.user) {
    const target = typeof to.query.redirect === 'string' ? to.query.redirect : '/'
    return target.startsWith('/') && !target.startsWith('//') ? target : '/'
  }
  return true
})
