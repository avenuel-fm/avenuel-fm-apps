-- ============================================================================
-- 업무지원(WS) · 월간 출근표(days 반환) · 점휴(휴점일) 저장 및 4개 일지 기본 미가동 자동 저장
--  · roster_closed_days: 엑셀에서 읽은 점휴(휴점일) 날짜 저장
--  · ws_att_put(..., p_closed): 점휴일 저장 시 아직 기록이 없는 날에 대해
--      1) 공조기 가동시간(equip_usage hvac) 전체 미가동(off=true) 저장
--      2) 에어커튼 가동시간(equip_usage curtain) 전체 미가동(off=true) 저장
--      3) AHU · 환기온도 점검일지(ahu_temp) closed=true(기본 미가동) 저장
--      4) 매장 온도 · 습도: roster_closed_days 로 휴점일 미가동 표시 (평균 왜곡 방지)
--  · ws_att_data: 각 직원의 한 달 엑셀 일별 배열(days) 및 그 달 점휴일(closedDays) 반환
--  · 여러 번 실행해도 안전
-- ============================================================================

create table if not exists public.roster_closed_days (
  closed_date date primary key,
  ym          text not null,
  updated_by  text,
  updated_at  timestamptz not null default now()
);
create index if not exists roster_closed_days_ym on public.roster_closed_days (ym);
alter table public.roster_closed_days enable row level security;
revoke all on public.roster_closed_days from anon, authenticated;

do $$
begin
  if to_regclass('public.ahu_temp') is not null then
    alter table public.ahu_temp add column if not exists closed boolean not null default false;
  end if;
end $$;

