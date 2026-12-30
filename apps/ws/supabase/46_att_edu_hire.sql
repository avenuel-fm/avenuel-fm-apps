-- ============================================================================
-- 업무지원(WS) · 출근현황 '교육' 상태 추가 및 '입사' 주간 근무 처리
--  · '교육': 당일 상태 변경(ws_att_fix) 허용 목록에 추가
--  · '입사': 화면에서 '근무'로 표시하며 주간 근무 인원(ws_at_is_day)에 포함
--  · 여러 번 실행해도 안전 (create or replace)
-- ============================================================================

create or replace function public.ws_at_is_day(v text)
returns boolean language sql immutable set search_path = public as $$
  select coalesce(v, '') in ('', '9-7', '입사') or coalesce(v, '') ~ '^[AP](반|검진)$|^[전후]반$';
$$;

create or replace function public.ws_att_fix(p_token text, p_date text, p_name text, p_value text)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  me public.staff := public.ws_auth(p_token);
  d date := public.ws_date(p_date);
  p public.roster;
begin
  if d is null then return jsonb_build_object('ok', false, 'error', '날짜 형식이 맞지 않습니다'); end if;
  if not (coalesce(p_value, '-') = any (array['', '9-7', '휴', '연', '법', '야', '비', '병가', '교육', 'A반', 'P반', 'A검진', 'P검진', '(되돌림)'])) then
    return jsonb_build_object('ok', false, 'error', '고를 수 없는 상태입니다');
  end if;
  select * into p from public.roster where ym = to_char(d, 'YYYY-MM') and not deleted and coalesce(name, '') <> '' and name = p_name order by seq limit 1;
  if p.ym is null then return jsonb_build_object('ok', false, 'error', '그 달 근무표에 없는 이름입니다'); end if;
  if not public.ws_at_can_fix(me, d) then return jsonb_build_object('ok', false, 'error', '소장·부소장·총무·파트장·그날 야간 근무자만 고칠 수 있습니다'); end if;
  insert into public.roster_changes (day, name, old_value, new_value, changed_by, changed_at)
  values (d, p_name, public.ws_at_value(p.name, p.days, d), p_value, me.name, clock_timestamp());
  perform public.ws_log(me.name, '출근현황 고침', d::text, p_name || ' → ' || coalesce(nullif(p_value, ''), '출근'));
  return public.ws_att_data(me, p_date);
end $$;

revoke all on function public.ws_at_is_day(text), public.ws_att_fix(text, text, text, text) from public, anon, authenticated;
grant execute on function public.ws_att_fix(text, text, text, text) to authenticated, anon;
