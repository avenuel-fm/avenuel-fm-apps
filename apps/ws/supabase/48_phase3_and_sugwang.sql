-- ============================================================================
-- 업무지원(WS) 3단계 개선 + 수광비 자동입력 데이터 연동 브리지
--   25번 · 아차사고(Near-Miss) 10초 제보 & Before/After 사례집
--   27번 · 반복고장 근본원인(RCA) 추적 & 재발 방지 보드
--   29번 · 핵심 설비(공조기·펌프·변압기) QR 설비 이력 카드
--   연동 · 수광비 자동입력 프로그램 데이터 내보내기 / 결과 저장
-- ============================================================================

create table if not exists public.ws_nearmiss (
  id           bigserial primary key,
  report_day   date not null default public.ws_work_day(),
  location     text not null default '',
  title        text not null,
  before_desc  text not null default '',
  after_desc   text not null default '',
  status       text not null default '접수' check (status in ('접수', '조치완료')),
  reporter     text not null default '',
  resolver     text not null default '',
  created_at   timestamptz not null default now(),
  resolved_at  timestamptz
);
alter table public.ws_nearmiss enable row level security;
revoke all on public.ws_nearmiss from anon, authenticated;

create table if not exists public.ws_rca (
  id           bigserial primary key,
  target_name  text not null,
  repeat_cnt   int not null default 3,
  root_cause   text not null default '',
  action_plan  text not null default '',
  status       text not null default '추적중' check (status in ('추적중', '개선완료')),
  updated_by   text not null default '',
  updated_at   timestamptz not null default now()
);
alter table public.ws_rca enable row level security;
revoke all on public.ws_rca from anon, authenticated;

create table if not exists public.ws_equip_card (
  id           bigserial primary key,
  eq_code      text not null unique,
  eq_name      text not null,
  floor        text not null default '',
  spec_text    text not null default '',
  last_repair  text not null default '',
  thermal_note text not null default '',
  updated_by   text not null default '',
  updated_at   timestamptz not null default now()
);
alter table public.ws_equip_card enable row level security;
revoke all on public.ws_equip_card from anon, authenticated;

create table if not exists public.ws_sugwang_sync (
  ym           text primary key,
  payload      jsonb not null default '{}'::jsonb,
  saved_by     text not null default '',
  saved_at     timestamptz not null default now()
);
alter table public.ws_sugwang_sync enable row level security;
revoke all on public.ws_sugwang_sync from anon, authenticated;

-- 25번 아차사고
create or replace function public.ws_nearmiss_list(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  me public.staff := public.ws_auth(p_token);
  rows jsonb := '[]'::jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', n.id, 'day', n.report_day::text, 'loc', n.location, 'title', n.title,
    'before', n.before_desc, 'after', n.after_desc, 'status', n.status,
    'reporter', n.reporter, 'resolver', n.resolver,
    'at', to_char(n.created_at at time zone 'Asia/Seoul', 'YYYY-MM-DD HH24:MI')
  ) order by n.id desc), '[]'::jsonb) into rows from public.ws_nearmiss n;
  return jsonb_build_object('ok', true, 'rows', rows);
end $$;

create or replace function public.ws_nearmiss_save(p_token text, p_d jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  me public.staff := public.ws_auth(p_token);
  v_id bigint := nullif(btrim(coalesce(p_d->>'id', '')), '')::bigint;
  v_title text := left(btrim(coalesce(p_d->>'title', '')), 120);
  v_loc text := left(btrim(coalesce(p_d->>'loc', '')), 60);
  v_bef text := left(btrim(coalesce(p_d->>'before', '')), 300);
  v_aft text := left(btrim(coalesce(p_d->>'after', '')), 300);
begin
  if v_id is not null then
    if v_aft = '' then return jsonb_build_object('ok', false, 'error', '조치 후 내용을 넣어 주세요.'); end if;
    update public.ws_nearmiss
       set after_desc = v_aft, status = '조치완료', resolver = me.name, resolved_at = now()
     where id = v_id;
    return jsonb_build_object('ok', true);
  end if;
  if v_title = '' then return jsonb_build_object('ok', false, 'error', '아차사고 제목을 넣어 주세요.'); end if;
  insert into public.ws_nearmiss (report_day, location, title, before_desc, reporter)
  values (public.ws_work_day(), v_loc, v_title, v_bef, me.name);
  return jsonb_build_object('ok', true);
end $$;

-- 27번 반복고장 근본원인(RCA)
create or replace function public.ws_rca_list(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  me public.staff := public.ws_auth(p_token);
  rows jsonb := '[]'::jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id, 'target', r.target_name, 'cnt', r.repeat_cnt,
    'cause', r.root_cause, 'plan', r.action_plan, 'status', r.status,
    'by', r.updated_by, 'at', to_char(r.updated_at at time zone 'Asia/Seoul', 'YYYY-MM-DD HH24:MI')
  ) order by r.status asc, r.id desc), '[]'::jsonb) into rows from public.ws_rca r;
  return jsonb_build_object('ok', true, 'rows', rows);
end $$;

