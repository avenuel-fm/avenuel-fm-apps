-- ============================================================================
-- 34 · 1순위 점검 개선 묶음 (결정 508~514, 2026-12-13)
--  1) CAD PC 통로 PIN 잠금 강화: ws_login 과 같은 전체 잠금('all') + 반복 실패 단계 올림(5분→15분→60분)
--  2) 근무표 빈 달 첫 업로드 권한: 직원 탭 소장·부소장 또는 직전 달 총무만 허용 (올리는 엑셀 직책 신뢰 안 함)
--  3) 소화기·소방장비 점검 번호 동시 제출 충돌 방지: 일자별 공통 잠금(ws_fc_seq_ · ws_ec_seq_) 추가
--  4) 주간 백업(ws_backup) 누락 표 16개 추가 (총 41개 표)
-- 올리는 법: Supabase SQL Editor 에 통째로 붙여 넣고 Run (여러 번 돌려도 안전)
-- ============================================================================

-- 0) 이름 선택 + PIN 4자리 로그인 (02_login.sql 최신본 · 계정별 5분→15분→60분 잠금, 전 직원 잠금 방지)
create or replace function public.ws_login_names()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ok', true, 'items', coalesce(
    (select jsonb_agg(jsonb_build_object('id', s.staff_id, 'name', s.name, 'part', coalesce(s.part, '')) order by s.name, s.staff_id)
       from public.staff s where s.active), '[]'::jsonb));
$$;

drop function if exists public.ws_login(text, text, text, text);
create or replace function public.ws_login(p_pin text, p_device text, p_sign_url text default null, p_sign_path text default null, p_staff_id text default null)
returns jsonb language plpgsql volatile security definer set search_path = public, extensions as $$
declare
  t timestamptz := now();
  sid text := left(coalesce(btrim(p_staff_id), ''), 64);
  st_key text := 'staff:' || sid;
  g public.ws_pin_guard;
  me public.staff;
  mode text;
  sg public.signs;
  tok text;
  n int;
  sec int;
