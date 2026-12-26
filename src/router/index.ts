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
  // 等待会话恢复，避免已登录用户访问 /ai 时被误判未登录。
  await initAuth()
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
