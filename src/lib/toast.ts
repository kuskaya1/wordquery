import { reactive, readonly } from 'vue'
import { newId } from './id'

export type ToastType = 'success' | 'error' | 'info'

export interface ToastItem {
  id: string
  type: ToastType
  message: string
}

const items = reactive<ToastItem[]>([])
const timers = new Map<string, ReturnType<typeof setTimeout>>()

export const toasts = readonly(items)

export function dismissToast(id: string): void {
  const timer = timers.get(id)
  if (timer) clearTimeout(timer)
  timers.delete(id)
  const index = items.findIndex((item) => item.id === id)
  if (index >= 0) items.splice(index, 1)
}

export function pushToast(type: ToastType, message: string, duration = 3600): string {
  const id = newId()
  items.push({ id, type, message })
  if (items.length > 4) dismissToast(items[0].id)
  timers.set(id, setTimeout(() => dismissToast(id), duration))
  return id
}
