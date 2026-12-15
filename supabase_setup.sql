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

-- 8. 立即刷新 PostgREST API 缓存
notify pgrst, 'reload schema';
