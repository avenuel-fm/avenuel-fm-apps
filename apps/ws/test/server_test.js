// 가짜 구글 환경(mock_env.js)을 쓰고 Code.js를 불러옴 — 시트는 진짜처럼 날짜 모양 글자를 날짜로 바꿈
const fs = require('fs');
const { NOW, files, sheets } = require('./mock_env.js');

const SIG = 'data:image/png;base64,' + 'S'.repeat(2000);
const assert = (c, m) => { if (!c) { console.error('FAIL', m); process.exitCode = 1; } else console.log('ok  ', m); };
console.log(setup_().split('\n')[0]);
assert(addStaff_('홍길동', '1234', '전방파트', '소장').ok, '직원 등록');
assert(!addStaff_('김철수', '1234', '기건파트', '직원').ok, '같은 PIN 거부');
// 이름+PIN 로그인(결정 508): 기존 시험 호출은 PIN에 해당하는 직원번호를 찾아 넘기고, 이름 누락·계정별 잠금은 _rawLogin으로 직접 검증
const _rawLogin = login;
const _sidByPin = pin => { const m = staffRows_().find(s => s['사용여부'] !== 'N' && hashPin_(String(pin), s['pin_salt']) === s['pin_hash']); return m ? m['staff_id'] : 'S001'; };
global.login = function (pin, dev, sig, sid) { return _rawLogin(pin, dev, sig, sid !== undefined ? sid : _sidByPin(pin)); };
assert(!_rawLogin('1234', 'dev0', SIG, '').ok && /이름을 먼저 골라/.test(_rawLogin('1234', 'dev0', SIG, '').error), '이름 없이 로그인 시도 거부');
assert(!login('9999', 'dev1', null, 'S001').ok, '틀린 PIN 거부');
const L = login('1234', 'dev1', SIG); assert(L.ok && L.user.name === '홍길동', '로그인');
let T = L.token;  // 기기 표는 다음 오전 8시까지라, 날짜를 넘기면 다시 로그인 (결정 48)
let threw = false; try { auth_(T + 'x'); } catch (e) { threw = true; } assert(threw, '위조 토큰 거부');
assert(feAdd(T, { floor: '3F', store: '샤넬 뷰티', count: 2 }).ok, '소화기 2대 등록');
assert(feAdd(T, { floor: '3F', store: '샤넬 뷰티', count: 1 }).added[0] === '샤넬 뷰티-소화기3', '이어지는 번호');
assert(feAdd(T, { floor: 'B1', store: '공용부', count: 1 }).ok, 'B1 등록');
assert(!feAdd(T, { floor: '9F', store: 'x' }).ok, '없는 층 거부');
const list = feList(T).items; assert(list.length === 4 && list[0].floor === 'B1', '목록 정렬 (층 순)');
let st = feStatus(T, '2026-11'); assert(st.counts.wait === 4 && st.counts.total === 4, '11/3: 모두 점검 전');
const qr = list.find(i => i.name === '샤넬 뷰티-소화기1').token;
const init = checkInit(qr); assert(init.ok && !init.late && !init.exists, 'QR 열기');
assert(!checkInit('zz').ok, '잘못된 QR 거부');
const jpg = 'data:image/jpeg;base64,' + 'A'.repeat(4000), png = 'data:image/png;base64,' + 'B'.repeat(800);
assert(!checkSubmit(qr, { photo: jpg, signA: png, state: '이상없음' }).ok, '이름 칸 빠지면 거부');
let r = checkSubmit(qr, { photo: jpg, signA: png, signB: png, state: '이상없음' }); assert(r.ok && !r.late, '점검 전송');
assert(checkSubmit(qr, { photo: jpg, signA: png, signB: png }).exists, '같은 달 두 번째는 확인 요구');
r = checkSubmit(qr, { photo: jpg, signA: png, signB: png, state: '이상있음', overwrite: true }); assert(r.ok, '덮어쓰기');
assert(Object.values(files).filter(f => f.trashed).length === 3, '예전 파일 3개 휴지통');
assert(Object.values(files).some(f => /^2026-11-03_소화기점검-샤넬-뷰티-소화기1_001\.jpg$/.test(f.name)), '파일 이름 규칙: ' + Object.values(files).map(f => f.name).slice(-3).join(', '));
st = feStatus(T, '2026-11'); const c1 = st.items.find(i => i.name === '샤넬 뷰티-소화기1');
assert(c1.state === 'bad' && st.counts.bad === 1 && st.counts.wait === 3, '현황: 이상 있음 1, 점검 전 3');
const det = feDetail(T, c1.checkId); assert(det.ok && det.photo.indexOf('data:image/jpeg;base64,') === 0, '입력 내용 보기');
NOW.d = new Date('2026-11-07T09:00:00+09:00'); T = login('1234', 'dev1', SIG).token;
st = feStatus(T, '2026-11'); assert(st.counts.miss === 3, '11/7: 나머지는 미입력');
const qr2 = list.find(i => i.name === '샤넬 뷰티-소화기2').token;
r = checkSubmit(qr2, { photo: jpg, signA: png, signB: png, state: '이상없음' }); assert(r.ok && r.late, '기한 후 입력 받음');
st = feStatus(T, '2026-11'); assert(st.items.find(i => i.name === '샤넬 뷰티-소화기2').late, '기한 후 표시');
const sm = summary_(); assert(sm.todos.some(t => t.key === 'fe_miss'), '요약: 미입력 할 일');
NOW.d = new Date('2026-12-02T09:00:00+09:00'); T = login('1234', 'dev1', SIG).token;
st = feStatus(T, '2026-12'); assert(st.counts.wait === 4 && st.months.join() === '2026-11,2026-12', '12월: 새로 점검 전, 월 목록');
assert(feDelete(T, [list[0].id]).count === 1, '삭제');
assert(!checkInit(list[0].token).ok, '삭제된 QR은 열리지 않음');
assert(feStatus(T, '2026-11').counts.total === 4, '지난달 현황엔 삭제 전 소화기 유지');
assert(feStatus(T, '2026-12').counts.total === 3, '이번 달에선 빠짐');
assert(safeName_('a b/c_d(2)') === 'a-b-c-d-2', '이름 정리 규칙');
// v0.2.1: 12자리 고유번호 · 예전 32자리 바꾸기 · 라벨 크기 저장
{
  const all = feList(T).items;
  assert(all.every(i => /^[2-9a-km-np-z]{12}$/.test(i.token)), '새 QR 고유번호 12자리');
  assert(new Set(all.map(i => i.token)).size === all.length, '고유번호 겹치지 않음');
  assert(checkInit(all[0].token).ok, '12자리 QR 열림');
  const t = readTable_('소화기'); const r = t.rows.filter(x => x['사용여부'] !== 'N')[0];
  const old = 'a'.repeat(32); updateRow_('소화기', r._row, { 'qr_token': old });
  assert(checkInit(old).ok, '예전 32자리 QR도 열림');
  assert(shortenTokens_() >= 1, '32자리 → 12자리 바꾸기');
  assert(!checkInit(old).ok, '바꾼 뒤 예전 QR은 안 열림');
  assert(!labelSave(T, 5, 40).ok, '너무 작은 라벨 거부');
  assert(labelSave(T, 40, 40).ok && feList(T).label.w === 40, '라벨 크기 저장 바로 반영');
  labelSave(T, 30, 34);
}
// v0.2.4: QR 주소로 들어올 때(doGet ?fe=) 12자리·32자리 모두 받는지
{
  let last = null;
  const chain = { setTitle() { return chain; }, addMetaTag() { return chain; }, setXFrameOptionsMode() { return chain; } };
  global.HtmlService = { XFrameOptionsMode: { ALLOWALL: 'ALLOWALL' }, createTemplateFromFile(n) { last = { name: n }; last.evaluate = () => chain; return last; } };
  const tk = feList(T).items[0].token;
  doGet({ parameter: { fe: tk } });
  assert(last.name === 'Check' && last.qr === tk, 'QR 주소(12자리)로 점검 입력 페이지가 열림');
  doGet({ parameter: { fe: 'a'.repeat(32) } });
  assert(last.qr === 'a'.repeat(32), '예전 32자리 QR 주소도 받음');
  doGet({ parameter: { fe: 'bad!' } });
  assert(last.qr === '', '이상한 값은 거절');
}
// v0.3: GitHub check.html 통로 — GET ?api=check, POST checkSubmit (JSON)
{
  global.ContentService = { MimeType: { JSON: 'json' }, createTextOutput(t) { return { t, setMimeType() { return this; } }; } };
  const tk = feList(T).items[0].token;
  const g = JSON.parse(doGet({ parameter: { api: 'check', fe: tk } }).t);
  assert(g.ok && g.fe && g.window, 'GET ?api=check 로 소화기 정보');
  const bad = JSON.parse(doGet({ parameter: { api: 'check', fe: 'zzzz' } }).t);
  assert(!bad.ok, '틀린 번호는 거절');
  const jpg = 'data:image/jpeg;base64,' + 'A'.repeat(4000), png = 'data:image/png;base64,' + 'A'.repeat(400);
  const r = JSON.parse(doPost({ postData: { contents: JSON.stringify({ action: 'checkSubmit', qr: tk, d: { photo: jpg, signA: png, signB: png, state: '이상없음', overwrite: true } }) } }).t);
  assert(r.ok, 'POST checkSubmit 저장');
  const r2 = JSON.parse(doPost({ postData: { contents: '{"action":"x"}' } }).t);
  assert(!r2.ok, '모르는 요청은 거절');
}
// v0.4.0: 기기 표 만료 = 다음 오전 6시 = 근무일 시작 (결정 60)
{
  const KST = 9 * 3600e3, at = (s) => Date.parse(s + '+09:00');
  const hh = (ms) => new Date(ms + KST).toISOString().slice(0, 16).replace('T', ' ');
  assert(hh(nextWorkStart_(at('2026-11-04T22:38:00'))) === '2026-11-05 06:00', '밤 10시 로그인 → 다음 날 6시');
  assert(hh(nextWorkStart_(at('2026-11-05T05:30:00'))) === '2026-11-05 06:00', '5시 30분 로그인 → 그날 6시');
  assert(hh(nextWorkStart_(at('2026-11-05T06:00:00'))) === '2026-11-06 06:00', '6시 정각 로그인 → 다음 날 6시');
  assert(hh(nextWorkStart_(at('2026-12-31T23:59:00'))) === '2027-01-01 06:00', '연말 → 새해 6시');
  assert(workDay_(at('2026-11-05T06:10:00')) === '2026-11-05', '06:10 → 그날 근무일');
  assert(workDay_(at('2026-11-05T05:59:00')) === '2026-11-04', '05:59 → 전날 근무일');
  assert(workDay_(at('2026-11-05T23:50:00')) === '2026-11-05', '23:50 → 그날 근무일');
  const tk = login('1234', 'dev9', SIG).token;
  assert(Number(tk.split('.')[1]) === nextWorkStart_(Date.now()), '로그인 표에 다음 6시가 들어감');
}
{
  NOW.d = new Date('2026-12-02T09:00:00+09:00'); const t1 = login('1234', 'dev1', SIG).token;
  NOW.d = new Date('2026-12-03T05:59:00+09:00'); let okBefore = true; try { auth_(t1); } catch (e) { okBefore = false; }
  NOW.d = new Date('2026-12-03T06:00:01+09:00'); let okAfter = true; try { auth_(t1); } catch (e) { okAfter = false; }
  assert(okBefore && !okAfter, '다음 날 5:59엔 들어가고 6:00 지나면 다시 PIN');
}
{
  const s = readTable_('직원').rows[0];
  const mk = exp => { const pl = s['staff_id'] + '.' + exp; return pl + '.' + sign_(pl + '|' + String(s['pin_hash']).slice(0, 8)); };
  let rejected = false; try { auth_(mk(Date.now() + 30 * 24 * 3600e3)); } catch (e) { rejected = true; }
  assert(rejected, '예전 30일 표는 받지 않음 (한 번 다시 로그인)');
  rejected = false; try { auth_(mk(nextWorkStart_(Date.now()) + 2 * 3600e3)); } catch (e) { rejected = true; }
  assert(rejected, '예전 8시 표도 받지 않음 (한 번 다시 로그인)');
}
// v0.3.2: 시트가 날짜·숫자로 바꿔 저장해도 현황이 맞게 셈 (현황 0대 문제)
{
  NOW.d = new Date('2026-11-04T23:05:00+09:00'); T = login('1234', 'dev1', SIG).token;
  const tabFe = sheets['소화기'].rows, head = tabFe[0];
  const add = feAdd(T, { floor: '3F', store: '샤넬', count: 1 }); assert(add.ok, '샤넬 소화기 등록');
  const last = tabFe[tabFe.length - 1];
  assert(typeof last[head.indexOf('등록일시')] === 'string', '새로 쓴 등록일시는 글자로 남음');
  // 예전 판처럼 날짜 값으로 바뀐 줄을 하나 직접 넣음
  const old = head.map(h => ({ 'fe_id': 'WS-FE-20261104-099', '층': '3F', '매장명': '샤넬', '번호': 9, '이름': '샤넬-소화기9', 'qr_token': 'abcdefghjkmn', '사용여부': 'Y', '등록일시': new Date('2026-11-04T10:00:00+09:00'), '등록자': 'x' })[h] ?? '');
  tabFe.push(old);
  const ch = sheets['소화기점검'].rows, chHead = ch[0];
  ch.push(chHead.map(h => ({ 'check_id': 'WS-FC-20261104-099', '연월': new Date('2026-11-01T00:00:00+09:00'), 'fe_id': 'WS-FE-20261104-099', '층': '3F', '매장명': '샤넬', '소화기이름': '샤넬-소화기9', '상태': '이상없음', '입력일시': new Date('2026-11-04T23:06:00+09:00'), '기한후입력': 'N', '덮어쓴횟수': 0, '삭제여부': 'N' })[h] ?? ''));
  const st = feStatus(T, '2026-11');
  const s9 = st.items.find(i => i.name === '샤넬-소화기9');
  assert(s9 && s9.state === 'ok' && s9.at === '2026-11-04 23:06', '날짜로 바뀐 예전 줄도 점검완료로 셈 (입력일시 ' + (s9 && s9.at) + ')');
  assert(st.items.some(i => i.name === '샤넬-소화기1'), '새 소화기도 현황에 보임 (0대 아님): ' + st.counts.total + '대');
  // QR로 보낸 점검이 바로 집계되는지
  const tk = feList(T).items.find(i => i.name === '샤넬-소화기1').token;
  const jpg = 'data:image/jpeg;base64,' + 'A'.repeat(4000), png = 'data:image/png;base64,' + 'A'.repeat(400);
  assert(checkSubmit(tk, { photo: jpg, signA: png, signB: png, state: '이상없음' }).ok, 'QR 점검 보냄');
  const st2 = feStatus(T, '2026-11');
  assert(st2.items.find(i => i.name === '샤넬-소화기1').state === 'ok', '보낸 점검이 현황에 점검완료로 잡힘');
  const lastCh = ch[ch.length - 1];
  assert(typeof lastCh[chHead.indexOf('연월')] === 'string' && lastCh[chHead.indexOf('연월')] === '2026-11', '연월은 글자 2026-11 로 저장');
  // = 로 시작하는 매장명이 수식이 되지 않음
  assert(asText_('=IMPORTXML(1)') === "'=IMPORTXML(1)", '= 로 시작하는 글자는 수식이 되지 않게 저장');
}
{
  const before = dataCheck_(false);
  assert(before.bad > 0, '⑤ 데이터 점검: 날짜로 바뀐 칸을 찾음 (' + before.bad + '칸)');
  const fixed = dataCheck_(true);
  assert(fixed.changed > 0 && dataCheck_(false).bad === 0, '⑤ 고치기 후 바뀐 칸 0');
  const st = feStatus(T, '2026-11');
  assert(st.items.find(i => i.name === '샤넬-소화기9').state === 'ok', '고친 뒤에도 집계 그대로');
  const jpg = 'data:image/jpeg;base64,' + 'A'.repeat(4000), png = 'data:image/png;base64,' + 'A'.repeat(400);
  const tk = feList(T).items.find(i => i.name === '샤넬-소화기1').token;
  const r = checkSubmit(tk, { photo: jpg, signA: png, signB: png, state: '이상없음', overwrite: true });
  assert(r.ok && /^WS-FC-\d{8}-\d{3}$/.test(r.checkId), '완료 화면용 저장 번호: ' + r.checkId);
}

