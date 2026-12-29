-- ============================================================================
-- 업무지원(WS) 메일 기기등록 없이 바로 접속 허용 (anon RPC + storage insert)
--
-- [배경]
--   · 모든 앱 기능(ws_*)은 이미 내부에서 PIN 로그인 토큰(p_token -> ws_auth)으로
--     직원 본인·역할 권한을 검증하므로, 기기별 사전 이메일 로그인(기기 등록) 없이도
--     안전하게 접속할 수 있습니다.
--   · authenticated 에 이미 EXECUTE 가 허용된 ws_* 함수에만 anon EXECUTE 를 부여하며,
--     ws_auth · ws_boss · ws_staff_admin 등 내부 도우미 함수는 제외됩니다.
--   · 표(table) 직접 접근 차단(33_lock_direct_tables.sql)은 그대로 유지됩니다.
-- ============================================================================

do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname like 'ws\_%' escape '\'
      and has_function_privilege('authenticated', p.oid, 'EXECUTE')
  loop
    execute format('grant execute on function %s to anon', r.sig);
  end loop;
end $$;

drop policy if exists "ws-files 앱 올리기" on storage.objects;
create policy "ws-files 앱 올리기" on storage.objects for insert to anon
  with check (bucket_id = 'ws-files' and name ~* '\.(jpg|jpeg|png|webp|pdf|xlsx|dxf)$');
