-- 37 · 오프라인 임시 저장 2차 (결정 222) — Supabase SQL Editor 에 통째로 붙여 넣고 Run. 여러 번 돌려도 안전.
-- 순서: 이 SQL 먼저 → 그다음 바로가기 페이지 파일. (24_offline.sql · 34 까지 돌린 뒤)
--  1) 소화전·공기호흡기 점검: 입력 번호(client_id)로 한 번만, 입력한 시각의 달로 기록
--  2) 공조기 환기온도: 같은 칸은 「더 늦게 입력한 값」이 남음

alter table public.fire_equip_checks add column if not exists client_id text;
create unique index if not exists fire_equip_checks_client_id on public.fire_equip_checks (client_id) where client_id is not null;
alter table public.ahu_temp add column if not exists cell_at jsonb;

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
  at timestamptz := public.ws_entered_at(p_d->>'entered_at');   -- 입력한 시각 (늦게 보내도 입력한 달)
  v_cid text := nullif(btrim(coalesce(p_d->>'client_id', '')), '');
  dup public.fire_equip_checks;
  now_k timestamp := public.ws_entered_at(p_d->>'entered_at') at time zone 'Asia/Seoul';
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
  if v_cid is not null then   -- 같은 입력이 다시 온 것 (응답만 못 받고 다시 보냄)
    select * into dup from public.fire_equip_checks where client_id = v_cid;
    if dup.check_id is not null then
      return jsonb_build_object('ok', true, 'again', true, 'state', dup.state, 'late', dup.late, 'checkId', dup.check_id, 'name', dup.eq_name, 'by', dup.checker, 'at', public.ws_kst(dup.entered_at));
    end if;
  end if;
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
      entered_at = at, late = v_late, client_id = v_cid, overwrite_count = overwrite_count + 1 where check_id = cid;
  else
    perform pg_advisory_xact_lock(hashtext('ws_ec_seq_' || to_char(now_k, 'YYYYMMDD')));
    select coalesce(max(substring(check_id from '-(\d+)$')::int), 0) into seq from public.fire_equip_checks where check_id like 'WS-EC-' || to_char(now_k, 'YYYYMMDD') || '-%';
    cid := 'WS-EC-' || to_char(now_k, 'YYYYMMDD') || '-' || lpad((seq + 1)::text, 3, '0');
    insert into public.fire_equip_checks (check_id, ym, eq_id, kind, floor, eq_name, state, items, checker, entered_at, late, client_id)
    values (cid, v_ym, e.eq_id, e.kind, e.floor, e.name, v_state, its, me.name, at, v_late, v_cid);
  end if;
  perform public.ws_log(me.name, case when old.check_id is not null then public.ws_eq_kind_name(e.kind) || ' 점검 다시 입력' else public.ws_eq_kind_name(e.kind) || ' 점검 입력' end, cid,
                        e.name || ' · ' || v_state || case when v_late then ' · 기한 후' else '' end);
  return jsonb_build_object('ok', true, 'state', v_state, 'late', v_late, 'checkId', cid, 'name', e.name, 'by', me.name, 'at', public.ws_kst(at));
end $$;

drop function if exists public.ws_ahu_save(text, text, jsonb);
create or replace function public.ws_ahu_save(p_token text, p_day text, p_c jsonb, p_at text default null)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  me public.staff := public.ws_auth(p_token);
  d date := public.ws_date(p_day);
  cols text[] := array['out_t12', 'out_t16', 'out_h12', 'out_h16', 'cw_t12', 'cw_t16'];
  nm jsonb := '{"out_t":"외기온도","out_h":"습도","cw_t":"냉수공급온도"}';
  c jsonb := coalesce(p_c, '{}'::jsonb);
  v jsonb := '{}'::jsonb;     -- 숫자로 바꾼 값 (null = 지움)
  tp jsonb := '{}'::jsonb;    -- 공조기 고친 칸
  k text; u text; h text; raw text; n numeric; rg numeric[];
  tt jsonb;
  ca jsonb;   -- 칸마다 마지막 입력 시각
  at_ timestamptz := public.ws_entered_at(p_at);