// v0.4.0: PIN + 근무일 첫 서명 로그인, TBM 서명 목록 (결정 56·60)
{
  NOW.d = new Date('2026-12-10T05:40:00+09:00');
  assert(addStaff_('김철수', '5678', '기건파트', '직원').ok && addStaff_('이영희', '2468', '전방파트', '파트장').ok, '직원 2명 더 등록');
  const a = login('5678', 'dA');
  assert(!a.ok && a.needSign && a.name === '김철수' && !a.token, '오늘 서명 없으면 표 안 주고 서명 요구 (이름 같이)');
  assert(!login('5678', 'dA', 'data:image/png;base64,AAAA').ok, '너무 짧은 서명은 거절');
  assert(!login('5678', 'dA', 'data:image/jpeg;base64,' + 'S'.repeat(2000)).ok, 'PNG가 아니면 거절');
  const a2 = login('5678', 'dA', SIG); assert(a2.ok && a2.token, '서명과 함께 → 로그인 (05:40 → 12-09 근무일)');
  const sg = readTable_('서명').rows.filter(r => r['staff_id'] === a2.user.staff_id);
  assert(sg.length === 1 && sg[0]['근무일'] === '2026-12-09' && /^WS-SG-20261209-\d{3}$/.test(sg[0]['sign_id']), '서명 줄: 근무일 12-09, ' + (sg[0] && sg[0]['sign_id']));
  assert(Object.values(files).some(f => f.name === '2026-12-09_서명-김철수.png'), '서명 파일 이름 규칙');
  assert(typeof sheets['서명'].rows[sheets['서명'].rows.length - 1][6] === 'string', '서명시각은 글자로 저장');
  assert(login('5678', 'dB').ok, '같은 근무일 다른 기기 → 서명 다시 안 묻고 로그인');
  NOW.d = new Date('2026-12-10T06:05:00+09:00');
  const b = login('5678', 'dA'); assert(b.needSign, '6시 지나면 새 근무일 → 다시 서명');
  NOW.d = new Date('2026-12-10T06:20:00+09:00'); const y = login('2468', 'dC', SIG);
  NOW.d = new Date('2026-12-10T07:10:00+09:00'); const k = login('5678', 'dA', SIG);
  NOW.d = new Date('2026-12-10T07:12:00+09:00'); const k2 = login('5678', 'dD', SIG);
  assert(y.ok && k.ok && k2.ok, '이영희 06:20, 김철수 07:10 서명');
  assert(readTable_('서명').rows.filter(r => r['근무일'] === '2026-12-10' && r['staff_id'] === k.user.staff_id).length === 1, '하루 한 줄만');
  NOW.d = new Date('2026-12-10T08:30:00+09:00'); const hong = login('1234', 'dE', SIG);
  const tb = tbmGet(hong.token);
  assert(tb.ok && tb.day === '2026-12-10' && tb.signs.map(x => x.name).join() === '이영희,김철수,홍길동', 'TBM 서명란 = 로그인 순, 파트 섞임: ' + tb.signs.map(x => x.name + x.at).join(' '));
  assert(tb.signs[0].at === '06:20' && tb.signs[0].img.indexOf('data:image/png;base64,') === 0, '서명 아래 시각 · 그림');
  const bs = bootstrap(hong.token); assert(!bs.needSign && bs.docs.signs === 3, '메인: 오늘 서명 3명');
  // 시트에서 오늘 서명 줄을 지운 경우 → needSign → signToday
  const t = readTable_('서명'); const mine = t.rows.find(r => r['근무일'] === '2026-12-10' && r['이름'] === '홍길동');
  updateRow_('서명', mine._row, { '삭제여부': 'Y' });
  assert(bootstrap(hong.token).needSign, '표는 있는데 오늘 서명 없으면 needSign');
  assert(!signToday(hong.token, 'x').ok && signToday(hong.token, SIG).ok && !bootstrap(hong.token).needSign, 'signToday 로 서명 채움');
  assert(tbmGet(hong.token).signs.slice(-1)[0].name === '홍길동', '다시 쓴 서명은 그 시각 순서로');
  // 개선 C: 90일 지난 안 쓴 서명 휴지통, TBM에 쓴 서명은 보관
  const t2 = readTable_('서명'); const used = t2.rows.find(r => r['근무일'] === '2026-12-09');
  updateRow_('서명', used._row, { 'TBM사용': 'Y' });
  NOW.d = new Date('2027-03-15T03:00:00+09:00');
  const n = cleanSigns_();
  const after = readTable_('서명').rows;
  assert(n >= 3, '정리 실행 ' + n + '개');
  assert(after.find(r => r['근무일'] === '2026-12-09')['삭제여부'] === 'N', 'TBM에 쓴 서명은 90일 지나도 보관');
  assert(after.filter(r => r['근무일'] < '2026-12-15' && r['TBM사용'] !== 'Y').every(r => r['삭제여부'] === 'Y'), '안 쓴 서명은 모두 휴지통 표시');
}
// 명일 작업 예정 (WS_서류작업 9장, 결정 62·68)
{
  NOW.d = new Date('2026-12-18T15:00:00+09:00'); const lee = login('2468', 'nw1', SIG); const kim = login('5678', 'nw2', SIG);
  let g = nextWorkGet(lee.token, '');
  assert(g.ok && g.date === '2026-12-19' && g.workDay === '2026-12-18' && g.rows.length === 0 && g.ver === '', '명일: 12-18 15시 → 일자 12-19, 빈 장');
  NOW.d = new Date('2026-12-19T01:00:00+09:00');
  assert(nextWorkGet(lee.token, '').date === '2026-12-19', '명일: 새벽 1시는 아직 12-18 근무일 → 일자 12-19');
  NOW.d = new Date('2026-12-18T15:10:00+09:00');
  const rows = [{ dept: '전방파트', place: '전층', work: 'EPS실 순찰 및 공사장 안전점검', note: '' }, { dept: '기건파트', place: '', work: '', note: '' },
    { dept: '기건파트', place: '2층,3층,4층', work: '층별 전 공조기 구리스 주입', note: '사다리' }];
  assert(!nextWorkSave(lee.token, '2026-12-19', [{ dept: '전기방재', place: '전층', work: 'x' }], '').ok, '명일: 부서는 전방파트·기건파트만');
  assert(!nextWorkSave(lee.token, '12/19', rows, '').ok, '명일: 일자 형식 거부');
  let s1 = nextWorkSave(lee.token, '2026-12-19', rows, '');
  assert(s1.ok && s1.rows.length === 2 && s1.rows[1].place === '2층,3층,4층' && s1.by === '이영희', '명일: 빈 줄 빼고 2줄 저장');
  assert(sheets['명일작업'].rows.slice(1).every(r => typeof r[0] === 'string' && r[0] === '2026-12-19'), '명일: 일자는 글자로 저장');
  const stale = s1.ver;
  NOW.d = new Date('2026-12-18T15:20:00+09:00');
  const s2 = nextWorkSave(kim.token, '2026-12-19', s1.rows.concat([{ dept: '기건파트', place: '전층', work: '미세먼지 측정', note: '' }]), s1.ver);
  assert(s2.ok && s2.rows.length === 3 && s2.by === '김철수', '명일: 다른 직원이 이어서 고침');
  const c = nextWorkSave(lee.token, '2026-12-19', [{ dept: '전방파트', place: '1층', work: '덮어쓰기', note: '' }], stale);
  assert(!c.ok && c.conflict && c.rows.length === 3 && /김철수/.test(c.error), '명일: 먼저 고친 사람 있으면 덮어쓰지 않고 새 내용 돌려줌');
  assert(nextWorkSave(lee.token, '2026-12-20', rows, '').ok && nextWorkGet(lee.token, '2026-12-19').rows.length === 3, '명일: 날짜마다 한 장 (다른 날짜는 따로)');
  const s3 = nextWorkSave(kim.token, '2026-12-19', s2.rows.slice(1), s2.ver);
  assert(s3.ok && s3.rows.length === 2 && s3.rows[0].work === '층별 전 공조기 구리스 주입' && readTable_('명일작업').rows.filter(r => r['일자'] === '2026-12-19').map(r => r['순번']).join() === '1,2', '명일: 줄 지우면 순번 1부터 다시');
  const s4 = nextWorkSave(kim.token, '2026-12-19', s3.rows, s3.ver);
  assert(s4.ok && s4.ver !== s3.ver, '명일: 같은 초에 다시 저장해도 ver 바뀜');
  let threw2 = false; try { nextWorkGet('bad', ''); } catch (e) { threw2 = true; } assert(threw2, '명일: 로그인 필요');
}
// TBM 작성 · PDF (WS_서류작업 4-1~5장, 결정 66·70)
{
  assert(sheets['위험성목록'].rows.length === 19 && readTable_('위험성목록').rows[0]['낱말'] === '사다리', 'TBM: 초기 설정이 위험성 목록 18줄을 넣음');
  assert(addStaff_('박부소', '1357', '전방파트', '부소장').ok, 'TBM: 부소장 등록');
  NOW.d = new Date('2026-12-19T07:00:00+09:00'); const bu = login('1357', 't1', SIG);
  let g = tbmGet(bu.token);
  assert(g.ok && g.day === '2026-12-19' && !g.saved && g.manager.name === '박부소', 'TBM: 소장 없으면 부소장이 관리감독자');
  assert(g.works.length === 2 && g.works[0].work === '층별 전 공조기 구리스 주입' && g.works[0].dept === '기건파트', 'TBM: 작업 표 = 오늘 날짜의 명일 작업 예정');
  assert(g.risks.length === 18 && g.risks[0].fixes[0].on && !g.risks[0].fixes[2].on && g.risks[0].p === 2 && g.risks[0].s === 3, 'TBM: 위험성 목록 (✓ = 미리 체크)');
  NOW.d = new Date('2026-12-19T07:30:00+09:00'); const hong = login('1234', 't2', SIG);
  g = tbmGet(hong.token);
  assert(g.manager.name === '홍길동' && g.signs.slice(-2).map(s => s.name).join() === '박부소,홍길동' && g.signs.slice(-1)[0].role === '소장', 'TBM: 소장이 오면 소장 (부소장은 서명란에만)');
  const works = g.works.map(w => Object.assign({}, w, { risk: 'A형 사다리 미끄러짐·상부 균형 상실', kind: '떨어짐', p: 2, s: 3, fixes: ['2인 1조, 1명은 아래에서 사다리 지지', '직접 쓴 조치<script>'] }));
  assert(!tbmSavePdf(hong.token, 'data:application/pdf;base64,' + 'J'.repeat(200), []).ok, 'TBM: 저장 전 PDF 거부');
  assert(!tbmSave(hong.token, { works, meet: 'data:image/jpeg;base64,xx' }).ok, 'TBM: 망가진 사진 거부');
  let s = tbmSave(hong.token, { works, checks: { '사다리': true, '엉뚱': true }, meet: 'data:image/jpeg;base64,' + 'M'.repeat(3000) });
  assert(s.ok, 'TBM: 저장 (회의 사진 1장)');
  g = tbmGet(hong.token);
  assert(g.saved && g.works[0].fixes[1] === '직접 쓴 조치script' && g.works[0].p === 2 && JSON.stringify(g.checks) === '{"사다리":true}' && g.photos.meet && !g.photos.chant, 'TBM: 다시 열면 저장한 내용 · 체크 칸은 정해진 8개만');
  const meetId = readTable_('TBM').rows[0]['회의사진_id'];
  assert(files[meetId].name === '2026-12-19_TBM-회의사진_001.jpg', 'TBM: 사진 이름 ' + files[meetId].name);
  s = tbmSave(hong.token, { works, checks: {}, meet: 'data:image/jpeg;base64,' + 'N'.repeat(3000), chant: 'data:image/jpeg;base64,' + 'C'.repeat(3000) });
  assert(s.ok && files[meetId].trashed && readTable_('TBM').rows.length === 1, 'TBM: 사진 바꾸면 예전 사진 휴지통, 하루 한 줄');
  const ids = g.signs.map(x => x.id);
  let p = tbmSavePdf(hong.token, 'data:application/pdf;filename=generated.pdf;base64,' + 'J'.repeat(400), ids);
  assert(p.ok && files[p.pdf.id].name === '2026-12-19_TBM.pdf' && p.pdf.signs === ids.length, 'TBM: PDF 저장 ' + files[p.pdf.id].name);
  assert(files[p.pdf.id].sharing === 'ANYONE_WITH_LINK:VIEW' && !p.warn, 'TBM: PDF는 링크가 있는 사람 누구나 보기 (구글 로그인 없이 열림)');
  files[p.pdf.id].sharing = ''; CacheService.getScriptCache().remove('sh_' + p.pdf.id);   // 예전 판에서 만든(공유 안 된) PDF 흉내
  assert(tbmGet(hong.token).pdf.shared === true && files[p.pdf.id].sharing === 'ANYONE_WITH_LINK:VIEW', 'TBM: 공유 안 된 예전 PDF도 TBM을 열면 공유됨');
  global.NO_SHARE = true; files[p.pdf.id].sharing = ''; CacheService.getScriptCache().remove('sh_' + p.pdf.id);
  assert(tbmGet(hong.token).pdf.shared === false, 'TBM: 공유가 실제로 안 바뀌면 shared=false (화면에 빨간 안내)');
  global.NO_SHARE = false;
  assert(readTable_('서명').rows.filter(r => ids.indexOf(r['sign_id']) !== -1).every(r => r['TBM사용'] === 'Y'), 'TBM: PDF에 쓰인 서명은 TBM사용=Y');
  const first = p.pdf.id;
  p = tbmSavePdf(hong.token, 'data:application/pdf;base64,' + 'K'.repeat(400), ids);
  assert(p.ok && files[first].trashed && tbmGet(hong.token).pdf.id === p.pdf.id, 'TBM: 다시 누르면 새 PDF, 예전 PDF 휴지통');
  assert(!tbmSave(hong.token, { works: new Array(31).fill({}) }).ok, 'TBM: 작업 표 30줄까지');
}
// 점검 1·3·4·5·8 (결정 74)
{
  const { files: F } = require('./mock_env.js');
  // 1) 기기 번호를 바꿔 가며 틀려도 같은 계정이면 5번에 잠금, 다른 직원은 영향 없음
  NOW.d = new Date('2026-12-20T09:00:00+09:00');
  const cc1 = CacheService.getScriptCache(); cc1.remove('pinfail_staff_S001'); cc1.remove('pinlock_staff_S001'); cc1.remove('pinlocks_staff_S001');
  for (let i = 0; i < 4; i++) _rawLogin('0000', 'atk' + i, null, 'S001');
  assert(_rawLogin('1234', 'ok1', SIG, 'S001').ok, '점검1: 4번 틀려도 아직 로그인됨');
  for (let i = 0; i < 5; i++) _rawLogin('0000', 'atk2-' + i, null, 'S001');
  const blocked = _rawLogin('1234', 'ok2', SIG, 'S001');
  assert(!blocked.ok && /5분 동안 이 계정의 로그인/.test(blocked.error), '점검1: 기기를 바꿔 가며 5번 틀리면 해당 계정 5분 잠금');
  assert(_rawLogin('5678', 'ok-other', SIG, 'S002').ok, '점검1: 다른 직원(김철수) 로그인은 막히지 않음');
  cc1.remove('pinlock_staff_S001'); cc1.remove('pinlocks_staff_S001');
  const hong = login('1234', 'ok3', SIG); assert(hong.ok, '점검1: 잠금 풀리면 다시 로그인');
  // 3) 서명 그림은 한 번 읽으면 기억
  let reads = 0; const orig = DriveApp.getFileById; DriveApp.getFileById = id => { reads++; return orig(id); };
  tbmGet(hong.token); const r1 = reads; tbmGet(hong.token);
  assert(r1 > 0 && reads === r1, '점검3: 두 번째 열 때는 서명 그림을 드라이브에서 다시 읽지 않음 (' + r1 + '번 → +' + (reads - r1) + ')');
  DriveApp.getFileById = orig;
  // 4) 위험성목록이 이미 있으면 다시 넣지 않음
  tbmGet(hong.token); assert(readTable_('위험성목록').rows.length === 18, '점검4: 위험성 목록 18줄 그대로');
  // 5) 새 줄 쓰는 중 오류 → 예전 줄은 남음
  const nw = nextWorkGet(hong.token, '2026-12-19');
  const realAppend = sheets['명일작업'].appendRow; let k = 0;
  sheets['명일작업'].appendRow = v => { if (++k === 2) throw new Error('Service timed out'); realAppend(v); };
  let threw5 = false; try { nextWorkSave(hong.token, '2026-12-19', nw.rows.concat(nw.rows), nw.ver); } catch (e) { threw5 = true; }
  sheets['명일작업'].appendRow = realAppend;
  assert(threw5 && nextWorkGet(hong.token, '2026-12-19').rows.length >= nw.rows.length, '점검5: 저장 중 시트 오류여도 예전 작업 줄이 남음');
  // 8) 서명 탭이 길어도 맨 아래만 읽어 오늘 서명을 찾음
  const sg = sheets['서명'].rows; const filler = sg[1].slice(); filler[1] = "'2026-01-01";
  const before = sg.length; for (let i = 0; i < 500; i++) sg.splice(1, 0, filler.slice());
  const today = tbmGet(hong.token).signs;
  assert(today.length >= 1 && today.every(s => s.name) && bootstrap(hong.token).docs.signs === today.length, '점검8: 서명 ' + (before + 500) + '줄이어도 오늘 서명을 찾음');
}
// 로딩 개선 (결정 76): 메인 소화기 숫자 1분 기억, 등록·삭제·점검하면 바로 새로
{
  NOW.d = new Date('2026-12-21T09:00:00+09:00'); CacheService.getScriptCache().remove('pinlock_all');
  const h = login('1234', 'fc1', SIG); const n0 = bootstrap(h.token).fire.counts.total;
  feAdd(h.token, { floor: '1F', store: '기억시험', count: 1 });
  assert(bootstrap(h.token).fire.counts.total === n0 + 1, '결정76: 소화기 등록하면 메인 숫자 바로 바뀜');
  const fe = feList(h.token).items.find(i => i.store === '기억시험');
  checkSubmit(fe.token, { photo: 'data:image/jpeg;base64,' + 'A'.repeat(4000), signA: 'data:image/png;base64,' + 'B'.repeat(800), signB: 'data:image/png;base64,' + 'B'.repeat(800), state: '이상없음' });
  const c = bootstrap(h.token).fire.counts; assert(c.ok + c.bad >= 1 && c.total === n0 + 1, '결정76: 점검 입력하면 메인 숫자 바로 바뀜');
  feAdd(h.token, { floor: '1F', store: '기억시험2', count: 1 }); const fe2 = feList(h.token).items.find(i => i.store === '기억시험2');
  assert(bootstrap(h.token).fire.counts.total === n0 + 2, '결정76: 하나 더 등록');
  feDelete(h.token, [fe2.id]); assert(bootstrap(h.token).fire.counts.total === n0 + 1, '결정76: 점검 안 한 소화기 삭제하면 바로 빠짐');
}
// 앱 속도 (결정 78): 직원 목록 1분 기억, 등록하면 바로 새로 · 소화기 등록이 목록도 돌려줌 · 저장 + PDF 한 번에
{
  NOW.d = new Date('2026-12-22T09:00:00+09:00'); CacheService.getScriptCache().remove('pinlock_all');
  const h = login('1234', 'sp1', SIG); auth_(h.token);
  assert(CacheService.getScriptCache().get('staff'), '결정78: 직원 목록을 기억함');
  assert(addStaff_('새직원', '8642', '기건파트', '직원').ok && login('8642', 'sp2', SIG).ok, '결정78: 직원 등록하면 기억을 지워 바로 로그인됨');
  const a = feAdd(h.token, { floor: '2F', store: '목록시험', count: 1 });
  assert(a.ok && a.added.length === 1 && a.items.some(i => i.store === '목록시험') && a.label, '결정78: 소화기 등록이 새 목록도 돌려줌');
  const g = tbmGet(h.token);
  const p = tbmSavePdf(h.token, 'data:application/pdf;base64,' + 'P'.repeat(400), g.signs.map(x => x.id), { works: [{ place: '1층', work: '한번에 저장', dept: '전방파트' }], checks: {}, meet: 'data:image/jpeg;base64,' + 'Q'.repeat(3000) });
  const g2 = tbmGet(h.token);
  assert(p.ok && g2.works[0].work === '한번에 저장' && g2.photos.meet && g2.pdf.id === p.pdf.id, '결정78: [PDF로 저장]이 저장까지 한 번에');
  // TBM 지난 날짜 열기·고치기 (11-13)
  NOW.d = new Date('2026-12-23T09:00:00+09:00'); const h2 = login('1234', 'sp3', SIG);
  const old = tbmGet(h2.token, '2026-12-22');
  assert(old.day === '2026-12-22' && old.today === '2026-12-23' && old.works[0].work === '한번에 저장' && old.signs.length === g.signs.length && old.pdf, 'TBM: 지난 날짜 열면 그날 작업 표·서명·PDF');
  assert(tbmGet(h2.token, '2027-01-05').day === '2026-12-23' && tbmGet(h2.token, 'x').day === '2026-12-23', 'TBM: 앞날·틀린 날짜는 오늘');
  assert(tbmSave(h2.token, { day: '2026-12-22', works: [{ place: '2층', work: '지난날 고침', dept: '기건파트' }], checks: {} }).ok, 'TBM: 지난 날짜 저장');
  const p2 = tbmSavePdf(h2.token, 'data:application/pdf;base64,' + 'R'.repeat(400), [], null, '2026-12-22');
  assert(tbmGet(h2.token, '2026-12-22').works[0].work === '지난날 고침' && p2.ok && tbmGet(h2.token, '2026-12-22').pdf.id === p2.pdf.id && !tbmGet(h2.token).saved, 'TBM: 지난 날짜만 바뀌고 오늘은 그대로');
}

