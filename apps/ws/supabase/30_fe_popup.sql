-- ============================================================================
-- 30 · POPUP 소화기 배치기간 (결정 418, docs/설계/WS_소화기점검.md)
--  · POPUP 층 소화기는 배치기간(시작일~종료일)을 가짐. 종료일 다음 날부터 삭제(숨김, 지난 점검 기록은 남음)
--  · 기간 지난 QR → 「에비뉴엘 배치기간이 지난 소화기」
--  · 05 다음에 실행. 05_fire.sql 을 다시 실행했으면 이 파일도 다시 실행
-- 올리는 법: Supabase SQL Editor 에 통째로 붙여 넣고 Run (여러 번 돌려도 됨)
-- ============================================================================

alter table public.fire_ext add column if not exists place_from date;
alter table public.fire_ext add column if not exists place_to date;

-- 기간 지난 POPUP 소화기 삭제 처리 (삭제 시각 = 종료일 다음 날 0시)
create or replace function public.ws_fe_expire_()
returns void language sql volatile security definer set search_path = public as $$
  update public.fire_ext set active = false, deleted_at = (place_to + 1)::timestamp at time zone 'Asia/Seoul'
   where active and floor = 'POPUP' and place_to < (now() at time zone 'Asia/Seoul')::date;
$$;

-- 같은 POPUP 매장에 한 대 더 넣으면 (+1대, 엑셀) 그 매장의 기간을 이어받음
create or replace function public.ws_fe_period_inherit()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.floor = 'POPUP' and new.place_to is null then
    select place_from, place_to into new.place_from, new.place_to from public.fire_ext
     where active and floor = 'POPUP' and store_name = new.store_name and place_to is not null limit 1;
  end if;
  return new;
end $$;
drop trigger if exists ws_fe_period_inherit on public.fire_ext;
create trigger ws_fe_period_inherit before insert on public.fire_ext for each row execute function public.ws_fe_period_inherit();

create or replace function public.ws_fe_list_()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ok', true,
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', fe_id, 'floor', floor, 'store', store_name, 'no', coalesce(case when no ~ '^\d+$' then no::int end, 0),
                         'name', name, 'token', qr_token, 'created', public.ws_kst(created_at), 'printed', printed_at is not null,
                         'from', coalesce(place_from::text, ''), 'to', coalesce(place_to::text, ''))
                       order by public.ws_floor_no(floor), store_name collate "C", coalesce(case when no ~ '^\d+$' then no::int end, 0))
                       from public.fire_ext where active), '[]'::jsonb),
    'execUrl', coalesce(regexp_replace(nullif(btrim(public.ws_setting('바로가기주소')), ''), '[?#].*$', ''), ''),
    'label', jsonb_build_object('w', public.ws_set_num('라벨가로mm', 50), 'h', public.ws_set_num('라벨세로mm', 50), 'dpi', public.ws_set_num('프린터dpi', 203)));
$$;

create or replace function public.ws_fe_list(p_token text)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
begin
  perform public.ws_auth(p_token);
  perform public.ws_fe_expire_();
  return public.ws_fe_list_();
end $$;

create or replace function public.ws_fe_status(p_token text, p_ym text)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
begin
  perform public.ws_auth(p_token);
  perform public.ws_fe_expire_();
  return public.ws_fe_status_(case when coalesce(p_ym, '') ~ '^\d{4}-(0[1-9]|1[0-2])$' then p_ym else to_char(now() at time zone 'Asia/Seoul', 'YYYY-MM') end);
end $$;

-- 배치기간 글자 확인: 맞으면 '', 아니면 안내 문구
create or replace function public.ws_fe_period_err(p_from text, p_to text)
returns text language plpgsql stable set search_path = public as $$
begin
  if coalesce(p_from, '') !~ '^\d{4}-\d{2}-\d{2}$' or coalesce(p_to, '') !~ '^\d{4}-\d{2}-\d{2}$' then return '배치기간(시작일·종료일)을 넣어 주세요.'; end if;
  if p_to::date < p_from::date then return '종료일이 시작일보다 빠릅니다.'; end if;
  if p_to::date < (now() at time zone 'Asia/Seoul')::date then return '종료일이 이미 지났습니다.'; end if;
  return '';
exception when datetime_field_overflow or invalid_datetime_format then return '날짜를 다시 확인해 주세요.';
end $$;

