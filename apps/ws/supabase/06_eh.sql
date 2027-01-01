-- ============================================================================
-- 업무지원(WS) → Supabase 이관 3-5 묶음 (1): 전열필증 DB 함수
-- 기준: apps/ws/src/Code.gs v0.9.14 ehList · ehStoreSave · ehStoreDelete · ehSave · ehDelete · ehPrinted · ehView_ · ehImport
-- 실행: 01 ~ 05 다음에 SQL Editor 에 통째로 붙여 넣고 Run (여러 번 돌려도 안전)
-- 설계: docs/설계/WS_Supabase이관.md 4.13
--
--  · 필증에 붙은 QR(?eh=)은 지금처럼 로그인 없이 필증 내용을 봄 → ws_eh_view 하나만 비로그인(anon)도 부름 (읽기만)
--  · 엑셀 가져오기는 화면 통로(ws-api.js)가 엑셀을 나눠 읽고(Code.gs ehParse_ 와 같은 규칙) 매장·기기 목록만 넘김
-- ============================================================================

alter table public.eh_devices add column if not exists lithium boolean not null default false;
alter table public.eh_stores add column if not exists popup_start date;
alter table public.eh_stores add column if not exists popup_end date;
update public.eh_stores set floor = 'POPUP' where floor = '팝업';
update public.eh_devices set floor = 'POPUP', mgmt_no = regexp_replace(mgmt_no, '^팝업-', 'POPUP-') where floor = '팝업' or mgmt_no like '팝업-%';

create or replace function public.ws_eh_floors()
returns text[] language sql immutable set search_path = public as $$
  select array['B3', 'B2', 'B1', '1F', '2F', '3F', '4F', '5F', '6F', 'POPUP'];
$$;

-- 관리번호 '1F-12-3' → 앞부분 '1F-12', 순번 3
create or replace function public.ws_eh_seq(p text)
returns int language sql immutable set search_path = public as $$
  select coalesce((regexp_match(coalesce(p, ''), '^(B[1-3]|[1-6]F|POPUP|팝업)-(\d+)-(\d+)$'))[3]::int, 0);
$$;

create or replace function public.ws_eh_item(d public.eh_devices)
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object('id', d.eh_id, 'no', coalesce(d.mgmt_no, ''), 'name', coalesce(d.device_name, ''), 'w', coalesce(trim_scale(d.watts)::text, ''),
    'maker', coalesce(d.maker, ''), 'm1', coalesce(d.owner_main, ''), 'm2', coalesce(d.owner_sub, ''), 'date', coalesce(d.approved_on::text, ''),
    'li', coalesce(d.lithium, false), 'printed', public.ws_kst(d.printed_at), 'token', d.qr_token);
$$;

