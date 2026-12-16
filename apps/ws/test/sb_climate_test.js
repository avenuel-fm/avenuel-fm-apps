// 온습도/공조기/에어커튼 입력 화면 시험 (WS_온습도공조기, 결정 192·194·196): 탭 4개 · 온습도 · 가동시간 · 리포트 · kW·단가 · 메인 미입력 알림
// 진짜 Supabase 대신 가짜 — 화면 → 통로(ws-api.js) → DB 함수에 넘기는 값만 봄. DB 함수 자체는 sql_test.js (19_climate.sql)
// 먼저: python tools/build_fm.py   그다음: node test/sb_climate_test.js
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
let fail = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fail++; };
const FM = path.join(__dirname, '..', '..', '..', 'fm');
const PORT = 8133;
const TK = 'S001.' + (Date.now() + 3600e3) + '.abc';
const D = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
const Y = new Date(Date.parse(D) - 864e5).toISOString().slice(0, 10);
const ME = { staff_id: 'S001', name: '홍길동', part: '전방파트', role: '소장' };
const CALLS = [];
const UNITS = {
  hvac: [{ u: '7F-39', name: '7F-39', sub: '', grp: '6층', tone: 'f6', zone: '1구역', s: 600, e: 1310, ew: 1310, kw: '7.5' }, { u: '6F-36', name: '6F-36', sub: '', grp: '6층', tone: 'f6', zone: '2구역', s: 600, e: 1310, ew: 1310, kw: null },
    { u: '5F-27', name: '5F-27', sub: '', grp: '5층', tone: 'f5', zone: '1구역', s: 600, e: 1160, ew: 1220, kw: null },
    { u: 'B3F-1', name: 'B3F-1', sub: '', grp: 'B3층', tone: 'b3', zone: null, s: 510, e: 1120, ew: 1120, kw: null }, { u: 'B3F-HVU1', name: 'B3F-HVU1', sub: '', grp: 'B3층', tone: 'b3', zone: null, s: 510, e: 1120, ew: 1120, kw: null }],
  curtain: [{ u: '1G1OUT-1', name: '1번', sub: '1G OUT', grp: '1G OUT', tone: 'f1out', zone: null, s: 600, e: 1200, ew: 1170, kw: '1.2' }, { u: '1G1IN-1', name: '1번', sub: '1G IN', grp: '1G IN', tone: 'f1in', zone: null, s: 600, e: 1200, ew: 1170, kw: null }]
};
const REC = { hvac: {}, curtain: {} }, CLIM = [];
let PRICE = '120', KW = { '7F-39': '7.5', '1G1OUT-1': '1.2' };
const ZONES = [['6F', '1구역'], ['6F', '2구역'], ['6F', '3구역'], ['B1F', '1구역']];
const ug = (kind, day) => ({ ok: true, kind, day, workDay: D, wkend: false, units: UNITS[kind], recs: REC[kind][day] || {} });
const RPC = {
  ws_bootstrap: () => ({ ok: true, user: ME, toastSec: 1, needSign: false, docs: { day: D, signs: 1 }, fire: { counts: { ok: 0, bad: 0, wait: 0, miss: 0, total: 0 }, window: { start: 1, end: 5 }, day: 14, ym: D.slice(0, 7) } }),
  ws_usage_todo: () => ({ ok: true, day: Y, when: '어제', hvac: 3, curtain: 0 }),
  ws_usage_get: a => ug(a.p_kind, a.p_day || D),
  ws_usage_save: a => {
    const m = REC[a.p_kind][a.p_day] = REC[a.p_kind][a.p_day] || {};
    a.p_rows.forEach(r => { m[r.u] = { s: r.s, e: r.e, off: !!r.off, by: ME.name, ver: 'v' }; });
    return ug(a.p_kind, a.p_day);
  },
  ws_usage_report: a => ({ ok: true, from: a.p_from || '2024-05-01', to: a.p_to, workDay: D, price: PRICE, first: '2024-05-01',
    units: UNITS[a.p_kind].map(u => Object.assign({}, u, { kw: KW[u.u] || null })),
    rows: [[D, a.p_kind === 'hvac' ? '7F-39' : '1G1OUT-1', 600], [Y, a.p_kind === 'hvac' ? '7F-39' : '1G1OUT-1', 540], [Y, a.p_kind === 'hvac' ? '6F-36' : '1G1IN-1', 0], [Y, 'OLD-3', 300]] }),
  ws_climate_get: () => ({ ok: true, day: D, zones: ZONES, recs: CLIM.slice() }),
  ws_climate_add: a => {
    a.p_rows.forEach(r => {
      const t = Number(r.t), hm = Math.round(Number(r.h)), di = Math.round((0.81 * t + 0.01 * hm * (0.99 * t - 14.3) + 46.3) * 10) / 10;
      CLIM.push({ at: '14:05', floor: r.floor, zone: r.zone, t, h: hm, di, ot: a.p_out && a.p_out.t !== '' ? Number(a.p_out.t) : null, oh: a.p_out && a.p_out.h !== '' ? Math.round(Number(a.p_out.h)) : null });
    });
    return RPC.ws_climate_get();
  },
  ws_climate_report: a => {
    const base = [[Y + ' 11:00', '6F', '1구역', 24.1, 52, 70.8, 11.2, 48], [Y + ' 15:00', '6F', '2구역', 27.5, 66, 77.1, 12, 40]];
    const added = CLIM.map(x => [D + ' ' + x.at, x.floor, x.zone, x.t, x.h, x.di, x.ot == null ? null : x.ot, x.oh == null ? null : x.oh]);
    const rows = base.concat(added).filter(x => (!a.p_from || x[0].slice(0, 10) >= a.p_from) && (!a.p_to || x[0].slice(0, 10) <= a.p_to));
    return { ok: true, from: a.p_from || '2024-05-01', to: a.p_to, zones: ZONES, rows };
  },
  ws_equip_kw_get: () => ({ ok: true, price: PRICE, hvac: UNITS.hvac.map(u => Object.assign({}, u, { kw: KW[u.u] || null })), curtain: UNITS.curtain.map(u => Object.assign({}, u, { kw: KW[u.u] || null })) }),
  ws_equip_kw_save: a => { if (a.p_d.price != null) PRICE = a.p_d.price; Object.assign(KW, a.p_d.hvac, a.p_d.curtain); return RPC.ws_equip_kw_get(); },
  ws_ahu_get: a => ({ ok: true, day: a.p_day || D, workDay: D, units: [{ no: '7F-39', room: '공조실-4', place: '6층' }], rec: null, wx: {}, signs: { boss: null, part: null } }),
  ws_menu: () => ({ ok: true, off: [] }),
  ws_equip_hours_get: a => ({ ok: true, kind: a.p_kind, groups: [...new Set(UNITS[a.p_kind].map(u => u.grp))].map(g => ({ g, days: [0, 1, 2, 3, 4, 5, 6].map(w => [600, w < 4 ? 1310 : 1220, false]) })) }),
  ws_equip_hours_save: a => RPC.ws_equip_hours_get(a)
};
const FAKE = `window.supabase = { createClient() {
  const post = (u, b) => fetch(u, { method: 'POST', body: JSON.stringify(b) }).then(r => r.json());
  return {
    auth: { async getSession() { return { data: { session: { user: { email: 'team@avenuel-fm.app' } } } }; }, async signOut() { return {}; } },
    async rpc(fn, args) { const r = await post('/rpc/' + fn, args); return r.err ? { data: null, error: { message: r.err } } : { data: r.data, error: null }; },
    storage: { from() { return { async upload() { return { error: null }; }, getPublicUrl(p) { return { data: { publicUrl: p } }; } }; } }
  };
} };`;
// Chart.js 흉내: 그린 횟수·종류만 남김
const CHART = 'window.Chart=function(el,cfg){window.CHART_N=(window.CHART_N||0)+1;window.CHART_T=cfg.type+":"+cfg.data.datasets.length;this.destroy=function(){}};';
http.createServer((req, res) => {
  let body = ''; req.on('data', d => body += d);
  req.on('end', () => {
    const u = new URL(req.url, 'http://x'), j = o => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o)); };
    if (u.pathname.startsWith('/rpc/')) {
      const fn = u.pathname.slice(5), a = JSON.parse(body || '{}');
      CALLS.push({ fn, a });
      if (a.p_token !== TK) return j({ err: 'LOGIN' });
      if (!RPC[fn]) return j({ err: 'no ' + fn });
      try { return j({ data: RPC[fn](a) }); } catch (e) { return j({ err: e.message }); }
    }
    const f = path.join(FM, decodeURIComponent(u.pathname));
    if (!f.startsWith(FM) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.statusCode = 404; return res.end(); }
    res.setHeader('content-type', /\.html$/.test(f) ? 'text/html; charset=utf-8' : /\.js$/.test(f) ? 'application/javascript' : 'application/octet-stream');
    res.end(fs.readFileSync(f));
  });
}).listen(PORT);
const last = fn => CALLS.filter(c => c.fn === fn).pop();
const count = fn => CALLS.filter(c => c.fn === fn).length;
const called = async (fn, n0) => { for (let i = 0; i < 80; i++) { if (count(fn) > n0) return true; await new Promise(r => setTimeout(r, 100)); } return false; };

