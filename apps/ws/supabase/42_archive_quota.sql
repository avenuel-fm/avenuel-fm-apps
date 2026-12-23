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
  acked_at     timestamptz
);

create index if not exists ws_archive_notices_unacked_idx
  on public.ws_archive_notices (id) where acked_at is null;

alter table public.ws_archive_notices enable row level security;
revoke all on public.ws_archive_notices from anon, authenticated;

-- ---------------------------------------------------------------------------
-- ws-files 버킷의 사진·PDF 총 용량(바이트) 및 1.1GB(1,181,116,006 bytes) 초과 여부
-- ---------------------------------------------------------------------------
create or replace function public.ws_storage_quota_status()
returns jsonb language plpgsql stable security definer set search_path = public, storage as $$
declare
  total_bytes bigint := 0;
  limit_bytes bigint := 1181116006; -- 1.1 * 1024^3
  is_running  boolean := false;
begin
  select coalesce(sum(coalesce((o.metadata->>'size')::bigint, 0)), 0)
    into total_bytes
    from storage.objects o
   where o.bucket_id = 'ws-files'
     and lower(o.name) ~ '\.(jpg|jpeg|png|webp|pdf)$';

  select exists (
    select 1 from public.ws_archive_notices s
     where s.phase = 'started'
       and s.created_at > now() - interval '30 minutes'
       and not exists (
         select 1 from public.ws_archive_notices e
          where e.job_id = s.job_id and e.phase in ('completed', 'failed')
       )
  ) into is_running;

  return jsonb_build_object(
    'ok', true,
    'bytes', total_bytes,
    'limit', limit_bytes,
    'over', total_bytes > limit_bytes,
    'running', is_running
  );
end $$;

-- ---------------------------------------------------------------------------
-- 백업 시작/완료 알림 기록 (Apps Script service_role 전용)
-- ---------------------------------------------------------------------------
create or replace function public.ws_archive_notice_add(
  p_job_id       text,
  p_phase        text,
  p_bytes_before bigint default 0,
  p_bytes_after  bigint default 0,
  p_moved_count  int default 0,
  p_detail       text default ''
)
returns bigint language plpgsql volatile security definer set search_path = public as $$
declare nid bigint;
begin
  insert into public.ws_archive_notices (job_id, phase, bytes_before, bytes_after, moved_count, detail)
  values (
    left(coalesce(p_job_id, ''), 64),
    case when p_phase in ('started', 'completed', 'failed') then p_phase else 'started' end,
    coalesce(p_bytes_before, 0),
    coalesce(p_bytes_after, 0),
    coalesce(p_moved_count, 0),
    left(coalesce(p_detail, ''), 500)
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

revoke all on function public.ws_storage_quota_status(),
  public.ws_archive_notice_add(text, text, bigint, bigint, int, text),
  public.ws_archive_notices_get(text),
  public.ws_archive_notices_ack(text, bigint[]),
  public.ws_storage_summary(),
  public.ws_boss_verify(text)
  from public, anon, authenticated;

grant execute on function public.ws_storage_quota_status() to authenticated, service_role;
grant execute on function public.ws_archive_notice_add(text, text, bigint, bigint, int, text),
  public.ws_boss_verify(text) to service_role;
grant execute on function public.ws_archive_notices_get(text),
  public.ws_archive_notices_ack(text, bigint[]) to authenticated;
grant execute on function public.ws_storage_summary() to anon, authenticated, service_role;
