-- ============================================================================
-- 업무지원(WS) 보안 강화: 공용 계정(authenticated)의 표 직접 접근 및 저장소 수정·삭제 차단
--
-- [올리는 방법]
--   1. 앞의 시험(npm run test:sql 등) 통과 확인 뒤, Supabase 대시보드 > SQL Editor에
--      이 파일 전체를 붙여 넣고 Run 을 누릅니다. (여러 번 실행해도 안전합니다.)
--   2. 실행 전 현재 정책을 확인하려면 아래 조회문으로 먼저 볼 수 있습니다:
--      select schemaname, tablename, policyname, cmd
--        from pg_policies where schemaname in ('public','storage') order by 1,2,3;
--
-- [배경]
--   · 앱은 표를 직접 읽고 쓰지 않고 security definer 함수(rpc)만 사용합니다.
--   · 01_schema_rls.sql 의 19개 표에 남아 있던 공용 계정(authenticated) 직접 접근 정책과
--     권한을 모두 걷어, PIN·역할·변경기록을 건너뛰는 직접 호출을 막습니다.
--   · 저장소 ws-files 는 앱이 upload(upsert:false)와 공개 주소(getPublicUrl)만 쓰므로
--     「로그인 올리기」만 남기고 「로그인 보기·고치기·지우기」 정책을 삭제합니다.
--     (공개 버킷의 주소 열기와 QR 비로그인 올리기 정책은 그대로 유지됩니다.)
--   · Google Apps Script(Code.gs·Archive.gs·Migrate.gs)는 service_role 키를 쓰므로 영향 없습니다.
-- ============================================================================

-- 1. 01_schema_rls.sql 19개 표: 직접 접근 정책 삭제 및 authenticated/anon 권한 회수
--    (staff 의 칸 단위 select 권한도 revoke all 로 함께 회수됨)
do $$
declare t text;
begin
  foreach t in array array[
    'files','settings','staff','change_log','signs','next_work','tbm','risk_list','daily_log',
    'roster','roster_changes','default_holidays','fire_ext','fire_checks','eh_stores','eh_devices',
    'cs_sites','cs_items','cs_checks'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "로그인 사용자 읽기"   on public.%I', t);
    execute format('drop policy if exists "로그인 사용자 넣기"   on public.%I', t);
    execute format('drop policy if exists "로그인 사용자 고치기" on public.%I', t);
    execute format('drop policy if exists "로그인 사용자 지우기" on public.%I', t);
    execute format('revoke all on public.%I from authenticated, anon', t);
  end loop;
end $$;

-- 2. 저장소 ws-files: 올리기(insert)만 유지, 목록 보기(select)·고치기(update)·지우기(delete) 정책 삭제
drop policy if exists "ws-files 로그인 보기"   on storage.objects;
drop policy if exists "ws-files 로그인 고치기" on storage.objects;
drop policy if exists "ws-files 로그인 지우기" on storage.objects;