-- 매장의 배치기간 넣기·고치기 (등록·삭제와 같이 로그인한 직원)
create or replace function public.ws_fe_period(p_token text, p_store text, p_from text, p_to text)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  me public.staff := public.ws_auth(p_token);
  err text := public.ws_fe_period_err(p_from, p_to);
begin
  if err <> '' then return jsonb_build_object('ok', false, 'error', err); end if;
  perform public.ws_fe_expire_();
  update public.fire_ext set place_from = p_from::date, place_to = p_to::date where active and floor = 'POPUP' and store_name = p_store;
  if not found then return jsonb_build_object('ok', false, 'error', '매장을 찾지 못했습니다. 화면을 새로 고쳐 주세요.'); end if;
  perform public.ws_log(me.name, '소화기 배치기간', '', p_store || ' · ' || p_from || ' ~ ' || p_to);
  return public.ws_fe_list_();
end $$;

-- POPUP 매장추가: 등록과 기간을 한 번에
create or replace function public.ws_fe_popup_add(p_token text, p_d jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  err text := public.ws_fe_period_err(p_d->>'from', p_d->>'to');
  r jsonb;
begin
  perform public.ws_auth(p_token);
  if err <> '' then return jsonb_build_object('ok', false, 'error', err); end if;
  perform public.ws_fe_expire_();
  r := public.ws_fe_add(p_token, p_d || '{"floor":"POPUP"}'::jsonb);
  if not (r->>'ok')::boolean then return r; end if;
  update public.fire_ext set place_from = (p_d->>'from')::date, place_to = (p_d->>'to')::date
   where active and floor = 'POPUP' and store_name = public.ws_clean(p_d->>'store', 30);
  return public.ws_fe_list_() || jsonb_build_object('added', r->'added');
end $$;

create or replace function public.ws_check_init(p_qr text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  f public.fire_ext := public.ws_fe_by_qr(p_qr);
  now_k timestamp := now() at time zone 'Asia/Seoul';
  v_ym text := to_char(now_k, 'YYYY-MM');
  v_day int := extract(day from now_k)::int;
  w_start int := public.ws_set_num('점검시작일', 1)::int;
  w_end int := public.ws_set_num('점검마감일', 5)::int;
  x public.fire_ext;
begin
  -- 기간 지난 QR은 이미 삭제 처리됐어도 「기간 지남」으로 안내
  select * into x from public.fire_ext where public.ws_is_qr(p_qr) and qr_token = p_qr and floor = 'POPUP' and place_to < now_k::date limit 1;
  if x.fe_id is not null then
    return jsonb_build_object('ok', false, 'expired', true, 'error', '에비뉴엘 배치기간이 지난 소화기입니다. 시설팀에 알려 주세요.',
      'fe', jsonb_build_object('name', x.name, 'floor', x.floor), 'from', x.place_from::text, 'to', x.place_to::text);
  end if;
  if f.fe_id is null then return jsonb_build_object('ok', false, 'error', '등록되지 않았거나 삭제된 QR입니다. 시설팀에 알려 주세요.'); end if;
  return jsonb_build_object('ok', true, 'fe', jsonb_build_object('name', f.name, 'floor', f.floor, 'store', f.store_name),
    'ym', v_ym, 'monthLabel', extract(year from now_k)::int || '년 ' || extract(month from now_k)::int || '월',
    'window', jsonb_build_object('start', w_start, 'end', w_end), 'day', v_day, 'late', v_day > w_end, 'early', v_day < w_start,
    'exists', exists (select 1 from public.fire_checks where fe_id = f.fe_id and ym = v_ym and not deleted),
    'photo', jsonb_build_object('w', public.ws_set_num('사진긴변px', 640), 'q', public.ws_set_num('사진품질', 0.6)));
end $$;

revoke all on function public.ws_fe_expire_(), public.ws_fe_period_inherit(), public.ws_fe_period_err(text, text),
  public.ws_fe_period(text, text, text, text), public.ws_fe_popup_add(text, jsonb) from public, anon, authenticated;
grant execute on function public.ws_fe_period(text, text, text, text), public.ws_fe_popup_add(text, jsonb) to authenticated;

-- 매일 0시 5분(한국)에도 삭제 처리 (홈 화면 숫자용). 예약 기능을 못 켜면 건너뜀 — 그래도 QR 관리·현황을 열 때 처리됨
do $cron$ begin
  create extension if not exists pg_cron;
  perform cron.schedule('ws_fe_expire', '5 15 * * *', 'select public.ws_fe_expire_()');
exception when others then raise notice '자동 예약 건너뜀: %', sqlerrm;
end $cron$;
