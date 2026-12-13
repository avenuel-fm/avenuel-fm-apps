-- ============================================================================
-- 업무지원(WS) 점검 › 하자점검 — docs/설계/WS_하자점검.md, 결정 266
-- 실행: 26_workhist.sql 다음에 SQL Editor 에 통째로 붙여 넣고 Run (여러 번 돌려도 안전). 15_menu.sql 도 먼저 다시 Run (메뉴 키 inspect.defect)
--  · 하자점검서 1건(dw_defect) = 일자 · 처리 기한(일자 + 10일, 서버가 계산) · 하자 칸 여러 개(현장명 · 하자내용 · 사진 1장) · 서명 2개(현장책임자 · 시설팀)
--  · 사진·서명 파일은 화면이 버킷 dw_photo/ 에 먼저 올리고 주소·경로만 넘김 (파일 표 files 에 적음)
--  · 보기·쓰기·고치기·지우기: 전 직원 (지운 것은 숨김 처리만, 파일은 그대로). PDF 는 화면에서 만듦 (서버 저장 안 함)
-- ============================================================================
create table if not exists public.dw_defect (
  hj_id      text primary key,                 -- WS-HJ-YYYYMMDD-###
  work_day   date not null,
  due_day    date not null,                    -- work_day + 10
  items      jsonb not null default '[]'::jsonb,   -- [{k 칸 고유 번호, n 현장명, t 하자내용, p 사진 파일 id | null}]
  sign_site  uuid,                             -- 현장책임자 서명 (png)
  sign_fm    uuid,                             -- 시설팀 서명 (png)
  saved_by   text,
  saved_at   timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  deleted    boolean not null default false
);
alter table public.dw_defect add column if not exists removed_keys jsonb not null default '[]'::jsonb;
create index if not exists dw_defect_day on public.dw_defect (work_day desc, saved_at) where not deleted;
alter table public.dw_defect enable row level security;   -- 정책 없음 = 표를 직접 못 읽음 (함수로만)

create or replace function public.ws_hj_file(p_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when p_id is null then null else jsonb_build_object('id', p_id, 'src', public.ws_file_url(p_id)) end;
$$;

create or replace function public.ws_hj_out(r public.dw_defect)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', r.hj_id, 'day', r.work_day::text, 'due', r.due_day::text,
    'items', coalesce((select jsonb_agg(jsonb_build_object('k', coalesce(e->>'k', 'L' || o), 'n', e->>'n', 't', e->>'t', 'photo', public.ws_hj_file(nullif(e->>'p', '')::uuid)) order by o)
                       from jsonb_array_elements(r.items) with ordinality u(e, o)), '[]'::jsonb),
    'signSite', public.ws_hj_file(r.sign_site), 'signFm', public.ws_hj_file(r.sign_fm),
    'by', coalesce(r.saved_by, ''), 'at', to_char(r.updated_at at time zone 'Asia/Seoul', 'MM/DD HH24:MI'));
$$;

