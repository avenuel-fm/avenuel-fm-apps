-- ============================================================================
-- 업무지원(WS) 시방서 검색 (결정 140) + 옵저버 역할 (결정 138) + 외부용 단독 페이지 (결정 142·146, 맨 아래)
-- 실행: SQL Editor 에 통째로 붙여 넣고 Run (여러 번 돌려도 안전). 08_settings.sql · 13_map.sql 도 다시 Run (옵저버)
-- 설계: docs/설계/WS_시방서검색.md
--
--  · 자료는 도면협의(DW) 지침 검색과 같은 표(dw_guides · dw_files · dw_synonyms)를 읽기만 함 — 같은 Supabase 프로젝트
--    지침 추가·개정·색인은 지금처럼 도면협의 「지침 관리」에서만
--  · DW 읽기 함수는 DW 로그인(소장·부소장 PIN)이 있어야 열리므로, 업무지원 PIN 로그인 표(ws_auth)로 여는 함수를 따로 둠
-- ============================================================================

-- 옵저버: 직원 표 역할 검사에 더함 (01_schema_rls.sql 은 새로 만들 때만 쓰이므로 운영 DB는 여기서 바꿈)
alter table public.staff drop constraint if exists staff_role_check;
alter table public.staff add constraint staff_role_check check (role in ('소장','부소장','파트장','직원','관리자','옵저버'));