// 점검 결과 고침 (결정 80)
{
  const { files: F } = require('./mock_env.js');
  const cache = CacheService.getScriptCache();
  // PIN 계정별 잠금: 6시간 안에 1차 5분 → 2차 15분 → 3차 60분
  NOW.d = new Date('2026-12-23T09:00:00+09:00'); cache.remove('pinfail_staff_S001'); cache.remove('pinlock_staff_S001'); cache.remove('pinlocks_staff_S001');
  const lockOnce = () => { for (let i = 0; i < 5; i++) _rawLogin('0000', 'b' + i, null, 'S001'); };
  lockOnce(); const m1 = _rawLogin('1234', 'x1', SIG, 'S001').error; cache.remove('pinlock_staff_S001');
  lockOnce(); const m2 = _rawLogin('1234', 'x2', SIG, 'S001').error; cache.remove('pinlock_staff_S001');
  lockOnce(); const m3 = _rawLogin('1234', 'x3', SIG, 'S001').error;
  assert(/5분 동안/.test(m1) && /15분 동안/.test(m2) && /60분 동안/.test(m3), '결정80·보안: 계정 잠금 5분→15분→60분 (' + m1 + ' / ' + m2 + ' / ' + m3 + ')');
  cache.remove('pinlock_staff_S001'); cache.remove('pinlocks_staff_S001');
  const h = login('1234', 'x4', SIG); assert(h.ok, '결정80: 잠금이 풀리면 다시 로그인');
  // 앱 연결 키는 로그인 비밀키와 따로
  const P = PropertiesService.getScriptProperties();
  const lk = P.getProperty('LINK_KEY');
  assert(lk && lk !== P.getProperty('HUB_KEY'), '결정80: 앱 연결 키(LINK_KEY)가 로그인 비밀키와 다름');
  global.ContentService = { MimeType: { JSON: 1 }, createTextOutput: t => ({ getContent: () => t, setMimeType() { return this; } }) };
  assert(!JSON.parse(api_({ api: 'summary', key: P.getProperty('HUB_KEY') }).getContent()).ok, '결정80: 로그인 비밀키로는 요약을 못 받음');
  assert(JSON.parse(api_({ api: 'summary', key: lk }).getContent()).ok, '결정80: 연결 키로 요약 받음');
  P.setProperty('LINK_KEY', 'new-key'); assert(auth_(h.token), '결정80: 연결 키를 바꿔도 로그인 표는 그대로');
  // 다시 입력할 때 새 파일 저장이 실패하면 옛 파일은 휴지통에 가지 않음
  const fe = feList(h.token).items[0];
  const pic = 'data:image/jpeg;base64,' + 'A'.repeat(4000), sg = 'data:image/png;base64,' + 'B'.repeat(800);
  checkSubmit(fe.token, { photo: pic, signA: sg, signB: sg, state: '이상없음', overwrite: true });
  const trashed0 = Object.values(F).filter(f => f.trashed).length;
  const realSave = saveBlob_; let n = 0;
  globalThis.saveBlob_ = function () { if (++n === 2) throw new Error('Drive 오류'); return realSave.apply(null, arguments); };
  let threw = false; try { checkSubmit(fe.token, { photo: pic, signA: sg, signB: sg, state: '이상없음', overwrite: true }); } catch (e) { threw = true; }
  globalThis.saveBlob_ = realSave;
  assert(threw && Object.values(F).filter(f => f.trashed).length === trashed0, '결정80: 새 파일 저장 중 오류면 옛 점검 사진은 그대로');
  assert(checkSubmit(fe.token, { photo: pic, signA: sg, signB: sg, state: '이상없음', overwrite: true }).ok && Object.values(F).filter(f => f.trashed).length === trashed0 + 3, '결정80: 성공하면 그때 옛 파일 3개 휴지통');
  // 밖에서 부를 수 있는 함수(이름이 _로 안 끝남)는 정한 것만 — 시트 메뉴·예약 함수는 모두 _
  const pub = [...fs.readFileSync(require('path').join(__dirname, '..', 'src', 'Code.gs'), 'utf8').matchAll(/^function\s+([A-Za-z0-9$]+)\s*\(/gm)].map(m => m[1]).filter(x => !/_$/.test(x));
  const ALLOWED = ['adminStaff', 'adminSetToast', 'adminSetMenu', 'adminStaffSave', 'adminStaffPin', 'adminStaffRemove', 'onOpen', 'doPost', 'doGet', 'include', 'loginNames', 'login', 'signToday', 'bootstrap', 'tbmGet', 'tbmSave', 'tbmSavePdf', 'nextWorkGet', 'nextWorkSave', 'attGet', 'attPut', 'attFix', 'attHoliday', 'attPart', 'attRole', 'attRemove', 'feList', 'feAdd', 'feDelete', 'labelSave', 'feStatus', 'feDetail', 'checkInit', 'checkSubmit', 'ehList', 'ehStoreSave', 'ehStoreDelete', 'ehSave', 'ehDelete', 'ehPrinted', 'ehImport', 'ehAll', 'csHome', 'csSiteSave', 'csSiteEnd', 'csItemsSave', 'csGet', 'csSave', 'csSavePdf', 'logGet', 'logSave', 'logSavePdf', 'logAir'];
  const extra = pub.filter(x => ALLOWED.indexOf(x) === -1);
  assert(!extra.length, '결정80: 밖에서 부를 수 있는 함수는 화면용으로 정한 것만 ' + extra.join(', '));
}

// 직원 삭제 (결정 86): 사용여부 N, 줄은 남김, 바로 로그인·기기 표 막힘, PIN 다시 쓸 수 있음, 같은 이름은 staff_id로
{
  NOW.d = new Date('2026-12-23T09:00:00+09:00'); CacheService.getScriptCache().remove('pinlock_all');
  assert(addStaff_('삭제시험', '9753', '기건파트', '직원').ok, '결정86: 지울 직원 등록');
  const lg = login('9753', 'del1', SIG); assert(lg.ok && auth_(lg.token), '결정86: 지우기 전 로그인됨');
  const f = findStaff_('삭제시험'); assert(f.ok, '결정86: 이름으로 찾음');
  const n0 = readTable_('직원').rows.length;
  assert(removeStaff_(f.staff['staff_id']).ok, '결정86: 삭제');
  const row = readTable_('직원').rows.filter(r => r['staff_id'] === f.staff['staff_id'])[0];
  assert(readTable_('직원').rows.length === n0 && row['사용여부'] === 'N', '결정86: 줄은 남기고 사용여부만 N');
  assert(!login('9753', 'del2', SIG).ok, '결정86: 삭제한 직원은 PIN 로그인 안 됨');
  let blocked = false; try { blocked = !auth_(lg.token); } catch (e) { blocked = true; }
  assert(blocked, '결정86: 쓰던 기기 표도 바로 막힘');
  assert(!removeStaff_(f.staff['staff_id']).ok && !findStaff_('삭제시험').ok, '결정86: 이미 지운 직원은 다시 못 찾음');
  assert(addStaff_('새삭제시험', '9753', '전방파트', '직원').ok, '결정86: 지운 직원의 PIN은 다시 쓸 수 있음');
  assert(addStaff_('같은이름', '1470', '전방파트', '직원').ok && addStaff_('같은이름', '2580', '기건파트', '직원').ok, '결정86: 같은 이름 둘 등록');
  const twin = findStaff_('같은이름'); assert(!twin.ok && /staff_id/.test(twin.error), '결정86: 같은 이름이면 staff_id로 고르라고 함');
  const sid = readTable_('직원').rows.filter(r => r['이름'] === '같은이름')[1]['staff_id'];
  assert(findStaff_(sid.toLowerCase()).ok && findStaff_(sid).staff['파트명'] === '기건파트', '결정86: staff_id(소문자도)로 찾음');
}

// 출근현황 (WS_출근현황 15.3.19, 결정 88) — 가짜 이름만 씀 (실제 직원 이름은 저장소에 올리지 않음)
{
  NOW.d = new Date('2026-11-07T09:00:00+09:00'); CacheService.getScriptCache().remove('pinlock_all');
  const tk = (n, pin) => { addStaff_(n, pin, '시험파트', '직원'); return login(pin, 'at-' + n, SIG).token; };
  const boss = login('1234', 'at-boss', SIG).token;   // 홍길동 = 직원 탭 역할 소장
  const chong = tk('총무가짜', '3101'), night = tk('야간가짜', '3102'), day = tk('주간가짜', '3103');
  const D = (fill, set) => { const a = Array(30).fill(fill); Object.keys(set || {}).forEach(k => a[k - 1] = set[k]); return a; };
  const ROWS = [
    { sec: '관리', role: '소장', name: '홍길동', days: D('', { 1: '휴' }) },
    { sec: '관리', role: '총무', name: '총무가짜', days: D('') },
    { sec: '전기방재', role: '교대', name: '야간가짜', days: D('', { 7: '야', 8: '비' }) },
    { sec: '전기방재', role: '기사', name: '주간가짜', days: D('', { 8: 'A반' }) },
    { sec: '기계건축', role: '기사', name: '', days: D('') },
    { sec: '기계건축', role: '주임', name: '병가가짜', days: D('병가') }
  ];
  let g = attGet(boss, '2026-11-07');
  assert(g.ok && g.people.length === 0 && g.canBoss && !g.canFix, '결정88: 올리기 전엔 빈 화면, 소장은 올릴 수 있음');
  assert(!attPut(day, '2026-11', ROWS).ok, '결정88: 대표가 아닌 직원은 엑셀 못 올림');
  assert(!attPut(chong, '2026-13', ROWS).ok, '결정88: 잘못된 달 거부');
  const XL = 'data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,' + 'A'.repeat(400);
  assert(!attPut(chong, '2026-11', ROWS, XL).ok, '결정88·보안: 빈 달에 엑셀 직책만으로 총무 행세하면 거절');
  assert(attPut(boss, '2026-11', ROWS, XL).count === 6, '결정88: 소장은 빈 달 처음 올리기 가능 · 6줄');
  assert(Object.values(files).some(f => f.name === '2026-11_근무스케줄.xlsx'), '결정88: 원본 엑셀 드라이브 보관');
  g = attGet(day, '2026-11-07');
  const v = n => g.people.find(x => x.name === n).v;
  assert(g.people.length === 6 && g.people[4].name === '' && v('야간가짜') === '야' && v('병가가짜') === '병가', '결정88: 7일 상태 · 공석 줄');
  assert(g.ju[6] === 3 && g.ju[7] === 3 && g.ju[0] === 3, '결정88: 주간 인원 = 출근·A반 (병가·야·휴 빼고) ' + g.ju.slice(0, 8));
  assert(g.months.join() === '2026-11' && g.upBy === '홍길동', '결정88: 달 목록 · 올린 사람');
  assert(!g.canFix && !g.canBoss, '결정88: 주간 직원은 못 고침');
  assert(attGet(night, '2026-11-07').canFix && attGet(night, '2026-11-08').canFix && !attGet(night, '2026-11-10').canFix, '결정88: 야간 근무자는 그날·다음 날 아침만 고침');
  assert(!attFix(day, '2026-11-07', '주간가짜', '휴').ok, '결정88: 권한 없으면 고치기 거부');
  assert(!attFix(night, '2026-11-07', '주간가짜', 'X').ok && !attFix(night, '2026-11-07', '없는사람', '휴').ok, '결정88: 없는 상태·이름 거부');
  g = attFix(night, '2026-11-07', '주간가짜', '휴');
  const p = g.people.find(x => x.name === '주간가짜');
  assert(g.ok && p.v === '휴' && p.raw === '' && p.fix.by === '야간가짜', '결정88: 야간 근무자가 그날 상태 고침');
  assert(readTable_('근무변경').rows.length === 1 && readTable_('근무변경').rows[0]['날짜'] === '2026-11-07', '결정88: 근무변경 줄 (날짜 글자 그대로)');
  assert(attPut(boss, '2026-11', ROWS).ok && readTable_('근무표').rows.filter(r => r['삭제여부'] === 'Y').length === 6, '결정88: 같은 달 다시 올리면 예전 줄 삭제여부 Y');
  assert(attGet(day, '2026-11-07').people.find(x => x.name === '주간가짜').v === '휴', '결정88: 다시 올려도 고친 값 유지');
  assert(attFix(chong, '2026-11-07', '주간가짜', '(되돌림)').people.find(x => x.name === '주간가짜').v === '', '결정88: 엑셀 값으로 되돌리기');
  assert(!attHoliday(day, '주간가짜', ['토']).ok, '결정88: 기본 휴일은 대표만');
  g = attHoliday(chong, '주간가짜', ['일', '토', '토', 'X'], '2026-11-07');
  const q = g.people.find(x => x.name === '주간가짜');
  assert(g.ok && q.hol === '일,토' && q.v === '휴', '결정88: 기본 휴일 토·일 → 빈 칸인 토요일(7일)은 휴');
  assert(attGet(day, '2026-11-08').people.find(x => x.name === '주간가짜').v === 'A반', '결정88: 엑셀에 값이 있으면(8일 A반) 엑셀 값이 먼저');
  assert(attHoliday(boss, '주간가짜', [], '2026-11-07').people.find(x => x.name === '주간가짜').v === '', '결정88: 기본 휴일 비우면 다시 출근');
  assert(attGet(day, '').date === '2026-11-07', '결정88: 날짜 비우면 오늘 근무일');
  assert(attPut(chong, '2026-12', ROWS).ok, '결정88·보안: 직전 달(2026-11) 총무는 다음 달(2026-12) 첫 올리기 허용');
  assert(!attPut(chong, '2027-02', ROWS).ok, '결정88·보안: 직전 달(2027-01)이 비어 있으면 이전 총무라도 거절');
}
// 출근현황으로 로그인 나누기 (결정 92) — 위 결정88 시험의 11월 근무표 그대로 씀
{
  const C = CacheService.getScriptCache(); C.remove('pinlock_all');
  const at = (iso, pin, sig) => { NOW.d = new Date(iso); return login(pin, 'lm-' + pin + iso, sig); };
  let r = at('2026-11-11T10:00:00+09:00', '3103');
  assert(r.needSign, '결정92: 주간 출근(빈칸) → PIN + 서명');
  r = at('2026-11-08T10:00:00+09:00', '3103');
  assert(r.ok && !r.needSign, '결정92: A반 → 서명 없이 PIN만');
  r = at('2026-11-08T07:30:00+09:00', '3102');
  assert(r.ok && !r.needSign, '결정92: 전날 야간 근무자는 다음 날 오전 9시 전엔 「비」여도 PIN만');
  r = at('2026-11-08T10:00:00+09:00', '3102');
  assert(r.ok && !r.needSign && !r.blocked && !bootstrap(r.token).needSign, '결정92·휴일접속: 비 → TBM·서명 없이 PIN만으로 접속');
  r = at('2026-11-01T10:00:00+09:00', '1234');
  assert(r.ok && !r.needSign, '결정92: 소장은 휴무일에도 로그인(PIN만)');
  r = at('2026-11-12T10:00:00+09:00', '5678');
  assert(r.needSign, '결정92: 근무표에 없는 직원 → 예전처럼 PIN + 서명');
  r = at('2026-11-13T10:00:00+09:00', '3103', SIG); assert(r.ok, '결정92: 주간 직원 서명하고 로그인');
  const boss = at('2026-11-13T10:05:00+09:00', '3101').token || at('2026-11-13T10:05:00+09:00', '3101', SIG).token;
  attFix(boss, '2026-11-13', '주간가짜', '휴');
  const bh = bootstrap(r.token), lh = at('2026-11-13T10:10:00+09:00', '3103');
  assert(bh.ok && !bh.needSign && lh.ok && !lh.needSign && !lh.blocked, '결정92·휴일접속: 그날 휴로 고쳐도 기기 표·PIN 모두 TBM·서명 없이 접속');
  attFix(boss, '2026-11-13', '주간가짜', '야');
  r = at('2026-11-13T10:12:00+09:00', '3103'); assert(r.ok && !bootstrap(r.token).needSign, '결정92: 야로 고치면 PIN만, 메인에서도 서명 안 물음');
}

// 직원 PIN 바꾸기 (결정 94): 새 PIN으로 로그인, 옛 PIN·옛 기기 표는 막힘, 남의 PIN은 거부
{
  NOW.d = new Date('2026-12-24T09:00:00+09:00'); CacheService.getScriptCache().remove('pinlock_all');
  assert(addStaff_('핀변경', '3691', '기건파트', '직원').ok, '결정94: 직원 등록');
  const lg = login('3691', 'pin1', SIG); assert(lg.ok, '결정94: 옛 PIN 로그인');
  const id = findStaff_('핀변경').staff['staff_id'];
  assert(!changePin_(id, '12a4').ok, '결정94: 숫자 4자리 아니면 거부');
  assert(!changePin_(id, '1234').ok, '결정94: 다른 직원 PIN은 거부');
  assert(changePin_(id, '3691').ok, '결정94: 자기 PIN 그대로 다시 넣기는 됨');
  assert(changePin_(id, '4826').ok, '결정94: PIN 바꿈');
  assert(!login('3691', 'pin2', SIG).ok, '결정94: 옛 PIN은 로그인 안 됨');
  assert(login('4826', 'pin3', SIG).ok, '결정94: 새 PIN으로 로그인');
  let blocked = false; try { blocked = !auth_(lg.token); } catch (e) { blocked = true; }
  assert(blocked, '결정94: 쓰던 기기 표는 로그아웃');
}

// 전열필증 (결정 96): 매장·기기 추가 · 관리번호 자동 · 편집 · 삭제 · 출력 · QR 보기 · 엑셀 가져오기
{
  NOW.d = new Date('2026-12-26T09:00:00+09:00'); CacheService.getScriptCache().remove('pinlock_all');
  const tk = login('4826', 'eh1', SIG).token;
  // 엑셀 가져오기 (관리대장과 같은 모양의 작은 표)
  const blk = (floor, store, rows) => [['', '', '', '', '', '', '', '층 : ' + floor], ['', '', '', '', '', '', '', store], [],
    ['No', '관리번호', '기기명', '사용처', '용량(W)', '제조사', '관리책임자', '', '승인일자 '], ['', '', '', '', '', '', '정', '부']].concat(rows.map((r, i) => [String(i + 1)].concat(r)));
  const xl = {
    '전열기 관리대장(원본)': [['No', '관리번호']],
    'B1F': blk('B1', '고디바', [['B1-13-1', '온수기', '사용처', '3200W', 'FETCO', '지하1층파트리더', '매장관리자', '2019.11.30'], ['B1F-13-2', '커피머신', '', '2,300', '코퍼스트(폐기)', '지하1층파트리더', '매장관리자', '폐기 23.02.01']])
      .concat(blk('B1', '고디바', [['', '냉장고', '', '78', '', '지하1층파트리더', '매장관리자', '24.08,29']]))
      .concat(blk('B1', '조말론', [['B1-13-1', '선풍기', '', '45', '', '지하1층파트리더', '', '2015.3.18'], ['', '', '', '', '', '', '', '']])),
    '1F': blk('1', '발렌티노', [['1F-1-1', '온풍기', '', '3000', '㈜위닉스', '1층파트리더', '매장관리자', '2014.12.26'], ['1F-1-4', '커피머신', '', '1560', '', '1층파트리더', '매장관리자', '2015.02.02']])
  };
  const pre = ehImport(tk, xl, false);
  assert(pre.ok && pre.check.items === 6 && pre.check.stores === 3, '전열: 가져오기 미리 셈 (매장 3 · 기기 6, 나뉜 매장 합침)');
  assert(pre.check.renumbered === 2 && pre.check.gone === 1 && pre.check.bfix === 1, '전열: 새 번호 2(빈 번호·겹친 번호) · 폐기 1 · B1F→B1 1');
  assert(!sheets['전열기기'] || sheets['전열기기'].rows.length === 1, '전열: 미리 셈은 저장 안 함');
  let r = ehImport(tk, xl, true); assert(r.ok && r.floor === '1F' && r.stores[0].name === '발렌티노', '전열: 가져오기 저장');
  assert(!ehImport(tk, xl, true).ok, '전열: 두 번째 가져오기는 막음');
  const b1 = ehList(tk, 'B1');
  const gd = b1.stores.find(s => s.name === '고디바'), jm = b1.stores.find(s => s.name === '조말론');
  assert(gd.no === 13 && gd.items.map(i => i.no).join() === 'B1-13-1,B1-13-3', '전열: 고디바 매장번호 13 · 폐기는 빠짐 · 빈 번호는 다음 순번 ' + gd.items.map(i => i.no));
  assert(jm.no === 14 && jm.items[0].no === 'B1-14-1', '전열: 겹친 번호(B1-13-1)는 새 매장번호로 ' + jm.items[0].no);
  assert(gd.items[0].w === '3200' && gd.items[0].date === '2019-11-30' && gd.items[1].date === '2024-08-29', '전열: 용량 W 빼기 · 날짜 모양 맞춤');
  assert(b1.floors.find(f => f.code === 'B1').items === 3 && b1.floors.find(f => f.code === '1F').stores === 1, '전열: 층별 개수');
  // 기기 추가 · 편집 (기기명·용량·제조사 빈칸 허용)
  assert(!ehSave(tk, { esId: gd.id, name: 'a', w: '열', m1: 'x', date: '2026-12-26' }).ok, '전열: 용량 숫자 아니면 거부');
  assert(!ehSave(tk, { esId: gd.id, name: 'a', w: '10', m1: 'x', date: '26.12.26' }).ok, '전열: 날짜 모양 거부');
  r = ehSave(tk, { esId: gd.id, name: '전기포트', w: '1,500W', maker: '필립스', m1: '지하1층파트리더', m2: '매장관리자', date: '2026-12-26' });
  assert(r.ok && r.saved === 'B1-13-4', '전열: 다음 순번 (지운 B1-13-2도 건너뜀) ' + r.saved);
  const kettle = r.stores.find(s => s.name === '고디바').items.find(i => i.no === 'B1-13-4');
  assert(kettle.w === '1500' && /^[2-9a-km-np-z]{12}$/.test(kettle.token), '전열: 용량 숫자 · QR 12자리');
  ehPrinted(tk, [kettle.id], 'B1');
  const one = x => x.stores.find(s => s.name === '고디바').items.find(i => i.id === kettle.id);
  const opt = ehSave(tk, { esId: gd.id, name: '', w: '', maker: '', m1: '지하1층파트리더', date: '2026-12-26' });
  const optItem = opt.stores.find(s => s.name === '고디바').items.find(i => i.no === opt.saved);
  assert(opt.ok && optItem && optItem.name === '' && optItem.w === '' && optItem.maker === '', '전열: 기기명·용량·제조사 비어도 저장됨 ' + opt.saved);
  ehDelete(tk, [optItem.id], 'B1');
  r = ehSave(tk, { id: kettle.id, name: '전기포트2', w: '1500', maker: '필립스', m1: '지하1층파트리더', m2: '매장관리자', date: '2026-12-26' });
  assert(one(r).printed, '전열: 필증에 없는 칸(기기명) 고치면 출력 표시 그대로');
  r = ehSave(tk, { id: kettle.id, name: '전기포트2', w: '1800', maker: '필립스', m1: '지하1층파트리더', m2: '매장관리자', date: '2026-12-26' });
  assert(!one(r).printed, '전열: 용량 고치면 다시 「미출력」');
  // 매장 추가 · 이름 · 삭제
  assert(!ehStoreSave(tk, { floor: 'B1', name: '고디바' }).ok, '전열: 같은 층 같은 매장 이름 거부');
  assert(!ehStoreSave(tk, { floor: '7F', name: 'x' }).ok, '전열: 없는 층 거부');
  r = ehStoreSave(tk, { floor: 'B1', name: '새매장' }); const nw = r.stores.find(s => s.name === '새매장');
  assert(nw && nw.no === 15, '전열: 새 매장번호 = 층에서 가장 큰 번호 + 1');
  r = ehSave(tk, { esId: nw.id, name: '선풍기', w: '40', m1: '지하1층파트리더', date: '2026-12-26' }); assert(r.saved === 'B1-15-1', '전열: 새 매장 첫 기기 B1-15-1');
  r = ehStoreSave(tk, { id: nw.id, name: '새매장2' }); assert(r.stores.some(s => s.name === '새매장2'), '전열: 매장 이름 바꾸기');
  assert(readTable_('전열기기').rows.find(x => x['관리번호'] === 'B1-15-1')['매장명'] === '새매장2', '전열: 기기의 매장명도 바뀜');
  r = ehStoreDelete(tk, nw.id); assert(r.count === 1 && !r.stores.some(s => s.id === nw.id), '전열: 매장 삭제 = 기기도 삭제');
  assert(ehStoreSave(tk, { floor: 'B1', name: '또새매장' }).stores.find(s => s.name === '또새매장').no === 16, '전열: 지운 매장번호는 다시 안 씀');
  assert(!ehStoreSave(tk, { floor: 'POPUP', name: '기한없는팝업' }).ok, '전열: POPUP 매장 사용기한 없으면 거부');
  r = ehStoreSave(tk, { floor: 'POPUP', name: '팝업매장', pStart: '2026-12-01', pEnd: '2099-12-31' }); const pp = r.stores.find(s => s.name === '팝업매장');
  const ppSaved = ehSave(tk, { esId: pp.id, name: '다리미', w: '1600', m1: '5F 파트리더', date: '2026-12-26' });
  assert(ppSaved.saved === 'POPUP-1-1', '전열: POPUP 번호 POPUP-1-1');
  const ppItem = ppSaved.stores.find(s => s.id === pp.id).items[0];
  const pvOk = ehView_(ppItem.token);
  assert(pvOk.ok && pvOk.item.pEnd === '2099-12-31', '전열: POPUP 기한 내 QR 정상 확인');
  ehStoreSave(tk, { id: pp.id, name: '팝업매장', pStart: '2020-01-01', pEnd: '2020-01-31' });
  const pvExp = ehView_(ppItem.token);
  assert(!pvExp.ok && pvExp.expired === true && /사용기한이 지나/.test(pvExp.error), '전열: POPUP 기한 만료 시 QR 사용불가');
  ehStoreSave(tk, { id: pp.id, name: '팝업매장', pStart: '2026-12-01', pEnd: '2099-12-31' });
  // QR 필증 보기 · 삭제
  const v = ehView_(kettle.token); assert(v.ok && v.item.no === 'B1-13-4' && v.item.store === '고디바' && !v.item.token, '전열: QR 필증 정보 (로그인 없음)');
  assert(!ehView_('bad!').ok && !ehView_('zzzzzzzzzzzz').ok, '전열: 이상한·없는 QR 거부');
  {
    let html = '';
    const chain = { setTitle() { return chain; }, addMetaTag() { return chain; }, setXFrameOptionsMode() { return chain; } };
    global.HtmlService = Object.assign(global.HtmlService || {}, { XFrameOptionsMode: { ALLOWALL: 'ALLOWALL' }, createHtmlOutputFromFile: () => ({ getContent: () => '' }),
      createHtmlOutput(s) { html = s; return chain; } });
    doGet({ parameter: { eh: kettle.token } }); assert(/B1-13-4/.test(html) && /시설소장/.test(html), '전열: ?eh= 주소로 필증 화면');
    doGet({ parameter: { eh: '<x>' } }); assert(/올바르지 않습니다/.test(html) && html.indexOf('<x>') === -1, '전열: 이상한 ?eh= 값은 화면에 그대로 안 나옴');
  }
  r = ehDelete(tk, gd.items.map(i => i.id).concat([kettle.id]), 'B1');
  assert(r.count === 3 && !r.stores.find(s => s.name === '고디바').items.length, '전열: 필증 일괄 삭제 ' + r.count);
  const dv = ehView_(kettle.token); assert(!dv.ok && /삭제된 필증/.test(dv.error), '전열: 지운 필증 QR은 「삭제된 필증」');
  // 많이 고칠 때(6줄 이상) 표 한 번에 다시 쓰기
  for (let i = 0; i < 6; i++) ehSave(tk, { esId: pp.id, name: '기기' + i, w: '10', m1: 'x', date: '2026-12-26' });
  const ids = ehList(tk, 'POPUP').stores[0].items.map(i => i.id);
  r = ehPrinted(tk, ids, 'POPUP'); assert(r.count === 7 && r.stores[0].items.every(i => i.printed), '전열: 7대 출력 표시 (한 번에 쓰기)');
  assert(readTable_('전열기기').rows.every(x => x['eh_id'] && x['qr_token']), '전열: 한 번에 다시 써도 다른 줄 그대로');
  assert(sheets['전열기기'].rows.slice(1).every(row => row.every(c => typeof c === 'string')), '전열: 시트 값은 모두 글자 (결정 54)');
  // 엑셀 칸 서식 「매장명 : 」 빼기 · 다른 층 번호(B1 매장에 2F-1-x)는 새 번호, 매장번호도 그 층 번호로만
  const px = ehParse_({ 'B1F': [['층 : B1'], ['매장명 : 알렉산드르'], ['No', '관리번호', '기기명'], ['1', '2F-1-1', '가'], ['2', '2F-1-2', '나'], ['3', 'B1F-58-1', '다'], ['4', '', '라']] });
  assert(px.stores[0].name === '알렉산드르' && px.stores[0].no === 58, '전열: 「매장명 :」 빠짐 · 매장번호 58 (2F 번호 무시)');
  assert(px.items.map(x => x.no).join() === 'B1-58-2,B1-58-3,B1-58-1,B1-58-4', '전열: 다른 층 번호는 B1-58- 다음 순번 ' + px.items.map(x => x.no));
  // 새 양식(2026-11): 「층 :」·「매장명 :」 옆 칸에 값, 사용처 열, 관리번호 열이 없는 쪽도 있음
  const pn = ehParse_({ 'B3F': [['전열기  관리대장 (2026)'], ['', '', '층 :', ' B3'], ['', '', '매장명 :', '검품장'], [], ['No', '관리번호', '기기명', '사용처', '용량(W)', '제조사', '관리책임자', '', '승인일자 '], ['', '', '', '', '', '', '정', '부'],
    ['1', 'B3F-1-1', '라디에이터', '검품장', '2500', 'S-LINE', '지원매니져', '검품장관리자', '2014.11.22'], ['2', '', '', '검품장'],
    ['', '', '층 :', ' B3'], ['', '', '매장명 :', '구내매점'], ['No', '기기명', '사용처', '용량(W)'], ['1', '냉장고', '구내매점', '78']] });
  assert(pn.stores.map(s => s.name + s.no).join() === '검품장1,구내매점2' && pn.items.map(x => x.no).join() === 'B3-1-1,B3-2-1' && pn.items[0].m2 === '검품장관리자' && pn.items.length === 2,
    '전열: 새 양식 (매장명 옆 칸 · 빈 줄 건너뜀 · 관리번호 열 없으면 새 번호) ' + pn.stores.map(s => s.name) + ' ' + pn.items.map(x => x.no));
  // 2026-12 엑셀(기존 관리대장) 오타 8가지
  const H = ['No', '관리번호', '기기명', '사용처', '용량(W)', '제조사', '관리책임자', '', '승인일자'];
  const L = (f, n) => [['', '', '층 :', f], ['', '', '매장명 :', n], H];
  const ex = ehParse_({
    'B1F': [].concat(L('B1', '알렉산드르'), [['No', '', '기기명', '사용처', '용량(W)'], ['1', 'B1F-58-1', '전기주전자', '알렉산드르', '1.200W'], ['2', 'B1F-58-2', '', '알렉산드르'], ['3', 'B1F-58-553', '', '알렉산드르']],   // 관리번호 머리칸 빔 · 번호만 있는 빈 줄
      L('B1', '노아스'), [['', 'B1-57-46', '전기 주전자', '노아스', '1000', '', '', '', '2024.0.1.13'], ['2', 'B1-57-47', '냉장고', '노아스', '1.5kW', '', '', '', '20.25.09.03'], ['3', 'B1-57-48', '오븐', '노아스', '2,000', '', '', '', '20224.08.20']]),   // No 빔 · kW · 날짜 오타
    '1F': [].concat(L('1F', '샤넬'), [['1', '1F-5-1', '가습기', '루이비통', '500'], ['2', '1F-5-2', '조명', '루이비통', '600']], L('1F', ''), [['1', '1F-9-1', '히터', '라콘차', '700']],
      L('1F', '시셜사무실'), [['1', '1F-3-1', '난로', '시설사무실', '800'], ['2', '1F-3-2', '선풍기', '', '40']], L('1F', '더페어링'), [['1', '1F-8-1', '오븐', '더페어링', '900'], ['2', '1F-8-2', '냉장고', '더 페어링', '90']]),
    '6F': [].concat(L('6F', '두레'), [['1', '6F-4-1', '냉각기', '두레', '300']], L('6F', '다른집'), [['1', '6F-5-1', '냉장고', '다른집', '400']], L('6F', '빈집'), [['1', '6F-6-1', '', '빈집']])
  });
  const nm = ex.stores.map(s => s.floor + s.name).join();
  assert(nm === 'B1알렉산드르,B1노아스,1F루이비통,1F라콘차,1F시설사무실,1F더페어링,6F두레,6F다른집', '전열: 샤넬 머리글 아래 루이비통 → 루이비통 · 빈 매장명 → 사용처 · 오타 시셜 → 시설 · 사용처 두 가지면 그대로 · 기기 없는 빈집 뺌 ' + nm);
  assert(ex.items.filter(x => x.store === 0).map(x => x.no).join() === 'B1-58-1', '전열: 관리번호 머리칸 빈 쪽도 번호 그대로 읽고, 번호만 있는 빈 줄은 뺌 ' + ex.items.filter(x => x.store === 0).map(x => x.no));
  assert(ex.items.filter(x => x.store === 1).map(x => x.no + ':' + x.w + ':' + x.date).join() === 'B1-57-46:1000:2024-01-13,B1-57-47:1500:2025-09-03,B1-57-48:2000:2024-08-20', '전열: No 빈칸 줄 살림 · kW→W · 날짜 오타 바로잡기 ' + ex.items.filter(x => x.store === 1).map(x => x.no + ':' + x.w + ':' + x.date));
  assert(ex.items[0].w === '1200' && ex.check.blank === 3 && ex.check.kw === 2 && ex.check.dateFix === 3 && ex.check.fixes.length === 3 && ex.check.emptyStores === 1, '전열: 검사 숫자 ' + JSON.stringify([ex.check.blank, ex.check.kw, ex.check.dateFix, ex.check.fixes, ex.check.emptyStores]));
  const xx = ehParse_({ '6F': [].concat(L('6F', '두레'), [['1', '6F-4-1', '냉각기', '두레', '300']], L('6F', '다른집'), [['1', '6F-5-1', '냉장고', '다른집', '400']]) }, ['6F|두레']);
  assert(xx.stores.length === 1 && xx.stores[0].name === '다른집' && xx.items.length === 1 && xx.items[0].store === 0 && xx.check.excluded === 1 && xx.check.list.length === 2, '전열: 고른 매장 제외 (회색 6F 매장) ' + JSON.stringify(xx.check));
}

// 공사장 점검 (결정 100): 현장 · 기본 항목 9개 · 저장(점검자·시각 자동, 사진) · PDF 날짜별·현장별 · 관리자만 기본 항목
{
  NOW.d = new Date('2026-12-28T10:00:00+09:00'); CacheService.getScriptCache().remove('pinlock_all');
  assert(addStaff_('공사관리', '3141', '전방파트', '관리자').ok && addStaff_('공사직원', '2718', '기건파트', '직원').ok, '공사: 직원 등록');
  const ad = login('3141', 'cs1', SIG).token, st = login('2718', 'cs2', SIG).token;
  let hm = csHome(st); assert(hm.ok && hm.items.length === 9 && !hm.admin && hm.day === '2026-12-28', '공사: 기본 항목 9개 · 직원은 관리자 아님');
  assert(csHome(ad).admin, '공사: 관리자');
  assert(csHome(st).items.filter(x => x.use).map(x => x.t).join() === '정리정돈·통로,안전수칙 위반', '공사: 처음 「점검에 넣기」는 정리정돈·통로 · 안전수칙 위반');
  assert(csGet(st, '', 'x').ok === false, '공사: 없는 현장');
  sheets['공사점검'].rows[0].pop(); csHome(st);
  assert(sheets['공사점검'].rows[0].slice(-1)[0] === '회차', '공사: 예전 탭에 「회차」 열 붙임');
  assert(csHome(login('1234', 'cs0', SIG).token).admin, '공사: 소장도 기본 항목 고침');
  assert(!csSiteSave(st, { name: '' }).ok, '공사: 현장 이름 없으면 거부');
  let r = csSiteSave(st, { name: '5F 리모와', work: '매장 철거', co: '대성' }); assert(r.ok && r.sites.length === 1, '공사: 현장 추가');
  assert(!csSiteSave(st, { name: '5F 리모와' }).ok, '공사: 같은 이름 거부');
  const site = r.sites[0].id;
  let g = csGet(st, '', site); assert(g.ok && g.round === 1 && g.items.map(x => x.t).join() === '정리정돈·통로,안전수칙 위반' && !g.check, '공사: 새 오후점검은 「점검에 넣기」 2개만');
  assert(!csItemsSave(ad, hm.items.map(x => ({ t: x.t, d: x.d, use: false }))).ok, '공사: 「점검에 넣기」 0개는 거부');
  // 예전 탭: 「점검사용」 열이 없으면 붙이고 정리정돈·통로 · 안전수칙 위반만 Y
  const ih = sheets['공사점검항목'].rows; const uc = ih[0].indexOf('점검사용'); ih.forEach(r => r.splice(uc, 1)); csHome(st);
  assert(sheets['공사점검항목'].rows[0].slice(-1)[0] === '점검사용' && csHome(st).items.filter(x => x.use).length === 2, '공사: 예전 탭에 「점검사용」 열 붙임 · 2개만 Y');
  assert(csItemsSave(ad, hm.items.map(x => ({ t: x.t, d: x.d, use: true }))).ok && csHome(st).items.every(x => x.use), '공사: 관리자 「점검에 넣기」 바꿈 (아래 시험은 9개 모두)');
  g = csGet(st, '', site); assert(g.items.length === 9, '공사: 9개 모두 넣으면 9개');
  const pic = 'data:image/jpeg;base64,' + 'P'.repeat(3000);
  g.items[0].st = '양호'; g.items[0].photos = [{ data: pic, at: '10:01' }, { data: pic, at: '10:02' }];
  g.items[3].st = '미흡'; g.items[3].memo = '감지기 덮개';
  g.items[1].photos = [{ id: 'file1', at: '09:00' }];   // 남의 파일 id는 안 받음
  g.items.push({ t: '추가 항목', d: '', st: '해당없음', photos: [], extra: true });
  r = csSave(st, g.date, site, g.items);
  assert(r.ok && r.items[0].length === 2 && r.items[1].length === 0 && r.check.by === '공사직원' && r.check.bad === 1 && r.check.ok === 1 && r.check.na === 1, '공사: 저장 (사진 2 · 점검자 자동 · 남의 사진 거부)');
  const names = Object.values(files).filter(f => /공사장점검/.test(f.name)).map(f => f.name);
  assert(names.join() === '2026-12-28_공사장점검-5F-리모와_오후점검_001.jpg,2026-12-28_공사장점검-5F-리모와_오후점검_002.jpg', '공사: 사진 이름 ' + names);
  const at0 = r.check.at, ids = r.items[0];
  NOW.d = new Date('2026-12-28T10:30:00+09:00');
  const items2 = g.items.map((x, i) => Object.assign({}, x, { photos: i === 0 ? [{ id: ids[1], at: '10:02' }, { data: pic, at: '10:30' }] : [] }));
  r = csSave(ad, g.date, site, items2);
  assert(r.ok && r.check.by === '공사직원' && r.check.at === at0 && r.check.saved === '2026-12-28 10:30', '공사: 점검자·시각은 처음 저장한 것, 고친 시각은 따로');
  assert(files[ids[0]].trashed && !files[ids[1]].trashed, '공사: 지운 사진만 휴지통');
  const id3 = r.items[0][1];
  assert(/_003\.jpg$/.test(files[id3].name), '공사: 새 사진 번호 이어서 003');
  r = csSave(ad, g.date, site, items2.map((x, i) => Object.assign({}, x, { photos: i === 0 ? [{ id: ids[1] }] : [] })));
  r = csSave(ad, g.date, site, items2.map((x, i) => Object.assign({}, x, { photos: i === 0 ? [{ id: ids[1] }, { data: pic, at: '10:40' }] : [] })));
  assert(/_004\.jpg$/.test(files[r.items[0][1]].name) && files[id3].trashed, '공사: 지운 번호는 다시 안 씀 (004)');
  r = csSave(ad, g.date, site, items2.map((x, i) => Object.assign({}, x, { photos: i === 5 ? Array.from({ length: 7 }, (_, k) => ({ data: pic, at: '11:0' + k })) : i === 0 ? [{ id: ids[1] }, { id: r.items[0][1] }] : [] })));
  assert(r.ok && r.items[5].length === 6, '공사: 사진은 항목당 6장까지 (7장 보내면 6장)');
  g = csGet(st, '2026-12-28', site, 1);
  assert(g.check && g.round === 1 && g.items.length === 10 && g.items[0].photos.length === 2 && g.items[0].photos[0].src.indexOf('data:image/jpeg') === 0 && g.items[9].extra, '공사: 다시 열면 저장한 내용 · 사진');
  assert(!csSavePdf(st, g.check.id, 'x').ok, '공사: 이상한 PDF 거부');
  r = csSavePdf(st, g.check.id, 'data:application/pdf;base64,' + 'J'.repeat(400)); assert(r.ok && r.check.pdf && !r.check.stale, '공사: PDF 저장');
  assert(Object.values(files).some(f => f.name === '2026-12-28_공사장점검-5F-리모와.pdf'), '공사: PDF 이름 = 날짜_현장');
  // 하루 3번 (오전·오후·작업종료): 회차 안 주면 다음 회차를 빈 칸으로
  const pdf1 = r.check.pdf.url;
  let g2 = csGet(st, '2026-12-28', site);
  assert(g2.ok && g2.round === 2 && !g2.check && g2.items.every(x => !x.st && !x.photos.length) && g2.rounds.length === 1, '공사: 두 번째는 2회차(퇴실점검) 빈 칸');
  g2.items[0].st = '양호'; g2.items[0].photos = [{ data: pic, at: '14:00' }];
  r = csSave(ad, g2.date, site, g2.items, 2);
  assert(r.ok && r.check.round === 2 && r.check.by === '공사관리' && r.rounds.length === 2 && /_퇴실점검_001\.jpg$/.test(files[r.items[0][0]].name), '공사: 퇴실점검 저장 (점검자 따로 · 사진 이름 _퇴실점검_)');
  assert(csGet(st, '2026-12-28', site, 1).items[0].photos.length === 2, '공사: 퇴실점검 저장해도 오후점검 그대로');
  hm = csHome(st); assert(hm.today.length === 2 && hm.today.some(c => c.round === 2 && !c.pdf), '공사: 첫 화면 오늘 2회차 · 퇴실점검은 PDF 전');
  r = csSave(st, g2.date, site, g2.items.map(x => Object.assign({}, x, { photos: [] })), 3);
  assert(r.ok && r.rounds.length === 3 && csGet(st, '2026-12-28', site).round === 2, '공사: 둘 다 하면 퇴실점검 열림 (예전 3회차 기록은 그대로 읽음)');
  assert(csSave(st, g2.date, site, g2.items, 4).ok && csDayRows_('2026-12-28', site).length === 3, '공사: 이상한 회차는 1회차로 (줄 안 늘어남)');
  r = csSavePdf(st, r.check.id, 'data:application/pdf;base64,' + 'K'.repeat(400));
  assert(r.ok && r.rounds.length === 3 && r.rounds.every(c => c.pdf && c.pdf.url === r.check.pdf.url) && r.check.pdf.url !== pdf1, '공사: PDF는 현장·하루 1개 (세 회차 같은 PDF)');
  assert(Object.values(files).filter(f => f.name === '2026-12-28_공사장점검-5F-리모와.pdf' && !f.trashed).length === 1, '공사: 예전 PDF는 휴지통');
  assert(!csItemsSave(st, [{ t: 'x' }]).ok, '공사: 직원은 기본 항목 못 고침');
  r = csItemsSave(ad, hm.items.slice(1).concat([{ t: '양중 작업', d: '크레인' }]));
  assert(r.ok && r.items.length === 9 && r.items[0].t === '위험작업 관리' && r.items[8].t === '양중 작업', '공사: 관리자 항목 지우기·더하기');
  assert(csHome(st).items[0].t === '위험작업 관리' && csGet(st, '2026-12-28', site, 1).items[0].t === '비치서류', '공사: 새 목록은 새 점검부터, 저장한 점검은 그대로');
  NOW.d = new Date('2026-12-29T09:00:00+09:00');
  const st2 = login('2718', 'cs2', SIG).token;
  hm = csHome(st2); assert(hm.today.length === 0 && hm.past.length === 3 && hm.past.every(c => c.pdf && c.co === '대성'), '공사: 다음 날 — 지난 점검에 PDF');
  assert(csSiteEnd(st2, site).ok && csHome(st2).sites.length === 0, '공사: 공사 끝 → 목록에서 빠짐');
  assert(sheets['공사점검'].rows.slice(1).every(row => row.every(c => typeof c === 'string')), '공사: 시트 값은 모두 글자 (결정 54)');
}

// 환경설정 (결정 102): 소장만 · 직원 추가·편집·PIN·삭제 · 알림 시간
{
  NOW.d = new Date('2026-12-30T09:00:00+09:00'); CacheService.getScriptCache().remove('pinlock_all');
  assert(addStaff_('설정소장', '4111', '관리파트', '소장').ok && addStaff_('설정직원', '5222', '전방파트', '직원').ok, '결정102: 직원 등록');
  const bs = login('4111', 'set1', SIG).token, em = login('5222', 'set2', SIG).token;
  let no = false; try { adminStaff(em); } catch (e) { no = /소장/.test(e.message); }
  assert(no, '결정102: 직원은 환경설정 못 씀');
  let r = adminStaff(bs); assert(r.ok && r.staff.some(x => x.name === '설정직원') && r.toastSec === 2.6, '결정102: 소장 직원 목록 · 알림 기본 2.6초');
  assert(!adminSetToast(bs, 30).ok && adminSetToast(bs, 1.5).ok && bootstrap(em).toastSec === 1.5, '결정102: 알림 시간 저장 → 모두에게');
  assert(JSON.stringify(adminSetMenu(bs, ['map', 'x', 'docs']).off) === '["docs","map"]' && JSON.stringify(bootstrap(em).menuOff) === '["docs","map"]' && adminSetMenu(bs, ['inspect.thermal', 'docs.x']).off.join() === 'inspect.thermal' && adminSetMenu(bs, []).off.length === 0, '결정148: 메인 메뉴 끄기 저장 → 모두에게 (모르는 이름은 버림)');
  assert(!adminStaffSave(bs, { name: '새직원', pin: '4111', part: '기건파트', role: '직원' }).ok, '결정102: 남의 PIN으로 추가 거부');
  r = adminStaffSave(bs, { name: '새직원', pin: '6333', part: '기건파트', role: '직원' }); assert(r.ok && r.staff.some(x => x.name === '새직원'), '결정102: 직원 추가');
  const nid = r.staff.filter(x => x.name === '새직원')[0].staff_id;
  r = adminStaffSave(bs, { staff_id: nid, name: '새직원2', part: '전방파트', role: '파트장' });
  assert(r.ok && r.staff.some(x => x.staff_id === nid && x.name === '새직원2' && x.role === '파트장'), '결정102: 직원 편집');
  const bid = findStaff_('설정소장').staff['staff_id'];
  r = adminStaffSave(bs, { staff_id: bid, name: '설정소장', part: '관리파트', role: '직원' }); assert(r.ok && r.staff.some(x => x.staff_id === bid && x.role === '소장'), '결정102: 내 역할은 안 바뀜');
  assert(adminStaffPin(bs, nid, '7444').ok && login('7444', 'set3', SIG).ok, '결정102: PIN 변경 → 새 PIN 로그인');
  assert(!adminStaffRemove(bs, bid).ok, '결정102: 내 계정은 못 지움');
  assert(adminStaffRemove(bs, nid).ok && !login('7444', 'set4', SIG).ok, '결정102: 삭제 → 로그인 안 됨');
  assert(sheets['변경기록'].rows.some(x => x[1] === '설정소장' && x[2] === '직원 삭제'), '결정102: 누가 했는지 기록');
}

// 종합업무일지 (WS_종합업무일지 15.3.22, 결정 116) — 전년 같은 날 · 월·년 누계 · 겹침 · PDF
{
  const { books } = require('./mock_env.js');
  NOW.d = new Date('2026-11-12T15:00:00+09:00');
  addStaff_('일지직원', '8642', '기건파트', '직원');
  const lt = login('8642', 'log1', SIG).token;
  let g = logGet(lt, '');
  assert(g.ok && g.day === '2026-11-12' && g.prevDay === '2025-11-12' && !g.cur && g.ver === '', '일지: 오늘 근무일 · 전년 같은 날 · 빈 장');
  assert(Object.keys(books).length === 2 && setting_('일지시트ID') && setting_('일지과거시트ID') && setting_('일지시트ID') !== setting_('일지과거시트ID'), '일지: 새 시트·과거자료 시트 따로 만듦 (WS DB와 따로)');
  logGet(lt, ''); assert(Object.keys(books).length === 2, '일지: 두 번째부터는 만든 시트를 씀');
  assert(logPrevYear_('2028-02-29') === '2027-02-28' && logPrevYear_('2025-03-01') === '2024-03-01', '일지: 2월 29일 → 전년 2월 28일');
  // 과거자료(엑셀에서 옮긴 날 — 4단계) 흉내: 2025-11-01·11-11·11-12, 2025-01-05, 2026-11-01·11-02
  const arch = books[setting_('일지과거시트ID')];
  withBook_(arch, () => {
    appendRow_('일지', { '일자': '2025-01-05', '시수': '1000' });
    appendRow_('일지', { '일자': '2025-11-01', '시수': '139', '급탕': '50', '환탕': '30', '영업시간': '10' });
    appendRow_('일지', { '일자': '2025-11-11', '시수': '119', '전기': '15000' });
    appendRow_('일지', { '일자': '2025-11-12', '시수': '999', '날씨': '맑음', '최저': '11', '영업시간': '9.5' });
    appendRow_('일지', { '일자': '2026-11-01', '시수': '500', '영업시간': '10' });   // 11-01 일지 에너지 = 10-31 사용량 (11월 에너지 누계 제외, 영업시간 11월 누계 포함)
    appendRow_('일지', { '일자': '2026-11-02', '시수': '106' });   // 11-02 일지 에너지 = 11-01 사용량 (앱이 새로 쓰면 앱 쪽이 이김)
  });
  const base = { '영업시간': '9.5', '날씨': '흐림', '최저': '8', '최고': '16', '최고풍속': '3.2', '미세먼지': '38', '미세먼지등급': '보통', '시수': '102', '급탕': '42', '환탕': '28', works: { '전기방재': ['공사장 안전 점검', ' ', '직무고시'], '기계건축': ['미세먼지 측정'] } };
  let s = logSave(lt, '2026-11-12', base, '');
  assert(s.ok && s.cur['시수'] === '102' && s.cur.works['전기방재'].join('|') === '공사장 안전 점검|직무고시' && s.by === '일지직원', '일지: 저장 (빈 작업 줄은 뺌)');
  assert(s.useDay === '2026-11-11' && s.usePrevDay === '2025-11-11' && s.prev['날씨'] === '맑음' && s.vals.p['시수'] === 119 && s.vals.p['전기'] === 15000 && s.vals.c['실온수'] === 14, '일지: 영업·날씨는 전년 같은 날(11-12), 전기·에너지는 전년 전날(11-11) · 실온수 = 급탕 − 환탕');
  assert(s.month.c['시수'] === 208 && s.month.p['시수'] === 258 && s.month.c['영업시간'] === 19.5, '일지: 월누계 (에너지 올해 11-02~12, 전년 11-01~11 · 영업시간 11-01~12) ' + s.month.c['시수'] + '/' + s.month.p['시수']);
  assert(s.year.p['시수'] === 1258 && s.year.p['실온수'] === 20, '일지: 년누계 1월부터 전년 전날까지 (전년 1258)');
  const raw = books[setting_('일지시트ID')].sheets['일지'].rows[1];
  assert(raw[0] === '2026-11-12' && raw[LOG_COLS.indexOf('시수')] === '102', '일지: 시트에 글자로 저장 (결정 54)');
  assert(logSave(lt, '2026-11-12', base, '').conflict, '일지: 예전 ver로 저장하면 겹침 알림 (덮어쓰지 않음)');
  assert(!logSave(lt, '2026-11-13', base, '').ok, '일지: 앞날은 저장 안 됨');
  assert(!logSave(lt, '2026-11-12', Object.assign({}, base, { '시수': '12a' }), s.ver).ok, '일지: 숫자 칸에 글자 거부');
  assert(!logSave(lt, '2026-11-12', Object.assign({}, base, { works: { '전기방재': Array(16).fill('x') } }), s.ver).ok, '일지: 작업 16줄 거부 (15줄까지)');
  const s2 = logSave(lt, '2026-11-02', { '시수': '200' }, '');
  g = logGet(lt, '2026-11-12'); assert(g.month.c['시수'] === 302, '일지: 과거자료와 같은 날을 앱에서 쓰면 앱 값 (106 → 200)');
  g = logGet(lt, '2026-11-11'); assert(g.day === '2026-11-11' && g.vals.y['시수'] == null && g.month.c['시수'] === 200, '일지: 지난 날 열기 · 빈 날은 0으로 셈');
  assert(logGet(lt, '2027-01-01').day === '2026-11-12', '일지: 앞날을 열면 오늘');
  const pdf = 'data:application/pdf;base64,' + 'P'.repeat(400);
  assert(!logSavePdf(lt, '2026-11-10', pdf).ok, '일지 PDF: 저장 안 한 날은 먼저 저장하라고 함');
  let p = logSavePdf(lt, '2026-11-12', pdf, null, g.ver === undefined ? '' : logGet(lt, '2026-11-12').ver);
  assert(p.ok && p.pdf && files[p.pdf.id].name === '2026-11-12_종합업무일지.pdf', '일지 PDF: 저장 ' + (p.pdf && files[p.pdf.id].name));
  const old = p.pdf.id;
  p = logSavePdf(lt, '2026-11-12', pdf, Object.assign({}, base, { '시수': '103' }), p.ver);
  assert(p.ok && p.cur['시수'] === '103' && files[old].trashed && p.pdf.id !== old, '일지 PDF: 고친 내용 저장 + 새 PDF, 옛 PDF 휴지통');
  assert(!logSavePdf(lt, '2026-11-12', pdf, null, 'old').ok, '일지 PDF: 다른 사람이 고친 뒤면 PDF 안 만듦');
  // 5단계: TBM 가져오기 · 야간 그림
  g = logGet(lt, '2026-11-09');
  assert(!g.tbm['전기방재'].length && !g.tbm['기계건축'].length, '일지 TBM: 그날 TBM·명일 작업 없으면 빈 목록');
  appendRow_('TBM', { 'tbm_id': 'T9', '근무일': '2026-11-09', '작업표': JSON.stringify([
    { place: '2층', work: '사파이어 라운지 자동문 재결선', dept: '전방파트', risk: '감전', kind: '감전', p: 2, s: 2, fixes: ['전원 차단'] },
    { place: '', work: '옥상 배수구 청소', dept: '기건파트', risk: '추락' }, { place: 'B1', work: '바닥 보수', dept: '' }]), '삭제여부': 'N' });
  g = logGet(lt, '2026-11-09');
  assert(!g.tbm['전기방재'].length && !g.tbm['기계건축'].length, '일지 금일작업: TBM 작업 표가 있어도 안 가져옴 (결정 268, 주간작업만 Supabase 판에서)');
  assert(JSON.stringify(g.tbm).indexOf('감전') === -1 && JSON.stringify(g.tbm).indexOf('전원 차단') === -1, '일지 TBM: 위험요인·재해형태·개선조치는 안 가져옴');
  const jpgN = 'data:image/jpeg;base64,' + 'Q'.repeat(3000);
  assert(!logSave(lt, '2026-11-09', Object.assign({}, base, { night: 'data:image/png;base64,' + 'Q'.repeat(3000) }), '').ok, '일지 야간 그림: JPEG 아니면 거부');
  let n = logSave(lt, '2026-11-09', Object.assign({}, base, { night: jpgN }), '');
  const nid = books[setting_('일지시트ID')].sheets['일지'].rows.find(r => r[0] === '2026-11-09')[LOG_COLS.indexOf('야간그림_id')];
  assert(n.ok && nid && files[nid].name === '2026-11-09_야간작업_001.jpg' && n.night.indexOf('data:image/jpeg;base64,') === 0, '일지 야간 그림: 저장 · 이름 규칙 · 다시 열면 그림');
  n = logSave(lt, '2026-11-09', base, n.ver);
  assert(n.ok && n.night && !files[nid].trashed, '일지 야간 그림: 그림 안 보내고 저장하면 그대로');
  n = logSave(lt, '2026-11-09', Object.assign({}, base, { night: 'data:image/jpeg;base64,' + 'R'.repeat(3000) }), n.ver);
  assert(n.ok && files[nid].trashed, '일지 야간 그림: 바꾸면 옛 그림 휴지통');
  n = logSave(lt, '2026-11-09', Object.assign({}, base, { night: '-' }), n.ver);
  assert(n.ok && n.night === '', '일지 야간 그림: 빼기');
  // 비고 (금일작업 10줄 아래, 줄바꿈 둠)
  n = logSave(lt, '2026-11-09', Object.assign({}, base, { '비고': '1층 누수 확인\n내일 업체 방문<script>' }), n.ver);
  assert(n.ok && n.cur['비고'] === '1층 누수 확인\n내일 업체 방문script', '일지 비고: 저장 (줄바꿈 둠, < > 뺌)');
  // 6단계: 네이버 날씨 (오후 1시)
  const wxToday = d => '..."nowFcastInfo":{"wetrCd":"7","wetrTxt":"흐림","regionName":"잠실동","tmpr":15.6,"windSpd":0.9,"oneHourRainAmt":"0.0"},"airNowInfo":{}...' +
    '"pastWetr":{"aplYmd":"' + d + '","lareaNm":"서울","minTmpr":1.0,"maxTmpr":2.0}' +
    '"weeklyFcastList":[{"naverRgnCd":"09710101","aplYmd":"' + d + '","aplYmdt":"' + d + '","amWetrCd":"5","amWetrTxt":"구름많음","pmRainProb":30,"minTmpr":8.0,"maxTmpr":17.4,"fcastYmdt":"x"}]' +
    '"domesticWetrList":[{"wetrCd":"7","wetrTxt":"흐림","tmpr":15.6,"windSpd":0.9,"humd":62.0,"oneHourRainAmt":"0.0"},{"humd":90.0}]';
  NAVER.air = '"airNow":{"stationId":"송파구","stationPm10":42,"stationPm10Legend":"보통","stationPm25":27}';
  NAVER.today = wxToday('20261114');
  let w = logWeatherFetch_('2026-11-14');
  assert(w && w['날씨'] === '흐림' && w['최저'] === '8' && w['최고'] === '17.4' && w['최고풍속'] === '0.9' && w['미세먼지'] === '42' && w['미세먼지등급'] === '보통' && w['습도'] === '62', '날씨: 네이버 화면에서 습도(지금 값)· 날씨·오늘 최저·최고(예보)·풍속·송파구 미세먼지 값·등급 ' + JSON.stringify(w));
  assert(logWeatherFetch_('2026-11-15')['최저'] === '', '날씨: 다른 날 예보는 안 씀 (최저·최고 빈칸)');
  NOW.d = new Date('2026-11-14T10:00:00+09:00');
  const lt2 = login('8642', 'log2', SIG).token;
  const c0 = NAVER.calls; g = logGet(lt2, '');
  assert(NAVER.calls === c0 && !g.cur, '날씨: 오후 1시 전에 열면 안 읽음');
  g = logSave(lt2, '2026-11-14', { '영업시간': '10', works: { '전기방재': ['공사장 안전 점검'] } }, '');
  const v14 = g.ver;
  NOW.d = new Date('2026-11-14T13:02:00+09:00');
  logWeatherJob_();
  g = logGet(lt2, '');
  assert(g.cur['날씨'] === '흐림' && g.cur['최저'] === '8' && g.cur['미세먼지'] === '42' && g.cur['날씨출처'] === '네이버' && g.cur['영업시간'] === '10' && g.ver === v14, '날씨: 오후 1시 예약 → 그날 줄의 빈 칸만 채움 (수정시각 그대로)');
  g = logSave(lt2, '2026-11-14', { '영업시간': '10', '최저': '7', works: { '전기방재': ['공사장 안전 점검'] } }, v14);
  assert(g.ok && g.cur['날씨'] === '흐림' && g.cur['미세먼지'] === '42' && g.cur['최저'] === '7', '날씨: 1시 전에 연 화면이 빈칸으로 저장해도 자동 값은 남고, 직원이 쓴 값은 그대로');
  logWeatherJob_(); g = logGet(lt2, '');
  assert(g.cur['최저'] === '7', '날씨: 직원이 고친 칸은 예약이 덮지 않음');
  // 예약이 빠진 날: 오후 1시 뒤 처음 열 때 한 번 읽음, 못 읽으면 30분 동안 다시 안 함
  NOW.d = new Date('2026-11-15T14:00:00+09:00');
  const lt3 = login('8642', 'log3', SIG).token;
  NAVER.today = ''; NAVER.air = '';
  let c1 = NAVER.calls; g = logGet(lt3, '');
  assert(NAVER.calls > c1 && !g.cur, '날씨: 못 읽으면 빈칸 (직접 입력)');
  c1 = NAVER.calls; logGet(lt3, ''); assert(NAVER.calls === c1, '날씨: 실패 뒤 바로 또 읽지 않음');
  NAVER.today = wxToday('20261116'); NAVER.air = '"stationPm10":12,"stationPm10Legend":"좋음"';
  NOW.d = new Date('2026-11-16T15:00:00+09:00');
  const lt4 = login('8642', 'log4', SIG).token;
  g = logGet(lt4, '');
  assert(g.cur && g.cur['날씨'] === '흐림' && g.cur['미세먼지등급'] === '좋음' && g.cur['작성자'] === '네이버 날씨', '날씨: 예약이 빠졌어도 1시 뒤 처음 열 때 채움');
  assert(books[setting_('일지시트ID')].sheets['일지'].rows[0].slice(-1)[0] === '비고', '일지: 비고 열은 맨 끝');
  // 공조기·에어커튼 가동 (결정 120 → 194): 기록이 Supabase 로 옮겨 가 구글 판 일지는 「Supabase 판에서 봅니다」만, 옛 앱은 안 부름
  const a0 = AC.calls; g = logGet(lt4, '');
  assert(g.ok && g.cur && /Supabase/.test(g.ac.err) && AC.calls === a0, '가동: 구글 판 일지는 옛 온습도 앱을 부르지 않고 열림 (' + g.ac.err + ')');
  const la = JSON.parse(doGet({ parameter: { api: 'logac', day: '2026-11-16' } }).getContent());
  assert(la.ok && la.day === '2026-11-16' && !la.ac && AC.calls === a0, '가동: ?api=logac 는 날씨 채우기만 (가동 자료 없음)');
  // 대기환경정보 (결정 404): 네이버 대기 화면 모양을 흉내낸 글
  const AIRH = '{"airSynthesisFcast~~1":{"airNow":{"stationName":"송파구","stationO3":0.001,"stationO3Legend":"좋음","stationPm10":28,"stationPm10Legend":"좋음","stationPm25":23,"stationPm25Legend":"보통","fcastYmdt":"20261203070000"}},"airWeeklyFcast~~1":{"pm10":{"am":[{"aplYmd":"20261203","legend":"보통"}],"pm":[{"aplYmd":"20261203","legend":"좋음"}]}}}';
  const aq = airParse_(AIRH, '20261203');
  assert(aq.ok && aq.station === '송파구' && aq.at === '07:00' && aq.pm10.now === '28' && aq.pm10.am === '보통' && aq.pm10.pm === '좋음' && aq.pm25.now === '23' && aq.pm25.am === '', '대기: 지금 값·오늘 오전·오후 읽기');
  assert(airParse_('', '20261203').ok === false, '대기: 못 읽으면 ok:false');
  // 2순위 12번: 로그인 없는 공개 ?api= 통로(air · pdf · caddrive) 분당 횟수 제한
  const rlCache = CacheService.getScriptCache();
  const minBucket = Math.floor(Date.now() / 60000);
  rlCache.put('apirl_air_' + minBucket, '30', 70);
  rlCache.put('apirl_pdf_' + minBucket, '30', 70);
  rlCache.put('apirl_caddrive_' + minBucket, '15', 70);
  const rAir = JSON.parse(doGet({ parameter: { api: 'air' } }).getContent());
  const rPdf = JSON.parse(doGet({ parameter: { api: 'pdf', id: '12345678901234567890' } }).getContent());
  const rCad = JSON.parse(doGet({ parameter: { api: 'caddrive', path: 'cad/2026-12/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.dxf', name: 'a' } }).getContent());
  assert(!rAir.ok && /요청이 너무 많습니다/.test(rAir.error) && !rPdf.ok && /요청이 너무 많습니다/.test(rPdf.error) && !rCad.ok && /요청이 너무 많습니다/.test(rCad.error), '2순위 12번: ?api=air·pdf·caddrive 분당 횟수 초과 시 차단');
  rlCache.remove('apirl_air_' + minBucket); rlCache.remove('apirl_pdf_' + minBucket); rlCache.remove('apirl_caddrive_' + minBucket);
  void s2;
}
