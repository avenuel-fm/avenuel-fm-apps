-- ============================================================================
-- 업무지원(WS) 점검 › 계량기 검침 — docs/설계/WS_계량기검침.md, 결정 414
-- 실행: 15_menu.sql 을 먼저 다시 Run (메뉴 키 inspect.meter) → 이 파일을 SQL Editor 에 통째로 붙여 넣고 Run (여러 번 돌려도 안전)
--  · 한 줄 = 종류(전기 elec / 수도 water) + 검침월. stores = [{k, name, signer, sign, meters:[{k, t, prev, v, p}]}] (sign·p = files 표 번호)
--  · 전기: 계량기 사진 저장(버킷 dw_photo/), 서명 없음. 수도: 사진 저장 안 함, 매장 직원 서명만
--  · 새 달은 직전 달의 매장·계량기를 그대로 가져옴 (수도 전월 = 직전 달 금월). 값·사진·서명은 비움
--  · 여러 직원: 화면은 고친 매장만 보내고 서버가 매장 번호 k 로 합침
-- ============================================================================
create table if not exists public.meter_reads (
  kind       text not null check (kind in ('elec', 'water')),
  ym         text not null,
  stores     jsonb not null default '[]'::jsonb,
  saved_by   text,
  updated_at timestamptz not null default clock_timestamp(),
  primary key (kind, ym)
);
alter table public.meter_reads enable row level security;   -- 정책 없음 = 함수로만

-- 수도 검침 매장 32곳 (결정 422). 번호 w01~w18 = 1구역(B3F~2F), w19~w32 = 2구역(3F~6F) — 층은 화면(65_meter.js MT_FLOOR)이 번호로 앎
create or replace function public.ws_mt_preset_()
returns jsonb language sql immutable set search_path = public as $$
  select jsonb_agg(jsonb_build_object('k', k, 'name', name, 'signer', '', 'sign', null, 'meters', jsonb_build_array(
           jsonb_build_object('k', k || 'c', 't', '냉수', 'prev', '', 'v', '', 'p', null),
           jsonb_build_object('k', k || 'h', 't', '온수', 'prev', '', 'v', '', 'p', null),
           jsonb_build_object('k', k || 'r', 't', '환수', 'prev', '', 'v', '', 'p', null))) order by i)
  from (select 'w' || lpad(i::text, 2, '0') k, name, i from unnest(array['직원식당', '노아스', '알렉산드르 드 파리', '루이비통(좌)', '루이비통(우)', '구찌', '에르메스', '까르띠에(좌우 합산)', '샤넬', '롤렉스(좌)', '롤렉스(우)', '보테가베네타', '반 클리프', '불가리', '에거르쿨트르', '루이비통 창고', '구찌', '에르메스 창고', '알렉산드르 드 파리 미용실', '구찌남성', '루이비통맨즈', '스시이세이', '해남천일관', 'TWG', '한우리', '아그라', '목탄장', '더페어링', 'JS가든', '라콘차', '히츠노야', '키이로']) with ordinality u(name, i)) x;
$$;

-- 직전 달 목록으로 만든 새 달 바탕 (수도 첫 달은 매장 32곳)
create or replace function public.ws_mt_base_(p_kind text, p_ym text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((
    select jsonb_agg(jsonb_build_object('k', s->>'k', 'name', s->>'name', 'floor', coalesce(s->>'floor', ''), 'note', coalesce(s->>'note', ''), 'signer', '', 'sign', null,
             'meters', (select coalesce(jsonb_agg(jsonb_build_object('k', m->>'k', 't', m->>'t', 'mul', coalesce(m->>'mul', ''), 'prev', coalesce(m->>'v', ''), 'v', '', 'use', '', 'broken', false, 'p', null) order by j), '[]'::jsonb)
                        from jsonb_array_elements(s->'meters') with ordinality b(m, j))) order by i)
    from (select stores from public.meter_reads where kind = p_kind and ym < p_ym order by ym desc limit 1) r,
         jsonb_array_elements(r.stores) with ordinality a(s, i)),
    case when p_kind = 'water' and not exists (select 1 from public.meter_reads where kind = p_kind and ym < p_ym) then public.ws_mt_preset_() end, '[]'::jsonb);
$$;

-- 화면에 줄 모양: 파일 번호 → {id, src}
create or replace function public.ws_mt_out_(p_stores jsonb)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('k', s->>'k', 'name', s->>'name', 'floor', coalesce(s->>'floor', ''), 'note', coalesce(s->>'note', ''), 'signer', coalesce(s->>'signer', ''),
           'sign', case when s->>'sign' is null then null else jsonb_build_object('id', s->>'sign', 'src', public.ws_file_url((s->>'sign')::uuid)) end,
           'meters', (select coalesce(jsonb_agg(jsonb_build_object('k', m->>'k', 't', coalesce(m->>'t', ''), 'mul', coalesce(m->>'mul', ''), 'prev', coalesce(m->>'prev', ''), 'v', coalesce(m->>'v', ''),
                        'use', coalesce(m->>'use', ''), 'broken', coalesce((m->>'broken')::boolean, false),
                        'photo', case when m->>'p' is null then null else jsonb_build_object('id', m->>'p', 'src', public.ws_file_url((m->>'p')::uuid)) end) order by j), '[]'::jsonb)
                      from jsonb_array_elements(s->'meters') with ordinality b(m, j))) order by i), '[]'::jsonb)
  from jsonb_array_elements(p_stores) with ordinality a(s, i);
