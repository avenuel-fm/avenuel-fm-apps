-- ============================================================================
-- 업무지원(WS) 2단계 개선:
--   6번 · 열화상 R·S·T·N 상간 온도 추이 비교 + FLIR/PDF 동시 생성 기록
--   8번 · 매장별 통합 디지털 폴더 (도면협의서 · 공사장점검 · 하자점검 · 도면파일)
-- ============================================================================

create table if not exists public.ws_thermal_trend (
  id         bigserial primary key,
  check_ym   text not null,
  panel_name text not null,
  floor      text not null default '',
  r_temp     numeric(6,2) not null,
  s_temp     numeric(6,2) not null,
  t_temp     numeric(6,2) not null,
  n_temp     numeric(6,2) not null,
  flir_name  text not null default '',
  pdf_url    text not null default '',
  note       text not null default '',
  saved_by   text not null default '',
  saved_at   timestamptz not null default now()
);
create index if not exists ws_thermal_trend_panel_idx on public.ws_thermal_trend (panel_name, check_ym desc);
alter table public.ws_thermal_trend enable row level security;
revoke all on public.ws_thermal_trend from anon, authenticated;

create or replace function public.ws_thermal_list(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  me public.staff := public.ws_auth(p_token);
  rows jsonb := '[]'::jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', t.id,
    'ym', t.check_ym,
    'panel', t.panel_name,
    'floor', t.floor,
    'r', t.r_temp,
    's', t.s_temp,
    't', t.t_temp,
    'n', t.n_temp,
    'delta', round((greatest(t.r_temp, t.s_temp, t.t_temp, t.n_temp) - least(t.r_temp, t.s_temp, t.t_temp, t.n_temp))::numeric, 1),
    'flir', t.flir_name,
    'pdf', t.pdf_url,
    'note', t.note,
    'by', t.saved_by,
    'at', to_char(t.saved_at at time zone 'Asia/Seoul', 'YYYY-MM-DD HH24:MI')
  ) order by t.panel_name, t.check_ym asc, t.id asc), '[]'::jsonb) into rows
    from public.ws_thermal_trend t;
  return jsonb_build_object('ok', true, 'rows', rows);
end $$;

