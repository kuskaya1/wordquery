-- =============================================================================
-- 0001_init.sql —— 单词查询应用初始 schema（Supabase / PostgreSQL 16+）
--
-- 设计要点：
--   1. 六张表：words / profiles / search_history / ai_conversations /
--      user_unlock / unlock_events
--   2. 全部启用 RLS；匿名只读词库，用户数据按 auth.uid() 隔离
--   3. 解锁计数通过 SECURITY DEFINER 函数原子完成，客户端无法绕过
--   4. 本迁移一次性执行，由 Supabase 迁移执行器（postgres 角色）运行
--
-- 执行方式（Supabase CLI）：
--   supabase db push            # 远程
--   supabase db reset           # 本地
-- 或在 Dashboard SQL Editor 以 postgres 身份整体运行。
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. words —— 只读词库（770,611 条，由 seed/import_words.sql 导入）
-- -----------------------------------------------------------------------------
create table if not exists public.words (
  id            bigint generated always as identity primary key,
  word          text        not null,
  phonetic      text,
  meaning       text,
  definition_en text,
  collins       smallint,
  oxford        smallint,
  tag           text,
  bnc           integer,
  frq           integer,
  exchange      text,
  created_at    timestamptz not null default now()
);

-- 大小写不敏感唯一：实测 ecdict.csv 的 770,611 条 lower(word) 无重复。
-- 建索引放在导入之后更快；此处先建，导入脚本用 IF NOT EXISTS 复用。
create unique index if not exists words_word_lower_key
  on public.words (lower(word));

comment on table public.words is
  'ECDICT 词库；对外只读。字段映射 translation->meaning, definition->definition_en。';

