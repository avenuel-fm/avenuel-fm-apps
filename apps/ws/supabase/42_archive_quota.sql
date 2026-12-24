-- ============================================================================
-- 업무지원(WS) · 사진·PDF 1.1GB 초과 시 즉시 구글드라이브 백업 + 소장 모바일 알림 (결정 556)
--  · 메일 발송 없이 ws_archive_notices 에 시작·완료 기록 → 소장 모바일 앱 로그인/사용 중 팝업 표시
--  · 여러 번 실행해도 안전 (create table if not exists / create or replace)
-- ============================================================================

create table if not exists public.ws_archive_notices (
  id           bigserial primary key,
  job_id       text not null,
  phase        text not null, -- 'started' | 'completed' | 'failed'
  bytes_before bigint not null default 0,
  bytes_after  bigint not null default 0,
  moved_count  int not null default 0,
  detail       text not null default '',
  created_at   timestamptz not null default now(),
  acked_by     text,
  acked_at     timestamptz,
  elapsed_sec  int not null default 0
);

alter table public.ws_archive_notices add column if not exists elapsed_sec int not null default 0;

create index if not exists ws_archive_notices_unacked_idx
  on public.ws_archive_notices (id) where acked_at is null;

alter table public.ws_archive_notices enable row level security;
revoke all on public.ws_archive_notices from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 전체 Storage 총 용량(바이트) 및 80%(858,993,459 bytes) 초과 / 300MB 목표
-- ---------------------------------------------------------------------------
create table if not exists public.ws_archive_progress (
  id            int primary key default 1,
  running       boolean not null default false,
  job_id        text not null default '',
  started_at    timestamptz,
  updated_at    timestamptz,
  total_count   int not null default 0,
  done_count    int not null default 0,
  deleted_count int not null default 0,
  cur_date      text not null default '',
  bytes_before  bigint not null default 0,
  bytes_now     bigint not null default 0,
  last_error    text not null default '',
  drive_path    text not null default '내 드라이브 › 시설팀 통합업무 › 20_업무지원'
);
alter table public.ws_archive_progress enable row level security;
revoke all on public.ws_archive_progress from anon, authenticated;

create or replace function public.ws_storage_quota_status()
returns jsonb language plpgsql stable security definer set search_path = public, storage as $$
declare
  total_bytes  bigint := 0;
  limit_bytes  bigint := 858993459; -- 80% of 1 GB
  target_bytes bigint := 314572800; -- 300 MB
  is_running   boolean := false;
begin
  select coalesce(sum(coalesce((o.metadata->>'size')::bigint, 0)), 0)
    into total_bytes
    from storage.objects o;

  select coalesce((
    select p.running and p.updated_at > now() - interval '15 minutes'
      from public.ws_archive_progress p where p.id = 1
  ), false) or exists (
    select 1 from public.ws_archive_notices s
     where s.phase = 'started'
       and s.created_at > now() - interval '15 minutes'
       and not exists (
         select 1 from public.ws_archive_notices e
          where e.job_id = s.job_id and e.phase in ('completed', 'failed')
       )
  ) into is_running;

  return jsonb_build_object(
    'ok', true,
    'bytes', total_bytes,
    'limit', limit_bytes,
    'target', target_bytes,
    'over', total_bytes > limit_bytes,
    'running', is_running
  );
end $$;

-- ---------------------------------------------------------------------------
-- 백업 시작/완료 알림 기록 (Apps Script service_role 전용)
-- ---------------------------------------------------------------------------
drop function if exists public.ws_archive_notice_add(text, text, bigint, bigint, int, text);
create or replace function public.ws_archive_notice_add(
  p_job_id       text,
  p_phase        text,
  p_bytes_before bigint default 0,
  p_bytes_after  bigint default 0,
  p_moved_count  int default 0,
  p_detail       text default '',
  p_elapsed_sec  int default 0
)
returns bigint language plpgsql volatile security definer set search_path = public as $$
declare nid bigint;
begin
  insert into public.ws_archive_notices (job_id, phase, bytes_before, bytes_after, moved_count, detail, elapsed_sec)
  values (
    left(coalesce(p_job_id, ''), 64),
    case when p_phase in ('started', 'completed', 'failed') then p_phase else 'started' end,
    coalesce(p_bytes_before, 0),
    coalesce(p_bytes_after, 0),
    coalesce(p_moved_count, 0),
    left(coalesce(p_detail, ''), 500),
    greatest(0, coalesce(p_elapsed_sec, 0))
  )
  returning id into nid;
  return nid;
