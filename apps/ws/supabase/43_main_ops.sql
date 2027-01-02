-- ============================================================================
-- 업무지원(WS) 메인 통합 운영 (1·4·6·7·8번)
--   · 교대 인수인계 (주간/야간 + 항목 편집)
--   · 이상 징후 자동 교차 감지기 (확인 처리)
--   · 월말 결산 보고서 (매월 마지막 주 화요일 오픈)
--   · 최근 90일 반복 고장 TOP 5 & 타임라인
--   · 외주·협력업체 작업 캘린더 & 당일 층별 현황판
-- ============================================================================

alter table public.cs_sites add column if not exists dw_store_id text not null default '';

create table if not exists public.ws_handover_cfg (
  id         int primary key default 1,
  items      jsonb not null default '[]'::jsonb,
  updated_by text not null default '',
  updated_at timestamptz not null default now()
);
alter table public.ws_handover_cfg enable row level security;
revoke all on public.ws_handover_cfg from anon, authenticated;

create table if not exists public.ws_handover_log (
  work_day date not null,
  shift    text not null check (shift in ('주간', '야간')),
  memo     text not null default '',
  acked_by text not null default '',
  acked_at timestamptz,
  primary key (work_day, shift)
);
alter table public.ws_handover_log enable row level security;
revoke all on public.ws_handover_log from anon, authenticated;

create table if not exists public.ws_anomaly_ack (
  ack_date date not null,
  item_key text not null,
  cat      text not null default '',
  txt      text not null default '',
  acked_by text not null default '',
  acked_at timestamptz not null default now(),
  primary key (ack_date, item_key)
);
alter table public.ws_anomaly_ack add column if not exists cat text not null default '';
alter table public.ws_anomaly_ack add column if not exists txt text not null default '';
alter table public.ws_anomaly_ack enable row level security;
revoke all on public.ws_anomaly_ack from anon, authenticated;

-- 기존 기록 중 분류·내용이 비어 있는 항목 백필 (mt: / eh: / df: / clim:)
update public.ws_anomaly_ack a
   set cat = case
               when a.cat <> '' then a.cat
               when a.item_key like 'mt:%' then '계량기 고장'
               when a.item_key like 'eh:%' then '기한 임박'
               when a.item_key like 'df:%' then '하자 기한'
               when a.item_key like 'clim:%' then '온습도 이상'
               when a.item_key like 'fr:%' then '화재 레이더'
               else a.cat
             end,
       txt = case
               when a.txt <> '' then a.txt
               when a.item_key like 'mt:%' then coalesce(
                 (select coalesce(s->>'name', '매장') || ' ' || coalesce(m->>'t', '') || ' 계량기 "고장" 체크됨'
                    from (select stores from public.meter_reads where kind = 'water' order by ym desc limit 1) mr,
                         jsonb_array_elements(mr.stores) s,
                         jsonb_array_elements(s->'meters') m
                   where coalesce(s->>'k', '') = split_part(a.item_key, ':', 2)
                     and coalesce(m->>'k', '') = split_part(a.item_key, ':', 3)
                   limit 1),
                 '계량기 "고장" 체크됨 (' || split_part(a.item_key, ':', 2) || ')')
               when a.item_key like 'eh:%' then coalesce(
                 (select 'POPUP ' || store_name || ' 전열필증 만료' || coalesce(' (' || to_char(popup_end, 'YYYY-MM-DD') || ')', '')
                    from public.eh_stores where es_id = split_part(a.item_key, ':', 2) limit 1),
                 'POPUP 전열필증 만료 (' || split_part(a.item_key, ':', 2) || ')')
               when a.item_key like 'df:%' then coalesce(
                 (select coalesce(items->0->>'n', '매장') || ' 하자 처리기한 임박' || coalesce(' (' || to_char(due_day, 'MM-DD') || ')', '')
                    from public.dw_defect where hj_id = split_part(a.item_key, ':', 2) limit 1),
                 '하자 처리기한 임박 (' || split_part(a.item_key, ':', 2) || ')')
               when a.item_key like 'clim:%' then split_part(a.item_key, ':', 2) || ' ' || split_part(a.item_key, ':', 3) || ' 불쾌지수 이상'
               else a.txt
             end
 where a.cat = '' or a.txt = '';