begin
  if sid = '' then return jsonb_build_object('ok', false, 'error', '이름을 먼저 골라 주세요.'); end if;
  select * into g from public.ws_pin_guard where key = st_key;
  if g.lock_until > t then
    return jsonb_build_object('ok', false, 'error', 'PIN을 5번 틀려 ' || greatest(1, ceil(extract(epoch from g.lock_until - t) / 60))::int || '분 동안 이 계정의 로그인을 막았습니다. 잠시 뒤 다시 해 주세요.');
  end if;
  if coalesce(p_pin, '') !~ '^[0-9]{4}$' then return jsonb_build_object('ok', false, 'error', 'PIN 4자리를 넣어 주세요.'); end if;

  select * into me from public.staff s
   where s.staff_id = sid and s.active and s.pin_hash = encode(extensions.digest(coalesce(s.pin_salt, '') || p_pin, 'sha256'), 'hex') limit 1;

  if not found then
    insert into public.ws_pin_guard as x (key, n, n_until) values (st_key, 1, t + interval '5 minutes')
    on conflict (key) do update set
      n = case when x.n_until > t then x.n + 1 else 1 end,
      n_until = case when x.n_until > t then x.n_until else t + interval '5 minutes' end
    returning x.n into n;
    if n >= 5 then
      select * into g from public.ws_pin_guard where key = st_key;
      g.locks := case when g.locks_until > t then g.locks + 1 else 1 end;
      sec := case when g.locks >= 3 then 3600 when g.locks = 2 then 900 else 300 end;
      update public.ws_pin_guard set n = 0, n_until = null, lock_until = t + make_interval(secs => sec),
        locks = g.locks, locks_until = t + interval '6 hours' where key = st_key;
      perform public.ws_log('보안', 'PIN 계정 잠금', sid, (sec / 60) || '분 잠금 (6시간 안 ' || g.locks || '번째)');
      return jsonb_build_object('ok', false, 'error', 'PIN을 5번 틀려 ' || (sec / 60) || '분 동안 이 계정의 로그인을 막았습니다. 잠시 뒤 다시 해 주세요.');
    end if;
    return jsonb_build_object('ok', false, 'error', 'PIN이 맞지 않습니다. (' || n || '/5)');
  end if;

  delete from public.ws_pin_guard where key = st_key;
  mode := public.ws_login_mode(me.staff_id, t);
  if mode = 'block' then
    perform public.ws_log(me.name, '휴일 접속 막음', me.staff_id, public.ws_work_day(t)::text);
    return jsonb_build_object('ok', false, 'blocked', true, 'error',
      '휴일 접속 불가 — 오늘은 출근현황에 휴무(휴·비)로 되어 있습니다. 출근하셨으면 소장·부소장·총무에게 출근현황을 고쳐 달라고 해 주세요.');
  end if;
  select * into sg from public.signs where work_day = public.ws_work_day(t) and staff_id = me.staff_id and not deleted;
  if not found and mode = 'sign' then
    if p_sign_url is null then
      return jsonb_build_object('ok', false, 'needSign', true, 'name', me.name, 'part', me.part, 'day', public.ws_work_day(t));
    end if;
    sg := public.ws_save_sign(me, p_sign_url, p_sign_path, 'PIN', t);
  end if;
  tok := me.staff_id || '.' || (extract(epoch from public.ws_next_work_start(t)) * 1000)::bigint || '.' || encode(extensions.gen_random_bytes(18), 'hex');
  insert into public.ws_sessions (token, staff_id, expires_at, device) values (tok, me.staff_id, public.ws_next_work_start(t), left(p_device, 64));
  delete from public.ws_sessions where expires_at < t - interval '1 day';
  perform public.ws_log(me.name, '로그인', me.staff_id, case when sg.sign_id is not null then '서명 ' || sg.sign_id else '' end);
  return jsonb_build_object('ok', true, 'token', tok,
    'user', jsonb_build_object('staff_id', me.staff_id, 'name', me.name, 'part', me.part, 'role', me.role));
end $$;

