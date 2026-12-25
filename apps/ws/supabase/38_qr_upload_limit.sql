-- ============================================================================
-- 저장소 점검 4번 마무리(비로그인 QR 점검 올리기) + 3자리 번호 겹침
-- 실행: 01 ~ 37 다음에 SQL Editor 에 통째로 붙여 넣고 Run (여러 번 돌려도 안전)
--   ※ 05_fire · 34_p1 · 36 · 37 을 다시 실행하면 이 파일(38)도 다시 실행해야 합니다.
--  1) QR 점검은 저장소에 실제로 올라간 파일만 받음
--  2) QR 하나에 하루(한국 시각) 올리기 60개까지 (점검 1번 = 2~3개)
--  3) 번호가 자리수(2·3자리)를 넘으면 잘려 겹치던 것 (lpad)
-- ============================================================================

-- 아래 함수가 storage.objects 를 읽지 못하면 QR 점검이 전부 거부되므로, 그런 권한이면 아무것도 바꾸지 않고 멈춤
do $$ begin
  if not (select rolsuper or rolbypassrls from pg_roles where rolname = current_user) then
    raise exception '이 계정(%)은 저장소 목록을 읽을 수 없어 적용하지 않았습니다. 관리자에게 알려 주세요.', current_user;
  end if;
end $$;

create or replace function public.ws_check_file(p_qr text, p_file jsonb, p_ext text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(p_file->>'path', '') ~ ('^fire/' || p_qr || '/\d{4}-\d{2}/[a-z0-9]+\.' || p_ext || '$')
     and public.ws_is_storage_url(p_file->>'url', p_file->>'path')
     and exists (select 1 from storage.objects o where o.bucket_id = 'ws-files' and o.name = p_file->>'path');
$$;

create or replace function public.ws_qr_upload_ok(p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(p_name, '') ~ '^fire/[a-z0-9]{12,32}/\d{4}-\d{2}/[a-z0-9]+\.(jpg|png)$'
     and (public.ws_fe_by_qr(split_part(p_name, '/', 2))).fe_id is not null
     and (select count(*) from storage.objects o
           where o.bucket_id = 'ws-files' and o.name like 'fire/' || split_part(p_name, '/', 2) || '/%'
             and o.created_at >= date_trunc('day', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul') < 60;
$$;

create or replace function public.ws_pad0(p text, n int, c text)
returns text language sql immutable as $$ select case when length(p) >= n then p else lpad(p, n, c) end $$;
revoke all on function public.ws_pad0(text, int, text) from public, anon, authenticated;

-- 지금 있는 함수들의 lpad(…, 2 또는 3, '0') 만 ws_pad0 으로 바꿔 다시 만듦 (권한은 그대로)
do $$
declare f record;
begin
  for f in select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname like 'ws\_%' and p.proname not in ('ws_pad0', 'ws_pad3')
              and p.prosrc ~ 'lpad\([^;]*?, *[23], *''0''\)'
  loop
    execute regexp_replace(pg_get_functiondef(f.oid), 'lpad\(([^;]*?), *([23]), *''0''\)', 'public.ws_pad0(\1, \2, ''0'')', 'g');
  end loop;
end $$;
