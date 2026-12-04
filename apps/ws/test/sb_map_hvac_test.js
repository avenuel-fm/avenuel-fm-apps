// 지도 공조존 시험 (결정 426): 공조실 번호 · 외벽에만 붙는 면 · 공조실 누르면 50% 표시
// 실행: node test/sb_map_hvac_test.js
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
let fail = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fail++; };
const FM = path.join(__dirname, '..', '..', '..', 'fm');
const PORT = 8171;
const exp = Date.now() + 3600e3, TOK = 'S001.' + exp + '.boss';
const room = (id, name, x, y) => `<path id="${id}" d="M${x - 150} ${y - 100}h300v200h-300z" fill="#dfe7f0" ds-x="${x}" ds-y="${y}" ds-width="300" ds-height="200"/><text x="${x}" y="${y}"><tspan>${name}</tspan></text>`;
// 후방 구역(업체 Staff area): sa1 가로 띠(매장 b 가 가로지름) · sa2 세로 띠(외벽 왼쪽 밖까지) · 작은 것 · 지도 밖 것
const STAFF = `<g id="sg" name="Staff area"></g>`
  + `<path id="sa1" data-parent-id="sg" d="M9500 4500 L10000 4500 L10000 4600 L9500 4600 Z" fill="#c7c0b7" stroke="#bdb4a8"/>`
  + `<path id="sa2" data-parent-id="sg" d="M9250 5000 L9450 5000 L9450 5500 L9250 5500 Z" fill="#c7c0b7" stroke="#bdb4a8"/>`
  + `<path id="sa3" data-parent-id="sg" d="M9600 5700 L9620 5700 L9620 5720 L9600 5720 Z" fill="#c7c0b7"/>`
  + `<path id="sa5" data-parent-id="sg" d="M9500 5900 L9700 5900 L9700 6200 L9500 6200 Z" fill="#c7c0b7"/>`
  + `<g name="Staff area" id="sg2"><path id="sa4" d="M12000 4500 L12300 4500 L12300 4600 L12000 4600 Z" fill="#c7c0b7"/></g>`;
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="9280 3880 1950 2080" width="1950" height="2080"><g>${STAFF}${room('a', '아그라', 9600, 4200)}${room('b', '비매장', 9800, 4550)}</g></svg>`;
const RPC = {
  ws_bootstrap() { return { ok: true, user: { staff_id: 'S001', name: '홍길동', part: '전방파트', role: '소장' }, toastSec: 2.6, needSign: false, docs: { signs: 0 }, fire: { counts: { ok: 0, bad: 0, wait: 0, miss: 0, total: 0 } } }; },
  ws_map_load() { return { ok: true, kv: {}, vers: {}, bases: {}, canEdit: true, isBoss: true, canRestore: true, urls: { avenuel: Object.fromEntries(['6F', '5F', '4F', '3F', '2F', '1F', 'B1'].map(f => [f, 'http://localhost:' + PORT + '/floor.svg'])), dept: {}, castle: {} } }; },
  ws_map_save() { return { ok: true, ver: 'v' + Date.now() }; },
  ws_map_base() { return { ok: true, sha: 'x' }; }
};
const FAKE = `window.supabase = { createClient() {
  const post = (u, b) => fetch(u, { method: 'POST', body: JSON.stringify(b) }).then(r => r.json());
  return { auth: { async getSession() { return { data: { session: { user: { email: 'team@avenuel-fm.app' } } } }; } },
    async rpc(fn, args) { const r = await post('/rpc/' + fn, args); return { data: r.data, error: null }; },
    storage: { from() { return { getPublicUrl(p) { return { data: { publicUrl: p } }; } }; } } };
} };`;
const srv = http.createServer((req, res) => {
  let body = ''; req.on('data', d => body += d); req.on('end', () => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname.startsWith('/rpc/')) { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ data: (RPC[u.pathname.slice(5)] || (() => ({ ok: true })))(JSON.parse(body || '{}')) })); }
    if (u.pathname === '/floor.svg') { res.setHeader('content-type', 'image/svg+xml'); return res.end(SVG); }
    const f = path.join(FM, decodeURIComponent(u.pathname));
    if (!f.startsWith(FM) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.statusCode = 404; return res.end(); }
    res.setHeader('content-type', /\.html$/.test(f) ? 'text/html; charset=utf-8' : /\.js$/.test(f) ? 'application/javascript' : /\.css$/.test(f) ? 'text/css' : 'application/octet-stream');
    res.end(fs.readFileSync(f));
  });
}).listen(PORT);
const shot = (p, name) => p.screenshot({ path: path.join(process.env.SHOT_DIR || path.join(__dirname, '..'), name) });

async function open(b, opts) {
  const c = await b.newContext(opts);
  await c.route('https://cdn.jsdelivr.net/npm/@supabase/**', r => r.fulfill({ contentType: 'application/javascript', body: FAKE }));
  await c.route('https://fonts.googleapis.com/**', r => r.fulfill({ contentType: 'text/css', body: '' }));
  await c.addInitScript(t => { if (location.pathname === '/ws/app.html') localStorage.setItem('ws_token', t); }, TOK);
  const p = await c.newPage(); p.errs = [];
  p.on('pageerror', e => p.errs.push(e.message));
  p.on('dialog', d => d.accept());
  await p.goto('http://localhost:' + PORT + '/ws/app.html');
  await p.locator('.grid6').waitFor();
  await p.click('.grid6 .tile:has-text("지도")');
  await p.frameLocator('iframe.mapframe').locator('#map-container svg').waitFor({ timeout: 15000 });
  await p.frameLocator('iframe.mapframe').locator('#btn-hist').waitFor({ state: 'attached' });
  await p.waitForTimeout(600);
  const f = p.frames().find(x => /\/map\/index\.html(\?.*)?$/.test(x.url()));
  await f.evaluate(() => { if (!document.getElementById('floor-panel').classList.contains('hidden')) toggleFloorPanel(); });
  return [p, f, p.frameLocator('iframe.mapframe')];
}

(async () => {
  const b = await chromium.launch();
  const [p, f, fl] = await open(b, { viewport: { width: 1280, height: 800 } });
  const box = await p.locator('iframe.mapframe').boundingBox();
  const scr = (x, y) => f.evaluate(([x, y]) => { const m = document.querySelector('#map-container svg').getScreenCTM(); return { x: m.a * x + m.e, y: m.d * y + m.f }; }, [x, y]).then(q => ({ x: q.x + box.x, y: q.y + box.y }));
  const click = async (x, y) => { const q = await scr(x, y); await p.mouse.click(q.x, q.y); await p.waitForTimeout(250); };
  const hv = () => f.evaluate(() => hvacZonesOf(FLOORS[currentFloorIdx].code));
  const vis = () => f.evaluate(() => [...document.querySelectorAll('#hvac-zones-layer .hvac-zone')].filter(g => g.style.display !== 'none').map(g => g.dataset.ahu));

  // 외벽 한 바퀴(아래 변에 꺾인 점 하나) + 공조실 하나
  const room = await f.evaluate(() => {
    const code = FLOORS[currentFloorIdx].code;
    saveFloorZones(code, [{ id: 'w1', name: '외벽', category: 'wall', geometry: 'polygon', points: [{ x: 9300, y: 3950 }, { x: 11200, y: 3950 }, { x: 11200, y: 5900 }, { x: 10200, y: 5700 }, { x: 9300, y: 5900 }] }]);
    renderFloorZones(code);
    toggleAddStoreMode(); drawingPoints = [{ x: 10500, y: 5000 }, { x: 10700, y: 5000 }, { x: 10700, y: 5200 }, { x: 10500, y: 5200 }]; finishDrawingPolygon();
    return currentStores[currentStores.length - 1].id;
  });
  // 1) 수정 창: 공조실을 고르면 번호 칸, 두 대 입력
  const t1 = await f.evaluate(id => {
    openEditModalForStore(currentStores.find(s => s.id === id)); setEditType('utility');
    const before = document.getElementById('hvac-ahu-group').hidden;
    document.querySelector('input[name="util-type-opt"][value="공조실"]').click();
    const shown = !document.getElementById('hvac-ahu-group').hidden, code = FLOORS[currentFloorIdx].code;
    document.getElementById('hvac-ahu-no').value = '25'; hvacFormAdd();
    document.getElementById('hvac-ahu-no').value = '26';   // 「추가」 없이 저장해도 들어감
    saveStoreEdit();
    return { before, shown, code, ahus: hvacRoomAhus(currentStores.find(s => s.id === id)) };
  }, room);
  const C = t1.code;
  ok(t1.before && t1.shown && t1.ahus.join() === `${C} #25,${C} #26`, '1) 공조실 수정 창에서 공조기 번호 2대 저장 ' + JSON.stringify(t1));

  // 2) 구역 추가/편집 → 공조존: 외벽에 붙고 따라감, 매장에는 안 붙음
  await f.evaluate(() => { toggleAddZoneMode(); setZoneCategory('hvac'); focusStoreAt(10700, 5450); });
  await p.waitForTimeout(500);
  await click(10702, 5198);          // 공조실 모서리 2px 옆: 안 붙음
  await click(11196, 5450);          // 오른쪽 외벽
  await click(10205, 5697);          // 아래 외벽의 꺾인 점 → 외벽을 따라감
  const pts = await f.evaluate(() => drawingZonePoints.map(q => [Math.round(q.x), Math.round(q.y)]));
  ok(pts[1][0] === 11200 && pts[pts.length - 1].join() === '10200,5700' && pts.some(q => q.join() === '11200,5900') && pts[0].join() !== '10700,5200', '2) 외벽에만 붙고 외벽을 따라감 ' + JSON.stringify(pts));
  await f.evaluate(() => finishDrawingZone());
  ok(await f.evaluate(() => !!document.getElementById('hvac-dialog')) && (await hv()).length === 0, '3) 완성하면 번호를 묻고, 저장 전에는 안 만듦');
  await shot(p, 'shot_map_hvac_dialog.png');
  await fl.locator('#hvac-no').fill('25'); await fl.locator('#hvac-no').press('Enter');
  const z = await hv();
  ok(z.length === 1 && z[0].ahu === `${C} #25` && z[0].name === `${C} #25 공조기`, '3-1) 공조실과 같은 이름으로 저장 ' + JSON.stringify(z.map(q => q.name)));
  const top = await f.evaluate(() => { const k = [...document.querySelector('#map-container svg').children].map(e => e.id); const i = k.indexOf('hvac-zones-layer'); return { i, sym: k.indexOf('safety-zones-layer'), st: k.indexOf('custom-stores-top-layer'), op: document.querySelector('.hvac-zone polygon').getAttribute('fill-opacity') }; });
  ok(top.i > top.sym && top.i > top.st && top.op === '0.5', '3-2) 맨 위 · 투명도 50% ' + JSON.stringify(top));
  await shot(p, 'shot_map_hvac_draw.png');

  // 4) 그리기를 끝내면 숨김 → 공조실을 누르면 켜짐 → 버튼으로 끄고 켬 → 닫으면 꺼짐
  await f.evaluate(() => exitAddZoneMode());
  const v0 = await vis();
  await f.evaluate(id => selectAndHighlightStore(currentStores.find(s => s.id === id)), room);
  const v1 = await vis();
  const st = await f.evaluate(() => ({ btn: document.getElementById('btn-status-connect-util').textContent, line: document.getElementById('status-hvac-line').textContent }));
  await shot(p, 'shot_map_hvac_room.png');
  await fl.locator('#btn-status-connect-util').click(); const v2 = await vis();
  await fl.locator('#btn-status-connect-util').click(); const v3 = await vis();
  await f.evaluate(() => closeAllPopovers()); const v4 = await vis();
  ok(!v0.length && v1.length === 1 && !v2.length && v3.length === 1 && !v4.length, '4) 평소 숨김 · 공조실 누르면 켜짐 · 버튼 끄기/켜기 · 닫으면 꺼짐 ' + JSON.stringify([v0, v1, v2, v3, v4]));
  ok(st.btn === '공조존' && st.line.includes(`${C} #26 공조존은 아직 안 그림`), '4-1) 버튼 「공조존」 · 담당 공조기 줄 ' + JSON.stringify(st));
  await f.evaluate(() => onZoneCheckboxChange('hvac', true));
  await f.evaluate(id => openEditModalForStore(currentStores.find(s => s.id === id)), room);
  await p.waitForTimeout(300);
  await shot(p, 'shot_map_hvac_form.png');
  await f.evaluate(() => closeAllPopovers());
  ok((await vis()).length === 1, '5) 레이어 「공조존」으로 켜기');
  await f.evaluate(() => { onZoneCheckboxChange('hvac', false); selectFloor(currentFloorIdx, true); });
  await p.waitForTimeout(500);
  ok((await hv()).length === 1 && await f.evaluate(() => document.querySelectorAll('#hvac-zones-layer').length === 1 && document.querySelectorAll('#hvac-zones-layer .hvac-zone').length === 1), '5-1) 층을 다시 열어도 한 겹');
  // 6) 이름표 눌러 고치기·삭제 · 되돌리기
  await f.evaluate(() => { toggleAddZoneMode(); setZoneCategory('hvac'); document.querySelector('#hvac-zones-layer .hvac-label').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  await fl.locator('#hvac-del').click();
  const n0 = (await hv()).length;
  await f.evaluate(() => handleUndo());
  ok(n0 === 0 && (await hv()).length === 1, '6) 이름표 → 삭제 → 되돌리기');
  ok(!p.errs.length, '7) 화면 오류 없음 ' + p.errs.join(' | '));
  await b.close(); srv.close();
  console.log(fail ? `\n${fail}개 실패` : '\n지도 공조존 시험 모두 통과');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