begin
  if d is null or d > public.ws_work_day() then return jsonb_build_object('ok', false, 'error', '일자가 맞지 않습니다'); end if;
  for k, raw in select key, value from jsonb_each_text(c - 'temps') loop
    if not (k = any (cols)) then return jsonb_build_object('ok', false, 'error', '알 수 없는 칸입니다'); end if;
    raw := btrim(coalesce(raw, ''));
    if raw = '' then v := v || jsonb_build_object(k, null); continue; end if;
    rg := public.ws_ahu_range(k);
    if raw !~ '^-?\d+(\.\d+)?$' or raw::numeric < rg[1] or raw::numeric > rg[2] then
      return jsonb_build_object('ok', false, 'error', (nm->>left(k, 5)) || ' ' || case right(k, 2) when '12' then '11' else right(k, 2) end || ':00 칸은 ' || rg[1] || ' ~ ' || rg[2] || ' 숫자로 넣어 주세요');
    end if;
    v := v || jsonb_build_object(k, round(raw::numeric, 1));
  end loop;
  if jsonb_typeof(c->'temps') = 'object' then
    for u in select jsonb_object_keys(c->'temps') loop
      if not exists (select 1 from public.ahu_unit where no = u and active) then return jsonb_build_object('ok', false, 'error', '공조기 ' || u || '은(는) 목록에 없습니다'); end if;
      if jsonb_typeof(c->'temps'->u) <> 'object' then continue; end if;
      for h, raw in select key, value from jsonb_each_text(c->'temps'->u) loop
        if h not in ('12', '16') then return jsonb_build_object('ok', false, 'error', '점검 시각은 11:00·16:00만 됩니다'); end if;
        raw := btrim(coalesce(raw, ''));
        n := null;
        if raw <> '' then
          if raw !~ '^-?\d+(\.\d+)?$' or raw::numeric < -10 or raw::numeric > 50 then
            return jsonb_build_object('ok', false, 'error', u || ' ' || case h when '12' then '11' else h end || ':00 환기온도는 -10 ~ 50 숫자로 넣어 주세요');
          end if;
          n := round(raw::numeric, 1);
        end if;
        tp := jsonb_set(tp, array[u], coalesce(tp->u, '{}'::jsonb) || jsonb_build_object(h, n));
      end loop;
    end loop;
  end if;
  if v = '{}'::jsonb and tp = '{}'::jsonb then return public.ws_ahu_data(d); end if;
  perform pg_advisory_xact_lock(hashtext('ws_ahu_' || d));
  insert into public.ahu_temp (log_date) values (d) on conflict (log_date) do nothing;
  select temps, coalesce(cell_at, '{}'::jsonb) into tt, ca from public.ahu_temp where log_date = d;
  -- 같은 칸을 더 늦게 입력한 값이 이미 있으면 그 칸은 건너뜀 (먼저 입력하고 늦게 도착한 값)
  for k in select jsonb_object_keys(v) loop
    if (ca->>k)::timestamptz > at_ then v := v - k; else ca := ca || jsonb_build_object(k, at_); end if;
  end loop;
  for u in select jsonb_object_keys(tp) loop
    for h in select jsonb_object_keys(tp->u) loop
      if (ca->>(u || '|' || h))::timestamptz > at_ then tp := tp #- array[u, h]; else ca := ca || jsonb_build_object(u || '|' || h, at_); end if;
    end loop;
  end loop;
  -- 공조기마다 고친 시각만 덮고, 둘 다 비면 그 공조기를 뺌
  for u in select jsonb_object_keys(tp) loop
    tt := jsonb_set(tt, array[u], jsonb_strip_nulls(coalesce(tt->u, '{}'::jsonb) || (tp->u)));
    if tt->u = '{}'::jsonb then tt := tt - u; end if;
  end loop;
  update public.ahu_temp set
    out_t12 = case when v ? 'out_t12' then (v->>'out_t12')::numeric else out_t12 end,
    out_t16 = case when v ? 'out_t16' then (v->>'out_t16')::numeric else out_t16 end,
    out_h12 = case when v ? 'out_h12' then (v->>'out_h12')::numeric else out_h12 end,
    out_h16 = case when v ? 'out_h16' then (v->>'out_h16')::numeric else out_h16 end,
    cw_t12  = case when v ? 'cw_t12'  then (v->>'cw_t12')::numeric  else cw_t12  end,
    cw_t16  = case when v ? 'cw_t16'  then (v->>'cw_t16')::numeric  else cw_t16  end,
    temps = tt,
    cell_at = ca,
    authors = case when me.name = any (authors) then authors else array_append(authors, me.name) end,
    editor = me.name, updated_at = clock_timestamp()
  where log_date = d;
  perform public.ws_log(me.name, '공조기 환기온도 저장', d::text, (select count(*) from jsonb_object_keys(tp)) || '대');
  return public.ws_ahu_data(d);
end $$;

revoke all on function public.ws_ahu_save(text, text, jsonb, text), public.ws_eq_submit(text, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.ws_ahu_save(text, text, jsonb, text), public.ws_eq_submit(text, text, jsonb, jsonb) to authenticated;

notify pgrst, 'reload schema';
