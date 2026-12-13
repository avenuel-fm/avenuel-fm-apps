-- 36 습도는 새로 읽은 값으로 바꿈: 아침에 읽은 습도가 오후 1시 뒤에도 남던 것. 다른 날씨 칸은 그대로 빈 칸만 채움.
-- 습도 칸은 직원이 직접 쓰는 곳이 없어 덮어써도 됨. 여러 번 실행해도 됨.
create or replace function public.ws_log_weather(p_day date, p_w jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  num text[] := array['최저', '최고', '최고풍속', '미세먼지', '습도'];   -- 습도 = 공조기 환기온도 머리용 (12_ahu.sql 이 humidity 칸을 더함, 결정 128)
  k text;
  v jsonb := '{}'::jsonb;
  wx text := nullif(public.ws_clean(p_w->>'날씨', 10), '');
  grade text := nullif(p_w->>'미세먼지등급', '');
  r public.daily_log;
  filled text[] := '{}';
begin
  if p_day is null then raise exception '일자가 없습니다'; end if;
  foreach k in array num loop
    v := v || jsonb_build_object(k, case when btrim(coalesce(p_w->>k, '')) ~ '^-?\d+(\.\d+)?$' then (p_w->>k)::numeric end);
  end loop;
  if grade is not null and grade not in ('좋음', '보통', '나쁨', '매우나쁨') then grade := null; end if;
  perform pg_advisory_xact_lock(hashtext('ws_log_' || p_day));   -- 일지 저장(ws_log_save_)과 같은 자물쇠
  select * into r from public.daily_log where log_date = p_day;
  if wx is not null and r.weather is null then filled := array_append(filled, '날씨'); end if;
  if v->>'최저' is not null and r.t_min is null then filled := array_append(filled, '최저'); end if;
  if v->>'최고' is not null and r.t_max is null then filled := array_append(filled, '최고'); end if;
  if v->>'최고풍속' is not null and r.wind_max is null then filled := array_append(filled, '최고풍속'); end if;
  if v->>'미세먼지' is not null and r.pm is null then filled := array_append(filled, '미세먼지'); end if;
  if grade is not null and r.pm_grade is null then filled := array_append(filled, '미세먼지등급'); end if;
  if v->>'습도' is not null and r.humidity is distinct from (v->>'습도')::numeric then filled := array_append(filled, '습도'); end if;
  if cardinality(filled) = 0 then return jsonb_build_object('ok', true, 'filled', '[]'::jsonb); end if;
  insert into public.daily_log as t (log_date, weather, t_min, t_max, wind_max, pm, pm_grade, humidity, weather_source)
  values (p_day, wx, (v->>'최저')::numeric, (v->>'최고')::numeric, (v->>'최고풍속')::numeric, (v->>'미세먼지')::numeric, grade, (v->>'습도')::numeric, '네이버')
  on conflict (log_date) do update set
    weather = coalesce(t.weather, excluded.weather), t_min = coalesce(t.t_min, excluded.t_min), t_max = coalesce(t.t_max, excluded.t_max),
    wind_max = coalesce(t.wind_max, excluded.wind_max), pm = coalesce(t.pm, excluded.pm), pm_grade = coalesce(t.pm_grade, excluded.pm_grade),
    humidity = coalesce(excluded.humidity, t.humidity), weather_source = '네이버';
  perform public.ws_log('예약 작업', '종합업무일지 날씨', p_day::text, array_to_string(filled, ','));
  return jsonb_build_object('ok', true, 'filled', to_jsonb(filled));
end $$;
revoke all on function public.ws_log_weather(date, jsonb) from public, anon, authenticated;
grant execute on function public.ws_log_weather(date, jsonb) to service_role;
