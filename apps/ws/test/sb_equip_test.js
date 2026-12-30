// 소화전·공기호흡기 점검 화면 시험 (결정 224·230): 앱(QR 관리 탭·③ 현황 — 조회만) + QR 화면 eq.html(로그인 입력 / 지난 점검 표)
// 진짜 Supabase 대신 가짜(FAKE)를 씀 — 화면 → 통로 → DB 함수에 넘기는 값만 봄. DB 함수 자체 시험은 equip_sql_test.js
// 먼저: python tools/build_fm.py   그다음: node test/sb_equip_test.js
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
let fail = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fail++; };
const FM = path.join(__dirname, '..', '..', '..', 'fm');
const PORT = 8133;
const TK = 'S001.' + (Date.now() + 3600e3) + '.abc';
const ME = { staff_id: 'S001', name: '홍길동', part: '전방파트', role: '소장' };
const D = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10), YM = D.slice(0, 7);
const T1 = 'abcdefghjkmn', T2 = 'bcdefghjkmnp';
const EQ = [
  { id: 'WS-EQ-1', kind: 'hyd', floor: '3F', place: '동측 계단 앞', no: 1, name: '동측 계단 앞-소화전1', token: T1, printed: false },
  { id: 'WS-EQ-2', kind: 'air', floor: '2F', place: '방재실 1', no: 1, name: '방재실 1-공기호흡기1', token: T2, printed: true }
];
const FE = [{ id: 'WS-FE-1', floor: '1F', store: '카페', no: 1, name: '카페-소화기1', token: 'cdefghjkmnpq', created: '', printed: true }];
const FLS = ['B3', 'B2', 'B1', '1F', '2F', '3F', '4F', '5F', '6F', '7F', '8F', '9F', '10F'];
const KN = { hyd: '소화전', com: '공용부 소화기', air: '공기호흡기' };
const norm = s => String(s || '').replace(/\s+/g, ' ').trim();   // DB 함수 ws_clean 처럼 빈칸 정리
const SPEC = { com: [{ k: 'gauge', label: '압력계 사진', ok: '촬영 완료', bad: '이상', photoOnly: true, gauge: true, hint: '압력계 사진 찍기' }, { k: 'state', label: '상태', ok: '이상 없음', bad: '이상 있음', noPhoto: true }],
   hyd: [{ k: 'ext', label: '외관', ok: '정상', bad: '이상', hint: '사진 찍기' }, { k: 'leak', label: '누수 여부', ok: '누수 없음', bad: '누수 있음', hint: '사진 찍기' }, { k: 'clean', label: '청소 상태', ok: '양호', bad: '불량', hint: '사진 찍기' }, { k: 'fx', label: '소화기', ok: '정상', bad: '이상', maxPhotos: 2, hint: '소화기 사진 찍기' }],
  air: [{ k: 'can', label: '용기', ok: '촬영 완료', bad: '이상', photoOnly: true, hint: '용기 사진 찍기' }, { k: 'mask', label: '면체', ok: '촬영 완료', bad: '이상', photoOnly: true, hint: '면체 사진 찍기' }] };