create or replace function public.ws_thermal_save(p_token text, p_d jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  me public.staff := public.ws_auth(p_token);
  arr jsonb := case when jsonb_typeof(p_d->'rows') = 'array' then p_d->'rows' else jsonb_build_array(p_d) end;
  x jsonb;
  v_ym text; v_panel text; v_fl text;
  v_r numeric; v_s numeric; v_t numeric; v_n numeric;
  n_saved int := 0;
begin
  for x in select * from jsonb_array_elements(arr) loop
    v_ym := btrim(coalesce(x->>'ym', ''));
    v_panel := left(btrim(coalesce(x->>'panel', '')), 80);
    v_fl := left(btrim(coalesce(x->>'floor', '')), 20);
    if v_ym !~ '^\d{4}-(0[1-9]|1[0-2])$' or v_panel = '' then
      return jsonb_build_object('ok', false, 'error', '연월(YYYY-MM)과 분전반 이름을 넣어 주세요.');
    end if;
    v_r := nullif(btrim(coalesce(x->>'r', '')), '')::numeric;
    v_s := nullif(btrim(coalesce(x->>'s', '')), '')::numeric;
    v_t := nullif(btrim(coalesce(x->>'t', '')), '')::numeric;
    v_n := nullif(btrim(coalesce(x->>'n', '')), '')::numeric;
    if v_r is null or v_s is null or v_t is null or v_n is null then
      return jsonb_build_object('ok', false, 'error', 'R · S · T · N 상 온도를 모두 숫자로 넣어 주세요.');
    end if;
    insert into public.ws_thermal_trend (check_ym, panel_name, floor, r_temp, s_temp, t_temp, n_temp, flir_name, pdf_url, note, saved_by, saved_at)
    values (
      v_ym, v_panel, v_fl, v_r, v_s, v_t, v_n,
      left(btrim(coalesce(x->>'flir', '')), 120),
      left(btrim(coalesce(x->>'pdf', '')), 300),
      left(btrim(coalesce(x->>'note', '')), 200),
      me.name, now()
    );
    n_saved := n_saved + 1;
  end loop;
  return jsonb_build_object('ok', true, 'saved', n_saved);
exception when invalid_text_representation or numeric_value_out_of_range then
  return jsonb_build_object('ok', false, 'error', '온도는 숫자로 입력해 주세요.');
end $$;

create or replace function public.ws_thermal_delete(p_token text, p_id bigint)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  me public.staff := public.ws_auth(p_token);
begin
  delete from public.ws_thermal_trend where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.ws_store_folder_list(p_token text, p_q text default '')
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  me public.staff := public.ws_auth(p_token);
  vq text := lower(regexp_replace(coalesce(p_q, ''), '\s+', '', 'g'));
  has_dw boolean := to_regclass('public.dw_stores') is not null and to_regclass('public.dw_files') is not null;
  stores jsonb := '[]'::jsonb;
  dw_rows jsonb := '[]'::jsonb;
  cs_rows jsonb := '[]'::jsonb;
  df_rows jsonb := '[]'::jsonb;
  cad_rows jsonb := '[]'::jsonb;
begin
  if has_dw then
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', s.id,
      'floor', coalesce(s.data->>'location', ''),
      'name', btrim(coalesce(s.data->>'location', '') || ' ' || coalesce(s.data->>'tenant', '')),
      'tenant', coalesce(s.data->>'tenant', ''),
      'periodStart', coalesce(s.data->>'periodStart', ''),
      'periodEnd', coalesce(s.data->>'periodEnd', ''),
      'fireDate', coalesce(s.data->>'fireCheckDate', ''),
      'docs', coalesce((
        select jsonb_agg(jsonb_build_object(
          'title', coalesce(f.file_name, '도면협의서.pdf'),
          'meta', coalesce(to_char(f.created_at at time zone 'Asia/Seoul', 'YYYY-MM-DD'), ''),
          'url', coalesce(f.url, '')
        ) order by f.created_at desc)
        from public.dw_files f
        where f.store_id = s.id and coalesce(f.deleted, false) = false
      ), '[]'::jsonb)
    ) order by s.seq, s.id), '[]'::jsonb) into dw_rows
      from public.dw_stores s
     where coalesce(s.data->>'tenant', '') <> ''
       and (vq = '' or lower(regexp_replace(coalesce(s.data->>'location', '') || coalesce(s.data->>'tenant', ''), '\s+', '', 'g')) like '%' || vq || '%');
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'csId', cs.cs_id,
    'name', cs.name,
    'dwStoreId', coalesce(cs.dw_store_id, ''),
    'active', cs.active,
    'docs', coalesce((
      select jsonb_agg(jsonb_build_object(
        'title', '공사장점검 ' || ck.check_day::text || ' (' || ck.round || '회차)',
        'meta', '미흡 ' || coalesce(ck.n_bad, 0) || '건 · ' || coalesce(ck.checker_id, ''),
        'bad', coalesce(ck.n_bad, 0),
        'url', coalesce(public.ws_file_url(ck.pdf_file_id), '')
      ) order by ck.check_day desc, ck.round desc)
      from public.cs_checks ck
      where ck.cs_id = cs.cs_id and not ck.deleted
    ), '[]'::jsonb)
  ) order by cs.created_at desc), '[]'::jsonb) into cs_rows
    from public.cs_sites cs
   where (vq = '' or lower(regexp_replace(cs.name, '\s+', '', 'g')) like '%' || vq || '%');

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', d.hj_id,
    'store', coalesce(d.items->0->>'n', '매장'),
    'title', '하자점검 ' || d.work_day::text || ' (' || coalesce(d.items->0->>'n', '매장') || ')',
    'meta', '처리기한 ' || coalesce(d.due_day::text, '') || ' · ' || coalesce(d.saved_by, ''),
    'day', d.work_day::text
  ) order by d.work_day desc), '[]'::jsonb) into df_rows
    from public.dw_defect d
   where not d.deleted
     and (vq = '' or lower(regexp_replace(coalesce(d.items->0->>'n', ''), '\s+', '', 'g')) like '%' || vq || '%');

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id,
    'title', c.name,
    'floor', coalesce(c.floor, ''),
    'meta', coalesce(c.floor, '') || case when coalesce(c.memo, '') <> '' then ' · ' || c.memo else '' end,
    'url', coalesce(c.drive_url, c.url, '')
  ) order by c.created_at desc), '[]'::jsonb) into cad_rows
    from public.cad_file c
   where (vq = '' or lower(regexp_replace(c.name || coalesce(c.floor, ''), '\s+', '', 'g')) like '%' || vq || '%');

  return jsonb_build_object(
    'ok', true,
    'dw', dw_rows,
    'cs', cs_rows,
    'df', df_rows,
    'cad', cad_rows
  );
end $$;

revoke all on function public.ws_thermal_list(text), public.ws_thermal_save(text, jsonb), public.ws_thermal_delete(text, bigint), public.ws_store_folder_list(text, text) from public, anon, authenticated;
grant execute on function public.ws_thermal_list(text), public.ws_thermal_save(text, jsonb), public.ws_thermal_delete(text, bigint), public.ws_store_folder_list(text, text) to authenticated, anon;
