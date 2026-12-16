-- ============================================================================
-- 업무지원(WS) 지도 — 사용자 PNG 공유 레이어 업로드 권한 (소장 · 부소장 · 관리자)
-- 실행: SQL Editor에 통째로 붙여 넣고 Run (여러 번 돌려도 안전)
--
--  · 일반 도면 편집 권한(ws_map_can_edit: 소장·부소장·파트장·옵저버)은 그대로 유지
--  · 공유 사용자 레이어(lotte_png_*) 저장·삭제만 소장·부소장·관리자 등급으로 별도 제어
-- ============================================================================
create or replace function public.ws_map_can_upload_layer(p_role text)
returns boolean language sql immutable set search_path = public as $$
  select coalesce(p_role in ('소장', '부소장', '관리자'), false);
$$;

create or replace function public.ws_map_load(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me public.staff := public.ws_auth(p_token);
begin
  perform public.ws_menu_guard(me.role, 'map');
  return jsonb_build_object(
    'ok', true,
    'role', me.role,
    'canEdit', public.ws_map_can_edit(me.role),
    'canUploadLayer', public.ws_map_can_upload_layer(me.role),
    'isBoss', me.role = '소장',
    'canRestore', me.role in ('소장', '부소장', '파트장'),
    'kv', (select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from public.map_kv),
    'vers', (select coalesce(jsonb_object_agg(k, public.ws_ver(updated_at)), '{}'::jsonb) from public.map_kv),
    'urls', (select coalesce(jsonb_object_agg(building, f), '{}'::jsonb)
             from (select building, jsonb_object_agg(code, svg_url) f from public.map_floor group by building) x),
    'bases', (select coalesce(jsonb_object_agg(k, sha), '{}'::jsonb)
              from (select distinct on (k) k, sha from public.map_hist where k like 'lotte\_base\_svg\_%' order by k, at desc) b)
  );
end $$;

create or replace function public.ws_map_save(p_token text, p_k text, p_v text, p_ver text)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  me public.staff := public.ws_auth(p_token);
  cur public.map_kv;
  nv text;
  is_png boolean := coalesce(p_k, '') like 'lotte\_png\_%';
begin
  if is_png then
    if not public.ws_map_can_upload_layer(me.role) then
      return jsonb_build_object('ok', false, 'error', '사용자 레이어 업로드는 소장·부소장·관리자만 할 수 있습니다');
    end if;
  else
    if not public.ws_map_can_edit(me.role) then
      return jsonb_build_object('ok', false, 'error', '지도는 소장·부소장·파트장·옵저버만 고칠 수 있습니다');
    end if;
  end if;
  if coalesce(p_k, '') !~ '^lotte_[A-Za-z0-9_]+$' or p_k like 'lotte\_base\_svg\_%' or length(p_k) > 80 then
    return jsonb_build_object('ok', false, 'error', '저장 칸 이름이 맞지 않습니다');
  end if;
  if length(p_v) > 5000000 then return jsonb_build_object('ok', false, 'error', '도면이 너무 큽니다 (5MB 넘음)'); end if;
  perform pg_advisory_xact_lock(hashtext('map_' || p_k));
  select * into cur from public.map_kv where k = p_k;
  if public.ws_ver(cur.updated_at) <> coalesce(p_ver, '') then
    return jsonb_build_object('ok', false, 'conflict', true, 'by', coalesce(cur.editor, ''),
      'error', '그사이 ' || coalesce(nullif(cur.editor, ''), '다른 사람') || '님이 이 층을 고쳤습니다. 새로 불러옵니다.');
  end if;
  if p_v is null then
    delete from public.map_kv where k = p_k;
    nv := '';
  else
    insert into public.map_kv (k, v, editor, updated_at) values (p_k, p_v, me.name, clock_timestamp())
    on conflict (k) do update set v = excluded.v, editor = excluded.editor, updated_at = excluded.updated_at
    returning public.ws_ver(updated_at) into nv;
  end if;
  perform public.ws_map_hist_put(p_k, p_v, me.name);
  return jsonb_build_object('ok', true, 'ver', nv);
end $$;

revoke all on function public.ws_map_can_upload_layer(text) from public, anon, authenticated;
grant execute on function public.ws_map_load(text), public.ws_map_save(text, text, text, text) to authenticated;