create or replace function public.ws_ops_summary(p_token text, p_ym text default '')
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  me public.staff := public.ws_auth(p_token);
  wd date := public.ws_work_day();
  kst_today date := (now() at time zone 'Asia/Seoul')::date;
  cur_ym text := to_char(kst_today, 'YYYY-MM');
  cur_month_end date := (date_trunc('month', kst_today) + interval '1 month - 1 day')::date;
  cur_month_cutoff date := cur_month_end - 1;
  -- 월말 결산 수집 기준: 매월 마지막 날 1일 전 (말일 1일 전~말일은 당월 기준, 그 이전은 직전 월 말일 1일 전 기준)
  mc_start date := case when kst_today >= cur_month_cutoff then date_trunc('month', kst_today)::date
                        else (date_trunc('month', kst_today) - interval '1 month')::date end;
  mc_end date := case when kst_today >= cur_month_cutoff then cur_month_end
                      else (date_trunc('month', kst_today) - interval '1 day')::date end;
  mc_cutoff date := mc_end - 1;
  mc_ym text := to_char(mc_start, 'YYYY-MM');
  v_ym text := case when coalesce(p_ym, '') ~ '^\d{4}-(0[1-9]|1[0-2])$' then p_ym else to_char(wd, 'YYYY-MM') end;
  ym_start date := to_date(v_ym || '-01', 'YYYY-MM-DD');
  ym_end date := (date_trunc('month', ym_start) + interval '1 month - 1 day')::date;
  cs_cnt int := 0;
  cs_bad int := 0;
  cfg_items jsonb;
  ho_day record;
  ho_night record;
  cnt_day int := 0; cnt_night int := 0; cnt_risk int := 0; cnt_df int := 0; cnt_pop int := 0;
  anomalies jsonb := '[]'::jsonb;
  a1 jsonb; a2 jsonb; a3 jsonb; a4 jsonb; a5 jsonb := '[]'::jsonb;
  m_water int := 0; m_elec int := 0; m_ahu int := 0; m_eh int := 0;
  top5 jsonb := '[]'::jsonb;
  cal jsonb := '[]'::jsonb;
  dw_sched jsonb := '[]'::jsonb;
  ho_hist jsonb := '[]'::jsonb;
  ano_hist jsonb := '[]'::jsonb;
  fire_radar jsonb := '[]'::jsonb;
  monthly_rep jsonb := '{}'::jsonb;
  live_board jsonb := '{}'::jsonb;
  m_fire_tot int := 0; m_fire_done int := 0; m_fire_bad int := 0;
  m_cs_cnt int := 0; m_cs_bad int := 0; m_tbm_days int := 0; m_log_days int := 0;
  m_eh_li int := 0; m_ano_ack int := 0; m_dw_day int := 0; m_dw_night int := 0; m_df_cnt int := 0;
  v_paper int := 0; v_fire_pct int := 0;