-- 1) CAD PC 통로 PIN 잠금 강화 (18_cad.sql 최신본)
create or replace function public.ws_cad_pin_who_(p_pin text, out me public.staff, out err text)
language plpgsql volatile security definer set search_path = public, extensions as $$
declare t timestamptz := now(); g public.ws_pin_guard; a public.ws_pin_guard; n int; sec int;
begin
  select * into g from public.ws_pin_guard where key = 'cadpc';
  if g.lock_until > t then
    err := 'PIN을 5번 틀려 ' || greatest(1, ceil(extract(epoch from g.lock_until - t) / 60))::int || '분 동안 막았습니다. 잠시 뒤에 다시 해 주세요.';
    return;
  end if;
  select * into a from public.ws_pin_guard where key = 'all';
  if a.lock_until > t then
    err := 'PIN이 여러 번 틀려 ' || greatest(1, ceil(extract(epoch from a.lock_until - t) / 60))::int || '분 동안 모든 로그인을 막았습니다. 잠시 뒤 다시 해 주세요.';
    return;
  end if;
  if coalesce(p_pin, '') !~ '^[0-9]{4}$' then err := 'PIN 4자리를 넣어 주세요.'; return; end if;
  select * into me from public.staff s
   where s.active and s.pin_hash = encode(extensions.digest(coalesce(s.pin_salt, '') || p_pin, 'sha256'), 'hex') limit 1;
  if found then delete from public.ws_pin_guard where key = 'cadpc'; return; end if;
  -- 전체: 10분 창 (ws_login 과 같은 전체 잠금 공유)
  insert into public.ws_pin_guard as x (key, n, n_until) values ('all', 1, t + interval '10 minutes')
  on conflict (key) do update set
    n = case when x.n_until > t then x.n + 1 else 1 end,
    n_until = case when x.n_until > t then x.n_until else t + interval '10 minutes' end
  returning x.n into n;
  if n >= 30 then
    select * into a from public.ws_pin_guard where key = 'all';
    a.locks := case when a.locks_until > t then a.locks + 1 else 1 end;
    sec := case when a.locks >= 3 then 3600 else 600 end;
    update public.ws_pin_guard set n = 0, n_until = null, lock_until = t + make_interval(secs => sec),
      locks = a.locks, locks_until = t + interval '6 hours' where key = 'all';
    perform public.ws_log('보안', 'PIN 전체 잠금', 'cadpc', '10분 안에 ' || n || '번 틀림 · ' || (sec / 60) || '분 잠금 (6시간 안 ' || a.locks || '번째)');
  end if;
  -- CAD PC 통로: 5분 창, 6시간 안 반복 잠금 시 5분 → 15분 → 60분 단계 올림
  insert into public.ws_pin_guard as x (key, n, n_until) values ('cadpc', 1, t + interval '5 minutes')
  on conflict (key) do update set n = case when x.n_until > t then x.n + 1 else 1 end,
    n_until = case when x.n_until > t then x.n_until else t + interval '5 minutes' end
  returning x.n into n;
  if n >= 5 then
    select * into g from public.ws_pin_guard where key = 'cadpc';
    g.locks := case when g.locks_until > t then g.locks + 1 else 1 end;
    sec := case when g.locks >= 3 then 3600 when g.locks = 2 then 900 else 300 end;
    update public.ws_pin_guard set n = 0, n_until = null, lock_until = t + make_interval(secs => sec),
      locks = g.locks, locks_until = t + interval '6 hours' where key = 'cadpc';
    if g.locks >= 2 then
      perform public.ws_log('보안', 'CAD PIN 반복 잠금', 'cadpc', (sec / 60) || '분 잠금 (6시간 안 ' || g.locks || '번째)');
    end if;
    err := 'PIN을 5번 틀려 ' || (sec / 60) || '분 동안 막았습니다. 잠시 뒤에 다시 해 주세요.';
  else err := 'PIN이 맞지 않습니다. (' || n || '/5)'; end if;
end $$;

-- 2) 근무표 빈 달 첫 업로드 권한 강화 (04_attendance.sql 최신본)
create or replace function public.ws_at_boss(me public.staff, p_ym text, p_rows jsonb default null)
returns boolean language sql stable security definer set search_path = public as $$
  select me.role in ('소장', '부소장')
      or exists (select 1 from public.roster where ym = p_ym and not deleted and name = me.name and role in ('소장', '부소장', '총무'));
$$;

