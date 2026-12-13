-- ============================================================================
-- 36 · 로그인 없는 QR 소화기 점검의 입력 시각은 3일 전까지만 인정 (점검 10번)
--  · 전에는 40일 전까지 보낸 시각을 그대로 믿어 「기한 후」 표시를 피할 수 있었음
--  · 3일이 넘은 시각은 서버가 받은 지금 시각으로 기록. 로그인한 직원의 오프라인 입력(40일)은 그대로
--  · 34_p1_security_locks.sql 의 ws_check_submit 에서 v_at 한 줄만 바꾼 것 (권한은 그대로 유지)
-- 올리는 법: Supabase SQL Editor 에 통째로 붙여 넣고 Run (여러 번 돌려도 됨)
-- ============================================================================
create or replace function public.ws_check_submit(p_qr text, p_d jsonb, p_files jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  f public.fire_ext := public.ws_fe_by_qr(p_qr);
  v_state text := case when p_d->>'state' = '이상있음' then '이상있음' else '이상없음' end;
  missing text[] := '{}';
  v_at timestamptz := (select case when e < now() - interval '3 days' then now() else e end from public.ws_entered_at(p_d->>'entered_at') e);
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