begin
  select count(*)::int into cs_cnt from public.cs_sites where active = true;
  select coalesce(sum(coalesce(n_bad, 0)), 0)::int into cs_bad from public.cs_checks where not deleted and check_day = wd;

  select items into cfg_items from public.ws_handover_cfg where id = 1;
  if cfg_items is null or jsonb_typeof(cfg_items) <> 'array' or jsonb_array_length(cfg_items) = 0 then
    cfg_items := jsonb_build_array(
      jsonb_build_object('id', 'work', 'name', '주·야간 작업내역', 'on', true),
      jsonb_build_object('id', 'risk', 'name', '위험작업신청서', 'on', true),
      jsonb_build_object('id', 'defect', 'name', '미처리 하자 점검', 'on', true),
      jsonb_build_object('id', 'eh', 'name', 'POPUP 필증 기한', 'on', true),
      jsonb_build_object('id', 'memo', 'name', '직접 전달 메모', 'on', true)
    );
  end if;

  select * into ho_day from public.ws_handover_log where work_day = wd and shift = '주간';
  select * into ho_night from public.ws_handover_log where work_day = wd and shift = '야간';
  select count(*)::int into cnt_day from public.dw_day where work_day = wd and not deleted;
  select count(*)::int into cnt_night from public.dw_night where work_day = wd and not deleted;
  select count(*)::int into cnt_risk from public.rw_photos where photo_day = wd and not deleted;
  select count(*)::int into cnt_df from public.dw_defect where not deleted and due_day >= wd and due_day <= wd + 3;
  select count(*)::int into cnt_pop from public.eh_stores where active = true and floor = 'POPUP' and popup_end is not null and popup_end between wd and wd + 3;

  -- 4번 이상 징후 (당일 확인 완료된 건 제외)
  select coalesce(jsonb_agg(jsonb_build_object(
    'key', 'clim:' || r.floor || ':' || r.zone,
    'cat', '온습도 이상',
    'txt', r.floor || ' ' || r.zone || ' 불쾌지수 ' || round(r.di::numeric, 1) || ' (불쾌)',
    'go', 'clim',
    'err', true
  )), '[]'::jsonb) into a1
    from (
      select distinct on (floor, zone) floor, zone, di
        from public.climate_record
       where log_date = wd and di >= 78
       order by floor, zone, measured_at desc
    ) r
   where not exists (select 1 from public.ws_anomaly_ack a where a.ack_date = wd and a.item_key = 'clim:' || r.floor || ':' || r.zone);

  select coalesce(jsonb_agg(jsonb_build_object(
    'key', 'mt:' || coalesce(s->>'k', '') || ':' || coalesce(m->>'k', ''),
    'cat', '계량기 고장',
    'txt', coalesce(s->>'name', '매장') || ' ' || coalesce(m->>'t', '') || ' 계량기 "고장" 체크됨',
    'go', 'meter',
    'err', true
  )), '[]'::jsonb) into a2
    from (select stores from public.meter_reads where kind = 'water' order by ym desc limit 1) mr,
         jsonb_array_elements(mr.stores) s,
         jsonb_array_elements(s->'meters') m
   where coalesce((m->>'broken')::boolean, false) = true
     and not exists (select 1 from public.ws_anomaly_ack a where a.item_key = 'mt:' || coalesce(s->>'k', '') || ':' || coalesce(m->>'k', ''));

  select coalesce(jsonb_agg(jsonb_build_object(
    'key', 'eh:' || es_id,
    'cat', '기한 임박',
    'txt', 'POPUP ' || store_name || ' 전열필증 만료 (' || to_char(popup_end, 'YYYY-MM-DD') || ')',
    'go', 'eh',
    'err', false
  )), '[]'::jsonb) into a3
    from public.eh_stores
   where active = true and floor = 'POPUP' and popup_end is not null and popup_end <= wd + 3
     and not exists (select 1 from public.ws_anomaly_ack a where a.item_key = 'eh:' || es_id);

  select coalesce(jsonb_agg(jsonb_build_object(
    'key', 'df:' || hj_id,
    'cat', '하자 기한',
    'txt', coalesce(items->0->>'n', '매장') || ' 하자 처리기한 임박 (' || to_char(due_day, 'MM-DD') || ')',
    'go', 'df',
    'err', false
  )), '[]'::jsonb) into a4
    from public.dw_defect
   where not deleted and due_day between wd and wd + 2
     and not exists (select 1 from public.ws_anomaly_ack a where a.item_key = 'df:' || hj_id);

  begin
    select coalesce(jsonb_agg(jsonb_build_object(
      'key', 'th:' || t.id,
      'cat', '열화상',
      'txt', trim(coalesce(t.floor, '') || ' ' || t.panel_name) || ' 이상온도 (ΔT ' || to_char(round((greatest(t.r_temp, t.s_temp, t.t_temp, t.n_temp) - least(t.r_temp, t.s_temp, t.t_temp, t.n_temp))::numeric, 1), 'FM990.0') || '℃ · 최고 ' || to_char(round(greatest(t.r_temp, t.s_temp, t.t_temp, t.n_temp)::numeric, 1), 'FM990.0') || '℃)',
      'go', 'thtrend',
      'err', true
    )), '[]'::jsonb) into a5
      from (
        select distinct on (panel_name)
               id, floor, panel_name, r_temp, s_temp, t_temp, n_temp
          from public.ws_thermal_trend
         order by panel_name, check_ym desc, id desc
      ) t
     where (
       (greatest(t.r_temp, t.s_temp, t.t_temp, t.n_temp) - least(t.r_temp, t.s_temp, t.t_temp, t.n_temp)) >= 5.0
       or greatest(t.r_temp, t.s_temp, t.t_temp, t.n_temp) >= 60.0
     )
       and not exists (select 1 from public.ws_anomaly_ack a where a.item_key = 'th:' || t.id);
  exception when undefined_table then
    a5 := '[]'::jsonb;
  end;

  anomalies := a1 || a2 || a3 || a4 || a5;

  -- 6번 월말 결산 (상시 열람 · 매월 마지막 날 1일 전 기준 수집)
  select coalesce((select jsonb_array_length(mr2.stores) from public.meter_reads mr2 where mr2.kind = 'water' and mr2.ym = mc_ym), 0) into m_water;
  select coalesce((select jsonb_array_length(mr3.stores) from public.meter_reads mr3 where mr3.kind = 'elec' and mr3.ym = mc_ym), 0) into m_elec;
  select count(*)::int into m_ahu from public.ahu_temp where log_date between mc_start and mc_cutoff;
  select count(*)::int into m_eh from public.eh_devices where active = true;

  -- 1번 화재 위험 체크 (소화기 매월 1~5일 미완료 매장 중심 + 리튬·POPUP·위험작업·공사장 중첩 / 전열기 고부하 삭제)
  select coalesce(jsonb_agg(jsonb_build_object(
    'key', 'fr:' || fl || ':' || st,
    'floor', fl,
    'store', st,
    'level', case when cnt >= 2 or n_bad > 0 then '상' else '중' end,
    'score', cnt,
    'reasons', reasons
  ) order by (case when cnt >= 2 or n_bad > 0 then 0 else 1 end), cnt desc, fl, st), '[]'::jsonb) into fire_radar
    from (
      with st_fe as (
        select upper(btrim(coalesce(fe.floor, ''))) as fl,
               coalesce(nullif(btrim(fe.store_name), ''), upper(btrim(coalesce(fe.floor, ''))) || ' 공용') as st,
               count(*) filter (where fc.check_id is null)::int as n_unck,
               count(*) filter (where fc.state = '이상있음')::int as n_bad
          from public.fire_ext fe
          left join public.fire_checks fc on fc.fe_id = fe.fe_id and fc.ym = cur_ym and not fc.deleted
         where fe.active = true and coalesce(fe.floor, '') <> ''
         group by 1, 2
        having count(*) filter (where fc.check_id is null or fc.state = '이상있음') > 0
      ),
      st_eh as (
        select upper(btrim(coalesce(s.floor, ''))) as fl,
               btrim(coalesce(s.store_name, '')) as st,
               bool_or(coalesce(d.lithium, false)) as has_li,
               bool_or(s.floor = 'POPUP' and s.popup_end is not null and s.popup_end <= wd + 3) as has_pop
          from public.eh_stores s
          left join public.eh_devices d on d.es_id = s.es_id and d.active = true
         where s.active = true and coalesce(s.floor, '') <> '' and coalesce(btrim(s.store_name), '') <> ''
         group by 1, 2
      ),
      fl_rw as (
        select upper(btrim(coalesce(floor, ''))) as fl, count(*)::int as n
          from public.rw_photos
         where not deleted and photo_day = wd and coalesce(floor, '') <> ''
         group by 1
      ),
      fl_cs as (
        select upper(btrim(coalesce(substring(cs.name from '^([Bb]\d+|[1-9]0?[Ff]|POPUP)'), ''))) as fl,
               sum(coalesce(ck.n_bad, 0))::int as n_bad
          from public.cs_checks ck
          join public.cs_sites cs on cs.cs_id = ck.cs_id
         where not ck.deleted and ck.check_day = wd and coalesce(ck.n_bad, 0) > 0
         group by 1
      ),
      all_st as (
        select fl, st from st_fe
        union
        select fl, st from st_eh where has_li or has_pop
      ),
      eval as (
        select a.fl,
               a.st,
               coalesce(fe.n_unck, 0) as n_unck,
               coalesce(fe.n_bad, 0) as n_bad,
               array_remove(array[
                 case when coalesce(fe.n_unck, 0) > 0 then '소화기 1~5일 미점검(' || fe.n_unck || '대)' end,
                 case when coalesce(fe.n_bad, 0) > 0 then '소화기 이상(' || fe.n_bad || '대)' end,
                 case when coalesce(eh.has_li, false) then '리튬배터리 전열기 사용' end,
                 case when coalesce(eh.has_pop, false) then 'POPUP 전열필증 기한 임박' end,
                 case when coalesce(rw.n, 0) > 0 then '당일 위험작업(' || rw.n || '건)' end,
                 case when coalesce(cs.n_bad, 0) > 0 then '공사장 점검 미흡(' || cs.n_bad || '건)' end
               ], null) as r_arr
          from all_st a
          left join st_fe fe on fe.fl = a.fl and fe.st = a.st
          left join st_eh eh on eh.fl = a.fl and eh.st = a.st
          left join fl_rw rw on rw.fl = a.fl
          left join fl_cs cs on cs.fl = a.fl
      )
      select fl, st, n_bad, cardinality(r_arr)::int as cnt, to_jsonb(r_arr) as reasons
        from eval
       where (n_unck > 0 or n_bad > 0 or cardinality(r_arr) >= 2)
         and not exists (select 1 from public.ws_anomaly_ack ak where ak.ack_date = wd and ak.item_key = 'fr:' || fl || ':' || st)
    ) r;

  -- 4번 월간 안전·예방 성과 요약 & 30번 실시간 안전 현황판 집계 (말일 1일 전 기준)
  select count(*)::int into m_fire_tot from public.fire_ext where active = true;
  select count(distinct fc.fe_id)::int, count(*) filter (where fc.state = '이상있음')::int
    into m_fire_done, m_fire_bad
    from public.fire_checks fc
   where fc.ym = mc_ym and not fc.deleted
     and (fc.entered_at is null or (fc.entered_at at time zone 'Asia/Seoul')::date <= mc_cutoff);
  select count(*)::int, coalesce(sum(coalesce(n_bad, 0)), 0)::int into m_cs_cnt, m_cs_bad
    from public.cs_checks where not deleted and check_day between mc_start and mc_cutoff;
  select count(distinct work_day)::int into m_tbm_days from public.tbm where not deleted and work_day between mc_start and mc_cutoff;
  select count(*)::int into m_log_days from public.daily_log where log_date between mc_start and mc_cutoff;
  select count(*)::int into m_eh_li from public.eh_devices where active = true and coalesce(lithium, false) = true;
  select count(*)::int into m_ano_ack from public.ws_anomaly_ack where ack_date between mc_start and mc_cutoff;
  select count(*)::int into m_dw_day from public.dw_day where not deleted and work_day between mc_start and mc_cutoff;
  select count(*)::int into m_dw_night from public.dw_night where not deleted and work_day between mc_start and mc_cutoff;
  select count(*)::int into m_df_cnt from public.dw_defect where not deleted and work_day between mc_start and mc_cutoff;

  v_fire_pct := case when m_fire_tot > 0 then least(100, round((m_fire_done::numeric / m_fire_tot) * 100)::int) else 100 end;
  v_paper := m_fire_done * 2 + m_cs_cnt * 3 + m_tbm_days * 12 + m_log_days * 6 + m_dw_day + m_dw_night + m_df_cnt * 2;

  monthly_rep := jsonb_build_object(
    'ym', mc_ym,
    'startDate', to_char(mc_start, 'YYYY-MM-DD'),
    'cutoffDate', to_char(mc_cutoff, 'YYYY-MM-DD'),
    'fireTotal', m_fire_tot,
    'fireDone', m_fire_done,
    'fireBad', m_fire_bad,
    'firePct', v_fire_pct,
    'csChecks', m_cs_cnt,
    'csBad', m_cs_bad,
    'tbmDays', m_tbm_days,
    'logDays', m_log_days,
    'ehTotal', m_eh,
    'ehLithium', m_eh_li,
    'ehPopup', cnt_pop,
    'anomalyAcked', m_ano_ack,
    'workDay', m_dw_day,
    'workNight', m_dw_night,
    'defectCnt', m_df_cnt,
    'paperSaved', v_paper
  );

  live_board := jsonb_build_object(
    'updatedAt', to_char(now() at time zone 'Asia/Seoul', 'HH24:MI'),
    'firePct', v_fire_pct,
    'fireDone', m_fire_done,
    'fireTotal', m_fire_tot,
    'radarCnt', jsonb_array_length(fire_radar),
    'anoCnt', jsonb_array_length(anomalies),
    'csBadToday', cs_bad,
    'ackedMonth', m_ano_ack,
    'csChecks', m_cs_cnt,
    'tbmDays', m_tbm_days,
    'paperSaved', v_paper
  );

  -- 7번 최근 90일 반복 고장 TOP 5
  select coalesce(jsonb_agg(jsonb_build_object('name', name, 'cnt', cnt, 'logs', logs) order by cnt desc, name), '[]'::jsonb) into top5
    from (
      with ev as (
        select coalesce(nullif(btrim(floor), ''), '공통') as loc,
               to_char(work_day, 'MM/DD') || ' [주간] ' || left(coalesce(content, ''), 45) as line,
               work_day
          from public.dw_day
         where not deleted and work_day >= wd - 90
        union all
        select coalesce(nullif(btrim(company), ''), nullif(btrim(floor), ''), '야간') as loc,
               to_char(work_day, 'MM/DD') || ' [야간] ' || left(coalesce(content, ''), 45) as line,
               work_day
          from public.dw_night
         where not deleted and work_day >= wd - 90
        union all
        select coalesce(nullif(btrim(items->0->>'n'), ''), '매장') as loc,
               to_char(work_day, 'MM/DD') || ' [하자] ' || left(coalesce(items->0->>'t', ''), 45) as line,
               work_day
          from public.dw_defect
         where not deleted and work_day >= wd - 90
      )
      select loc as name, count(*)::int as cnt,
             (array_to_json(array(select line from ev e2 where e2.loc = ev.loc order by work_day desc limit 5)))::jsonb as logs
        from ev
       group by loc
       order by cnt desc, loc
       limit 5
    ) t;

  -- 8번 외주·협력업체 캘린더 (해당 월, 위험작업신청서 제외)
  select coalesce(jsonb_agg(jsonb_build_object('day', d, 'fl', fl, 'co', co, 'type', tp, 'desc', ds) order by d, tp), '[]'::jsonb) into cal
    from (
      select to_char(work_day, 'YYYY-MM-DD') as d, coalesce(nullif(floor, ''), '전층') as fl,
             coalesce(nullif(company, ''), '야간업체') as co, '야간' as tp, left(coalesce(content, ''), 40) as ds
        from public.dw_night
       where not deleted and work_day between ym_start and ym_end
      union all
      select to_char(work_date, 'YYYY-MM-DD') as d, coalesce(nullif(place, ''), '미정') as fl,
             coalesce(nullif(dept, ''), '예정') as co, '예정' as tp, left(coalesce(work, ''), 40) as ds
        from public.next_work
       where work_date between ym_start and ym_end
    ) c;

  -- 도면협의앱 매장별 일정 (공사기간 · 검토일 · 소방 점검 예정일)
  if to_regclass('public.dw_stores') is not null then
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', s.id,
      'name', btrim(coalesce(s.data->>'location', '') || ' ' || coalesce(s.data->>'tenant', '')),
      'tenant', coalesce(s.data->>'tenant', ''),
      'location', coalesce(s.data->>'location', ''),
      'co', coalesce(s.data->>'contractor', ''),
      'start', coalesce(s.data->>'periodStart', ''),
      'end', coalesce(s.data->>'periodEnd', ''),
      'review', coalesce(s.data->>'lastReviewDate', ''),
      'fire', coalesce(s.data->>'fireCheckDate', ''),
      'done', (
        exists (
          select 1 from public.cs_sites cs
           where not cs.active
             and (
               cs.dw_store_id = s.id
               or (coalesce(cs.dw_store_id, '') = '' and (
                 lower(regexp_replace(cs.name, '\s+', '', 'g')) = lower(regexp_replace(coalesce(s.data->>'location', '') || coalesce(s.data->>'tenant', ''), '\s+', '', 'g'))
                 or (coalesce(s.data->>'tenant', '') <> '' and lower(regexp_replace(cs.name, '\s+', '', 'g')) like '%' || lower(regexp_replace(s.data->>'tenant', '\s+', '', 'g')) || '%')
               ))
             )
        )
        and not exists (
          select 1 from public.cs_sites cs
           where cs.active
             and (
               cs.dw_store_id = s.id
               or (coalesce(cs.dw_store_id, '') = '' and (
                 lower(regexp_replace(cs.name, '\s+', '', 'g')) = lower(regexp_replace(coalesce(s.data->>'location', '') || coalesce(s.data->>'tenant', ''), '\s+', '', 'g'))
                 or (coalesce(s.data->>'tenant', '') <> '' and lower(regexp_replace(cs.name, '\s+', '', 'g')) like '%' || lower(regexp_replace(s.data->>'tenant', '\s+', '', 'g')) || '%')
               ))
             )
        )
      )
    ) order by coalesce(s.data->>'periodStart', s.data->>'lastReviewDate', s.data->>'fireCheckDate', ''), s.seq), '[]'::jsonb) into dw_sched
      from public.dw_stores s
     where coalesce(s.data->>'tenant', '') <> ''
       and (
         (coalesce(s.data->>'periodStart', '') ~ '^\d{4}-\d{2}-\d{2}$'
          and coalesce(s.data->>'periodEnd', s.data->>'periodStart', '') ~ '^\d{4}-\d{2}-\d{2}$'
          and (s.data->>'periodStart')::date <= ym_end
          and coalesce(nullif(s.data->>'periodEnd', ''), s.data->>'periodStart')::date >= ym_start)
         or (coalesce(s.data->>'lastReviewDate', '') ~ '^\d{4}-\d{2}-\d{2}$'
             and (s.data->>'lastReviewDate')::date between ym_start and ym_end)
         or (coalesce(s.data->>'fireCheckDate', '') ~ '^\d{4}-\d{2}-\d{2}$'
             and (s.data->>'fireCheckDate')::date between ym_start and ym_end)
       );
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'day', work_day::text,
    'shift', shift,
    'memo', coalesce(memo, ''),
    'ackedBy', coalesce(acked_by, ''),
    'ackedAt', coalesce(to_char(acked_at at time zone 'Asia/Seoul', 'HH24:MI'), '')
  ) order by work_day desc, shift asc), '[]'::jsonb) into ho_hist
    from public.ws_handover_log
   where work_day >= wd - 365;

  select coalesce(jsonb_agg(jsonb_build_object(
    'day', a.ack_date::text,
    'key', a.item_key,
    'cat', case
             when coalesce(a.cat, '') <> '' then a.cat
             when a.item_key like 'mt:%' then '계량기 고장'
             when a.item_key like 'eh:%' then '기한 임박'
             when a.item_key like 'df:%' then '하자 기한'
             when a.item_key like 'clim:%' then '온습도 이상'
             when a.item_key like 'fr:%' then '화재 레이더'
             else ''
           end,
    'txt', case
             when coalesce(a.txt, '') <> '' then a.txt
             when a.item_key like 'mt:%' then coalesce(
               (select coalesce(s->>'name', '매장') || ' ' || coalesce(m->>'t', '') || ' 계량기 "고장" 체크됨'
                  from (select stores from public.meter_reads where kind = 'water' order by ym desc limit 1) mr,
                       jsonb_array_elements(mr.stores) s,
                       jsonb_array_elements(s->'meters') m
                 where coalesce(s->>'k', '') = split_part(a.item_key, ':', 2)
                   and coalesce(m->>'k', '') = split_part(a.item_key, ':', 3)
                 limit 1),
               '계량기 "고장" 체크됨 (' || split_part(a.item_key, ':', 2) || ')')
             when a.item_key like 'eh:%' then coalesce(
               (select 'POPUP ' || store_name || ' 전열필증 만료' || coalesce(' (' || to_char(popup_end, 'YYYY-MM-DD') || ')', '')
                  from public.eh_stores where es_id = split_part(a.item_key, ':', 2) limit 1),
               'POPUP 전열필증 만료 (' || split_part(a.item_key, ':', 2) || ')')
             when a.item_key like 'df:%' then coalesce(
               (select coalesce(items->0->>'n', '매장') || ' 하자 처리기한 임박' || coalesce(' (' || to_char(due_day, 'MM-DD') || ')', '')
                  from public.dw_defect where hj_id = split_part(a.item_key, ':', 2) limit 1),
               '하자 처리기한 임박 (' || split_part(a.item_key, ':', 2) || ')')
             when a.item_key like 'clim:%' then split_part(a.item_key, ':', 2) || ' ' || split_part(a.item_key, ':', 3) || ' 불쾌지수 이상'
             when a.item_key like 'fr:%' then split_part(a.item_key, ':', 2) || ' ' || split_part(a.item_key, ':', 3) || ' 화재 위험 중첩 확인'
             else a.item_key
           end,
    'ackedBy', coalesce(a.acked_by, ''),
    'ackedAt', coalesce(to_char(a.acked_at at time zone 'Asia/Seoul', 'YYYY-MM-DD HH24:MI'), '')
  ) order by a.acked_at desc, a.ack_date desc), '[]'::jsonb) into ano_hist
    from public.ws_anomaly_ack a
   where a.ack_date >= wd - 180;

  return jsonb_build_object(
    'ok', true,
    'day', wd,
    'ym', v_ym,
    'csCount', cs_cnt,
    'csBad', cs_bad,
    'handover', jsonb_build_object(
      'cfg', cfg_items,
      'stats', jsonb_build_object('dayWork', cnt_day, 'nightWork', cnt_night, 'risk', cnt_risk, 'defect', cnt_df, 'popup', cnt_pop),
      'day', jsonb_build_object('memo', coalesce(ho_day.memo, ''), 'ackedBy', coalesce(ho_day.acked_by, ''), 'ackedAt', coalesce(to_char(ho_day.acked_at at time zone 'Asia/Seoul', 'HH24:MI'), '')),
      'night', jsonb_build_object('memo', coalesce(ho_night.memo, ''), 'ackedBy', coalesce(ho_night.acked_by, ''), 'ackedAt', coalesce(to_char(ho_night.acked_at at time zone 'Asia/Seoul', 'HH24:MI'), '')),
      'history', ho_hist
    ),
    'anomalies', anomalies,
    'anomalyHistory', ano_hist,
    'fireRadar', fire_radar,
    'monthlyReport', monthly_rep,
    'liveBoard', live_board,
    'monthClose', jsonb_build_object(
      'ym', mc_ym,
      'startDate', to_char(mc_start, 'YYYY-MM-DD'),
      'cutoffDate', to_char(mc_cutoff, 'YYYY-MM-DD'),
      'openDate', to_char(mc_start, 'YYYY-MM-DD'),
      'closeDate', to_char(mc_cutoff, 'YYYY-MM-DD'),
      'isOpen', true,
      'water', m_water, 'elec', m_elec, 'ahu', m_ahu, 'eh', m_eh
    ),
    'repeatTop5', top5,
    'calendar', cal,
    'dwSchedules', dw_sched
  );