-- 층 하나 + 모든 층 개수 + 검색용 매장 이름 (Code.gs ehOut_)
create or replace function public.ws_eh_out(p_floor text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  pf text := case when p_floor = '팝업' then 'POPUP' else p_floor end;
  f text := case when pf = any(public.ws_eh_floors()) then pf else '1F' end;
begin
  return jsonb_build_object('ok', true, 'floor', f,
    'floors', (select jsonb_agg(jsonb_build_object('code', fl,
                 'stores', (select count(*) from public.eh_stores s where s.active and s.floor = fl),
                 'items', (select count(*) from public.eh_devices d join public.eh_stores s on s.es_id = d.es_id where d.active and s.active and s.floor = fl)) order by o)
               from unnest(public.ws_eh_floors()) with ordinality u(fl, o)),
    'stores', coalesce((select jsonb_agg(jsonb_build_object('id', s.es_id, 'no', coalesce(case when s.store_no ~ '^\d+$' then s.store_no::int end, 0), 'name', s.store_name,
                 'pStart', coalesce(s.popup_start::text, ''), 'pEnd', coalesce(s.popup_end::text, ''),
                 'items', coalesce((select jsonb_agg(public.ws_eh_item(d) order by regexp_replace(d.mgmt_no, '-\d+$', '') collate "C", public.ws_eh_seq(d.mgmt_no))
                                    from public.eh_devices d where d.es_id = s.es_id and d.active), '[]'::jsonb))
               order by coalesce(case when s.store_no ~ '^\d+$' then s.store_no::int end, 0))
               from public.eh_stores s where s.active and s.floor = f), '[]'::jsonb),
    'names', coalesce((select jsonb_agg(jsonb_build_array(s.floor, s.store_name, s.es_id,   -- 4번째: 그 매장 기기명 (검색용)
                 coalesce((select jsonb_agg(distinct d.device_name) from public.eh_devices d where d.es_id = s.es_id and d.active and coalesce(d.device_name, '') <> ''), '[]'::jsonb)) order by s.es_id)
               from public.eh_stores s where s.active), '[]'::jsonb),
    'empty', not exists (select 1 from public.eh_devices),
    'execUrl', coalesce(regexp_replace(nullif(btrim(public.ws_setting('바로가기주소')), ''), '[?#].*$', ''), ''),   -- 비면 화면 통로가 지금 주소로
    'dpi', public.ws_set_num('프린터dpi', 203));
end $$;

create or replace function public.ws_eh_list(p_token text, p_floor text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.ws_auth(p_token);
  return public.ws_eh_out(p_floor);
end $$;

-- 001·099·999·1000 — lpad(…, 3) 는 1000 을 '100' 으로 잘라 번호가 겹침 (11-17 엑셀 3,028대 가져오기 오류). Code.gs pad3_ 와 같음
create or replace function public.ws_pad3(n int)
returns text language sql immutable as $$ select case when n < 1000 then lpad(n::text, 3, '0') else n::text end $$;

-- 그날 번호 'WS-{kind}-YYYYMMDD-###' 다음 것
create or replace function public.ws_next_id(p_kind text, p_ids text[])
returns text language sql stable set search_path = public as $$
  select 'WS-' || p_kind || '-' || to_char(now() at time zone 'Asia/Seoul', 'YYYYMMDD') || '-' ||
         public.ws_pad3(coalesce(max(substring(x from '-(\d+)$')::int), 0) + 1)
  from unnest(p_ids) x where x like 'WS-' || p_kind || '-' || to_char(now() at time zone 'Asia/Seoul', 'YYYYMMDD') || '-%';
$$;

-- 12자리 QR 고유번호 (소화기·전열 둘 다 안 겹치게)
create or replace function public.ws_new_qr()
returns text language plpgsql volatile security definer set search_path = public, extensions as $$
declare b bytea; tok text;
begin
  loop
    b := gen_random_bytes(12);
    tok := (select string_agg(substr('23456789abcdefghijkmnpqrstuvwxyz', (get_byte(b, k) & 31) + 1, 1), '' order by k) from generate_series(0, 11) k);
    exit when not exists (select 1 from public.eh_devices where qr_token = tok) and not exists (select 1 from public.fire_ext where qr_token = tok);
  end loop;
  return tok;
end $$;

-- 매장 추가·이름/기간 바꾸기. 매장번호 = 그 층에서 쓴 가장 큰 번호 + 1 (지운 매장·기기 번호도 셈)
create or replace function public.ws_eh_store_save(p_token text, p_d jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  me public.staff := public.ws_auth(p_token);
  v_name text := public.ws_clean(p_d->>'name', 30);
  v_id text := coalesce(p_d->>'id', '');
  v_ps date := public.ws_date(p_d->>'pStart');
  v_pe date := public.ws_date(p_d->>'pEnd');
  cur public.eh_stores;
  f text;
  n int;
begin
  if v_name = '' then return jsonb_build_object('ok', false, 'error', '매장명을 넣어 주세요.'); end if;
  perform pg_advisory_xact_lock(hashtext('ws_eh'));
  if v_id <> '' then
    select * into cur from public.eh_stores where es_id = v_id and active;
    if cur.es_id is null then return jsonb_build_object('ok', false, 'error', '매장을 찾지 못했습니다. 새로고침해 주세요.'); end if;
  end if;
  f := coalesce(cur.floor, case when p_d->>'floor' = '팝업' then 'POPUP' else p_d->>'floor' end, '');
  if not f = any(public.ws_eh_floors()) then return jsonb_build_object('ok', false, 'error', '층을 골라 주세요.'); end if;
  if f = 'POPUP' then
    if v_pe is null then return jsonb_build_object('ok', false, 'error', 'POPUP 매장은 사용기한(종료일)을 넣어 주세요.'); end if;
    if v_ps is not null and v_ps > v_pe then return jsonb_build_object('ok', false, 'error', '사용 시작일이 종료일보다 늦습니다.'); end if;
  else
    v_ps := null; v_pe := null;
  end if;
  if exists (select 1 from public.eh_stores where active and floor = f and store_name = v_name and es_id is distinct from cur.es_id) then
    return jsonb_build_object('ok', false, 'error', f || '에 「' || v_name || '」 매장이 이미 있습니다.');
  end if;
  if cur.es_id is not null then
    if cur.store_name = v_name and cur.popup_start is not distinct from v_ps and cur.popup_end is not distinct from v_pe then return public.ws_eh_out(f); end if;
    update public.eh_stores set store_name = v_name, popup_start = v_ps, popup_end = v_pe where es_id = cur.es_id;
    if cur.store_name is distinct from v_name then
      update public.eh_devices set store_name = v_name where es_id = cur.es_id;
    end if;
    if f = 'POPUP' and cur.popup_end is distinct from v_pe then
      update public.eh_devices set printed_at = null where es_id = cur.es_id and active;
    end if;
    perform public.ws_log(me.name, '전열 매장 수정', cur.es_id, f || ' · ' || v_name || case when v_pe is not null then ' (~' || v_pe::text || ')' else '' end);
  else
    select greatest(
      (select coalesce(max(case when store_no ~ '^\d+$' then store_no::int end), 0) from public.eh_stores where floor = f),
      (select coalesce(max((regexp_match(mgmt_no, '^(B[1-3]|[1-6]F|POPUP|팝업)-(\d+)-(\d+)$'))[2]::int), 0) from public.eh_devices where floor = f)) + 1 into n;
    v_id := public.ws_next_id('ES', array(select es_id from public.eh_stores));
    insert into public.eh_stores (es_id, floor, store_no, store_name, popup_start, popup_end, active, created_at, created_by)
    values (v_id, f, n::text, v_name, v_ps, v_pe, true, clock_timestamp(), me.name);
    perform public.ws_log(me.name, '전열 매장 추가', v_id, f || ' · ' || v_name || ' (' || n || ')' || case when v_pe is not null then ' ~' || v_pe::text else '' end);
  end if;
  return public.ws_eh_out(f);
end $$;

create or replace function public.ws_eh_store_delete(p_token text, p_id text)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  me public.staff := public.ws_auth(p_token);
  s public.eh_stores;
  n int;
  t timestamptz := clock_timestamp();
begin
  perform pg_advisory_xact_lock(hashtext('ws_eh'));
  update public.eh_stores set active = false, deleted_at = t where es_id = p_id and active returning * into s;
  if s.es_id is null then return jsonb_build_object('ok', false, 'error', '매장을 찾지 못했습니다. 새로고침해 주세요.'); end if;
  with u as (update public.eh_devices set active = false, deleted_at = t where es_id = p_id and active returning 1) select count(*) into n from u;
  perform public.ws_log(me.name, '전열 매장 삭제', p_id, s.floor || ' · ' || s.store_name || ' · 기기 ' || n || '대');
  return public.ws_eh_out(s.floor) || jsonb_build_object('count', n);
end $$;

-- 기기 추가(관리번호·QR 자동)·편집
create or replace function public.ws_eh_save(p_token text, p_d jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  me public.staff := public.ws_auth(p_token);
  v_name text := public.ws_clean(p_d->>'name', 40);
  v_maker text := public.ws_clean(p_d->>'maker', 40);
  v_m1 text := public.ws_clean(p_d->>'m1', 30);
  v_m2 text := public.ws_clean(p_d->>'m2', 30);
  v_w text := regexp_replace(coalesce(p_d->>'w', ''), '[,\sWw]', '', 'g');
  v_date date := public.ws_date(p_d->>'date');
  v_li boolean := coalesce((p_d->>'li')::boolean, false);
  v_wn numeric;
  r public.eh_devices;
  s public.eh_stores;
  head text;
  seq int;
  v_id text;
  v_no text;
begin
  if v_w <> '' and (v_w !~ '^\d{1,5}(\.\d)?$' or v_w::numeric <= 0) then return jsonb_build_object('ok', false, 'error', '용량은 W 숫자로 넣어 주세요 (예: 1500).'); end if;
  v_wn := case when v_w = '' then null else v_w::numeric end;
  if v_m1 = '' then return jsonb_build_object('ok', false, 'error', '책임자(정)를 넣어 주세요.'); end if;
  if v_date is null then return jsonb_build_object('ok', false, 'error', '승인일자를 골라 주세요.'); end if;
  perform pg_advisory_xact_lock(hashtext('ws_eh'));
  if coalesce(p_d->>'id', '') <> '' then
    select * into r from public.eh_devices where eh_id = p_d->>'id' and active;
    if r.eh_id is null then return jsonb_build_object('ok', false, 'error', '기기를 찾지 못했습니다. 새로고침해 주세요.'); end if;
    if (r.device_name, r.maker, r.owner_main, r.owner_sub, r.watts, r.approved_on, r.lithium) is not distinct from (v_name, v_maker, v_m1, v_m2, v_wn, v_date, v_li) then
      return public.ws_eh_out(r.floor);
    end if;
    -- 필증에 찍힌 값(책임자정·승인일자·용량·리튬배터리)이 바뀌면 다시 인쇄해야 하므로 「미출력」으로
    update public.eh_devices set device_name = v_name, maker = v_maker, owner_main = v_m1, owner_sub = v_m2, watts = v_wn, approved_on = v_date, lithium = v_li,
      printed_at = case when (owner_main, approved_on, watts, lithium) is distinct from (v_m1, v_date, v_wn, v_li) then null else printed_at end,
      updated_at = clock_timestamp()
    where eh_id = r.eh_id;
    perform public.ws_log(me.name, '전열기기 편집', r.eh_id, r.mgmt_no || case when v_name <> '' then ' · ' || v_name else '' end);
    return public.ws_eh_out(r.floor) || jsonb_build_object('saved', r.mgmt_no);
  end if;
  select * into s from public.eh_stores where es_id = p_d->>'esId' and active;
  if s.es_id is null then return jsonb_build_object('ok', false, 'error', '매장을 찾지 못했습니다. 새로고침해 주세요.'); end if;
  head := s.floor || '-' || s.store_no || '-';
  select coalesce(max(public.ws_eh_seq(mgmt_no)), 0) into seq from public.eh_devices where starts_with(mgmt_no, head);
  v_id := public.ws_next_id('EH', array(select eh_id from public.eh_devices));
  v_no := head || (seq + 1);
  insert into public.eh_devices (eh_id, es_id, floor, store_name, mgmt_no, device_name, watts, maker, owner_main, owner_sub, approved_on, lithium, qr_token, active, created_at, created_by)
  values (v_id, s.es_id, s.floor, s.store_name, v_no, v_name, v_wn, v_maker, v_m1, v_m2, v_date, v_li, public.ws_new_qr(), true, clock_timestamp(), me.name);
  perform public.ws_log(me.name, '전열기기 추가', v_id, v_no || case when v_name <> '' then ' · ' || v_name else '' end);
  return public.ws_eh_out(s.floor) || jsonb_build_object('saved', v_no);
end $$;

-- 고른 기기: 지우기(붙은 QR은 「삭제된 필증」) · 인쇄함 표시
create or replace function public.ws_eh_bulk_(p_token text, p_ids jsonb, p_floor text, p_del boolean)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  me public.staff := public.ws_auth(p_token);
  ids text[] := array(select jsonb_array_elements_text(case when jsonb_typeof(p_ids) = 'array' then p_ids else '[]'::jsonb end));
  nos text[];
  t timestamptz := clock_timestamp();
begin
  if cardinality(ids) = 0 then return jsonb_build_object('ok', false, 'error', '기기를 골라 주세요.'); end if;
  perform pg_advisory_xact_lock(hashtext('ws_eh'));
  with u as (update public.eh_devices set active = case when p_del then false else active end, deleted_at = case when p_del then t else deleted_at end,
                                         printed_at = case when p_del then printed_at else t end
             where eh_id = any(ids) and active returning mgmt_no)
  select coalesce(array_agg(mgmt_no), '{}') into nos from u;
  perform public.ws_log(me.name, case when p_del then '전열필증 삭제' else '전열필증 출력' end, '',
                        cardinality(nos) || '대 · ' || array_to_string(nos[1:30], ', ') || case when cardinality(nos) > 30 then ' …' else '' end);
  return public.ws_eh_out(p_floor) || jsonb_build_object('count', cardinality(nos));
end $$;

create or replace function public.ws_eh_delete(p_token text, p_ids jsonb, p_floor text)
returns jsonb language sql volatile security definer set search_path = public as $$ select public.ws_eh_bulk_(p_token, p_ids, p_floor, true); $$;

create or replace function public.ws_eh_printed(p_token text, p_ids jsonb, p_floor text)
returns jsonb language sql volatile security definer set search_path = public as $$ select public.ws_eh_bulk_(p_token, p_ids, p_floor, false); $$;

-- 필증 QR 보기 — 로그인 없음, 읽기만 (Code.gs ehView_). POPUP 사용기한 지나면 사용불가
create or replace function public.ws_eh_view(p_qr text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  d public.eh_devices;
  s public.eh_stores;
  kst_today date := (now() at time zone 'Asia/Seoul')::date;
begin
  if not public.ws_is_qr(p_qr) then return jsonb_build_object('ok', false, 'error', '필증 QR 주소가 올바르지 않습니다.'); end if;
  select * into d from public.eh_devices where qr_token = p_qr;
  if d.eh_id is null then return jsonb_build_object('ok', false, 'error', '등록되지 않은 필증입니다. 시설팀에 알려 주세요.'); end if;
  if not d.active then return jsonb_build_object('ok', false, 'error', '삭제된 필증입니다. 시설팀에 알려 주세요.', 'no', d.mgmt_no); end if;
  select * into s from public.eh_stores where es_id = d.es_id;
  if d.floor in ('POPUP', '팝업') and s.popup_end is not null and kst_today > s.popup_end then
    return jsonb_build_object('ok', false, 'expired', true,
      'error', '사용기한이 지나 사용할 수 없는 필증입니다. 전열기기 사용을 중단하고 시설팀에 알려 주세요.',
      'no', d.mgmt_no, 'floor', d.floor, 'store', d.store_name,
      'pStart', coalesce(s.popup_start::text, ''), 'pEnd', s.popup_end::text);
  end if;
  return jsonb_build_object('ok', true, 'item', (public.ws_eh_item(d) - 'token' - 'printed') || jsonb_build_object(
    'floor', d.floor, 'store', d.store_name, 'pStart', coalesce(s.popup_start::text, ''), 'pEnd', coalesce(s.popup_end::text, '')));
end $$;

-- 엑셀 「전열기 관리대장」 가져오기 (처음 한 번). p_data = { stores: [{floor, no, name}], items: [{floor, store(매장 순번), no, name, w, maker, m1, m2, date, gone}] }
create or replace function public.ws_eh_import(p_token text, p_data jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  me public.staff := public.ws_auth(p_token);
  st jsonb := case when jsonb_typeof(p_data->'stores') = 'array' then p_data->'stores' else '[]'::jsonb end;
  it jsonb := case when jsonb_typeof(p_data->'items') = 'array' then p_data->'items' else '[]'::jsonb end;
  day_key text := to_char(now() at time zone 'Asia/Seoul', 'YYYYMMDD');
  t timestamptz := clock_timestamp();
  x jsonb;
  i int := 0;
  sid text;
  gone boolean;
  re boolean := coalesce(p_data->>'replace', '') = 'true';   -- 새 엑셀로 바꿔 넣기 (전에 들어 있던 것 모두 지움)
  old jsonb := '{}'::jsonb;   -- 관리번호 → 전 QR·출력 표시 (붙은 필증 그대로 쓰게)
  pv jsonb;
  kept int := 0;
begin
  if jsonb_array_length(it) = 0 then return jsonb_build_object('ok', false, 'error', '전열기기를 찾지 못했습니다. 「2026년 전열기 관리대장」 엑셀이 맞는지 확인해 주세요.'); end if;
  if jsonb_array_length(st) > 2000 or jsonb_array_length(it) > 10000 then return jsonb_build_object('ok', false, 'error', '엑셀이 너무 큽니다.'); end if;
  if exists (select 1 from jsonb_array_elements(st) s where not (s->>'floor' = any(public.ws_eh_floors())) or coalesce(s->>'no', '') !~ '^\d{1,4}$' or public.ws_clean(s->>'name', 30) = '')
     or exists (select 1 from jsonb_array_elements(it) e where coalesce(e->>'store', '') !~ '^\d+$' or (e->>'store')::int >= jsonb_array_length(st)
                  or coalesce(e->>'no', '') !~ '^(B[1-3]|[1-6]F|POPUP|팝업)-\d+-\d+$')
     or (select count(distinct e->>'no') from jsonb_array_elements(it) e) <> jsonb_array_length(it) then
    return jsonb_build_object('ok', false, 'error', '엑셀 내용이 올바르지 않습니다. 다시 골라 주세요.');
  end if;
  perform pg_advisory_xact_lock(hashtext('ws_eh'));
  if exists (select 1 from public.eh_devices) or exists (select 1 from public.eh_stores) then
    if not re then return jsonb_build_object('ok', false, 'error', '이미 전열기기가 들어 있어 가져오지 않습니다 (처음 한 번만).'); end if;
    select coalesce(jsonb_object_agg(mgmt_no, jsonb_build_object('qr', qr_token, 'p', printed_at, 'm1', owner_main, 'd', approved_on, 'w', watts, 'li', lithium)), '{}'::jsonb)
      into old from public.eh_devices where active and mgmt_no is not null;
    delete from public.eh_devices where eh_id is not null;   -- where 없는 delete 는 Supabase가 막음
    delete from public.eh_stores where es_id is not null;
  end if;
  insert into public.eh_stores (es_id, floor, store_no, store_name, active, created_at, created_by)
  select 'WS-ES-' || day_key || '-' || public.ws_pad3(o::int), s->>'floor', s->>'no', public.ws_clean(s->>'name', 30), true, t, me.name
  from jsonb_array_elements(st) with ordinality a(s, o);
  for x in select * from jsonb_array_elements(it) loop
    i := i + 1;
    sid := 'WS-ES-' || day_key || '-' || public.ws_pad3((x->>'store')::int + 1);
    gone := coalesce(x->>'gone', '') in ('true', '1');
    pv := case when gone then null else old->(x->>'no') end;
    if pv is not null then kept := kept + 1; end if;
    insert into public.eh_devices (eh_id, es_id, floor, store_name, mgmt_no, device_name, watts, maker, owner_main, owner_sub, approved_on, lithium, qr_token, printed_at, active, created_at, created_by, deleted_at)
    select 'WS-EH-' || day_key || '-' || public.ws_pad3(i), sid, s.floor, s.store_name, x->>'no', coalesce(nullif(public.ws_clean(x->>'name', 40), ''), '(이름 없음)'),
      case when coalesce(x->>'w', '') ~ '^\d+(\.\d+)?$' then (x->>'w')::numeric end, public.ws_clean(x->>'maker', 40), public.ws_clean(x->>'m1', 30), public.ws_clean(x->>'m2', 30),
      public.ws_date(x->>'date'),
      coalesce(case when x ? 'li' then (x->>'li')::boolean else (pv->>'li')::boolean end, false),
      -- shortcut: 새 QR이 아직 안 넣은 전 QR과 겹칠 확률은 거의 0 — 겹치면 unique 로 통째 취소(지운 것도 되돌아감)
      coalesce(pv->>'qr', public.ws_new_qr()),
      -- 필증에 찍히는 칸(책임자정·승인일자·용량·리튬배터리)이 같을 때만 「출력함」 그대로
      case when pv is not null and pv->>'m1' is not distinct from public.ws_clean(x->>'m1', 30) and pv->>'d' is not distinct from public.ws_date(x->>'date')::text
                and (pv->>'w')::numeric is not distinct from case when coalesce(x->>'w', '') ~ '^\d+(\.\d+)?$' then (x->>'w')::numeric end
                and coalesce((pv->>'li')::boolean, false) is not distinct from coalesce(case when x ? 'li' then (x->>'li')::boolean else (pv->>'li')::boolean end, false) then (pv->>'p')::timestamptz end,
      not gone, t, '엑셀 가져오기', case when gone then t end
    from public.eh_stores s where s.es_id = sid;
  end loop;
  perform public.ws_log(me.name, case when re then '전열 관리대장 다시 가져오기' else '전열 관리대장 가져오기' end, '', '매장 ' || jsonb_array_length(st) || '곳 · 기기 ' || jsonb_array_length(it) || '대' || case when re then ' (QR 그대로 ' || kept || '대)' else '' end);
  return public.ws_eh_out('1F') || jsonb_build_object('kept', kept);
end $$;

-- 전체 층 매장·기기 + 지도 매장명 목록 (리튬배터리 집계 · 지도 매장명 비교 · 엑셀 내려받기)
create or replace function public.ws_eh_all(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_map jsonb := '{}'::jsonb;
begin
  perform public.ws_auth(p_token);
  if to_regclass('public.map_kv') is not null then
    execute $q$
      select coalesce(jsonb_object_agg(fl, names), '{}'::jsonb)
      from (
        select substring(k from '^lotte_store_book_(B[1-3]|[1-6]F)$') as fl,
               coalesce((
                 select jsonb_agg(distinct btrim(val->>'name') order by btrim(val->>'name'))
                 from jsonb_each(coalesce((v::jsonb)->'items', '{}'::jsonb)) e(ik, val)
                 where coalesce(val->>'type', 'store') <> 'utility'
                   and coalesce(btrim(val->>'name'), '') <> ''
               ), '[]'::jsonb) as names
        from public.map_kv
        where k ~ '^lotte_store_book_(B[1-3]|[1-6]F)$'
      ) t
    $q$ into v_map;
  end if;
  return jsonb_build_object('ok', true,
    'floors', to_jsonb(public.ws_eh_floors()),
    'stores', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.es_id, 'floor', s.floor, 'no', coalesce(case when s.store_no ~ '^\d+$' then s.store_no::int end, 0), 'name', s.store_name,
        'pStart', coalesce(s.popup_start::text, ''), 'pEnd', coalesce(s.popup_end::text, ''),
        'items', coalesce((select jsonb_agg(public.ws_eh_item(d) order by regexp_replace(d.mgmt_no, '-\d+$', '') collate "C", public.ws_eh_seq(d.mgmt_no))
                           from public.eh_devices d where d.es_id = s.es_id and d.active), '[]'::jsonb)
      ) order by array_position(public.ws_eh_floors(), s.floor), coalesce(case when s.store_no ~ '^\d+$' then s.store_no::int end, 0))
      from public.eh_stores s where s.active), '[]'::jsonb),
    'mapStores', coalesce(v_map, '{}'::jsonb));
end $$;

-- ---------------------------------------------------------------------------
-- 권한: 도우미는 막음. 로그인 기기 8개, 필증 보기 1개는 비로그인도
-- ---------------------------------------------------------------------------
revoke all on function public.ws_pad3(int), public.ws_eh_floors(), public.ws_eh_seq(text), public.ws_eh_item(public.eh_devices), public.ws_eh_out(text), public.ws_eh_list(text, text),
  public.ws_next_id(text, text[]), public.ws_new_qr(), public.ws_eh_store_save(text, jsonb), public.ws_eh_store_delete(text, text), public.ws_eh_save(text, jsonb),
  public.ws_eh_bulk_(text, jsonb, text, boolean), public.ws_eh_delete(text, jsonb, text), public.ws_eh_printed(text, jsonb, text), public.ws_eh_view(text),
  public.ws_eh_import(text, jsonb), public.ws_eh_all(text)
  from public, anon, authenticated;
grant execute on function public.ws_eh_list(text, text), public.ws_eh_store_save(text, jsonb), public.ws_eh_store_delete(text, text), public.ws_eh_save(text, jsonb),
  public.ws_eh_delete(text, jsonb, text), public.ws_eh_printed(text, jsonb, text), public.ws_eh_import(text, jsonb), public.ws_eh_all(text) to authenticated;
grant execute on function public.ws_eh_view(text) to anon, authenticated;