create or replace function public.ws_att_data(me public.staff, p_date text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  d date := case when coalesce(p_date, '') = '' then public.ws_work_day() else public.ws_date(p_date) end;
  v_ym text;
  n int;
  first_ public.roster;
begin
  if d is null then return jsonb_build_object('ok', false, 'error', '날짜 형식이 맞지 않습니다'); end if;
  v_ym := to_char(d, 'YYYY-MM');
  select count(*) into n from public.roster where ym = v_ym and not deleted;
  select * into first_ from public.roster where ym = v_ym and not deleted order by seq limit 1;
  return jsonb_build_object(
    'ok', true, 'date', d, 'today', public.ws_work_day(),
    'months', coalesce((select jsonb_agg(ym order by ym) from (select distinct ym from public.roster where not deleted) m), '[]'::jsonb),
    'closedDays', coalesce((select jsonb_agg(extract(day from closed_date)::int order by closed_date) from public.roster_closed_days where ym = v_ym), '[]'::jsonb),
    'ju', case when n = 0 then '[]'::jsonb else (
      select jsonb_agg((select count(*) from public.roster r where r.ym = v_ym and not r.deleted and coalesce(r.name, '') <> ''
                          and public.ws_at_is_day(public.ws_at_value(r.name, r.days, x::date))) order by x)
      from generate_series(date_trunc('month', d), date_trunc('month', d) + interval '1 month - 1 day', interval '1 day') x) end,
    'upBy', coalesce(first_.uploaded_by, ''),
    'upAt', coalesce(to_char(first_.uploaded_at at time zone 'Asia/Seoul', 'YYYY-MM-DD HH24:MI:SS'), ''),
    'canFix', n > 0 and public.ws_at_can_fix(me, d), 'canBoss', public.ws_at_boss(me, v_ym), 'canHol', public.ws_at_lead(me, v_ym),
    'canStaff', public.ws_at_staff_boss(me, v_ym),
    'people', coalesce((select jsonb_agg(jsonb_build_object(
        'sec', coalesce(r.section, ''), 'role', coalesce(r.role, ''), 'name', coalesce(r.name, ''),
        'v', case when coalesce(r.name, '') <> '' then public.ws_at_value(r.name, r.days, d) else '' end,
        'raw', coalesce(r.days ->> (extract(day from d)::int - 1), ''),
        'days', coalesce(r.days, '[]'::jsonb),
        'fix', (select case when c.new_value <> '(되돌림)' then jsonb_build_object('by', coalesce(c.changed_by, ''),
                       'at', to_char(c.changed_at at time zone 'Asia/Seoul', 'YYYY-MM-DD HH24:MI:SS')) end
                from public.roster_changes c where c.day = d and c.name = r.name and not c.deleted and coalesce(r.name, '') <> ''
                order by c.changed_at desc, c.id desc limit 1),
        'hol', case when coalesce(r.name, '') <> '' then coalesce((select weekday from public.default_holidays h where h.name = r.name), '') else '' end,
        'part', (select st.part from public.staff st where st.active and st.name = r.name and coalesce(r.name, '') <> '' order by st.staff_id limit 1)
      ) order by r.seq) from public.roster r where r.ym = v_ym and not r.deleted), '[]'::jsonb));
end $$;

drop function if exists public.ws_att_put(text, text, jsonb, jsonb);

create or replace function public.ws_att_put(p_token text, p_ym text, p_rows jsonb, p_file jsonb, p_closed jsonb default '[]'::jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  me public.staff := public.ws_auth(p_token);
  last_day int;
  clean jsonb;
  has_cur boolean;
  base int;
  fid uuid;
  at timestamptz := clock_timestamp();
  cd_num int;
  cd date;
  closed_cnt int := 0;
begin
  if coalesce(p_ym, '') !~ '^\d{4}-(0[1-9]|1[0-2])$' then return jsonb_build_object('ok', false, 'error', '몇 년 몇 월인지 읽지 못했습니다'); end if;
  last_day := extract(day from (p_ym || '-01')::date + interval '1 month - 1 day')::int;
  select coalesce(jsonb_agg(x order by i), '[]'::jsonb) into clean from (
    select jsonb_build_object('sec', public.ws_clean(e->>'sec', 20), 'role', public.ws_clean(e->>'role', 20), 'name', public.ws_clean(e->>'name', 20),
             'days', (select coalesce(jsonb_agg(public.ws_clean(v, 10) order by k), '[]'::jsonb)
                      from jsonb_array_elements_text(case when jsonb_typeof(e->'days') = 'array' then e->'days' else '[]'::jsonb end) with ordinality u(v, k) where k <= last_day)) x, i
    from jsonb_array_elements(case when jsonb_typeof(p_rows) = 'array' then p_rows else '[]'::jsonb end) with ordinality t(e, i)) z
  where x->>'role' <> '' or x->>'name' <> '';
  if jsonb_array_length(clean) = 0 or jsonb_array_length(clean) > 80 then return jsonb_build_object('ok', false, 'error', '직원 줄을 읽지 못했습니다 (엑셀 모양 확인)'); end if;
  perform pg_advisory_xact_lock(hashtext('ws_at_' || p_ym));
  has_cur := exists (select 1 from public.roster where ym = p_ym and not deleted);
  if has_cur then
    if not public.ws_at_boss(me, p_ym) then
      return jsonb_build_object('ok', false, 'error', '엑셀은 소장·부소장·총무만 올릴 수 있습니다');
    end if;
  else
    if not (me.role in ('소장', '부소장')
            or exists (select 1 from public.roster
                        where ym = to_char((p_ym || '-01')::date - interval '1 month', 'YYYY-MM')
                          and not deleted and name = me.name and role = '총무')) then
      return jsonb_build_object('ok', false, 'error', '엑셀은 소장·부소장·총무만 올릴 수 있습니다');
    end if;
  end if;
  if p_file is not null and jsonb_typeof(p_file) = 'object' then
    fid := public.ws_add_file('roster_xlsx', p_file, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                              p_ym || '_근무스케줄.xlsx', '서류작업/출근현황', me.name);
  end if;
  select coalesce(max(seq), 0) into base from public.roster where ym = p_ym;
  update public.roster set deleted = true where ym = p_ym and not deleted;
  insert into public.roster (ym, seq, section, role, name, days, xlsx_file_id, uploaded_by, uploaded_at)
  select p_ym, base + i, e->>'sec', e->>'role', e->>'name', e->'days', fid, me.name, at from jsonb_array_elements(clean) with ordinality t(e, i);

  -- 점휴(휴점일) 저장 및 4개 일지 기본 미가동 자동 저장 (이미 입력된 기록은 덮어쓰지 않음)
  delete from public.roster_closed_days where ym = p_ym;
  if p_closed is not null and jsonb_typeof(p_closed) = 'array' then
    for cd_num in
      select distinct v::int
      from jsonb_array_elements_text(p_closed) v
      where v ~ '^\d+$' and v::int between 1 and last_day
      order by 1
    loop
      cd := make_date(left(p_ym, 4)::int, right(p_ym, 2)::int, cd_num);
      insert into public.roster_closed_days (closed_date, ym, updated_by, updated_at)
      values (cd, p_ym, me.name, at)
      on conflict (closed_date) do update set ym = excluded.ym, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
      closed_cnt := closed_cnt + 1;

      if to_regclass('public.ahu_temp') is not null then
        insert into public.ahu_temp (log_date, closed, authors, editor, updated_at)
        values (cd, true, array[me.name], me.name, at)
        on conflict (log_date) do nothing;
      end if;
      if to_regclass('public.equip_usage') is not null and to_regclass('public.ahu_unit') is not null then
        insert into public.equip_usage (kind, log_date, unit, start_min, end_min, off, editor, updated_at, src)
        select 'hvac', cd, u.no, null, null, true, me.name, at, 'closed'
        from public.ahu_unit u where u.active
        on conflict (kind, log_date, unit) do nothing;
      end if;
      if to_regclass('public.equip_usage') is not null and to_regclass('public.curtain_unit') is not null then
        insert into public.equip_usage (kind, log_date, unit, start_min, end_min, off, editor, updated_at, src)
        select 'curtain', cd, c.key, null, null, true, me.name, at, 'closed'
        from public.curtain_unit c where c.active
        on conflict (kind, log_date, unit) do nothing;
      end if;
    end loop;
  end if;

  perform public.ws_log(me.name, '근무표 올림', p_ym, jsonb_array_length(clean) || '줄'
    || case when closed_cnt > 0 then ' · 점휴 ' || closed_cnt || '일(미가동 저장)' else '' end
    || case when fid is not null then ' · 원본 ' || fid else '' end);
  return jsonb_build_object('ok', true, 'count', jsonb_array_length(clean), 'closedCount', closed_cnt);
end $$;

-- AHU 환기온도 / 매장 온습도 / 공조기·에어커튼 가동시간 조회·미입력 집계에 점휴(휴점일) 반영
create or replace function public.ws_ahu_data(p_day date)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ok', true, 'day', p_day, 'workDay', public.ws_work_day(), 'signs', public.ws_ahu_signs(p_day),
    'closed', coalesce((select t.closed from public.ahu_temp t where t.log_date = p_day), false)
              or exists (select 1 from public.roster_closed_days c where c.closed_date = p_day),
    'units', (select coalesce(jsonb_agg(jsonb_build_object('no', no, 'room', room, 'place', place) order by seq), '[]'::jsonb) from public.ahu_unit where active),
    'rec', (select jsonb_build_object('out_t12', t.out_t12, 'out_t16', t.out_t16, 'out_h12', t.out_h12, 'out_h16', t.out_h16, 'cw_t12', t.cw_t12, 'cw_t16', t.cw_t16,
                     'temps', t.temps, 'closed', t.closed, 'authors', to_jsonb(t.authors), 'by', coalesce(t.editor, ''), 'ver', public.ws_ver(t.updated_at),
                     'pdf', case when t.pdf_file_id is null then null else jsonb_build_object('url', public.ws_file_url(t.pdf_file_id), 'at', public.ws_ver(t.pdf_at)) end)
            from public.ahu_temp t where t.log_date = p_day),
    'wx', (select jsonb_build_object('weather', coalesce(l.weather, ''), 'tmin', l.t_min, 'tmax', l.t_max, 'humidity', l.humidity)
           from public.daily_log l where l.log_date = p_day and not l.deleted));
$$;

create or replace function public.ws_climate_get(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare wd date;
begin
  perform public.ws_auth(p_token);
  wd := public.ws_work_day();
  return jsonb_build_object('ok', true, 'day', wd,
    'closed', exists (select 1 from public.roster_closed_days c where c.closed_date = wd),
    'zones', (select jsonb_agg(jsonb_build_array(floor, zone) order by seq) from public.climate_zone),
    'recs', (select coalesce(jsonb_agg(jsonb_build_object('at', to_char(measured_at at time zone 'Asia/Seoul', 'HH24:MI'), 'floor', floor, 'zone', zone, 't', t, 'h', h, 'di', di) order by measured_at), '[]'::jsonb)
             from public.climate_record where log_date = wd));
end $$;

create or replace function public.ws_usage_data(p_kind text, d date)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ok', true, 'kind', p_kind, 'day', d, 'workDay', public.ws_work_day(), 'wkend', public.ws_wkend(d),
    'closed', exists (select 1 from public.roster_closed_days c where c.closed_date = d),
    'units', public.ws_equip_units_on(p_kind, d),
    'recs', (select coalesce(jsonb_object_agg(e.unit, jsonb_build_object('s', e.start_min, 'e', e.end_min, 'off', e.off, 'by', coalesce(e.editor, ''), 'ver', public.ws_ver(e.updated_at))), '{}'::jsonb)
             from public.equip_usage e where e.kind = p_kind and e.log_date = d));
$$;

create or replace function public.ws_usage_todo(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  wd date; k timestamp; m int; d date; lbl text; fin int;
  miss_ahu int := 0; miss_clim int := 0;
  is_closed boolean := false;
begin
  perform public.ws_auth(p_token);
  wd := public.ws_work_day();
  k := now() at time zone 'Asia/Seoul';
  m := extract(hour from k)::int * 60 + extract(minute from k)::int;
  fin := case when public.ws_wkend(wd) then 1220 else 1160 end;
  if k::date > wd or m >= fin then d := wd; lbl := '오늘';
  else d := wd - 1; lbl := '어제'; end if;

  is_closed := exists (select 1 from public.roster_closed_days c where c.closed_date = d)
               or exists (select 1 from public.ahu_temp t where t.log_date = d and t.closed)
               or exists (
                 select 1 from public.roster r
                  where r.ym = to_char(d, 'YYYY-MM') and not r.deleted
                    and btrim(coalesce(r.days ->> (extract(day from d)::int - 1), '')) in ('점휴', '휴점')
               );

  if not is_closed then
    select count(*)::int into miss_ahu
      from public.ahu_unit u
      left join public.ahu_temp t on t.log_date = d
     where u.active = true
       and (coalesce(t.temps->u.no->>'12', '') = '' or coalesce(t.temps->u.no->>'16', '') = '');

    select count(*)::int into miss_clim
      from public.climate_zone z
     where not exists (
       select 1 from public.climate_record r
        where r.log_date = d and r.floor = z.floor and r.zone = z.zone
     );
  end if;

  return jsonb_build_object(
    'ok', true, 'day', d, 'when', lbl, 'closed', is_closed,
    'ahu', miss_ahu,
    'clim', miss_clim,
    'hvac', case when is_closed then 0 else public.ws_usage_missing('hvac', d) end,
    'curtain', case when is_closed then 0 else public.ws_usage_missing('curtain', d) end
  );
end $$;

revoke all on function public.ws_att_data(public.staff, text), public.ws_att_put(text, text, jsonb, jsonb, jsonb),
  public.ws_ahu_data(date), public.ws_climate_get(text), public.ws_usage_data(text, date), public.ws_usage_todo(text)
  from public, anon, authenticated;
grant execute on function public.ws_att_put(text, text, jsonb, jsonb, jsonb),
  public.ws_climate_get(text), public.ws_usage_todo(text) to authenticated, anon;

-- 이미 등록된 점휴일(roster_closed_days)에 대해 미가동 기본 행이 비어 있으면 보충
do $$
declare
  cd date;
begin
  for cd in select closed_date from public.roster_closed_days loop
    if to_regclass('public.ahu_temp') is not null then
      insert into public.ahu_temp (log_date, closed, authors, editor, updated_at)
      values (cd, true, array['시스템'], '시스템', now())
      on conflict (log_date) do nothing;
    end if;
    if to_regclass('public.equip_usage') is not null and to_regclass('public.ahu_unit') is not null then
      insert into public.equip_usage (kind, log_date, unit, start_min, end_min, off, editor, updated_at, src)
      select 'hvac', cd, u.no, null, null, true, '시스템', now(), 'closed'
      from public.ahu_unit u where u.active
      on conflict (kind, log_date, unit) do nothing;
    end if;
    if to_regclass('public.equip_usage') is not null and to_regclass('public.curtain_unit') is not null then
      insert into public.equip_usage (kind, log_date, unit, start_min, end_min, off, editor, updated_at, src)
      select 'curtain', cd, c.key, null, null, true, '시스템', now(), 'closed'
      from public.curtain_unit c where c.active
      on conflict (kind, log_date, unit) do nothing;
    end if;
  end loop;
end $$;
