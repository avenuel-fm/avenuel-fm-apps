// Supabase 이관 SQL 시험 — PGlite(작은 PostgreSQL)에 Supabase 비슷한 틀(역할·auth·storage)을 만들고
// supabase/01_schema_rls.sql · 02_login.sql · 03_docs.sql · 04_attendance.sql · 05_fire.sql · 06_eh.sql · 07_cs.sql · 08_settings.sql 을 그대로 돌려 로그인 규칙을 확인. 진짜 Supabase에는 아무것도 보내지 않음.
// 쓰는 법: node test/sql_test.js   (끝에 「SQL 시험 통과」)
const { PGlite } = require('@electric-sql/pglite');
const { pgcrypto } = require('@electric-sql/pglite/contrib/pgcrypto');
const fs = require('fs'), path = require('path'), crypto = require('crypto');
let fail = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fail++; };
const SQL = f => fs.readFileSync(path.join(__dirname, '..', 'supabase', f), 'utf8');
const sha = s => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

// Supabase 기본 틀 흉내: 역할 3개, auth.users, storage.buckets/objects, 새 표·함수의 기본 권한
const BASE = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema extensions; create schema auth; create schema storage;
create table auth.users (id uuid primary key default gen_random_uuid(), email text);
create table storage.buckets (id text primary key, name text, public boolean);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, created_at timestamptz not null default now());
alter table storage.objects enable row level security;
grant all on storage.objects to anon, authenticated;   -- Supabase처럼 표 권한은 있고 RLS 정책으로 막음
grant usage on schema public, storage to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
`;

(async () => {
  const db = new PGlite({ extensions: { pgcrypto } });
  const q = (s, p) => db.query(s, p).then(r => r.rows);
  const one = async (s, p) => (await q(s, p))[0];
  const err = async (s, p) => { try { await q(s, p); return ''; } catch (e) { return e.message; } };
  const as = async (role, s, p) => { await db.exec('set role ' + role); try { return await q(s, p); } finally { await db.exec('reset role'); } };
  const asErr = async (role, s, p) => { try { await as(role, s, p); return ''; } catch (e) { await db.exec('reset role'); return e.message; } };

  // 진짜 Supabase는 where 없는 update·delete를 막음(「UPDATE requires a WHERE clause」, 11-14 공사장 기본 항목). PGlite는 안 막으니 글로 찾음
  // (on conflict … do update · 보안 정책의 for update 는 빼고)
  const bare = require('fs').readdirSync(path.join(__dirname, '..', 'supabase')).filter(f => /\.sql$/.test(f)).flatMap(f =>
    (SQL(f).replace(/--[^\n]*/g, '').match(/(?<!do |for |to |on conflict[^;]*)\b(update\s+(public|only|storage)\.\w+\b|delete\s+from)\b[^;]*;/gi) || [])
      .filter(s => !/\bwhere\b/i.test(s)).map(s => f + ': ' + s.replace(/\s+/g, ' ').slice(0, 60)));
  ok(!bare.length, 'where 없는 update·delete 없음 ' + bare.join(' / '));
  await db.exec(BASE);
  await db.exec(SQL('01_schema_rls.sql'));
  ok(true, '01_schema_rls.sql 실행됨');
  await db.exec(SQL('01_schema_rls.sql'));
  ok(true, '01 다시 실행해도 오류 없음');
  await db.exec(SQL('02_login.sql'));
  await db.exec(SQL('02_login.sql'));
  ok(true, '02_login.sql 실행됨 (두 번)');

  // 직원: 홍길동(소장 1234) · 김철수(직원 5678) · 이영희(직원 2468)
  for (const [id, name, part, role, pin] of [['S001', '홍길동', '전방파트', '소장', '1234'], ['S002', '김철수', '기건파트', '직원', '5678'], ['S003', '이영희', '전방파트', '직원', '2468']])
    await q('insert into staff (staff_id, name, part, role, pin_salt, pin_hash) values ($1,$2,$3,$4,$5,$6)', [id, name, part, role, 'salt' + id, sha('salt' + id + pin)]);
  const today = (await one('select ws_work_day() d')).d;
  const iso = d => new Date(d).toISOString().slice(0, 10);
  const D = iso(today), ym = D.slice(0, 7), di = Number(D.slice(8, 10)) - 1;

  // ── 보안 ──
  ok(/permission denied/.test(await asErr('anon', 'select * from staff')), '비로그인: 직원 표 못 읽음');
  ok(/permission denied/.test(await asErr('anon', "select ws_login('1234','x')")), '비로그인: ws_login 못 부름');
  ok((await as('authenticated', 'select staff_id, name from staff')).length === 3, '로그인 기기: 직원 이름은 읽음');
  ok(/permission denied/.test(await asErr('authenticated', 'select pin_hash from staff')), '로그인 기기: PIN 해시는 못 읽음');
  ok(/permission denied/.test(await asErr('authenticated', 'select * from ws_sessions')), '로그인 기기: 기기 표 표는 못 읽음');
  ok(/permission denied/.test(await asErr('authenticated', "select ws_auth('x')")), '로그인 기기: 도우미 함수(ws_auth) 못 부름');
  ok(!(await one("select to_regprocedure('public.pin_login(text)') f")).f, '1단계 pin_login 은 지워짐');
  const bk = await one("select public from storage.buckets where id = 'ws-files'");
  ok(bk && bk.public === true, '버킷 ws-files 공개');

  // ── 로그인 (이름 선택 + PIN 4자리) ──
  const PIN_SID = { '1234': 'S001', '5678': 'S002', '2468': 'S003', '1357': 'T09' };
  const login = (pin, dev, url, p, sid) => as('authenticated', 'select ws_login($1,$2,$3,$4,$5) r', [pin, dev, url || null, p || null, sid !== undefined ? sid : (PIN_SID[pin] || 'S001')]).then(r => r[0].r);
  const namesRes = (await as('authenticated', 'select ws_login_names() r'))[0].r;
  ok(namesRes.ok && namesRes.items.length === 3 && !namesRes.items[0].pin_hash, '로그인 이름 목록: 활성 직원 3명(PIN 해시 제외)');
  ok(/permission denied/.test(await asErr('anon', 'select ws_login_names()')), '비로그인: ws_login_names 못 부름');
  ok(/이름을 먼저 골라/.test((await login('1234', 'devA', null, null, '')).error), '이름 없이 로그인 시도 → 거절');
  let r = await login('1234', 'devA');
  ok(r.ok === false && r.needSign === true && r.name === '홍길동' && r.day === D, '근무일 첫 로그인 → 서명 요청 (표 안 줌)');
  const bad = await asErr('authenticated', "select ws_login('1234','devA','https://x/a.png','bad/a.png','S001')");
  ok(/서명이 비어/.test(bad), '서명 경로가 sign/ 아니면 거부');
  r = await login('1234', 'devA', 'https://x/sign/2026-11/a.png', 'sign/2026-11/a.png');
  ok(r.ok === true && /^S001\.\d{13}\.[0-9a-f]{36}$/.test(r.token) && r.user.role === '소장', '서명과 함께 → 기기 표 ' + String(r.token).slice(0, 20) + '…');
  const tok = r.token;
  const exp = Number(tok.split('.')[1]), k = new Date(exp + 9 * 3600e3);
  ok(k.getUTCHours() === 6 && k.getUTCMinutes() === 0 && exp > Date.now() && exp - Date.now() <= 24 * 3600e3, '표 만료 = 다음 오전 6시(한국)');
  const sg = await one('select s.sign_id, s.via, f.kind, f.file_name, f.storage_path, f.is_archived from signs s join files f on f.id = s.sign_file_id');
  ok(sg && sg.sign_id === 'WS-SG-' + D.replace(/-/g, '') + '-001' && sg.via === 'PIN' && sg.kind === 'sign' && sg.file_name === D + '_서명-홍길동.png' && sg.is_archived === false, '서명 줄·파일 줄 저장 ' + (sg && sg.sign_id));
  r = await login('1234', 'devB');
  ok(r.ok === true, '같은 날 다시 로그인 → 서명 없이 바로');
  ok((await one('select count(*)::int n from signs')).n === 1, '서명은 하루 한 줄');
  ok(!(await login('5678', 'devB', null, null, 'S001')).ok, '다른 직원 PIN으로 홍길동 로그인 시도 → 거절');

  // 메인
  await q("insert into fire_ext (fe_id, floor, store_name, name, qr_token, created_at) values ('F1','1F','가','1','q1', now() - interval '40 days'), ('F2','1F','나','1','q2', now() - interval '40 days'), ('F3','2F','다','1','q3', now() - interval '40 days')");
  await q("insert into fire_checks (check_id, ym, fe_id, state, entered_at) values ('C1', $1, 'F1', '이상없음', now()), ('C2', $1, 'F2', '이상있음', now())", [ym]);
  await q("insert into fire_ext (fe_id, floor, store_name, name, qr_token, created_at, active, deleted_at) values ('F4','1F','라','1','q4', now() - interval '90 days', false, now() - interval '60 days')");
  const bs = (await as('authenticated', 'select ws_bootstrap($1) r', [tok]))[0].r;
  const c = bs.fire.counts, dom = Number(bs.fire.day);
  ok(bs.ok && bs.user.name === '홍길동' && bs.needSign === false && bs.docs.signs === 1 && bs.toastSec == 2.6, '메인: 사람·서명 수·알림 2.6초');
  ok(c.total === 3 && c.ok === 1 && c.bad === 1 && c[dom <= 5 ? 'wait' : 'miss'] === 1, '메인 소화기: 3대 중 정상 1 · 이상 1 · 나머지 1 (지난달 지운 소화기 뺌)');
  ok(/LOGIN/.test(await asErr('authenticated', "select ws_bootstrap('S001.1.x')")), '틀린 표 → LOGIN');
  await as('authenticated', 'select ws_logout($1)', [tok]);
  ok(/LOGIN/.test(await asErr('authenticated', 'select ws_bootstrap($1)', [tok])), '로그아웃한 표 → LOGIN');

  // ── PIN 잠금 (계정별 5분→15분→60분, 기기명 변경 우회 불가, 다른 직원 영향 없음) ──
  await q("delete from ws_pin_guard");
  for (let i = 1; i <= 4; i++) r = await login('0000', 'dev' + i, null, null, 'S001');
  ok(r.error === 'PIN이 맞지 않습니다. (4/5)', '기기 이름을 바꿔도 같은 계정이면 횟수 누적 (4/5)');
  r = await login('0000', 'dev5', null, null, 'S001');
  ok(/5분 동안/.test(r.error), '5번째 → 해당 계정 5분 잠금');
  r = await login('1234', 'devOther', null, null, 'S001');
  ok(/5분 동안/.test(r.error), '잠긴 계정은 다른 기기에서 맞는 PIN도 막음');
  ok((await login('5678', 'devOther', null, null, 'S002')).needSign === true, '다른 직원(김철수) 로그인은 막히지 않음');
  await q("update ws_pin_guard set lock_until = now() - interval '1 second' where key = 'staff:S001'");
  for (let i = 0; i < 5; i++) r = await login('0000', 'b' + i, null, null, 'S001');
  const g2 = await one("select locks, extract(epoch from lock_until - now())::int s from ws_pin_guard where key = 'staff:S001'");
  ok(/15분 동안/.test(r.error) && g2.locks === 2 && g2.s > 890 && g2.s <= 900, '6시간 안 2번째 계정 잠금 15분');
  await q("update ws_pin_guard set lock_until = now() - interval '1 second' where key = 'staff:S001'");
  for (let i = 0; i < 5; i++) r = await login('0000', 'c' + i, null, null, 'S001');
  const g3 = await one("select locks, extract(epoch from lock_until - now())::int s from ws_pin_guard where key = 'staff:S001'");
  ok(/60분 동안/.test(r.error) && g3.locks === 3 && g3.s > 3590, '6시간 안 3번째 계정 잠금은 60분');
  ok((await one("select count(*)::int n from change_log where what = 'PIN 계정 잠금'")).n === 3, '계정 잠금은 변경기록에 남음');
  await q("delete from ws_pin_guard");
  ok(/PIN 4자리/.test((await login('12a4', 'z', null, null, 'S001')).error), 'PIN 모양이 틀리면 안내');

  // ── 출근현황으로 나누기 (결정 92 · 휴일 접속 허용) ──
  const days = v => JSON.stringify(Array.from({ length: 31 }, (_, i) => i === di ? v : ''));
  await q("insert into roster (ym, seq, section, role, name, days) values ($1, 1, '기계', '기사', '김철수', $2::jsonb)", [ym, days('휴')]);
  r = await login('5678', 'k1');
  const bh = r.ok ? (await as('authenticated', 'select ws_bootstrap($1) r', [r.token]))[0].r : {};
  ok(r.ok === true && !r.needSign && !r.blocked && bh.ok === true && bh.needSign === false, '휴무(휴) → TBM·서명 없이 PIN만으로 접속');
  await q("update roster set days = $1::jsonb where name = '김철수'", [days('비')]);
  r = await login('5678', 'k1');
  ok(r.ok === true && !r.needSign && !r.blocked, '비번(비) → TBM·서명 없이 PIN만으로 접속');
  await q("update roster set days = $1::jsonb where name = '김철수'", [days('야')]);
  r = await login('5678', 'k1');
  ok(r.ok === true, '야간(야) → PIN만 (서명 없이)');
  await q("update roster set days = $1::jsonb where name = '김철수'", [days('')]);
  r = await login('5678', 'k1');
  ok(r.needSign === true, '주간 출근(빈칸) → 서명 요청');
  await q("insert into roster_changes (day, name, old_value, new_value, changed_by) values ($1, '김철수', '', '연', '홍길동')", [D]);
  ok((await login('5678', 'k1')).ok === true, '그날 고친 값(연) → PIN만');
  await q("insert into roster_changes (day, name, old_value, new_value, changed_by, changed_at) values ($1, '김철수', '연', '(되돌림)', '홍길동', now() + interval '1 second')", [D]);
  ok((await login('5678', 'k1')).needSign === true, '되돌림 → 엑셀 값(빈칸 = 주간)으로');
  const wd = ['일', '월', '화', '수', '목', '금', '토'][new Date(D + 'T00:00:00Z').getUTCDay()];
  await q("insert into default_holidays (name, weekday) values ('김철수', $1)", ['월,' + wd]);
  r = await login('5678', 'k1');
  ok(r.ok === true && !r.needSign && !r.blocked, '기본 휴일 요일 → 휴 → TBM·서명 없이 PIN만으로 접속');
  await q("insert into roster (ym, seq, section, role, name, days) values ($1, 2, '전기', '총무', '이영희', $2::jsonb)", [ym, days('휴')]);
  r = await login('2468', 'k2');
  ok(r.ok === true, '총무(엑셀 직책)는 쉬는 날에도 PIN만');
  ok((await login('1234', 'k3')).ok === true, '근무표에 없는 사람(홍길동) → 예전처럼 (이미 서명)');

  // 오늘 서명 (기기 표는 있는데 서명이 없을 때)
  await db.exec("delete from roster; delete from default_holidays; delete from roster_changes");
  const t3 = (await login('2468', 'k2', 'https://x/sign/b.png', 'sign/2026-11/b.png')).token;
  ok(!!t3, '이영희 서명하고 로그인');
  await q("update signs set deleted = true where staff_id = 'S003'");
  const st = (await as('authenticated', 'select ws_sign_today($1,$2,$3) r', [t3, 'https://x/sign/c.png', 'sign/2026-11/c.png']))[0].r;
  ok(st.ok === true && !st.already, 'ws_sign_today: 지워진 서명 대신 새로');
  const st2 = (await as('authenticated', 'select ws_sign_today($1,$2,$3) r', [t3, 'https://x/sign/d.png', 'sign/2026-11/d.png']))[0].r;
  ok(st2.already === true, '이미 있으면 already');
  const ids = (await q("select sign_id from signs order by sign_id")).map(x => x.sign_id.slice(-3)).join(',');
  ok(ids === '001,002,003', '서명 번호 이어 붙임 ' + ids);

  // ══ 3-2 서류작업: 명일 작업 · TBM · 종합업무일지 (03_docs.sql) ══
  await db.exec(SQL('03_docs.sql')); await db.exec(SQL('03_docs.sql'));
  ok(true, '03_docs.sql 실행됨 (두 번)');
  const call = async (fn, args) => (await as('authenticated', 'select ' + fn + '(' + args.map((_, i) => '$' + (i + 1)).join(',') + ') r', args))[0].r;
  const callErr = async (fn, args) => { try { await call(fn, args); return ''; } catch (e) { await db.exec('reset role'); return e.message; } };
  const tk = (await login('1234', 'docs')).token;   // 앞에서 쓴 표는 로그아웃 시험으로 끝남
  const J = o => JSON.stringify(o);
  const PUB = 'https://kjhsduhufwaihhlfdipf.supabase.co/storage/v1/object/public/ws-files/';
  const F = (kind, n, ext) => { const p = kind + '/' + ym + '/' + n + '.' + (ext || 'jpg'); return { url: PUB + p, path: p }; };
  const tomorrow = iso(Date.parse(D) + 864e5), yest = iso(Date.parse(D) - 864e5);
  ok(/permission denied/.test(await asErr('anon', "select ws_next_work_get('x','')")), '비로그인: 명일 작업 못 부름');
  ok(/permission denied/.test(await asErr('authenticated', 'select ws_nw_data(current_date)')), '로그인 기기: 도우미(ws_nw_data) 못 부름');
  ok(/permission denied/.test(await asErr('authenticated', "select ws_add_file('x','{}','','','','')")), '로그인 기기: 도우미(ws_add_file) 못 부름');
  ok(/LOGIN/.test(await callErr('ws_tbm_get', ['bad.token', ''])), '틀린 기기 표 → LOGIN');

  // 명일 작업
  let n = await call('ws_next_work_get', [tk, '']);
  ok(n.ok && n.defaultDate === tomorrow && n.date === tomorrow && n.workDay === D && n.ver === '' && n.rows.length === 0, '명일 작업: 기본 일자 = 내일, 빈 표');
  ok((await call('ws_next_work_get', [tk, '2026-13-40'])).ok === false, '명일 작업: 틀린 날짜 → 안내');
  const rows1 = [{ dept: '전방파트', place: '  1층  복도 ', work: '<b>등 교체</b> 사다리', note: '' }, { dept: '기건파트', place: '', work: ' ', note: '' }];
  n = await call('ws_next_work_save', [tk, D, J(rows1), '']);
  ok(n.ok && n.rows.length === 1 && n.rows[0].place === '1층 복도' && n.rows[0].work === 'b등 교체/b 사다리' && n.by === '홍길동' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{6}$/.test(n.ver), '명일 작업 저장: 빈 줄 빼고 글자 정리, ver ' + n.ver);
  const v1 = n.ver;
  n = await call('ws_next_work_save', [tk, D, J(rows1), '']);
  ok(n.ok === false && n.conflict && /홍길동님이 먼저/.test(n.error) && n.rows.length === 1, '명일 작업: 옛 ver로 저장 → 겹침 안내 + 새 내용');
  n = await call('ws_next_work_save', [tk, D, J([{ dept: '없는부서', work: 'x' }]), v1]);
  ok(n.ok === false && /부서/.test(n.error), '명일 작업: 부서 없으면 안내');
  n = await call('ws_next_work_save', [tk, D, J(Array.from({ length: 31 }, () => ({ dept: '전방파트', work: 'x' }))), v1]);
  ok(n.ok === false && /30줄/.test(n.error), '명일 작업: 31줄 → 안내');
  n = await call('ws_next_work_save', [tk, D, J([rows1[0], { dept: '기건파트', place: 'B1', work: '펌프 점검', note: '오전' }]), v1]);
  ok(n.ok && n.rows.length === 2 && n.ver > v1, '명일 작업: 새 ver로 다시 저장 (2줄)');
  n = await call('ws_next_work_get', [tk, tomorrow]);
  ok(n.ok && n.prevDate === D && Array.isArray(n.dates) && n.dates.indexOf(D) !== -1, '명일 작업: 최근 저장일(prevDate) 및 저장일 목록(dates) 반환');

  // TBM
  let t = await call('ws_tbm_get', [tk, '']);
  ok(t.ok && t.day === D && !t.saved && t.works.length === 2 && t.works[0].n === '' && t.checks === null, 'TBM: 저장 전 → 그날 명일 작업 2줄을 가져옴');
  ok(t.risks.length === 18 && t.risks[0].words[0] === '사다리' && t.risks[0].fixes[0].on === true && !/✓/.test(t.risks[0].fixes[0].t) && t.risks[0].fixes[2].on === false, 'TBM: 위험성 목록 18줄, ✓ = 미리 체크');
  ok(t.signs.length >= 1 && t.signs[0].no === 1 && /^https:\/\/x\/sign\//.test(t.signs[0].img) && /^\d{2}:\d{2}$/.test(t.signs[0].at) && t.manager && t.manager.name === '홍길동', 'TBM: 서명 목록(그림 주소) · 관리감독자 소장');
  ok(/파일 정보/.test(await callErr('ws_tbm_save', [tk, J({ works: [] }), J({ meet: { url: 'https://evil/x.jpg', path: 'tbm_meet/2026-11/a.jpg' } })])), 'TBM: 버킷 밖 사진 주소 → 거부');
  ok(/파일 정보/.test(await callErr('ws_tbm_save', [tk, J({ works: [] }), J({ meet: F('sign', 'a') })])), 'TBM: 다른 종류 경로 → 거부');
  const w0 = { place: '1층', work: '등 교체', dept: '전방파트', n: 'x', risk: 'r', kind: 'k', p: 5, s: '2', fixes: ['a', 'b', '', 'c', 'd', 'e', 'f', 'g'] };
  let sv = await call('ws_tbm_save', [tk, J({ day: '', works: [w0], checks: { 사다리: true, 비계: false, 없는칸: true } }), J({ meet: F('tbm_meet', 'm1') })]);
  ok(sv.ok && /^\d{4}-/.test(sv.at), 'TBM 저장');
  t = await call('ws_tbm_get', [tk, '']);
  const tw = t.works[0];
  ok(t.saved && tw.n === '' && tw.p === '' && tw.s === 2 && tw.fixes.join('') === 'abcde' && J(t.checks) === '{"사다리":true}' && /tbm_meet\/.+m1\.jpg$/.test(t.photos.meet) && t.photos.chant === '', 'TBM: 숫자·개선조치(앞 6개 중 빈칸 빼고)·체크칸 정리, 회의 사진 주소');
  ok((await one('select tbm_id from tbm')).tbm_id === 'WS-TB-' + D.replace(/-/g, '') + '-001', 'TBM 번호 WS-TB-날짜-001');
  sv = await call('ws_tbm_save', [tk, J({ works: Array(31).fill(w0) }), '{}']);
  ok(sv.ok === false && /30줄/.test(sv.error), 'TBM: 31줄 → 안내');
  await call('ws_tbm_save', [tk, J({ works: [w0] }), J({ chant: F('tbm_chant', 'c1') })]);
  t = await call('ws_tbm_get', [tk, '']);
  ok(/m1\.jpg$/.test(t.photos.meet) && /c1\.jpg$/.test(t.photos.chant), 'TBM: 구호 사진만 바꿔도 회의 사진은 그대로');
  const sid = t.signs.map(x => x.id);
  let pd = await call('ws_tbm_save_pdf', [tk, J({ pdf: F('tbm_pdf', 'p1', 'pdf') }), J(sid), null, '']);
  ok(pd.ok && pd.pdf.signs === sid.length && /p1\.pdf$/.test(pd.pdf.url) && pd.pdf.shared === true, 'TBM PDF 저장 (서명 ' + sid.length + '명)');
  ok((await one('select count(*)::int n from signs where tbm_used')).n === sid.length, 'TBM PDF: 쓰인 서명 표시');
  ok((await one("select file_name from files where kind = 'tbm_pdf'")).file_name === D + '_TBM.pdf', 'TBM PDF 파일 이름 ' + D + '_TBM.pdf');
  t = await call('ws_tbm_get', [tk, '']);
  ok(t.pdf && t.pdf.at >= t.at, 'TBM: PDF 뒤 고친 것 없음 (pdf.at ≥ at)');
  pd = await call('ws_tbm_save_pdf', [tk, J({ pdf: F('tbm_pdf', 'p2', 'pdf') }), '[]', null, yest]);
  ok(pd.ok === false && /먼저/.test(pd.error), 'TBM: 저장 안 한 지난 날 PDF → 「먼저 저장」');
  pd = await call('ws_tbm_save_pdf', [tk, J({ pdf: F('tbm_pdf', 'p3', 'pdf') }), '[]', J({ day: yest, works: [] }), yest]);
  ok(pd.ok && (await call('ws_tbm_get', [tk, yest])).saved === true, 'TBM: 지난 날짜 저장 + PDF 한 번에');
  ok((await call('ws_tbm_get', [tk, tomorrow])).day === D, 'TBM: 앞날을 고르면 오늘');

  // 종합업무일지
  const prevY = (Number(D.slice(0, 4)) - 1) + D.slice(4);
  const usePrevY = (Number(yest.slice(0, 4)) - 1) + (yest.slice(4) === '-02-29' ? '-02-28' : yest.slice(4));
  await q('insert into daily_log (log_date, electricity, business_hours) values ($1, 999, 10), ($2, 100, 9), ($3, 50, 12)', [prevY, usePrevY, yest]);   // 과거자료 (updated_at 없음): prevY = 영업·날씨 전년, usePrevY = 전기·에너지 전년 전날
  let lg = await call('ws_log_get', [tk, '']);
  ok(lg.ok && lg.day === D && lg.prevDay === prevY && lg.useDay === yest && lg.usePrevDay === usePrevY && lg.cur === null && lg.ver === '' && lg.vals.y['전기'] === 50 && lg.vals.p['전기'] === 100 && lg.prev['영업시간'] === '10', '일지: 빈 날, 어제·전년 전날 전기값(' + usePrevY + ') · 전년 영업시간(' + prevY + ')');
  ok(lg.tbm['전기방재'].length === 0 && lg.tbm['기계건축'].length === 0, '일지: TBM 작업 표·명일 작업 일정은 금일작업에 안 가져옴 (결정 268)');
  ok((await call('ws_log_get', [tk, '2099-01-01'])).day === D, '일지: 앞날 → 오늘');
  const base = { 영업시간: '11', 전기: '1,234.5', 날씨: '맑음', 미세먼지등급: '보통', 비고: '줄1\n줄2<x>', works: { 전기방재: ['a', ' ', 'b'], 기계건축: [] } };
  lg = await call('ws_log_save', [tk, D, J(Object.assign({}, base, { 전기: '12a' })), '', '{}']);
  ok(lg.ok === false && /전기 칸에는 숫자만/.test(lg.error), '일지: 숫자 칸에 글자 → 안내');
  lg = await call('ws_log_save', [tk, D, J(Object.assign({}, base, { 미세먼지등급: '최악' })), '', '{}']);
  ok(lg.ok === false && /등급/.test(lg.error), '일지: 등급 틀림 → 안내');
  lg = await call('ws_log_save', [tk, tomorrow, J(base), '', '{}']);
  ok(lg.ok === false && /일자/.test(lg.error), '일지: 앞날 저장 → 안내');
  lg = await call('ws_log_save', [tk, D, J(base), '', J({ night: F('log_night', 'n1') })]);
  ok(lg.ok && lg.cur['전기'] === '1234.5' && lg.cur['영업시간'] === '11' && lg.cur.works['전기방재'].join() === 'a,b' && lg.cur['비고'] === '줄1\n줄2x' && lg.cur['작성자'] === '홍길동' && /n1\.jpg$/.test(lg.night) && lg.ver && lg.by === '홍길동', '일지 저장: 숫자·금일작업·비고(줄바꿈 둠)·야간 그림');
  const incM = Number(yest.slice(8)) >= 2, incY = yest.slice(5) !== '01-01';
  ok(lg.month.c['전기'] === (incM ? 1284.5 : 1234.5) && lg.year.c['전기'] === (incY ? 1284.5 : 1234.5) && lg.year.p['전기'] === 100, '일지: 월·년 누계(사용 기준일 ' + yest + ') ' + lg.month.c['전기'] + ' · 전년 ' + lg.year.p['전기']);
  const lv = lg.ver;
  lg = await call('ws_log_save', [tk, D, J(base), '', '{}']);
  ok(lg.ok === false && lg.conflict && /홍길동님이 먼저/.test(lg.error) && lg.cur, '일지: 옛 ver → 겹침 안내 + 새 내용');
  await q("update daily_log set t_min = -3, weather_source = '네이버' where log_date = $1", [D]);   // 오후 1시 날씨 자동 (구글이 넣음, 수정시각 그대로)
  lg = await call('ws_log_save', [tk, D, J(Object.assign({}, base, { 날씨: '', 최저: '', night: '-' })), lv, '{}']);
  ok(lg.ok && lg.cur['최저'] === '-3' && lg.cur['날씨'] === '맑음' && lg.cur['날씨출처'] === '네이버' && lg.night === '', '일지: 빈칸으로 보내도 자동 날씨는 그대로, 야간 그림 빼기');
  lg = await call('ws_log_save_pdf', [tk, D, J({ pdf: F('log_pdf', 'l1', 'pdf') }), null, lv]);
  ok(lg.ok === false && lg.conflict, '일지 PDF: 옛 ver → 겹침');
  const lv2 = (await call('ws_log_get', [tk, D])).ver;
  // 전년 빈 칸 직접 입력 저장: usePrevY의 빈 시수는 채우고 이미 있는 전기(100)는 덮어쓰지 않음
  lg = await call('ws_log_save', [tk, D, J(Object.assign({}, base, { prev: { 시수: '88.5', 전기: '777' } })), lv2, '{}']);
  ok(lg.ok && lg.vals.p['시수'] === 88.5 && lg.vals.p['전기'] === 100, '일지: 전년 빈 칸(시수) 직접 입력 저장 · 기존 값(전기 100)은 유지');
  const lv3 = lg.ver;
  lg = await call('ws_log_save_pdf', [tk, D, J({ pdf: F('log_pdf', 'l1', 'pdf') }), null, lv3]);
  ok(lg.ok && lg.pdf && /l1\.pdf$/.test(lg.pdf.url) && lg.warn === '', '일지 PDF 저장');
  lg = await call('ws_log_save_pdf', [tk, yest, J({ pdf: F('log_pdf', 'l2', 'pdf'), night: F('log_night', 'n2') }), J(base), '']);
  ok(lg.ok && lg.day === yest && /l2\.pdf$/.test(lg.pdf.url) && /n2\.jpg$/.test(lg.night) && lg.cur['작성자'] === '홍길동', '일지: 과거자료 날(ver 빈칸)을 고쳐 저장 + PDF 한 번에');
  ok((await one("select count(*)::int n from files where kind like 'log_%' and not is_archived")).n === 4, '일지 파일 4개가 files 표에 (드라이브 이관 대상)');
  // ══ 3-3 출근현황 (04_attendance.sql) ══
  await db.exec(SQL('04_attendance.sql')); await db.exec(SQL('04_attendance.sql'));
  ok(true, '04_attendance.sql 실행됨 (두 번)');
  await db.exec('delete from roster; delete from roster_changes; delete from default_holidays');
  ok(/permission denied/.test(await asErr('anon', "select ws_att_get('x','')")), '비로그인: 출근현황 못 부름');
  ok(/permission denied/.test(await asErr('authenticated', "select ws_at_is_day('')")), '로그인 기기: 도우미(ws_at_is_day) 못 부름');
  const kk = (await login('5678', 'at1', 'https://x/sign/k.png', 'sign/2026-11/k.png')).token;   // 김철수 (직원)
  const yy = (await login('2468', 'at2')).token;   // 이영희 (직원, 근무표에 없음)
  ok(!!kk && !!yy, '김철수·이영희 로그인');
  let at = await call('ws_att_get', [tk, '']);
  ok(at.ok && at.date === D && at.people.length === 0 && at.ju.length === 0 && at.canFix === false && at.canBoss === true && at.months.length === 0, '출근현황: 근무표 없음 → 빈 표, 소장은 canBoss');
  ok((await call('ws_att_get', [tk, '2026-02-30'])).ok === false, '출근현황: 틀린 날짜 → 안내');
  const lastDay = new Date(Date.UTC(Number(D.slice(0, 4)), Number(D.slice(5, 7)), 0)).getUTCDate();
  const dd = v => { const a = Array(lastDay + 3).fill(''); a[di] = v; return a; };   // 그날만 v (말일보다 길게 → 잘림)
  const roster = [{ sec: '전기', role: '소장', name: '홍길동', days: dd('') }, { sec: '기계', role: '기사', name: '김철수', days: dd('야') },
    { sec: '기계', role: '기사', name: '', days: [] }, { sec: 'x', role: '', name: '' }];
  let pt = await call('ws_att_put', [kk, ym, J(roster), null]);
  ok(pt.ok === false && /소장·부소장·총무만/.test(pt.error), '엑셀 올리기: 직원(대표 아님) → 막음');
  ok((await call('ws_att_put', [tk, '2026-13', J(roster), null])).ok === false, '엑셀 올리기: 틀린 달 → 안내');
  ok((await call('ws_att_put', [tk, ym, '[]', null])).ok === false, '엑셀 올리기: 줄 없음 → 안내');
  pt = await call('ws_att_put', [tk, ym, J(roster), J(F('roster_xlsx', 'r1', 'xlsx'))]);
  ok(pt.ok && pt.count === 3, '엑셀 올리기: 이름·직책 없는 줄 빼고 3줄 (공석 줄은 남김)');
  const fx = await one("select f.file_name, f.drive_folder, count(r.*)::int n from files f join roster r on r.xlsx_file_id = f.id where f.kind = 'roster_xlsx' group by 1, 2");
  ok(fx && fx.file_name === ym + '_근무스케줄.xlsx' && fx.n === 3, '엑셀 원본 파일 줄 ' + (fx && fx.file_name));
  ok((await one('select max(jsonb_array_length(days))::int n from roster')).n === lastDay, '일별 값은 말일까지만');
  at = await call('ws_att_get', [tk, '']);
  ok(at.people.length === 3 && at.people[1].v === '야' && at.people[1].raw === '야' && at.people[2].name === '' && at.people[2].v === '' && at.upBy === '홍길동' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(at.upAt), '출근현황: 사람 3줄 · 그날 값 · 올린 사람·시각');
  ok(at.ju.length === lastDay && at.ju[di] === 1 && at.months.join() === ym, '달력 주간 인원: 그날 1명 (야간·공석 뺌), 날 수 ' + at.ju.length);
  const kat = await call('ws_att_get', [kk, '']);
  ok(kat.canFix === true && kat.canBoss === false, '김철수(그날 야간): 고칠 수 있음, 대표 아님');
  ok((await call('ws_att_get', [yy, ''])).canFix === false, '이영희(근무표에 없음): 못 고침');
  pt = await call('ws_att_put', [kk, ym, J([{ sec: '기계', role: '총무', name: '김철수', days: [] }]), null]);
  ok(pt.ok === false, '이미 있는 달: 새 엑셀에 총무로 적어도 지금 달 대표가 아니면 막음');
  pt = await call('ws_att_put', [tk, ym, J(roster), null]);
  const rc = await one('select count(*) filter (where not deleted)::int live, count(*)::int total, min(seq) filter (where not deleted)::int s from roster');
  ok(pt.ok && rc.live === 3 && rc.total === 6 && rc.s === 4, '같은 달 다시 올림: 예전 줄은 지움 표시, 순서 번호 이어서');
  let fxr = await call('ws_att_fix', [kk, D, '홍길동', '연']);
  ok(fxr.ok && fxr.people[0].v === '연' && fxr.people[0].fix.by === '김철수' && fxr.ju[di] === 0, '그날 고치기: 야간 근무자가 홍길동 → 연 (주간 인원 0)');
  ok((await one("select old_value from roster_changes order by id desc limit 1")).old_value === '', '근무변경에 원래 값(출근) 남김');
  ok((await call('ws_att_fix', [kk, D, '홍길동', '외출'])).ok === false, '그날 고치기: 없는 상태 → 안내');
  ok(/근무표에 없는/.test((await call('ws_att_fix', [kk, D, '이영희', '연'])).error), '그날 고치기: 근무표에 없는 이름 → 안내');
  ok(/고칠 수 있습니다/.test((await call('ws_att_fix', [yy, D, '홍길동', '휴'])).error), '그날 고치기: 권한 없는 직원 → 막음');
  fxr = await call('ws_att_fix', [kk, D, '홍길동', '(되돌림)']);
  ok(fxr.ok && fxr.people[0].v === '' && fxr.people[0].fix === null, '되돌림 → 엑셀 값(출근)');
  ok(/파트장만/.test((await call('ws_att_holiday', [kk, '김철수', J(['월']), D])).error), '기본 휴일: 직원 → 막음');
  ok(/근무표에 없는/.test((await call('ws_att_holiday', [tk, '이영희', J(['월']), D])).error), '기본 휴일: 근무표에 없는 이름 → 안내');
  const hd = await call('ws_att_holiday', [tk, '홍길동', J(['토', '월', '월', '없음']), '']);
  ok(hd.ok && hd.people[0].hol === '월,토', '기본 휴일: 요일 정리 (겹침·없는 요일 빼고 순서대로) → ' + hd.people[0].hol);
  ok((await call('ws_att_holiday', [tk, '홍길동', '[]', D])).people[0].hol === '', '기본 휴일 비우기');
  // 파트 · 직원 삭제 (사용자 11-26): 소장·관리파트만. 관리파트 직원 박가짜(T09, 번호 규칙 S### 밖이라 뒤 시험에 안 걸림)
  await q("insert into staff (staff_id, name, part, role, pin_salt, pin_hash) values ('T09', '박가짜', '관리', '직원', 'saltT09', $1)", [sha('saltT09' + '1357')]);
  await q("insert into roster (ym, seq, section, role, name, days) values ($1, 99, '관리', '기사', '박가짜', '[]')", [ym]);
  const pk = (await login('1357', 'at9', 'https://x/sign/p.png', 'sign/2026-11/p.png')).token;
  let ag = await call('ws_att_get', [pk, D]);
  ok(ag.canStaff && !ag.canBoss && ag.people.find(x => x.name === '김철수').part === '기건파트' && ag.people.find(x => !x.name).part === null, '관리파트 직원: 파트·삭제 권한 · 사람마다 직원 파트 (로그인 직원 아니면 null)');
  ok(!(await call('ws_att_get', [kk, D])).canStaff && /소장·관리파트만/.test((await call('ws_att_part', [kk, '김철수', '전방파트', D])).error), '일반 직원: 파트 못 바꿈');
  ok(/전방파트나 기건파트/.test((await call('ws_att_part', [pk, '김철수', '관리', D])).error), '파트는 전방·기건만');
  ag = await call('ws_att_part', [pk, '김철수', '전방파트', D]);
  ok(ag.ok && ag.people.find(x => x.name === '김철수').part === '전방파트', '관리파트 직원이 김철수 → 전방파트');
  await call('ws_att_part', [pk, '김철수', '기건파트', D]);
  // 파트장 (사용자 12-03): 상태·기본 휴일만, 엑셀·직원 관리는 안 됨
  await q("update roster set role = '전기파트장' where name = '김철수' and not deleted");
  const ld = await call('ws_att_holiday', [kk, '김철수', '[]', D]);
  ok(ld.ok && ld.canHol && ld.canFix && !ld.canBoss && !ld.canStaff, '파트장: 상태·기본 휴일 됨, 대표·직원 관리 아님');
  ok(/소장·부소장·총무만/.test((await call('ws_att_put', [kk, ym, J([{ sec: '기계', role: '기사', name: '김철수', days: [] }]), null])).error) && /소장·관리파트만/.test((await call('ws_att_remove', [kk, '홍길동', D])).error), '파트장: 엑셀 올리기·직원 삭제는 막음');
  await q("update roster set role = '기사' where name = '김철수' and not deleted");
  // 직책 바꾸기 (사용자 12-01)
  ok(/소장·관리파트만/.test((await call('ws_att_role', [kk, '김철수', '주임', D])).error) && /고를 수 없는/.test((await call('ws_att_role', [pk, '김철수', '소장', D])).error), '직책: 일반 직원 막음 · 소장으로는 못 바꿈');
  ok(/엑셀로만/.test((await call('ws_att_role', [pk, '홍길동', '주임', D])).error), '직책: 소장 줄은 못 바꿈');
  ag = await call('ws_att_role', [pk, '김철수', '주임', D]);
  ok(ag.ok && ag.people.find(x => x.name === '김철수').role === '주임', '관리파트 직원이 김철수 직책 → 주임');
  ok(/소장·관리파트만/.test((await call('ws_att_remove', [kk, '박가짜', D])).error) && /내 계정/.test((await call('ws_att_remove', [pk, '박가짜', D])).error), '직원 삭제: 일반 직원·자기 자신 막음');
  ag = await call('ws_att_remove', [tk, '박가짜', D]);
  const gone = await one("select active, pin_hash, (select count(*)::int from ws_sessions where staff_id = 'T09') n, (select count(*)::int from roster where name = '박가짜' and not deleted) r from staff where staff_id = 'T09'");
  ok(ag.ok && !ag.people.some(x => x.name === '박가짜') && gone.active === false && gone.pin_hash === null && gone.n === 0 && gone.r === 0, '직원 삭제: 근무표에서 빠짐 · 사용 중지 · PIN 지움 · 기기 표 지움');
  ok(!(await login('1357', 'at9')).ok, '삭제한 직원은 PIN으로 로그인 못 함');
  // ══ 3-4 소화기 (05_fire.sql) ══
  await db.exec(SQL('05_fire.sql')); await db.exec(SQL('05_fire.sql'));
  ok(true, '05_fire.sql 실행됨 (두 번)');
  ok(/permission denied/.test(await asErr('anon', "select ws_fe_list('x')")), '비로그인: 소화기 목록 못 부름');
  ok(/permission denied/.test(await asErr('authenticated', "select ws_fe_status_('2026-11')")), '로그인 기기: 도우미(ws_fe_status_) 못 부름');
  ok(/permission denied/.test(await asErr('anon', 'select * from fire_ext')), '비로그인: 소화기 표는 여전히 못 읽음');
  ok((await call('ws_fe_add', [tk, J({ floor: '11F', store: 'x' })])).error === '층을 골라 주세요.', '소화기 등록: 없는 층 → 안내');
  ok((await call('ws_fe_add', [tk, J({ floor: '1F', store: '  ' })])).error === '위치를 적어 주세요.', '소화기 등록: 매장명 없음 → 안내');
  let fl = await call('ws_fe_add', [tk, J({ floor: '1F', store: '1층 카페(A)', count: '3' })]);
  const mine = fl.items.filter(x => x.store === '1층 카페(A)');
  ok(fl.ok && fl.added.join() === '1층 카페(A)-소화기1,1층 카페(A)-소화기2,1층 카페(A)-소화기3' && mine.length === 3 && mine.every(x => /^[2-9a-km-np-z]{12}$/.test(x.token)), '소화기 3대 등록: 이름·12자리 QR');
  ok(/^WS-FE-\d{8}-001$/.test(mine[0].id), '소화기 번호 WS-FE-날짜-001 ' + mine[0].id);
  fl = await call('ws_fe_add', [tk, J({ floor: '1F', store: '1층 카페(A)', count: 0 })]);
  ok(fl.added.join() === '1층 카페(A)-소화기4' && /-004$/.test(fl.items.find(x => x.no === 4 && x.store === '1층 카페(A)').id), '개수 0 → 1대, 번호 이어서 (4)');
  const FL = ['B1', '1F', '2F', '3F', '4F', '5F', '6F'];
  ok(fl.items.every((x, i, a) => !i || FL.indexOf(a[i - 1].floor) <= FL.indexOf(x.floor)), '목록은 층 순서');
  ok((await call('ws_fe_delete', [tk, '[]'])).ok === false, '지울 것 없음 → 안내');
  const del = fl.items.find(x => x.no === 4 && x.store === '1층 카페(A)');
  fl = await call('ws_fe_delete', [tk, J([del.id, 'nothing'])]);
  ok(fl.count === 1 && !fl.items.some(x => x.id === del.id), '소화기 지우기 (목록에서 빠짐)');
  ok(fl.execUrl === '' && fl.label.w === 50 && fl.label.dpi === 203, 'QR 주소 설정 없음 → 빈칸(화면이 채움), 라벨 기본 50mm');
  await q("insert into settings (key, value) values ('바로가기주소', 'https://a.github.io/fm/ws/?x=1') on conflict (key) do update set value = excluded.value");
  ok((await call('ws_fe_list', [tk])).execUrl === 'https://a.github.io/fm/ws/', 'QR 주소 = 설정 바로가기주소 (? 뒤는 뺌)');
  ok(/15~100/.test((await call('ws_label_save', [tk, 10, 50])).error), '라벨 크기 범위 밖 → 안내');
  const lb = await call('ws_label_save', [tk, 60.04, 40]);
  ok(lb.ok && lb.label.w === 60 && lb.label.h === 40 && (await one("select value from settings where key = '라벨가로mm'")).value === '60', '라벨 크기 저장 60×40');

  // QR 점검 입력 (비로그인)
  const qr = mine[0].token, anonCall = async (fn, args) => (await as('anon', 'select ' + fn + '(' + args.map((_, i) => '$' + (i + 1)).join(',') + ') r', args))[0].r;
  ok((await anonCall('ws_check_init', ['zzzzzzzzzzzz'])).ok === false, 'QR 점검: 없는 QR → 안내');
  let ci = await anonCall('ws_check_init', [qr]);
  ok(ci.ok && ci.fe.name === '1층 카페(A)-소화기1' && ci.exists === false && ci.photo.w === 640 && ci.ym === ym && ci.window.end === 5, 'QR 점검: 비로그인도 열림 (소화기 이름·이번 달)');
  ok((await asErr('anon', "insert into storage.objects (bucket_id, name) values ('ws-files', $1)", ['fire/' + qr + '/' + ym + '/a1.jpg'])) === '', 'QR 점검: 비로그인이 진짜 QR 경로에 사진 올림');
  ok(/row-level security/.test(await asErr('anon', "insert into storage.objects (bucket_id, name) values ('ws-files', $1)", ['fire/zzzzzzzzzzzz/' + ym + '/a2.jpg'])), 'QR 점검: 없는 QR 경로 → 올리기 막음');
  ok(/row-level security/.test(await asErr('anon', "insert into storage.objects (bucket_id, name) values ('ws-files', $1)", ['tbm_meet/' + ym + '/a3.jpg'])), 'QR 점검: 다른 경로 → 올리기 막음');
  const FQ = (n, ext) => { const p = 'fire/' + qr + '/' + ym + '/' + n + '.' + ext; return { url: PUB + p, path: p }; };
  let cs = await anonCall('ws_check_submit', [qr, J({ state: '이상없음' }), '{}']);
  ok(cs.ok === false && cs.error === '압력계 사진, 상태입력, 서명이(가) 비어 있습니다.', 'QR 점검: 파일 없음 → 빈 칸 안내');
  ok((await anonCall('ws_check_submit', [qr, J({}), J({ photo: FQ('p', 'png'), memo: FQ('m', 'png'), name: FQ('n', 'png') })])).ok === false, 'QR 점검: 사진이 jpg 아니면 거부');
  const files3 = J({ photo: FQ('p1', 'jpg'), memo: FQ('m1', 'png'), name: FQ('n1', 'png') });
  cs = await anonCall('ws_check_submit', [qr, J({ state: '이상있음' }), files3]);
  ok(cs.ok && cs.state === '이상있음' && /^WS-FC-\d{8}-001$/.test(cs.checkId) && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(cs.at), 'QR 점검 입력 ' + cs.checkId);
  const ff = await q("select kind, file_name, drive_folder, created_by from files where kind like 'fire_%' order by kind");
  ok(ff.length === 3 && ff.find(x => x.kind === 'fire_photo').file_name === iso(Date.now() + 9 * 3600e3) + '_소화기점검-1층-카페-A-소화기1_001.jpg' && ff[0].drive_folder === '소화기점검/' + iso(Date.now() + 9 * 3600e3).slice(0, 7) && ff[0].created_by === '매장 직원(QR)', '점검 파일 3개 이름·폴더 ' + ff.find(x => x.kind === 'fire_photo').file_name);
  cs = await anonCall('ws_check_submit', [qr, J({ state: '이상없음' }), files3]);
  ok(cs.ok === false && cs.exists === true, 'QR 점검: 이번 달 이미 있음 → 덮어쓸지 물음');
  cs = await anonCall('ws_check_submit', [qr, J({ state: '이상없음', overwrite: true }), J({ photo: FQ('p2', 'jpg'), memo: FQ('m2', 'png'), name: FQ('n2', 'png') })]);
  const oc = await one('select overwrite_count n, state from fire_checks where check_id = $1', [cs.checkId]);
  ok(cs.ok && /-001$/.test(cs.checkId) && oc.n === 1 && oc.state === '이상없음', 'QR 점검 덮어쓰기: 같은 번호, 덮어쓴 횟수 1');
  ok((await anonCall('ws_check_init', [qr])).exists === true, 'QR 점검: 다시 열면 「이미 있음」');
  ok((await anonCall('ws_check_init', [del.token])).ok === false, 'QR 점검: 지운 소화기 QR → 안내');
  await db.exec('reset role'); await db.exec(SQL('31_fe_past.sql')); await db.exec(SQL('31_fe_past.sql'));
  const past = await anonCall('ws_check_past', [qr]);
  ok(past.ok && past.rows[0].ym === ym && past.rows[0].state === 'ok' && Object.keys(past.rows[0]).sort().join() === 'day,late,state,text,ym' && (await anonCall('ws_check_past', [del.token])).ok === false, '지난 점검(비로그인): 상태·글자만, 사진·서명 없음 · 지운 QR은 거절');

  // 점검 현황
  let fs = await call('ws_fe_status', [tk, 'bad']);
  const it = fs.items.find(x => x.id === mine[0].id);
  ok(fs.ok && fs.ym === fs.curYm && it.state === 'ok' && it.checkId === cs.checkId && fs.counts.total === fs.items.length && fs.counts.ok >= 1, '점검 현황: 이번 달, 입력한 소화기 점검완료');
  ok(!fs.items.some(x => x.id === del.id) && fs.months[fs.months.length - 1] === fs.curYm, '점검 현황: 이번 달 지운 소화기(기록 없음)는 안 보임, 달 목록 끝 = 이번 달');
  await q("insert into fire_ext (fe_id, floor, store_name, name, qr_token, created_at, active, deleted_at) values ('F9','1F','마','1','q9', now() - interval '5 days', false, now())");
  await q("insert into fire_checks (check_id, ym, fe_id, state, entered_at) values ('C9', $1, 'F9', '이상없음', now())", [fs.ym]);
  ok(!(await call('ws_fe_status', [tk, fs.ym])).items.some(x => x.id === 'F9'), '점검 현황: 이번 달 점검을 입력했어도 이번 달에 지운 소화기는 안 보임 (결정 250)');
  const dt = await call('ws_fe_detail', [tk, cs.checkId]);
  ok(dt.ok && /p2\.jpg$/.test(dt.photo) && /m2\.png$/.test(dt.signA) && /n2\.png$/.test(dt.signB) && dt.state === '이상없음', '점검 내용 보기: 새 사진·손글씨 주소');
  ok((await call('ws_fe_detail', [tk, 'nope'])).ok === false, '점검 내용: 없는 번호 → 안내');
  // 결정 398: 상태입력 글자 + 서명 (문구 손글씨 그림 없음)
  const tx = await anonCall('ws_check_submit', [qr, J({ state: '이상없음', text: '  외관.압력 이상없음 ', overwrite: true }), J({ photo: FQ('p3', 'jpg'), name: FQ('n3', 'png') })]);
  const dt2 = await call('ws_fe_detail', [tk, tx.checkId]);
  ok(tx.ok && dt2.text === '외관.압력 이상없음' && !dt2.signA && /n3\.png$/.test(dt2.signB), '상태입력 글자 + 서명으로 저장 · 점검 내용에 글자와 서명');
  ok((await anonCall('ws_check_submit', [qr, J({ state: '이상없음', text: '   ', overwrite: true }), J({ photo: FQ('p3', 'jpg'), name: FQ('n3', 'png') })])).error === '상태입력이(가) 비어 있습니다.', '상태입력이 빈칸뿐이면 거부');
  // 점검 기록 삭제 (결정 290)
  ok(/permission denied/.test(await asErr('anon', "select ws_fe_check_delete('x', 'C1')")), '점검 기록 삭제: 비로그인은 못 부름');
  ok(/LOGIN/.test(await asErr('authenticated', "select ws_fe_check_delete('틀린표', 'C1')")), '점검 기록 삭제: 틀린 표 → LOGIN');
  ok((await call('ws_fe_check_delete', [tk, 'nope'])).ok === false, '점검 기록 삭제: 없는 번호 → 안내');
  // 결정 386: 소장·부소장·파트장만
  await q("update staff set role = '직원' where staff_id = 'S001'");
  const fcdNo = await call('ws_fe_check_delete', [tk, cs.checkId]);
  ok(fcdNo.ok === false && /소장·부소장·파트장만/.test(fcdNo.error) && (await call('ws_fe_detail', [tk, cs.checkId])).ok, '점검 삭제 (결정 386): 직원은 못 지움 · 기록 그대로');
  await q("update staff set role = '파트장' where staff_id = 'S001'");
  const fcd = await call('ws_fe_check_delete', [tk, cs.checkId]);
  await q("update staff set role = '소장' where staff_id = 'S001'");
  const fs2 = await call('ws_fe_status', [tk, fs.ym]), it2 = fs2.items.find(x => x.id === mine[0].id);
  ok(fcd.ok && fcd.ym === fs.ym && it2 && it2.state !== 'ok' && it2.checkId === '' && (await call('ws_fe_detail', [tk, cs.checkId])).ok === false, '점검 기록 삭제 → 소화기는 남고 그 달 「미입력」, 내용 보기 안 됨');
  ok((await call('ws_fe_check_delete', [tk, cs.checkId])).ok === false && (await one("select deleted from fire_checks where check_id = $1", [cs.checkId])).deleted === true, '점검 기록 삭제: 줄은 남고 삭제됨 표시 · 두 번은 안 됨');
  // ══ 3-5 전열필증 (06_eh.sql) ══
  await db.exec(SQL('06_eh.sql')); await db.exec(SQL('06_eh.sql'));
  ok(true, '06_eh.sql 실행됨 (두 번)');
  ok(/permission denied/.test(await asErr('anon', "select ws_eh_list('x', '1F')")), '비로그인: 전열 목록 못 부름');
  ok(/permission denied/.test(await asErr('authenticated', "select ws_eh_out('1F')")), '로그인 기기: 도우미(ws_eh_out) 못 부름');
  let eh = await call('ws_eh_list', [tk, 'zz']);
  ok(eh.ok && eh.floor === '1F' && eh.floors.length === 10 && eh.empty === true && eh.dpi === 203, '전열 목록: 없는 층 → 1F, 층 10개, 비어 있음');
  ok((await call('ws_eh_store_save', [tk, J({ floor: '7F', name: 'a' })])).error === '층을 골라 주세요.', '매장 추가: 없는 층 → 안내');
  eh = await call('ws_eh_store_save', [tk, J({ floor: '2F', name: '샤넬' })]);
  const s1 = eh.stores[0];
  ok(eh.ok && eh.floor === '2F' && s1.name === '샤넬' && s1.no === 1 && /^WS-ES-\d{8}-001$/.test(s1.id), '매장 추가 2F 샤넬 (매장번호 1)');
  ok((await call('ws_eh_store_save', [tk, J({ floor: '2F', name: '샤넬' })])).error === '2F에 「샤넬」 매장이 이미 있습니다.', '같은 층 같은 이름 → 안내');
  eh = await call('ws_eh_store_save', [tk, J({ floor: '2F', name: '디올' })]);
  const s2 = eh.stores.find(x => x.name === '디올');
  ok(s2.no === 2 && eh.stores.map(x => x.name).join() === '샤넬,디올', '두 번째 매장 번호 2, 번호 순');
  ok((await call('ws_eh_save', [tk, J({ esId: s1.id, name: '커피머신', w: 'abc', m1: '김', date: '2026-01-02' })])).error === '용량은 W 숫자로 넣어 주세요 (예: 1500).', '기기: 용량 글자 → 안내');
  ok((await call('ws_eh_save', [tk, J({ esId: s1.id, name: '커피머신', w: '1500', m1: '김', date: '2026-13-02' })])).error === '승인일자를 골라 주세요.', '기기: 틀린 날짜 → 안내');
  eh = await call('ws_eh_save', [tk, J({ esId: s1.id, name: '커피머신', w: '1,500W', maker: 'LG', m1: '김정', m2: '박부', date: '2026-01-02' })]);
  let d1 = eh.stores[0].items[0];
  ok(eh.saved === '2F-1-1' && d1.no === '2F-1-1' && d1.w === '1500' && d1.date === '2026-01-02' && /^[2-9a-km-np-z]{12}$/.test(d1.token) && d1.printed === '', '기기 추가: 관리번호 2F-1-1, 용량 1500, 12자리 QR');
  eh = await call('ws_eh_save', [tk, J({ esId: s1.id, name: '전기포트', w: '800', m1: '김정', date: '2026-01-03' })]);
  ok(eh.saved === '2F-1-2' && eh.stores[0].items.map(x => x.no).join() === '2F-1-1,2F-1-2', '두 번째 기기 2F-1-2');
  ok(JSON.stringify(eh.names.find(n => n[1] === '샤넬')[3].sort()) === '["전기포트","커피머신"]' && eh.names.find(n => n[1] === '디올')[3].length === 0, '검색 목록: 매장마다 기기명 (기기 없으면 빈 목록)');
  eh = await call('ws_eh_printed', [tk, J([d1.id]), '2F']);
  d1 = eh.stores[0].items[0];
  ok(eh.count === 1 && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(d1.printed), '인쇄함 표시');
  eh = await call('ws_eh_save', [tk, J({ id: d1.id, name: '커피머신2', w: '1500', maker: 'LG', m1: '김정', m2: '박부', date: '2026-01-02' })]);
  ok(eh.saved === '2F-1-1' && eh.stores[0].items[0].printed !== '' && eh.stores[0].items[0].name === '커피머신2', '이름만 바꿈 → 인쇄 표시 그대로');
  eh = await call('ws_eh_save', [tk, J({ id: d1.id, name: '커피머신2', w: '2000', maker: 'LG', m1: '김정', m2: '박부', date: '2026-01-02', li: true })]);
  ok(eh.stores[0].items[0].printed === '' && eh.stores[0].items[0].w === '2000' && eh.stores[0].items[0].li === true, '용량·리튬배터리 바꿈 → 「미출력」으로 · li=true');
  const allEh = await call('ws_eh_all', [tk]);
  ok(allEh.ok && allEh.stores.length === 2 && allEh.stores[0].items[0].li === true, 'ws_eh_all: 전체 층 매장·기기·리튬 반환');
  const anonOne = async (fn, args) => (await as('anon', 'select ' + fn + '(' + args.map((_, i) => '$' + (i + 1)).join(',') + ') r', args))[0].r;
  const vw = await anonOne('ws_eh_view', [d1.token]);
  ok(vw.ok && vw.item.no === '2F-1-1' && vw.item.floor === '2F' && vw.item.store === '샤넬' && vw.item.w === '2000' && vw.item.li === true && vw.item.token === undefined && vw.item.printed === undefined, '필증 QR 보기: 비로그인도 읽음 (리튬배터리 포함, QR·인쇄 정보는 안 보냄)');
  const ehOpt = await call('ws_eh_save', [tk, J({ esId: s2.id, name: '', w: '', maker: '', m1: '김정', date: '2026-01-03' })]);
  const dOpt = ehOpt.stores.find(x => x.id === s2.id).items[0];
  const vwOpt = await anonOne('ws_eh_view', [dOpt.token]);
  ok(ehOpt.saved === '2F-2-1' && dOpt.name === '' && dOpt.w === '' && vwOpt.ok && vwOpt.item.no === '2F-2-1', '기기명·용량·제조사 비어도 저장 · 비로그인 QR 조회 정상');
  await call('ws_eh_delete', [tk, J([dOpt.id]), '2F']);
  ok((await anonOne('ws_eh_view', ['bad'])).error === '필증 QR 주소가 올바르지 않습니다.', '필증 QR: 틀린 모양 → 안내');
  ok(/permission denied/.test(await asErr('anon', 'select * from eh_devices')), '비로그인: 전열 표는 못 읽음');
  eh = await call('ws_eh_store_save', [tk, J({ id: s1.id, name: '샤넬뷰티' })]);
  ok(eh.stores[0].name === '샤넬뷰티' && (await anonOne('ws_eh_view', [d1.token])).item.store === '샤넬뷰티', '매장 이름 바꿈 → 기기 매장명도');
  eh = await call('ws_eh_delete', [tk, J([eh.stores[0].items[1].id]), '2F']);
  ok(eh.count === 1 && eh.stores[0].items.length === 1, '기기 필증 삭제');
  eh = await call('ws_eh_save', [tk, J({ esId: s1.id, name: '토스터', w: '900', m1: '김정', date: '2026-01-04' })]);
  ok(eh.saved === '2F-1-3', '지운 번호는 다시 안 씀 (2F-1-3)');
  eh = await call('ws_eh_store_delete', [tk, s1.id]);
  ok(eh.count === 2 && eh.stores.length === 1 && eh.floors.find(x => x.code === '2F').stores === 1, '매장 삭제 → 기기 2대도');
  ok((await anonOne('ws_eh_view', [d1.token])).error === '삭제된 필증입니다. 시설팀에 알려 주세요.', '필증 QR: 삭제된 기기 → 안내');
  eh = await call('ws_eh_store_save', [tk, J({ floor: '2F', name: '새매장' })]);
  ok(eh.stores.find(x => x.name === '새매장').no === 3, '새 매장 번호는 지운 매장 번호 뒤 (3)');
  ok((await call('ws_eh_store_save', [tk, J({ floor: 'POPUP', name: '기한없음' })])).error === 'POPUP 매장은 사용기한(종료일)을 넣어 주세요.', 'POPUP 매장: 사용기한 없으면 안내');
  eh = await call('ws_eh_store_save', [tk, J({ floor: 'POPUP', name: '겨울팝업', pStart: '2026-12-01', pEnd: '2099-12-31' })]);
  const ps1 = eh.stores.find(x => x.name === '겨울팝업');
  eh = await call('ws_eh_save', [tk, J({ esId: ps1.id, name: '히터', w: '1200', m1: '5F', date: '2026-12-25' })]);
  const pd1 = eh.stores.find(x => x.id === ps1.id).items[0];
  ok(eh.saved === 'POPUP-1-1' && (await anonOne('ws_eh_view', [pd1.token])).item.pEnd === '2099-12-31', 'POPUP 매장·기기: POPUP-1-1 · 기한 내 QR 정상');
  await call('ws_eh_store_save', [tk, J({ id: ps1.id, name: '겨울팝업', pStart: '2020-01-01', pEnd: '2020-01-31' })]);
  const pvExp = await anonOne('ws_eh_view', [pd1.token]);
  ok(pvExp.ok === false && pvExp.expired === true && /사용기한이 지나/.test(pvExp.error), 'POPUP 기한 만료 → QR 사용불가');
  ok((await call('ws_eh_import', [tk, J({ stores: [{ floor: '1F', no: 1, name: 'a' }], items: [{ floor: '1F', store: 0, no: '1F-1-1', name: 'x' }] })])).error === '이미 전열기기가 들어 있어 가져오지 않습니다 (처음 한 번만).', '엑셀 가져오기: 이미 있으면 안 함');
  await q('delete from eh_devices'); await q('delete from eh_stores');
  ok((await call('ws_eh_import', [tk, J({ stores: [{ floor: '9F', no: 1, name: 'a' }], items: [{ floor: '1F', store: 0, no: '1F-1-1' }] })])).error === '엑셀 내용이 올바르지 않습니다. 다시 골라 주세요.', '엑셀 가져오기: 틀린 내용 → 안내');
  eh = await call('ws_eh_import', [tk, J({ stores: [{ floor: '1F', no: 4, name: '카페' }, { floor: '2F', no: 1, name: '샵' }],
    items: [{ floor: '1F', store: 0, no: '1F-4-1', name: '오븐', w: '3000', maker: 'S', m1: '갑', m2: '을', date: '2024-08-29', gone: false },
            { floor: '1F', store: 0, no: '1F-4-2', name: '히터', w: '', m1: '갑', date: '', gone: true },
            { floor: '2F', store: 1, no: '2F-1-1', name: '', w: '10.5', m1: '병', date: '2020-01-01', gone: false }] })]);
  ok(eh.ok && eh.floor === '1F' && eh.stores[0].no === 4 && eh.stores[0].items.length === 1 && eh.stores[0].items[0].w === '3000' && eh.floors.find(x => x.code === '2F').items === 1, '엑셀 가져오기: 매장 2·기기 3 (폐기 1대는 삭제로)');
  ok((await one("select count(*)::int n from eh_devices where device_name = '(이름 없음)' and watts = 10.5")).n === 1, '엑셀 가져오기: 이름 없음 · 소수 용량');
  // 다시 가져오기(바꿔 넣기): 같은 관리번호는 QR 그대로, 필증 칸이 같으면 「출력함」도 그대로
  const qOld = await one("select (select qr_token from eh_devices where mgmt_no = '1F-4-1') a, (select qr_token from eh_devices where mgmt_no = '2F-1-1') b");
  await q("update eh_devices set printed_at = now() where mgmt_no in ('1F-4-1', '2F-1-1')");
  eh = await call('ws_eh_import', [tk, J({ replace: true, stores: [{ floor: '1F', no: 4, name: '카페2' }, { floor: '3F', no: 1, name: '새' }],
    items: [{ floor: '1F', store: 0, no: '1F-4-1', name: '오븐', w: '3000', maker: 'S', m1: '갑', m2: '을', date: '2024-08-29', gone: false },
            { floor: '1F', store: 0, no: '1F-4-3', name: '포트', w: '1500', m1: '갑', date: '', gone: false },
            { floor: '3F', store: 1, no: '2F-1-1', name: 'x', w: '20', m1: '병', date: '2020-01-01', gone: false }] })]);
  const qNew = await one("select (select qr_token from eh_devices where mgmt_no = '1F-4-1') a, (select qr_token from eh_devices where mgmt_no = '2F-1-1') b, (select printed_at is not null from eh_devices where mgmt_no = '1F-4-1') pa, (select printed_at is null from eh_devices where mgmt_no = '2F-1-1') pb, (select count(*)::int from eh_devices) n, (select count(*)::int from eh_stores) s");
  ok(eh.ok && eh.kept === 2 && qNew.a === qOld.a && qNew.b === qOld.b && qNew.n === 3 && qNew.s === 2, '다시 가져오기: 전부 바꿈 · 같은 관리번호 QR 그대로 (2대)');
  ok(qNew.pa && qNew.pb, '다시 가져오기: 필증 칸 같으면 출력함 유지, 용량 바뀌면 미출력');
  ok(eh.stores[0].name === '카페2', '다시 가져오기: 매장 이름도 새 엑셀대로');
  // 기기 1,000대 넘게 (11-17 실제 엑셀 3,028대: 일련번호가 '100' 으로 잘려 겹치던 오류)
  eh = await call('ws_eh_import', [tk, J({ replace: true, stores: [{ floor: '1F', no: 4, name: '카페2' }],
    items: Array.from({ length: 1005 }, (_, k) => ({ floor: '1F', store: 0, no: '1F-4-' + (k + 1), name: '기기' + k, w: '10', m1: '갑', date: '', gone: false })) })]);
  const big = await one("select count(*)::int n, count(distinct eh_id)::int d, max(eh_id) filter (where mgmt_no = '1F-4-1000') k from eh_devices");
  ok(eh.ok && big.n === 1005 && big.d === 1005 && /-1000$/.test(big.k) && eh.kept === 2, '다시 가져오기: 기기 1,005대 (일련번호 1000 이상도 겹치지 않음) ' + big.k);
  ok((await one("select ws_pad3(7) a, ws_pad3(999) b, ws_pad3(1000) c")).c === '1000', '번호 자리: 007 · 999 · 1000');

  // ══ 3-5 공사장 점검 (07_cs.sql) ══
  await db.exec(SQL('07_cs.sql')); await db.exec(SQL('07_cs.sql'));
  ok((await one('select count(*)::int n from cs_items')).n === 9, '07_cs.sql 실행됨 (두 번) — 기본 항목 9개 한 번만');
  ok(/permission denied/.test(await asErr('anon', "select ws_cs_home('x')")), '비로그인: 공사장 첫 화면 못 부름');
  ok(/permission denied/.test(await asErr('authenticated', 'select ws_cs_items_()')), '로그인 기기: 도우미(ws_cs_items_) 못 부름');
  let ch = await call('ws_cs_home', [tk]);
  ok(ch.ok && ch.admin === true && ch.items.length === 9 && ch.items.filter(x => x.use).map(x => x.t).join() === '정리정돈·통로,안전수칙 위반' && ch.sites.length === 0, '공사장 첫 화면: 기본 9개, 점검에 넣기 2개');
  ok((await call('ws_cs_site_save', [tk, J({ name: ' ' })])).ok === false, '현장: 이름 없음 → 안내');
  let cst = await call('ws_cs_site_save', [tk, J({ name: '5F 리모와', work: '인테리어', co: 'A사' })]);
  const site = cst.sites[0];
  ok(cst.ok && site.name === '5F 리모와' && site.co === 'A사' && /^WS-CS-\d{8}-001$/.test(site.id), '현장 추가');
  ok((await call('ws_cs_site_save', [tk, J({ name: '5F 리모와' })])).error === '「5F 리모와」 현장이 이미 있습니다.', '같은 현장 이름 → 안내');
  let cg = await call('ws_cs_get', [tk, '', site.id, 0]);
  ok(cg.ok && cg.round === 1 && cg.items.length === 2 && cg.check === null && cg.rounds.length === 0 && cg.date === ch.day, '점검 열기: 1회차, 점검에 넣은 항목 2개');
  const CP = n => { const p = 'cs_photo/' + ym + '/' + n + '.jpg'; return { url: PUB + p, path: p }; };
  let csv = await call('ws_cs_save', [tk, '', site.id, J([{ t: '정리정돈·통로', d: 'x', st: '양호', memo: '줄1\n줄2<b>', photos: [{ id: '', at: '14:05', file: CP('c1') }, { id: '', at: '14:06', file: CP('c2') }] },
                                                        { t: '안전수칙 위반', st: '미흡', photos: [] }]), 1]);
  ok(csv.ok && csv.items[0].length === 2 && csv.items[1].length === 0 && csv.check.ok === 1 && csv.check.bad === 1 && csv.check.by === '홍길동' && /^WS-CK-\d{8}-001$/.test(csv.check.id), '점검 저장: 새 사진 2장, 양호1·미흡1 ' + (csv.check && csv.check.id));
  ok((await call('ws_cs_get', [tk, '', site.id, 1])).items[0].memo === '줄1\n줄2b', '특이사항: 줄바꿈은 남기고 <> 뺌');
  const cf = await q("select file_name, drive_folder from files where kind = 'cs_photo' order by file_name");
  ok(cf.length === 2 && cf[0].file_name === ch.day + '_공사장점검-5F-리모와_오후점검_001.jpg' && cf[0].drive_folder === '점검/공사장점검/' + ch.day.slice(0, 4) + '/' + ch.day.slice(0, 7), '사진 파일 이름·폴더 ' + cf[0].file_name);
  ok(/파일 정보가 올바르지/.test(await asErr('authenticated', 'select ws_cs_save($1,$2,$3,$4,$5)', [tk, '', site.id, J([{ t: 'a', photos: [{ id: '', file: { url: 'https://evil/x.jpg', path: 'cs_photo/' + ym + '/x.jpg' } }] }]), 1])), '남의 주소 사진 → 거부');
  csv = await call('ws_cs_save', [tk, '', site.id, J([{ t: '정리정돈·통로', st: '양호', photos: [{ id: csv.items[0][1], at: '14:06' }, { id: '11111111-1111-1111-1111-111111111111' }, { id: '', at: '15:00', file: CP('c3') }] }]), 1]);
  cg = await call('ws_cs_get', [tk, '', site.id, 1]);
  ok(csv.items[0].length === 2 && cg.items[0].photos.length === 2 && /c2\.jpg$/.test(cg.items[0].photos[0].src) && /c3\.jpg$/.test(cg.items[0].photos[1].src) && cg.items[0].photos[0].at === '14:06', '다시 저장: 남긴 사진 + 새 사진, 남의 id는 버림');
  ok((await one("select file_name from files where kind = 'cs_photo' order by created_at desc limit 1")).file_name.endsWith('_003.jpg'), '새 사진 번호 이어서 (지운 번호 안 씀) _003');
  cg = await call('ws_cs_get', [tk, '', site.id, 0]);
  ok(cg.round === 2 && cg.check === null && cg.rounds.length === 1, '회차 안 주면 아직 안 한 2회차 (퇴실점검)');
  csv = await call('ws_cs_save', [tk, '', site.id, J([{ t: '정리정돈·통로', st: '해당없음', photos: [] }]), 2]);
  ok(csv.rounds.length === 2 && csv.check.round === 2 && csv.check.na === 1, '2회차 저장 → 그날 회차 2개');
  const pdfP = 'cs_pdf/' + ym + '/p1.pdf';
  const cpd = await call('ws_cs_save_pdf', [tk, csv.check.id, J({ url: PUB + pdfP, path: pdfP })]);
  ok(cpd.ok && /p1\.pdf$/.test(cpd.check.pdf.url) && cpd.rounds.every(x => x.pdf && /p1\.pdf$/.test(x.pdf.url)) && cpd.check.stale === false, 'PDF 저장: 그날 회차 모두에 같은 PDF');
  ok((await one("select file_name from files where kind = 'cs_pdf'")).file_name === ch.day + '_공사장점검-5F-리모와.pdf', 'PDF 이름');
  ok((await call('ws_cs_save_pdf', [tk, 'nope', J({ url: PUB + pdfP, path: pdfP })])).error === '먼저 저장해 주세요', 'PDF: 없는 점검 → 안내');
  await call('ws_cs_save', [tk, '', site.id, J([{ t: '정리정돈·통로', st: '양호', photos: [] }]), 2]);
  ch = await call('ws_cs_home', [tk]);
  ok(ch.today.length === 2 && ch.today.find(x => x.round === 2).stale === true && ch.today.every(x => x.items === undefined), '첫 화면: 오늘 점검 2개, PDF 뒤에 고친 회차는 「다시 만들기」');
  ok((await call('ws_cs_items_save', [tk, J([{ t: '정리정돈·통로', use: false }])])).error === '「점검에 넣기」 항목을 1개 이상 골라 주세요.', '기본 항목: 점검에 넣기 없음 → 안내');
  const is = await call('ws_cs_items_save', [tk, J([{ t: '안전수칙 위반', d: '새 설명', use: true }, { t: '새 항목', d: 'n', use: true }, { t: '비치서류', use: false }])]);
  const rows = await q('select seq, item, active from cs_items order by seq');
  ok(is.ok && is.items.map(x => x.t).join() === '안전수칙 위반,새 항목,비치서류' && is.items[0].d === '새 설명' && rows.length === 10 && rows.filter(x => x.active).length === 3 && rows[2].item === '비치서류', '기본 항목 바꾸기: 순서대로, 빠진 7개는 사용 안 함(줄은 남김)');
  await q("update staff set role = '직원' where staff_id = 'S001'");
  ok((await call('ws_cs_items_save', [tk, J([{ t: 'a', use: true }])])).error === '기본 항목은 관리자·소장만 고칠 수 있습니다.', '기본 항목: 직원은 못 고침');
  await q("update staff set role = '소장' where staff_id = 'S001'");
  cst = await call('ws_cs_site_end', [tk, site.id]);
  ok(cst.ok && cst.sites.length === 0, '공사 끝 → 목록에서 빠짐');
  ok((await call('ws_cs_get', [tk, '', site.id, 1])).ok === true, '끝난 현장도 저장한 점검은 열림');
  // ══ 3-6 환경설정 (08_settings.sql) ══
  await db.exec(SQL('08_settings.sql')); await db.exec(SQL('08_settings.sql'));
  ok(true, '08_settings.sql 실행됨 (두 번)');
  ok(/permission denied/.test(await asErr('anon', "select ws_admin_staff('x')")), '비로그인: 환경설정 못 부름');
  ok(/permission denied/.test(await asErr('authenticated', 'select ws_staff_out()')), '로그인 기기: 도우미(ws_staff_out) 못 부름');
  ok(/소장·부소장·관리자만/.test(await asErr('authenticated', 'select ws_admin_staff($1)', [kk])), '직원 기기 → 「소장·부소장·관리자만」');
  ok(/소장만/.test(await asErr('authenticated', "select ws_risk_save($1, '[]')", [kk])), '위험성 목록: 직원은 못 고침');
  let ad = await call('ws_admin_staff', [tk]);
  ok(ad.ok && ad.staff.length === 3 && ad.staff[0].staff_id === 'S001' && ad.toastSec === 2.6 && ad.staff[0].pin_hash === undefined, '직원 목록 3명 (PIN 정보는 안 보냄), 알림 기본 2.6초');
  ok((await call('ws_admin_set_toast', [tk, 20])).error === '0.5~10초 사이로 골라 주세요.', '알림 시간 범위 밖 → 안내');
  ok((await call('ws_admin_set_toast', [tk, 1.5])).toastSec === 1.5 && (await call('ws_admin_staff', [tk])).toastSec === 1.5, '알림 시간 1.5초 저장');
  ok((await call('ws_admin_staff_save', [tk, J({ name: '박', pin: '12a4' })])).error === 'PIN은 숫자 4자리입니다.', '직원 추가: PIN 모양 → 안내');
  ok(/다른 직원이 쓰고/.test((await call('ws_admin_staff_save', [tk, J({ name: '박', pin: '5678' })])).error), '직원 추가: 남의 PIN → 안내');
  ad = await call('ws_admin_staff_save', [tk, J({ name: '박민수', pin: '1357' })]);
  const nw = ad.staff.find(x => x.name === '박민수');
  ok(ad.ok && nw.staff_id === 'S004' && nw.part === '전방파트' && nw.role === '직원', '직원 추가 S004 (파트·역할 기본값)');
  const nt = await login('1357', 'n1', 'https://x/sign/n.png', 'sign/2026-11/n.png', 'S004');
  ok(nt.ok === true || nt.needSign === true || nt.blocked === true, '새 직원 PIN 으로 로그인됨 (' + JSON.stringify(Object.keys(nt)) + ')');
  ad = await call('ws_admin_staff_save', [tk, J({ staff_id: 'S004', name: '박민수', part: '기건파트', role: '파트장' })]);
  ok(ad.staff.find(x => x.staff_id === 'S004').role === '파트장', '직원 편집: 파트·역할');
  ad = await call('ws_admin_staff_save', [tk, J({ staff_id: 'S001', name: '홍길동', part: '전방파트', role: '직원' })]);
  ok(ad.staff.find(x => x.staff_id === 'S001').role === '소장', '내 역할은 못 바꿈 (소장 그대로)');
  ok((await call('ws_admin_staff_save', [tk, J({ staff_id: 'S004', name: '박', part: '', role: '직원' })])).error === '파트를 넣어 주세요.', '직원 편집: 파트 빔 → 안내');
  ad = await call('ws_admin_staff_save', [tk, J({ staff_id: 'S004', name: '박민수', part: '기건파트', role: '옵저버' })]);
  ok(ad.ok && ad.staff.find(x => x.staff_id === 'S004').role === '옵저버' && ad.staff.find(x => x.staff_id === 'S004').part === '관리', '옵저버: 역할로 고를 수 있고 파트는 「관리」로 고정 (결정 138)');
  ad = await call('ws_admin_staff_save', [tk, J({ staff_id: 'S004', name: '박민수', part: '기건파트', role: '파트장' })]);
  ok(/다른 직원이 쓰고/.test((await call('ws_admin_staff_pin', [tk, 'S004', '1234'])).error), 'PIN 바꾸기: 남의 PIN → 안내');
  const before = (await one("select count(*)::int n from ws_sessions where staff_id = 'S002'")).n;
  const pc = await call('ws_admin_staff_pin', [tk, 'S002', '9753']);
  ok(pc.ok && pc.name === '김철수' && before > 0 && (await one("select count(*)::int n from ws_sessions where staff_id = 'S002'")).n === 0, 'PIN 바꿈 → 그 직원 기기 표 지움 (다시 로그인)');
  ok((await login('5678', 'pc1')).ok === false, '옛 PIN 은 이제 안 됨');
  ok((await call('ws_admin_staff_remove', [tk, 'S001'])).error === '내 계정은 지울 수 없습니다.', '내 계정 삭제 → 막음');
  ad = await call('ws_admin_staff_remove', [tk, 'S004']);
  ok(ad.ok && !ad.staff.some(x => x.staff_id === 'S004') && (await one("select active from staff where staff_id = 'S004'")).active === false, '직원 삭제 (줄은 남기고 사용 안 함)');
  ok((await login('1357', 'n2')).ok === false, '지운 직원 PIN → 로그인 안 됨');

  // 위험성 목록
  let rk = await call('ws_risk_get', [tk]);
  ok(rk.ok && rk.rows.length === 18 && typeof rk.rows[0].words === 'string' && Array.isArray(rk.rows[0].fixes), '위험성 목록 18줄 (낱말은 글자 그대로)');
  ok((await call('ws_risk_save', [tk, J([{ words: '', risk: '감전' }])])).error === '낱말이 빈 줄이 있습니다. TBM 작업에서 찾을 낱말을 넣어 주세요.', '낱말 빈 줄 → 안내');
  rk = await call('ws_risk_save', [tk, J([{ words: '분전반, 배선', risk: '감전', kind: '감전', p: '2', s: 3, fixes: [{ t: '', on: true }, { t: '절연장갑', on: true }, { t: '전원 차단 확인', on: false }] },
    { words: '', risk: '' }, { words: '사다리', risk: '떨어짐', p: 9, s: '1', fixes: [] }])]);
  ok(rk.ok && rk.rows.length === 2 && rk.rows[0].p === 2 && rk.rows[0].s === 3 && rk.rows[0].fixes.length === 2 && rk.rows[0].fixes[0].t === '절연장갑' && rk.rows[0].fixes[0].on === true && rk.rows[0].fixes[1].on === false && rk.rows[1].p === 1,
    '위험성 목록 저장: 빈 줄 버림, 빈 개선조치 당김, ✓ 미리 체크');
  const tb = await call('ws_tbm_get', [tk, '']);
  ok(tb.risks.length === 2 && tb.risks[0].words.join() === '분전반,배선', 'TBM 이 고친 목록을 씀');

  // ══ 공조기 환기온도 (12_ahu.sql, 결정 128) ══
  await db.exec(SQL('12_ahu.sql')); await db.exec(SQL('12_ahu.sql'));
  ok((await one('select count(*)::int n from ahu_unit')).n === 38, '12_ahu.sql 실행됨 (두 번) · 공조기 38대');
  ok(/permission denied/.test(await asErr('authenticated', 'select * from ahu_temp')) && /permission denied/.test(await asErr('authenticated', 'select ws_ahu_data(current_date)')), '공조기: 표·도우미는 로그인 기기도 바로 못 읽음');
  ok(/permission denied/.test(await asErr('anon', "select ws_ahu_get('x','')")) && /LOGIN/.test(await callErr('ws_ahu_get', ['bad', ''])), '공조기: 비로그인·틀린 기기 표 막음');
  let ah = await call('ws_ahu_get', [tk, '']);
  ok(ah.ok && ah.day === D && ah.units.length === 38 && ah.units[0].no === '7F-39' && ah.units[37].no === 'B3F-HVU1' && ah.rec === null && ah.wx.tmin === -3, '공조기: 빈 날, 목록 순서, 종합업무일지 날씨 ' + J(ah.wx));
  ok((await call('ws_ahu_get', [tk, tomorrow])).ok === false, '공조기: 앞날 → 안내');
  ah = await call('ws_ahu_save', [tk, D, J({ out_t12: '9.84', out_h12: '52', temps: { '7F-39': { 12: '22.3' }, 'B3F-HVU1': { 12: ' 24 ' } } })]);
  ok(ah.ok && ah.rec.out_t12 === 9.8 && ah.rec.out_h12 === 52 && ah.rec.temps['7F-39']['12'] === 22.3 && ah.rec.temps['B3F-HVU1']['12'] === 24 && ah.rec.authors.join() === '홍길동' && ah.rec.ver, '공조기 저장: 소수 한 자리, 외조기 포함');
  ah = await call('ws_ahu_save', [tk, D, J({ out_t16: '11.2', temps: { '7F-39': { 16: '22.7' } } })]);
  ok(ah.rec.out_t12 === 9.8 && ah.rec.out_t16 === 11.2 && ah.rec.temps['7F-39']['12'] === 22.3 && ah.rec.temps['7F-39']['16'] === 22.7, '공조기: 16:00 따로 저장해도 12:00 값 그대로 (고친 칸만 합침)');
  ah = await call('ws_ahu_save', [tk, D, J({ out_h12: '', temps: { 'B3F-HVU1': { 12: '' } } })]);
  ok(ah.rec.out_h12 === null && !('B3F-HVU1' in ah.rec.temps) && ah.rec.authors.length === 1, '공조기: 빈칸으로 지움, 다 비면 그 공조기 뺌, 점검자 한 번만');
  ok(/-10 ~ 50/.test((await call('ws_ahu_save', [tk, D, J({ temps: { '6F-36': { 12: '60' } } })])).error), '공조기: 환기온도 범위 밖 → 안내');
  ok(/습도 11:00/.test((await call('ws_ahu_save', [tk, D, J({ out_h12: 'abc' })])).error), '공조기: 외기 칸 글자 → 안내');
  ok(/목록에 없/.test((await call('ws_ahu_save', [tk, D, J({ temps: { 'X-1': { 12: '20' } } })])).error) && /11:00·16:00/.test((await call('ws_ahu_save', [tk, D, J({ temps: { '6F-36': { 19: '20' } } })])).error), '공조기: 없는 번호·19시 → 안내');
  ok((await call('ws_ahu_save_pdf', [tk, yest, J(F('ahu_pdf', 'a0', 'pdf'))])).error === '먼저 [저장]을 눌러 주세요', '공조기 PDF: 저장 안 한 날 → 안내');
  ah = await call('ws_ahu_save_pdf', [tk, D, J(F('ahu_pdf', 'a1', 'pdf'))]);
  ok(ah.ok && /a1\.pdf$/.test(ah.rec.pdf.url) && (await one("select file_name, drive_folder from files where kind = 'ahu_pdf'")).file_name === D + '_공조기환기온도.pdf', '공조기 PDF 저장 · 파일 이름');
  await q("update daily_log set humidity = 45 where log_date = $1", [D]);
  ok((await call('ws_ahu_get', [tk, D])).wx.humidity === 45, '공조기: 종합업무일지 습도 칸을 읽음');
  await db.exec(SQL('36_weather_humidity.sql')); await db.exec(SQL('36_weather_humidity.sql'));
  await q("select ws_log_weather($1::date, $2::jsonb)", [D, J({ '습도': '60' })]); await q("select ws_log_weather($1::date, $2::jsonb)", [D, J({})]);
  ok((await call('ws_ahu_get', [tk, D])).wx.humidity === 60, '공조기: 새로 읽은 습도로 바뀜 · 못 읽으면 남김 (36)');
  {   // 서명란: 소장 > 부소장, 기계·건축 파트장 > 냉동장, 그날 서명한 사람만 (사용자 11-19)
    const X = '2026-10-05', sf = (await one('select sign_file_id::text f from signs where sign_file_id is not null limit 1')).f;
    const sg = async () => (await call('ws_ahu_get', [tk, X])).signs;
    const sign = (id, name, staff, at) => q("insert into signs (sign_id, work_day, staff_id, name, sign_file_id, signed_at) values ($1, $2, $3, $4, $5, $6)", [id, X, staff, name, sf, X + 'T' + at + '+09']);
    await q("insert into roster (ym, seq, section, role, name) values ('2026-10',1,'관리파트','부소장','부가람'),('2026-10',2,'기계·건축','파트장','파나래'),('2026-10',3,'기계·건축','냉동장','냉다솜'),('2026-10',4,'전기·방재','파트장','전라온')");
    let x = await sg();
    ok(x.boss === null && x.part === null, '공조기 서명란: 아무도 서명 안 한 날 → 빈 칸 ' + J(x));
    await sign('AS1', '전라온', null, '08:00'); await sign('AS2', '냉다솜', null, '08:10'); await sign('AS3', '부가람', null, '08:20');
    x = await sg();
    ok(x.boss.name === '부가람' && x.part.name === '냉다솜' && /^https:\/\/x\/sign\//.test(x.part.img), '공조기 서명란: 소장·파트장 없으면 부소장·냉동장 (전기 파트장은 안 씀) ' + J(x));
    const boss = (await one("select staff_id from staff where role = '소장' and name = '홍길동'")).staff_id;
    await sign('AS4', '파나래', null, '09:00'); await sign('AS5', '홍길동', boss, '09:30');
    x = await sg();
    ok(x.boss.name === '홍길동' && x.part.name === '파나래', '공조기 서명란: 둘 다 나오면 소장·기계·건축 파트장 ' + J(x));
    // 종합업무일지 서명란 4칸 (결정 162)
    const ls = async d => (await call('ws_log_get', [tk, d])).signs, nm = v => ['front', 'mech', 'vice', 'boss'].map(k => v[k] ? v[k].name : '-').join(',');
    let v = await ls(X);
    ok(nm(v) === '전라온,파나래,부가람,홍길동' && /^https:\/\/x\/sign\//.test(v.front.img), '일지 서명란: 파트장 둘·부소장·소장이 다 나오면 각자 ' + nm(v));
    const X2 = '2026-10-06', sign2 = (id, name, staff, at) => q("insert into signs (sign_id, work_day, staff_id, name, sign_file_id, signed_at) values ($1, $2, $3, $4, $5, $6)", [id, X2, staff, name, sf, X2 + 'T' + at + '+09']);
    await q("insert into roster (ym, seq, section, role, name) values ('2026-10',5,'전기·방재','주임','주하나'),('2026-10',6,'전기·방재','주임','주세찬'),('2026-10',7,'기계·건축','주임','주두리')");
    ok(nm(await ls(X2)) === '-,-,-,-', '일지 서명란: 아무도 서명 안 한 날 → 빈 칸');
    await sign2('LS1', '주두리', null, '07:50'); await sign2('LS2', '주하나', null, '08:00'); await sign2('LS3', '주세찬', null, '08:05'); await sign2('LS4', '홍길동', boss, '08:30');
    v = await ls(X2);
    ok(nm(v) === '주하나,주두리,-,홍길동', '일지 서명란: 파트장·냉동장 없으면 주임(먼저 서명한 사람) · 부소장 없으면 부소장 칸은 빈칸 ' + nm(v));
    await sign2('LS5', '냉다솜', null, '09:00'); await sign2('LS6', '부가람', null, '09:10');
    v = await ls(X2);
    ok(nm(v) === '주하나,냉다솜,부가람,홍길동', '일지 서명란: 냉동장이 주임보다 앞 · 부소장 칸은 부소장 ' + nm(v));
    await q("delete from signs where sign_id = 'LS4'");
    ok(nm(await ls(X2)) === '주하나,냉다솜,부가람,부가람', '일지 서명란: 소장 없으면 소장 칸에 부소장');
    await q("insert into roster (ym, seq, section, role, name) values ('2026-10',8,'시설','시설부소장','마부장')"); await q("delete from signs where sign_id = 'LS6'");
    await sign2('LS7', '마부장', null, '09:20'); await sign2('LS8', '홍길동', boss, '09:30');
    ok(nm(await ls(X2)) === '주하나,냉다솜,마부장,홍길동', '일지 서명란: 근무표 직책이 「시설부소장」처럼 길어도 부소장 칸 · 소장·부소장 같이 나오면 각자 (결정 268)');
  }

  await db.exec(SQL('15_menu.sql')); await db.exec(SQL('15_menu.sql'));   // 메인 메뉴 켜기·끄기 (결정 148) — 지도·시방서가 부름
  // ══ 지도 (13_map.sql, 결정 130 · 기록 132 · 동시 편집·권한 134) ══
  await db.exec(SQL('13_map.sql'));
  await q("insert into map_kv (k, v, editor) values ('lotte_symbols_B1', '[\"old\"]', '옛사람')");   // 기록 시작 전부터 있던 칸 (11-17 배포 때처럼)
  await db.exec(SQL('13_map.sql')); await db.exec(SQL('13_map.sql'));
  ok((await one('select count(*)::int n from map_floor')).n === 0 && !SQL('13_map.sql').includes('amazonaws'), '13_map.sql 실행됨 (두 번) · 층 주소는 저장소에 없음');
  const yd = (await one("select ((now() at time zone 'Asia/Seoul')::date - 1)::text d")).d, td = (await one("select ((now() at time zone 'Asia/Seoul')::date)::text d")).d;
  ok((await one("select count(*)::int n, min(day)::text d from map_hist")).d === yd && (await one('select count(*)::int n from map_hist')).n === 1, '기록 시작: 있던 칸을 어제 기록으로 한 번만 (두 번 실행해도 1줄)');
  await q("insert into map_floor values ('avenuel','1F','https://x/1F.svg'),('avenuel','B1','https://x/B1.svg'),('dept','01','https://x/d01.svg')");
  ok(/permission denied/.test(await asErr('authenticated', 'select * from map_kv')) && /permission denied/.test(await asErr('authenticated', 'select * from map_hist')) && /permission denied/.test(await asErr('authenticated', "select ws_map_state(now())")), '지도: 표·도우미는 로그인 기기도 바로 못 읽음');
  ok(/permission denied/.test(await asErr('anon', "select ws_map_load('x')")) && /LOGIN/.test(await callErr('ws_map_load', ['bad'])) && /LOGIN/.test(await callErr('ws_map_save', ['bad', 'lotte_symbols_1F', '[]', ''])) && /LOGIN/.test(await callErr('ws_map_days', ['bad'])), '지도: 비로그인·PIN 표 없음 → 막음');
  let mp = await call('ws_map_load', [tk]);
  ok(mp.ok && mp.canEdit && mp.isBoss && mp.kv.lotte_symbols_B1 === '["old"]' && /^https:/.test(mp.urls.avenuel['1F']) && Object.keys(mp.urls.dept).length === 1, '지도: 받기 (칸·판·층 주소·소장)');
  let ms = await call('ws_map_save', [tk, 'lotte_util_lines_1F', '[{"id":"a"}]', '']);
  ok(ms.ok && ms.ver, '지도: 새 칸 저장 → 새 판');
  ok((await call('ws_map_save', [tk, 'lotte_util_lines_1F', '[]', ''])).conflict === true, '동시 편집: 옛 판(빈 판)으로 저장 → 「그사이 고침」');
  const ms2 = await call('ws_map_save', [tk, 'lotte_util_lines_1F', '[]', ms.ver]);
  ok(ms2.ok && ms2.ver !== ms.ver && (await call('ws_map_save', [tk, 'lotte_util_lines_1F', '[1]', ms.ver])).conflict === true, '동시 편집: 맞는 판이면 저장, 다른 사람이 먼저 고친 판이면 막음');
  ok((await call('ws_map_save', [tk, 'lotte_symbols_B1', null, mp.vers.lotte_symbols_B1])).ok && !('lotte_symbols_B1' in (await call('ws_map_load', [tk])).kv), '지도: null = 지움');
  ok((await call('ws_map_save', [tk, 'ws_token', 'x', ''])).ok === false && (await call('ws_map_save', [tk, 'lotte_base_svg_1F', 'x', ''])).ok === false, '지도: 이상한 칸 이름 · 바탕 도면 칸은 저장 함수로 못 씀');
  await q("insert into ws_sessions (token, staff_id, expires_at) values ('emp', 'S003', now() + interval '1 hour')");
  await q("update staff set role = '관리자' where staff_id = 'S003'");
  ok((await call('ws_map_load', ['emp'])).canEdit === false && /소장·부소장·파트장·옵저버만/.test((await call('ws_map_save', ['emp', 'lotte_symbols_1F', '[]', ''])).error), '권한: 관리자도 지도는 보기만 (결정 136)');
  await q("update staff set role = '옵저버' where staff_id = 'S003'");
  ok((await call('ws_map_load', ['emp'])).canEdit === true && (await call('ws_map_save', ['emp', 'lotte_symbols_9F', '[]', ''])).ok === true, '권한: 옵저버는 지도 고칠 수 있음 (결정 138)');
  await call('ws_map_save', ['emp', 'lotte_symbols_9F', null, (await call('ws_map_load', ['emp'])).vers.lotte_symbols_9F]);
  await q("update staff set role = '직원' where staff_id = 'S003'");
  const em = await call('ws_map_load', ['emp']);
  ok(em.ok && em.canEdit === false && em.isBoss === false && /소장·부소장·파트장·옵저버만/.test((await call('ws_map_save', ['emp', 'lotte_symbols_1F', '[]', ''])).error), '권한: 직원은 보기만 (저장 → 안내)');
  // ══ 지도 되돌리기 권한 (22_map_restore.sql, 결정 214): 소장·부소장·파트장 ══
  await db.exec(SQL('22_map_restore.sql')); await db.exec(SQL('22_map_restore.sql'));
  ok(/permission denied/.test(await asErr('authenticated', "select ws_map_can_restore('소장')")), '22_map_restore.sql 실행됨 (두 번) · 안쪽 도우미는 직접 못 부름');
  for (const [role, can] of [['소장', true], ['부소장', true], ['파트장', true], ['옵저버', false], ['관리자', false], ['직원', false]]) {
    await q(`update staff set role = '${role}' where staff_id = 'S003'`);
    const ld = await call('ws_map_load', ['emp']);
    const rs = await call('ws_map_restore', ['emp', td]);
    ok(ld.canRestore === can && (can ? /지난 날짜/.test(rs.error || '') : /소장·부소장·파트장만/.test(rs.error)), '되돌리기 권한: ' + role + (can ? ' 가능' : ' 막음') + ' (load.canRestore · restore)');
  }
  await q("update staff set role = '직원' where staff_id = 'S003'");
  // ══ 메인 메뉴 켜기·끄기 (15_menu.sql, 결정 148) ══
  ok(/소장만/.test(await callErr('ws_admin_set_menu', ['emp', ['map']])) && (await call('ws_menu', ['emp'])).off.length === 0, '메뉴: 끄기는 소장만 · 처음엔 모두 켜짐');
  ok(JSON.stringify((await call('ws_admin_set_menu', [tk, ['inspect.thermal', 'inspect.x', 'cad', 'mat', 'inspect.storecmp']])).off) === '["cad","mat","inspect.thermal","inspect.storecmp"]', '메뉴: 하위·자재현황·매장명비교·CAD 이름 저장');
  ok(JSON.stringify((await call('ws_admin_set_menu', [tk, ['map', 'x', 'map', 'docs']])).off) === '["docs","map"]' && JSON.stringify((await call('ws_menu', ['emp'])).off) === '["docs","map"]', '메뉴: 소장이 끄면 모두에게 (모르는 이름·겹침은 버림)');
  ok(/사용 중지/.test(await callErr('ws_map_load', ['emp'])) && (await call('ws_map_load', [tk])).ok, '메뉴: 꺼진 지도는 직원은 막히고 소장은 열림');
  await q("update staff set role = '옵저버' where staff_id = 'S003'"); const mo = await callErr('ws_map_load', ['emp']);
  await q("update staff set role = '관리자' where staff_id = 'S003'"); const ma = await callErr('ws_map_load', ['emp']);
  await q("update staff set role = '직원' where staff_id = 'S003'");
  ok(/사용 중지/.test(mo) && /사용 중지/.test(ma), '메뉴: 옵저버·관리자도 꺼진 지도는 막힘');
  ok((await call('ws_admin_set_menu', [tk, []])).off.length === 0 && (await call('ws_map_load', ['emp'])).ok && (await one("select value from settings where key = '메인메뉴끄기'")).value === '', '메뉴: 다시 켜면 직원도 엶 (설정 표 「메인메뉴끄기」)');
  ok((await one("select count(*)::int n from map_hist where k = 'lotte_util_lines_1F'")).n === 1 && (await one("select v from map_hist where k = 'lotte_util_lines_1F'")).v === '[]', '기록: 같은 날 같은 칸은 마지막 것만');
  // 업체 바탕 도면
  let mb = await call('ws_map_base', ['emp', 'lotte_base_svg_1F', '<svg>v1</svg>']);
  ok(mb.ok && !mb.same && (await call('ws_map_base', ['emp', 'lotte_base_svg_1F', '<svg>v1</svg>'])).same === true && (await call('ws_map_load', [tk])).bases.lotte_base_svg_1F === mb.sha, '바탕 도면: 처음 보관, 같은 그림은 다시 안 넣음, 받기에 sha');
  ok((await call('ws_map_base', [tk, 'lotte_symbols_1F', 'x'])).ok === false, '바탕 도면: 다른 칸 이름 → 막음');
  // 날짜별 보기: 어제(기록 시작) · 오늘
  let mdy = await call('ws_map_days', [tk]);
  ok(mdy.days.length === 2 && mdy.days[0].day === yd && mdy.days[1].day === td && mdy.days[1].keys.includes('lotte_util_lines_1F') && mdy.days[1].by.includes('홍길동'), '기록 날짜: 어제 · 오늘, 바뀐 칸 · 고친 사람');
  let mat = await call('ws_map_at', [tk, yd]);
  ok(mat.ok && mat.kv.lotte_symbols_B1 === '["old"]' && !('lotte_util_lines_1F' in mat.kv) && !('lotte_base_svg_1F' in mat.kv), '어제 모습: 그때 칸만 (오늘 지운 칸은 있고, 오늘 만든 칸·바탕은 없음)');
  mat = await call('ws_map_at', [tk, td]);
  ok(mat.kv.lotte_util_lines_1F === '[]' && !('lotte_symbols_B1' in mat.kv) && mat.kv.lotte_base_svg_1F === '<svg>v1</svg>', '오늘 모습: 바탕 도면 포함, 지운 칸 없음');
  ok((await call('ws_map_at', [tk, 'x'])).ok === false, '날짜 모양이 틀리면 안내');
  // 되돌리기 (소장만)
  ok(/소장·부소장·파트장만/.test((await call('ws_map_restore', ['emp', yd])).error) && /지난 날짜/.test((await call('ws_map_restore', [tk, td])).error), '되돌리기: 직원 막음 · 오늘은 안 됨');
  const mrs = await call('ws_map_restore', [tk, yd]);
  mp = await call('ws_map_load', [tk]);
  ok(mrs.ok && mrs.n === 2 && mp.kv.lotte_symbols_B1 === '["old"]' && !('lotte_util_lines_1F' in mp.kv), '되돌리기: 어제 모습으로 (칸 2개 바뀜)');
  mdy = await call('ws_map_days', [tk]);
  ok(mdy.restores.length === 1 && mdy.restores[0].to === yd && mdy.restores[0].by === '홍길동', '되돌리기 기록');
  mat = await call('ws_map_at', [tk, mdy.restores[0].before]);
  ok(mat.kv.lotte_util_lines_1F === '[]' && !('lotte_symbols_B1' in mat.kv), '되돌리기 전 모습을 그대로 불러옴 (기록에 남음)');
  ok((await call('ws_map_save', [tk, 'lotte_util_lines_1F', '[9]', ''])).ok && (await call('ws_map_at', [tk, mdy.restores[0].before])).kv.lotte_util_lines_1F === '[]', '되돌린 뒤 또 고쳐도 되돌리기 전 기록은 지워지지 않음');
  // ══ 지도 저장 차수 · 차수로 되돌리기 (28_map_saves.sql, 결정 382) ══
  await db.exec(SQL('28_map_saves.sql')); await db.exec(SQL('28_map_saves.sql'));
  ok(/permission denied/.test(await asErr('authenticated', 'select * from map_save')) && /permission denied/.test(await asErr('authenticated', "select ws_map_iso(now())")), '28_map_saves.sql 실행됨 (두 번) · 표·도우미는 직접 못 읽음');
  ok(/소장·부소장·파트장·옵저버만/.test((await call('ws_map_mark', ['emp', ''])).error) && (await call('ws_map_mark', [tk, 'x'])).ok === false, '저장: 직원 막음 · 이상한 건물 막음');
  let msv = await call('ws_map_save', [tk, 'lotte_symbols_2F', '["1차"]', '']);
  const mk1 = await call('ws_map_mark', [tk, '']);
  msv = await call('ws_map_save', [tk, 'lotte_symbols_2F', '["2차"]', msv.ver]);
  const mk2 = await call('ws_map_mark', [tk, '']);
  msv = await call('ws_map_save', [tk, 'lotte_symbols_2F', '["뒤"]', msv.ver]);
  ok(mk1.ok && mk1.n === 1 && mk2.n === 2 && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+\+09:00$/.test(mk1.at), '저장: 그날 차수 1·2 · 시각 ' + mk1.at);
  ok((await call('ws_map_at', [tk, mk1.at])).kv.lotte_symbols_2F === '["1차"]' && (await call('ws_map_at', [tk, mk2.at])).kv.lotte_symbols_2F === '["2차"]' && (await call('ws_map_at', [tk, td])).kv.lotte_symbols_2F === '["뒤"]',
    '저장 차수: 같은 날 또 고쳐도 1차·2차 모습이 그대로 남음 (그날 끝은 마지막)');
  mdy = await call('ws_map_days', [tk]);
  ok(mdy.saves.length === 2 && mdy.saves[0].at === mk1.at && mdy.saves[0].day === td && mdy.saves[1].by === '홍길동' && mdy.saves[0].building === '', '기록 목록: 저장 차수 (시각·저장한 사람·건물)');
  ok(/차수가 맞지/.test((await call('ws_map_restore', [tk, td + 'Tx'])).error) && /차수가 맞지/.test((await call('ws_map_restore', [tk, '2099-01-01T00:00:00+09:00'])).error), '차수 되돌리기: 틀린 시각 · 앞으로의 시각 막음');
  const mr1 = await call('ws_map_restore', [tk, mk1.at]);
  mp = await call('ws_map_load', [tk]);
  mdy = await call('ws_map_days', [tk]);
  const lastR = mdy.restores[mdy.restores.length - 1];
  ok(mr1.ok && mp.kv.lotte_symbols_2F === '["1차"]' && lastR.to === td && lastR.toTime === mk1.at.slice(11, 16), '차수 되돌리기: 1차 모습으로 · 기록에 차수 시각 ' + JSON.stringify(lastR));
  ok((await call('ws_map_at', [tk, lastR.before])).kv.lotte_symbols_2F === '["뒤"]' && (await call('ws_map_at', [tk, mk2.at])).kv.lotte_symbols_2F === '["2차"]', '차수 되돌리기 전 모습·2차 모습도 그대로 남음');
  ok(/소장·부소장·파트장만/.test((await call('ws_map_restore', ['emp', mk2.at])).error), '차수 되돌리기: 직원 막음');
  // ══ 시방서 검색 (14_spec.sql, 결정 140) — 도면협의 표·함수는 DW SQL 에서 그대로 떼어 옴 ══
  const DW = f => require('fs').readFileSync(path.join(__dirname, '..', '..', 'dw', 'supabase', f), 'utf8');
  await db.exec(DW('01_schema.sql').match(/create table if not exists public\.(dw_files|dw_guides|dw_synonyms) \([\s\S]*?\);/g).join('\n'));
  await db.exec(DW('03_api.sql').match(/create or replace function public\.(dw_guides_client_|dw_synonyms_)\(\)[\s\S]*?\$\$;/g).join('\n'));
  await db.exec(SQL('14_spec.sql')); await db.exec(SQL('14_spec.sql'));
  ok(/check/.test(await err("update staff set role = '손님' where staff_id = 'S003'")) && !(await err("update staff set role = '옵저버' where staff_id = 'S003'")), '14_spec.sql 두 번 실행 · 역할 검사에 옵저버 (다른 이름은 막음)');
  await q("update staff set role = '직원' where staff_id = 'S003'");
  const gpg = await one("insert into dw_files (kind, file_url, storage_path) values ('guide_page', 'https://b/g1/12.jpg', 'guide/G1/12.jpg') returning id::text");
  const gpd = await one("insert into dw_files (kind, file_url, storage_path) values ('guide_pdf', 'https://b/g1.pdf', 'guide/pdf/g1.pdf') returning id::text");
  const mv = await one("insert into dw_files (kind, file_url, drive_id) values ('guide_page', 'https://drive/x', 'DRV1') returning id::text");
  await q("insert into dw_guides (id, ord, title, short, pages, file_id, entries, page_map) values ('G1', 1, '시설공사 지침', '시설공사', 86, $1, $2, $3)",
    [gpd.id, JSON.stringify([{ d: 'G1', p: 12, t: '방화구획 관통부' }, { d: 'G1', p: 13, t: '감지기' }]), JSON.stringify({ 12: gpg.id, 13: mv.id })]);
  await q("insert into dw_guides (id, title, short, entries, archived, archived_at) values ('G0', '옛 지침', '옛', $1, true, '2026-01-01')", [JSON.stringify([{ d: 'G0', p: 1, t: '방화구획 옛' }])]);
  await q("insert into dw_synonyms values (1, '방화구획', '방화 구획, 방화벽')");
  ok(/permission denied/.test(await asErr('anon', "select ws_spec_index('x')")) && /LOGIN/.test(await callErr('ws_spec_boot', ['bad'])) && /LOGIN/.test(await callErr('ws_spec_page', ['bad', 'G1', 12])), '시방서: 손님 막음 · 로그인 표 없으면 막음');
  await call('ws_admin_set_menu', [tk, ['spec']]);
  ok(/사용 중지/.test(await callErr('ws_spec_boot', ['emp'])) && (await call('ws_admin_set_menu', [tk, []])).ok, '메뉴: 꺼진 시방서 검색도 직원에게 서버에서 막힘 (결정 148)');
  const sb = await call('ws_spec_boot', ['emp']);
  ok(sb.ok && sb.guides.length === 2 && sb.guides[0].id === 'G1' && sb.guides[1].archived === true && sb.synonyms.length === 1 && sb.synonyms[0].includes('방화벽'), '시방서: 지침 목록(이전 판 뒤) · 비슷한 말 — 직원도 읽음');
  const si = await call('ws_spec_index', ['emp']);
  ok(si.ok && si.entries.length === 3 && si.entries[0].p === 12 && si.entries[2].d === 'G0', '시방서: 검색 항목 (지금 판 먼저, 쪽 순서)');
  const sp = await call('ws_spec_page', ['emp', 'G1', 12]), sp2 = await call('ws_spec_page', ['emp', 'G1', 13]);
  ok(sp.img === 'https://b/g1/12.jpg' && sp.pdf === 'https://b/g1.pdf' && sp2.ok && sp2.img === '' && (await call('ws_spec_page', ['emp', 'GX', 1])).ok === false, '시방서: 쪽 그림·원본 PDF 주소 (드라이브로 옮긴 것은 빈 값, 없는 지침은 안내)');
  // 외부용 단독 페이지 (결정 142): 로그인 없이(anon) 읽기만 · 지금 판만 · 원본 PDF 주소 없음
  const pr = r => r[0][Object.keys(r[0])[0]];
  const pb = pr(await as('anon', 'select ws_spec_pub_boot()')), ps = q2 => as('anon', 'select ws_spec_pub_search($1, $2)', q2).then(pr);
  const pp = pr(await as('anon', "select ws_spec_pub_page('G1', 12)")), po = pr(await as('anon', "select ws_spec_pub_page('G0', 1)"));
  ok(pb.ok && pb.guides.length === 1 && pb.guides[0].id === 'G1' && pb.synonyms.length === 1, '외부용: 손님(anon)도 열림 · 이전 판 지침은 목록에서 뺌');
  const ss1 = await ps(['방화 구획', ['G1', 'G0']]), ss2 = await ps(['방화벽', ['G1']]), ss3 = await ps(['감지기', []]), ss4 = await ps(['  ', ['G1']]);
  ok(ss1.entries.length === 1 && ss1.entries[0].p === 12 && ss1.counts.G1 === 1 && !('G0' in ss1.counts), '외부용 검색(결정 146): 서버에서 찾음 · 띄어쓰기 무시 · 이전 판은 고르더라도 안 줌');
  ok(ss2.entries.length === 1 && ss2.entries[0].p === 12, '외부용 검색: 비슷한 말 묶음(방화벽 → 방화구획)도 찾음');
  ok(ss3.entries.length === 0 && ss3.counts.G1 === 1 && ss4.entries.length === 0, '외부용 검색: 고른 지침이 없으면 결과 없이 건수만 · 빈 검색어는 빈 답');
  const ss5 = await ps(['방화벽 관통', ['G1']]), ss6 = await ps(['방화구획 없는말', ['G1']]);
  ok(ss5.entries.length === 1 && ss5.entries[0].p === 12 && ss6.entries.length === 0, '외부용 검색: 단어 2개 이상 띄어 써도 함께 찾음(비슷한 말 포함) · 하나라도 없으면 0건');
  ok(/does not exist/.test(await asErr('anon', 'select ws_spec_pub_index()')), '외부용: 색인 통째로 주던 함수는 없앰');
  ok(pp.img === 'https://b/g1/12.jpg' && pp.pdf === '' && po.ok === false, '외부용: 쪽 그림만 (원본 PDF 주소 없음 · 이전 판 쪽은 안 줌)');
  // ══ CAD 변환 도면 (18_cad.sql) — 전 직원이 보고 올림, 지우기는 소장만 ══
  await db.exec(SQL('18_cad.sql')); await db.exec(SQL('18_cad.sql'));
  ok(/permission denied/.test(await asErr('anon', "select ws_cad_list('x')")), 'CAD: 비로그인(anon)은 못 부름');
  ok(/permission denied/.test(await asErr('authenticated', 'select * from cad_file')) || !(await as('authenticated', 'select * from cad_file')).length, 'CAD: 표는 직접 못 읽음');
  const cp = 'cad/2026-11/' + 'a'.repeat(32) + '.dxf', cu = 'https://b/' + cp;
  await q("update staff set role = '직원' where staff_id = 'S003'");
  ok((await call('ws_cad_list', ['emp'])).items.length === 0, 'CAD: 직원도 목록을 엶 (처음엔 비어 있음)');
  const c1 = await call('ws_cad_save', ['emp', JSON.stringify({ name: '1층 평면도', floor: '1F', memo: '시험', path: cp, url: cu, size: 1000, drive_url: 'https://drive.google.com/file/d/x/view' })]);
  ok(c1.ok && c1.id, 'CAD: 직원도 올림');
  ok((await call('ws_cad_save', ['emp', JSON.stringify({ name: 'x', path: 'sign/a.dxf', url: cu })])).ok === false && (await call('ws_cad_save', ['emp', JSON.stringify({ name: '', path: cp, url: cu })])).ok === false, 'CAD: cad/ 밖 경로·빈 이름은 막음');
  ok((await call('ws_cad_save', ['emp', JSON.stringify({ name: 'big', path: cp, url: cu, size: 60 * 1048576 })])).ok === false && (await call('ws_cad_save', ['emp', JSON.stringify({ name: 'd', path: cp, url: cu, drive_url: 'http://x' })])).ok === false, 'CAD: 50MB 넘음·http 드라이브 주소는 막음');
  const c2 = await call('ws_cad_save', ['emp', JSON.stringify({ name: '1층 평면도', floor: '1F', path: cp.replace('aaaa', 'bbbb'), url: cu, size: 2000 })]);
  const cl = await call('ws_cad_list', [tk]);
  ok(c2.ok && c2.id === c1.id && cl.items.length === 1 && cl.items[0].size === 2000 && cl.items[0].by && cl.items[0].date, 'CAD: 같은 이름은 새 파일로 바꿈(한 줄) · 목록에 이름·층·올린 사람·날짜·크기');
  ok(/소장만/.test(await err("select ws_cad_delete('emp', " + Number(c1.id) + ')')), 'CAD: 직원은 못 지움');
  ok((await call('ws_cad_delete', [tk, Number(c1.id)])).ok && (await call('ws_cad_list', [tk])).items.length === 0, 'CAD: 소장은 지움');
  const cl0 = await call('ws_cad_list', ['emp']);
  ok(cl0.cats.map(c => c.name).join() === '공조,소방,전기,건축' && cl0.can_del_cat === false && (await call('ws_cad_list', [tk])).can_del_cat === true, 'CAD 분류: 처음 공조·소방·전기·건축 · 지우기 권한은 소장급만');
  const ca = await call('ws_cad_cat_add', ['emp', ' 통신 ']);
  ok(ca.ok && (await call('ws_cad_cat_add', ['emp', '통신'])).ok === false && (await call('ws_cad_cat_add', ['emp', ''])).ok === false, 'CAD 분류: 직원도 만듦 · 같은 이름·빈 이름은 막음');
  const cx = await call('ws_cad_save', ['emp', JSON.stringify({ name: '분류 시험', path: cp, url: cu, size: 10, cat_id: String(ca.id) })]);
  const cl1 = await call('ws_cad_list', [tk]);
  ok(cx.ok && cl1.items.find(i => i.name === '분류 시험').cat === '통신' && cl1.cats.find(c => c.name === '통신').n === 1, 'CAD 분류: 올릴 때 분류 · 목록에 분류 이름 · 분류별 개수');
  ok((await call('ws_cad_set_cat', ['emp', Number(cx.id), null])).ok && (await call('ws_cad_list', [tk])).items.find(i => i.name === '분류 시험').cat === '', 'CAD 분류: 바꾸기 → 분류 없음(미분류)');
  await call('ws_cad_set_cat', ['emp', Number(cx.id), Number(ca.id)]);
  ok((await call('ws_cad_cat_del', ['emp', Number(ca.id)])).ok === false, 'CAD 분류: 직원은 못 지움');
  const cd = await call('ws_cad_cat_del', [tk, Number(ca.id)]);
  const cl2 = await call('ws_cad_list', [tk]);
  ok(cd.ok && cd.moved === 1 && cl2.items.find(i => i.name === '분류 시험').cat === '' && !cl2.cats.find(c => c.name === '통신'), 'CAD 분류: 소장이 지우면 도면은 남고 미분류로');
  await db.exec(SQL('18_cad.sql'));
  ok((await call('ws_cad_list', [tk])).cats.length === 4, 'CAD: 18_cad.sql 다시 실행해도 분류 유지');
  // PC 변환기 업로드: PIN 대조 → 그 직원 이름으로 기록 (구글 서버만 부름)
  ok(/permission denied/.test(await asErr('anon', "select ws_cad_pc_check('1234')")) && /permission denied/.test(await asErr('authenticated', "select ws_cad_pc_check('1234')")), 'CAD PC: 일반 로그인(anon·authenticated)은 PIN 대조 함수를 못 부름');
  const pc1 = await as('service_role', "select ws_cad_pc_check('1234') r").then(r => r[0].r);
  ok(pc1.ok && pc1.name === '홍길동' && pc1.role === '소장', 'CAD PC: 소장 PIN → 홍길동(소장)');
  await q("update staff set active = true, role = '직원', pin_salt = 'sx', pin_hash = $1 where staff_id = 'S002'", [sha('sx5678')]);
  const pcp = 'cad/2026-11/' + 'c'.repeat(32) + '.dxf';
  const pc2 = await as('service_role', 'select ws_cad_pc_save($1, $2) r', ['5678', JSON.stringify({ name: 'PC 도면', floor: '2F', path: pcp, url: 'https://b/' + pcp, size: 5 })]).then(r => r[0].r);
  ok(pc2.ok && (await call('ws_cad_list', [tk])).items.find(i => i.name === 'PC 도면').by === '김철수', 'CAD PC: 직원 PIN(5678) → 김철수가 올린 것으로 기록');
  await q("delete from ws_pin_guard where key = 'cadpc'");
  const pcw = []; for (let i = 0; i < 5; i++) pcw.push((await as('service_role', "select ws_cad_pc_check('9999') r").then(r => r[0].r)).error);
  ok(/\(1\/5\)/.test(pcw[0]) && /5분 동안 막았/.test(pcw[4]), 'CAD PC: PIN 5번 틀리면 5분 잠금 (횟수 안내)');
  ok(/5분 동안 막았/.test((await as('service_role', "select ws_cad_pc_check('1234') r").then(r => r[0].r)).error), 'CAD PC: 잠긴 동안은 맞는 PIN도 안 받음');
  await q("delete from ws_pin_guard where key = 'cadpc'");
  ok((await as('service_role', "select ws_cad_pc_save('0000', '{}') r").then(r => r[0].r)).ok === false, 'CAD PC: 없는 PIN은 기록 안 함');
  await q("delete from ws_pin_guard where key = 'cadpc'");
  let lim = 0; for (let i = 0; i < 31; i++) { if ((await call('ws_cad_save', ['emp', JSON.stringify({ name: 'L' + i, path: cp, url: cu })])).ok) lim++; }
  ok(lim === 29, 'CAD: 한 사람 하루 30개까지 (앞서 1개 올림 + ' + lim + ')');
  // ══ 온습도/공조기/에어커튼 입력 (19_climate.sql, 결정 212·194·196) ══
  await db.exec(SQL('19_climate.sql')); await db.exec(SQL('19_climate.sql'));
  const cnt = async t => (await one('select count(*)::int n from ' + t)).n;
  ok(await cnt('curtain_unit') === 36 && await cnt('climate_zone') === 19 && await cnt('ahu_unit where active') === 38 && await cnt('ahu_unit where not active') === 3, '19_climate.sql 두 번 실행 · 에어커튼 36 · 구역 19 · 공조기 38 + 옛 3·37·38 (화면 밖)');
  ok((await one('select count(*)::int n from ahu_unit where active and (use_floor is null or old_no is null)')).n === 0 && (await one("select old_no from ahu_unit where no = 'B3F-HVU1'")).old_no === 41 && (await one("select old_no from ahu_unit where no = '7F-39'")).old_no === 39, '공조기 번호 맞춤: 38대 모두 쓰는 층·옛 번호 · 41 → B3F-HVU1 · 39 → 7F-39');
  ok((await call('ws_ahu_get', [tk, D])).units.length === 38, '환기온도 목록은 그대로 38대 (옛 번호 줄은 안 보임)');
  ok(/permission denied/.test(await asErr('authenticated', 'select * from equip_usage')) && /permission denied/.test(await asErr('anon', "select ws_usage_get('x','hvac','')")) && /LOGIN/.test(await callErr('ws_usage_get', ['bad', 'hvac', ''])), '가동시간: 표는 못 읽음 · 비로그인·틀린 표 막음');
  let ug = await call('ws_usage_get', [tk, 'hvac', '']);
  ok(ug.ok && ug.units.length === 38 && ug.units[0].grp === '6층' && ug.units[0].tone === 'f6' && ug.units.find(u => u.u === '7F-39').e === 1310 && ug.units.find(u => u.u === 'B3F-1').s === 510 && ug.units.find(u => u.u === '5F-27').ew === 1220, '공조기 가동: 6층부터 · 층 색 · 6층 21:50 · B3층 08:30 · 금토일 20:20');
  const ucu = await call('ws_usage_get', [tk, 'curtain', '']);
  ok(ucu.units.length === 36 && ucu.units[2].name === '1번' && ucu.units[2].tone === 'f1out' && ucu.units.find(u => u.u === '4BR-1').name === '4층 브릿지' && ucu.units[0].e === 1200 && ucu.units[0].ew === 1170, '에어커튼: 36대 · OUT 주황 · 브릿지는 번호 없이 · 기본 20:00 / 금토일 19:30');
  const td0 = await call('ws_usage_todo', [tk]);
  ok(td0.ok && td0.hvac === 38 && td0.curtain === 36 && /오늘|어제/.test(td0.when), '미입력: 처음엔 공조기 38 · 에어커튼 36 (' + td0.when + ')');
  ug = await call('ws_usage_save', [tk, 'hvac', td0.day, J([{ u: '7F-39', s: 600, e: 1310 }, { u: '6F-36', off: true }, { u: '6F-34', s: 600, e: 1160 }])]);
  ok(ug.ok && ug.recs['7F-39'].e === 1310 && ug.recs['6F-36'].off === true && ug.recs['7F-39'].by === '홍길동', '가동 저장 · 미가동');
  ok((await call('ws_usage_todo', [tk])).hvac === 35, '미입력: 미가동도 입력으로 셈 (35대)');
  ok(/둘 다/.test((await call('ws_usage_save', [tk, 'hvac', D, J([{ u: '6F-32', s: 600 }])])).error) && /늦어야/.test((await call('ws_usage_save', [tk, 'hvac', D, J([{ u: '6F-32', s: 700, e: 600 }])])).error) && /10분/.test((await call('ws_usage_save', [tk, 'hvac', D, J([{ u: '6F-32', s: 605, e: 700 }])])).error) && /목록에 없/.test((await call('ws_usage_save', [tk, 'hvac', D, J([{ u: 'OLD-3', s: 600, e: 700 }])])).error), '가동 검사: 한쪽만·거꾸로·10분 아님·옛 번호 → 안내');
  ok(/31일/.test((await call('ws_usage_save', [tk, 'hvac', '2020-01-01', J([{ u: '6F-32', s: 600, e: 700 }])])).error), '가동: 31일 넘은 날은 못 고침');
  await call('ws_usage_save', [tk, 'hvac', td0.day, J([{ u: '6F-34', s: '', e: '' }])]);
  ok((await one("select count(*)::int n from equip_usage where unit = '6F-34'")).n === 1 && (await call('ws_usage_todo', [tk])).hvac === 36, '가동: 칸을 비우면 미입력으로 (줄은 지우지 않음)');
  await call('ws_usage_save', [tk, 'curtain', td0.day, J([{ u: '1G1OUT-1', s: 600, e: 1170 }, { u: '4BR-1', off: true }])]);
  const rp = await call('ws_usage_report', [tk, 'hvac', '', D]);
  ok(rp.ok && rp.rows.length === 2 && rp.rows.find(r => r[1] === '7F-39')[2] === 710 && rp.rows.find(r => r[1] === '6F-36')[2] === 0 && rp.price === null, '리포트 자료: 입력한 장비만 분(미가동 0, 빈 칸 뺌) · 단가 없음');
  ok((await call('ws_equip_kw_get', ['emp'])).ok && (await call('ws_equip_kw_save', ['emp', J({})])).ok, 'kW·단가: 전 계정 사용 (결정 554)');
  let kw = await call('ws_equip_kw_save', [tk, J({ price: '130.5', hvac: { '7F-39': '7.5' }, curtain: { '1G1OUT-1': '1.2' } })]);
  ok(kw.ok && Number(kw.price) === 130.5 && Number(kw.hvac.find(u => u.u === '7F-39').kw) === 7.5 && Number(kw.curtain.find(u => u.u === '1G1OUT-1').kw) === 1.2 && kw.hvac.filter(u => u.kw == null).length === 37, 'kW·단가 저장 (나머지는 빈 칸)');
  ok(/0 ~ 1000/.test((await call('ws_equip_kw_save', [tk, J({ hvac: { '7F-39': 'abc' } })])).error) && /단가/.test((await call('ws_equip_kw_save', [tk, J({ price: '-1' })])).error), 'kW·단가: 글자·음수 → 안내');
  await db.exec(SQL('19_climate.sql'));
  ok(Number((await call('ws_equip_kw_get', [tk])).hvac.find(u => u.u === '7F-39').kw) === 7.5, '18 다시 실행해도 kW는 그대로');
  kw = await call('ws_equip_kw_save', [tk, J({ hvac: { '7F-39': '' } })]);
  ok(kw.hvac.find(u => u.u === '7F-39').kw == null && Number(kw.price) === 130.5, 'kW 지우면 빈 칸 · 단가는 그대로');
  // 온습도
  ok(/permission denied/.test(await asErr('anon', "select ws_climate_get('x')")) && /LOGIN/.test(await callErr('ws_climate_add', ['bad', '[]', '{}'])), '온습도: 비로그인·틀린 표 막음');
  const clg = await call('ws_climate_add', [tk, J([{ floor: '6F', zone: '1구역', t: '24.1', h: '52' }, { floor: '6F', zone: '2구역', t: '26.4', h: '62' }]), J({ t: '11.2', h: '48' })]);
  ok(clg.ok && clg.recs.length === 2 && Number(clg.recs[0].di) === 70.8 && Number(clg.recs[1].di) === 75 && clg.zones.length === 19, '온습도 저장 · 불쾌지수 서버 계산 (70.8 · 75.0) ' + JSON.stringify(clg.recs && clg.recs.map(r => r.di)));
  ok(/온도는 -10/.test((await call('ws_climate_add', [tk, J([{ floor: '6F', zone: '1구역', t: '60', h: '50' }]), J({})])).error) && /위치/.test((await call('ws_climate_add', [tk, J([{ floor: 'B1F', zone: '2구역', t: '20', h: '50' }]), J({})])).error) && /실외습도/.test((await call('ws_climate_add', [tk, J([{ floor: '6F', zone: '1구역', t: '20', h: '50' }]), J({ h: '120' })])).error) && /없습니다/.test((await call('ws_climate_add', [tk, J([]), J({})])).error), '온습도 검사: 범위·B1F 2구역·실외습도·빈 저장 → 안내');
  const cr = await call('ws_climate_report', [tk, '', D]);
  ok(cr.ok && cr.rows.length === 2 && Number(cr.rows[0][6]) === 11.2 && cr.rows[0][1] === '6F', '온습도 리포트 자료 (실외 같이)');
  // 종합업무일지 (구글 통로 대신, 결정 194)
  await call('ws_usage_save', [tk, 'hvac', D, J([{ u: '7F-39', s: 600, e: 1310 }, { u: '6F-36', off: true }])]);
  const la = await call('ws_log_ac', [tk, D, '']), hv = la.ac.hvac;
  ok(la.ok && hv.name === '공조기' && hv.total === 38 && hv.groups.length === 8 && hv.groups[0][0] === '6층' && hv.groups[6][0] === 'B1' && hv.groups[0][1].length === 5 && la.ac.curtain.groups.length === 9 && la.ac.curtain.groups[8][0] === '4·6 브릿지', '일지 가동: 옛 구글 통로와 같은 묶음 (공조기 8 · 에어커튼 9)');
  ok(hv.entered === 2 && hv.off === 1 && Number(hv.c.d) === 11.8 && Number(hv.c.m) >= 11.8 && hv.p.d === null && hv.groups[0][1].includes(11.8), '일지 가동: 그날 입력 2 · 미가동 1 · 합 11.8시간 · 전년 없음 ' + JSON.stringify(hv.c));
  for (const fd of [ym + '-01', D.slice(0, 4) + '-01-01']) { const r1 = await call('ws_log_ac', [tk, fd, '']); ok(r1.ok && r1.ac.hvac.total === 38, '일지 가동: 매달 1일·1월 1일도 오류 없음 (결정 388) ' + fd); }
  // ══ 가동시간 설정 (21_equip_hours.sql, 결정 200) ══
  await db.exec(SQL('21_equip_hours.sql')); await db.exec(SQL('21_equip_hours.sql'));
  ok((await call('ws_equip_hours_get', ['emp', 'hvac'])).ok === true && /저장할 내용이 없습니다/.test((await call('ws_equip_hours_save', ['emp', 'hvac', '[]'])).error) && (await callErr('ws_equip_hours_get', ['nope', 'hvac'])) !== '' && /permission denied/.test(await asErr('authenticated', 'select * from equip_hours')), '가동시간 설정: 전 직원 보기·고치기 (결정 218) · 로그인 안 하면 안 됨 · 표 직접 못 봄');
  let hr = await call('ws_equip_hours_get', [tk, 'hvac']);
  ok(hr.ok && hr.groups.length === 8 && hr.groups[0].g === '6층' && hr.groups[0].days.length === 7 && hr.groups[0].days[0][1] === 1310 && hr.groups[1].days[0][1] === 1160 && hr.groups[1].days[4][1] === 1220 && hr.groups[7].days[6][0] === 510 && hr.groups[0].days[0][2] === false, '설정: 처음엔 예전 기본값 (5층 월~목 19:20 · 금토일 20:20 · B3 08:30)');
  ok((await call('ws_equip_hours_get', [tk, 'curtain'])).groups.length === 10, '설정: 에어커튼 10묶음');
  const dw = (await one("select extract(isodow from '" + D + "'::date)::int w")).w;
  hr = await call('ws_equip_hours_save', [tk, 'hvac', J([{ g: '5층', w: dw, s: 540, e: 1440 }])]);
  ok(hr.ok && hr.groups[1].days[dw - 1][0] === 540 && hr.groups[1].days[dw - 1][2] === true, '설정 저장 (자정 종료 1440)');
  ug = await call('ws_usage_get', [tk, 'hvac', D]);
  ok(ug.units.find(u => u.u === '5F-27').s === 540 && ug.units.find(u => u.u === '5F-27').e === 1440 && ug.units.find(u => u.u === '5F-27').ew === 1440 && ug.units.find(u => u.u === '7F-39').s === 600, '가동 입력 기본 시각이 그 요일 설정을 따름 (다른 층은 그대로)');
  ok(/목록에 없/.test((await call('ws_equip_hours_save', [tk, 'hvac', J([{ g: '9층', w: 1, s: 600, e: 700 }])])).error) && /늦어야/.test((await call('ws_equip_hours_save', [tk, 'hvac', J([{ g: '5층', w: 1, s: 700, e: 600 }])])).error) && /10분/.test((await call('ws_equip_hours_save', [tk, 'hvac', J([{ g: '5층', w: 1, s: 605, e: 700 }])])).error) && /모두/.test((await call('ws_equip_hours_save', [tk, 'hvac', J([{ g: '5층', w: 8, s: 600, e: 700 }])])).error), '설정: 없는 층 · 거꾸로 · 10분 아닌 값 · 틀린 요일 막음');
  await db.exec(SQL('21_equip_hours.sql'));
  ok((await call('ws_equip_hours_get', [tk, 'hvac'])).groups[1].days[dw - 1][0] === 540, '21 다시 실행해도 설정 그대로');
  // ══ 옛 시트 옮기기 (tools/climate_csv.js → 20_climate_data.sql) ══
  {
    const M = require('../tools/climate_csv.js');
    const CLC = 'id,매장ID,측정시각,층,구역,실내온도,실내습도,불쾌지수,실외온도,실외습도,ts\n' +
      'r1,mall-001,2025-05-01 14:05,6F,1구역,24.1,52,70.8,11.2,48,1746075900000\n' +
      'r1,mall-001,2025-05-01 14:05,6F,1구역,24.1,52,70.8,11.2,48,1746075900000\n' +   // 같은 id 두 번
      'r2,mall-001,"2025. 5. 2 오전 3:10:00",B1F,1구역,22.5,40,,,,\n' +              // ts 없음 · 불쾌지수 빈 칸
      'r3,mall-001,,6F,2구역,24,50,70,,,\n';                                           // 시각 없음 → 못 읽음
    const HVC = 'id,매장ID,날짜,공조기번호,가동시작,가동종료,가동시간(시간),급기온도,배기온도,수정시각,startMin,endMin,미가동,구분\n' +
      'a,mall-001,2025-05-01,39,오전 10:00,오후 9:50,11.83,,,100,600,1310,,\n' +
      'b,mall-001,2025-05-01,39,오전 10:00,오후 8:50,10.83,,,200,600,1250,,\n' +         // 같은 날·장비 → 늦은 수정시각
      'c,mall-001,2025-05-01,41,오전 8:30,오후 6:40,,,,50,,,,\n' +                        // startMin 없는 옛 줄 → 글로 읽음
      'd,mall-001,2025-05-01,3,오전 10:00,오후 8:00,,,,50,600,1200,,\n' +                  // 옛 3번 → OLD-3
      'e,mall-001,2025-05-01,12,,,0,,,50,,,Y,\n' +
      'f,mall-001,2025-05-01,99,오전 10:00,오후 8:00,,,,50,600,1200,,\n';                  // 없는 번호
    const CTC = 'id,매장ID,날짜,에어커튼번호,가동시작,가동종료,가동시간(시간),급기온도,배기온도,수정시각,startMin,endMin,미가동,구분\n' +
      'x,mall-001,2025-05-01,1G1OUT-1,오전 10:00,오전 12:00 (24시),14,,,10,600,1440,,\n';
    ok(M.minOf('오후 9:50') === 1310 && M.minOf('오전 12:00 (24시)') === 1440 && M.minOf('오전 12:10') === 10 && M.dateOf('2025. 5. 2 오후 3:10:00').hm === '15:10', '옮기기 도구: 옛 시각 글 읽기');
    const cl = M.climateRows(CLC), hv = M.usageRows(HVC, 'hvac'), ct = M.usageRows(CTC, 'curtain');
    ok(cl.rows.length === 2 && cl.bad.length === 1 && cl.rows[1].t === 22.5 && cl.rows[1].di > 60 && hv.rows.length === 5 && hv.rows.find(r => r.unit === '39').e === 1250 && hv.rows.find(r => r.unit === '41').s === 510, '옮기기 도구: 같은 id 한 번 · 늦은 수정시각 · startMin 없으면 글로');
    const sql = M.buildSql(cl, hv, ct);
    const chk = async () => (await db.query(sql.slice(sql.indexOf('-- 맞춰 보기')).replace(/\ncommit;\s*$/, '').replace(/^--.*\n/, ''))).rows;
    await db.exec(sql.replace(/\ncommit;\s*$/, '\n').replace(' on commit drop', '').replace(/^begin;$/m, ''));
    const n = async w => (await one('select count(*)::int n from ' + w)).n;
    ok(await n("climate_record where src = 'sheet'") === 2 && Number((await one("select log_date::text d from climate_record where id = 'r2'")).d === '2025-05-01'), '옮기기: 온습도 2건 · 새벽 3시 기록은 전날 근무일');
    ok(await n("equip_usage where src = 'sheet' and kind = 'hvac'") === 4 && (await one("select end_min from equip_usage where unit = '7F-39' and log_date = '2025-05-01'")).end_min === 1250 &&
      await n("equip_usage where unit = 'B3F-HVU1' and start_min = 510") === 1 && await n("equip_usage where unit = 'OLD-3'") === 1 && await n("equip_usage where unit = '3F-12' and off and log_date = '2025-05-01'") === 1, '옮기기: 공조기 4건 (39 → 7F-39 · 41 → B3F-HVU1 · 3 → OLD-3 · 12 → 3F-12 미가동) · 없는 99번은 뺌');
    const v = await chk();
    ok(Number(v[1].시트_시간) === Number(v[1].db_시간) + Number(v[3].시트_시간) && Number(v[3].시트_시간) === 10 && Number(v[2].db_시간) === 14 && /99/.test(v[3].종류) && Number(v[3].시트_건수) === 1, '옮기기: 맞춰 보기 표 (공조기 시트 = DB + 못 찾은 99번 10시간) ' + JSON.stringify(v));
    await db.exec("update equip_usage set end_min = 1300, updated_at = now(), src = 'app' where unit = '7F-39' and log_date = '2025-05-01';");
    await db.exec(sql.replace(/\ncommit;\s*$/, '\n').replace(' on commit drop', '').replace(/^begin;$/m, ''));
    ok((await one("select end_min from equip_usage where unit = '7F-39' and log_date = '2025-05-01'")).end_min === 1300 && await n("climate_record where src = 'sheet'") === 2, '옮기기: 다시 실행해도 그대로 · 앱에서 더 늦게 고친 것은 안 덮음');
    ok(!/cl_old|begin;|commit;|temp table/.test(sql), '옮기기 SQL: 임시 표·묶음 없이 문장마다 자료 (Supabase 편집기에서 연결이 바뀌어도 됨)');
  }

  // ══ 위험작업신청서 (25_risk.sql, 결정 236) ══
  await db.exec(SQL('25_risk.sql')); await db.exec(SQL('25_risk.sql'));
  const RP = n => { const p = 'risk_photo/' + ym + '/' + n + '.jpg'; return { url: PUB + p, path: p }; };
  ok(/permission denied/.test(await asErr('anon', "select ws_rw_list('x','','','')")) && /permission denied/.test(await asErr('anon', "select ws_rw_update('x','1','','','')")) && /permission denied/.test(await asErr('authenticated', 'select ws_rw_floors()')), '위험작업: 비로그인·도우미 못 부름');
  let rka = await call('ws_rw_add', [tk, '', ' OO인테리어 ', '3F', J(RP('r1')), 'cid00000001aa']);
  ok(rka.ok && rka.item.co === 'OO인테리어' && rka.item.floor === '3F' && /^WS-RK-\d{8}-001$/.test(rka.item.id) && rka.item.src.endsWith('/r1.jpg'), '위험작업: 사진 저장 (업체명 다듬기 · 위치 · 번호)');
  const rkb = await call('ws_rw_add', [tk, '', ' OO인테리어 ', '3F', J(RP('r1')), 'cid00000001aa']);
  ok(rkb.ok && rkb.dup && rkb.item.id === rka.item.id && (await one('select count(*)::int n from rw_photos')).n === 1, '위험작업: 같은 고유 번호는 한 번만 저장');
  const rkc = await call('ws_rw_add', [tk, '', '', '99F', J(RP('r2')), '']);
  ok(rkc.ok && rkc.item.co === '' && rkc.item.floor === '' && /-002$/.test(rkc.item.id), '위험작업: 업체·위치 비워도 저장 · 없는 층은 비움');
  ok(/파일 정보/.test(await callErr('ws_rw_add', [tk, '', '', '', J({ url: 'https://evil/x.jpg', path: 'risk_photo/2026-11/a.jpg' }), ''])), '위험작업: 버킷 밖 사진 주소 → 거부');
  ok((await call('ws_rw_add', [tk, '2099-01-01', '', '', J(RP('r3')), ''])).ok === false, '위험작업: 먼 미래 날짜 → 거부');
  let rku = await call('ws_rw_update', ['emp', rka.item.id, '', ' 수정인테리어 ', '5F']);
  ok(rku.ok && rku.item.co === '수정인테리어' && rku.item.floor === '5F', '위험작업: 저장된 문구(업체명·위치) 수정 (전 직원)');
  ok((await call('ws_rw_update', [tk, rka.item.id, '2099-01-01', 'x', '1F'])).ok === false, '위험작업: 수정 시 먼 미래 날짜 → 거부');
  rku = await call('ws_rw_update', [tk, rka.item.id, '', 'OO인테리어', '3F']);
  ok(rku.ok && rku.item.co === 'OO인테리어' && rku.item.floor === '3F', '위험작업: 수정 원복');
  const rko = await call('ws_rw_add', [tk, '2025-10-15', '예전업체', '1F', J(RP('r4')), '']);
  ok(rko.ok && rko.item.day === '2025-10-15', '위험작업: 과거 날짜 사진 저장');
  let rkl = await call('ws_rw_list', [tk, '', '', '']);
  ok(rkl.ok && rkl.admin && rkl.list.length === 3 && rkl.list[0].id === rka.item.id && rkl.list[2].id === rko.item.id && rkl.floors.length === 11, '위험작업: 목록 (같은 날은 저장한 순서 · 과거 월 포함)');
  ok((await call('ws_rw_list', [tk, '인테리어', '', ''])).list.length === 1 && (await call('ws_rw_list', [tk, '3f', '', ''])).list.length === 1 && (await call('ws_rw_list', [tk, 'zzz', '', ''])).list.length === 0, '위험작업: 업체명·위치 글자로 검색');
  ok((await call('ws_rw_list', ['emp', '', '', ''])).admin === true, '위험작업: 직원도 지우기 버튼 보임 (사용자 11-27)');
  ok((await call('ws_admin_set_menu', [tk, ['docs.risk']])).ok && /사용 중지/.test(await callErr('ws_rw_list', ['emp', '', '', ''])) && (await call('ws_rw_list', [tk, '', '', ''])).ok, '위험작업: 메뉴를 끄면 직원은 막히고 소장은 열림');
  await call('ws_admin_set_menu', [tk, []]);
  ok((await call('ws_rw_delete', ['emp', rka.item.id])).ok && (await call('ws_rw_list', [tk, '', '', ''])).list.length === 2 && (await call('ws_rw_delete', [tk, rka.item.id])).ok === false && (await call('ws_rw_update', [tk, rka.item.id, '', 'x', '1F'])).ok === false, '위험작업: 직원도 지움 (숨김 처리) · 지운 것을 또 지우거나 수정하면 안내');

  // ══ 주간/야간 작업내역 (26_workhist.sql, 결정 240) ══
  await db.exec(SQL('26_workhist.sql')); await db.exec(SQL('26_workhist.sql'));
  const XP = n => { const p = 'dw_photo/' + ym + '/' + n + '.jpg'; return { url: PUB + p, path: p }; };
  const xnf = async () => (await one('select count(*)::int n from files')).n;
  ok(/permission denied/.test(await asErr('anon', "select ws_dw_list('x','','','')")) && /permission denied/.test(await asErr('authenticated', "select ws_dw_pics(null, null, 1, 'a', 'a', 'a', 'a')")), '작업내역: 비로그인·내부 함수 못 부름');
  const xd = await call('ws_dw_save', [tk, J({ day: '', parts: ['전기방재'], workers: '홍길동, 김철수', floor: '3F', content: ' 복도 조명 안정기 교체 ', mats: [{ n: '안정기 32W', q: '2', u: '개' }, { n: '', q: '1', u: '' }], note: '비고', before: [{ file: XP('a1') }], after: [{ file: XP('a2') }, { file: XP('a3') }] })]);
  ok(xd.ok && /^WS-WD-\d{8}-001$/.test(xd.item.id) && xd.item.content === '복도 조명 안정기 교체' && xd.item.mats.length === 1 && xd.item.before.length === 1 && xd.item.after.length === 2 && xd.item.floor === '3F', '주간작업: 저장 (글 다듬기 · 빈 자재 줄 뺌 · 사진 전1·후2) ' + JSON.stringify(xd).slice(0, 200));
  ok((await call('ws_dw_save', [tk, J({ parts: [], content: 'x' })])).ok === false && (await call('ws_dw_save', [tk, J({ parts: ['전기방재'], content: '' })])).ok === false && (await call('ws_dw_save', [tk, J({ day: '2099-01-01', parts: ['전기방재'], content: 'x' })])).ok === false, '주간작업: 파트·작업내용 필수 · 먼 미래 날짜 거부');
  ok((await call('ws_dw_save', [tk, J({ parts: ['기계건축'], content: 'x', before: [1, 2, 3, 4, 5].map(i => ({ file: XP('b' + i) })) })])).ok === false, '주간작업: 사진 5장 → 거부');
  ok(/파일 정보/.test(await callErr('ws_dw_save', [tk, J({ parts: ['기계건축'], content: 'x', after: [{ file: { url: 'https://evil/x.jpg', path: 'dw_photo/2026-11/a.jpg' } }] })])), '주간작업: 버킷 밖 사진 주소 → 거부');
  const xf0 = await xnf();
  const xd2 = await call('ws_dw_save', [tk, J({ id: xd.item.id, day: xd.item.day, parts: ['전기방재', '기계건축'], content: '복도 조명 안정기 교체(수정)', floor: '99F', before: [{ id: xd.item.before[0].id }, { file: XP('a4') }], after: [{ id: xd.item.after[1].id }, { id: '00000000-0000-0000-0000-000000000000' }] })]);
  ok(xd2.ok && xd2.item.id === xd.item.id && xd2.item.floor === '' && xd2.item.before.length === 2 && xd2.item.after.length === 1 && xd2.item.after[0].id === xd.item.after[1].id && await xnf() === xf0 + 1 &&
    (await one('select count(*)::int n from dw_day')).n === 1, '주간작업: 고치기 = 같은 번호 · 있던 사진 유지 · 새 사진 한 번만 파일로 · 남의 파일 번호는 무시 · 없는 층은 비움');
  const xlg = (await call('ws_log_get', [tk, ''])).tbm;
  ok(xlg['전기방재'][0] === '복도 조명 안정기 교체(수정)' && xlg['기계건축'][0] === '복도 조명 안정기 교체(수정)', '일지 연동: 주간작업 → 두 파트 금일작업 (고친 글로)');
  ok(xlg['전기방재'].length === 1 && !xlg['전기방재'].includes('1층 등 교체'), '일지 연동: 금일작업에는 주간작업만 (TBM 표 글은 안 들어옴)');
  const xd3 = await call('ws_dw_save', [tk, J({ parts: ['전기방재'], content: '복도 조명 안정기 교체(수정)', floor: '' })]);
  ok(xd3.ok && (await call('ws_log_get', [tk, ''])).tbm['전기방재'].filter(x => x === '복도 조명 안정기 교체(수정)').length === 1, '일지 연동: 같은 글은 한 줄만');
  ok((await call('ws_dw_delete', [tk, xd3.item.id])).ok && (await call('ws_dw_delete', [tk, xd3.item.id])).ok === false && (await call('ws_dw_list', ['emp', '', '', ''])).list.length === 1, '주간작업: 지움(숨김) · 또 지우면 안내 · 직원도 목록 봄');
  ok((await call('ws_dw_delete', [tk, xd.item.id])).ok && !(await call('ws_log_get', [tk, ''])).tbm['전기방재'].includes('복도 조명 안정기 교체(수정)'), '일지 연동: 삭제하면 금일작업에서도 빠짐');
  await call('ws_dw_save', [tk, J({ parts: ['전기방재'], workers: '박', floor: '2F', content: '배관 점검' })]);
  ok((await call('ws_dw_list', [tk, '박', '', ''])).list.length === 1 && (await call('ws_dw_list', [tk, '배관', '', ''])).list.length === 1 && (await call('ws_dw_list', [tk, '2f', '', ''])).list.length === 1 && (await call('ws_dw_list', [tk, 'zzz', '', ''])).list.length === 0, '주간작업: 작업자·내용·위치로 검색');
  // 03_docs.sql 을 나중에 다시 실행해도 주간작업 → 종합업무일지 연동이 풀리지 않아야 함
  await db.exec(SQL('03_docs.sql'));
  ok((await call('ws_log_get', [tk, ''])).tbm['전기방재'][0] === '2F 배관 점검', '일지 연동: 03_docs.sql 재실행 뒤에도 주간작업 그대로 들어옴');
  const xn = await call('ws_dn_save', [tk, J({ day: '', co: ' OO인테리어 ', floor: '3F', content: '매장 천장 방염 도장', note: '기타', photos: [{ file: XP('n1') }, { file: XP('n2') }, { file: XP('n3') }], fire: [{ file: XP('f1') }], pledge: [] })]);
  ok(xn.ok && /^WS-WN-\d{8}-001$/.test(xn.item.id) && xn.item.co === 'OO인테리어' && xn.item.photos.length === 3 && xn.item.fire.length === 1 && xn.item.pledge.length === 0, '야간작업: 저장 (현장 3 · 방염서류 1 · 각서 없음)');
  ok((await call('ws_dn_save', [tk, J({ co: '', content: 'x' })])).ok === false && (await call('ws_dn_save', [tk, J({ co: 'a', content: '' })])).ok === false, '야간작업: 업체명·작업내용 필수');
  const xn2 = await call('ws_dn_save', [tk, J({ id: xn.item.id, day: xn.item.day, co: 'OO인테리어', floor: '3F', content: '매장 천장 방염 도장', pledge: [{ file: XP('p1') }], fire: [{ id: xn.item.fire[0].id }, { file: XP('f2') }], photos: [{ id: xn.item.photos[1].id }] })]);
  ok(xn2.ok && xn2.item.fire.length === 2 && xn2.item.pledge.length === 1 && xn2.item.photos.length === 1 && xn2.item.photos[0].id === xn.item.photos[1].id && (await one('select count(*)::int n from dw_night')).n === 1, '야간작업: 고치기 (사진 칸마다 빼고 더함)');
  const xbase = { id: xn.item.id, day: xn.item.day, co: 'OO인테리어', floor: '3F', content: '매장 천장 방염 도장' };
  const xr1 = await call('ws_dn_save', [tk, J(Object.assign({}, xbase, { rest: [{ name: '스시 OO', pics: [{ file: XP('g1') }, { file: XP('k1') }, { file: XP('e1') }] }, { name: '한식당', pics: [{ file: XP('g2') }, { file: XP('k2') }] }] }))]);
  ok(xr1.ok && xr1.item.rest.length === 2 && xr1.item.rest[0].name === '스시 OO' && xr1.item.rest[0].pics.length === 3 && xr1.item.rest[1].pics.length === 2 && xr1.item.photos.length === 1, '야간 식당가 점검: 매장 2곳 저장 (3장 · 2장) · 다른 사진 칸은 그대로');
  const xr2 = await call('ws_dn_save', [tk, J(Object.assign({}, xbase, { rest: [{ name: '스시 OO', pics: [{ id: xr1.item.rest[0].pics[1].id }, { id: xr1.item.rest[0].pics[0].id }] }] }))]);
  ok(xr2.ok && xr2.item.rest.length === 1 && xr2.item.rest[0].pics[0].id === xr1.item.rest[0].pics[1].id && (await call('ws_dn_save', [tk, J(xbase)])).item.rest.length === 1, '야간 식당가 점검: 고치기 (매장 빼기 · 있던 사진 번호 유지) · rest 안 보내면 그대로');
  ok(/매장명/.test((await call('ws_dn_save', [tk, J(Object.assign({}, xbase, { rest: [{ name: ' ', pics: [{ file: XP('a') }, { file: XP('b') }] }] }))])).error) &&
    /2~10장/.test((await call('ws_dn_save', [tk, J(Object.assign({}, xbase, { rest: [{ name: 'x', pics: [{ file: XP('a') }] }] }))])).error) &&
    /2~10장/.test((await call('ws_dn_save', [tk, J(Object.assign({}, xbase, { rest: [{ name: 'x', pics: Array.from({ length: 11 }, (_, i) => ({ file: XP('z' + i) })) }] }))])).error), '야간 식당가 점검: 매장명 필수 · 사진 2~10장');
  ok((await call('ws_dn_list', [tk, '인테리어', '', ''])).list.length === 1 && (await call('ws_dn_list', [tk, '3f', '', ''])).list.length === 1 && (await call('ws_dn_list', [tk, '방염', '', ''])).list.length === 1 && (await call('ws_dn_list', [tk, 'zzz', '', ''])).list.length === 0, '야간작업: 층·업체·작업내용 검색');
  ok((await call('ws_admin_set_menu', [tk, ['docs.work']])).ok && /사용 중지/.test(await callErr('ws_dw_list', ['emp', '', '', ''])) && /사용 중지/.test(await callErr('ws_dn_list', ['emp', '', '', ''])) && (await call('ws_dw_list', [tk, '', '', ''])).ok, '작업내역: 메뉴를 끄면 직원은 막히고 소장은 열림');
  await call('ws_admin_set_menu', [tk, []]);
  ok((await call('ws_dn_delete', [tk, xn.item.id])).ok && (await call('ws_dn_list', [tk, '', '', ''])).list.length === 0 && (await call('ws_dn_delete', [tk, xn.item.id])).ok === false, '야간작업: 지움 (숨김) · 또 지우면 안내');
  // 야간 식당가 점검 탭 (결정 358): 일자 · 사진 1~30장 · 기타사항
  const xw = await call('ws_dr_save', [tk, J({ day: '', note: '3층 경보기 점검등 꺼짐', pics: [{ file: XP('w1') }, { file: XP('w2') }, { file: XP('w3') }] })]);
  ok(xw.ok && /^WS-WR-\d{8}-001$/.test(xw.item.id) && xw.item.pics.length === 3 && xw.item.note === '3층 경보기 점검등 꺼짐', '식당가 점검: 저장 (사진 3장 · 기타사항)');
  const xw2 = await call('ws_dr_save', [tk, J({ id: xw.item.id, day: xw.item.day, note: '', pics: [{ id: xw.item.pics[2].id }, { file: XP('w4') }] })]);
  ok(xw2.ok && xw2.item.id === xw.item.id && xw2.item.pics.length === 2 && xw2.item.pics[0].id === xw.item.pics[2].id && (await one('select count(*)::int n from dw_rest')).n === 1, '식당가 점검: 고치기 (있던 사진 번호 유지 · 새 사진 더함)');
  ok(/한 장 이상/.test((await call('ws_dr_save', [tk, J({ pics: [] })])).error) && /30장/.test((await call('ws_dr_save', [tk, J({ pics: Array.from({ length: 31 }, (_, i) => ({ file: XP('y' + i) })) })])).error) &&
    (await call('ws_dr_save', [tk, J({ pics: Array.from({ length: 30 }, (_, i) => ({ file: XP('v' + i) })) })])).item.pics.length === 30, '식당가 점검: 사진 1~30장');
  ok((await call('ws_dr_list', [tk, '', '', ''])).list.length === 2 && (await call('ws_dr_list', [tk, '경보기', '', ''])).list.length === 0 && (await call('ws_dr_list', ['emp', '', '', ''])).ok, '식당가 점검: 목록 · 기타사항 검색 · 직원도 봄');
  ok((await call('ws_dr_list', [tk, '', '', ''])).list[1].id === xw.item.id, '작업내역: 같은 날짜는 나중에 작성한 것이 위');
  ok((await call('ws_dr_delete', [tk, xw.item.id])).ok && (await call('ws_dr_list', [tk, '', '', ''])).list.length === 1 && (await call('ws_dr_delete', [tk, xw.item.id])).ok === false, '식당가 점검: 지움 (숨김) · 또 지우면 안내');
  // 결정 402: 작업위치 여러 층 · 5층 냉동창고 판넬
  const xmf = await call('ws_dw_save', [tk, J({ parts: ['전기방재'], content: '여러 층', floor: '4F, 99F, 3F' })]);
  ok(xmf.item.floor === '3F, 4F' && (await call('ws_dn_save', [tk, J({ co: 'a', content: 'b', floor: '5F,B1' })])).item.floor === 'B1, 5F', '작업위치 여러 층: 목록에 있는 층만 · 층 순서 (주간·야간)');
  const xc = await call('ws_dr_save', [tk, J({ pics: [], cold: [{ file: XP('c1') }] })]);
  const xc2 = await call('ws_dr_save', [tk, J({ id: xc.item.id, day: xc.item.day, pics: [{ file: XP('c2') }] })]);
  ok(xc.ok && xc.item.cold.length === 1 && xc.item.pics.length === 0 && xc2.item.cold.length === 1 && xc2.item.pics.length === 1 && /30장/.test((await call('ws_dr_save', [tk, J({ pics: [], cold: Array.from({ length: 31 }, (_, i) => ({ file: XP('q' + i) })) })])).error), '냉동창고 판넬: 판넬만 저장 · 안 보내면 그대로 · 30장까지');
  await call('ws_dr_delete', [tk, xc.item.id]);
  // ══ 계량기 검침 (29_meter.sql, 결정 414) ══
  {
    await db.exec(SQL('29_meter.sql')); await db.exec(SQL('29_meter.sql'));
    const MP = (n, e) => { const p = 'dw_photo/' + ym + '/' + n + '.' + e; return { url: PUB + p, path: p }; };
    const now = (await one("select to_char(ws_work_day(), 'YYYY-MM') m")).m, prevYm = (await one("select to_char(ws_work_day() - interval '1 month', 'YYYY-MM') m")).m;
    const st = (k, name, v, more) => Object.assign({ k, name, meters: [{ k: k + 'm', t: '냉수', prev: '10', v, photo: null }] }, more);
    ok(/permission denied/.test(await asErr('anon', "select ws_mt_get('x','elec','2026-01')")) && /permission denied/.test(await asErr('authenticated', "select ws_mt_base_('elec','2026-01')")) && /permission denied/.test(await asErr('authenticated', "select ws_mt_avg3_('water','2026-01')")), '검침: 비로그인·내부 함수 못 부름');
    const w1 = await call('ws_mt_save', [tk, J({ kind: 'water', ym: prevYm, stores: [st('a', 'A매장', '1,234', { signer: '김', sign: { file: MP('s1', 'png') } }), st('b', 'B매장', '50')] })]);
    const by = (r, k) => r.stores.find(s => s.k === k);
    ok(w1.ok && w1.stores.length === 34 && w1.stores[0].name === '직원식당' && w1.stores[31].name === '키이로' && w1.stores[0].meters.map(m => m.t).join() === '냉수,온수,환수' && by(w1, 'a').meters[0].v === '1234' && by(w1, 'a').sign.src.endsWith('s1.png'), '검침: 수도 첫 달 = 매장 32곳 · 저장 · 서명');
    const w2 = await call('ws_mt_get', [tk, 'water', now]);
    ok(w2.ok && !w2.saved && by(w2, 'a').meters[0].prev === '1234' && by(w2, 'a').meters[0].v === '' && by(w2, 'a').sign === null && by(w2, 'a').meters[0].t === '냉수' && w2.stores.length === 34 && Number(w2.avg3.am) === 1224 && Number(w2.avg3.bm) === 40, '검침: 새 달 = 직전 달 매장 · 전월 = 직전 금월 · 서명 비움 · 직전 3개월 평균 사용량 계산');
    const w3 = await call('ws_mt_save', [tk, J({ kind: 'water', ym: now, stores: [{ k: 'b', name: 'B매장', floor: '2F', meters: [{ k: 'bm', t: '냉수', prev: '10', v: '60', broken: true, photo: null }] }] })]);
    const w4 = await call('ws_mt_save', [tk, J({ kind: 'water', ym: now, stores: [st('c', 'C매장', '1', { floor: '6F' })], removed: ['a'], order: ['c', 'b'] })]);
    ok(w3.stores.length === 34 && by(w3, 'a').name === 'A매장' && by(w3, 'b').floor === '2F' && by(w3, 'b').meters[0].broken === true && !by(w4, 'a') && by(w4, 'c') && by(w4, 'c').floor === '6F' && by(w4, 'b').meters[0].v === '60' && w4.stores.length === 34 && w4.stores[0].k === 'c' && w4.stores[1].k === 'b', '검침: 고친 매장만 보내도 합쳐짐 · 층·고장 저장 · 순서 변경 · 지운 매장 빠짐');
    ok(/숫자만/.test(await callErr('ws_mt_save', [tk, J({ kind: 'water', ym: now, stores: [st('d', 'D', 'abc')] })])) && /매장명/.test(await callErr('ws_mt_save', [tk, J({ kind: 'water', ym: now, stores: [st('d', ' ', '1')] })])) && (await call('ws_mt_save', [tk, J({ kind: 'water', ym: '2099-01', stores: [] })])).ok === false, '검침: 숫자 아님·매장명 없음·미래 달 거부');
    const e0 = await call('ws_mt_save', [tk, J({ kind: 'elec', ym: prevYm, stores: [{ k: 'e', name: 'E', floor: 'B1F', note: '2번 분전반', meters: [{ k: 'em', t: '비상', mul: '40', prev: '100', v: '120', photo: null }] }] })]);
    const eNext = await call('ws_mt_get', [tk, 'elec', now]);
    ok(e0.ok && eNext.ok && !eNext.saved && eNext.stores[0].note === '2번 분전반' && eNext.stores[0].meters[0].mul === '40' && eNext.stores[0].meters[0].prev === '120' && eNext.stores[0].meters[0].v === '' && Number(eNext.avg3.em) === 800, '검침: 전기 새 달에도 전월·배율·특이사항 이월 · 배율 반영 3개월 평균');
    const e1 = await call('ws_mt_save', [tk, J({ kind: 'elec', ym: now, stores: [{ k: 'e', name: 'E', sign: { file: MP('s2', 'png') }, meters: [{ k: 'em', t: '비상', prev: '120', v: '7', photo: { file: MP('p1', 'jpg') } }] }] })]);
    const e2 = await call('ws_mt_save', [tk, J({ kind: 'elec', ym: now, stores: [{ k: 'e', name: 'E', meters: e1.stores[0].meters }] })]);
    ok(e1.stores[0].meters[0].t === '비상' && e1.stores[0].meters[0].prev === '120' && e1.stores[0].sign === null && e2.stores[0].meters[0].photo.id === e1.stores[0].meters[0].photo.id && e2.stores[0].meters[0].photo.src.endsWith('p1.jpg'), '검침: 전기 이름·전월·사진 유지 · 전기는 서명 안 받음');
    ok((await call('ws_admin_set_menu', [tk, ['inspect.meter']])).ok && /사용 중지/.test(await callErr('ws_mt_get', ['emp', 'elec', now])), '검침: 메뉴를 끄면 직원은 서버에서도 막힘');
    await call('ws_admin_set_menu', [tk, []]);
    await db.query("update meter_reads set stores = '[{\"k\":\"z\",\"name\":\"옛\",\"meters\":[]}]'::jsonb where kind = 'water' and ym = $1", [now]);
    await db.exec(SQL('29_meter.sql')); await db.exec(SQL('29_meter.sql'));
    const w5 = await call('ws_mt_get', [tk, 'water', now]);
    ok(w5.stores.length === 33 && w5.stores[32].name === '옛', '검침: 먼저 저장한 달에는 32곳을 한 번만 앞에 붙임');
  }
  // ══ 하자점검 (27_defect.sql, 결정 266) ══
  await db.exec(SQL('27_defect.sql')); await db.exec(SQL('27_defect.sql'));
  const HP = n => { const p = 'dw_photo/' + ym + '/' + n + '.jpg'; return { url: PUB + p, path: p }; }, HS = n => { const p = 'dw_photo/' + ym + '/' + n + '.png'; return { url: PUB + p, path: p }; };
  ok(/permission denied/.test(await asErr('anon', "select ws_hj_list('x','','','')")) && /permission denied/.test(await asErr('authenticated', 'select ws_hj_out(null)')), '하자점검: 비로그인·내부 함수 못 부름');
  const hj = await call('ws_hj_save', [tk, J({ day: '', items: [{ n: ' B1 기계실 ', t: ' 천장 누수 ', photo: { file: HP('h1') } }, { n: 'B1 기계실 2', t: '', photo: null }, { n: '', t: '', photo: null }, { n: 'B1 기계실 3', t: '바닥 균열', photo: null }], signSite: { file: HS('s1') } })]);
  ok(hj.ok && /^WS-HJ-\d{8}-001$/.test(hj.item.id) && hj.item.items.length === 3 && hj.item.items[0].n === 'B1 기계실' && hj.item.items[0].t === '천장 누수' && hj.item.items[0].photo.src.endsWith('h1.jpg') && hj.item.items[1].photo === null && hj.item.signSite.src.endsWith('s1.png') && hj.item.signFm === null, '하자점검: 저장 (빈 칸 뺌 · 사진 1 · 서명 1)');
  ok((await one("select (due_day - work_day) d from dw_defect")).d === 10 && hj.item.due === (await one("select (work_day + 10)::text d from dw_defect")).d, '하자점검: 처리 기한 = 작성일 + 10일 (서버 계산)');
  ok((await call('ws_hj_save', [tk, J({ items: [{ n: 'a', t: '' }] })])).ok === false && (await call('ws_hj_save', [tk, J({ items: [] })])).ok === false && (await call('ws_hj_save', [tk, J({ day: '2099-01-01', items: [{ n: 'a', t: 'x' }] })])).ok === false, '하자점검: 하자내용·일자 검사');
  ok((await call('ws_hj_save', [tk, J({ items: Array.from({ length: 41 }, () => ({ n: 'a', t: 'x' })) })])).ok === false, '하자점검: 41칸 → 거부');
  ok(/파일 정보/.test(await callErr('ws_hj_save', [tk, J({ items: [{ n: 'a', t: 'x', photo: { file: { url: 'https://evil/x.jpg', path: 'dw_photo/2026-11/a.jpg' } } }] })])), '하자점검: 버킷 밖 사진 주소 → 거부');
  const hf0 = await xnf();
  const hj2 = await call('ws_hj_save', [tk, J({ id: hj.item.id, day: hj.item.day, items: [{ n: 'B1 기계실', t: '천장 누수(수정)', photo: { id: hj.item.items[0].photo.id } }, { n: '2F', t: '도어 틀어짐', photo: { id: '00000000-0000-0000-0000-000000000000' } }], signFm: { file: HS('s2') } })]);
  ok(hj2.ok && hj2.item.id === hj.item.id && hj2.item.items.length === 2 && hj2.item.items[0].photo.id === hj.item.items[0].photo.id && hj2.item.items[1].photo === null && hj2.item.signSite.id === hj.item.signSite.id && hj2.item.signFm.src.endsWith('s2.png') && await xnf() === hf0 + 1 && (await one('select count(*)::int n from dw_defect')).n === 1, '하자점검: 고치기 = 같은 번호 · 있던 사진·서명 유지 · 남의 파일 번호는 무시 · 서명 안 보내면 그대로');
  const hj3 = await call('ws_hj_save', [tk, J({ id: hj.item.id, day: hj.item.day, items: [{ n: 'a', t: 'x' }], signSite: null })]);
  ok(hj3.ok && hj3.item.signSite === null && hj3.item.signFm.id === hj2.item.signFm.id, '하자점검: 서명을 null 로 보내면 지움');
  ok((await call('ws_hj_list', ['emp', '', '', ''])).list.length === 1 && (await call('ws_hj_list', [tk, 'zzz', '', ''])).list.length === 0 && (await call('ws_hj_list', [tk, 'x', '', ''])).list.length === 1, '하자점검: 직원도 목록 봄 · 글자 검색');
  ok((await call('ws_admin_set_menu', [tk, ['inspect.defect']])).ok && /사용 중지/.test(await callErr('ws_hj_list', ['emp', '', '', ''])) && (await call('ws_hj_list', [tk, '', '', ''])).ok, '하자점검: 메뉴를 끄면 직원은 막히고 소장은 열림');
  await call('ws_admin_set_menu', [tk, []]);
  ok((await call('ws_hj_delete', [tk, hj.item.id])).ok && (await call('ws_hj_list', [tk, '', '', ''])).list.length === 0 && (await call('ws_hj_delete', [tk, hj.item.id])).ok === false, '하자점검: 지움 (숨김) · 또 지우면 안내');
  // 여러 직원 합치기 (결정 340 · 2순위 10번): 같은 날 + 정확히 같은 매장명만 합침 · 지운 칸 되살아남 방지
  await db.exec(SQL('35_defect_merge.sql')); await db.exec(SQL('35_defect_merge.sql'));
  ok(true, '35_defect_merge.sql 두 번 실행해도 오류 없음');
  const mA = await call('ws_hj_save', [tk, J({ items: [{ k: 'a1', n: '국밥집', t: '문 틀어짐' }, { k: 'a2', n: '국밥집 2', t: '타일 깨짐' }] })]);
  const mB = await call('ws_hj_save', [tk, J({ day: mA.item.day, items: [{ k: 'b1', n: '국밥집', t: '조명 고장' }] })]);
  ok(mA.ok && mB.ok && mB.item.id === mA.item.id && mB.item.items.map(x => x.k + ':' + x.n).join('|') === 'a1:국밥집|a2:국밥집 2|b1:국밥집', '하자점검 합치기: 다른 직원이 id 없이 저장해도 같은 날·정확히 같은 매장 점검서에 칸이 붙음');
  const mC = await call('ws_hj_save', [tk, J({ id: mA.item.id, day: mA.item.day, removed: ['a2'], items: [{ k: 'a1', n: '국밥집', t: '문 틀어짐(수정)' }] })]);
  ok(mC.ok && mC.item.items.map(x => x.k + ':' + x.t).join('|') === 'a1:문 틀어짐(수정)|b1:조명 고장', '하자점검 합치기: 내가 고친 칸은 바뀌고 · 지운 칸만 빠지고 · 남의 칸(b1)은 그대로');
  const mRevive = await call('ws_hj_save', [tk, J({ id: mA.item.id, day: mA.item.day, items: [{ k: 'a2', n: '국밥집 2', t: '타일 깨짐' }, { k: 'b2', n: '국밥집', t: '새 하자' }] })]);
  ok(mRevive.ok && mRevive.item.items.map(x => x.k).join('|') === 'a1|b1|b2', '하자점검 합치기: 남이 지운 칸(a2)은 옛 목록으로 다시 저장해도 되살아나지 않음');
  const mB1 = await call('ws_hj_save', [tk, J({ day: mA.item.day, items: [{ k: 'f1', n: 'B1', t: '누수' }] })]);
  const mB2 = await call('ws_hj_save', [tk, J({ day: mA.item.day, items: [{ k: 'f2', n: 'B2', t: '균열' }] })]);
  ok(mB1.ok && mB2.ok && mB1.item.id !== mB2.item.id, '하자점검 합치기: 끝 숫자만 다른 B1과 B2는 합치지 않고 따로 저장');
  const mD = await call('ws_hj_save', [tk, J({ day: mA.item.day, items: [{ k: 'c1', n: '냉면집', t: 'x' }] })]);
  ok(mD.ok && mD.item.id !== mA.item.id && (await call('ws_hj_save', [tk, J({ items: Array.from({ length: 39 }, (_, j) => ({ k: 'z' + j, n: '국밥집', t: 'x' })) })])).ok === false, '하자점검 합치기: 다른 매장은 따로 · 합쳐서 40칸 넘으면 거부');
  await call('ws_hj_delete', [tk, mA.item.id]); await call('ws_hj_delete', [tk, mB1.item.id]); await call('ws_hj_delete', [tk, mB2.item.id]); await call('ws_hj_delete', [tk, mD.item.id]);
  // ══ POPUP 배치기간 (30_fe_popup.sql, 결정 418) ══
  await db.exec(SQL('30_fe_popup.sql')); await db.exec(SQL('30_fe_popup.sql'));
  const day = n => new Date(Date.now() + 9 * 3600000 + n * 86400000).toISOString().slice(0, 10);
  const padd = d => call('ws_fe_popup_add', [tk, J(Object.assign({ store: '시험팝업', count: 2 }, d))]);
  ok(/배치기간/.test((await padd({})).error) && /빠릅니다/.test((await padd({ from: day(5), to: day(1) })).error) && /지났습니다/.test((await padd({ from: day(-9), to: day(-1) })).error) && /날짜/.test((await padd({ from: day(0), to: '2099-02-30' })).error), 'POPUP 추가: 기간 없음·거꾸로·지난 날·없는 날짜 거절');
  let pl = await padd({ from: day(0), to: day(0) });
  const pm = () => pl.items.filter(x => x.store === '시험팝업');
  ok(pl.ok && pl.added.length === 2 && pm().every(x => x.floor === 'POPUP' && x.from === day(0) && x.to === day(0)), 'POPUP 추가: 기간과 함께 등록 (종료일 당일은 남음)');
  pl = await call('ws_fe_add', [tk, J({ floor: 'POPUP', store: '시험팝업', count: 1 })]);
  ok(pm().length === 3 && pm().every(x => x.to === day(0)), '+1대: 매장 기간을 이어받음');
  pl = await call('ws_fe_period', [tk, '시험팝업', day(0), day(3)]);
  ok(pl.ok && pm().every(x => x.to === day(3)) && !(await call('ws_fe_period', [tk, '없는매장', day(0), day(3)])).ok, '기간 고치기 · 없는 매장 거절');
  const pqr = pm()[0].token;
  ok((await call('ws_check_init', [pqr])).ok, '기간 안의 QR은 점검 화면');
  await db.exec('reset role'); await db.query("update fire_ext set place_to = $1 where store_name = '시험팝업'", [day(-1)]);
  const ex1 = await call('ws_check_init', [pqr]);
  pl = await call('ws_fe_list', [tk]);
  const ex2 = await call('ws_check_init', [pqr]);
  ok(ex1.expired && ex2.expired && /배치기간이 지난 소화기/.test(ex2.error) && !pm().length, '기간 지남: QR은 만료 안내(삭제 처리 전·후), 목록에서 빠짐');
  ok(!(await call('ws_fe_status', [tk, ''])).items.some(x => x.store === '시험팝업') && /permission denied/.test(await asErr('authenticated', 'select ws_fe_expire_()')), '현황에서도 빠짐 · 삭제 도우미는 직접 못 부름');
  // ══ 공용 계정 표 직접 접근 및 저장소 수정·삭제 차단 (33_lock_direct_tables.sql) ══
  await db.exec(SQL('33_lock_direct_tables.sql')); await db.exec(SQL('33_lock_direct_tables.sql'));
  ok(true, '33_lock_direct_tables.sql 두 번 실행해도 오류 없음');
  ok(/permission denied/.test(await asErr('authenticated', "update staff set role = '소장' where staff_id = 'S003'")), '로그인 기기: staff 직접 수정 막힘');
  ok(/permission denied/.test(await asErr('authenticated', 'select staff_id, name from staff')), '로그인 기기: staff 직접 읽기도 막힘');
  ok(/permission denied/.test(await asErr('authenticated', "delete from change_log where id = 1")), '로그인 기기: change_log 직접 삭제 막힘');
  ok(/permission denied/.test(await asErr('authenticated', "insert into settings (key, value) values ('hack', '1')")), '로그인 기기: settings 직접 입력 막힘');
  ok(/permission denied/.test(await asErr('authenticated', 'select * from signs')), '로그인 기기: signs 직접 읽기 막힘');
  const lockTables = ['files','settings','staff','change_log','signs','next_work','tbm','risk_list','daily_log','roster','roster_changes','default_holidays','fire_ext','fire_checks','eh_stores','eh_devices','cs_sites','cs_items','cs_checks'];
  const openTables = [];
  for (const t of lockTables) if (!/permission denied/.test(await asErr('authenticated', 'select 1 from public.' + t + ' limit 1'))) openTables.push(t);
  ok(!openTables.length, '로그인 기기: 19개 표 전체 직접 접근 차단 ' + openTables.join(','));
  // 저장소 ws-files: 올리기(insert)는 유지, 보기·고치기·지우기 차단
  ok(!(await asErr('authenticated', "insert into storage.objects (bucket_id, name) values ('ws-files', 'sign/lock_test.png')")), '저장소 ws-files: 로그인 올리기는 그대로 가능');
  await as('authenticated', "update storage.objects set name = 'sign/hacked.png' where bucket_id = 'ws-files' and name = 'sign/lock_test.png'");
  await as('authenticated', "delete from storage.objects where bucket_id = 'ws-files' and name = 'sign/lock_test.png'");
  const stSeen = await as('authenticated', "select name from storage.objects where bucket_id = 'ws-files' and name = 'sign/lock_test.png'");
  const stReal = await one("select name from storage.objects where bucket_id = 'ws-files' and name = 'sign/lock_test.png'");
  ok(stSeen.length === 0 && stReal && stReal.name === 'sign/lock_test.png', '저장소 ws-files: 로그인 보기·고치기·지우기 모두 막힘');
  // 표 직접 접근을 막아도 기존 앱 RPC는 정상 동작
  ok((await call('ws_bootstrap', [tk])).ok, '표 직접 접근 차단 후에도 ws_bootstrap(RPC) 정상 동작');
  // ══ 1순위 점검 개선 (34_p1_security_locks.sql) ══
  await db.exec(SQL('23_fire_equip.sql'));
  await db.exec(SQL('24_offline.sql'));
  await db.exec(SQL('34_p1_security_locks.sql')); await db.exec(SQL('34_p1_security_locks.sql'));
  ok(true, '34_p1_security_locks.sql 두 번 실행해도 오류 없음');

  // 1) CAD 통로 반복 실패 시 잠금 단계 올림 (5분 → 15분 → 60분) + 전체 잠금('all') 공유
  await q("delete from ws_pin_guard where key in ('cadpc', 'all')");
  let cadErr = '';
  for (let i = 0; i < 5; i++) cadErr = (await as('service_role', "select ws_cad_pc_check('9999') r").then(r => r[0].r)).error;
  const cg1 = await one("select locks, extract(epoch from lock_until - now())::int s from ws_pin_guard where key = 'cadpc'");
  ok(/5분 동안 막았/.test(cadErr) && cg1.locks === 1 && cg1.s > 290 && cg1.s <= 300, 'CAD PIN 1차 잠금: 5분 (' + cg1.s + '초)');
  await q("update ws_pin_guard set lock_until = now() - interval '1 second' where key = 'cadpc'");
  for (let i = 0; i < 5; i++) cadErr = (await as('service_role', "select ws_cad_pc_check('9999') r").then(r => r[0].r)).error;
  const cg2 = await one("select locks, extract(epoch from lock_until - now())::int s from ws_pin_guard where key = 'cadpc'");
  ok(/15분 동안 막았/.test(cadErr) && cg2.locks === 2 && cg2.s > 890 && cg2.s <= 900, 'CAD PIN 2차 잠금: 15분으로 늘어남 (' + cg2.s + '초)');
  await q("update ws_pin_guard set lock_until = now() - interval '1 second' where key = 'cadpc'");
  for (let i = 0; i < 5; i++) cadErr = (await as('service_role', "select ws_cad_pc_check('9999') r").then(r => r[0].r)).error;
  const cg3 = await one("select locks, extract(epoch from lock_until - now())::int s from ws_pin_guard where key = 'cadpc'");
  ok(/60분 동안 막았/.test(cadErr) && cg3.locks === 3 && cg3.s > 3590 && cg3.s <= 3600, 'CAD PIN 3차 잠금: 60분으로 늘어남 (' + cg3.s + '초)');
  // 전체 잠금('all'): 30회 누적 시 CAD·웹 로그인 모두 차단
  await q("delete from ws_pin_guard where key in ('cadpc', 'all')");
  for (let b = 0; b < 6; b++) {
    for (let i = 0; i < 5; i++) await as('service_role', "select ws_cad_pc_check('9999') r");
    await q("update ws_pin_guard set lock_until = now() - interval '1 second' where key = 'cadpc'");
  }
  const cadAllErr = (await as('service_role', "select ws_cad_pc_check('1234') r").then(r => r[0].r)).error;
  const webUnaffected = (await as('authenticated', "select ws_login('1234', 'devAllCheck', null, null, 'S001') r").then(r => r[0].r)).ok;
  ok(/모든 로그인/.test(cadAllErr) && webUnaffected === true, 'CAD PIN 30회 실패 → CAD 전체 잠금(all) 발동, 웹 계정별 로그인은 영향 없음');
  await q("delete from ws_pin_guard where key in ('cadpc', 'all')");

  // 2) 근무표 빈 달 첫 업로드: 일반 직원이 자기를 총무로 적어도 거절, 직전 달 총무·소장은 허용
  const selfBoss = J([{ sec: '관리', role: '총무', name: '이영희', days: [] }]);
  const emptyDeny = await call('ws_att_put', ['emp', '2099-03', selfBoss, null]);
  ok(emptyDeny.ok === false && /소장·부소장·총무만/.test(emptyDeny.error), '근무표 첫 업로드: 일반 직원이 빈 달에 자기를 총무로 적어도 거절');
  const emptyBoss = await call('ws_att_put', [tk, '2099-03', selfBoss, null]);
  ok(emptyBoss.ok === true, '근무표 첫 업로드: 소장은 빈 달 올리기 허용');
  const prevChongmuOk = await call('ws_att_put', ['emp', '2099-04', J([{ sec: '관리', role: '총무', name: '이영희', days: [] }]), null]);
  ok(prevChongmuOk.ok === true, '근무표 첫 업로드: 직전 달(2099-03) 총무는 다음 달(2099-04) 첫 업로드 허용');
  const skipMonthDeny = await call('ws_att_put', ['emp', '2099-06', selfBoss, null]);
  ok(skipMonthDeny.ok === false, '근무표 첫 업로드: 직전 달(2099-05)이 비어 있으면 이전 총무라도 거절');

  // 5) 소화기 점검 동시 제출 번호 충돌 방지: 일자별 공통 잠금(ws_fc_seq_) 획득 + 서로 다른 소화기 연번 부여
  const REAL_PUB = 'https://kjhsduhufwaihhlfdipf.supabase.co/storage/v1/object/public/ws-files/';
  const fcAdd = await call('ws_fe_add', [tk, J({ floor: '1F', store: '동시시험', count: 2 })]);
  const fcTwo = fcAdd.items.filter(x => x.store === '동시시험');
  const fcFiles = (qr, tag, base = REAL_PUB) => J({
    photo: { path: 'fire/' + qr + '/' + ym + '/' + tag + 'p.jpg', url: base + 'fire/' + qr + '/' + ym + '/' + tag + 'p.jpg' },
    name: { path: 'fire/' + qr + '/' + ym + '/' + tag + 'n.png', url: base + 'fire/' + qr + '/' + ym + '/' + tag + 'n.png' }
  });
  await db.exec('begin');
  const fcSub1 = await call('ws_check_submit', [fcTwo[0].token, J({ state: '이상없음', text: '이상없음' }), fcFiles(fcTwo[0].token, 'a')]);
  const fcLockCnt = (await one("select count(*)::int n from pg_locks where locktype = 'advisory' and objid = hashtext('ws_fc_seq_' || to_char(now() at time zone 'Asia/Seoul', 'YYYYMMDD'))")).n;
  await db.exec('commit');
  const fcSub2 = await call('ws_check_submit', [fcTwo[1].token, J({ state: '이상없음', text: '이상없음' }), fcFiles(fcTwo[1].token, 'b')]);
  ok(fcSub1.ok && fcSub2.ok && fcSub1.checkId !== fcSub2.checkId && fcLockCnt >= 1, '소화기 점검 제출: 일자 공통 잠금(ws_fc_seq_) 획득 및 서로 다른 번호 부여 (' + fcSub1.checkId + ' / ' + fcSub2.checkId + ')');

  // 8) 2순위 8번: 저장소 ws-files 허용 확장자 외 업로드 차단 (.html · .exe 거절, .jpg · .dxf 허용)
  ok(/row-level security/.test(await asErr('authenticated', "insert into storage.objects (bucket_id, name) values ('ws-files', 'sign/evil.html')")), '저장소 ws-files: .html 업로드는 RLS에서 거절');
  ok(/row-level security/.test(await asErr('authenticated', "insert into storage.objects (bucket_id, name) values ('ws-files', 'sign/evil.exe')")), '저장소 ws-files: .exe 업로드는 RLS에서 거절');
  ok(!(await asErr('authenticated', "insert into storage.objects (bucket_id, name) values ('ws-files', 'cad/2026-12/ok1234.dxf')")), '저장소 ws-files: .dxf 업로드는 허용');

  // 9) 2순위 9번: 사진 주소 앞부분(우리 Supabase 도메인) 검사
  const evilFc = await call('ws_check_submit', [fcTwo[0].token, J({ state: '이상없음', text: '이상없음', overwrite: true }), fcFiles(fcTwo[0].token, 'e', 'https://evil.com/storage/v1/object/public/ws-files/')]);
  const otherProjFc = await call('ws_check_submit', [fcTwo[0].token, J({ state: '이상없음', text: '이상없음', overwrite: true }), fcFiles(fcTwo[0].token, 'o', 'https://otherproj.supabase.co/storage/v1/object/public/ws-files/')]);
  ok(evilFc.ok === false && otherProjFc.ok === false, '사진 주소 앞부분 검사: 외부 도메인·타 Supabase 프로젝트 주소 모두 거절');
  ok(/permission denied/.test(await asErr('authenticated', "select ws_is_storage_url('x','y')")), '도우미 ws_is_storage_url 직접 호출 차단');

  // 10) 점검 10번: 로그인 없는 QR 점검의 입력 시각은 3일 전까지만 인정
  await db.exec(SQL('36_qr_entered_at_3days.sql')); await db.exec(SQL('36_qr_entered_at_3days.sql'));
  const qrAge = async (days, s) => {
    const sent = new Date(Date.now() - days * 864e5).toISOString();
    const r = await call('ws_check_submit', [fcTwo[1].token, J({ state: '이상없음', text: '이상없음', overwrite: true, entered_at: sent }), fcFiles(fcTwo[1].token, s)]);
    const row = await one("select extract(epoch from now() - entered_at) / 86400 d from fire_checks where check_id = '" + r.checkId + "'");
    return r.ok && Number(row.d);
  };
  const near = await qrAge(1, 'n'), far = await qrAge(10, 'f');
  ok(near > 0.9 && far !== false && far < 0.1, 'QR 점검 입력 시각: 1일 전은 그대로, 10일 전은 지금 시각으로 (' + near + ' / ' + far + ')');
  // 38) 올라온 파일만 점검으로 받음 · QR 하루 올리기 60개 · 3자리 번호 겹침
  await db.exec(SQL('38_qr_upload_limit.sql')); await db.exec(SQL('38_qr_upload_limit.sql'));
  const q36 = fcTwo[1].token, f36 = fcFiles(q36, 'z'), over = J({ state: '이상없음', text: '이상없음', overwrite: true });
  ok((await call('ws_check_submit', [q36, over, f36])).ok === false, 'QR 점검: 저장소에 없는 파일 → 거절');
  for (const x of Object.values(JSON.parse(f36))) await db.query("insert into storage.objects (bucket_id, name) values ('ws-files', $1)", [x.path]);
  ok((await call('ws_check_submit', [q36, over, f36])).ok === true, 'QR 점검: 올라온 파일 → 저장');
  const up36 = n => asErr('anon', "insert into storage.objects (bucket_id, name) values ('ws-files', $1)", ['fire/' + q36 + '/' + ym + '/lim' + n + '.jpg']);
  const had36 = (await one("select count(*)::int n from storage.objects where name like 'fire/" + q36 + "/%'")).n;
  for (let i = had36; i < 60; i++) await up36(i);
  ok(/row-level security/.test(await up36(60)), 'QR 올리기: 하루 60개 넘으면 막음');
  ok((await one("select ws_pad0('7', 3, '0') || ',' || ws_pad0('1000', 3, '0') v")).v === '007,1000', '번호 채우기: 1000은 잘리지 않음');
  ok((await one("select count(*)::int n from pg_proc where proname like 'ws\\_%' and proname not in ('ws_pad0', 'ws_pad3') and prosrc ~ 'lpad\\('")).n === 0, '함수에 남은 lpad 없음');

  // 43) 메인 통합 운영 + 이상징후 이력 + 44) 메일 기기등록 없이 접속 + 직원관리(소장·부소장·관리자)
  await db.exec(SQL('25_risk.sql'));
  await db.exec(SQL('26_workhist.sql'));
  await db.exec(SQL('27_defect.sql'));
  await db.exec(SQL('29_meter.sql'));
  await db.exec(SQL('43_main_ops.sql')); await db.exec(SQL('43_main_ops.sql'));
  await q("update staff set role = '부소장' where staff_id = 'S002'");
  const vice = await login('5678', 'v1', 'https://x/sign/v.png', 'sign/2026-11/v.png', 'S002');
  ok((await call('ws_admin_staff', [vice.token])).ok === true, '부소장도 직원 관리 조회 가능');
  await q("update staff set role = '관리자' where staff_id = 'S002'");
  ok((await call('ws_admin_staff', [vice.token])).ok === true, '관리자도 직원 관리 조회 가능');
  await q("update staff set role = '직원' where staff_id = 'S002'");
  ok(/소장·부소장·관리자만/.test(await asErr('authenticated', 'select ws_admin_staff($1)', [vice.token])), '일반 직원은 직원 관리 거절');

  await q("insert into rw_photos (rk_id, photo_day, company, floor, file_id) values ('RW1', $1, '테스트업체', '1F', (select id from files limit 1))", [D]);
  await q("insert into eh_stores (es_id, floor, store_name, popup_end, active) values ('ES1', 'POPUP', '팝업매장', $1::date + 1, true)", [D]);
  let ops1 = await call('ws_ops_summary', [tk, '']);
  ok(ops1.ok && !(ops1.calendar || []).some(x => x.type === '위험'), '메인 캘린더: 위험작업신청서 제외됨');
  ok((ops1.anomalies || []).some(x => x.key === 'eh:ES1'), '이상징후: 확인 전 POPUP 만료 노출');
  const ackRes = await call('ws_anomaly_ack', [tk, 'eh:ES1', '기한 임박', 'POPUP 팝업매장 전열필증 만료']);
  ok(ackRes.ok && ackRes.ackedBy === '홍길동', '이상징후 확인: 확인자 기록');
  await q("update ws_anomaly_ack set ack_date = ack_date - 1 where item_key = 'eh:ES1'");
  ops1 = await call('ws_ops_summary', [tk, '']);
  ok(!(ops1.anomalies || []).some(x => x.key === 'eh:ES1'), '이상징후: 다음 날에도 확인 완료 항목 재노출 안 됨');
  ok((ops1.anomalyHistory || []).some(x => x.key === 'eh:ES1' && x.ackedBy === '홍길동' && x.txt.includes('팝업매장')), '이상징후 이력: 확인자·내용 조회됨');
  await q("insert into ws_anomaly_ack (ack_date, item_key, cat, txt, acked_by) values ($1, 'eh:ES1', '', '', '김철수') on conflict (ack_date, item_key) do update set cat = '', txt = ''", [D]);
  ops1 = await call('ws_ops_summary', [tk, '']);
  ok((ops1.anomalyHistory || []).some(x => x.key === 'eh:ES1' && x.cat === '기한 임박' && x.txt.includes('팝업매장')), '이상징후 과거 빈 이력도 원본 내용으로 복원됨');
  ok(ops1.monthClose && ops1.monthClose.isOpen === true && ops1.monthClose.cutoffDate && ops1.monthClose.startDate, '월말 결산: 상시 열람 · 매월 말일 1일 전 기준일 반환');
  const mcLast = new Date(Date.UTC(Number(ops1.monthClose.ym.slice(0, 4)), Number(ops1.monthClose.ym.slice(5, 7)), 0)).getUTCDate();
  ok(Number(ops1.monthClose.cutoffDate.slice(8, 10)) === mcLast - 1, '월말 결산: 기준일이 해당 월 마지막 날 1일 전 (' + ops1.monthClose.cutoffDate + ')');
  await q("insert into fire_ext (fe_id, floor, store_name, no, name, qr_token, active) values ('FE_UNCK1', '1F', '샤넬', '1', '1F-1', 'QR_UNCK_0001', true) on conflict do nothing");
  await q("insert into eh_stores (es_id, floor, store_name, active) values ('ES_W1', '1F', '고와트매장', true) on conflict do nothing");
  await q("insert into eh_devices (eh_id, es_id, watts, lithium, active) values ('ED_W1', 'ES_W1', 5000, false, true) on conflict do nothing");
  ops1 = await call('ws_ops_summary', [tk, '']);
  ok((ops1.fireRadar || []).some(r => r.floor === '1F' && r.store === '샤넬' && (r.reasons || []).some(x => /소화기 1~5일 미점검/.test(x))), '화재 위험 체크: 소화기 1~5일 미완료 매장 리스트 노출');
  ok(!(ops1.fireRadar || []).some(r => (r.reasons || []).some(x => /전열기 고부하/.test(x))), '화재 위험 체크: 전열기 고부하 항목 완전 삭제됨');
  ok(Array.isArray(ops1.fireRadar) && ops1.monthlyReport && typeof ops1.monthlyReport.paperSaved === 'number' && ops1.liveBoard && typeof ops1.liveBoard.firePct === 'number', '1단계(1·4·30번): fireRadar · monthlyReport · liveBoard 반환 확인');

  // 47) 2단계(6·8번): 열화상 R·S·T·N 추이 + 매장별 통합 디지털 폴더
  await db.exec(SQL('18_cad.sql'));
  await db.exec(SQL('47_phase2_thermal_folder.sql')); await db.exec(SQL('47_phase2_thermal_folder.sql'));
  const thS = await call('ws_thermal_save', [tk, J({ ym: '2026-12', panel: 'B1F LV-3', floor: 'B1F', r: 40.1, s: 39.8, t: 54.2, n: 38.9, flir: 'LV3.atr' })]);
  const thL = await call('ws_thermal_list', [tk]);
  const sfL = await call('ws_store_folder_list', [tk, '']);
  ok(thS.ok && thL.ok && thL.rows.length === 1 && Number(thL.rows[0].delta) === 15.3 && sfL.ok && Array.isArray(sfL.cs), '2단계(6·8번): 열화상 R·S·T·N ΔT 계산 및 매장 통합 폴더 조회 확인');
  ok(/permission denied/.test(await asErr('anon', 'select * from ws_thermal_trend')), '2단계: anon 의 ws_thermal_trend 직접 접근 차단');

  // 48) 3단계(25·27·29번) + 수광비 데이터 연동
  await db.exec(SQL('48_phase3_and_sugwang.sql')); await db.exec(SQL('48_phase3_and_sugwang.sql'));
  const nm1 = await call('ws_nearmiss_save', [tk, J({ loc: 'B1F 분전반', title: '박스 적치', before: '차단 지연 우려' })]);
  const nmL = await call('ws_nearmiss_list', [tk]);
  const rc1 = await call('ws_rca_save', [tk, J({ target: '6F OO매장', cnt: 4, cause: '트랩 미청소', plan: '월 2회 청소' })]);
  const rcL = await call('ws_rca_list', [tk]);
  const eq1 = await call('ws_equip_card_save', [tk, J({ code: 'AHU-08', name: '공조기 8호', floor: 'B2F', spec: '22kW', repair: '필터 교체', thermal: '41.2°C' })]);
  const eqL = await call('ws_equip_card_list', [tk]);
  const swS = await call('ws_sugwang_save', [tk, '2026-12', J({ total: 12345 })]);
  const swE = await call('ws_sugwang_export', [tk, '2026-12']);
  ok(nm1.ok && nmL.rows.length === 1 && rc1.ok && rcL.rows.length === 1 && eq1.ok && eqL.rows.length === 1 && swS.ok && swE.synced.total === 12345, '3단계(25·27·29번) 및 수광비 연동 RPC 정상 동작');
  ok(/permission denied/.test(await asErr('anon', 'select * from ws_nearmiss')), '3단계: anon 의 ws_nearmiss 직접 접근 차단');

  await db.exec(SQL('44_no_device_reg.sql')); await db.exec(SQL('44_no_device_reg.sql'));
  ok((await as('anon', 'select ws_login_names() r'))[0].r.ok === true, '무메일 접속: anon 으로 ws_login_names 호출 가능');
  ok((await as('anon', 'select ws_bootstrap($1) r', [tk]))[0].r.ok === true, '무메일 접속: anon 으로 ws_bootstrap 호출 가능');
  ok(/permission denied/.test(await asErr('anon', 'select * from staff')), '무메일 접속 후에도 anon 의 staff 표 직접 접근 차단 유지');
  ok(/permission denied/.test(await asErr('anon', "select ws_auth('x')")), '무메일 접속 후에도 anon 의 ws_auth 직접 호출 차단 유지');

  await db.exec(SQL('45_holiday_login_allow.sql')); await db.exec(SQL('45_holiday_login_allow.sql'));
  ok(/permission denied/.test(await asErr('anon', "select ws_login_mode('S002')")), '45_holiday_login_allow 후에도 anon 의 ws_login_mode 직접 호출 차단 유지');

  await db.exec(SQL('46_att_edu_hire.sql')); await db.exec(SQL('46_att_edu_hire.sql'));
  ok((await one("select ws_at_is_day('입사') v")).v === true, '입사는 주간 근무 인원으로 셈');
  ok(/permission denied/.test(await asErr('anon', "select ws_at_is_day('입사')")), '46_att_edu_hire 후에도 anon 의 ws_at_is_day 직접 호출 차단 유지');
  await q("delete from roster where ym = $1", [ym]);
  await q("insert into roster (ym, seq, section, role, name, days) values ($1, 1, '관리', '소장', '홍길동', $2::jsonb), ($1, 2, '전기', '기사', '김철수', $3::jsonb)", [ym, days(''), days('입사')]);
  const fxEdu = await call('ws_att_fix', [tk, D, '김철수', '교육']);
  ok(fxEdu.ok && fxEdu.people.find(x => x.name === '김철수').v === '교육', '당일 상태 고치기: 교육 저장 가능');

  await db.exec(SQL('47_att_monthly_closed.sql')); await db.exec(SQL('47_att_monthly_closed.sql'));
  ok(/permission denied/.test(await asErr('anon', 'select * from roster_closed_days')), '점휴 표 직접 접근 차단 유지');
  await q("delete from ahu_temp where log_date = $1", [D]);
  await q("delete from equip_usage where log_date = $1", [D]);
  const ptClosed = await call('ws_att_put', [tk, ym, J([{ sec: '관리', role: '소장', name: '홍길동', days: Array.from({ length: 31 }, () => '') }]), null, J([di + 1])]);
  ok(ptClosed.ok && ptClosed.closedCount === 1, '점휴일 포함 근무표 저장');
  const agClosed = await call('ws_att_get', [tk, D]);
  ok(agClosed.ok && Array.isArray(agClosed.closedDays) && agClosed.closedDays.includes(di + 1) && Array.isArray(agClosed.people[0].days) && agClosed.people[0].days.length >= 28, '출근현황 조회: 월간 days 및 점휴일 반환');
  const hvCnt = (await one("select count(*)::int n from equip_usage where kind = 'hvac' and log_date = $1 and off = true", [D])).n;
  const ctCnt = (await one("select count(*)::int n from equip_usage where kind = 'curtain' and log_date = $1 and off = true", [D])).n;
  const ahuCl = await call('ws_ahu_get', [tk, D]);
  const climCl = await call('ws_climate_get', [tk]);
  ok(hvCnt > 0 && ctCnt > 0 && ahuCl.closed === true && climCl.closed === true, '점휴일 자동 미가동 저장: 공조기(' + hvCnt + ')·에어커튼(' + ctCnt + ')·AHU·온습도');

  await db.close();
  console.log(fail ? '\nSQL 시험 실패 ' + fail + '개' : '\nSQL 시험 통과');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log('ERR ' + e.message); process.exit(1); });