create or replace function public.ws_att_put(p_token text, p_ym text, p_rows jsonb, p_file jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  me public.staff := public.ws_auth(p_token);
  last_day int;
  clean jsonb;
  has_cur boolean;
  base int;
  fid uuid;
  at timestamptz := clock_timestamp();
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
  -- 이미 있는 달은 그 달 대표(소장·부소장·총무), 처음 올리는 빈 달은 직원 탭의 소장·부소장 또는 직전 달 총무만 허용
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
  perform public.ws_log(me.name, '근무표 올림', p_ym, jsonb_array_length(clean) || '줄' || case when fid is not null then ' · 원본 ' || fid else '' end);
  return jsonb_build_object('ok', true, 'count', jsonb_array_length(clean));
end $$;

-- 3) 소화기 점검 동시 제출 번호 충돌 방지 (24_offline.sql 최신본)
create or replace function public.ws_check_submit(p_qr text, p_d jsonb, p_files jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  f public.fire_ext := public.ws_fe_by_qr(p_qr);
  v_state text := case when p_d->>'state' = '이상있음' then '이상있음' else '이상없음' end;
  missing text[] := '{}';
  v_at timestamptz := public.ws_entered_at(p_d->>'entered_at');
  v_cid text := nullif(btrim(coalesce(p_d->>'client_id', '')), '');
  dup public.fire_checks;
  now_k timestamp := v_at at time zone 'Asia/Seoul';
  v_ym text := to_char(now_k, 'YYYY-MM');
  v_late boolean := extract(day from now_k)::int > public.ws_set_num('점검마감일', 5);
  old public.fire_checks;
  base text;
  folder text := '소화기점검/' || to_char(now_k, 'YYYY-MM');
  ids uuid[] := '{}';
  k text;
  fid uuid;
  cid text;
  seq int;
  at timestamptz := v_at;
  v_text text := public.ws_clean(p_d->>'text', 60);
begin
  if f.fe_id is null then return jsonb_build_object('ok', false, 'error', '등록되지 않았거나 삭제된 QR입니다.'); end if;
  if not public.ws_check_file(p_qr, p_files->'photo', 'jpg') then missing := missing || '압력계 사진'::text; end if;
  if v_text = '' and not public.ws_check_file(p_qr, p_files->'memo', 'png') then missing := missing || '상태입력'::text; end if;
  if not public.ws_check_file(p_qr, p_files->'name', 'png') then missing := missing || '서명'::text; end if;
  if cardinality(missing) > 0 then return jsonb_build_object('ok', false, 'error', array_to_string(missing, ', ') || '이(가) 비어 있습니다.'); end if;
  perform pg_advisory_xact_lock(hashtext('ws_fc_' || f.fe_id));
  if v_cid is not null then
    select * into dup from public.fire_checks where client_id = v_cid;
    if dup.check_id is not null then
      return jsonb_build_object('ok', true, 'state', dup.state, 'late', dup.late, 'checkId', dup.check_id, 'name', dup.fe_name, 'at', public.ws_kst(dup.entered_at), 'again', true);
    end if;
  end if;
  select * into old from public.fire_checks where fe_id = f.fe_id and ym = v_ym and not deleted order by entered_at desc limit 1;
  if old.check_id is not null and coalesce(p_d->>'overwrite', '') not in ('true', '1') then
    return jsonb_build_object('ok', false, 'exists', true, 'error', '이번 달 입력이 이미 있습니다.');
  end if;
  base := to_char(now_k, 'YYYY-MM-DD') || '_소화기점검-' || public.ws_safe_name(f.name);
  foreach k in array array['photo', 'memo', 'name'] loop
    if k = 'memo' and v_text <> '' then ids := ids || null::uuid; continue; end if;
    insert into public.files (kind, file_url, storage_path, mime, file_name, drive_folder, created_by)
    values ('fire_' || k, p_files->k->>'url', p_files->k->>'path', case when k = 'photo' then 'image/jpeg' else 'image/png' end,
            base || case k when 'photo' then '_001.jpg' when 'memo' then '_002.png' else '_003.png' end, folder, '매장 직원(QR)')
    returning id into fid;
    ids := ids || fid;
  end loop;
  if old.check_id is not null then
    cid := old.check_id;
    update public.fire_checks set state = v_state, floor = f.floor, store_name = f.store_name, fe_name = f.name, photo_file_id = ids[1], memo_file_id = ids[2], name_file_id = ids[3], state_text = nullif(v_text, ''),
      entered_at = at, late = v_late, client_id = v_cid, overwrite_count = overwrite_count + 1 where check_id = cid;
  else
    perform pg_advisory_xact_lock(hashtext('ws_fc_seq_' || to_char(now_k, 'YYYYMMDD')));
    select coalesce(max(substring(check_id from '-(\d+)$')::int), 0) into seq from public.fire_checks where check_id like 'WS-FC-' || to_char(now_k, 'YYYYMMDD') || '-%';
    cid := 'WS-FC-' || to_char(now_k, 'YYYYMMDD') || '-' || lpad((seq + 1)::text, 3, '0');
    insert into public.fire_checks (check_id, ym, fe_id, floor, store_name, fe_name, state, photo_file_id, memo_file_id, name_file_id, entered_at, late, client_id, state_text)
    values (cid, v_ym, f.fe_id, f.floor, f.store_name, f.name, v_state, ids[1], ids[2], ids[3], at, v_late, v_cid, nullif(v_text, ''));
  end if;
  perform public.ws_log('매장 직원(QR)', case when old.check_id is not null then '소화기 점검 다시 입력' else '소화기 점검 입력' end, cid,
                        f.name || ' · ' || v_state || case when v_late then ' · 기한 후' else '' end);
  return jsonb_build_object('ok', true, 'state', v_state, 'late', v_late, 'checkId', cid, 'name', f.name, 'at', public.ws_kst(at));
end $$;

-- 3-2) 소방장비 점검 동시 제출 번호 충돌 방지 (23_fire_equip.sql / _실행용_소화전소화기사진2장.sql 최신본)
create or replace function public.ws_eq_submit(p_token text, p_qr text, p_d jsonb, p_files jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  me public.staff := public.ws_auth(p_token);
  e public.fire_equip := public.ws_eq_by_qr(p_qr);
  v_spec jsonb;
  s jsonb;
  k text;
  missing text[] := '{}';
  its jsonb := '[]'::jsonb;
  any_bad boolean := false;
  v_bad boolean;
  v_memo text;
  v_state text;
  now_k timestamp := now() at time zone 'Asia/Seoul';
  v_ym text := to_char(now_k, 'YYYY-MM');
  v_late boolean := extract(day from now_k)::int > public.ws_set_num('점검마감일', 5);
  old public.fire_equip_checks;
  base text;
  folder text;
  fid uuid;
  fid2 uuid;
  k2 text;
  cid text;
  seq int;
  at timestamptz := clock_timestamp();
begin
  if e.eq_id is null then return jsonb_build_object('ok', false, 'error', '등록되지 않았거나 삭제된 QR입니다.'); end if;
  v_spec := public.ws_eq_spec(e.kind);
  for s in select value from jsonb_array_elements(v_spec) loop
    if coalesce((s->>'noPhoto')::boolean, false) then continue; end if;
    if not public.ws_eq_file(p_qr, p_files->(s->>'k')) then missing := missing || (s->>'label'); end if;
    if coalesce((s->>'maxPhotos')::int, 1) > 1 and (p_files ? ((s->>'k') || '_2')) and not public.ws_eq_file(p_qr, p_files->((s->>'k') || '_2')) then
      return jsonb_build_object('ok', false, 'error', (s->>'label') || ' 두 번째 사진이 올바르지 않습니다.');
    end if;
  end loop;
  if cardinality(missing) > 0 then return jsonb_build_object('ok', false, 'error', array_to_string(missing, ', ') || ' 사진이 비어 있습니다.'); end if;
  perform pg_advisory_xact_lock(hashtext('ws_ec_' || e.eq_id));
  select * into old from public.fire_equip_checks where eq_id = e.eq_id and ym = v_ym and not deleted order by entered_at desc limit 1;
  if old.check_id is not null and coalesce(p_d->>'overwrite', '') not in ('true', '1') then
    return jsonb_build_object('ok', false, 'exists', true, 'error', '이번 달 입력이 이미 있습니다.');
  end if;
  base := to_char(now_k, 'YYYY-MM-DD') || '_' || public.ws_eq_kind_name(e.kind) || '점검-' || public.ws_safe_name(e.name);
  folder := public.ws_eq_kind_name(e.kind) || '점검/' || to_char(now_k, 'YYYY-MM');
  for s in select value from jsonb_array_elements(v_spec) loop
    k := s->>'k';
    v_bad := coalesce(p_d->'items'->k->>'bad', '') in ('true', '1');
    v_memo := case when v_bad then public.ws_clean(p_d->'items'->k->>'memo', 60) else '' end;
    any_bad := any_bad or v_bad;
    if coalesce((s->>'noPhoto')::boolean, false) then
      its := its || jsonb_build_array(jsonb_build_object('k', k, 'bad', v_bad, 'memo', v_memo, 'photo', null::text));
      continue;
    end if;
    insert into public.files (kind, file_url, storage_path, mime, file_name, drive_folder, created_by)
    values ('equip_' || k, p_files->k->>'url', p_files->k->>'path', 'image/jpeg', base || '_' || k || '.jpg', folder, me.name)
    returning id into fid;
    fid2 := null;
    k2 := k || '_2';
    if coalesce((s->>'maxPhotos')::int, 1) > 1 and (p_files ? k2) and public.ws_eq_file(p_qr, p_files->k2) then
      insert into public.files (kind, file_url, storage_path, mime, file_name, drive_folder, created_by)
      values ('equip_' || k2, p_files->k2->>'url', p_files->k2->>'path', 'image/jpeg', base || '_' || k2 || '.jpg', folder, me.name)
      returning id into fid2;
    end if;
    its := its || jsonb_build_array(
      case when fid2 is not null then jsonb_build_object('k', k, 'bad', v_bad, 'memo', v_memo, 'photo', fid, 'photo2', fid2)
           else jsonb_build_object('k', k, 'bad', v_bad, 'memo', v_memo, 'photo', fid) end);
  end loop;
  v_state := case when any_bad then '이상있음' else '이상없음' end;
  if old.check_id is not null then
    cid := old.check_id;
    update public.fire_equip_checks set state = v_state, kind = e.kind, floor = e.floor, eq_name = e.name, items = its, checker = me.name,
      entered_at = at, late = v_late, overwrite_count = overwrite_count + 1 where check_id = cid;
  else
    perform pg_advisory_xact_lock(hashtext('ws_ec_seq_' || to_char(now_k, 'YYYYMMDD')));
    select coalesce(max(substring(check_id from '-(\d+)$')::int), 0) into seq from public.fire_equip_checks where check_id like 'WS-EC-' || to_char(now_k, 'YYYYMMDD') || '-%';
    cid := 'WS-EC-' || to_char(now_k, 'YYYYMMDD') || '-' || lpad((seq + 1)::text, 3, '0');
    insert into public.fire_equip_checks (check_id, ym, eq_id, kind, floor, eq_name, state, items, checker, entered_at, late)
    values (cid, v_ym, e.eq_id, e.kind, e.floor, e.name, v_state, its, me.name, at, v_late);
  end if;
  perform public.ws_log(me.name, case when old.check_id is not null then public.ws_eq_kind_name(e.kind) || ' 점검 다시 입력' else public.ws_eq_kind_name(e.kind) || ' 점검 입력' end, cid,
                        e.name || ' · ' || v_state || case when v_late then ' · 기한 후' else '' end);
  return jsonb_build_object('ok', true, 'state', v_state, 'late', v_late, 'checkId', cid, 'name', e.name, 'by', me.name, 'at', public.ws_kst(at));
end $$;

-- 4) 주간 백업(ws_backup) 누락 표 16개 추가 (10_archive.sql 최신본 · 총 41개 표)
create or replace function public.ws_backup(p_table text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  r jsonb;
begin
  if p_table is null or not (p_table = any (array['files', 'settings', 'staff', 'change_log', 'signs', 'next_work', 'tbm', 'risk_list', 'daily_log',
      'roster', 'roster_changes', 'default_holidays', 'fire_ext', 'fire_checks', 'eh_stores', 'eh_devices', 'cs_sites', 'cs_items', 'cs_checks',
      'ahu_unit', 'ahu_temp', 'map_kv', 'map_floor', 'map_hist', 'map_restore', 'map_save',
      'cad_file', 'cad_cat', 'curtain_unit', 'climate_zone', 'climate_record', 'equip_usage', 'equip_hours',
      'fire_equip', 'fire_equip_checks', 'rw_photos', 'dw_day', 'dw_night', 'dw_rest', 'dw_defect', 'meter_reads'])) then
    raise exception '백업할 수 없는 표: %', p_table;
  end if;
  execute format('select coalesce(jsonb_agg(t), ''[]''::jsonb) from public.%I t', p_table) into r;
  return r;
end $$;

-- 5) 2순위 8번: ws-files 버킷 크기 상한(50MB, CAD DXF 포함) · 허용 MIME · 허용 확장자 제한
do $$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'storage' and table_name = 'buckets' and column_name = 'file_size_limit') then
    execute $q$
      update storage.buckets
         set file_size_limit = 52428800,
             allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'application/pdf',
               'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
               'application/dxf', 'text/plain', 'application/octet-stream']
       where id = 'ws-files'
    $q$;
  end if;
