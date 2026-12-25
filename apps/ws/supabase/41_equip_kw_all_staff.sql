-- ============================================================================
-- 업무지원(WS) · 환경설정 「장비 전력 · 단가」 전 계정 개방 (결정 554)
--  · 환경설정에서 모든 직원이 장비 전력·단가, 저장 대기, 지문 로그인, 이 기기를 볼 수 있도록
--    ws_equip_kw_get / ws_equip_kw_save 의 권한 검사를 ws_boss → ws_auth 로 완화
--  · 여러 번 실행해도 안전 (create or replace)
-- ============================================================================

create or replace function public.ws_equip_kw_get(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.ws_auth(p_token);
  return jsonb_build_object('ok', true, 'price', public.ws_power_price(), 'hvac', public.ws_equip_units('hvac'), 'curtain', public.ws_equip_units('curtain'));
end $$;

create or replace function public.ws_equip_kw_save(p_token text, p_d jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  me public.staff := public.ws_auth(p_token);
  k text; v text; nv numeric;
begin
  if p_d ? 'price' then
    v := btrim(coalesce(p_d->>'price', ''));
    if v <> '' and (v !~ '^\d+(\.\d+)?$' or v::numeric > 10000) then return jsonb_build_object('ok', false, 'error', '단가는 0 ~ 10000 숫자(원/kWh)로 넣어 주세요'); end if;
    insert into public.settings (key, value) values ('전력단가', v) on conflict (key) do update set value = excluded.value;
  end if;
  for k, v in select key, value from jsonb_each_text(coalesce(p_d->'hvac', '{}'::jsonb)) union all select key, value from jsonb_each_text(coalesce(p_d->'curtain', '{}'::jsonb)) loop
    v := btrim(coalesce(v, ''));
    if v <> '' and (v !~ '^\d+(\.\d+)?$' or v::numeric > 1000) then return jsonb_build_object('ok', false, 'error', k || ' 전력은 0 ~ 1000 숫자(kW)로 넣어 주세요'); end if;
    nv := nullif(v, '')::numeric;
    if exists (select 1 from public.ahu_unit where no = k) then update public.ahu_unit set kw = nv where no = k;
    elsif exists (select 1 from public.curtain_unit where key = k) then update public.curtain_unit set kw = nv where key = k;
    else return jsonb_build_object('ok', false, 'error', '장비 ' || k || '은(는) 목록에 없습니다'); end if;
  end loop;
  perform public.ws_log(me.name, '장비 전력·단가 저장', '', '');
  return public.ws_equip_kw_get(p_token);
end $$;

revoke all on function public.ws_equip_kw_get(text), public.ws_equip_kw_save(text, jsonb) from public, anon, authenticated;
grant execute on function public.ws_equip_kw_get(text), public.ws_equip_kw_save(text, jsonb) to authenticated;