end $$;

create or replace function public.ws_handover_save(p_token text, p_day text, p_shift text, p_memo text, p_ack boolean default false, p_cfg jsonb default null)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  me public.staff := public.ws_auth(p_token);
  d date := coalesce(public.ws_date(p_day), public.ws_work_day());
  sh text := case when p_shift = '야간' then '야간' else '주간' end;
begin
  if p_cfg is not null and jsonb_typeof(p_cfg) = 'array' and me.role in ('소장', '부소장', '파트장') then
    insert into public.ws_handover_cfg (id, items, updated_by, updated_at)
    values (1, p_cfg, me.name, now())
    on conflict (id) do update set items = excluded.items, updated_by = excluded.updated_by, updated_at = now();
  end if;
  insert into public.ws_handover_log (work_day, shift, memo, acked_by, acked_at)
  values (d, sh, left(coalesce(p_memo, ''), 8000), case when p_ack then me.name else '' end, case when p_ack then now() else null end)
  on conflict (work_day, shift) do update
    set memo = excluded.memo,
        acked_by = case when p_ack then me.name else public.ws_handover_log.acked_by end,
        acked_at = case when p_ack then now() else public.ws_handover_log.acked_at end;
  return jsonb_build_object('ok', true);
end $$;

drop function if exists public.ws_anomaly_ack(text, text);

