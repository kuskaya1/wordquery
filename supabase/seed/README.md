# 词库导入说明（ECDICT → Supabase）

将本地 `ecdict.csv`（770,611 条）导入 `public.words`。脚本：`import_words.sql`。

## 前置条件

1. 已执行 `supabase/migrations/0001_init.sql`（`public.words` 表存在）。
2. 本机安装 `psql`（PostgreSQL 客户端，16+）。
3. 已安装 **直连连接串**（direct connection，端口 5432），不要用 pooler 地址：
   staging 导入、校验、建索引在同一会话完成，直连更稳，避免连接池事务边界问题。
4. CSV 位于 `C:\Users\吴永辉\Downloads\ecdict.csv`（路径不同请改 `import_words.sql` 第 2 步的 `\copy` 行）。

## 运行步骤

### 1. 把连接串放进环境变量（关键：不要硬编码、不要留在命令行历史）

连接串从 Supabase Dashboard → Project Settings → Database → Connection string（Direct，端口 5432）取得，
存入本地环境变量或密钥管理器，脚本本身不含任何密码：

```bash
# DIRECT_URL 由你本地 shell/密钥管理器预先设置，本仓库不保存该值
: "${DIRECT_URL:?请先设置 DIRECT_URL 环境变量（direct 5432 连接串）}"
```

> 也可以把 `DIRECT_URL` 写进本地 `.env.local`（务必已在 `.gitignore` 中），
> 再用 `export DIRECT_URL="$(grep '^DIRECT_URL=' .env.local | cut -d= -f2-)"` 读取，
> 避免密码出现在终端历史里。

### 2. 执行导入

```bash
psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -f supabase/seed/import_words.sql
```

脚本会依次完成：

1. 建 staging 表（13 个 text 列）；
2. `\copy` 从本地读取 CSV（`format csv, header true, null ''`）；
3. 校验：行数 = 770611、word 非空、`count(distinct lower(word))` = 770611、数字列可转换；
4. 字段转换后 `INSERT` 进 `words`（`translation→meaning`、`definition→definition_en`，丢弃 `pos/detail/audio`；
   字面 `\n` 还原成真实换行；空串转 NULL）；
5. 事后校验基线数字；
6. 建 `lower(word)` 唯一索引；
7. 删 staging 并 `VACUUM ANALYZE`。

任一步失败即整体中止（脚本开头 `\set ON_ERROR_STOP on`）。修复后可安全重跑——脚本开头会 `DROP` staging、导入前会 `TRUNCATE words`。

## 校验基线数字

导入成功后第 5 步会断言以下数字（与定稿基线一致）：

| 指标 | 期望值 |
|---|---|
| `total`（words 总行数） | 770,611 |
| `meaning` 非空 | 770,238 |
| `phonetic` 非空 | 218,065 |
| `definition_en` 非空 | 160,884 |
| `tag` 非空 | 14,942 |

额外校验：`word` 无空值、`lower(word)` 无重复（大小写冲突实测为 0）、`collins/oxford/bnc/frq` 均可通过数字转换。

## 额度评估

- 原始 CSV 约 63 MB；导入 Postgres 后（含 `lower(word)` 唯一索引与行开销），**稳态约 115–140 MB**。
- Supabase 免费层数据库额度 **500 MB**，导入后仍余约 360–385 MB，满足查询历史、AI 问答等业务数据增长。
- 导入过程中 staging 表临时占用约数十 MB，脚本结束已 `DROP`，不计入稳态。
- 建议：词库为只读静态数据，不进行 UPDATE；`words` 仅对 anon/authenticated 开放 SELECT（见 0001_init.sql），不产生额外存储写放大。

## 常见问题

- **`\copy: command not found`** —— 用 `psql` 执行，不要用 Dashboard SQL Editor（编辑器不支持 `\copy` 客户端元命令）。
- **连接超时 / 中途断开** —— 确认用的是直连 5432 而非 pooler；大文件导入可增大客户端 `statement_timeout` 后再试。
- **基线数字不符** —— 确认 CSV 是约定的 770,611 行版本；若数据源版本不同，核对后调整脚本第 5 步的期望值。
- **唯一索引冲突** —— 说明 `lower(word)` 出现重复，正常数据集不会发生；先修正 staging 数据再导入。
