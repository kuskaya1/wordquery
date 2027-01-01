# 单词查询（WordQuery）

一个纯静态的英汉单词查询网页：前端为 Vue 3 + Vite + TypeScript，词库以 gzip 分片形式随仓库静态托管、查词完全不依赖后端；仅 AI 问答、登录与云端同步使用 Supabase，AI 问答由 Supabase Edge Function 代理，最终通过 GitHub Actions 部署到 GitHub Pages。

前端只持有公开的 Supabase anon / publishable key，所有用户数据通过行级安全策略（RLS）隔离；任何密钥都不进入浏览器产物。

## 功能清单

- **登录**：仅在使用 AI 问答与云端同步时需要；Supabase Auth 邮箱密码（支持 Google OAuth 时按配置显示），会话由 `@supabase/supabase-js` 托管。首页查词与搜索历史无需登录。
- **查词**：从仓库内 `public/dict/` 的 ECDICT 静态分片（约 77 万条，按首字母分 27 片 gzip 压缩）按需加载，精确匹配优先、其次前缀匹配；内存 LRU + IndexedDB 缓存，完全不调用 Supabase。
- **搜索记录**：未登录时写入本地 IndexedDB 草稿；登录后支持手动批量上传 / 下载云端，采用客户端 UUID 主键 + `updated_at` 的 LWW 增量合并，幂等去重。
- **AI 解锁闸门**：服务端仍要求累计 10 次「我的呈现」解锁，计数由 RPC `register_present_click` 按 `event_id` 去重后原子累加，前端不显示任何次数或进度数字。解锁后不再设置产品级调用次数 / 限流，仅保留超时、token 上限与上游 spend cap 等工程兜底。
- **AI 问答**：登录且解锁后调用 Edge Function `ai-chat`，服务端校验用户 JWT 与解锁状态，读取最近若干轮对话拼接上下文后转发大模型；对话历史以游标分页方式加载。

## 单文件离线版（仓库根目录产物）

除 Vue 版外，仓库根目录另有三份**可直接打开/下载的单文件页面**（无需构建，CI 直接发布到 Pages），版本号统一由 `scripts/version.mjs` 注入：

| 文件 | 生成命令 | 说明 |
| --- | --- | --- |
| `index.html` | `node scripts/build-standalone.mjs` | 3 万高频词离线查词（零网络请求）；`#/translate` 为离线词典+句式中英互译 |
| `wordquery-full.html` | `node scripts/build-full.mjs` | 77 万词全量版（约 34.6MB，核心索引先行、扩展字段按需分块解码） |
| `translate.html` | `node scripts/build-translate.mjs` | 神经网络中英互译：`@huggingface/transformers@3.8.1` + `Xenova/opus-mt-{zh-en,en-zh}`（q8）；JS 与 WASM 运行库内嵌在页面里作 CDN 回退，模型首次联网下载后由浏览器 Cache Storage 缓存（约 120MB/方向）；同一时间只保留一个方向的模型占用内存，切换方向自动释放（磁盘缓存保留） |

`translate.html` 的内嵌回退资源放在 `scripts/vendor/`，来源、体积与刷新步骤见 `scripts/vendor/README.md`。

> 首次使用 `translate.html` 需联网下载模型：优先 `huggingface.co`，不可用时自动切 `hf-mirror.com`；两个方向各自懒加载，但**同一时间只让一个方向的模型常驻内存**——切换方向会自动释放另一个方向（`pipe.dispose()`），已下载的模型缓存保留在本机，切回时直接命中缓存、无需重新下载。小内存设备（`navigator.deviceMemory <= 2`）会在模型面板给出改道离线词典翻译的提示。v3.2.2 起加载与推理迁入 Web Worker（不冻结界面），分阶段展示进度与已用时、下载停顿 30 秒自动重试、加载中可取消；低内存设备首次点击翻译先弹确认再加载，Worker 不可用时自动回退主线程路径。除此之外 `index.html` / `wordquery-full.html` 仍保持零自动网络请求。

## 技术栈

| 层 | 选型 |
| --- | --- |
| 前端 | Vue 3 + Vite + TypeScript + vue-router（hash 模式） |
| 后端即服务 | Supabase（Postgres / Auth / RLS / RPC / Edge Functions） |
| 词库 | ECDICT `ecdict.csv`，由 `scripts/build-dict.mjs` 预处理为 `public/dict/` 静态 gzip 分片 |
| 部署 | GitHub Actions → GitHub Pages（静态托管，无服务端） |

> 采用 hash 路由，刷新子路径不会在 GitHub Pages 上产生 404；构建使用相对资源路径（`--base=./`），兼容 `https://<用户名>.github.io/<仓库名>/` 子路径访问。

## 目录结构