end $$;

-- ---------------------------------------------------------------------------
-- 소장 전용 미확인 백업 알림 조회 / 확인 처리
-- ---------------------------------------------------------------------------
create or replace function public.ws_archive_notices_get(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  me public.staff := public.ws_auth(p_token);
  items jsonb;
begin
  if me.role <> '소장' then
    return jsonb_build_object('ok', true, 'items', '[]'::jsonb);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', n.id,
    'jobId', n.job_id,
    'phase', n.phase,
    'bytesBefore', n.bytes_before,
    'bytesAfter', n.bytes_after,
    'movedCount', n.moved_count,
    'detail', n.detail,
    'elapsedSec', n.elapsed_sec,
    'createdAt', to_char(n.created_at at time zone 'Asia/Seoul', 'YYYY-MM-DD HH24:MI'),
    'prevCompletedAt', coalesce((
      select to_char(p.created_at at time zone 'Asia/Seoul', 'YYYY-MM-DD HH24:MI')
        from public.ws_archive_notices p
       where p.phase = 'completed' and p.id < n.id
       order by p.id desc limit 1
    ), '')
  ) order by n.id), '[]'::jsonb)
    into items
    from public.ws_archive_notices n
   where n.acked_at is null
     and n.created_at > now() - interval '14 days';

  return jsonb_build_object('ok', true, 'items', items);
end $$;

create or replace function public.ws_archive_notices_ack(p_token text, p_ids bigint[])
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare me public.staff := public.ws_boss(p_token);
begin
  update public.ws_archive_notices
     set acked_by = me.staff_id, acked_at = now()
   where id = any(coalesce(p_ids, array[]::bigint[]))
     and acked_at is null;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.ws_storage_summary()
returns jsonb language plpgsql stable security definer set search_path = public, storage, auth as $$
declare
  s_bytes bigint := 0;
  d_bytes bigint := 0;
  v_mau   int := 0;
  v_last  text := '';
begin
  select coalesce(sum(coalesce((o.metadata->>'size')::bigint, 0)), 0)
    into s_bytes from storage.objects o;
  select pg_database_size(current_database()) into d_bytes;
  select greatest(
    coalesce((select count(*)::int from auth.users where last_sign_in_at >= date_trunc('month', now())), 0),
    coalesce((select count(distinct staff_id)::int from public.ws_sessions where created_at >= date_trunc('month', now())), 0)
  ) into v_mau;
  select coalesce((
    select to_char(created_at at time zone 'Asia/Seoul', 'YYYY-MM-DD HH24:MI')
      from public.ws_archive_notices where phase = 'completed' order by id desc limit 1
  ), '') into v_last;

  return jsonb_build_object(
    'ok', true,
    'storageBytes', s_bytes,
    'storageLimit', 1073741824,
    'dbBytes', d_bytes,
    'dbLimit', 536870912,
    'mau', v_mau,
    'mauLimit', 50000,
    'lastBackupAt', v_last,
    'updatedAt', to_char(now() at time zone 'Asia/Seoul', 'HH24:MI')
  );
end $$;

