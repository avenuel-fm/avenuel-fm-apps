-- 실행용 SQL: 소화전 월 점검 「4. 소화기」 사진 2장 지원 (1장만 찍어도 저장)
-- 올리는 법: Supabase SQL Editor 에 통째로 붙여 넣고 Run (여러 번 돌려도 안전)

create or replace function public.ws_eq_spec(p_kind text)
returns jsonb language sql immutable set search_path = public as $$
  select case p_kind
    when 'hyd' then '[{"k":"ext","label":"외관","ok":"정상","bad":"이상","hint":"사진 찍기"},
                      {"k":"leak","label":"누수 여부","ok":"누수 없음","bad":"누수 있음","hint":"사진 찍기"},
                      {"k":"clean","label":"청소 상태","ok":"양호","bad":"불량","hint":"사진 찍기"},
                      {"k":"fx","label":"소화기","ok":"정상","bad":"이상","maxPhotos":2,"hint":"소화기 사진 찍기"}]'::jsonb
    when 'com' then '[{"k":"gauge","label":"압력계 사진","ok":"촬영 완료","bad":"이상","photoOnly":true,"gauge":true,"hint":"압력계 사진 찍기"},
                      {"k":"state","label":"상태","ok":"이상 없음","bad":"이상 있음","noPhoto":true}]'::jsonb
    else '[{"k":"can","label":"용기","ok":"촬영 완료","bad":"이상","photoOnly":true,"hint":"용기 사진 찍기"},
            {"k":"mask","label":"면체","ok":"촬영 완료","bad":"이상","photoOnly":true,"hint":"면체 사진 찍기"}]'::jsonb
  end;
$$;

create or replace function public.ws_eq_detail(p_token text, p_check_id text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare c public.fire_equip_checks;
begin
  perform public.ws_auth(p_token);
  select * into c from public.fire_equip_checks where check_id = p_check_id and not deleted;
  if c.check_id is null then return jsonb_build_object('ok', false, 'error', '입력 내용을 찾지 못했습니다.'); end if;
  return jsonb_build_object('ok', true, 'name', c.eq_name, 'floor', c.floor, 'kind', c.kind, 'kindName', public.ws_eq_kind_name(c.kind), 'ym', c.ym,
    'state', c.state, 'at', public.ws_kst(c.entered_at), 'late', c.late, 'by', coalesce(c.checker, ''),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('k', t.i->>'k', 'label', x.sp->>'label', 'bad', coalesce((t.i->>'bad')::boolean, false),
                'text', case when coalesce((t.i->>'bad')::boolean, false) then x.sp->>'bad' else x.sp->>'ok' end,
                'memo', coalesce(t.i->>'memo', ''), 'noPhoto', coalesce((x.sp->>'noPhoto')::boolean, false), 'photo', public.ws_file_url(nullif(t.i->>'photo', '')::uuid), 'photo2', public.ws_file_url(nullif(t.i->>'photo2', '')::uuid)) order by t.n), '[]'::jsonb)
              from jsonb_array_elements(c.items) with ordinality t(i, n)
              left join lateral (select s as sp from jsonb_array_elements(public.ws_eq_spec(c.kind) || public.ws_eq_spec_legacy(c.kind)) s where s->>'k' = t.i->>'k' limit 1) x on true));
end $$;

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
    if coalesce((s->>'noPhoto')::boolean, false) then continue; end if;   -- 사진 없는 항목 (공용부 소화기 「상태」)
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

revoke all on function public.ws_eq_spec(text), public.ws_eq_detail(text, text), public.ws_eq_submit(text, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.ws_eq_detail(text, text), public.ws_eq_submit(text, text, jsonb, jsonb) to authenticated;