end $$;

drop policy if exists "ws-files 로그인 올리기" on storage.objects;
drop policy if exists "로그인 올리기" on storage.objects;
create policy "ws-files 로그인 올리기" on storage.objects for insert to authenticated
  with check (bucket_id = 'ws-files' and name ~* '\.(jpg|jpeg|png|webp|pdf|xlsx|dxf)$');

-- 6) 2순위 9번: 사진·파일 주소 앞부분(우리 Supabase 도메인) 검사
insert into public.settings (key, value)
values ('supabase_url', 'https://kjhsduhufwaihhlfdipf.supabase.co')
on conflict (key) do nothing;

create or replace function public.ws_is_storage_url(p_url text, p_path text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(p_path, '') <> ''
     and (
       case when coalesce(public.ws_setting('supabase_url'), '') <> ''
         then coalesce(p_url, '') = rtrim(public.ws_setting('supabase_url'), '/') || '/storage/v1/object/public/ws-files/' || p_path
         else coalesce(p_url, '') ~ '^https://[a-z0-9-]+\.supabase\.co/storage/v1/object/public/ws-files/'
              and right(coalesce(p_url, ''), length('/storage/v1/object/public/ws-files/' || p_path)) = '/storage/v1/object/public/ws-files/' || p_path
       end
     );
$$;

create or replace function public.ws_add_file(p_kind text, p_file jsonb, p_mime text, p_name text, p_folder text, p_who text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  u text := p_file->>'url';
  pth text := p_file->>'path';
  fid uuid;
begin
  if coalesce(pth, '') !~ ('^' || p_kind || '/\d{4}-\d{2}/[a-z0-9]+\.(jpg|png|pdf|xlsx)$')
     or not public.ws_is_storage_url(u, pth) then
    raise exception '파일 정보가 올바르지 않습니다. 다시 해 주세요.';
  end if;
  insert into public.files (kind, file_url, storage_path, mime, file_name, drive_folder, created_by)
  values (p_kind, u, pth, p_mime, p_name, p_folder, p_who) returning id into fid;
  return fid;
end $$;

create or replace function public.ws_check_file(p_qr text, p_file jsonb, p_ext text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(p_file->>'path', '') ~ ('^fire/' || p_qr || '/\d{4}-\d{2}/[a-z0-9]+\.' || p_ext || '$')
     and public.ws_is_storage_url(p_file->>'url', p_file->>'path');
$$;

create or replace function public.ws_eq_file(p_qr text, p_file jsonb)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(p_file->>'path', '') ~ ('^equip/' || p_qr || '/\d{4}-\d{2}/[a-z0-9]+\.jpg$')
     and public.ws_is_storage_url(p_file->>'url', p_file->>'path');
$$;

-- 권한 재확인
revoke all on function public.ws_login_names(), public.ws_login(text, text, text, text, text),
  public.ws_is_storage_url(text, text), public.ws_add_file(text, jsonb, text, text, text, text),
  public.ws_check_file(text, jsonb, text), public.ws_eq_file(text, jsonb),
  public.ws_cad_pin_who_(text), public.ws_at_boss(public.staff, text, jsonb),
  public.ws_att_put(text, text, jsonb, jsonb), public.ws_check_submit(text, jsonb, jsonb),
  public.ws_eq_submit(text, text, jsonb, jsonb), public.ws_backup(text) from public, anon, authenticated;
grant execute on function public.ws_login_names(), public.ws_login(text, text, text, text, text),
  public.ws_att_put(text, text, jsonb, jsonb),
  public.ws_eq_submit(text, text, jsonb, jsonb) to authenticated;
grant execute on function public.ws_check_submit(text, jsonb, jsonb) to anon, authenticated;
grant execute on function public.ws_backup(text) to service_role;