-- 지침 목록(이전 판 포함) + 비슷한 말 — 화면 첫 열기 때 한 번
create or replace function public.ws_spec_boot(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me public.staff := public.ws_auth(p_token);
begin
  perform public.ws_menu_guard(me.role, 'spec');   -- 메인 메뉴에서 끈 시방서 검색 (결정 148, 15_menu.sql)
  return jsonb_build_object('ok', true, 'guides', public.dw_guides_client_(), 'synonyms', public.dw_synonyms_());
end $$;

-- 모든 검색 항목 (DW dw_guide_index 와 같은 순서) — 화면이 받아 두고 브라우저에서 찾음
create or replace function public.ws_spec_index(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.ws_auth(p_token);
  return jsonb_build_object('ok', true, 'entries', (select coalesce(jsonb_agg(e order by g.archived, case when g.archived then 0 else g.ord end, g.archived_at desc nulls last, g.id desc, o), '[]')
    from public.dw_guides g cross join lateral jsonb_array_elements(g.entries) with ordinality x(e, o)));
end $$;

-- 쪽 그림 주소 + 원본 PDF 주소 (버킷에 있을 때만 — 드라이브로 옮긴 PDF는 빈 값)
create or replace function public.ws_spec_page(p_token text, p_guide text, p_page int)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare g public.dw_guides; img text; pdf text;
begin
  perform public.ws_auth(p_token);
  select * into g from public.dw_guides where id = p_guide;
  if not found then return jsonb_build_object('ok', false, 'error', '지침을 찾지 못했습니다'); end if;
  select file_url into img from public.dw_files
    where (id::text = g.page_map->>(p_page::text) or drive_id = g.page_map->>(p_page::text)) and storage_path is not null and not trash limit 1;
  select file_url into pdf from public.dw_files where id::text = g.file_id and kind = 'guide_pdf' and storage_path is not null and not trash limit 1;
  return jsonb_build_object('ok', true, 'img', coalesce(img, ''), 'pdf', coalesce(pdf, ''));
end $$;

revoke all on function public.ws_spec_boot(text), public.ws_spec_index(text), public.ws_spec_page(text, text, int) from public, anon, authenticated;
grant execute on function public.ws_spec_boot(text), public.ws_spec_index(text), public.ws_spec_page(text, text, int) to authenticated;

-- ── 외부용 단독 페이지 fm/ws/spec.html (결정 142): 링크만 알면 누구나 · 읽기만 · 지금 판 지침만 · 원본 PDF 주소 없음 ──
create or replace function public.ws_spec_pub_boot()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  return jsonb_build_object('ok', true, 'synonyms', public.dw_synonyms_(),
    'guides', (select coalesce(jsonb_agg(g), '[]') from jsonb_array_elements(public.dw_guides_client_()) g where not coalesce((g->>'archived')::boolean, false)));
end $$;

-- 검색은 서버에서 (결정 146): 전체 색인을 내려주지 않음. 검색어 40자까지 · 띄어쓰기 무시 · 비슷한 말 묶음까지
--   counts = 지침별 건수(지금 판 전부), entries = 고른 지침(p_guides) 결과 최대 80건 — 화면은 노란 표시 위치만 다시 계산
drop function if exists public.ws_spec_pub_index();
create or replace function public.ws_spec_pub_search(p_q text, p_guides text[])
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  raw_q text := btrim(left(coalesce(p_q, ''), 40));
  cq text := lower(regexp_replace(raw_q, '\s+', '', 'g'));
  parts text[];
  terms text[];
  r jsonb;
begin
  if cq = '' then return jsonb_build_object('ok', true, 'counts', '{}'::jsonb, 'entries', '[]'::jsonb); end if;
  parts := regexp_split_to_array(raw_q, '\s+');
  select array_agg(distinct w) into terms from (
    select cq w
    union select lower(regexp_replace(x, '\s+', '', 'g')) from jsonb_array_elements(public.dw_synonyms_()) grp cross join lateral jsonb_array_elements_text(grp) x
      where exists (select 1 from jsonb_array_elements_text(grp) y where lower(regexp_replace(y, '\s+', '', 'g')) = cq)) t where w <> '';
  with syn_groups as (
    select s.g_ord, array_agg(lower(regexp_replace(x, '\s+', '', 'g'))) as grp
    from jsonb_array_elements(public.dw_synonyms_()) with ordinality s(g, g_ord)
    cross join lateral jsonb_array_elements_text(s.g) x
    group by s.g_ord
  ),
  part_terms as (
    select ord, array_agg(distinct w) as ws from (
      select p.ord, lower(p.pw) as w from unnest(parts) with ordinality p(pw, ord)
      union
      select p.ord, sw as w from unnest(parts) with ordinality p(pw, ord)
      join syn_groups sg on lower(p.pw) = any(sg.grp)
      cross join lateral unnest(sg.grp) sw
    ) u where w <> '' group by ord
  ),
  hit as (
    select g.id, g.ord, x.e, x.o,
      lower(regexp_replace(coalesce(x.e->>'t', ''), '\s+', '', 'g')) as ct,
      lower(regexp_replace(coalesce(x.e->>'h', '') || coalesce(x.e->>'l', ''), '\s+', '', 'g')) as cm
    from public.dw_guides g cross join lateral jsonb_array_elements(g.entries) with ordinality x(e, o)
    where not g.archived
  ),
  matched as (
    select id, ord, e, o from hit
    where exists (select 1 from unnest(terms) w where strpos(ct, w) > 0 or strpos(cm, w) > 0)
       or (array_length(parts, 1) > 1 and not exists (
             select 1 from part_terms pt
             where not exists (select 1 from unnest(pt.ws) w where strpos(ct, w) > 0 or strpos(cm, w) > 0)
           ))
  )
  select jsonb_build_object('ok', true,
    'counts', coalesce((select jsonb_object_agg(id, n) from (select id, count(*) n from matched group by id) c), '{}'::jsonb),
    'entries', coalesce((select jsonb_agg(e order by ord, id desc, o) from (select * from matched where id = any(coalesce(p_guides, '{}'::text[])) order by ord, id desc, o limit 80) z), '[]'::jsonb))
    into r;
  return r;
end $$;

create or replace function public.ws_spec_pub_page(p_guide text, p_page int)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare g public.dw_guides; img text;
begin
  select * into g from public.dw_guides where id = p_guide and not archived;
  if not found then return jsonb_build_object('ok', false, 'error', '지침을 찾지 못했습니다'); end if;
  select file_url into img from public.dw_files
    where (id::text = g.page_map->>(p_page::text) or drive_id = g.page_map->>(p_page::text)) and kind = 'guide_page' and storage_path is not null and not trash limit 1;
  return jsonb_build_object('ok', true, 'img', coalesce(img, ''), 'pdf', '');
end $$;

revoke all on function public.ws_spec_pub_boot(), public.ws_spec_pub_search(text, text[]), public.ws_spec_pub_page(text, int) from public;
grant execute on function public.ws_spec_pub_boot(), public.ws_spec_pub_search(text, text[]), public.ws_spec_pub_page(text, int) to anon, authenticated;