(async () => {
  const b = await chromium.launch();
  const ctx = async w => {
    const c = await b.newContext({ viewport: { width: w, height: 900 }, acceptDownloads: true });
    await c.route('https://cdn.jsdelivr.net/npm/@supabase/**', r => r.fulfill({ contentType: 'application/javascript', body: FAKE }));
    await c.route('https://fonts.googleapis.com/**', r => r.fulfill({ contentType: 'text/css', body: '' }));
    await c.route('https://cdnjs.cloudflare.com/**', r => r.fulfill({ contentType: 'application/javascript', body: /Chart\.js/.test(r.request().url()) ? CHART : '' }));
    await c.route('https://script.google.com/**', r => r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"ok":true}' }));
    await c.route('https://api.open-meteo.com/**', r => r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ current: { temperature_2m: 11.24, relative_humidity_2m: 47.6 } }) }));
    await c.addInitScript(tk => { try { localStorage.setItem('ws_token', tk); localStorage.setItem('ws_dev_at', '2026-11-14'); } catch (e) {} }, TK);
    const p = await c.newPage(); p.errs = []; p.on('pageerror', e => p.errs.push(e.message)); p.on('dialog', d => d.accept());
    await p.goto('http://localhost:' + PORT + '/ws/app.html'); await p.locator('.grid6').waitFor();
    return p;
  };
  const toastOf = (p, t) => p.locator('.toast', { hasText: t }).waitFor({ timeout: 8000 }).then(() => true, () => false);

  // ── 휴대폰 ──
  const p = await ctx(390);
  const td = await p.locator('.todo').innerText();
  ok(/어제 가동시간 미입력/.test(td) && /공조기 3대/.test(td.replace(/\s+/g, ' ')) && !/에어커튼/.test(td.split('\n').slice(1).join(' ')), 'C1) 메인: 「어제 가동시간 미입력 · 공조기 3대」 (0대인 에어커튼은 버튼 없음)');
  await p.screenshot({ path: path.join(__dirname, 'shot_cl_main.png') });
  await p.click('.todo button'); await p.locator('.uc').first().waitFor();
  ok(last('ws_usage_get').a.p_kind === 'hvac' && last('ws_usage_get').a.p_day === Y && await p.locator('.nwdate').getAttribute('data-date') === Y, 'C2) 알림 누르면 공조기 가동시간 · 어제 날짜로 열림');
  const tabs = await p.locator('.cltabs button').allInnerTexts();
  ok(tabs.join('|') === 'AHU 환기온도 점검일지|온습도|공조기 가동시간|에어커튼 가동시간' && /on/.test(await p.locator('.cltabs button').nth(2).getAttribute('class')), 'C3) 탭 4개 · 지금 탭 표시 (' + tabs.join('|') + ')');
  const ord = await p.evaluate(() => [...document.querySelectorAll('.flhd .flname, .ucz, .uc')].map(e => e.dataset.card || e.innerText.trim()).join(','));
  ok(await p.locator('.flnav button').count() === 3 && await p.locator('.nextfl').count() === 0 && ord === '6층,1구역,7F-39,2구역,6F-36,5층,1구역,5F-27,B3층,B3F-1,B3F-HVU1', 'C4) 휴대폰: 층 → 구역 차례로 한 화면에 (넘기기 없음) ' + ord);
  ok(await p.locator('.uc[data-card="7F-39"] select[data-f="eh"]').inputValue() === '9' && await p.locator('.uc[data-card="7F-39"] [data-f="ea"]').innerText() === '오후' && await p.locator('.uc[data-card="7F-39"] [data-f="sa"]').innerText() === '오전' && await p.locator('.uc[data-card="7F-39"] select[data-f="sa"]').count() === 0 && !/가동|기본 시각/.test(await p.locator('.uc[data-card="7F-39"] .f').innerText()), 'C5) 기본 시각 채움 (6층 오후 9:50 · 11시간 50분)');
  await p.selectOption('.uc[data-card="7F-39"] select[data-f="eh"]', '8');
  ok(/저장 안 함/.test(await p.locator('.uc[data-card="7F-39"] .f').innerText()) && !/시간/.test(await p.locator('.uc[data-card="7F-39"] .f').innerText()) && /1대 저장 안 함/.test(await p.locator('#useState').innerText()), 'C6) 시각 바꾸면 가동시간 바로 다시 셈 · 「1대 저장 안 함」');
  await p.check('.uc[data-card="6F-36"] input[data-f="off"]');
  ok( /isoff/.test(await p.locator('.uc[data-card="6F-36"]').getAttribute('class')), 'C7) 미가동 체크 → 0시간 · 흐리게');
  let n0 = count('ws_usage_save'); await p.click('#useSave');
  ok(await called('ws_usage_save', n0) && await toastOf(p, '5대 저장했습니다'), 'C8) 저장 (화면의 아직 저장 안 한 장비도 기본 시각으로)');
  let sv = last('ws_usage_save').a;
  ok(sv.p_kind === 'hvac' && sv.p_day === Y && JSON.stringify(sv.p_rows) === '[{"u":"7F-39","s":600,"e":1250,"off":false},{"u":"6F-36","s":null,"e":null,"off":true},{"u":"5F-27","s":600,"e":1160,"off":false},{"u":"B3F-1","s":510,"e":1120,"off":false},{"u":"B3F-HVU1","s":510,"e":1120,"off":false}]', 'C9) DB 함수에 날짜·장비별 분 (오후 8:50 = 1250) · 미가동 ' + JSON.stringify(sv.p_rows));
  ok(/saved/.test(await p.locator('.uc[data-card="7F-39"]').getAttribute('class')) && !/saved/.test(await p.locator('.uc[data-card="6F-36"]').getAttribute('class')), 'C9b) 저장된 장비는 시각 칸 회색 (미가동은 흐리게 그대로, 결정 226)');
  await p.selectOption('.uc[data-card="5F-27"] select[data-f="eh"]', '9');
  ok(!/saved/.test(await p.locator('.uc[data-card="5F-27"]').getAttribute('class')), 'C9c) 고치면 회색 풀림');
  await p.click('.flnav button:has-text("5층")');
  ok(await p.evaluate(() => S.use.pg) === 1 && /on/.test(await p.locator('.flnav button').nth(1).getAttribute('class')), 'C10) 층 버튼 → 그 층으로 이동');
  await p.selectOption('.uc[data-card="5F-27"] select[data-f="eh"]', '');
  await p.click('#useSave');
  ok(await toastOf(p, '시·분을 모두 고르세요') && /시·분을 모두/.test(await p.locator('#useState').innerText()), 'C11) 시를 비우면 저장 안 하고 아래 줄에 이유');
  await p.selectOption('.uc[data-card="5F-27"] select[data-f="eh"]', '9'); await p.selectOption('.uc[data-card="5F-27"] select[data-f="em"]', '20');
  n0 = count('ws_usage_save'); await p.click('#useSave'); await called('ws_usage_save', n0);
  ok(JSON.stringify(last('ws_usage_save').a.p_rows) === '[{"u":"5F-27","s":600,"e":1280,"off":false}]', 'C12) 고친 것만 다시 저장 ' + JSON.stringify(last('ws_usage_save').a.p_rows));
  await p.screenshot({ path: path.join(__dirname, 'shot_cl_use.png'), fullPage: true });
  // 에어커튼 탭: 안 고친 쪽도 [저장] = 화면의 아직 저장 안 한 장비(기본 시각) 저장
  await p.click('.cltabs button:has-text("에어커튼")'); await p.locator('.uc[data-card="1G1OUT-1"]').waitFor();
  ok(/가동 10시간/.test(await p.locator('.uc[data-card="1G1OUT-1"] .f').innerText()) && !/기본 시각/.test(await p.locator('.uc[data-card="1G1OUT-1"] .f').innerText()), 'C13b) 에어커튼: 가동시간은 보이고 「기본 시각」 글자 없음 (결정 206)');
  ok(/1번/.test(await p.locator('.uc .flname').first().innerText()) && /1G OUT/.test(await p.locator('.uc .flname').first().innerText()) && await p.locator('.uc[data-card="1G1OUT-1"] select[data-f="eh"]').inputValue() === '8', 'C13) 에어커튼: 「1G OUT 1번」 · 기본 오후 8:00');
  n0 = count('ws_usage_save'); await p.click('#useSave'); await called('ws_usage_save', n0);
  ok(last('ws_usage_save').a.p_kind === 'curtain' && JSON.stringify(last('ws_usage_save').a.p_rows) === '[{"u":"1G1OUT-1","s":600,"e":1200,"off":false},{"u":"1G1IN-1","s":600,"e":1200,"off":false}]', 'C14) 고친 것 없이 [저장] = 화면의 아직 저장 안 한 장비를 기본 시각으로');

  // 온습도 탭
  await p.click('.cltabs button:has-text("온습도")'); await p.locator('.zr').first().waitFor();
  await p.waitForFunction(() => S.clim && S.clim.out.t !== '');
  ok(await p.locator('input[aria-label="실외온도"]').inputValue() === '11.2' && await p.locator('input[aria-label="실외습도"]').inputValue() === '48', 'C15) 실외 온도·습도는 날씨에서 자동 (11.2℃ · 48%)');
  await p.fill('input[aria-label="6층 1구역 실내온도"]', '24.1'); await p.fill('input[aria-label="6층 1구역 실내습도"]', '52');
  ok(/70\.8 · 쾌적/.test(await p.locator('#di-6F-1구역').innerText()), 'C16) 넣는 동안 불쾌지수 70.8 · 쾌적');
  await p.fill('input[aria-label="6층 2구역 실내온도"]', '28'); await p.fill('input[aria-label="6층 2구역 실내습도"]', '70');
  ok(/불쾌/.test(await p.locator('#di-6F-2구역').innerText()) && /온도가 높습니다/.test(await p.locator('#climAdv').innerText()), 'C17) 높으면 「불쾌」 · 조치 권고');
  const nb = async () => [await p.locator('.flnav button').first().innerText(), await p.locator('.flnav button').first().getAttribute('class')];
  let b6 = await nb(); ok(/2\/3/.test(b6[0]) && !/done/.test(b6[1]), 'C17b) 손으로 넣는 동안 층 버튼 숫자 바로 바뀜 (2/3) · 덜 차면 음영 없음 ' + b6[0]);
  await p.fill('input[aria-label="6층 3구역 실내온도"]', '25');
  await p.click('#climSave');
  ok(await toastOf(p, '6층 3구역: 온도와 습도를 둘 다'), 'C18) 한 칸만 넣으면 안내');
  await p.fill('input[aria-label="6층 3구역 실내온도"]', '');
  n0 = count('ws_climate_add'); await p.click('#climSave'); await called('ws_climate_add', n0);
  const ca = last('ws_climate_add').a;
  ok(JSON.stringify(ca.p_rows) === '[{"floor":"6F","zone":"1구역","t":"24.1","h":"52"},{"floor":"6F","zone":"2구역","t":"28","h":"70"}]' && JSON.stringify(ca.p_out) === '{"t":"11.2","h":"48"}' && await toastOf(p, '2곳 저장했습니다'), 'C19) 저장 → 구역 2곳 + 실외');
  const t1 = p.locator('input[aria-label="6층 1구역 실내온도"]');
  ok(await t1.inputValue() === '24.1' && await p.locator('input[aria-label="6층 1구역 실내습도"]').inputValue() === '52' && /saved/.test(await t1.getAttribute('class')) && !/오늘/.test(await p.locator('.zr').first().innerText()) && /기록 없음|저장됨/.test(await p.locator('#climState').innerText()), 'C20) 저장 뒤 칸에 오늘 값(회색) · 아래 「오늘」 글자 없음 (결정 226)');
  n0 = count('ws_climate_add'); await p.click('#climSave');
  ok(await toastOf(p, '넣은 구역이 없습니다') && count('ws_climate_add') === n0, 'C20b) 저장값 그대로면 다시 안 보냄');
  await t1.fill('25'); await t1.dispatchEvent('input');
  ok(!/saved/.test(await t1.getAttribute('class')) && /저장 안 함/.test(await p.locator('#climState').innerText()), 'C20c) 고치면 회색 풀림 · 저장 안 함');
  await t1.fill('24.1'); await t1.dispatchEvent('input');
  // 측정기 사진으로 넣기 (결정 408): 폰 안에서 읽고 확인 창에서 고친 뒤 넣기, 사진은 보내지 않음
  ok(await p.locator('.ocrc').count() === 3 && await p.locator('.ocrc input[capture="environment"]').count() === 3, 'C20d) 층 화면에 구역마다 사진 칸 (카메라·파일)');
  const fx = f => path.join(__dirname, f), up0 = CALLS.length;
  await p.setInputFiles('.ocrc input[data-z="6F|2구역"]:not([capture])', [fx('fix_lcd.jpg'), fx('fix_blank.jpg')]);
  await p.locator('#ocT').waitFor();
  ok(await p.locator('#ocT').inputValue() === '24.5' && await p.locator('#ocH').inputValue() === '37.2' && /6층 2구역/.test(await p.locator('.dialog .dh').innerText()) && /37\.2 RH%/.test(await p.locator('#ocMsg').innerText()), 'C20e) 사진에서 습도 37.2 · 온도 24.5 읽어 확인 창에');
  await p.screenshot({ path: path.join(__dirname, 'shot_cl_ocr_sheet.png') });
  await p.click('#ocOk'); await p.waitForFunction(() => /6층 3구역/.test(document.querySelector('.dialog .dh') ? document.querySelector('.dialog .dh').innerText : ''));
  ok(/읽지 못했습니다/.test(await p.locator('#ocMsg').innerText()) && await p.locator('#ocT').inputValue() === '', 'C20f) 여러 장이면 다음 구역 차례로 · 못 읽으면 빈 칸과 안내');
  await p.click('#ocOk');
  ok(/둘 다 넣어/.test(await p.locator('#ocMsg').innerText()) && await p.locator('#ocT').count() === 1, 'C20g) 빈 칸으로 [넣기] → 안 넣고 안내');
  await p.fill('#ocT', '25'); await p.fill('#ocH', '50'); await p.click('#ocOk'); await p.locator('#ocT').waitFor({ state: 'detached' });
  const t2 = p.locator('input[aria-label="6층 2구역 실내온도"]');
  ok(await t2.inputValue() === '24.5' && await p.locator('input[aria-label="6층 2구역 실내습도"]').inputValue() === '37.2' && /ocr/.test(await t2.getAttribute('class')) && await p.locator('input[aria-label="6층 3구역 실내온도"]').inputValue() === '25' && await p.locator('.ocrc img').count() === 2 && /넣음 24\.5℃ · 37\.2%/.test(await p.locator('.ocrc').nth(1).innerText()), 'C20h) [넣기] → 구역 칸 파랑으로 채움 · 사진 칸에 넣은 값');
  b6 = await nb(); ok(/3\/3/.test(b6[0]) && /done/.test(b6[1]) && await p.locator('.ocrc').count() === 3, 'C20h2) 세 구역 다 차면 6층 버튼 음영 · 저장 전이라 사진 칸은 그대로 (결정 410) ' + b6[0]);
  ok(CALLS.slice(up0).every(x => !/upload|photo|file/.test(x.fn)), 'C20i) 사진은 서버로 안 보냄');
  await p.screenshot({ path: path.join(__dirname, 'shot_cl_ocr_filled.png'), fullPage: true });
  n0 = count('ws_climate_add'); await p.click('#climSave'); await called('ws_climate_add', n0);
  ok(JSON.stringify(last('ws_climate_add').a.p_rows) === '[{"floor":"6F","zone":"2구역","t":"24.5","h":"37.2"},{"floor":"6F","zone":"3구역","t":"25","h":"50"}]' && await p.locator('.ocrc img').count() === 0 && await p.locator('input.ocr').count() === 0, 'C20j) 저장하면 숫자만 저장 · 사진과 파랑 표시 사라짐');
  b6 = await nb(); ok(await p.locator('.ocrc').count() === 0 && await p.locator('.ochid').count() === 1 && /done/.test(b6[1]) && !/done/.test(await p.locator('.flnav button').nth(1).getAttribute('class')), 'C20k) 오늘 모든 구역 저장한 층은 사진 칸 숨김 · 버튼 음영 유지 · 다른 층은 그대로 (결정 410)');
  await p.screenshot({ path: path.join(__dirname, 'shot_cl_clim.png'), fullPage: true });
  // 기존 입력된 값(6층 1구역 24.1)을 새로 고쳐 저장 → S.docs.day가 어제여도 오늘 새 저장값이 리포트 통계에 반영 + 모바일 능동형 표 확인
  await p.evaluate(y => { if (S.docs) S.docs.day = y; }, Y);
  await p.fill('input[aria-label="6층 1구역 실내온도"]', '26.5'); await p.locator('input[aria-label="6층 1구역 실내온도"]').dispatchEvent('input');
  n0 = count('ws_climate_add'); await p.click('#climSave'); await called('ws_climate_add', n0);
  await p.click('button:has-text("리포트")'); await p.locator('.cldi').waitFor();
  const mobRep = await p.evaluate(() => {
    const di = document.querySelector('.cldi'), log = document.querySelector('.cllog');
    const diSc = di.closest('.scroll'), logSc = log.closest('.scroll');
    return {
      diFit: diSc.scrollWidth <= diSc.clientWidth + 1 && Math.round(di.getBoundingClientRect().right) <= window.innerWidth,
      logFit: logSc.scrollWidth <= logSc.clientWidth + 1 && Math.round(log.getBoundingClientRect().right) <= window.innerWidth,
      txt: document.querySelector('#repBody').innerText
    };
  });
  ok(last('ws_climate_report').a.p_to === D && /측정 건수\s*7건/.test(mobRep.txt) && /금일 층·구역별 온도·습도 현황/.test(mobRep.txt) && /26\.5℃ · 52%/.test(mobRep.txt) && /14:05/.test(mobRep.txt) && /미입력/.test(mobRep.txt), 'C20l) 금일 층·구역별 온도·습도 현황(수집시간 포함) 및 새로 저장한 값 즉시 반영');
  ok(mobRep.diFit && mobRep.logFit, 'C20m) 모바일(390px) 온습도 리포트 표가 좌우 스크롤 없이 화면에 맞춰짐');
  await p.screenshot({ path: path.join(__dirname, 'shot_cl_rep_clim_mob.png'), fullPage: true });
  await p.click('.nwbar button:has-text("뒤로")'); await p.locator('.zr').first().waitFor();
  // AHU 탭: 11:00
  await p.click('.cltabs button:has-text("AHU")'); await p.locator('.hvtime').waitFor();
  ok(/11:00/.test(await p.locator('.hvtime').innerText()) && !/12:00/.test(await p.locator('#app').innerText()), 'C21) AHU 탭: 첫 점검 11:00 (12:00 글자 없음)');
  // 서류작업 메뉴 줄
  await p.evaluate(() => go('docs'));
  ok(/온습도\/공조기\/에어커튼 입력/.test(await p.locator('#app').innerText()), 'C22) 서류작업 메뉴: 「온습도/공조기/에어커튼 입력」');
  ok(!p.errs.length, 'C23) 휴대폰 화면 오류 없음 ' + p.errs.join(' / '));

  // ── PC ──
  const q = await ctx(1280);
  await q.evaluate(() => openUse('hvac')); await q.locator('.ucpc').waitFor();
  ok(await q.locator('.ucpc tbody tr').count() === 3 && await q.locator('.uc').count() === 5 && await q.locator('.flnav').count() === 0, 'C24) PC: 층 × 구역 표 한 장에 모두 (층 고르기 없음)');
  const wB3 = await q.evaluate(() => [...document.querySelectorAll('.uc')].map(e => [e.dataset.card, Math.round(e.getBoundingClientRect().width)]));
  const w1 = wB3.find(x => x[0] === '5F-27')[1];
  ok(wB3.filter(x => /^B3/.test(x[0])).every(x => Math.abs(x[1] - w1) <= 2), 'C24b) PC: B3층 칸도 다른 층 구역 칸과 같은 크기 ' + JSON.stringify(wB3));
  ok(await q.locator('.nwbar .back-in').count() === 1 && await q.locator('.flname[style]').count() === 0, 'C24c) 아래 줄 뒤로 하나 (AHU 탭과 같음) · 층 색 없음');
  const lines = () => q.evaluate(() => { const c = document.querySelector('.uc[data-card="5F-27"]'), top = e => Math.round(e.getBoundingClientRect().top), sel = [...c.querySelectorAll('select')].map(top); return [Math.round(c.getBoundingClientRect().height), new Set(sel).size, top(c.querySelector('.off')) < Math.min(...sel), document.querySelectorAll('.ucpc .uc').length, [...document.querySelectorAll('.ucpc .uc')].filter(e => e.scrollWidth > e.clientWidth + 1 || e.getBoundingClientRect().right > innerWidth).length]; });
  let one = await lines();
  ok(one[1] === 1 && one[2] && one[4] === 0, 'C24d) 태블릿 가로(1280): 장비 칸 두 줄 (이름·미가동 / 시각) · 잘림 없음 ' + JSON.stringify(one));
  await q.setViewportSize({ width: 1920, height: 950 }); one = await lines();
  ok(one[0] <= 40 && one[1] === 1 && !one[2] && one[4] === 0, 'C24d2) PC 1920: 장비 칸 한 줄 그대로 (높이 ' + one[0] + 'px)');
  await q.setViewportSize({ width: 1280, height: 900 });
  const sq = await q.evaluate(() => { const r = document.querySelector('.ucpc td.ctr .flname').getBoundingClientRect(), w = Math.min(...[...document.querySelectorAll('.ucpc select')].map(e => e.getBoundingClientRect().width)); return [Math.round(r.width), Math.round(r.height), Math.round(w), document.querySelectorAll('.ucpc select[data-f$="a"]').length]; });
  ok(sq[0] === sq[1] && sq[0] <= 48 && sq[2] >= 52 && sq[3] === 0, 'C24j) PC: 층 칸 정사각형 · 시·분 칸 52px 이상 · 오전/오후 고르기 없음 ' + JSON.stringify(sq));
  // 가동시간 설정 (결정 200): 리포트 왼쪽 버튼
  ok(await q.evaluate(() => { const a = document.getElementById('uhrBtn'), b = [...document.querySelectorAll('.hdbtns button')].pop(); return !!a && /리포트/.test(b.innerText) && a.getBoundingClientRect().right <= b.getBoundingClientRect().left; }), 'C24e) [가동시간 설정] 버튼이 [리포트] 왼쪽');
  await q.click('#uhrBtn'); await q.locator('.uhg').first().waitFor();
  ok(last('ws_equip_hours_get').a.p_kind === 'hvac' && await q.locator('.uhg').count() === 3 && await q.locator('.uhg').first().locator('input').count() === 14 && await q.locator('input[aria-label="6층 금요일 종료"]').inputValue() === '20:20', 'C24f) 설정 화면: 층 3 × 요일 7 (시작·종료) · 지금 값');
  await q.fill('input[aria-label="5층 월요일 종료"]', '23:00'); await q.locator('input[aria-label="5층 월요일 종료"]').dispatchEvent('change');
  await q.fill('input[aria-label="5층 화요일 종료"]', '09:00'); await q.locator('input[aria-label="5층 화요일 종료"]').dispatchEvent('change');
  n0 = count('ws_equip_hours_save'); await q.click('#uhSave');
  ok(await toastOf(q, '종료가 시작보다 늦게') && count('ws_equip_hours_save') === n0, 'C24g) 종료가 시작보다 빠르면 저장 안 함');
  await q.fill('input[aria-label="5층 화요일 종료"]', '00:00'); await q.locator('input[aria-label="5층 화요일 종료"]').dispatchEvent('change');
  await q.click('#uhSave'); await called('ws_equip_hours_save', n0);
  ok(JSON.stringify(last('ws_equip_hours_save').a.p_rows) === '[{"g":"5층","w":1,"s":600,"e":1380},{"g":"5층","w":2,"s":600,"e":1440}]' && await toastOf(q, '2칸 저장했습니다'), 'C24h) 고친 칸만 저장 (00:00 = 자정 1440) ' + JSON.stringify(last('ws_equip_hours_save').a.p_rows));
  await q.screenshot({ path: path.join(__dirname, 'shot_cl_hours_pc.png'), fullPage: true });
  n0 = count('ws_usage_get'); await q.click('.nwbar button:has-text("뒤로")'); await q.locator('.ucpc').waitFor();
  ok(await called('ws_usage_get', n0) && await q.evaluate(() => S.view) === 'use', 'C24i) 설정 [뒤로] → 가동시간 입력 (기본 시각 다시 읽음)');
  await q.screenshot({ path: path.join(__dirname, 'shot_cl_use_pc.png'), fullPage: true });
  await q.click('button:has-text("리포트")'); await q.locator('.kpis').first().waitFor();
  await q.waitForFunction(() => window.CHART_N > 0);
  const rt = await q.locator('#repBody').innerText();
  ok(/오늘 미입력/.test(rt) && /4대 \/ 5대/.test(rt) && /단가 120원\/kWh/.test(rt) && /kW 미입력 4대/.test(rt) && /75\.0kWh/.test(rt) && /9,000원/.test(rt), 'C25) 공조기 리포트: 미입력 · 단가 · kW 미입력 4대 · 오늘 10시간×7.5kW = 75kWh · 9,000원');
  ok(!/OLD-3/.test(rt) && await q.evaluate(() => window.CHART_T) === 'bar:2', 'C26) 옛 3·37·38번은 통계에서 뺌 · 그래프 (막대 + 선)');
  const dl = q.waitForEvent('download'); await q.click('button:has-text("CSV")');
  const csvF = await (await dl).path(), csv = fs.readFileSync(csvF, 'utf8');
  ok(/^﻿날짜,공조기,가동시간\(시간\),kW,전력량\(kWh\),예상 요금\(원\)/.test(csv) && /7F-39,10\.0,7\.5,75\.0,9000/.test(csv) && !/OLD-3/.test(csv), 'C27) CSV 받기 (한글 깨짐 방지 표시 · 전력·요금 칸)');
  const acc = await q.evaluate(() => { const d = [...document.querySelectorAll('#repBody .repacc>details')]; return [d.length, d[0].open, d.slice(1).some(x => x.open), d[0].querySelector('summary').innerText, d.reduce((n, x) => n + x.querySelectorAll('tbody tr').length, 0)]; });
  ok(acc[0] >= 2 && acc[1] && !acc[2] && /년 \d+월/.test(acc[3]) && /기록 \d+일/.test(acc[3]) && acc[4] === 30, 'C27b) 일일 기록: 달별 접기 · 이번 달만 펼침 · 기간 30일 모두 ' + JSON.stringify(acc));
  await q.screenshot({ path: path.join(__dirname, 'shot_cl_rep.png'), fullPage: true });
  await q.click('.nwbar button:has-text("뒤로")'); await q.locator('.ucpc').waitFor();
  ok(await q.evaluate(() => S.view) === 'use', 'C28) 리포트 [뒤로] → 공조기 가동시간');
  await q.evaluate(() => openClim()); await q.locator('.cltbl').waitFor();
  const zb = await q.evaluate(() => { const r = document.querySelector('.cltbl input[aria-label="6층 1구역 실내온도"]').getBoundingClientRect(), c = document.querySelector('.cltbl tbody td.ctr').getBoundingClientRect(); return r.left > c.right && r.width > 60; });
  ok(zb, 'C28b) PC 온습도 표: 입력 칸이 층 칸을 침범하지 않음');
  ok(await q.locator('.cltbl .ocrpc input[type="file"]').count() === 4 && await q.locator('.ocrc').count() === 0 && await q.locator('.cltbl .ocrpc input[capture]').count() === 0, 'C28c) PC: 구역 칸마다 [사진] (파일 고르기) · 폰용 사진 칸 없음 (결정 408)');
  await q.screenshot({ path: path.join(__dirname, 'shot_cl_clim_pc.png'), fullPage: true });
  await q.click('button:has-text("리포트")'); await q.locator('.kpis').waitFor();
  const ct = await q.locator('#repBody').innerText();
  ok(/측정 건수\s*7건/.test(ct) && /주의|불쾌/.test(ct) && /온도가 높습니다/.test(ct), 'C29) 온습도 리포트: 건수 · 단계 · 조치 권고');
  await q.waitForFunction(() => window.CHART_N > 1);
  ok(await q.locator('.cladv details').count() === 1 && /6층/.test(await q.locator('.cladv summary').innerText()) && await q.evaluate(() => window.CHART_T) === 'line:4', 'C29b) 조치 권고는 층별 접기 · 그래프에 쾌적 온도 띠 (선 2 + 범위 2) ' + await q.locator('.cladv').innerText() + ' ' + await q.evaluate(() => window.CHART_T));
  const cacc = await q.evaluate(() => { const m = document.querySelector('#repBody .repacc>details'), d = m.querySelectorAll('.repday>details'); return [m.open, d.length, d[0].open, d[0].querySelectorAll('tbody tr').length, m.querySelector('summary').innerText]; });
  ok(cacc[0] && cacc[1] >= 1 && cacc[2] && cacc[3] >= 1 && /7건 · 평균/.test(cacc[4]), 'C29c) 상세 기록: 달 → 날짜 접기 · 맨 위만 펼침 ' + JSON.stringify(cacc));
  await q.screenshot({ path: path.join(__dirname, 'shot_cl_rep_clim.png'), fullPage: true });
  // kW·단가 (소장)
  await q.evaluate(() => openKw()); await q.locator('input[aria-label="전력 단가"]').waitFor();
  ok(await q.locator('input[aria-label="전력 단가"]').inputValue() === '120' && await q.locator('input[aria-label="6F-36 전력"]').inputValue() === '', 'C30) 장비 전력·단가: 지금 값 · 모르는 칸은 빈 칸');
  await q.fill('input[aria-label="6F-36 전력"]', '5,5'); await q.fill('input[aria-label="전력 단가"]', '135');
  n0 = count('ws_equip_kw_save'); await q.click('.nwbar button:has-text("저장")'); await called('ws_equip_kw_save', n0);
  ok(JSON.stringify(last('ws_equip_kw_save').a.p_d) === '{"hvac":{"6F-36":"5.5"},"curtain":{},"price":"135"}', 'C31) 고친 칸만 저장 (쉼표 → 점) ' + JSON.stringify(last('ws_equip_kw_save').a.p_d));
  ok(!q.errs.length, 'C32) PC 화면 오류 없음 ' + q.errs.join(' / '));

  await b.close();
  console.log(fail ? '✗ 실패 ' + fail + '개' : '온습도/공조기/에어커튼 화면 시험 통과');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log('ERR ' + (e && e.stack || e)); process.exit(1); });