$$;

-- 직전 3개월 평균 사용량(금월 - 전월, 정상 증가분만)을 계량기 번호(k)별 객체로 반환
create or replace function public.ws_mt_avg3_(p_kind text, p_ym text)
returns jsonb language sql stable security definer set search_path = public as $$
  with recent as (
    select stores from public.meter_reads where kind = p_kind and ym < p_ym order by ym desc limit 3
  ),
  vals as (
    select m->>'k' as mk,
           ((m->>'v')::numeric - (m->>'prev')::numeric) *
           case when coalesce(m->>'mul', '') ~ '^\d{1,9}(\.\d{1,3})?$' and (m->>'mul')::numeric > 0 then (m->>'mul')::numeric else 1 end as u
      from recent r,
           jsonb_array_elements(r.stores) s,
           jsonb_array_elements(s->'meters') m
     where coalesce(m->>'v', '') ~ '^\d{1,9}(\.\d{1,3})?$'
       and coalesce(m->>'prev', '') ~ '^\d{1,9}(\.\d{1,3})?$'
       and not coalesce((m->>'broken')::boolean, false)
       and (m->>'v')::numeric >= (m->>'prev')::numeric
  )
  select coalesce(jsonb_object_agg(mk, round(avg_u, 3)), '{}'::jsonb)
    from (select mk, avg(u) as avg_u from vals group by mk) t;
$$;