```
.
├── .github/
│   └── workflows/
│       └── deploy.yml              # 推送 main 自动构建并部署到 GitHub Pages
├── .env.example                    # 前端环境变量示例（仅公开变量）
├── README.md                       # 本文档
├── index.html                      # Vite 入口
├── package.json / package-lock.json
├── vite.config.ts / tsconfig*.json
├── scripts/
│   └── build-dict.mjs              # ECDICT CSV → public/dict/ 分片静态词库转换脚本
├── public/dict/                    # 27 个 gzip 分片 + manifest.json（Vite 原样复制到 dist/）
├── src/                            # Vue 3 前端源码（路由、页面、组件、静态词库与 Supabase 客户端等）
├── supabase/
│   ├── migrations/
│   │   └── 0001_init.sql           # 表结构 + RLS + RPC 函数
│   ├── seed/
│   │   └── README.md               # 词库 ecdict.csv 导入流程（psql \copy）
│   └── functions/
│       └── ai-chat/
│           ├── index.ts            # Edge Function 源码
│           └── README.md           # Edge Function 部署与密钥配置说明
└── dist/                           # 构建产物（由 CI 生成，不提交仓库）
```

> 各模块内部以对应目录下的 README / 注释为准；本文给出全局串联步骤。

## 本地开发

### 前置条件

- Node.js 20（与 CI 保持一致）
- npm 10+
- 一个 Supabase 项目（见下一节）

### 步骤

1. 安装依赖（使用 lockfile，保证与 CI 一致）：

   ```bash
   npm ci
   ```

2. 配置环境变量：

   ```bash
   cp .env.example .env.local
   ```

   编辑 `.env.local`，填入 `VITE_SUPABASE_URL` 与 `VITE_SUPABASE_ANON_KEY`（取自 Supabase 项目后台，见下节）。`.env.local` 必须被 `.gitignore` 忽略。

3. 启动开发服务器：

   ```bash
   npm run dev
   ```

4. 构建产物（部署前本地自检）：

   ```bash
   npm run build
   # 产物位于 dist/
   ```

## Supabase 初始化