create or replace function public.ws_anomaly_ack(p_token text, p_key text, p_cat text default '', p_txt text default '')
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  me public.staff := public.ws_auth(p_token);
  wd date := public.ws_work_day();
  now_ts timestamptz := now();
  v_cat text := left(coalesce(p_cat, ''), 60);
  v_txt text := left(coalesce(p_txt, ''), 300);
begin
  if coalesce(btrim(p_key), '') = '' then return jsonb_build_object('ok', false, 'error', '항목 키가 없습니다'); end if;
  if v_cat = '' then
    v_cat := case
               when p_key like 'mt:%' then '계량기 고장'
               when p_key like 'eh:%' then '기한 임박'
               when p_key like 'df:%' then '하자 기한'
               when p_key like 'clim:%' then '온습도 이상'
               else ''
             end;
  end if;
  if v_txt = '' then
    v_txt := left(case
               when p_key like 'mt:%' then coalesce(
                 (select coalesce(s->>'name', '매장') || ' ' || coalesce(m->>'t', '') || ' 계량기 "고장" 체크됨'
                    from (select stores from public.meter_reads where kind = 'water' order by ym desc limit 1) mr,
                         jsonb_array_elements(mr.stores) s,
                         jsonb_array_elements(s->'meters') m
                   where coalesce(s->>'k', '') = split_part(p_key, ':', 2)
                     and coalesce(m->>'k', '') = split_part(p_key, ':', 3)
                   limit 1),
                 '계량기 "고장" 체크됨')
               when p_key like 'eh:%' then coalesce(
                 (select 'POPUP ' || store_name || ' 전열필증 만료' || coalesce(' (' || to_char(popup_end, 'YYYY-MM-DD') || ')', '')
                    from public.eh_stores where es_id = split_part(p_key, ':', 2) limit 1),
                 'POPUP 전열필증 만료')
               when p_key like 'df:%' then coalesce(
                 (select coalesce(items->0->>'n', '매장') || ' 하자 처리기한 임박' || coalesce(' (' || to_char(due_day, 'MM-DD') || ')', '')
                    from public.dw_defect where hj_id = split_part(p_key, ':', 2) limit 1),
                 '하자 처리기한 임박')
               when p_key like 'clim:%' then split_part(p_key, ':', 2) || ' ' || split_part(p_key, ':', 3) || ' 불쾌지수 이상'
               else ''
             end, 300);
  end if;
  insert into public.ws_anomaly_ack (ack_date, item_key, cat, txt, acked_by, acked_at)
  values (wd, left(p_key, 120), v_cat, v_txt, me.name, now_ts)
  on conflict (ack_date, item_key) do update
    set cat = case when excluded.cat <> '' then excluded.cat else public.ws_anomaly_ack.cat end,
        txt = case when excluded.txt <> '' then excluded.txt else public.ws_anomaly_ack.txt end,
        acked_by = excluded.acked_by,
        acked_at = now_ts;
  return jsonb_build_object(
    'ok', true,
    'day', wd::text,
    'cat', v_cat,
    'txt', v_txt,
    'ackedBy', me.name,
    'ackedAt', to_char(now_ts at time zone 'Asia/Seoul', 'YYYY-MM-DD HH24:MI')
  );
end $$;

revoke all on function public.ws_ops_summary(text, text), public.ws_handover_save(text, text, text, text, boolean, jsonb), public.ws_anomaly_ack(text, text, text, text) from public, anon, authenticated;
grant execute on function public.ws_ops_summary(text, text), public.ws_handover_save(text, text, text, text, boolean, jsonb), public.ws_anomaly_ack(text, text, text, text) to authenticated, anon;