-- 목록: 검색어(일자·현장명·하자내용 글자). 비면 최근 60일. 최대 200건
create or replace function public.ws_hj_list(p_token text, p_q text, p_from text, p_to text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  me public.staff := public.ws_auth(p_token);
  q text := lower(btrim(coalesce(p_q, '')));
  f date := public.ws_date(p_from);
  t date := public.ws_date(p_to);
begin
  perform public.ws_menu_guard(me.role, 'inspect.defect');
  if q = '' and f is null and t is null then f := public.ws_work_day() - 60; end if;
  return jsonb_build_object('ok', true,
    'list', coalesce((select jsonb_agg(public.ws_hj_out(x) order by x.work_day desc, x.saved_at) from (
        select * from public.dw_defect p
        where not p.deleted and (f is null or p.work_day >= f) and (t is null or p.work_day <= t)
          and (q = '' or p.work_day::text like '%' || q || '%' or lower(p.items::text) like '%' || q || '%')
        order by p.work_day desc, p.saved_at limit 200) x), '[]'::jsonb));
end $$;

-- 저장 (새로 / 고치기). p_d = { id(고칠 때), day, removed[지운 칸 k], items[{k, n, t, photo:{id}|{file:{url,path}}|null}], signSite, signFm ({id}|{file}|null, 안 보내면 그대로) } — 하자 칸 40개까지
--  · 여러 직원 합치기 (결정 340 · 2순위 10번 보완): id 가 없어도 같은 날 + 정확히 같은 매장명(첫 칸 현장명) 점검서가 있으면 그 점검서에 합침.
--    칸 k 가 같으면 보낸 것으로 바꾸고, 서버에만 있는 칸은 removed_keys 에 없으면 그대로 둠, 새 k 는 뒤에 붙임(남이 지운 칸 되살아남 방지). (k 를 하나도 안 보내면 옛 방식대로 통째로 바꿈)
create or replace function public.ws_hj_save(p_token text, p_d jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  me public.staff := public.ws_auth(p_token);
  d date := coalesce(public.ws_date(p_d->>'day'), public.ws_work_day());
  v_id text := nullif(p_d->>'id', '');
  r public.dw_defect;
  src jsonb := case when jsonb_typeof(p_d->'items') = 'array' then p_d->'items' else '[]'::jsonb end;
  old_ids uuid[];
  res jsonb := '[]'::jsonb;
  inc jsonb := '{}'::jsonb;   -- 보낸 칸: k → 정리한 칸 (빈 칸은 null)
  rmv jsonb := case when jsonb_typeof(p_d->'removed') = 'array' then p_d->'removed' else '[]'::jsonb end;
  all_rmv jsonb := '[]'::jsonb;
  use_k boolean := exists (select 1 from jsonb_array_elements(src) e where coalesce(e->>'k', '') <> '');
  store text := btrim(coalesce((select e->>'n' from jsonb_array_elements(src) e limit 1), ''));
  ek text; it jsonb;
  rec record;
  ph jsonb; nm text; tx text; pid uuid; sa uuid; sf uuid;
  base text; folder text;
  uid constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
begin
  perform public.ws_menu_guard(me.role, 'inspect.defect');
  if d is null or d < public.ws_work_day() - 3650 or d > public.ws_work_day() + 1 then return jsonb_build_object('ok', false, 'error', '일자가 올바르지 않습니다.'); end if;
  if jsonb_array_length(src) > 40 then return jsonb_build_object('ok', false, 'error', '하자 칸은 40개까지 넣을 수 있습니다.'); end if;
  if not exists (select 1 from jsonb_array_elements(src) e where public.ws_clean(e->>'t', 300) <> '') then
    return jsonb_build_object('ok', false, 'error', '하자내용을 입력해 주세요.');
  end if;
  perform pg_advisory_xact_lock(hashtext('ws_hj'));
  if v_id is null and use_k and store <> '' then   -- 다른 직원이 먼저 만든 같은 날·정확히 같은 매장 점검서
    select hj_id into v_id from public.dw_defect where not deleted and work_day = d and btrim(coalesce(items->0->>'n', '')) = store order by saved_at limit 1;
  end if;
  if v_id is not null then
    select * into r from public.dw_defect where hj_id = v_id and not deleted;
    if r.hj_id is null then return jsonb_build_object('ok', false, 'error', '하자점검서를 찾지 못했습니다. 새로고침해 주세요.'); end if;
    old_ids := array(select nullif(e->>'p', '')::uuid from jsonb_array_elements(r.items) e);
    select coalesce(jsonb_agg(val), '[]'::jsonb) into all_rmv from (
      select val from (
        select value as val, ord from jsonb_array_elements_text(coalesce(r.removed_keys, '[]'::jsonb)) with ordinality u(value, ord)
        union all
        select value as val, 1000000 + ord from jsonb_array_elements_text(rmv) with ordinality v(value, ord)
      ) z
      where coalesce(val, '') <> ''
      group by val
      order by max(ord) desc
      limit 200
    ) q;
  else
    r.hj_id := public.ws_next_id('HJ', array(select hj_id from public.dw_defect));
    old_ids := '{}'::uuid[];
    all_rmv := rmv;
  end if;
  base := d || '_하자점검';
  folder := '점검/하자점검/' || to_char(d, 'YYYY') || '/' || to_char(d, 'YYYY-MM');
  for rec in select x, o from jsonb_array_elements(src) with ordinality u(x, o) loop
    nm := public.ws_clean(rec.x->>'n', 40); tx := public.ws_clean(rec.x->>'t', 300); pid := null; ph := rec.x->'photo';
    if jsonb_typeof(ph) = 'object' then
      if ph ? 'file' then
        pid := public.ws_add_file('dw_photo', ph->'file', 'image/jpeg', base || '_' || lpad(rec.o::text, 3, '0') || '.jpg', folder, me.name);
      elsif coalesce(ph->>'id', '') ~ uid and (ph->>'id')::uuid = any(old_ids) then
        pid := (ph->>'id')::uuid;
      end if;
    end if;
    ek := coalesce(nullif(rec.x->>'k', ''), 'x' || rec.o);
    it := case when nm = '' and tx = '' and pid is null then 'null'::jsonb else jsonb_build_object('k', ek, 'n', nm, 't', tx, 'p', pid) end;
    if not use_k then if it <> 'null'::jsonb then res := res || jsonb_build_array(it); end if; continue; end if;
    inc := inc || jsonb_build_object(ek, it);
  end loop;
  if use_k then   -- 서버 순서대로: 보낸 칸은 바꾸고, 지운 칸은 빼고, 남의 칸은 그대로 → 새 칸(이미 삭제된 k 제외)은 뒤에
    for rec in select e, coalesce(e->>'k', 'L' || o) k from jsonb_array_elements(r.items) with ordinality u(e, o) order by o loop
      if inc ? rec.k then
        if inc->rec.k <> 'null'::jsonb and not (all_rmv ? rec.k) then res := res || jsonb_build_array(inc->rec.k); end if;
        inc := inc - rec.k;
      elsif not (all_rmv ? rec.k) then res := res || jsonb_build_array(rec.e || jsonb_build_object('k', rec.k)); end if;
    end loop;
    for rec in select coalesce(nullif(x->>'k', ''), 'x' || o) k from jsonb_array_elements(src) with ordinality u(x, o) order by o loop
      if inc ? rec.k and inc->rec.k <> 'null'::jsonb and not (all_rmv ? rec.k) then res := res || jsonb_build_array(inc->rec.k); end if;
      inc := inc - rec.k;
    end loop;
    if jsonb_array_length(res) > 40 then return jsonb_build_object('ok', false, 'error', '하자 칸은 40개까지 넣을 수 있습니다.'); end if;
  end if;
  sa := r.sign_site; sf := r.sign_fm;
  if p_d ? 'signSite' then
    sa := null; ph := p_d->'signSite';
    if jsonb_typeof(ph) = 'object' then
      if ph ? 'file' then sa := public.ws_add_file('dw_photo', ph->'file', 'image/png', base || '_현장책임자서명.png', folder, me.name);
      elsif coalesce(ph->>'id', '') ~ uid and (ph->>'id')::uuid = r.sign_site then sa := r.sign_site; end if;
    end if;
  end if;
  if p_d ? 'signFm' then
    sf := null; ph := p_d->'signFm';
    if jsonb_typeof(ph) = 'object' then
      if ph ? 'file' then sf := public.ws_add_file('dw_photo', ph->'file', 'image/png', base || '_시설팀서명.png', folder, me.name);
      elsif coalesce(ph->>'id', '') ~ uid and (ph->>'id')::uuid = r.sign_fm then sf := r.sign_fm; end if;
    end if;
  end if;
  if v_id is null then
    insert into public.dw_defect (hj_id, work_day, due_day, items, removed_keys, sign_site, sign_fm, saved_by)
    values (r.hj_id, d, d + 10, res, all_rmv, sa, sf, me.name) returning * into r;
  else
    update public.dw_defect set work_day = d, due_day = d + 10, items = res, removed_keys = all_rmv, sign_site = sa, sign_fm = sf, updated_at = clock_timestamp()
     where hj_id = v_id returning * into r;
  end if;
  perform public.ws_log(me.name, case when v_id is null then '하자점검 저장' else '하자점검 수정' end, r.hj_id, d || ' · ' || jsonb_array_length(res) || '건');
  return jsonb_build_object('ok', true, 'item', public.ws_hj_out(r));
end $$;

create or replace function public.ws_hj_delete(p_token text, p_id text)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  me public.staff := public.ws_auth(p_token);
  r public.dw_defect;
begin
  perform public.ws_menu_guard(me.role, 'inspect.defect');
  update public.dw_defect set deleted = true, updated_at = clock_timestamp() where hj_id = p_id and not deleted returning * into r;
  if r.hj_id is null then return jsonb_build_object('ok', false, 'error', '하자점검서를 찾지 못했습니다. 새로고침해 주세요.'); end if;
  perform public.ws_log(me.name, '하자점검 삭제', p_id, r.work_day::text);
  return jsonb_build_object('ok', true);
end $$;

-- 권한: 도우미는 막음. 로그인 기기만 3개
revoke all on function public.ws_hj_file(uuid), public.ws_hj_out(public.dw_defect),
  public.ws_hj_list(text, text, text, text), public.ws_hj_save(text, jsonb), public.ws_hj_delete(text, text) from public, anon, authenticated;
grant execute on function public.ws_hj_list(text, text, text, text), public.ws_hj_save(text, jsonb), public.ws_hj_delete(text, text) to authenticated;

-- 이메일 발송·서버 PDF 보관은 뺐음 (결정 278 번복). 먼저 Run 한 적이 있으면 남은 함수만 지움 (열 pdf_file·mail_log 는 비어 있어 그대로 둠)
drop function if exists public.ws_hj_pdf(text, text, jsonb);
drop function if exists public.ws_hj_mail_info(text, text);
drop function if exists public.ws_hj_mail_done(text, text, text);