create or replace function public.ws_rca_save(p_token text, p_d jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  me public.staff := public.ws_auth(p_token);
  v_id bigint := nullif(btrim(coalesce(p_d->>'id', '')), '')::bigint;
  v_tgt text := left(btrim(coalesce(p_d->>'target', '')), 80);
  v_cnt int := coalesce(nullif(btrim(coalesce(p_d->>'cnt', '')), '')::int, 3);
  v_cause text := left(btrim(coalesce(p_d->>'cause', '')), 200);
  v_plan text := left(btrim(coalesce(p_d->>'plan', '')), 300);
  v_st text := case when coalesce(p_d->>'status', '') = '개선완료' then '개선완료' else '추적중' end;
begin
  if v_id is not null then
    update public.ws_rca
       set status = v_st,
           root_cause = case when v_cause <> '' then v_cause else root_cause end,
           action_plan = case when v_plan <> '' then v_plan else action_plan end,
           updated_by = me.name, updated_at = now()
     where id = v_id;
    return jsonb_build_object('ok', true);
  end if;
  if v_tgt = '' or v_plan = '' then return jsonb_build_object('ok', false, 'error', '대상과 영구 대책을 넣어 주세요.'); end if;
  insert into public.ws_rca (target_name, repeat_cnt, root_cause, action_plan, status, updated_by, updated_at)
  values (v_tgt, greatest(1, v_cnt), v_cause, v_plan, v_st, me.name, now());
  return jsonb_build_object('ok', true);
end $$;

-- 29번 핵심 설비 QR 이력 카드
create or replace function public.ws_equip_card_list(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  me public.staff := public.ws_auth(p_token);
  rows jsonb := '[]'::jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', e.id, 'code', e.eq_code, 'name', e.eq_name, 'floor', e.floor,
    'spec', e.spec_text, 'repair', e.last_repair, 'thermal', e.thermal_note,
    'by', e.updated_by, 'at', to_char(e.updated_at at time zone 'Asia/Seoul', 'YYYY-MM-DD HH24:MI')
  ) order by e.floor, e.eq_code), '[]'::jsonb) into rows from public.ws_equip_card e;
  return jsonb_build_object('ok', true, 'rows', rows);
end $$;

create or replace function public.ws_equip_card_save(p_token text, p_d jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  me public.staff := public.ws_auth(p_token);
  v_code text := left(btrim(coalesce(p_d->>'code', '')), 40);
  v_name text := left(btrim(coalesce(p_d->>'name', '')), 80);
  v_fl text := left(btrim(coalesce(p_d->>'floor', '')), 20);
  v_spec text := left(btrim(coalesce(p_d->>'spec', '')), 200);
  v_rep text := left(btrim(coalesce(p_d->>'repair', '')), 200);
  v_th text := left(btrim(coalesce(p_d->>'thermal', '')), 120);
begin
  if v_code = '' or v_name = '' then return jsonb_build_object('ok', false, 'error', '설비 코드와 이름을 넣어 주세요.'); end if;
  insert into public.ws_equip_card (eq_code, eq_name, floor, spec_text, last_repair, thermal_note, updated_by, updated_at)
  values (v_code, v_name, v_fl, v_spec, v_rep, v_th, me.name, now())
  on conflict (eq_code) do update
    set eq_name = excluded.eq_name, floor = excluded.floor, spec_text = excluded.spec_text,
        last_repair = excluded.last_repair, thermal_note = excluded.thermal_note,
        updated_by = me.name, updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

-- 수광비 자동입력 데이터 연동 (계량기 검침 + 일지 검침 내보내기 & 수광비 결과 저장)
create or replace function public.ws_sugwang_export(p_token text, p_ym text default '')
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  me public.staff := public.ws_auth(p_token);
  v_ym text := case when coalesce(p_ym, '') ~ '^\d{4}-(0[1-9]|1[0-2])$' then p_ym else to_char(public.ws_work_day(), 'YYYY-MM') end;
  w_stores jsonb := '[]'::jsonb;
  e_stores jsonb := '[]'::jsonb;
  synced jsonb := null;
begin
  select coalesce(stores, '[]'::jsonb) into w_stores from public.meter_reads where kind = 'water' and ym = v_ym limit 1;
  select coalesce(stores, '[]'::jsonb) into e_stores from public.meter_reads where kind = 'elec' and ym = v_ym limit 1;
  select payload into synced from public.ws_sugwang_sync where ym = v_ym;
  return jsonb_build_object(
    'ok', true,
    'ym', v_ym,
    'waterStores', w_stores,
    'elecStores', e_stores,
    'synced', synced
  );
end $$;

create or replace function public.ws_sugwang_save(p_token text, p_ym text, p_payload jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  me public.staff := public.ws_auth(p_token);
  v_ym text := btrim(coalesce(p_ym, ''));
begin
  if v_ym !~ '^\d{4}-(0[1-9]|1[0-2])$' then return jsonb_build_object('ok', false, 'error', '연월(YYYY-MM) 형식이 맞지 않습니다.'); end if;
  insert into public.ws_sugwang_sync (ym, payload, saved_by, saved_at)
  values (v_ym, coalesce(p_payload, '{}'::jsonb), me.name, now())
  on conflict (ym) do update set payload = excluded.payload, saved_by = me.name, saved_at = now();
  return jsonb_build_object('ok', true, 'ym', v_ym);
end $$;

revoke all on function
  public.ws_nearmiss_list(text), public.ws_nearmiss_save(text, jsonb),
  public.ws_rca_list(text), public.ws_rca_save(text, jsonb),
  public.ws_equip_card_list(text), public.ws_equip_card_save(text, jsonb),
  public.ws_sugwang_export(text, text), public.ws_sugwang_save(text, text, jsonb)
  from public, anon, authenticated;

grant execute on function
  public.ws_nearmiss_list(text), public.ws_nearmiss_save(text, jsonb),
  public.ws_rca_list(text), public.ws_rca_save(text, jsonb),
  public.ws_equip_card_list(text), public.ws_equip_card_save(text, jsonb),
  public.ws_sugwang_export(text, text), public.ws_sugwang_save(text, text, jsonb)
  to authenticated, anon;