-- -----------------------------------------------------------------------------
-- 2. profiles —— 用户资料（与 auth.users 一对一）
-- -----------------------------------------------------------------------------
create table if not exists public.profiles (
  id           uuid        primary key
                           references auth.users (id) on delete cascade,
  display_name text,
  avatar_url   text,
  created_at   timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- 3. search_history —— 查询历史（软删除）
-- -----------------------------------------------------------------------------
create table if not exists public.search_history (
  id         uuid        primary key,             -- 客户端生成（crypto.randomUUID）
  user_id    uuid        not null
                         references auth.users (id) on delete cascade,
  word       text        not null,
  queried_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted    boolean     not null default false,
  deleted_at timestamptz
);

create index if not exists search_history_user_queried_idx
  on public.search_history (user_id, queried_at desc);

-- -----------------------------------------------------------------------------
-- 4. ai_conversations —— AI 问答记录（仅本人可见，无 UPDATE/DELETE 策略）
-- -----------------------------------------------------------------------------
create table if not exists public.ai_conversations (
  id         uuid        primary key default gen_random_uuid(),  -- 服务端/客户端均可省略
  user_id    uuid        not null
                         references auth.users (id) on delete cascade,
  question   text        not null,
  answer     text        not null,
  created_at timestamptz not null default now()
);

create index if not exists ai_conversations_user_created_idx
  on public.ai_conversations (user_id, created_at desc, id desc);

-- -----------------------------------------------------------------------------
-- 5. user_unlock —— 解锁状态（每行至多一条，click_count 原子累加）
-- -----------------------------------------------------------------------------
create table if not exists public.user_unlock (
  user_id     uuid        primary key
                          references auth.users (id) on delete cascade,
  click_count integer     not null default 0,
  unlocked    boolean     not null default false,
  updated_at  timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- 6. unlock_events —— 点击事件去重表（event_id 幂等键）
--    user_unlock / unlock_events 无写策略：唯一写入口是下方的 SECURITY DEFINER 函数。
-- -----------------------------------------------------------------------------
create table if not exists public.unlock_events (
  event_id   uuid        primary key,             -- 客户端生成（crypto.randomUUID）
  user_id    uuid        not null
                         references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

-- =============================================================================
-- RLS —— 全部表启用
-- =============================================================================
alter table public.words             enable row level security;
alter table public.profiles          enable row level security;
alter table public.search_history    enable row level security;
alter table public.ai_conversations  enable row level security;
alter table public.user_unlock       enable row level security;
alter table public.unlock_events     enable row level security;

-- 幂等：Postgres 的 CREATE POLICY 不支持 IF NOT EXISTS，重跑前先删除同名策略。
drop policy if exists words_select_all               on public.words;
drop policy if exists profiles_select_own            on public.profiles;
drop policy if exists profiles_update_own            on public.profiles;
drop policy if exists search_history_select_own      on public.search_history;
drop policy if exists search_history_insert_own      on public.search_history;
drop policy if exists search_history_update_own      on public.search_history;
drop policy if exists search_history_delete_own      on public.search_history;
drop policy if exists ai_conversations_select_own    on public.ai_conversations;
drop policy if exists ai_conversations_insert_own    on public.ai_conversations;
drop policy if exists user_unlock_select_own         on public.user_unlock;
drop policy if exists unlock_events_select_own       on public.unlock_events;

-- words：anon 与 authenticated 均可读，无写策略
create policy words_select_all on public.words
  for select to anon, authenticated
  using (true);

-- profiles：本人可读、可改（不允许删除，删除走 auth.users 级联）
create policy profiles_select_own on public.profiles
  for select to authenticated
  using (auth.uid() = id);

create policy profiles_update_own on public.profiles
  for update to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

-- search_history：本人 CRUD（软删除通过 UPDATE deleted 完成，DELETE 策略亦开放）
create policy search_history_select_own on public.search_history
  for select to authenticated
  using (auth.uid() = user_id);

create policy search_history_insert_own on public.search_history
  for insert to authenticated
  with check (auth.uid() = user_id);

create policy search_history_update_own on public.search_history
  for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy search_history_delete_own on public.search_history
  for delete to authenticated
  using (auth.uid() = user_id);

-- ai_conversations：仅本人 SELECT / INSERT，刻意不提供 UPDATE / DELETE
create policy ai_conversations_select_own on public.ai_conversations
  for select to authenticated
  using (auth.uid() = user_id);

create policy ai_conversations_insert_own on public.ai_conversations
  for insert to authenticated
  with check (auth.uid() = user_id);

-- user_unlock / unlock_events：仅本人 SELECT，无 INSERT/UPDATE/DELETE 策略
create policy user_unlock_select_own on public.user_unlock
  for select to authenticated
  using (auth.uid() = user_id);

create policy unlock_events_select_own on public.unlock_events
  for select to authenticated
  using (auth.uid() = user_id);

-- =============================================================================
-- 函数：register_present_click —— 解锁点击原子计数（幂等）
--
-- 返回 jsonb：{ "click_count": int, "unlocked": bool, "inserted": bool }
--   inserted = false 表示 event_id 重复（重试/双发），click_count 不累加。
-- 计数抵达 10 时 unlocked 永久置 true。
-- SECURITY DEFINER 以迁移执行者（postgres）身份运行，绕过上述两表的 RLS 写限制。
-- =============================================================================
create or replace function public.register_present_click(p_event_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid      uuid    := auth.uid();
  v_inserted boolean := false;
  v_click    integer := 0;
  v_unlocked boolean := false;
begin
  -- 只允许登录用户；未登录直接拒绝（不返回可猜测的状态）
  if v_uid is null then
    raise exception 'register_present_click: authentication required';
  end if;

  -- 幂等键：event_id 冲突则 do nothing，FOUND 反映是否真正插入
  insert into public.unlock_events (event_id, user_id)
  values (p_event_id, v_uid)
  on conflict (event_id) do nothing;

  v_inserted := found;

  if v_inserted then
    -- 原子 upsert：click_count = 旧值 + 1；别名 u 限定列引用的是现有行（旧值）
    insert into public.user_unlock as u (user_id, click_count, unlocked, updated_at)
    values (v_uid, 1, false, now())
    on conflict (user_id) do update
      set click_count = u.click_count + 1,
          unlocked    = (u.click_count + 1) >= 10,
          updated_at  = now()
    returning click_count, unlocked into v_click, v_unlocked;
  else
    -- 重复 event_id：仅回读当前状态，绝不累加
    select coalesce(click_count, 0), coalesce(unlocked, false)
      into v_click, v_unlocked
      from public.user_unlock
     where user_id = v_uid;

    v_click    := coalesce(v_click, 0);
    v_unlocked := coalesce(v_unlocked, false);
  end if;

  return jsonb_build_object(
    'click_count', v_click,
    'unlocked',    v_unlocked,
    'inserted',    v_inserted
  );
end;
$$;

revoke all on function public.register_present_click(uuid) from public, anon;
grant execute on function public.register_present_click(uuid) to authenticated;

-- =============================================================================
-- 函数：is_unlocked —— 当前用户是否已解锁
-- 返回 coalesce(unlocked, false)：无记录视为未解锁。
-- =============================================================================
create or replace function public.is_unlocked()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select unlocked from public.user_unlock where user_id = auth.uid()),
    false
  );
$$;

revoke all on function public.is_unlocked() from public, anon;
grant execute on function public.is_unlocked() to authenticated;

-- =============================================================================
-- profiles 自动建行触发器 —— auth.users 新增用户时同步插入资料
-- display_name / avatar_url 取自 raw_user_meta_data，缺省为 NULL。
-- =============================================================================
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, display_name, avatar_url)
  values (
    new.id,
    new.raw_user_meta_data ->> 'display_name',
    new.raw_user_meta_data ->> 'avatar_url'
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

revoke all on function public.handle_new_user() from public, anon;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- =============================================================================
-- service_role 写路径说明（Edge Function）
--
-- ai_conversations 仅对 authenticated 开放本人 SELECT / INSERT，不开放 UPDATE /
-- DELETE。AI 问答的落库推荐由 Edge Function 使用 service_role 密钥完成：
--   1. 先校验调用方 JWT（验签通过），从 payload 取 sub 作为 user_id；
--   2. 以该 sub 写入 question / answer；service_role 绕过 RLS；
--   3. 严禁信任客户端自报的 user_id（务必以验签 sub 为准）。
-- 同理，任何需要服务端特权写的场景都走 Edge Function + service_role，
-- 不要把 service_role 密钥下发到浏览器。
-- =============================================================================

commit;
