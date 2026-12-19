/** 把任意抛出的值规范化为可展示的中文文案。 */
export function toMessage(error: unknown, fallback = '操作失败，请稍后重试'): string {
  if (typeof error === 'string' && error.trim()) return error
  if (error instanceof Error && error.message) return error.message
  if (error && typeof error === 'object' && 'message' in error) {
    const message = (error as { message?: unknown }).message
    if (typeof message === 'string' && message) return message
  }
  return fallback
}

const authHints: Array<[RegExp, string]> = [
  [/invalid login credentials/i, '邮箱或验证码不正确'],
  [/email not confirmed/i, '邮箱尚未验证'],
  [/token has expired|otp.*expired/i, '验证码已过期，请重新发送'],
  [/rate limit|too many requests|email rate limit/i, '请求过于频繁，请稍后再试'],
  [/invalid or expired otp|otp.*invalid/i, '验证码无效，请检查后重试'],
  [/failed to fetch|network|fetch failed/i, '网络连接异常，请检查网络后重试'],
]

/** Supabase 返回英文原文时，给出更友好的提示；未命中则原样返回。 */
export function friendlyMessage(error: unknown, fallback?: string): string {
  const raw = toMessage(error, fallback ?? '操作失败，请稍后重试')
  const hit = authHints.find(([pattern]) => pattern.test(raw))
  return hit ? hit[1] : raw
}
