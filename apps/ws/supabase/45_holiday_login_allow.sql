-- ============================================================================
-- 업무지원(WS) · 휴일(휴·비) 직원 앱 접속 허용 (TBM·서명 없이 PIN/지문만으로 접속)
--  · 기존에는 출근현황이 '휴' 또는 '비'인 일반 직원의 로그인을 'block'으로 막았으나,
--    'pin'으로 반환해 TBM 서명 절차 없이 앱을 바로 사용할 수 있도록 변경
--  · 여러 번 실행해도 안전 (create or replace)
-- ============================================================================

create or replace function public.ws_login_mode(p_staff_id text, p_now timestamptz default now())
returns text language plpgsql stable security definer set search_path = public as $$
declare
  me public.staff;
  d date := public.ws_work_day(p_now);
  v_ym text := to_char(d, 'YYYY-MM');
  mine public.roster;
  v text;
begin
  select * into me from public.staff where staff_id = p_staff_id;
  select * into mine from public.roster where ym = v_ym and name = me.name and not deleted order by seq limit 1;
  if not found then return 'sign'; end if;
  v := public.ws_at_value(mine.name, mine.days, d);
  if v = any (array['야','A반','A검진','연','법','병가','전반','휴','비']) then return 'pin'; end if;
  return 'sign';
exception when others then
  return 'sign';   -- 근무표가 이상해도 예전 방식으로
end $$;

revoke all on function public.ws_login_mode(text, timestamptz) from public, anon, authenticated;
