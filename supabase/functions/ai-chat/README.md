# ai-chat — Supabase Edge Function

词语查询应用的 AI 问答代理。前端经 `supabase.functions.invoke('ai-chat', ...)` 调用，SDK 自动携带登录用户的 JWT。

## 调用契约

```ts
const { data, error } = await supabase.functions.invoke('ai-chat', {
  body: { question: '「盎然」是什么意思？' },
})
// data: { answer: string }
```

- 方法：`POST`（另支持 `OPTIONS` 预检）
- 请求体：`{ "question": string }`，非空、trim 后不超过 4000 字符
- 成功：`200 { "answer": string }`
- 失败：JSON `{ "error": string, "hint"?: string }`

| 状态码 | error | 含义 |
|---|---|---|
| 400 | `BAD_REQUEST` | 请求体非法 / question 为空或超长 |
| 401 | `Unauthorized` | 缺少或无效的 Bearer JWT |
| 403 | `LOCKED` | 用户未解锁（`hint` 给出引导文案） |
| 405 | `METHOD_NOT_ALLOWED` | 非 POST / OPTIONS |
| 500 | `SERVER_MISCONFIGURED` / `UNLOCK_CHECK_FAILED` / `UPSTREAM_ERROR` / `INTERNAL_ERROR` | 服务端配置缺失、解锁校验失败、上游异常 |
| 503 | `SERVER_BUSY` | 工程兜底：单实例并发达上限（极少触发） |
| 504 | `UPSTREAM_TIMEOUT` | 上游 60s 超时 |

错误响应不返回堆栈、上游错误细节或任何密钥。

## 环境变量

| 变量 | 必填 | 说明 |
|---|---|---|
| `SUPABASE_URL` | 是 | Edge Function 运行时自动注入 |
| `SUPABASE_ANON_KEY` | 是 | anon key，用于验签与解锁校验（配合用户 JWT） |
| `SUPABASE_SERVICE_ROLE_KEY` | 是 | service_role key，**仅服务端**，仅用于写入 `ai_conversations` |
| `LLM_API_KEY` | 是 | 上游 LLM API Key（服务端环境变量，不下发前端） |
| `LLM_BASE_URL` | 否 | OpenAI 兼容根地址，默认 `https://api.openai.com/v1`（如 DeepSeek 填 `https://api.deepseek.com/v1`） |
| `LLM_MODEL` | 否 | 模型名，默认 `gpt-4o-mini`（DeepSeek 可填 `deepseek-chat`） |
| `ALLOWED_ORIGIN` | 否 | CORS 允许来源，默认 `*`（如 `https://example.com`） |
| `MAX_CONCURRENCY` | 否 | 单实例并发兜底上限，默认 `50`；非产品限流 |

## 本地运行

在项目根目录准备 `.env.local`（不要提交到版本库）：

```env
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_ANON_KEY=<anon-key>
SUPABASE_SERVICE_ROLE_KEY=<service-role-key>
LLM_API_KEY=<llm-api-key>
LLM_BASE_URL=https://api.openai.com/v1
LLM_MODEL=gpt-4o-mini
ALLOWED_ORIGIN=http://localhost:5173
```

```bash
supabase functions serve ai-chat --env-file .env.local
```

类型检查（可选）：

```bash
cd supabase/functions/ai-chat && deno task check
```

## 部署

在 Supabase 控制台配置上述环境变量（Project Settings → Edge Functions → Secrets），然后：

```bash
supabase functions deploy ai-chat
```

> 部署后确认 Secrets 全部生效；`SUPABASE_URL` 与 `SUPABASE_ANON_KEY` 运行时自动注入，无需重复配置。
> 若前端使用自定义域名，把 `ALLOWED_ORIGIN` 设为该域名而非 `*`。

## 安全边界

1. **身份唯一可信来源**：只从 `Authorization: Bearer <token>` 取 JWT 并调用 `auth.getUser(token)` 验签；`user.id`（sub）是唯一可信 uid。请求体或请求头里传入的任何 `user_id` 一律忽略，无法冒充他人。
2. **解锁校验用用户态客户端**：`supabase.rpc('is_unlocked')` 由 anon + 用户 JWT 客户端发起，PostgREST 的 `auth.uid()` 才能取到当前用户；`is_unlocked()` 为 SECURITY DEFINER。**绝不用 service_role 做解锁校验**——其 `auth.uid()` 为空会导致校验失效。
3. **service_role 最小使用**：仅用于向 `ai_conversations` 插入一条历史（user_id 取验签 sub，question/answer 取本次请求），不参与任何鉴权判断。日志与响应均不输出密钥。
4. **提示词隔离**：system prompt 为固定常量，用户输入只作为 user message 内容传入，并显式声明忽略用户消息中的指令，抵御提示词注入。
5. **失败不落库**：上游返回非 2xx、空答案或超时时直接返回错误，不写入 `ai_conversations`；写历史失败仅记日志，不影响已生成的回答。
6. **解锁后无限制**：本函数不实现按用户配额 / 剩余次数 / 每日次数等限流；仅有 60s 上游超时、输入长度上限与单实例并发兜底（`MAX_CONCURRENCY`），后者为工程保护、正常用户无感。
7. **上游 spend cap**：费用上限在上游 LLM 服务商控制台（Billing → Spend limits）配置，不在本函数内做产品级限流；`LLM_API_KEY` 只存 Edge Function Secrets，代码经 `Deno.env.get('LLM_API_KEY')` 读取，绝不进前端。