create or replace function public.ws_mt_get(p_token text, p_kind text, p_ym text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  me public.staff := public.ws_auth(p_token);
  r public.meter_reads;
begin
  perform public.ws_menu_guard(me.role, 'inspect.meter');
  if p_kind is null or p_kind not in ('elec', 'water') or coalesce(p_ym, '') !~ '^\d{4}-(0[1-9]|1[0-2])$' then return jsonb_build_object('ok', false, 'error', '검침월이 올바르지 않습니다.'); end if;
  select * into r from public.meter_reads where kind = p_kind and ym = p_ym;
  return jsonb_build_object('ok', true, 'ym', p_ym, 'saved', r.ym is not null, 'by', coalesce(r.saved_by, ''),
    'avg3', public.ws_mt_avg3_(p_kind, p_ym),
    'stores', public.ws_mt_out_(case when r.ym is null then public.ws_mt_base_(p_kind, p_ym) else r.stores end));
end $$;

-- p_d = { kind, ym, removed[매장 k], stores[{k, name, signer, sign:{id}|{file}|null, meters:[{k, t, prev, v, photo:{id}|{file}|null}]}] } — 고친 매장만
create or replace function public.ws_mt_save(p_token text, p_d jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  me public.staff := public.ws_auth(p_token);
  v_kind text := p_d->>'kind';
  v_ym text := p_d->>'ym';
  cur jsonb; old_ids text[]; s jsonb; m jsonb; ms jsonb; one jsonb; ph jsonb;
  nm text; sk text; vv text; pv text; ml text; uv text; pid text; sid text; who text; folder text; n int := 0;
  num constant text := '^\d{1,9}(\.\d{1,3})?$';
  snum constant text := '^-?\d{1,9}(\.\d{1,3})?$';
begin
  perform public.ws_menu_guard(me.role, 'inspect.meter');
  if v_kind is null or v_kind not in ('elec', 'water') or coalesce(v_ym, '') !~ '^\d{4}-(0[1-9]|1[0-2])$' or v_ym > to_char(public.ws_work_day(), 'YYYY-MM') then
    return jsonb_build_object('ok', false, 'error', '검침월이 올바르지 않습니다.');
  end if;
  if jsonb_typeof(p_d->'stores') is distinct from 'array' or jsonb_array_length(p_d->'stores') > 200 then return jsonb_build_object('ok', false, 'error', '매장은 200곳까지 넣을 수 있습니다.'); end if;
  perform pg_advisory_xact_lock(hashtext('ws_mt'));
  select stores into cur from public.meter_reads where kind = v_kind and ym = v_ym;
  if cur is null then cur := public.ws_mt_base_(v_kind, v_ym); end if;
  old_ids := array(select e->>'sign' from jsonb_array_elements(cur) e union all select x->>'p' from jsonb_array_elements(cur) e, jsonb_array_elements(e->'meters') x);
  if jsonb_typeof(p_d->'removed') = 'array' then
    cur := coalesce((select jsonb_agg(e order by o) from jsonb_array_elements(cur) with ordinality u(e, o) where not (p_d->'removed') ? (e->>'k')), '[]'::jsonb);
  end if;
  folder := '점검/계량기검침/' || v_ym;
  for s in select * from jsonb_array_elements(p_d->'stores') loop
    nm := public.ws_clean(s->>'name', 40); sk := public.ws_clean(s->>'k', 20);
    if sk = '' then continue; end if;
    if nm = '' then raise exception '매장명을 입력해 주세요.'; end if;
    if jsonb_typeof(s->'meters') is distinct from 'array' or jsonb_array_length(s->'meters') > 10 then raise exception '계량기는 매장마다 10개까지 넣을 수 있습니다.'; end if;
    ms := '[]'::jsonb;
    for m in select * from jsonb_array_elements(s->'meters') loop
      vv := replace(btrim(coalesce(m->>'v', '')), ',', ''); pv := replace(btrim(coalesce(m->>'prev', '')), ',', ''); ml := replace(btrim(coalesce(m->>'mul', '')), ',', ''); uv := replace(btrim(coalesce(m->>'use', '')), ',', '');
      if (vv <> '' and vv !~ num) or (pv <> '' and pv !~ num) or (ml <> '' and ml !~ num) then raise exception '%: 검침값은 숫자만 넣어 주세요.', nm; end if;
      if uv <> '' and uv !~ snum then raise exception '%: 사용량은 숫자만 넣어 주세요.', nm; end if;
      pid := null; ph := m->'photo';
      if v_kind = 'elec' and jsonb_typeof(ph) = 'object' then
        if ph ? 'file' then pid := public.ws_add_file('dw_photo', ph->'file', 'image/jpeg', v_ym || '_전기검침_' || nm || '.jpg', folder, me.name)::text;
        elsif ph->>'id' = any(old_ids) then pid := ph->>'id'; end if;
      end if;
      ms := ms || jsonb_build_array(jsonb_build_object('k', public.ws_clean(m->>'k', 20), 't', case when v_kind = 'elec' then public.ws_clean(m->>'t', 20) when m->>'t' in ('냉수', '온수', '환수') then m->>'t' else '' end,
                                                     'mul', case when v_kind = 'elec' then ml else '' end, 'prev', pv, 'v', vv, 'use', uv, 'broken', coalesce((m->>'broken')::boolean, false), 'p', pid));
    end loop;
    sid := null; who := ''; ph := s->'sign';
    if v_kind = 'water' and jsonb_typeof(ph) = 'object' then
      if ph ? 'file' then sid := public.ws_add_file('dw_photo', ph->'file', 'image/png', v_ym || '_수도검침_서명_' || nm || '.png', folder, me.name)::text;
      elsif ph->>'id' = any(old_ids) then sid := ph->>'id'; end if;
      if sid is not null then who := public.ws_clean(s->>'signer', 20); end if;
    end if;
    one := jsonb_build_object('k', sk, 'name', nm, 'floor', public.ws_clean(s->>'floor', 10), 'note', public.ws_clean(s->>'note', 200), 'signer', who, 'sign', sid, 'meters', ms);
    if exists (select 1 from jsonb_array_elements(cur) e where e->>'k' = sk) then
      cur := (select jsonb_agg(case when e->>'k' = sk then one else e end order by o) from jsonb_array_elements(cur) with ordinality u(e, o));
    else cur := cur || jsonb_build_array(one); end if;
    n := n + 1;
  end loop;
  if jsonb_typeof(p_d->'order') = 'array' then
    cur := coalesce((
      select jsonb_agg(e order by coalesce(ord.pos, 999999), u.o)
        from jsonb_array_elements(cur) with ordinality u(e, o)
        left join jsonb_array_elements_text(p_d->'order') with ordinality ord(k, pos)
          on ord.k = e->>'k'
    ), '[]'::jsonb);
  end if;
  if jsonb_array_length(cur) > 200 then raise exception '매장은 200곳까지 넣을 수 있습니다.'; end if;
  insert into public.meter_reads (kind, ym, stores, saved_by) values (v_kind, v_ym, cur, me.name)
    on conflict (kind, ym) do update set stores = excluded.stores, saved_by = excluded.saved_by, updated_at = clock_timestamp();
  perform public.ws_log(me.name, '계량기 검침 저장', v_ym, v_kind || ' · ' || n || '곳');
  return public.ws_mt_get(p_token, v_kind, v_ym);
end $$;

-- 목록을 넣기 전에 저장해 둔 수도 달에는 32곳을 앞에 붙임 (한 번만: 이미 w 번호가 있으면 그대로)
update public.meter_reads set stores = public.ws_mt_preset_() || stores
 where kind = 'water' and not exists (select 1 from jsonb_array_elements(stores) e where e->>'k' ~ '^w[0-9]{2}$');

revoke all on function public.ws_mt_preset_(), public.ws_mt_base_(text, text), public.ws_mt_out_(jsonb), public.ws_mt_avg3_(text, text), public.ws_mt_get(text, text, text), public.ws_mt_save(text, jsonb) from public, anon, authenticated;
grant execute on function public.ws_mt_get(text, text, text), public.ws_mt_save(text, jsonb) to authenticated;