1. 在 [Supabase Dashboard](https://supabase.com/dashboard) 新建项目，记录：
   - **Project URL** → 填入 `VITE_SUPABASE_URL`
   - **anon / publishable key** → 填入 `VITE_SUPABASE_ANON_KEY`
   - 数据库连接信息（Connection string，见词库导入）

2. 在 Supabase 控制台 **SQL Editor** 中执行迁移脚本：

   ```
   supabase/migrations/0001_init.sql
   ```

   该脚本创建 `words` / `profiles` / `search_history` / `ai_conversations` / `user_unlock` / `unlock_events` 等表，开启 RLS，并建立解锁计数 RPC 与解锁状态函数。

3. 开启 Auth 登录方式：**Authentication → Providers** 启用 Email（OTP），可选启用 Google（需配置 OAuth 凭据与回调地址）。

4. 在 **Authentication → URL Configuration** 中把站点地址与重定向地址配置为本地开发地址及线上 GitHub Pages 地址。

## 词库静态分片生成

前端查词**不读 Supabase `words` 表**，而是读取仓库内 `public/dict/` 的静态分片。数据源为 ECDICT `ecdict.csv`（约 63MB、770,611 条）。

更新词库只需重跑转换脚本（默认读取 `C:/Users/吴永辉/Downloads/ecdict.csv`，也可传入自定义路径）：

```bash
node scripts/build-dict.mjs [csv 路径]
```

脚本会重建 `public/dict/`：

- 按 `word` 首字符小写 a–z 分成 26 片，标点/数字/非拉丁首字母归入 `_other`，共 27 片；每片为 gzip 压缩的紧凑 JSON 元组数组（`<key>.json.gz`），另产出 `manifest.json` 记录版本与分片映射。
- 字段映射与 `supabase/seed/import_words.sql` 一致：`translation -> meaning`、`definition -> definition_en`，丢弃 `pos/detail/audio`，字面 `\n` 还原为真实换行，空串转 `null`，`id` 为 CSV 行序号、`created_at` 为 `null`。
- 当前全量产物约 24.7MB（单分片最大约 2.5MB），`npm run build` 后原样进入 `dist/dict/`。
- 前端 `src/lib/wordApi.ts` 按查询词首字母只取对应分片，经 `DecompressionStream('gzip')` 解压，先查精确匹配 Map、再对有序小写词数组二分做前缀匹配；分片压缩字节缓存在 IndexedDB（按 manifest 版本号失效），解析结果在内存中保留最近 4 片。

> Supabase 的 `words` 表与 `supabase/seed/import_words.sql` 仅作为历史服务端数据保留，前端查词路径已完全不依赖它。

## Edge Function 部署

AI 问答由 Edge Function `ai-chat` 提供，完整说明见 **`supabase/functions/ai-chat/README.md`**，概要如下：

1. 在项目根目录执行：

   ```bash
   supabase functions deploy ai-chat
   ```

2. 在 **Dashboard → Project Settings → Edge Functions → Secrets** 配置所需密钥，或用 CLI：

   ```bash
   supabase secrets set LLM_API_KEY=xxxx SUPABASE_SERVICE_ROLE_KEY=xxxx
   ```

   - `LLM_API_KEY`：大模型密钥（可选 `LLM_BASE_URL` / `LLM_MODEL` 指定服务商与模型）。
   - `SUPABASE_SERVICE_ROLE_KEY`：Edge Function 写入 `ai_conversations` 所必需，仅在服务端使用。

   密钥只存在于服务端，Edge Function 通过 `Deno.env.get(...)` 读取；解锁校验仍用用户 JWT 调 `is_unlocked()`，不使用 service_role，避免越权。

3. 在模型服务商后台设置 **spend cap / 预算上限**，并在函数调用侧保留超时与 token 上限，防止费用失控。

4. Edge Function 每次调用前用用户 JWT 校验登录态与解锁状态（`is_unlocked()`），未解锁返回 403，不触达大模型。

## GitHub Pages 部署配置

### 一次性配置

1. 仓库 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**。
2. 仓库 **Settings → Secrets and variables → Actions → Variables** 新建两个变量（注意是 Variables，不是 Secrets）：
   - `VITE_SUPABASE_URL` = Supabase 项目 URL
   - `VITE_SUPABASE_ANON_KEY` = Supabase anon / publishable key

   这两个值会进入前端产物，本质公开，因此用 Variables 即可；**绝不要把 service_role key 或 LLM API Key 配到这里**。

   可选变量 `VITE_SUPABASE_GOOGLE_ENABLED`：设为 `true` 时显示 Google OAuth 登录按钮；不配置则按钮隐藏，不影响邮箱 OTP 主流程。本地开发若需开启，在 `.env.local` 中自行添加该行即可（`.env.example` 保持只列两个必需变量）。

### 触发与验证

- 推送到 `main` 分支（或在 Actions 页面手动触发 `workflow_dispatch`）即触发 `.github/workflows/deploy.yml`。
- 流程：checkout → setup-node 20 → `npm ci` → `npm run build -- --base=./` → `upload-pages-artifact` → `deploy-pages`。
- 部署完成后，Actions 的 `Deploy` 步骤会输出页面 URL；也可在 **Settings → Pages** 查看。
- `concurrency` 设置为 `group: pages` 且 `cancel-in-progress: false`，多个推送会排队，不会并发部署互相覆盖。

## 安全红线

- 前端只持有 **anon / publishable key**；`service_role` key、LLM API Key、数据库密码绝不写入前端或 `.env`，只存于 Supabase Edge Function Secrets。
- 所有用户表开启 **RLS**，以 `auth.uid()` 隔离；`words` 表只读开放。
- 解锁计数以服务端为准：`register_present_click` 为 `SECURITY DEFINER` RPC，仅授予 `authenticated` EXECUTE，按 `event_id` 去重；前端两表仅 SELECT 无写权限。
- Edge Function 验 JWT 且用户 ID 取自 `sub`；解锁状态用**用户 JWT** 调 `is_unlocked()` 校验，不用 service_role，避免越权。
- 提交前确认 `.env.local` 已被 `.gitignore` 忽略；CI 中环境变量只由仓库 Variables 注入。
- 保留提示注入防护、超时 / token 上限与上游 spend cap；不向前端暴露剩余次数或额度。

## 已知边界

- **无服务端**：GitHub Pages 仅托管静态文件，所有后端能力依赖 Supabase；浏览器端无 Node 运行时。
- **浏览器解压**：静态词库需要 `DecompressionStream('gzip')`（Chrome/Edge 80+、Firefox 113+、Safari 16.4+）；更旧的浏览器会提示升级。首次查询某个首字母需下载约 0.1–2.5MB 分片，之后命中 IndexedDB 缓存。
- **免费层额度**：Supabase 免费层数据库约 500MB，Edge Function 调用与 Auth 活跃用户有月度上限，超量需升级套餐；免费层无 SLA 与自动备份承诺，请以官网当前说明为准。
- **国内访问**：Supabase 与 GitHub Pages 在国内访问速度不稳定，可能较慢或受限。
- **费用风险**：解锁后无产品级调用限制，AI 费用主要靠上游 spend cap 与工程兜底控制，仍需监控异常流量。
- **ECDICT 授权与署名**：ECDICT 数据采用 **MIT License**（Copyright © 2017 Lin Wei / skywind3000），使用与再分发须保留原版权与许可声明；部分衍生文件（如 `lemma.en.txt`）可能附带「仅供研究/教育」等额外限制，请按上游仓库条款核实后再使用，并在项目中给出署名。
