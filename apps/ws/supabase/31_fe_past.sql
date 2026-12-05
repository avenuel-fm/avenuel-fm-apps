-- 31. 소화기 QR: 로그인 안 한 사람에게 보여 줄 지난 점검 내용 (결정 446). 05 · 30 다음에 실행. 여러 번 실행해도 됨
-- 사진·서명은 내보내지 않음 = 점검월 · 상태 · 상태입력 글자만 (최근 12개월)
create or replace function public.ws_check_past(p_qr text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  f public.fire_ext := public.ws_fe_by_qr(p_qr);
  now_k timestamp := now() at time zone 'Asia/Seoul';
  cur_ym text := to_char(now_k, 'YYYY-MM');
  w_end int := public.ws_set_num('점검마감일', 5)::int;
  first_ym text;
begin
  if f.fe_id is null then return jsonb_build_object('ok', false, 'error', '등록되지 않았거나 삭제된 QR입니다.'); end if;
  first_ym := least(to_char(coalesce(f.created_at, now()) at time zone 'Asia/Seoul', 'YYYY-MM'),
                    (select min(ym) from public.fire_checks where fe_id = f.fe_id and not deleted));
  return jsonb_build_object('ok', true, 'rows', (select coalesce(jsonb_agg(r order by r->>'ym' desc), '[]'::jsonb) from (
    select jsonb_build_object('ym', m.ym,
      'state', case when c.check_id is not null then case when c.state = '이상있음' then 'bad' else 'ok' end
                    when m.ym = cur_ym and extract(day from now_k)::int <= w_end then 'wait' else 'miss' end,
      'day', case when c.check_id is null then '' else to_char(c.entered_at at time zone 'Asia/Seoul', 'MM-DD') end,
      'late', coalesce(c.late, false), 'text', coalesce(c.state_text, '')) r
    from (select to_char(date_trunc('month', now_k) - make_interval(months => n), 'YYYY-MM') ym from generate_series(0, 11) n) m
    left join lateral (select * from public.fire_checks x where x.fe_id = f.fe_id and x.ym = m.ym and not x.deleted order by x.entered_at desc limit 1) c on true
    where m.ym >= first_ym) q));
end $$;

revoke all on function public.ws_check_past(text) from public;
grant execute on function public.ws_check_past(text) to anon, authenticated;
