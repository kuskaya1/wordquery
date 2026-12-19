-- =============================================================================
-- import_words.sql —— 将 ECDICT 词库导入 public.words
--
-- 数据源：C:\Users\吴永辉\Downloads\ecdict.csv
--   63 MB / 770,611 行 / 13 列 / 无 BOM / word 无重复
--   列：word,phonetic,definition,translation,pos,collins,oxford,
--       tag,bnc,frq,exchange,detail,audio
--   字段内 `\n` 是字面两字符（反斜杠 + n）；含逗号的字段被引号包裹。
--
-- 字段映射：translation -> meaning，definition -> definition_en，
--           pos / detail / audio 丢弃；其余同名。
--
-- 运行方式（连接串来自环境变量，禁止把密码写进脚本或命令行历史）：
--   : "${DIRECT_URL:?请先设置 DIRECT_URL 环境变量（direct 5432 连接串）}"
--   psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -f supabase/seed/import_words.sql
--
-- 注意：
--   * \copy 是 psql 客户端元命令，从「运行 psql 的机器」本地读取 CSV；
--     请用直连 5432 的 DIRECT_URL，不要用 pooler（事务会话连续性更稳）。
--   * 需要在已执行 0001_init.sql 的库上运行（public.words 须存在）。
--   * 会先 DROP 同名 staging 表，可在失败后安全重跑。
-- =============================================================================

\set ON_ERROR_STOP on

-- -----------------------------------------------------------------------------
-- 1) staging：13 个 text 列，列顺序与 CSV 表头严格一致
-- -----------------------------------------------------------------------------
drop table if exists public._staging_ecdict;

create table public._staging_ecdict (
  word        text,
  phonetic    text,
  definition  text,
  translation text,
  pos         text,
  collins     text,
  oxford      text,
  tag         text,
  bnc         text,
  frq         text,
  exchange    text,
  detail      text,
  audio       text
);

-- -----------------------------------------------------------------------------
-- 2) 导入：CSV 解析（引号包裹逗号、header 跳过、空串按 NULL 处理）
--    文件路径为数据位置而非凭据；如需换路径，改这里即可。
-- -----------------------------------------------------------------------------
\copy public._staging_ecdict from 'C:\Users\吴永辉\Downloads\ecdict.csv' with (format csv, header true, null '')

-- -----------------------------------------------------------------------------
-- 3) 校验基线：行数 / word 非空 / lower(word) 唯一 / 数字列可转换
--    任一不满足即中止（ON_ERROR_STOP + raise exception）。
-- -----------------------------------------------------------------------------
do $$
declare
  v_total       bigint;
  v_word_empty  bigint;
  v_distinct    bigint;
  v_bad_numeric bigint;
begin
  select count(*) into v_total from public._staging_ecdict;
  if v_total <> 770611 then
    raise exception 'staging 行数不符：期望 770611，实际 %', v_total;
  end if;

  select count(*) into v_word_empty
    from public._staging_ecdict
   where word is null or word = '';
  if v_word_empty <> 0 then
    raise exception 'word 非空校验失败：发现 % 行空值', v_word_empty;
  end if;

  select count(distinct lower(word)) into v_distinct from public._staging_ecdict;
  if v_distinct <> 770611 then
    raise exception 'lower(word) 唯一性校验失败：distinct=%，total=%', v_distinct, v_total;
  end if;

  -- 数字列若含非数字内容会在后续 cast 处失败，提前定位
  select count(*) into v_bad_numeric
    from public._staging_ecdict
   where (collins is not null and collins !~ '^[0-9]+$')
      or (oxford  is not null and oxford  !~ '^[0-9]+$')
      or (bnc     is not null and bnc     !~ '^[0-9]+$')
      or (frq     is not null and frq     !~ '^[0-9]+$');
  if v_bad_numeric <> 0 then
    raise exception '数字列含非数字值：% 行（collins/oxford/bnc/frq）', v_bad_numeric;
  end if;

  raise notice 'staging 校验通过：total=%，空 word=0，distinct lower(word)=%', v_total, v_distinct;
end;
$$;

-- -----------------------------------------------------------------------------
-- 4) 转换入 words：
--    * nullif(x,'') 兼容 COPY NULL '' 与引号空串两种空值形态
--    * replace(E'\\n', E'\n') 把字面两字符 \n 还原为真实换行
--    * 数字列 cast 为 smallint / integer
--    * 先清空 words 保证可重跑（identity 序列不重置，无碍）
-- -----------------------------------------------------------------------------
truncate table public.words restart identity;

insert into public.words
  (word, phonetic, meaning, definition_en, collins, oxford, tag, bnc, frq, exchange)
select
  word,
  nullif(phonetic, ''),
  nullif(replace(translation, E'\\n', E'\n'), ''),
  nullif(replace(definition,  E'\\n', E'\n'), ''),
  nullif(collins, '')::smallint,
  nullif(oxford,  '')::smallint,
  nullif(tag, ''),
  nullif(bnc, '')::integer,
  nullif(frq, '')::integer,
  nullif(replace(exchange, E'\\n', E'\n'), '')
from public._staging_ecdict;

-- -----------------------------------------------------------------------------
-- 5) 事后校验：与任务基线对齐（应全部一致）
--    若数据源版本与实测文件不同导致字段级数字不符，核对 CSV 后调整下方期望值；
--    total 必须精确为 770611，否则说明文件不是约定版本。
-- -----------------------------------------------------------------------------
do $$
declare
  v_total      bigint;
  v_meaning    bigint;
  v_phonetic   bigint;
  v_definition bigint;
  v_tag        bigint;
begin
  select
    count(*),
    count(meaning) filter (where meaning <> ''),
    count(phonetic) filter (where phonetic <> ''),
    count(definition_en) filter (where definition_en <> ''),
    count(tag) filter (where tag <> '')
    into v_total, v_meaning, v_phonetic, v_definition, v_tag
    from public.words;

  if v_total <> 770611 or v_meaning <> 770238
     or v_phonetic <> 218065 or v_definition <> 160884 or v_tag <> 14942 then
    raise exception
      '导入后基线不符：total=% meaning=% phonetic=% definition_en=% tag=%（期望 770611/770238/218065/160884/14942）',
      v_total, v_meaning, v_phonetic, v_definition, v_tag;
  end if;

  raise notice
    '导入完成：total=% meaning=% phonetic=% definition_en=% tag=%',
    v_total, v_meaning, v_phonetic, v_definition, v_tag;
end;
$$;

-- -----------------------------------------------------------------------------
-- 6) 建大小写不敏感唯一索引（导入后建更快；IF NOT EXISTS 复用迁移中已建的索引）
-- -----------------------------------------------------------------------------
create unique index if not exists words_word_lower_key
  on public.words (lower(word));

-- -----------------------------------------------------------------------------
-- 7) 清理 staging 并更新统计信息
-- -----------------------------------------------------------------------------
drop table if exists public._staging_ecdict;

vacuum analyze public.words;