create or replace function public.ws_boss_verify(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me public.staff := public.ws_boss(p_token);
begin
  return jsonb_build_object('ok', true, 'staff_id', me.staff_id, 'name', me.name);
end $$;

create or replace function public.ws_archive_progress_set(
  p_running       boolean,
  p_job_id        text default '',
  p_total_count   int default 0,
  p_done_count    int default 0,
  p_deleted_count int default 0,
  p_current_date  text default '',
  p_bytes_before  bigint default 0,
  p_bytes_now     bigint default 0,
  p_last_error    text default '',
  p_drive_path    text default '내 드라이브 › 시설팀 통합업무 › 20_업무지원'
)
returns void language plpgsql volatile security definer set search_path = public as $$
begin
  insert into public.ws_archive_progress as x (
    id, running, job_id, started_at, updated_at, total_count, done_count, deleted_count, cur_date, bytes_before, bytes_now, last_error, drive_path
  ) values (
    1, coalesce(p_running, false), left(coalesce(p_job_id, ''), 64), now(), now(),
    greatest(0, coalesce(p_total_count, 0)), greatest(0, coalesce(p_done_count, 0)), greatest(0, coalesce(p_deleted_count, 0)),
    left(coalesce(p_current_date, ''), 32), greatest(0, coalesce(p_bytes_before, 0)), greatest(0, coalesce(p_bytes_now, 0)),
    left(coalesce(p_last_error, ''), 400), left(coalesce(p_drive_path, ''), 120)
  )
  on conflict (id) do update set
    running = excluded.running,
    started_at = case when x.job_id <> excluded.job_id or not x.running then now() else coalesce(x.started_at, now()) end,
    job_id = excluded.job_id,
    updated_at = now(),
    total_count = excluded.total_count,
    done_count = excluded.done_count,
    deleted_count = excluded.deleted_count,
    cur_date = excluded.cur_date,
    bytes_before = excluded.bytes_before,
    bytes_now = excluded.bytes_now,
    last_error = excluded.last_error,
    drive_path = excluded.drive_path;
end $$;

create or replace function public.ws_archive_progress_get(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  me     public.staff := public.ws_boss(p_token);
  p      public.ws_archive_progress;
  el     numeric := 0;
  freed  bigint := 0;
  target bigint := 314572800;
  eta    int := null;
begin
  select * into p from public.ws_archive_progress where id = 1;
  if not found then
    return jsonb_build_object('ok', true, 'running', false, 'targetBytes', target, 'drivePath', '내 드라이브 › 시설팀 통합업무 › 20_업무지원');
  end if;
  if p.running and p.started_at is not null then
    el := greatest(1, extract(epoch from (now() - p.started_at)));
    freed := greatest(0, p.bytes_before - p.bytes_now);
    if freed > 0 and p.bytes_now > target then
      eta := round((el / freed) * (p.bytes_now - target))::int;
    elsif p.done_count > 0 and p.total_count > p.done_count then
      eta := round((el / p.done_count) * (p.total_count - p.done_count))::int;
    end if;
  end if;
  return jsonb_build_object(
    'ok', true,
    'running', p.running and p.updated_at > now() - interval '15 minutes',
    'jobId', p.job_id,
    'totalCount', p.total_count,
    'doneCount', p.done_count,
    'deletedCount', p.deleted_count,
    'currentDate', p.cur_date,
    'bytesBefore', p.bytes_before,
    'bytesNow', p.bytes_now,
    'targetBytes', target,
    'lastError', p.last_error,
    'drivePath', p.drive_path,
    'etaSec', eta
  );
end $$;

-- ---------------------------------------------------------------------------
-- 배치 백업 DB 일괄 갱신 (service_role 전용): 12개 묶음을 1회 RPC로 처리
--   p_items = [{ id, file_url, drive_id, missing }]
-- ---------------------------------------------------------------------------
create or replace function public.ws_archive_batch_done(p_items jsonb)
returns int language plpgsql volatile security definer set search_path = public as $$
declare
  n int := 0;
  c int := 0;
begin
  if jsonb_typeof(coalesce(p_items, '[]'::jsonb)) <> 'array' then return 0; end if;
  update public.files f
     set file_url = case when coalesce((x->>'missing')::boolean, false) then f.file_url else x->>'file_url' end,
         drive_id = case when coalesce((x->>'missing')::boolean, false) then f.drive_id else x->>'drive_id' end,
         is_archived = true,
         storage_path = null
    from jsonb_array_elements(p_items) x
   where f.id::text = x->>'id'
     and f.is_archived = false;
  get diagnostics c = row_count;
  n := c;
  return n;
end $$;

revoke all on function public.ws_storage_quota_status(),
  public.ws_archive_notice_add(text, text, bigint, bigint, int, text, int),
  public.ws_archive_notices_get(text),
  public.ws_archive_notices_ack(text, bigint[]),
  public.ws_storage_summary(),
  public.ws_boss_verify(text),
  public.ws_archive_progress_set(boolean, text, int, int, int, text, bigint, bigint, text, text),
  public.ws_archive_progress_get(text),
  public.ws_archive_batch_done(jsonb)
  from public, anon, authenticated;

grant execute on function public.ws_storage_quota_status() to authenticated, service_role;
grant execute on function public.ws_archive_notice_add(text, text, bigint, bigint, int, text, int),
  public.ws_boss_verify(text),
  public.ws_archive_progress_set(boolean, text, int, int, int, text, bigint, bigint, text, text),
  public.ws_archive_batch_done(jsonb) to service_role;
grant execute on function public.ws_archive_notices_get(text),
  public.ws_archive_notices_ack(text, bigint[]),
  public.ws_archive_progress_get(text) to authenticated;
grant execute on function public.ws_storage_summary() to anon, authenticated, service_role;
