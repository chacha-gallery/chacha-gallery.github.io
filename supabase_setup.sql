-- ============================================================================
-- 茶稿图鉴 · Supabase 免费版云端暗号同步建表脚本
-- 使用方法：打开 Supabase 控制台 → 左侧 SQL Editor → New query → 粘贴全部内容 → 点击 Run
-- 可安全重复执行（幂等）
-- ============================================================================

-- 1. 进度表（只存前端 SHA-256 后的暗号哈希 + 压缩后的 v2:... 进度码，不存明文暗号）
create table if not exists public.checklist_progress (
  code_hash text primary key
    check (code_hash ~ '^[0-9a-f]{64}$'),
  state_code text not null
    check (length(state_code) <= 2048 and state_code ~ '^v2:[A-Za-z0-9_-]*$'),
  prev_state_code text not null default ''
    check (length(prev_state_code) <= 2048),
  marked_count integer not null default 0
    check (marked_count >= 0 and marked_count <= 2000),
  owned_count integer not null default 0
    check (owned_count >= 0 and owned_count <= 2000),
  client_rev bigint not null default 1
    check (client_rev >= 1),
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

-- 2. 定时保活心跳表（永远只有 id = 1 一行，防止 Supabase 免费版 7 天无访问自动休眠）
create table if not exists public.keepalive_ping (
  id integer primary key check (id = 1),
  pinged_at timestamptz not null default now()
);

-- 3. 锁死表级直接读写权限（外部拿着公开 Key 也无法扫描全表、偷看他人进度或删库）
alter table public.checklist_progress enable row level security;
alter table public.keepalive_ping enable row level security;

revoke all on table public.checklist_progress from anon, authenticated, public;
revoke all on table public.keepalive_ping from anon, authenticated, public;

-- 4. 受限 RPC ①：按精确暗号哈希读取单条进度
create or replace function public.sync_load(p_code_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.checklist_progress%rowtype;
begin
  if p_code_hash is null or p_code_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_hash' using errcode = '22023';
  end if;

  select * into v_row
    from public.checklist_progress
   where code_hash = p_code_hash;

  if not found then
    return jsonb_build_object('found', false);
  end if;

  return jsonb_build_object(
    'found', true,
    'state_code', v_row.state_code,
    'marked_count', v_row.marked_count,
    'owned_count', v_row.owned_count,
    'rev', v_row.client_rev,
    'updated_at', v_row.updated_at
  );
end;
$$;

-- 5. 受限 RPC ②：按精确暗号哈希保存单条进度（带防撞车 & 并发版本校验）
--    p_expected_rev = 0     : 新建暗号绑定（如云端已存在则拒绝覆盖并返回云端摘要）
--    p_expected_rev > 0     : 常规增量自动同步（带乐观锁，防多设备同时编辑互相覆盖）
--    p_expected_rev is null : 用户明确选择「用本机覆盖云端」
create or replace function public.sync_save(
  p_code_hash text,
  p_state_code text,
  p_marked_count integer default 0,
  p_owned_count integer default 0,
  p_expected_rev bigint default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rev bigint;
  v_updated timestamptz;
  v_existing public.checklist_progress%rowtype;
begin
  if p_code_hash is null or p_code_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_hash' using errcode = '22023';
  end if;

  if p_state_code is null or length(p_state_code) > 2048 or p_state_code !~ '^v2:[A-Za-z0-9_-]*$' then
    raise exception 'invalid_state_code' using errcode = '22023';
  end if;

  if p_marked_count is null or p_marked_count < 0 or p_marked_count > 2000
     or p_owned_count is null or p_owned_count < 0 or p_owned_count > 2000 then
    raise exception 'invalid_counts' using errcode = '22023';
  end if;

  -- 模式 A：首次绑定新暗号，绝不覆盖已有记录
  if p_expected_rev = 0 then
    insert into public.checklist_progress (code_hash, state_code, marked_count, owned_count, client_rev)
    values (p_code_hash, p_state_code, p_marked_count, p_owned_count, 1)
    on conflict (code_hash) do nothing
    returning client_rev, updated_at into v_rev, v_updated;

    if found then
      return jsonb_build_object('ok', true, 'conflict', false, 'rev', v_rev, 'updated_at', v_updated);
    end if;

    select * into v_existing
      from public.checklist_progress
     where code_hash = p_code_hash;

    return jsonb_build_object(
      'ok', false,
      'conflict', true,
      'existing', jsonb_build_object(
        'state_code', v_existing.state_code,
        'marked_count', v_existing.marked_count,
        'owned_count', v_existing.owned_count,
        'rev', v_existing.client_rev,
        'updated_at', v_existing.updated_at
      )
    );
  end if;

  -- 模式 B：常规自动保存（带乐观锁版本号检查）
  if p_expected_rev is not null and p_expected_rev > 0 then
    update public.checklist_progress
       set prev_state_code = case
             when state_code <> p_state_code then state_code
             else prev_state_code
           end,
           state_code = p_state_code,
           marked_count = p_marked_count,
           owned_count = p_owned_count,
           client_rev = client_rev + 1,
           updated_at = now()
     where code_hash = p_code_hash
       and client_rev = p_expected_rev
    returning client_rev, updated_at into v_rev, v_updated;

    if found then
      return jsonb_build_object('ok', true, 'conflict', false, 'rev', v_rev, 'updated_at', v_updated);
    end if;

    select * into v_existing
      from public.checklist_progress
     where code_hash = p_code_hash;

    if not found then
      insert into public.checklist_progress (code_hash, state_code, marked_count, owned_count, client_rev)
      values (p_code_hash, p_state_code, p_marked_count, p_owned_count, 1)
      returning client_rev, updated_at into v_rev, v_updated;

      return jsonb_build_object('ok', true, 'conflict', false, 'rev', v_rev, 'updated_at', v_updated);
    end if;

    if v_existing.state_code = p_state_code then
      return jsonb_build_object('ok', true, 'conflict', false, 'rev', v_existing.client_rev, 'updated_at', v_existing.updated_at);
    end if;

    return jsonb_build_object(
      'ok', false,
      'conflict', true,
      'existing', jsonb_build_object(
        'state_code', v_existing.state_code,
        'marked_count', v_existing.marked_count,
        'owned_count', v_existing.owned_count,
        'rev', v_existing.client_rev,
        'updated_at', v_existing.updated_at
      )
    );
  end if;

  -- 模式 C：用户确认覆盖云端（同时在 prev_state_code 保留上一份云端快照兜底）
  insert into public.checklist_progress (code_hash, state_code, marked_count, owned_count, client_rev)
  values (p_code_hash, p_state_code, p_marked_count, p_owned_count, 1)
  on conflict (code_hash) do update
     set prev_state_code = case
           when public.checklist_progress.state_code <> excluded.state_code
           then public.checklist_progress.state_code
           else public.checklist_progress.prev_state_code
         end,
         state_code = excluded.state_code,
         marked_count = excluded.marked_count,
         owned_count = excluded.owned_count,
         client_rev = public.checklist_progress.client_rev + 1,
         updated_at = now()
  returning client_rev, updated_at into v_rev, v_updated;

  return jsonb_build_object('ok', true, 'conflict', false, 'rev', v_rev, 'updated_at', v_updated);
end;
$$;

-- 6. 受限 RPC ③：GitHub Actions 每 3 天保活心跳
create or replace function public.sync_ping()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_at timestamptz;
begin
  insert into public.keepalive_ping (id, pinged_at)
  values (1, now())
  on conflict (id) do update
     set pinged_at = excluded.pinged_at
  returning pinged_at into v_at;

  return jsonb_build_object('ok', true, 'pinged_at', v_at);
end;
$$;

-- 7. 仅开放这 3 个受限 RPC 给公开客户端（anon）
revoke all on function public.sync_load(text) from public;
revoke all on function public.sync_save(text, text, integer, integer, bigint) from public;
revoke all on function public.sync_ping() from public;

grant execute on function public.sync_load(text) to anon, authenticated;
grant execute on function public.sync_save(text, text, integer, integer, bigint) to anon, authenticated;
grant execute on function public.sync_ping() to anon, authenticated;

-- ============================================================================
-- 8. 隐私友好访客统计（PV / 独立访客 UV / 独立 IP 哈希，不存明文 IP）
--    可在 Supabase 控制台 Table Editor 直接查看以下三张表：
--      - site_daily_stats : 按天（北京时间）汇总 PV、独立访客、独立 IP、新增访客
--      - site_visitors    : 历史累计独立访客明细（总行数 = 累计独立访客数，含来源与勾选数）
--      - site_unique_ips  : 历史累计独立 IP 哈希（总行数 = 累计独立 IP 数，不含明文 IP）
-- ============================================================================

create table if not exists public.site_daily_stats (
  stat_date date primary key,
  page_views bigint not null default 0 check (page_views >= 0),
  unique_visitors bigint not null default 0 check (unique_visitors >= 0),
  unique_ips bigint not null default 0 check (unique_ips >= 0),
  new_visitors bigint not null default 0 check (new_visitors >= 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.site_visitors (
  visitor_id text primary key
    check (visitor_id ~ '^[0-9a-f]{16,64}$'),
  first_ip_hash text not null default ''
    check (first_ip_hash = '' or first_ip_hash ~ '^[0-9a-f]{64}$'),
  last_ip_hash text not null default ''
    check (last_ip_hash = '' or last_ip_hash ~ '^[0-9a-f]{64}$'),
  visit_count bigint not null default 1 check (visit_count >= 1),
  last_source text not null default 'other'
    check (last_source in ('wechat', 'wxwork', 'qq', 'xhs', 'weibo', 'douyin', 'safari', 'chrome', 'edge', 'firefox', 'other')),
  last_marked_count integer not null default 0
    check (last_marked_count >= 0 and last_marked_count <= 2000),
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create table if not exists public.site_unique_ips (
  ip_hash text primary key
    check (ip_hash ~ '^[0-9a-f]{64}$'),
  visit_count bigint not null default 1 check (visit_count >= 1),
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create table if not exists public.site_daily_dedup (
  stat_date date not null,
  kind text not null check (kind in ('visitor', 'ip')),
  key_hash text not null check (length(key_hash) between 16 and 64),
  primary key (stat_date, kind, key_hash)
);

create index if not exists idx_site_visitors_last_seen
  on public.site_visitors (last_seen_at desc);

create index if not exists idx_site_unique_ips_last_seen
  on public.site_unique_ips (last_seen_at desc);

-- 锁死访客统计表的直接读写权限（外部拿着公开 Key 既无法查表也无法篡改）
alter table public.site_daily_stats enable row level security;
alter table public.site_visitors enable row level security;
alter table public.site_unique_ips enable row level security;
alter table public.site_daily_dedup enable row level security;

revoke all on table public.site_daily_stats from anon, authenticated, public;
revoke all on table public.site_visitors from anon, authenticated, public;
revoke all on table public.site_unique_ips from anon, authenticated, public;
revoke all on table public.site_daily_dedup from anon, authenticated, public;

-- 受限 RPC ④：记录一次页面访问（只写不返回任何统计数据，自动按 IP 哈希与匿名访客 ID 去重）
create or replace function public.track_visit(
  p_visitor_id text,
  p_source text default 'other',
  p_marked_count integer default 0
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_today date := (now() at time zone 'Asia/Shanghai')::date;
  v_source text;
  v_marked integer;
  v_headers jsonb;
  v_raw_ip text;
  v_ip_hash text := '';
  v_is_alltime_new_visitor boolean := false;
  v_is_daily_new_visitor boolean := false;
  v_is_daily_new_ip boolean := false;
begin
  if p_visitor_id is null or p_visitor_id !~ '^[0-9a-f]{16,64}$' then
    raise exception 'invalid_visitor_id' using errcode = '22023';
  end if;

  v_source := case
    when p_source in ('wechat', 'wxwork', 'qq', 'xhs', 'weibo', 'douyin', 'safari', 'chrome', 'edge', 'firefox', 'other')
    then p_source
    else 'other'
  end;

  v_marked := least(2000, greatest(0, coalesce(p_marked_count, 0)));

  begin
    v_headers := coalesce(nullif(current_setting('request.headers', true), '')::jsonb, '{}'::jsonb);
  exception when others then
    v_headers := '{}'::jsonb;
  end;

  v_raw_ip := coalesce(
    nullif(trim(v_headers->>'cf-connecting-ip'), ''),
    nullif(trim(split_part(coalesce(v_headers->>'x-forwarded-for', ''), ',', 1)), ''),
    nullif(trim(v_headers->>'x-real-ip'), '')
  );

  if v_raw_ip is not null and length(v_raw_ip) <= 128 then
    v_ip_hash := encode(pg_catalog.sha256(convert_to('chacha-gallery:ip:v1:' || v_raw_ip, 'UTF8')), 'hex');
  end if;

  -- 1) 更新累计独立访客表，判断是否为历史首次到访的新访客
  insert into public.site_visitors (visitor_id, first_ip_hash, last_ip_hash, visit_count, last_source, last_marked_count)
  values (p_visitor_id, v_ip_hash, v_ip_hash, 1, v_source, v_marked)
  on conflict (visitor_id) do update
     set first_ip_hash = case
           when public.site_visitors.first_ip_hash = '' and excluded.first_ip_hash <> ''
           then excluded.first_ip_hash
           else public.site_visitors.first_ip_hash
         end,
         last_ip_hash = case
           when excluded.last_ip_hash <> '' then excluded.last_ip_hash
           else public.site_visitors.last_ip_hash
         end,
         visit_count = public.site_visitors.visit_count + 1,
         last_source = excluded.last_source,
         last_marked_count = excluded.last_marked_count,
         last_seen_at = now()
  returning (xmax = 0) into v_is_alltime_new_visitor;

  -- 2) 更新累计独立 IP 哈希表
  if v_ip_hash <> '' then
    insert into public.site_unique_ips (ip_hash, visit_count)
    values (v_ip_hash, 1)
    on conflict (ip_hash) do update
       set visit_count = public.site_unique_ips.visit_count + 1,
           last_seen_at = now();
  end if;

  -- 3) 当日独立访客 / 独立 IP 原子去重
  insert into public.site_daily_dedup (stat_date, kind, key_hash)
  values (v_today, 'visitor', p_visitor_id)
  on conflict (stat_date, kind, key_hash) do nothing;
  v_is_daily_new_visitor := found;

  if v_ip_hash <> '' then
    insert into public.site_daily_dedup (stat_date, kind, key_hash)
    values (v_today, 'ip', v_ip_hash)
    on conflict (stat_date, kind, key_hash) do nothing;
    v_is_daily_new_ip := found;
  end if;

  -- 4) 原子累加当日汇总表
  insert into public.site_daily_stats (stat_date, page_views, unique_visitors, unique_ips, new_visitors, updated_at)
  values (
    v_today,
    1,
    case when v_is_daily_new_visitor then 1 else 0 end,
    case when v_is_daily_new_ip then 1 else 0 end,
    case when v_is_alltime_new_visitor then 1 else 0 end,
    now()
  )
  on conflict (stat_date) do update
     set page_views = public.site_daily_stats.page_views + 1,
         unique_visitors = public.site_daily_stats.unique_visitors + excluded.unique_visitors,
         unique_ips = public.site_daily_stats.unique_ips + excluded.unique_ips,
         new_visitors = public.site_daily_stats.new_visitors + excluded.new_visitors,
         updated_at = now();

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.track_visit(text, text, integer) from public;
grant execute on function public.track_visit(text, text, integer) to anon, authenticated;

-- 9. 立即刷新 PostgREST API 缓存
notify pgrst, 'reload schema';