const CALLS = [], UPLOADS = [];
const FE_CK = { '카페-소화기1': 'CK1', '카페-소화기2': 'CK2' };   // 소화기 이번 달 점검 기록 (이름 → 점검번호)
const DONE = {};   // 토큰 → 이번 달 점검 {checkId, state}
const photoUrl = k => '/storage/v1/object/public/ws-files/equip/' + T1 + '/' + YM + '/' + k + '.jpg';
const byFloor = (a, b) => FLS.indexOf(a.floor) - FLS.indexOf(b.floor) || String(a.place || a.store).localeCompare(String(b.place || b.store)) || a.no - b.no;
const feList = () => ({ ok: true, items: FE.slice().sort(byFloor), execUrl: '', label: { w: 50, h: 50, dpi: 203 } });
const list = kind => ({ ok: true, kind, items: EQ.filter(e => e.kind === kind).sort(byFloor), execUrl: '', label: { w: 50, h: 50, dpi: 203 } });
const stItems = () => EQ.map(e => { const c = DONE[e.token]; return Object.assign({}, e, { state: c ? (c.state === '이상있음' ? 'bad' : 'ok') : 'miss', checkId: c ? c.checkId : '', at: c ? D + ' 10:24:00' : '', late: !!c, by: c ? '홍길동' : '' }); });
const status = () => { const items = stItems(), n = s => items.filter(i => i.state === s).length; return { ok: true, ym: YM, curYm: YM, day: 14, window: { start: 1, end: 5 }, isCurrent: true, months: [YM], items, counts: { ok: n('ok'), bad: n('bad'), wait: 0, miss: n('miss'), total: items.length } }; };
const RPC = {
  ws_bootstrap: () => ({ ok: true, user: ME, toastSec: 1, needSign: false, docs: { day: D, signs: 1 }, fire: { counts: { ok: 0, bad: 0, wait: 0, miss: 0, total: 0 }, window: { start: 1, end: 5 }, day: 14, ym: YM } }),
  ws_fe_list: () => feList(),
  ws_fe_detail: a => { const n = Object.keys(FE_CK).find(k => FE_CK[k] === a.p_check_id); return n ? { ok: true, name: n, floor: '1F', ym: YM, state: '이상없음', at: D + ' 10:00', late: false, photo: '', signA: '', signB: '' } : { ok: false, error: '입력 내용을 찾지 못했습니다.' }; },
  ws_fe_check_delete: a => { const n = Object.keys(FE_CK).find(k => FE_CK[k] === a.p_check_id); if (!n) return { ok: false, error: '점검 기록을 찾지 못했습니다.' }; delete FE_CK[n]; return { ok: true, ym: YM }; },
  ws_eq_check_delete: a => { const k = Object.keys(DONE).find(x => DONE[x].checkId === a.p_check_id); if (!k) return { ok: false, error: '점검 기록을 찾지 못했습니다.' }; delete DONE[k]; return { ok: true, ym: YM }; },
  ws_fe_delete: a => { let n = 0; for (const id of a.p_ids) { const i = FE.findIndex(e => e.id === id); if (i >= 0) { FE.splice(i, 1); n++; } } return Object.assign(feList(), { count: n }); },
  ws_fe_status: () => ({ ok: true, ym: YM, curYm: YM, day: 14, window: { start: 1, end: 5 }, isCurrent: true, months: [YM], items: FE.map(e => Object.assign({}, e, FE_CK[e.name] ? { state: 'ok', checkId: FE_CK[e.name], at: D + ' 10:00', late: false } : { state: 'miss', checkId: '', at: '', late: false })), counts: { ok: 0, bad: 0, wait: 0, miss: FE.length, total: FE.length } }),
  ws_fe_add: a => {
    const d = a.p_d, store = norm(d.store), n = Math.max(1, Math.min(20, Math.floor(Number(d.count)) || 1)), names = [];
    if (!store) return { ok: false, error: '위치를 적어 주세요.' };
    const m = FE.filter(x => x.store === store).reduce((x, y) => Math.max(x, y.no), 0);
    for (let i = 1; i <= n; i++) { const name = store + '-소화기' + (m + i); FE.push({ id: 'WS-FE-' + (FE.length + 1), floor: d.floor, store, no: m + i, name, token: 'fe' + String(FE.length + 1).padStart(10, 'x'), created: '', printed: false }); names.push(name); }
    return Object.assign(feList(), { added: names });
  },
  ws_fe_popup_add: a => { const r = RPC.ws_fe_add({ p_d: Object.assign({}, a.p_d, { floor: 'POPUP' }) }); FE.filter(x => x.floor === 'POPUP' && x.store === a.p_d.store).forEach(x => { x.from = a.p_d.from; x.to = a.p_d.to; }); return Object.assign(feList(), { added: r.added }); },
  ws_fe_period: a => { FE.filter(x => x.floor === 'POPUP' && x.store === a.p_store).forEach(x => { x.from = a.p_from; x.to = a.p_to; }); return feList(); },
  ws_eq_list: a => list(a.p_kind),
  ws_eq_add: a => {
    const d = a.p_d, place = norm(d.place), n = Math.max(1, Math.min(20, Math.floor(Number(d.count)) || 1)), names = [];
    if (place === '오류시험') return { ok: false, error: '시험용 오류입니다.' };
    if (d.auto) {   // 엑셀 등록: 층+종류+두 자리 번호, 비어 있는 가장 작은 번호
      for (let i = 0; i < n; i++) { let k = 1; while (EQ.some(e => e.kind === d.kind && e.floor === d.floor && e.place === d.floor && e.no === k)) k++; const name = d.floor + KN[d.kind] + String(k).padStart(2, '0'); EQ.push({ id: 'WS-EQ-' + (EQ.length + 1), kind: d.kind, floor: d.floor, place: d.floor, no: k, name, token: 'qa' + String(EQ.length + 1).padStart(10, '0'), printed: false }); names.push(name); }
      return Object.assign(list(d.kind), { added: names });
    }
    if (!place) return { ok: false, error: '위치를 적어 주세요. (예: 동측 계단 앞)' };
    const m = EQ.filter(x => x.kind === d.kind && x.place === place).reduce((x, y) => Math.max(x, y.no), 0);
    for (let i = 1; i <= n; i++) { const name = place + '-' + KN[d.kind] + (m + i); EQ.push({ id: 'WS-EQ-' + (EQ.length + 1), kind: d.kind, floor: d.floor, place, no: m + i, name, token: 'q' + String(EQ.length + 1).padStart(11, 'z'), printed: false }); names.push(name); }
    return Object.assign(list(d.kind), { added: names });
  },
  ws_eq_info_save: a => {
    let n = 0;
    for (const r of a.p_rows) { const e = EQ.find(x => x.id === r.id && x.kind === 'air'); if (e) { e.buy = norm(r.buy); e.serial = norm(r.serial); e.fill = norm(r.fill); n++; } }
    return Object.assign(list('air'), { count: n });
  },
  ws_eq_delete: a => { const n = EQ.length; for (const id of a.p_ids) { const i = EQ.findIndex(e => e.id === id); if (i >= 0) EQ.splice(i, 1); } return Object.assign(list(a.p_kind), { count: n - EQ.length }); },
  ws_qr_rename: a => {
    const nv = norm(a.p_new), fe = a.p_kind === 'fe';
    if (!nv) return { ok: false, error: '위치를 적어 주세요.' };
    if (nv === '중복') return { ok: false, error: '같은 이름의 위치가 이미 있습니다. 다른 이름으로 해 주세요.' };
    let n = 0;
    (fe ? FE : EQ.filter(e => e.kind === a.p_kind)).forEach(e => {
      if (e.floor === a.p_floor && (fe ? e.store : e.place) === a.p_old) { n++; if (fe) { e.store = nv; e.name = nv + '-소화기' + e.no; } else { e.place = nv; e.name = nv + '-' + KN[a.p_kind] + e.no; } }
    });
    return n ? Object.assign(fe ? feList() : list(a.p_kind), { count: n }) : { ok: false, error: '고칠 것을 찾지 못했습니다. 화면을 새로 고쳐 주세요.' };
  },
  ws_qr_printed: a => { (a.p_kind === 'fe' ? FE : EQ.filter(e => e.kind === a.p_kind)).forEach(e => { if (a.p_ids.indexOf(e.id) !== -1) e.printed = true; }); return a.p_kind === 'fe' ? feList() : list(a.p_kind); },
  ws_eq_status: () => status(),
  ws_eq_detail: a => ({ ok: true, name: '3F 동측 계단 앞 소화전', floor: '3F', kind: 'hyd', kindName: '소화전', ym: YM, state: '이상있음', at: D + ' 10:24:00', late: true, by: '홍길동',
    items: a.p_check_id === 'WS-EC-2'
      ? [{ k: 'ext', label: '외관', bad: false, text: '정상', memo: '', photo: photoUrl('p1') }, { k: 'fx', label: '소화기', bad: false, text: '정상', memo: '', photo: photoUrl('p4'), photo2: photoUrl('p5') }]
      : [{ k: 'ext', label: '외관', bad: false, text: '정상', memo: '', photo: photoUrl('p1') }, { k: 'leak', label: '누수 여부', bad: true, text: '누수 있음', memo: '배관 이음부 물방울', photo: photoUrl('p2') }, { k: 'clean', label: '청소 상태', bad: false, text: '양호', memo: '', photo: photoUrl('p3') }] }),
  ws_eq_open: a => {
    if (a.p_token !== TK) throw new Error('LOGIN');
    const e = EQ.find(x => x.token === a.p_qr);
    if (!e) return { ok: false, error: '등록되지 않았거나 삭제된 QR입니다. 시설팀에 알려 주세요.' };
    return { ok: true, me: ME.name, eq: { id: e.id, kind: e.kind, kindName: KN[e.kind], name: e.name, floor: e.floor, place: e.place }, spec: SPEC[e.kind], ym: YM, monthLabel: '이번 달',
      window: { start: 1, end: 5 }, day: 14, late: true, early: false, exists: !!DONE[e.token], photo: { w: 640, q: 0.6 } };
  },
  ws_eq_pub: a => {
    const e = EQ.find(x => x.token === a.p_qr);
    if (!e) return { ok: false, error: '등록되지 않았거나 삭제된 QR입니다. 시설팀에 알려 주세요.' };
    const s = SPEC[e.kind];
    return { ok: true, eq: { kind: e.kind, kindName: e.kind === 'hyd' ? '소화전' : '공기호흡기', name: e.name, floor: e.floor, info: { buy: e.buy || '2014.08', serial: e.serial || '564', fill: e.fill || '2027.06' } }, spec: s, ym: YM, rows: [
      { ym: YM, state: 'miss', day: '', late: false, by: '', items: [] },
      { ym: '2026-10', state: 'bad', day: '10-02', late: false, by: '홍*동', items: s.map((x, i) => ({ k: x.k, bad: i === 1, memo: i === 1 ? '배관 이음부 물방울' : '' })) },
      { ym: '2026-09', state: 'ok', day: '09-03', late: true, by: '김*수', items: s.map(x => ({ k: x.k, bad: false, memo: '' })) }] };
  },
  ws_eq_submit: a => {
    if (a.p_token !== TK) throw new Error('LOGIN');
    const e = EQ.find(x => x.token === a.p_qr);
    if (DONE[e.token] && !a.p_d.overwrite) return { ok: false, exists: true, error: '이번 달 입력이 이미 있습니다.' };
    const bad = Object.values(a.p_d.items).some(i => i.bad);
    DONE[e.token] = { checkId: 'WS-EC-1', state: bad ? '이상있음' : '이상없음' };
    return { ok: true, state: DONE[e.token].state, late: true, checkId: 'WS-EC-1', name: e.name, by: '홍길동', at: D + ' 10:24:00' };
  }
};
const FAKE = `window.supabase = { createClient() {
  const post = (u, b) => fetch(u, { method: 'POST', body: JSON.stringify(b) }).then(r => r.json());
  return {
    auth: { async getSession() { return { data: { session: { user: { email: 'team@avenuel-fm.app' } } } }; }, async signOut() { return {}; } },
    async rpc(fn, args) { const r = await post('/rpc/' + fn, args); return r.err ? { data: null, error: { message: r.err } } : { data: r.data, error: null }; },
    storage: { from() { return {
      async upload(p, blob) { await post('/upload', { p, type: blob.type, size: blob.size }); return { error: null }; },
      getPublicUrl(p) { return { data: { publicUrl: location.origin + '/storage/v1/object/public/ws-files/' + p } }; } }; } }
  };
} };`;
const QRLIB = fs.readFileSync(require.resolve('qrcodejs2/qrcode.min.js'), 'utf8');
const srv = http.createServer((req, res) => {
  let body = ''; req.on('data', d => body += d); req.on('end', () => {
    const u = new URL(req.url, 'http://x');
    const j = o => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o)); };
    if (u.pathname.startsWith('/rpc/')) {
      const fn = u.pathname.slice(5), a = JSON.parse(body || '{}');
      CALLS.push({ fn, a });
      if (a.p_token !== TK && !/^ws_eq_(pub|open|submit)$/.test(fn)) return j({ err: 'LOGIN' });
      try { return j({ data: (RPC[fn] || (() => ({ ok: true })))(a) }); } catch (e) { return j({ err: e.message }); }
    }
    if (u.pathname === '/upload') { UPLOADS.push(JSON.parse(body)); return j({}); }
    const f = path.join(FM, decodeURIComponent(u.pathname));
    if (!f.startsWith(FM) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.statusCode = 404; return res.end(); }
    res.setHeader('content-type', /\.html$/.test(f) ? 'text/html; charset=utf-8' : /\.js$/.test(f) ? 'application/javascript' : 'application/octet-stream');
    res.end(fs.readFileSync(f));
  });
}).listen(PORT);
const last = fn => CALLS.filter(c => c.fn === fn).pop();
const count = fn => CALLS.filter(c => c.fn === fn).length;
const called = async (fn, n0) => { for (let i = 0; i < 60; i++) { if (count(fn) > n0) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
const GAUGE = path.join(__dirname, 'gauge.jpg');
const shot = async (pg, name) => { if (process.env.SHOTS) await pg.screenshot({ path: path.join(process.env.SHOTS, name + '.png'), fullPage: true }); };   // 눈으로 볼 때만: SHOTS=폴더
const BASE = 'http://localhost:' + PORT + '/ws/';

(async () => {
  const b = await chromium.launch();
  const mk = async (tok, xl) => {
    const c = await b.newContext({ viewport: { width: 1280, height: 900 } });
    await c.route('https://cdn.jsdelivr.net/npm/@supabase/**', r => r.fulfill({ contentType: 'application/javascript', body: FAKE }));
    await c.route('https://fonts.googleapis.com/**', r => r.fulfill({ contentType: 'text/css', body: '' }));
    await c.route('https://cdnjs.cloudflare.com/**', r => r.fulfill({ contentType: 'application/javascript', body: xl && /xlsx/.test(r.request().url()) ? xl : QRLIB }));
    if (tok) await c.addInitScript(t => { try { localStorage.setItem('ws_token', t); localStorage.setItem('ws_dev_at', '2026-11-14'); } catch (e) {} }, tok);
    return c;
  };
  const c = await mk(TK);
  const errs = [];
  const p = await c.newPage(); p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => d.accept());
  await p.goto(BASE + 'app.html'); await p.locator('.grid6').waitFor();

  // ── 소화기 점검 메뉴 ──
  await p.evaluate(() => go('fire'));
  const menu = await p.locator('.wrap.list').innerText();
  const rowTexts = await p.locator('.wrap.list button.row').allInnerTexts();
  const rowSmalls = await p.locator('.wrap.list button.row small').count();
  const rowFont = await p.locator('.wrap.list button.row b').first().evaluate(e => getComputedStyle(e).fontSize);
  ok(rowTexts.map(s => s.trim()).join('|') === '소화기/소화전/공기호흡기 QR 관리|매장별 소화기 점검 현황|공용부 소화기/소화전/공기호흡기 점검 현황' && rowSmalls === 0 && rowFont === '15px' && !/[①②③④⑤]/.test(menu) && !/점검 입력/.test(menu) && !/수정중/.test(menu), '1) 메뉴: ①②③·안내문구 삭제, 15px 통일, 3번 「공용부 소화기/소화전/공기호흡기 점검 현황」');
  ok(/소화기\/소화전\/공기호흡기 점검/.test(await p.locator('header.top').innerText()), '1-1) 메뉴 제목 「소화기/소화전/공기호흡기 점검」');

  await p.locator('text=소화전·소화기·공기호흡기 기한 지남').waitFor();
  ok(/이번 달 소화전·소화기·공기호흡기[\s\S]*0 \/ 2곳/.test(await p.locator('.wrap.list').innerText()) && /미입력 2곳/.test(await p.locator('.wrap.list').innerText()), '1-2) 메뉴 맨 위: 소화전·공기호흡기 이번 달 0 / 2곳 + 미입력 알림');
  await shot(p, 'a_menu');
  // ── ① QR 관리 v2 (결정 228): 탭 · 층→위치 아코디언 (모두 접힘으로 시작) ──
  await p.click('text=소화기/소화전/공기호흡기 QR 관리');
  ok(/소화기\/소화전\/공기호흡기 QR 관리/.test(await p.locator('header.top').innerText()), '1-2) QR 관리 제목 「소화기/소화전/공기호흡기 QR 관리」');
  await p.locator('.ac-h').first().waitFor();
  ok(await p.locator('.seg button').allInnerTexts().then(t => t.join() === '소화기,공용부 소화기,소화전,공기호흡기') && await p.locator('.seg button.on').innerText() === '소화기', '2) QR 관리: 소화기 / 소화전 / 공기호흡기 탭, 처음은 소화기');
  ok(await p.locator('.fe').count() === 0 && /1F[\s\S]*위치 1곳 · 소화기 1대/.test(await p.locator('.ac-h').first().innerText()), '2-2) 처음은 모두 접힘: 층 줄만 보임 (「1F 위치 1곳 · 소화기 1대」)');
  let n0 = count('ws_eq_list');
  await p.click('.seg button:text-is("소화전")'); await p.locator('.ac-h:has-text("3F")').waitFor();
  ok(last('ws_eq_list').a.p_kind === 'hyd' && count('ws_eq_list') === n0 + 1 && await p.locator('.fe').count() === 0, '3) 소화전 탭: 소화전만 받아 층 아코디언(접힘)으로 보임');
  ok(/3F[\s\S]*위치 1곳 · 소화전 1개/.test(await p.locator('.ac-h').first().innerText()) && /미인쇄 1/.test(await p.locator('.ac-h').first().innerText()), '3-2) 층 줄에 위치 수·개수 + 미인쇄 개수');
  await p.click('.ac-t:has-text("3F")'); await p.locator('.ac-t:has-text("동측 계단 앞")').waitFor();
  ok(await p.locator('.fe').count() === 0, '3-3) 층을 펼치면 위치 줄이 나옴 (위치는 아직 접힘)');
  await p.click('.ac-t:has-text("동측 계단 앞")'); await p.locator('.fe b:text-is("동측 계단 앞-소화전1")').waitFor();
  ok(await p.locator('.fe .chip:text-is("미인쇄")').count() === 1 && await p.locator('.ac-act button').allInnerTexts().then(t => t.join() === '+ 1개 추가,- 삭제,이름 고치기'), '3-4) 위치를 펼치면 [+ 1개 추가] [이름 고치기] 와 항목 · 「미인쇄」 딱지');
  ok(await p.evaluate(() => qrUrl('abcdefghjkmn')).then(u => /\?eq=abcdefghjkmn$/.test(u)), '4) 소화전 QR 주소는 ?eq=');
  await shot(p, 'b_qr_tab');
  // 등록 창: 종류 체크박스 · 층 B3~10F · 위치
  ok(!(await p.locator('button:has-text("+ 등록")').count()), '5-0) QR 관리 탭에 [+ 등록] 버튼 없음 (등록은 엑셀로, 결정 296)');
  await p.evaluate(() => addDialog()); await p.locator('#aPre').waitFor();
  ok(await p.locator('.ckl').count() === 3 && await p.locator('#ak_hyd').isChecked() && !(await p.locator('#ak_fe').isChecked()) && !(await p.locator('#ak_air').isChecked()), '5) 등록 창: 종류 체크 3개, 지금 탭(소화전)만 미리 체크');
  const opts = await p.locator('#aFloor option').allInnerTexts();
  ok(opts.length === 14 && opts[0] === 'B3' && opts[12] === '10F' && opts[13] === 'POPUP', '5-2) 층 선택 B3 ~ 10F + 맨 끝 POPUP (14개)');
  ok(await p.evaluate(() => xlFloor('popup') === 'POPUP' && xlFloor('팝업') === 'POPUP' && xlFloor('POPUP층') === 'POPUP' && xlFloor('5F') === '5F' && xlFloor('11F') === ''), '5-2b) 엑셀 시트 이름 POPUP·팝업 → POPUP 층')
  ok(await p.locator('label:has-text("위치")').count() >= 1 && !(await p.locator('text=매장명').count()), '5-3) 「매장명」 대신 「위치」');
  await p.selectOption('#aFloor', '10F'); await p.fill('#aStore', ' 옥상  기계실 '); await p.fill('#aCount', '2');
  ok(/동측|옥상 기계실-소화전1 ~ 옥상 기계실-소화전2/.test(await p.locator('#aPre').innerText()) && !/소화기/.test(await p.locator('#aPre').innerText()), '5-4) 만들어지는 이름 미리보기 「옥상 기계실-소화전1 ~ 옥상 기계실-소화전2」');
  await p.check('#ak_fe');
  ok(/옥상 기계실-소화기1 ~ 옥상 기계실-소화기2/.test(await p.locator('#aPre').innerText()) && /소화전1/.test(await p.locator('#aPre').innerText()), '5-5) 소화기도 체크하면 미리보기에 두 종류');
  await shot(p, 'b2_reg');
  await p.uncheck('#ak_fe'); await p.uncheck('#ak_hyd');
  await p.click('#aBtn');
  ok(/종류를 하나 이상/.test(await p.locator('#aMsg').innerText()), '5-6) 종류를 하나도 안 고르면 안내');
  // 일부만 실패: 소화기 성공 → 소화전 실패
  await p.check('#ak_fe'); await p.check('#ak_hyd'); await p.fill('#aStore', '오류시험');
  await p.click('#aBtn'); await p.locator('#aMsg:has-text("시험용 오류")').waitFor();
  ok(/소화기은\(는\) 등록했습니다\. 소화전: 시험용 오류입니다\./.test(await p.locator('#aMsg').innerText()) && !(await p.locator('#ak_fe').isChecked()) && await p.locator('#ak_hyd').isChecked(), '6) 일부만 실패: 된 종류(소화기)는 체크 풀리고 실패 이유를 알려 줌 · 창은 그대로');
  ok(FE.some(x => x.store === '오류시험'), '6-2) 앞 종류는 실제로 등록됨');
  const f0 = count('ws_fe_add'), e0 = count('ws_eq_add');
  await p.fill('#aStore', ' 옥상  기계실 ');
  await p.check('#ak_air'); await p.uncheck('#ak_hyd');
  await p.click('#aBtn'); await p.locator('.fe b:text-is("옥상 기계실-공기호흡기1")').waitFor();
  ok(count('ws_eq_add') === e0 + 1 && count('ws_fe_add') === f0 && JSON.stringify(last('ws_eq_add').a.p_d) === JSON.stringify({ kind: 'air', floor: '10F', place: ' 옥상  기계실 ', count: '2' }), '7) 등록: 고른 종류의 DB 함수만 부름 (종류·층·위치·대수)');
  ok(await p.locator('.seg button.on').innerText() === '공기호흡기' && await p.locator('.fe input:checked').count() === 2 && /출력 \(2\)/.test(await p.locator('.tools').innerText()), '8) 등록 뒤: 그 종류 탭으로, 층·위치가 펼쳐지고 방금 만든 2개가 미리 체크됨 → 바로 [출력 (2)]');
  ok(await p.locator('.fe .chip:text-is("미인쇄")').count() === 2, '8-2) 방금 만든 것은 「미인쇄」');
  // 소화기+소화전 한꺼번에
  await p.evaluate(() => addDialog()); await p.selectOption('#aFloor', 'B3'); await p.fill('#aStore', '주차장 A'); await p.fill('#aCount', '1');
  await p.check('#ak_fe'); await p.check('#ak_hyd'); await p.uncheck('#ak_air');
  const fa = count('ws_fe_add'), ea = count('ws_eq_add');
  await p.click('#aBtn'); await p.locator('.toast', { hasText: '소화기 1대 · 소화전 1개 등록' }).waitFor();
  ok(count('ws_fe_add') === fa + 1 && count('ws_eq_add') === ea + 1 && FE.some(x => x.name === '주차장 A-소화기1') && EQ.some(x => x.name === '주차장 A-소화전1'), '9) 두 종류 체크 → 소화기·소화전이 같은 위치로 한꺼번에 등록 (알림에 종류별 개수)');
  ok(await p.locator('.seg button.on').innerText() === '소화기', '9-2) 지금 탭(공기호흡기)이 체크에 없으면 방금 만든 첫 종류 탭(소화기)으로 옮김');
  await p.click('.seg button:text-is("소화전")'); await p.locator('.ac-h:has-text("B3")').waitFor();
  await p.click('button:has-text("모두 펼치기")'); await p.locator('.fe b:text-is("동측 계단 앞-소화전1")').waitFor();
  // [+ 1개 추가]
  const e1 = count('ws_eq_add');
  await p.locator('.ac:has(> .ac-h .ac-n:text-is("동측 계단 앞")) > .ac-b .ac-act button:has-text("+ 1개 추가")').click();
  await p.locator('.fe b:text-is("동측 계단 앞-소화전2")').waitFor();
  ok(count('ws_eq_add') === e1 + 1 && JSON.stringify(last('ws_eq_add').a.p_d) === JSON.stringify({ kind: 'hyd', floor: '3F', place: '동측 계단 앞', count: 1 }) && await p.locator('.fe:has(b:text-is("동측 계단 앞-소화전2")) input').isChecked(), '10) [+ 1개 추가]: 같은 층·위치에 번호 이어서 한 개 더 · 방금 만든 것 체크됨');
  // 이름 고치기
  await p.locator('.ac:has(> .ac-h .ac-n:text-is("동측 계단 앞")) > .ac-b .ac-act button:has-text("이름 고치기")').click(); await p.locator('#rnNew').waitFor();
  ok(await p.locator('#rnNew').inputValue() === '동측 계단 앞' && /한꺼번에 바뀝니다/.test(await p.locator('.dialog').innerText()), '11) 이름 고치기 창: 지금 이름이 채워져 있고 안내');
  await p.fill('#rnNew', '중복'); await p.click('#rnBtn'); await p.locator('#rnMsg:has-text("같은 이름의 위치가 이미 있습니다")').waitFor();
  ok(true, '11-2) 겹치는 이름이면 창 안에 안내');
  await p.fill('#rnNew', ' 동측  출입구 '); await p.click('#rnBtn');
  await p.locator('.ac-t:has-text("동측 출입구")').waitFor();
  const rn = last('ws_qr_rename').a;
  ok(rn.p_kind === 'hyd' && rn.p_floor === '3F' && rn.p_old === '동측 계단 앞' && rn.p_new === ' 동측  출입구 ' && EQ.filter(e => e.place === '동측 출입구').length === 2, '12) 이름 고치기: 종류·층·옛이름·새이름을 넘기고 위치 안 모두 새 이름으로');
  ok(await p.locator('.fe b:text-is("동측 출입구-소화전1")').count() === 1 && await p.locator('.fe b:text-is("동측 출입구-소화전2")').count() === 1 && await p.locator('.ac-t[aria-expanded="true"]:has-text("동측 출입구")').count() === 1, '12-2) 새 이름으로 바뀌고 펼친 상태 그대로');
  // 검색 → 자동 펼침
  await p.click('button:has-text("모두 접기")'); await p.waitForTimeout(80);
  ok(await p.locator('.fe').count() === 0, '13) [모두 접기] → 전부 접힘');
  await p.fill('input[type=search]', '출입구'); await p.locator('.fe b:text-is("동측 출입구-소화전1")').waitFor();
  ok(await p.locator('.ac-h').count() === 2 && !(await p.locator('.ac-h:has-text("B3")').count()), '14) 검색: 맞는 층·위치만 남고 자동으로 펼쳐져 항목이 바로 보임');
  await p.fill('input[type=search]', ''); await p.waitForTimeout(80);
  ok(await p.locator('.fe').count() === 0, '14-2) 검색을 지우면 다시 접힌 모습');
  await p.click('button:has-text("모두 펼치기")'); await p.locator('.fe').first().waitFor();
  ok(await p.locator('.fe').count() === EQ.filter(e => e.kind === 'hyd').length, '15) [모두 펼치기] → 소화전 전부 보임');
  // 선택: 층 체크 = 그 층 전부, 일부만이면 가운데 표시
  await p.locator('.fe:has(b:text-is("동측 출입구-소화전1")) input').check();
  ok(await p.locator('.ac-h > input[data-part]').count() >= 1 && await p.evaluate(() => document.querySelector('.ac-h > input[data-part]').indeterminate), '16) 일부만 고르면 층·위치 체크칸이 「일부 선택」 모양');
  await p.locator('.ac-h:has-text("B3") > input').check();
  ok(await p.locator('.ac-h:has-text("B3") > input').isChecked() && /출력 \(2\)/.test(await p.locator('.tools').innerText()), '17) 층 체크칸 = 그 층 전부 고르기');
  await p.locator('.ac-h:has-text("B3") > input').uncheck();
  // 라벨 미리보기 + 인쇄하면 「미인쇄」 사라짐
  await p.locator('.ac-h:has-text("3F") > input').check();
  await p.click('button:has-text("출력")'); await p.locator('.pvbox .label').first().waitFor();
  ok(await p.locator('.pvbox .label b').first().innerText() === '동측 출입구-소화전1' && !!(await p.locator('.pvbox .label img').first().getAttribute('src')), '18) 라벨 미리보기: 「동측 출입구-소화전1」 이름 + QR 그림');
  await p.evaluate(() => { window.print = () => { window.__printed = true; }; });
  await p.click('button:has-text("1장 시험 인쇄")'); await p.waitForTimeout(400);
  ok(count('ws_qr_printed') === 0, '19) 1장 시험 인쇄는 「인쇄함」으로 치지 않음');
  await p.locator('.ac-h:has-text("3F") > input').check().catch(() => {});
  await p.click('button:has-text("출력")'); await p.locator('.pvbox .label').first().waitFor();
  await p.click('#pvGo'); await called('ws_qr_printed', 0);
  const pr = last('ws_qr_printed').a;
  ok(pr.p_kind === 'hyd' && pr.p_ids.length === 2 && EQ.filter(e => e.printed && e.place === '동측 출입구').length === 2, '20) [인쇄] → 서버에 「인쇄함」 기록 (종류·번호들)');
  ok(await p.locator('.fe:has(b:text-is("동측 출입구-소화전1")) .chip:text-is("미인쇄")').count() === 0, '20-2) 인쇄한 것은 「미인쇄」 딱지가 사라짐');
  // 소화기 탭: 층 → 위치, ?fe=
  await p.click('.seg button:text-is("소화기")'); await p.locator('.ac-h:has-text("1F")').waitFor();
  ok(await p.evaluate(() => qrUrl('x')).then(u => /\?fe=x$/.test(u)) && last('ws_fe_list'), '21) 소화기 탭으로 돌아오면 QR 주소는 ?fe=');
  await shot(p, 'b3_fe_tab');
  // 삭제: 새로 만든 소화전 전부 지우기
  await p.click('.seg button:text-is("소화전")'); await p.locator('.ac-h:has-text("B3")').waitFor();
  await p.click('button:has-text("모두 펼치기")'); await p.locator('.fe').first().waitFor();
  for (const nm of ['동측 출입구-소화전2', '주차장 A-소화전1']) await p.locator('.fe:has(b:text-is("' + nm + '")) input').check();
  await p.click('button.warn:has-text("삭제")'); await p.click('#dBtn');
  await p.locator('.fe b:text-is("주차장 A-소화전1")').waitFor({ state: 'detached' });
  const del = last('ws_eq_delete').a;
  ok(del.p_ids.length === 2 && del.p_kind === 'hyd' && !EQ.some(e => e.name === '주차장 A-소화전1'), '22) 삭제: 고른 번호와 종류를 넘기고 목록에서 빠짐');
  // 뒷 시험(③ 현황 등)이 쓰는 자료로 되돌림: 소화전 1·공기호흡기 1
  for (let i = EQ.length - 1; i >= 0; i--) if (![T1, T2].includes(EQ[i].token)) EQ.splice(i, 1);
  EQ[0].place = '동측 계단 앞'; EQ[0].name = '동측 계단 앞-소화전1';
  await p.evaluate(() => { S.qrKind = 'fe'; });

  // ── ③ 층별 현황 ──
  await p.evaluate(() => openHyd());
  await p.locator('.floor').first().waitFor();
  const tree = await p.locator('.tree').innerText();
  ok(/전체 2곳 \(소화전 1 · 소화기 0 · 공기호흡기 1\)/.test(tree) && /2F[\s\S]*소화전 0 · 소화기 0 · 공기호흡기 1/.test(tree) && /3F[\s\S]*소화전 1 · 소화기 0 · 공기호흡기 0/.test(tree) && /미입력 1/.test(tree), '11) ③ 현황: 층마다 「소화전 n · 공기호흡기 n」 + 미입력 표시');
  ok(/기한 지남 · 미입력 2곳/.test(await p.locator('.banner').first().innerText()), '11-2) ③ 현황 알림 단위는 「곳」(소화기는 「대」)');
  await shot(p, 'c_status');
  ok(await p.locator('.mnav').innerText().then(t => t.includes(YM.slice(0, 4) + '년')), '12) 월 이동 칸 + 입력 기간 안내 (소화기와 같은 모양)');
  await p.click('.floor:has-text("3F")'); await p.locator('.store-h b:text-is("소화전")').waitFor();
  ok(/미입력|입력 없음/.test(await p.locator('.feb').first().innerText()), '13) 층을 누르면 위치별 목록 (아직 점검 전)');
  DONE[T1] = { checkId: 'WS-EC-1', state: '이상있음' };
  await p.evaluate(() => loadHyd(S.hq.ym)); await p.locator('.feb:has-text("동측 계단 앞")').waitFor();
  await p.evaluate(() => { S.view = 'hydfl'; S.hfloor = '3F'; render(); });
  await p.click('.feb:has-text("동측 계단 앞")'); await p.locator('.dialog img').first().waitFor();
  const dl = await p.locator('.dialog').innerText();
  await shot(p, 'e_detail');
  ok(/점검자 홍길동/.test(dl) && /누수 있음/.test(dl) && /배관 이음부 물방울/.test(dl) && await p.locator('.dialog img').count() === 3, '14) 항목을 누르면 점검자·항목별 정상/이상·이상 내용·사진 3장');
  await p.evaluate(() => hydDetail('WS-EC-2')); await p.locator('.dialog .ph2 img').first().waitFor();
  ok(await p.locator('.dialog .ph2 img').count() === 2 && await p.locator('.dialog img').count() === 3, '14-0) 상세 창: 소화기 사진이 2장이면 .ph2 에 2장 나란히 표시');
  await p.evaluate(() => hydDetail('WS-EC-1')); await p.locator('.dialog img').first().waitFor();
  // 점검 내용 팝업 (결정 290): PC는 지금 크기 + 아래 [점검 기록 삭제] [닫기]
  let box = await p.locator('.dialog').boundingBox();
  ok(box.width <= 521 && await p.locator('.dialog .df button').allInnerTexts().then(x => x.join() === '점검 기록 삭제,닫기'), '14-1) PC: 팝업 너비 그대로(520) · 아래 [점검 기록 삭제] [닫기] ' + Math.round(box.width));
  await p.click('.dialog button:text-is("점검 기록 삭제")'); await p.locator('#ddBtn').waitFor();
  ok(/동측 계단 앞/.test(await p.locator('.dialog').innerText()) && /「미입력」으로 돌아가고/.test(await p.locator('.dialog').innerText()), '14-2) 삭제 확인 창: 이름 · 미입력으로 돌아간다는 안내');
  await p.click('.dialog button:text-is("취소")'); await p.locator('.dialog .df').waitFor();
  ok(count('ws_eq_check_delete') === 0, '14-3) 취소 → 점검 내용 팝업으로 돌아감 (안 지움)');
  // 휴대폰 크기: 화면에 꽉, 아래 버튼 줄이 화면 안에 보임
  await p.setViewportSize({ width: 390, height: 700 }); await p.waitForTimeout(150);
  box = await p.locator('.dialog').boundingBox(); const fb = await p.locator('.dialog .df').boundingBox();
  ok(Math.abs(box.width - 390) < 2 && Math.abs(box.height - 700) < 2 && fb.y + fb.height <= 701 && await p.locator('.dialog .db').evaluate(e => e.scrollHeight > e.clientHeight), '14-4) 휴대폰: 팝업이 화면에 꽉 · 버튼 줄은 화면 안 · 사진은 안에서 스크롤 ' + JSON.stringify([box.width, box.height, fb.y + fb.height]));
  await shot(p, 'e_detail_m');
  await p.setViewportSize({ width: 1280, height: 900 });
  n0 = count('ws_eq_check_delete');
  await p.click('.dialog button:text-is("점검 기록 삭제")'); await p.click('#ddBtn'); await called('ws_eq_check_delete', n0); await p.locator('.dialog').waitFor({ state: 'detached' });
  await p.locator('.feb:has-text("동측 계단 앞") .chip:has-text("미입력")').waitFor();
  ok(last('ws_eq_check_delete').a.p_check_id === 'WS-EC-1' && !DONE[T1], '14-5) 삭제 → 그 점검번호만 지우고 목록이 「미입력」으로');

  // ── ③ 층 화면 고르기 삭제 · 소장·부소장·파트장만 (결정 384) ──
  DONE[T1] = { checkId: 'WS-EC-1', state: '정상' };
  await p.evaluate(() => loadHyd(S.hq.ym)); await p.evaluate(() => { S.view = 'hydfl'; S.hfloor = '3F'; S.hdel = false; render(); });
  await p.locator('.feb:has-text("동측 계단 앞") .chip:has-text("점검완료")').waitFor();
  ok(await p.locator('button.btn.del:text-is("점검 삭제")').count() === 1, '14-6) 소장: 층 화면 위 [점검 삭제]');
  await p.click('button.btn.del:text-is("점검 삭제")');
  ok(await p.locator('button:has-text("선택 0개 삭제")').isDisabled(), '14-7) 고르기 모드: 고르기 전에는 [선택 0개 삭제] 못 누름');
  await p.click('.feb:has-text("동측 계단 앞")');
  ok(await p.locator('.feb[aria-pressed="true"]').count() === 1 && await p.locator('.dialog').count() === 0, '14-8) 점검완료 항목을 누르면 골라짐 (내용 창 안 열림)');
  await p.click('button:has-text("선택 1개 삭제")'); await p.locator('#ckBtn').waitFor();
  ok(/점검 1개 삭제/.test(await p.locator('.dialog').innerText()) && /등록된 소화전·소화기·공기호흡기와 QR은 그대로/.test(await p.locator('.dialog').innerText()), '14-9) 확인 창: 개수 · 등록된 장비는 남는다는 안내');
  await shot(p, 'e_hdel');
  n0 = count('ws_eq_check_delete');
  await p.click('#ckBtn'); await called('ws_eq_check_delete', n0); await p.locator('.dialog').waitFor({ state: 'detached' });
  await p.locator('.feb:has-text("동측 계단 앞") .chip:has-text("미입력")').waitFor();
  ok(last('ws_eq_check_delete').a.p_check_id === 'WS-EC-1' && !DONE[T1] && await p.locator('button:has-text("선택")').count() === 0, '14-10) 삭제 → 「미입력」으로 · 고르기 모드 끝');
  // 그 밖의 직원: 층 화면 버튼 없음 · 점검 내용 창은 [닫기]만
  DONE[T1] = { checkId: 'WS-EC-1', state: '정상' };
  await p.evaluate(() => loadHyd(S.hq.ym)); await p.evaluate(() => { S.user.role = '직원'; S.view = 'hydfl'; S.hfloor = '3F'; render(); });
  await p.locator('.feb:has-text("동측 계단 앞") .chip:has-text("점검완료")').waitFor();
  ok(await p.locator('button:text-is("점검 삭제")').count() === 0 && /소장 · 부소장 · 파트장만/.test(await p.locator('.wrap.list').innerText()), '14-11) 직원: 층 화면에 삭제 버튼 없음 · 안내 한 줄');
  await p.click('.feb:has-text("동측 계단 앞")'); await p.locator('.dialog .df').waitFor();
  ok(await p.locator('.dialog .df button').allInnerTexts().then(x => x.join() === '닫기'), '14-12) 직원: 점검 내용 창은 [닫기]만');
  await p.evaluate(() => { closeDialog(); S.user.role = '소장'; }); delete DONE[T1];

  // ── 앱에는 점검 입력이 없음 (조회만) — 입력은 QR을 찍은 휴대폰 화면 eq.html 에서만 (결정 230) ──
  await p.evaluate(() => openHyd()); await p.locator('.floor').first().waitFor();
  const hy = await p.locator('.wrap.list').innerText();
  ok(/조회만 됩니다/.test(hy) && /QR을 휴대폰으로 찍어서/.test(hy) && !(await p.locator('button:has-text("점검 입력")').count()), '15) ③ 현황: 「조회만 됩니다 · 입력은 QR을 휴대폰으로」 안내, 점검 입력 버튼 없음');
  ok(!(await p.evaluate(() => typeof openEqPick !== 'undefined' || typeof renderEqPick !== 'undefined')), '16) 앱 코드에서 ④⑤ 고르기 화면이 사라짐');
  await p.goto(BASE + 'eq.html?eq=' + T1);   // QR을 찍은 것과 같음

  // ── eq.html 로그인 상태: 소화전 입력 (휴대폰 크기 — 카메라 화면은 휴대폰용) ──
  await p.setViewportSize({ width: 390, height: 844 });
  await p.locator('#send').waitFor();
  const hd = await p.locator('.fp').innerText();
  ok(/동측 계단 앞-소화전1/.test(hd) && /3F · 이번 달/.test(hd) && /점검자 홍길동/.test(hd) && /로그인한 직원 홍길동 님으로 열렸습니다/.test(hd) && /기한 후 입력/.test(hd) && await p.locator('.seg').count() === 4 && await p.locator('.shot').count() === 5 && await p.locator('#shot_fx .shot').count() === 2 && /4\. 소화기/.test(hd) && /1장만 찍어도 저장/.test(hd), '17) 로그인 상태: PIN 없이 열림 · 점검자 = 내 이름 · 기한 후 안내 · 항목 4개(4. 소화기 사진 칸 2개)');
  ok(await p.locator('#send').isDisabled() && /외관, 누수 여부, 청소 상태, 소화기 사진을 찍어 주세요/.test(await p.locator('#miss').innerText()), '18) 사진 4장이 없으면 [저장하기] 꺼짐 + 빠진 항목 안내');
  const shoot = async k => {
    await p.evaluate(kk => openCamera(kk), k); await p.locator('#shutter').waitFor();
    await p.setInputFiles('#file', GAUGE);
    await p.locator('button:has-text("이 사진 쓰기")').click(); await p.locator('.cam').waitFor({ state: 'detached' });
  };
  await p.click('#bad_leak'); await p.locator('#memo_leak').waitFor();
  ok(await p.locator('#memo_ext').isHidden(), '19) 「이상」을 고르면 이상 내용 칸이 나옴 (다른 항목엔 없음)');
  await p.fill('#memo_leak', '배관 이음부 물방울');
  for (const k of ['ext', 'leak']) await shoot(k);
  ok(await p.locator('#send').isDisabled() && /청소 상태, 소화기 사진/.test(await p.locator('#miss').innerText()), '20) 2장만 찍으면 아직 꺼짐 (청소 상태·소화기 남음)');
  await shoot('clean'); await shoot('fx');
  await shot(p, 'g_form');
  ok(await p.locator('#send').isEnabled() && await p.locator('#shot_fx .shot-done').count() === 1 && await p.locator('#shot_fx .shot').count() === 1, '21) 소화기 1장만 찍어도 [저장하기] 켜짐 (두 번째 칸은 선택)');
  // 두 번째 칸만 찍었을 때도 저장 가능, 2장 모두 찍으면 5장 업로드 확인
  await p.locator('#shot_fx button:text-is("삭제")').click();
  ok(await p.locator('#send').isDisabled() && /소화기 사진을 찍어 주세요/.test(await p.locator('#miss').innerText()), '21-1) 소화기 사진 삭제 → [저장하기] 다시 꺼짐');
  await shoot('fx_2');
  ok(await p.locator('#send').isEnabled(), '21-2) 소화기 두 번째 칸 1장만 찍어도 [저장하기] 켜짐');
  await shoot('fx');
  ok(await p.locator('#shot_fx .shot-done').count() === 2 && await p.locator('#send').isEnabled(), '21-3) 소화기 2장 모두 찍기 가능');
  await p.locator('#shot_fx .shot-done').nth(1).locator('button:text-is("삭제")').click();
  ok(await p.locator('#shot_fx .shot-done').count() === 1 && await p.locator('#send').isEnabled(), '21-4) 두 번째 사진 지워도 1장 남아 [저장하기] 유지');
  const u0 = UPLOADS.length;
  await p.click('#send'); await p.locator('text=저장했습니다').waitFor();
  const sub = last('ws_eq_submit').a, ups = UPLOADS.slice(u0);
  ok(ups.length === 4 && ups.every(x => new RegExp('^equip/' + T1 + '/' + YM + '/[a-z0-9]+\\.jpg$').test(x.p) && x.type === 'image/jpeg'), '22) 사진 4장을 버킷 equip/{QR}/연월/ 아래 JPEG로 올림 ' + (ups[0] && ups[0].p));
  ok(sub.p_token === TK && sub.p_qr === T1 && sub.p_d.items.leak.bad === true && sub.p_d.items.leak.memo === '배관 이음부 물방울' && sub.p_d.items.ext.bad === false && sub.p_d.items.ext.memo === '' && Object.keys(sub.p_files).sort().join() === 'clean,ext,fx,leak' && sub.p_files.ext.path.startsWith('equip/' + T1), '23) DB 함수에 내 표·QR·항목별 정상/이상·이상 내용·사진 주소를 넘김 (사진 내용은 안 보냄)');
  const dn = await p.locator('.fp').innerText();
  await shot(p, 'h_done');
  ok(/이상 있음으로 기록/.test(dn) && /점검자 홍길동/.test(dn) && /WS-EC-1/.test(dn) && await p.locator('a.btn:has-text("업무지원 앱으로")').getAttribute('href') === 'app.html', '24) 끝 화면: 이상 있음으로 기록 · 점검자 · 저장 번호 · [업무지원 앱으로]');

  // ── 같은 달 다시 입력(덮어쓰기) — 소화기 2장 모두 찍어 저장 ──
  await p.reload(); await p.locator('#send').waitFor();
  ok(/이미 있습니다/.test(await p.locator('.main').innerText()), '25) 이번 달 이미 있으면 안내가 뜸');
  for (const k of ['ext', 'leak', 'clean', 'fx', 'fx_2']) await shoot(k);
  const u1 = UPLOADS.length; await p.click('#send'); await p.locator('.dialog:has-text("이번 달 입력이 이미 있습니다")').waitFor();
  ok(UPLOADS.length === u1, '26) 덮어쓰기 확인창이 먼저 — 사진은 아직 안 올림');
  await p.click('.dialog button:has-text("바꾸기")'); await p.locator('text=저장했습니다').waitFor();
  const sub2 = last('ws_eq_submit').a;
  ok(sub2.p_d.overwrite === true && UPLOADS.length - u1 === 5 && Object.keys(sub2.p_files).sort().join() === 'clean,ext,fx,fx_2,leak', '27) 「바꾸기」 → overwrite: true · 소화기 2장 포함 5장 저장');

  // ── 공기호흡기 입력: 용기·면체 사진만 (결정 392) ──
  await p.goto(BASE + 'eq.html?eq=' + T2); await p.locator('#send').waitFor();
  const am = await p.locator('.main').innerText();
  ok(/1\. 용기[\s\S]*2\. 면체/.test(am) && !/충전량|압력조절기|외관/.test(am) && await p.locator('.seg').count() === 0 && await p.locator('.shot').count() === 2 && await p.locator('.shot svg[viewBox="0 0 230 230"]').count() === 0, '28) 공기호흡기: 용기·면체 사진 칸 2개만 · 정상/이상 버튼·압력계 그림 없음');
  ok(await p.locator('#send').isDisabled() && /용기, 면체 사진을 찍어 주세요/.test(await p.locator('#miss').innerText()), '29) 사진 2장 전에는 [저장하기] 꺼짐 + 빠진 항목 안내');
  await p.evaluate(() => openCamera('can')); await p.locator('#shutter').waitFor();
  ok(await p.locator('.view svg').count() === 0 && /용기 사진을 찍어/.test(await p.locator('#camMsg').innerText()), '30) 용기 촬영: 안내선 없이 「사진을 찍어 주세요」');
  await p.click('.cam-top button[aria-label="닫기"]');
  await shoot('can'); await shoot('mask');
  ok(await p.locator('#send').isEnabled(), '30-2) 용기·면체 2장을 찍으면 [저장하기] 켜짐 (정상/이상 고르기 없이)');

  // ── QR 오류 ──
  await p.goto(BASE + 'eq.html?eq=zzzzzzzzzzzz'); await p.locator('.note').waitFor();
  ok(/삭제된 QR/.test(await p.locator('.note').innerText()), '31) 없는/삭제된 QR → 안내');
  await p.goto(BASE + 'eq.html?eq=abc'); await p.locator('.note').waitFor();
  ok(/올바르지 않습니다/.test(await p.locator('.note').innerText()), '32) 모양이 틀린 QR → 안내 (서버에 묻지 않음)');

  // 휴대폰이 어두운 테마여도 QR 점검 화면은 밝게 (결정 444)
  const dk = await mk(''), dp = await dk.newPage(); await dp.emulateMedia({ colorScheme: 'dark' });
  for (const u of ['eq.html?eq=' + T1, 'check-sb.html?fe=abc']) {
    await dp.goto(BASE + u); await dp.evaluate(() => localStorage.setItem('fm_theme', 'dark')); await dp.reload();
    ok(await dp.evaluate(() => !document.documentElement.dataset.theme && localStorage.getItem('fm_theme') === 'dark'), '32-1) 어두운 테마에서도 밝게, 앱 설정은 그대로: ' + u);
  }
  await dp.evaluate(() => localStorage.removeItem('fm_theme')); await dk.close();

  // ── 바로가기 index.html: ?eq= → eq.html ──
  await p.goto(BASE + 'index.html?eq=' + T1); await p.waitForURL(/eq\.html\?eq=/);
  ok(true, '33) 바로가기 페이지: QR 주소(?eq=)를 eq.html 로 보냄');

  // ── 로그인 안 한 사람 ──
  const g = await mk(''); const gp = await g.newPage(); gp.on('pageerror', e => errs.push(e.message));
  const o0 = count('ws_eq_open');
  await gp.goto(BASE + 'eq.html?eq=' + T1); await gp.locator('.t').waitFor();
  const gt = await gp.locator('.fp').innerText();
  await shot(gp, 'i_guest');
  ok(count('ws_eq_open') === o0 && /점검 입력은 앱에 로그인한 직원만/.test(gt) && !(await gp.locator('#send').count()), '34) 로그인 안 함: 입력 칸 없음 · 로그인 안내');
  const gh = await gp.content().then(h => h.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, ''));
  const c35 = [/홍\*동/.test(gt), /김\*수/.test(gt), !/홍길동/.test(gt), /누수 있음/.test(gt), /배관 이음부 물방울/.test(gt), /미입력/.test(gt), /기한 후/.test(gt), !/<img|\.jpg|\/storage\/v1/.test(gh)];   // 사진 그림·주소가 없어야 함 (글꼴 링크는 상관없음)
  ok(!c35.includes(false), '35) 지난 점검 표: 정상/이상 칸 · 이상 내용 · 미입력 · 기한 후 · 이름은 가림 · 사진 없음');
  await Promise.all([gp.waitForURL(/\/ws\/app\.html$/), gp.click('#login')]);
  ok(await gp.evaluate(() => sessionStorage.getItem('ws_after')) === BASE + 'eq.html?eq=' + T1, '36) [앱에 로그인하기]: 돌아올 QR 주소를 기억하고 앱으로');
  // 앱이 로그인을 마치면 그 QR 화면으로 (같은 사이트 eq.html 만)
  await Promise.all([gp.waitForURL(/eq\.html\?eq=/), gp.evaluate(() => afterLogin())]);
  ok(true, '37) 로그인 뒤 afterLogin → 기억해 둔 QR 입력 화면으로 돌아감');
  await gp.goto(BASE + 'app.html');
  for (const bad of ['https://evil.example/ws/eq.html?eq=' + T1, BASE + 'app.html?eq=' + T1, BASE + 'eq.html?eq=short']) {
    await gp.evaluate(a => sessionStorage.setItem('ws_after', a), bad);
    ok(await gp.evaluate(() => afterLogin()) === false && /\/ws\/app\.html$/.test(gp.url()), '38) 엉뚱한 돌아올 주소는 무시: ' + bad.slice(0, 40));
  }
  await gp.goto(BASE + 'eq.html?eq=' + T2); await gp.locator('.t').waitFor();
  const ga = await gp.locator('.fp').innerText();
  ok(/장비 정보[\s\S]*구입일자[\s\S]*2014\.08[\s\S]*제조번호[\s\S]*564[\s\S]*충전기한[\s\S]*2027\.06/.test(ga) && /점검월[\s\S]*점검유무[\s\S]*점검자/.test(ga) && /점검 완료/.test(ga) && /미점검/.test(ga) && /홍\*동/.test(ga) && !/홍길동|충전량|압력조절기/.test(ga) && !(await gp.locator('#send').count()), '39-2) 공기호흡기 QR(로그인 안 함): 구입일자·제조번호·충전기한 + 점검월·점검유무·점검자(이름 가림)');
  await shot(gp, 'i_guest_air');
  // 표는 있는데 로그인이 풀린 경우(서버가 LOGIN) → 로그인 안 한 화면
  const s = await mk('S001.' + (Date.now() + 3600e3) + '.old'); const sp = await s.newPage();
  await sp.goto(BASE + 'eq.html?eq=' + T1); await sp.locator('.t').waitFor();
  ok(/점검 입력은 앱에 로그인한 직원만/.test(await sp.locator('.fp').innerText()), '39) 저장된 표가 틀렸거나 풀렸으면 → 지난 점검 표 화면으로');
  const x = await mk(); const xp = await x.newPage();
  await xp.goto(BASE + 'eq.html?eq=' + T1); await xp.locator('.t').waitFor();
  ok(true, '40) 표가 아예 없어도 지난 점검 표');

  // ── 매장별 소화기 수량 엑셀 올리기·내려받기 (결정 244) ──
  const XLS = { '1F': [[], ['NO.', '브랜드명', '소화기 개수'], ['1', '카페', '3'], ['2', '신규 매장', '2'], ['', '계', '5']], '5F': [[], ['NO.', '브랜드명', '소화기 개수'], ['1', ' 꼼  데 ', '1'], ['2', '없는수량', ''], ['', '계', '1']], '메모': [['x']] };
  const FX = 'window.XLSX={read:()=>{const X=window.__XLS||' + JSON.stringify(XLS) + ';return {SheetNames:Object.keys(X),Sheets:X};},utils:{sheet_to_json:w=>w,book_new:()=>({SheetNames:[],Sheets:{}}),aoa_to_sheet:a=>a,book_append_sheet:(wb,w,n)=>{wb.SheetNames.push(n);wb.Sheets[n]=w;}},writeFile:(wb,n)=>{window.__xl={name:n,sheets:wb.SheetNames,rows:wb.Sheets};}};';
  const xc = await mk(TK, FX), xp2 = await xc.newPage(); xp2.on('pageerror', e => errs.push(e.message)); xp2.on('dialog', d => d.accept());
  await xp2.goto(BASE + 'app.html'); await xp2.locator('.grid6').waitFor();
  await xp2.evaluate(() => openStatus()); await xp2.locator('.tree').waitFor();
  ok(!/엑셀 올리기/.test(await xp2.locator('.wrap.list').innerText()), '42) ② 매장별 현황에는 엑셀 버튼이 없음 (QR 관리로 옮김, 결정 296)');
  await xp2.evaluate(() => openQr()); await xp2.locator('.seg button.on:text-is("소화기")').waitFor(); await xp2.locator('.wrap.list label:has-text("엑셀 올리기")').waitFor();
  ok(/엑셀 내려받기/.test(await xp2.locator('.wrap.list').innerText()), '42-1) QR 관리 › 소화기 탭에 [엑셀 올리기] [엑셀 내려받기]');
  await xp2.setInputFiles('.wrap.list input[type=file]', { name: '소화기.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from('x') });
  const nAdd0 = count('ws_fe_add');
  await xp2.locator('.dialog h2:has-text("엑셀 올리기")').waitFor();
  const pv = await xp2.locator('.dialog').innerText();
  ok(/1F · 5F/.test(pv) && /카페[\s\S]*3대[\s\S]*1대[\s\S]*\+2 등록/.test(pv) && /신규 매장[\s\S]*새 매장[\s\S]*\+2 등록/.test(pv) && /꼼 데[\s\S]*\+1 등록/.test(pv) && /새로 등록 \+5대/.test(pv) && !/없는수량|계\b/.test(pv.replace('엑셀 올리기', '')) && !/메모/.test(pv), '43) 미리보기: 층 시트(1F·5F)만, 「계」·수량 없는 줄·층 아닌 시트는 뺌, 부족분 +5대');
  ok(count('ws_fe_add') === nAdd0, '44) 미리보기만으로는 저장하지 않음');
  await shot(xp2, 'x_preview');
  n0 = count('ws_fe_add'); await xp2.click('#xlGo'); await called('ws_fe_add', n0 + 2); await xp2.locator('.dialog').waitFor({ state: 'detached' });
  const adds = CALLS.filter(c => c.fn === 'ws_fe_add').slice(n0).map(c => c.a.p_d.floor + '|' + c.a.p_d.store + '|' + c.a.p_d.count).join();
  ok(adds === '1F|카페|2,1F|신규 매장|2,5F|꼼 데|1', '45) 등록하기 → 부족한 만큼만 소화기 등록 ' + adds);
  await xp2.setInputFiles('.wrap.list input[type=file]', { name: '소화기.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from('x') });
  await xp2.locator('.dialog h2:has-text("엑셀 올리기")').waitFor();
  ok(/등록할 것 없음/.test(await xp2.locator('.dialog').innerText()) && await xp2.locator('#xlGo').isDisabled() && !/대 초과/.test(await xp2.locator('.dialog').innerText()), '46) 같은 파일을 다시 올리면 「등록할 것 없음」(중복 등록 안 됨)');
  await xp2.click('.dialog button:text-is("취소")');
  ok(await xp2.locator('.ac-h:has-text("5F")').count() === 1, '47) 등록 뒤 QR 목록을 다시 읽음 (5F 층 생김)');
  await xp2.evaluate(() => xlDown('5F')); await xp2.waitForFunction(() => window.__xl);
  const xd = await xp2.evaluate(() => window.__xl);
  ok(xd.name === '소화기 현황_5F.xlsx' && xd.sheets.join() === '5F' && JSON.stringify(xd.rows['5F'].slice(1)) === JSON.stringify([['NO.', '브랜드명', '소화기 개수'], [1, '꼼 데', 1], ['', '계', { t: 'n', f: 'SUM(C3:C3)', v: 1 }]]), '49) 내려받기: 올린 양식과 같은 칸 (시트 이름=층, NO·브랜드명·소화기 개수, 계) ' + JSON.stringify(xd.rows['5F']));
  await xp2.evaluate(() => { window.__xl = null; });
  await xp2.click('button:has-text("엑셀 내려받기")'); await xp2.waitForFunction(() => window.__xl);
  const xs = (await xp2.evaluate(() => window.__xl)).sheets.join(); ok(/^(B3,)?1F,5F(,10F)?$/.test(xs), '50) 소화기 탭에서 내려받으면 등록된 층 모두, 층 순서대로 ' + xs);

  // ── QR 관리 › 소화전·공기호흡기 탭 엑셀 (결정 296): 개수만, 「층+종류+두 자리 번호」 이름 ──
  await xp2.evaluate(() => { window.__XLS = { B1F: [[], ['NO.', '소화전 개수', '공기호흡기 개수', '공기호흡기 구입일자', '공기호흡기 제조번호', '충전기한'], ['1', '2', '1', '2014.1', '564', '2027.06']], '3F': [[], ['NO.', '소화전 개수', '공기호흡기 개수'], ['1', '2', '0'], ['', '.', '']], 메모: [['x']] }; });
  await xp2.click('.seg button:text-is("소화전")'); await xp2.locator('.wrap.list label:has-text("엑셀 올리기")').waitFor();
  await xp2.setInputFiles('.wrap.list input[type=file]', { name: '소화전공기호흡기 현황_전체.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from('x') });
  await xp2.locator('.dialog h2:has-text("엑셀 올리기 — 소화전")').waitFor();
  const hv = await xp2.locator('.dialog').innerText();
  ok(/B1[\s\S]*2개[\s\S]*0개[\s\S]*\+2 등록/.test(hv) && /3F[\s\S]*2개[\s\S]*1개[\s\S]*\+1 등록/.test(hv) && /B1소화전01/.test(hv) && /등록하기 \(\+3개\)/.test(hv), '59) 소화전 탭 미리보기: 시트 B1F→B1, 소화전 칸만, 지금 개수와 비교 (+3), 이름 예 B1소화전01');
  n0 = count('ws_eq_add'); await xp2.click('#eqxGo'); await called('ws_eq_add', n0 + 1); await xp2.locator('.dialog').waitFor({ state: 'detached' });
  const eqa = CALLS.filter(c => c.fn === 'ws_eq_add').slice(n0).map(c => c.a.p_d.kind + '|' + c.a.p_d.floor + '|' + c.a.p_d.auto + '|' + c.a.p_d.count).join();
  ok(eqa === 'hyd|B1|true|2,hyd|3F|true|1' && EQ.some(e => e.name === 'B1소화전02') && EQ.some(e => e.name === '3F소화전01'), '60) 등록하기 → 위치 없이 자동 이름으로 부족분만 ' + eqa);
  await xp2.click('.seg button:text-is("공기호흡기")'); await xp2.locator('.wrap.list label:has-text("엑셀 올리기")').waitFor();
  await xp2.setInputFiles('.wrap.list input[type=file]', { name: '소화전공기호흡기 현황_전체.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from('x') });
  await xp2.locator('.dialog h2:has-text("엑셀 올리기 — 공기호흡기")').waitFor();
  const av = await xp2.locator('.dialog').innerText();
  ok(/등록하기 \(\+1개\) · 정보 1대/.test(av) && /구입일자 · 제조번호 · 충전기한도 함께 저장/.test(av), '61) 공기호흡기 탭: 같은 파일에서 공기호흡기 칸만 (+1) · 구입일자·제조번호·충전기한 1대분도 함께');
  n0 = count('ws_eq_add'); await xp2.click('#eqxGo'); await called('ws_eq_add', n0); await xp2.locator('.dialog').waitFor({ state: 'detached' });
  ok(EQ.some(e => e.name === 'B1공기호흡기01'), '62) B1공기호흡기01 등록');
  const infoCall = last('ws_eq_info_save');
  ok(infoCall && infoCall.a.p_rows.length === 1 && infoCall.a.p_rows[0].buy === '2014.10' && infoCall.a.p_rows[0].serial === '564' && infoCall.a.p_rows[0].fill === '2027.06' && EQ.find(e => e.name === 'B1공기호흡기01').buy === '2014.10', '62-2) 엑셀의 정보가 새로 등록한 공기호흡기에 저장 (끝 0이 잘린 2014.1 → 2014.10)');
  // [정보] 창: 한 대씩 고치기
  await xp2.evaluate(() => eqInfoDlg(S.qr.items.find(i => i.name === 'B1공기호흡기01').id)); await xp2.locator('#ei_serial').waitFor();
  ok(await xp2.locator('#ei_buy').inputValue() === '2014.10' && await xp2.locator('#ei_serial').inputValue() === '564' && await xp2.locator('#ei_fill').inputValue() === '2027.06', '62-3) [정보] 창: 지금 값이 채워져 있음');
  await xp2.fill('#ei_serial', '777'); n0 = count('ws_eq_info_save'); await xp2.click('.dialog button:text-is("저장")'); await xp2.locator('.dialog').waitFor({ state: 'detached' });
  ok(count('ws_eq_info_save') === n0 + 1 && last('ws_eq_info_save').a.p_rows[0].serial === '777' && /제조번호 777/.test(await xp2.evaluate(() => eqInfoText(S.qr.items.find(i => i.name === 'B1공기호흡기01')))), '62-4) 제조번호를 고쳐 저장 → 목록 줄에 바뀐 정보');
  await xp2.evaluate(() => { eqInfoDlg(S.qr.items.find(i => i.name === 'B1공기호흡기01').id); }); await xp2.fill('#ei_serial', '564'); await xp2.click('.dialog button:text-is("저장")'); await xp2.locator('.dialog').waitFor({ state: 'detached' });
  await xp2.evaluate(() => { window.__xl = null; }); await xp2.click('button:has-text("엑셀 내려받기")'); await xp2.waitForFunction(() => window.__xl);
  const ed2 = await xp2.evaluate(() => window.__xl);
  ok(ed2.name === '소화전공기호흡기 현황_전체.xlsx' && ed2.sheets[0] === 'B1F' && JSON.stringify(ed2.rows.B1F.slice(1)) === JSON.stringify([['NO.', '소화전 개수', '공기호흡기 개수', '공기호흡기 구입일자', '공기호흡기 제조번호', '충전기한'], [1, 2, 1, '2014.10', '564', '2027.06']]), '63) 내려받기: 올린 양식 그대로 (B1F 시트, 소화전·공기호흡기 개수) ' + JSON.stringify(ed2.sheets));
  await xp2.evaluate(() => openStatus()); await xp2.locator('.tree').waitFor();

  // ── ② 층 화면 [점검 삭제] (결정 386): 점검표만 골라 지움, 등록된 소화기는 안 지움 ──
  await xp2.evaluate(() => { S.floor = '1F'; go('floor'); }); await xp2.locator('.store').first().waitFor();
  ok(await xp2.locator('button:text-is("점검 삭제")').count() === 1 && await xp2.locator('button:text-is("소화기 삭제")').count() === 0, '51) 층 화면에 [점검 삭제] 버튼 ([소화기 삭제]는 없음)');
  await xp2.click('button:text-is("점검 삭제")');
  ok(/지울 점검을 눌러 고르세요/.test(await xp2.locator('.wrap.list').innerText()) && await xp2.locator('button:has-text("선택 0개 삭제")').isDisabled() && await xp2.locator('.feb:has-text("신규 매장-소화기1")').isDisabled() && await xp2.locator('.store:has-text("신규 매장") button:text-is("전체 선택")').count() === 0, '52) 고르기 모드: 안내 · [선택 0개 삭제] 꺼짐 · 점검 전 소화기는 못 고름');
  await xp2.click('.feb:has-text("카페-소화기1")');
  ok(await xp2.locator('button:text-is("선택 1개 삭제")').count() === 1, '53) 점검완료 소화기를 누르면 골라짐 → 「선택 1개 삭제」');
  await xp2.click('button:text-is("선택 1개 삭제")');
  const ask = await xp2.locator('.dialog').innerText();
  ok(/점검 1개 삭제/.test(ask) && /카페-소화기1/.test(ask) && /등록된 소화기와 QR은 그대로/.test(ask), '54) 확인 창: 지울 점검 목록 + 등록된 소화기는 남는다는 안내');
  const fd0 = count('ws_fe_delete'); n0 = count('ws_fe_check_delete'); await xp2.click('#ckBtn'); await called('ws_fe_check_delete', n0); await xp2.locator('.dialog').waitFor({ state: 'detached' });
  await xp2.locator('.feb:has-text("카페-소화기1") .chip:has-text("미입력")').waitFor();
  ok(last('ws_fe_check_delete').a.p_check_id === 'CK1' && count('ws_fe_delete') === fd0 && await xp2.locator('text=신규 매장').count() > 0 && !/지울 점검을 눌러/.test(await xp2.locator('.wrap.list').innerText()), '55) 삭제 → 점검표만 지움(소화기 삭제 안 부름) · 소화기 그대로 · 고르기 모드 끝');
  // 그 밖의 직원: 층 화면 버튼 없음 · 점검 내용 창은 [닫기]만
  await xp2.evaluate(() => { S.user.role = '직원'; render(); });
  ok(await xp2.locator('button:text-is("점검 삭제")').count() === 0 && /소장 · 부소장 · 파트장만/.test(await xp2.locator('.wrap.list').innerText()), '55-1) 직원: ② 층 화면에 [점검 삭제] 없음 · 안내 한 줄');
  await xp2.click('.feb:has-text("카페-소화기2")'); await xp2.locator('.dialog .df').waitFor();
  ok(await xp2.locator('.dialog .df button').allInnerTexts().then(x => x.join() === '닫기'), '55-2) 직원: ② 점검 내용 창은 [닫기]만');
  await xp2.evaluate(() => { closeDialog(); S.user.role = '소장'; render(); });

  // ── ② 소화기 점검 내용 팝업에서 점검 기록 삭제 (결정 290) ──
  await xp2.click('.feb:has-text("카페-소화기2")'); await xp2.locator('.dialog .df').waitFor();
  ok(/카페-소화기2/.test(await xp2.locator('.dialog .dh').innerText()), '56) ② 점검완료 소화기를 누르면 점검 내용 팝업 (제목 줄 고정)');
  n0 = count('ws_fe_check_delete');
  await xp2.click('.dialog button:text-is("점검 기록 삭제")'); await xp2.click('#ddBtn'); await called('ws_fe_check_delete', n0); await xp2.locator('.dialog').waitFor({ state: 'detached' });
  await xp2.locator('.feb:has-text("카페-소화기2") .chip:has-text("미입력")').waitFor();
  ok(last('ws_fe_check_delete').a.p_check_id === 'CK2' && await xp2.locator('.feb:has-text("카페-소화기2")').isDisabled(), '57) 삭제 → 소화기는 남고 「미입력」 (누를 수 없음), 층 화면 그대로');
  const lc = await mk(''), lp = await lc.newPage(); await lp.goto(BASE + 'app.html'); await lp.waitForTimeout(800);
  ok(!(await lp.locator('.grid6').count()) && !(await lp.locator('text=점검 기록 삭제').count()), '58) 로그인 안 하면 앱 화면(삭제 버튼)이 안 열림 — 서버도 로그인 표 없으면 거절');

  // ── 매장추가·매장삭제 · POPUP 배치기간 (결정 418) ──
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto(BASE + 'app.html'); await p.locator('.grid6').waitFor();
  await p.evaluate(() => { openQr(); });
  await p.locator('.ac-t.big:has-text("POPUP")').click();
  await p.click('button:text-is("+ 매장추가")');
  await p.fill('#sName', '크리스마스 팝업'); await p.fill('#sCount', '2'); await p.click('#sBtn');
  ok(/배치기간/.test(await p.locator('#sMsg').innerText()), '60) POPUP 매장추가: 기간이 비면 저장 안 함');
  await p.fill('#sFrom', '2099-01-01'); await p.fill('#sTo', '2099-01-31'); await shot(p, 'p_add'); await p.click('#sBtn');
  await p.locator('text=배치기간 2099.01.01 ~ 2099.01.31').waitFor();
  ok(last('ws_fe_popup_add').a.p_d.to === '2099-01-31', '61) 추가 → 목록에 배치기간 표시');
  await p.click('button:text-is("기간 변경")'); await p.fill('#sTo', '2099-02-15'); await p.click('#sBtn');
  await p.locator('text=~ 2099.02.15').waitFor();
  ok(last('ws_fe_period').a.p_store === '크리스마스 팝업', '62) 기간 변경');
  await shot(p, 'p_list');
  // 라벨 아래 배치기간 (결정 420) — 출력 단추는 PC 크기로 처음 연 화면에만 있음
  const pp = await c.newPage(); pp.on('pageerror', e => errs.push(e.message));
  await pp.goto(BASE + 'app.html'); await pp.locator('.grid6').waitFor(); await pp.evaluate(() => openQr());
  await pp.locator('.ac-t.big:has-text("POPUP")').click(); await pp.locator('.ac-t:has-text("크리스마스 팝업")').click();
  await pp.locator('input[aria-label^="크리스마스 팝업-소화기1"]').check();
  await pp.click('button:has-text("출력")'); await pp.locator('.pvbox .label').first().waitFor();
  for (const [w, hh] of [[50, 50], [30, 34]]) {
    await pp.evaluate(a => pvSize(a[0], a[1]), [w, hh]); await pp.waitForTimeout(150);
    const lb = await pp.locator('.pvbox .label').first().evaluate(e => ({ t: [...e.querySelectorAll('b')].map(x => x.textContent), fit: e.scrollHeight <= e.clientHeight + 1 && [...e.querySelectorAll('b')].every(x => x.scrollWidth <= x.clientWidth + 1) }));
    ok(lb.t[1] === '배치기간 2099.01.01 ~ 02.15' && lb.fit, '62-1) ' + w + '×' + hh + ' 라벨 아래 배치기간, 넘치지 않음 ' + JSON.stringify(lb));
    await pp.locator('.pvbox .label').first().screenshot({ path: (process.env.SHOTS || '.') + '/lb_' + w + '.png' }).catch(() => {});
  }
  ok(await pp.evaluate(() => (labelHtml({ token: 'abcdefghjkmn', store: '카페', no: 1 }, { w: 50, h: 50 }).match(/<b /g) || []).length) === 1, '62-2) 일반 소화기 라벨은 이름만');
  await pp.close();
  const nd = count('ws_fe_delete');
  ok(await p.locator('button:has-text("- 매장삭제")').isDisabled(), '63) 매장을 고르기 전 [- 매장삭제] 꺼짐');
  await p.locator('input[aria-label^="크리스마스 팝업-소화기1"]').check();
  await p.click('button:has-text("- 매장삭제 (1)")');
  ok(/크리스마스 팝업-소화기1, 크리스마스 팝업-소화기2/.test(await p.locator('.dialog').innerText()), '64) 한 대만 골라도 매장 전체가 삭제 대상으로 보임');
  await p.click('#dBtn'); await called('ws_fe_delete', nd);
  await p.locator('.dialog').waitFor({ state: 'detached' });
  ok(last('ws_fe_delete').a.p_ids.length === 2 && !FE.some(x => x.store === '크리스마스 팝업'), '65) 매장삭제');

  // ══ 공용부 소화기 (결정 458): 탭 · B4~6F · [+ 위치추가] · 위치 안 [- 삭제] · 점검 화면 ══
  await p.setViewportSize({ width: 1280, height: 900 });
  await p.goto(BASE + 'app.html'); await p.locator('.grid6').waitFor(); await p.evaluate(() => openQr()); await p.locator('.ac-h').first().waitFor();
  await p.click('.seg button:text-is("공용부 소화기")'); await p.locator('.ac-h:has-text("B4")').waitFor();
  ok(last('ws_eq_list').a.p_kind === 'com' && await p.locator('.ac-t.big .ac-n').allInnerTexts().then(t => t.join() === 'B4,B3,B2,B1,1F,2F,3F,4F,5F,6F'), '70) 공용부 소화기 탭: 층 B4·B3·B2·B1·1F~6F 모두 보임 (비어 있어도)');
  await p.locator('.ac-t.big:has-text("B1")').click();
  const ec = count('ws_eq_add');
  await p.click('button:has-text("+ 위치추가")'); await p.fill('#sName', '기계실 앞'); await p.fill('#sCount', '2'); await p.click('#sBtn'); await called('ws_eq_add', ec);
  const ad = last('ws_eq_add').a.p_d;
  ok(ad.kind === 'com' && ad.floor === 'B1' && ad.place === '기계실 앞' && String(ad.count) === '2' && EQ.filter(x => x.kind === 'com').length === 2, '71) [+ 위치추가]: 공용부 소화기 2대를 B1 위치로 등록');
  await p.locator('.ac-act').first().waitFor();   // 방금 등록한 위치는 저절로 펼쳐짐
  ok(await p.locator('.ac-act button').allInnerTexts().then(t => t.join() === '+ 1대 추가,- 삭제 (2),이름 고치기'), '72) 위치 안: [+ 1대 추가] [- 삭제] [이름 고치기] · 방금 등록한 2대는 미리 골라져 [- 삭제 (2)]');
  await p.locator('input[aria-label^="기계실 앞-공용부 소화기2"]').uncheck();
  ok((await p.locator('.ac-act button:has-text("- 삭제")').innerText()) === '- 삭제 (1)', '73) 한 대를 고르면 [- 삭제 (1)]');
  const dd = count('ws_eq_delete');
  await p.click('.ac-act button:has-text("- 삭제")'); await p.click('#dBtn'); await called('ws_eq_delete', dd);
  ok(last('ws_eq_delete').a.p_ids.length === 1 && last('ws_eq_delete').a.p_kind === 'com' && EQ.filter(x => x.kind === 'com').length === 1, '74) [- 삭제]: 고른 한 대만 삭제 (공용부 종류로)');
  const CK = EQ.find(x => x.kind === 'com').token;
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto(BASE + 'eq.html?eq=' + CK); await p.locator('#send').waitFor();
  const cf = await p.locator('.main').innerText();
  ok(/1\. 압력계 사진/.test(cf) && /2\. 상태/.test(cf) && !/3\./.test(cf) && await p.locator('#shot_gauge').count() === 1 && await p.locator('#shot_state').count() === 0 && await p.locator('#ok_state').count() === 1, '75) 공용부 점검 화면: 1. 압력계 사진 · 2. 상태만 (서명·상태입력 없음)');
  ok(await p.locator('#send').isDisabled() && /압력계 사진을 찍어 주세요/.test(await p.locator('#miss').innerText()), '76) 압력계 사진이 없으면 [저장하기] 꺼짐 · 상태는 사진 없이 고름');
  await p.evaluate(() => { S.photo.gauge = 'data:image/jpeg;base64,/9j/'; renderShot('gauge'); update(); });
  ok(await p.locator('#send').isEnabled(), '77) 압력계 사진만 있으면 [저장하기] 켜짐 (상태 사진은 필요 없음)');

  // ══ ②·③ 월별 점검 현황 미입력 리스트 보기 + PNG 파일 받기 ══
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto(BASE + 'app.html'); await p.locator('.grid6').waitFor();
  // ② 매장별 소화기 점검 현황
  await p.evaluate(() => openStatus()); await p.locator('.tree').waitFor();
  const feMissBtn = p.locator('button:has-text("미입력 리스트 보기")');
  ok(await feMissBtn.count() === 1 && /개 매장 · \d+대/.test(await feMissBtn.innerText()), '78) ② 월별 현황: [미입력 리스트 보기 (n개 매장 · m대)] 버튼');
  await feMissBtn.click(); await p.locator('.miss-grp').first().waitFor();
  const feDlg = await p.locator('.dialog').innerText();
  await shot(p, 'miss_fe_list');
  ok(/미입력 리스트/.test(feDlg) && /1F/.test(feDlg) && /카페/.test(feDlg) && await p.locator('.dialog button:text-is("PNG 파일 받기")').count() === 1, '79) ② 미입력 리스트 창: 층별·매장별 목록 + [PNG 파일 받기]');
  await p.click('.dialog button:text-is("PNG 파일 받기")'); await p.locator('#missPngImg').waitFor();
  const fePngSrc = await p.locator('#missPngImg').getAttribute('src');
  const fePngDl = await p.locator('.dialog a:text-is("다시 내려받기")').getAttribute('download');
  await shot(p, 'miss_fe_png');
  ok(fePngSrc && fePngSrc.startsWith('data:image/png;base64,') && fePngSrc.length > 1000 && fePngDl === YM + '_소화기_미입력리스트.png', '80) ② PNG 파일 생성 및 미리보기 (' + fePngDl + ')');
  await p.click('.dialog button:text-is("목록으로")'); await p.locator('.miss-grp').first().waitFor();
  await p.click('.dialog button:text-is("닫기")'); await p.locator('.dialog').waitFor({ state: 'detached' });
  // ③ 층별 소화전/소화기/공기호흡기 점검 현황
  await p.evaluate(() => openHyd()); await p.locator('.tree').waitFor();
  const eqMissBtn = p.locator('button:has-text("미입력 리스트 보기")');
  ok(await eqMissBtn.count() === 1 && /개 층 · \d+곳/.test(await eqMissBtn.innerText()), '81) ③ 층별 현황: [미입력 리스트 보기 (n개 층 · m곳)] 버튼');
  await eqMissBtn.click(); await p.locator('.miss-grp').first().waitFor();
  const eqDlg = await p.locator('.dialog').innerText();
  await shot(p, 'miss_eq_list');
  ok(/미입력 리스트/.test(eqDlg) && /공기호흡기|소화전|공용부 소화기/.test(eqDlg) && await p.locator('.dialog button:text-is("PNG 파일 받기")').count() === 1, '82) ③ 미입력 리스트 창: 층별·종류별 장비 목록 + [PNG 파일 받기]');
  await p.click('.dialog button:text-is("PNG 파일 받기")'); await p.locator('#missPngImg').waitFor();
  const eqPngSrc = await p.locator('#missPngImg').getAttribute('src');
  const eqPngDl = await p.locator('.dialog a:text-is("다시 내려받기")').getAttribute('download');
  ok(eqPngSrc && eqPngSrc.startsWith('data:image/png;base64,') && eqPngSrc.length > 1000 && eqPngDl === YM + '_소화전공기호흡기_미입력리스트.png', '83) ③ PNG 파일 생성 및 미리보기 (' + eqPngDl + ')');
  await p.click('.dialog button[aria-label="닫기"]');

  // ══ PC QR 관리 B+C 결합(2열 + 점선 가이드) 및 ②·③ 층 안 상태 필터 ══
  await p.setViewportSize({ width: 1280, height: 900 });
  await p.evaluate(() => openQr()); await p.locator('.ac-h').first().waitFor();
  await p.locator('.ac-t.big:has-text("1F")').click(); await p.locator('.ac-b.qr-grid .ac-dots').first().waitFor();
  const qrGridCols = await p.locator('.ac-b.qr-grid').first().evaluate(e => getComputedStyle(e).gridTemplateColumns.split(' ').length);
  const qrDotsVis = await p.locator('.ac-b.qr-grid .ac-dots').first().evaluate(e => getComputedStyle(e).display !== 'none');
  await shot(p, 'pc_qr_bc');
  ok(qrGridCols === 2 && qrDotsVis, '84) PC QR 관리: 2열 격자(.qr-grid) + 점선 가이드(.ac-dots) 표시');
  await p.evaluate(() => openStatus()); await p.locator('.floor').first().waitFor();
  await p.click('.floor:has-text("1F")'); await p.locator('.fl-grid').first().waitFor();
  const flGridCols = await p.locator('.fl-grid').first().evaluate(e => getComputedStyle(e).gridTemplateColumns.split(' ').length);
  ok(flGridCols === 2 && await p.locator('.seg button:has-text("전체")').count() === 1 && await p.locator('.seg button:has-text("미입력")').count() === 1 && await p.locator('.seg button:has-text("이상 있음")').count() === 1, '85) ② 층 화면: PC 2열(.fl-grid) + [전체][미입력][이상 있음] 필터');
  await shot(p, 'pc_floor_bc');
  await p.click('.seg button:has-text("이상 있음")');
  ok(/고른 상태에 해당하는 소화기가 없습니다/.test(await p.locator('.wrap.list').innerText()), '86) ② 층 화면 [이상 있음] 필터: 해당 항목 없으면 안내 표시');
  await p.click('.seg button:has-text("미입력")');
  ok(await p.locator('.store').count() >= 1, '87) ② 층 화면 [미입력] 필터: 미입력 매장 표시');
  await p.evaluate(() => openHyd()); await p.locator('.floor').first().waitFor();
  await p.click('.floor:has-text("B1")'); await p.locator('.store .fl-grid').first().waitFor();
  const hGridCols = await p.locator('.store .fl-grid').first().evaluate(e => getComputedStyle(e).gridTemplateColumns.split(' ').length);
  ok(hGridCols === 2 && await p.locator('.seg button:has-text("미입력")').count() === 1, '88) ③ 층 화면: PC 2열(.store .fl-grid) + 상태 필터');
  await shot(p, 'pc_hyd_bc');

  ok(!errs.length, '41) 화면 오류 없음 ' + (errs.length ? JSON.stringify(errs) : ''));
  await b.close(); srv.close();
  console.log(fail ? '\n실패 ' + fail + '개' : '\n소화전·공기호흡기 화면 시험 통과');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
