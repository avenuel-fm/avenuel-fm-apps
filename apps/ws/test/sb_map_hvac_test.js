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
  await f.evaluate(() => { toggleAddZoneMode(); setZoneCategory('hvac'); focusStoreAt(10700, 5450); });
  await p.waitForTimeout(400);
  await f.evaluate(() => document.querySelector('#hvac-zones-layer .hvac-label').onpointerdown({ button: 0, clientX: 0, clientY: 0, stopPropagation() {}, preventDefault() {} }));
  await f.evaluate(() => window.dispatchEvent(new PointerEvent('pointerup')));
  await fl.locator('#hvac-del').click();
  const n0 = (await hv()).length;
  await f.evaluate(() => handleUndo());
  ok(n0 === 0 && (await hv()).length === 1, '6) 이름표 → 삭제 → 되돌리기');
  // 8) 이름표 3배 · 끌어 옮기기
  await f.evaluate(() => { closeHvacDialog(); exitAddZoneMode(); hvacToggleAll(true); focusStoreAt(10800, 5450); });
  await p.waitForTimeout(500);
  const zid = (await hv())[0].id;
  const drag = async (a, bb) => { const s0 = await scr(...a), s1 = await scr(...bb); await p.mouse.move(s0.x, s0.y); await p.mouse.down(); await p.mouse.move((s0.x + s1.x) / 2, (s0.y + s1.y) / 2); await p.mouse.move(s1.x, s1.y, { steps: 4 }); await p.mouse.up(); await p.waitForTimeout(250); };
  await f.evaluate(() => { const c = FLOORS[currentFloorIdx].code, l = getFloorZones(c); l.find(z => z.category === 'hvac').labelPos = { x: 10800, y: 5450 }; saveFloorZones(c, l); renderFloorZones(c); });
  const h = await f.evaluate(() => document.querySelector('.hvac-label rect').getAttribute('height'));
  await drag([10800, 5450], [10900, 5550]);
  const lp = (await hv())[0].labelPos;
  ok(h === '66' && Math.abs(lp.x - 10900) < 3 && Math.abs(lp.y - 5550) < 3, '8) 이름표 3배 · 끌어 옮기면 저장 ' + JSON.stringify([h, lp]));
  // 9) 전체 보기: 색 안내표 · 공조기 목록
  const lg = await f.evaluate(() => ({ t: document.getElementById('hvac-legend')?.textContent.replace(/\s+/g, ' '), rows: hvacRows() }));
  await shot(p, 'shot_map_hvac_legend.png');
  await f.evaluate(() => hvacToggleAll(false));
  ok(/1F #25/.test(lg.t) && lg.rows.length === 2 && lg.rows[0][1] === '#25' && lg.rows[0][3] === '1F' && lg.rows[1][3] === '' && await f.evaluate(() => !document.getElementById('hvac-legend')), '9) 전체 보기 → 안내표 · 목록 2줄 · 끄면 사라짐 ' + JSON.stringify(lg));
  // 10) 공조실 누르면 담당 공조존 정적 표시 (브레스 점멸·이동 선 연출 없음)
  const pu = await f.evaluate(id => { selectAndHighlightStore(currentStores.find(s => s.id === id)); const g = document.querySelector('.hvac-zone'), cs = getComputedStyle(g.querySelector('polygon')); const shown = g.style.display === 'inline', a = cs.animationName, dash = cs.strokeDasharray, pulse = g.classList.contains('pulse'); closeAllPopovers(); return { shown, a, dash, pulse }; }, room);
  ok(pu.shown && pu.a === 'none' && pu.dash === 'none' && !pu.pulse, '10) 공조실 선택 시 브레스 점멸·이동 선 없이 정적 표시 ' + JSON.stringify(pu));
  // 11) 새 공조존은 기존 공조존에 자석 · 변을 따라감
  await f.evaluate(() => { toggleAddZoneMode(); setZoneCategory('hvac'); focusStoreAt(10700, 5450); });
  await p.waitForTimeout(500);
  await click(10705, 5202); await click(11196, 5449);
  const sn = await f.evaluate(() => drawingZonePoints.map(q => [q.x, q.y]));
  const zp = (await hv())[0].points;
  const onV = q => zp.some(v => Math.hypot(v.x - q[0], v.y - q[1]) < 0.2);
  ok(sn.length >= 2 && onV(sn[0]) && onV(sn[sn.length - 1]), '11) 기존 공조존 꼭짓점에 붙음 ' + JSON.stringify([sn, zp]));
  await f.evaluate(() => { drawingZonePoints = []; lastWallSnap = null; updateZoneDrawingPreview(); });
  // 12) 모양 고치기: 꼭짓점 끌기 → 저장, ESC 로 끝
  await f.evaluate(id => hvacEditStart(id), zid);
  const v0p = zp[0];
  await drag([v0p.x, v0p.y], [v0p.x - 80, v0p.y + 60]);
  const zp2 = (await hv())[0].points;
  ok(Math.abs(zp2[0].x - (v0p.x - 80)) < 3 && zp2.length === zp.length && await f.evaluate(() => drawingZonePoints.length === 0), '12) 꼭짓점을 끌어 모양 고침 ' + JSON.stringify([zp[0], zp2[0]]));
  await shot(p, 'shot_map_hvac_edit.png');

  // 12-1) 모양 고치는 중에도 「완료」 버튼으로 끝남 (결정 436)
  await f.locator('.btn-guide-finish').click({ timeout: 3000 }).catch(() => {});
  ok(await f.evaluate(() => !hvacEditId && !document.getElementById('hvac-edit-handles') && isZoneDrawingMode), '12-1) 완료 버튼으로 모양 고치기 끝');
  // 12-2) 휴대폰(손가락 화면)에서는 연결선 흐름·그림자 끔
  const css = fs.readFileSync(path.join(FM, 'map/css/cad-tools.css'), 'utf8');
  ok(/pointer: coarse\)[^}]*util-feeder-line[^}]*animation: none/.test(css), '12-2) 손가락 화면용 흐름 끄기 규칙');
  await f.evaluate(id => hvacEditStart(id), zid);
  await f.evaluate(() => handleZoneCancelOrEsc());
  ok(await f.evaluate(() => !hvacEditId && !document.getElementById('hvac-edit-handles') && isZoneDrawingMode), '12-1) ESC → 고치기만 끝');
  // 13) 공조실 수정: 통째로 옮기면 외벽에 붙음
  await f.evaluate(id => { exitAddZoneMode(); focusStoreAt(11000, 5200); openEditModalForStore(currentStores.find(s => s.id === id)); }, room);
  await p.waitForTimeout(500);
  const sn13 = await f.evaluate(() => snapShapeToWall([{ x: 10990, y: 3958 }, { x: 11192, y: 3958 }, { x: 11192, y: 4100 }, { x: 10990, y: 4100 }]));
  ok(Math.abs(sn13[0].y - 3950) < 0.5 && Math.abs(sn13[1].x - 11200) < 0.5, '13) 옮길 때 모서리가 두 외벽에 붙음 ' + JSON.stringify(sn13));
  await f.evaluate(() => closeAllPopovers());
  // 14) 심벌 끌어 옮기기 · 팝업
  await f.evaluate(() => { focusStoreAt(10500, 4800); startSymbolEditMode(); setSymbolType('fire_hydrant'); addSymbolAt(10500, 4800); setSymbolType('fire_hydrant'); });
  await p.waitForTimeout(500);
  const sy = () => f.evaluate(() => loadFloorSymbols(FLOORS[currentFloorIdx].code).slice(-1)[0]);
  const s0 = await sy();
  await drag([s0.x, s0.y], [s0.x + 100, s0.y + 60]);
  const s1 = await sy();
  ok(Math.abs(s1.x - s0.x - 100) < 3 && Math.abs(s1.y - s0.y - 60) < 3 && s1.name === s0.name && await f.evaluate(() => !document.getElementById('symbol-place-dialog')), '14) 심벌 끌어 옮김 · 이름 그대로 ' + JSON.stringify([s0.x, s1.x]));
  await f.evaluate(() => openSymbolDialog(loadFloorSymbols(FLOORS[currentFloorIdx].code).slice(-1)[0]));
  await shot(p, 'shot_map_hvac_sympop.png');
  ok(await f.evaluate(() => !!document.querySelector('#symbol-place-dialog .spd-x') && /닫기 \(ESC\)/.test(document.getElementById('symbol-place-cancel').textContent)), '14-1) 새 팝업 모양');
  await f.evaluate(() => { closeSymbolDialog(); exitSymbolEditMode(); });
  // 15) 숨긴 공조기 번호 칸은 화면에도 안 보임 (결정 440)
  const d15 = await f.evaluate(() => { const g = document.getElementById('hvac-ahu-group'), was = g.hidden; g.hidden = true; const m = document.getElementById('edit-modal'), prev = m.style.display; const d = getComputedStyle(g).display; g.hidden = was; return d; });
  ok(d15 === 'none', '15) 숨김이면 안 보임 ' + d15);
  // 16) 맞춤 정리에 공조존: 5 떨어진 존이 먼저 그린 존에 붙음 · 되돌리기
  const r16 = await f.evaluate(() => {
    const code = wallFloorCode(), box = (id, x0, x1) => ({ id, category: 'hvac', geometry: 'polygon', ahu: '1F #' + id, name: id, color: '#f00', points: [{ x: x0, y: 7000 }, { x: x1, y: 7000 }, { x: x1, y: 7100 }, { x: x0, y: 7100 }] });
    saveFloorZones(code, getFloorZones(code).concat([box('za', 10000, 10100), box('zb', 10105, 10300)])); hvacRender(code);
    const xs = () => getFloorZones(code).filter(z => z.id === 'za' || z.id === 'zb').map(z => Math.min(...z.points.map(q => q.x)) + '-' + Math.max(...z.points.map(q => q.x))).join(' ');
    window.confirm = () => true;
    openEdgeFix();
    const names = edgeFixState.list.map(i => i.name), shown = getComputedStyle(document.querySelector('#hvac-zones-layer .hvac-zone')).display;
    edgeFixApply(); const after = xs();
    edgeFixRevert(); const back = xs();
    closeEdgeFix();
    // 외벽 맞춤 정리 중에도 공조존 비활성화 + 도형 맞춤 정리에서 후방복도 제외 확인
    openEdgeFix('wall');
    const wallShown = getComputedStyle(document.querySelector('#hvac-zones-layer .hvac-zone')).display;
    closeEdgeFix();
    const prevCustom = getCustomStores(code);
    saveCustomStores(code, prevCustom.concat([{ id: 'cor_skip', kind: CORRIDOR_KIND, name: '후방복도', base: 'M10000 5000L10100 5000L10100 5080L10000 5080Z', pathData: 'M10000 5000L10100 5000L10100 5080L10000 5080Z' }]));
    const shapeHasCor = edgeFixPlan(8, 'shape').some(i => i.cor === 'cor_skip');
    saveCustomStores(code, prevCustom);
    return { names, shown, wallShown, shapeHasCor, after, back };
  });
  ok(r16.names.includes('zb') && !r16.names.includes('za') && r16.shown === 'none' && r16.wallShown === 'none' && !r16.shapeHasCor && r16.after === '10000-10100 10100-10300' && r16.back === '10000-10100 10105-10300', '16) 도형·외벽 맞춤 중 공조존 비활성화 · 도형 맞춤 후방복도 제외 · 되돌리기 ' + JSON.stringify(r16));
  // 17) 지하1층(B1) 기능실 자동 이름 B1 형식 · 공조존 드로잉 시 B1 공조기 조회
  const r17 = await f.evaluate(async () => {
    const b1Idx = FLOORS.findIndex(fl => fl.code === 'B1');
    await selectFloor(b1Idx);
    toggleAddStoreMode();
    drawingPoints = [{ x: 9500, y: 4000 }, { x: 9700, y: 4000 }, { x: 9700, y: 4200 }, { x: 9500, y: 4200 }];
    finishDrawingPolygon();
    const st = currentStores[currentStores.length - 1];
    openEditModalForStore(st);
    setEditType('utility');
    document.getElementById('edit-name').value = '';
    document.querySelector('input[name="util-type-opt"][value="공조실"]').click();
    const radioName = document.getElementById('edit-name').value;
    document.getElementById('edit-name').value = '지하1층 1번 공조실';
    document.getElementById('hvac-ahu-no').value = '1'; hvacFormAdd();
    saveStoreEdit();
    const savedName = currentStores.find(s => s.id === st.id).name;
    openHvacDialog(null, [[{ x: 9500, y: 4300 }, { x: 9700, y: 4300 }, { x: 9700, y: 4500 }]]);
    const chips = Array.from(document.querySelectorAll('#hvac-dialog .hvac-chip')).map(b => b.textContent.trim());
    closeHvacDialog();
    return { radioName, savedName, chips };
  });
  ok(r17.radioName === 'B1 공조실' && r17.savedName === 'B1 1번 공조실' && r17.chips.includes('B1 #1 (B1 1번 공조실)'), '17) B1 공조실 자동 이름 및 공조존 드로잉 공조기 조회 ' + JSON.stringify(r17));
  // 18) 공조기 25대 이상 등록 시 「몇 번 공조기입니까?」 선택창 스크롤 적용 및 저장 버튼 화면 내 표시
  const r18 = await f.evaluate(() => {
    const st = currentStores[currentStores.length - 1];
    openEditModalForStore(st);
    for (let n = 2; n <= 26; n++) { document.getElementById('hvac-ahu-no').value = String(n); hvacFormAdd(); }
    saveStoreEdit();
    openHvacDialog(null, [[{ x: 9500, y: 4300 }, { x: 9700, y: 4300 }, { x: 9700, y: 4500 }]]);
    const list = document.querySelector('#hvac-dialog .hvac-chip-list');
    const dlg = document.querySelector('#hvac-dialog .symbol-place-dialog');
    const okBtn = document.querySelector('#hvac-ok');
    const cs = list ? getComputedStyle(list) : null;
    const dlgR = dlg ? dlg.getBoundingClientRect() : null;
    const okR = okBtn ? okBtn.getBoundingClientRect() : null;
    return {
      ov: cs && cs.overflowY,
      sh: list ? list.scrollHeight : 0,
      ch: list ? list.clientHeight : 0,
      okInView: okR ? (okR.bottom <= window.innerHeight && okR.top >= 0) : false,
      dlgInView: dlgR ? (dlgR.height <= window.innerHeight) : false
    };
  });
  await f.locator('#hvac-dialog .symbol-place-dialog').screenshot({ path: 'C:/Users/Administrator/.gemini/antigravity/brain/2cd198a6-e491-40c8-82cb-cf5dd517e933/hvac_dialog_scroll.png' });
  await f.evaluate(() => closeHvacDialog());
  ok(r18.ov === 'auto' && r18.sh > r18.ch && r18.okInView && r18.dlgInView, '18) 공조기 선택창 스크롤·화면 안 표시 ' + JSON.stringify(r18));
  // 19) 같은 공조기(B1 #2) 면이 2개일 때 일반 보기에서 이름표 1개만 표시 + 면 위에 그려짐(덮임 없음)
  const r19 = await f.evaluate(() => {
    const code = FLOORS[currentFloorIdx].code;
    const list = getFloorZones(code).concat([
      { id: 'dup_a', category: 'hvac', ahu: 'B1 #2', name: 'B1 #2 공조기', color: '#E5352B', geometry: 'polygon', points: [{ x: 9000, y: 4000 }, { x: 9200, y: 4000 }, { x: 9200, y: 4200 }, { x: 9000, y: 4200 }] },
      { id: 'dup_b', category: 'hvac', ahu: 'B1 #2', name: 'B1 #2 공조기', color: '#E5352B', geometry: 'polygon', points: [{ x: 9100, y: 4000 }, { x: 9500, y: 4000 }, { x: 9500, y: 4300 }, { x: 9100, y: 4300 }] }
    ]);
    saveFloorZones(code, list);
    zoneFilterState.hvac = true;
    hvacRender(code);
    const visLbls = Array.from(document.querySelectorAll('#hvac-zones-layer .hvac-label[data-ahu="B1 #2"]')).filter(e => e.style.display !== 'none');
    const lastChild = document.querySelector('#hvac-zones-layer')?.lastElementChild?.getAttribute('class');
    return { visCount: visLbls.length, lastChild };
  });
  ok(r19.visCount === 1 && r19.lastChild === 'hvac-labels-layer', '19) 같은 공조기 중복 이름표 1개만 · 면 위에 표시 ' + JSON.stringify(r19));
  // 20) 알람밸브 영역: 이름·이름표 아무 데로나 · AV실에 맞춰 누르면 그 영역만 · 레이어 2열 (결정 542)
  const r20 = await f.evaluate(() => {
    const code = FLOORS[currentFloorIdx].code;
    saveFloorZones(code, getFloorZones(code).concat([
      { id: 'al1', name: '방화구역 1', category: 'fire', geometry: 'polygon', points: [{ x: 9400, y: 4400 }, { x: 9900, y: 4400 }, { x: 9900, y: 4700 }, { x: 9400, y: 4700 }] },
      { id: 'al2', name: '방화구역 2', category: 'fire', geometry: 'polygon', points: [{ x: 9900, y: 4400 }, { x: 10300, y: 4400 }, { x: 10300, y: 4700 }, { x: 9900, y: 4700 }] }]));
    renderFloorZones(code);
    toggleAddStoreMode(); drawingPoints = [{ x: 9500, y: 4900 }, { x: 9700, y: 4900 }, { x: 9700, y: 5100 }, { x: 9500, y: 5100 }]; finishDrawingPolygon();
    const id = currentStores[currentStores.length - 1].id, st = () => currentStores.find(s => s.id === id);
    const vis = () => [...document.querySelectorAll('#safety-zones-layer .safety-zone-item[data-zone-category="fire"]')].filter(g => g.style.display !== 'none').map(g => g.dataset.zoneId);
    openEditModalForStore(st()); setEditType('utility'); document.querySelector('input[name="util-type-opt"][value="AV"]').click();
    const shown = !document.getElementById('alarm-group').hidden, opts = [...document.getElementById('alarm-pick').options].map(o => o.textContent);
    document.getElementById('alarm-pick').value = 'al1'; editNameInput.value = '1번 AV실'; saveStoreEdit();
    const v0 = vis(); selectAndHighlightStore(st()); const v1 = vis();
    const btn = document.getElementById('btn-status-connect-util'), line = document.getElementById('status-hvac-line').textContent, label = btn.textContent;
    btn.click(); const v2 = vis(); btn.click(); const v3 = vis(); closeAllPopovers(); const v4 = vis();
    return { shown, opts, v0, v1, v2, v3, v4, line, label };
  });
  ok(r20.shown && r20.opts.join() === '영역 고르기,알람밸브 영역 1,알람밸브 영역 2' && r20.label === '알람밸브 영역' && r20.line.includes('알람밸브 영역 1') && !r20.v0.length && r20.v1.join() === 'al1' && !r20.v2.length && r20.v3.join() === 'al1' && !r20.v4.length,
    '20) AV실에 알람밸브 영역 맞춤 · 누르면 그 영역만 ' + JSON.stringify(r20));
  await f.evaluate(() => { onZoneCheckboxChange('fire', true); selectFloor(currentFloorIdx, true); });
  await p.waitForTimeout(600);
  await f.evaluate(() => onZoneCheckboxChange('fire', true));
  const lb = await fl.locator('.safety-zone-item[data-zone-id="al1"] .zone-label-badge').boundingBox();
  await p.mouse.move(lb.x + lb.width / 2, lb.y + lb.height / 2); await p.mouse.down(); await p.mouse.move(lb.x + lb.width / 2 + 60, lb.y + lb.height / 2 + 90, { steps: 5 }); await p.mouse.up();
  await p.waitForTimeout(300);
  const pos = await f.evaluate(() => getFloorZones(FLOORS[currentFloorIdx].code).find(z => z.id === 'al1').labelPos);
  await shot(p, 'shot_map_alarm_label.png');
  ok(pos && (pos.x > 9660 || pos.x < 9640) && pos.y > 4560, '20-1) 이름표를 테두리 밖 자리로 끌어 저장 ' + JSON.stringify(pos));
  await f.evaluate(() => { onZoneCheckboxChange('fire', false); toggleSymbolFilterDropdown(); });
  const menu = await f.evaluate(() => { const m = document.getElementById('symbol-filter-dropdown-menu'), r = m.getBoundingClientRect(); return { cols: m.querySelectorAll('.layer-cols > div').length, text: m.textContent.replace(/\s+/g, ' '), bottom: r.bottom, left: r.left, h: innerHeight }; });
  await shot(p, 'shot_map_layer_menu.png');
  ok(menu.cols === 2 && menu.bottom <= menu.h && menu.left >= 0 && /알람밸브 영역/.test(menu.text) && !/제연|그리드|청정|분말|방화구역/.test(menu.text), '20-2) 레이어 2열 · 화면 안 · 뺀 항목 없음 ' + JSON.stringify(menu));
  // 21) 마우스 올려도 색 그대로 · 고르기 칸 · 색상표 · 수정 창·구역 편집에서 이름표 끌기 (결정 546)
  const posOf = () => f.evaluate(() => getFloorZones(FLOORS[currentFloorIdx].code).find(z => z.id === 'al1').labelPos);
  const dragLabel = async (dx, dy) => {
    const b2 = await fl.locator('.safety-zone-item[data-zone-id="al1"] .zone-label-badge').boundingBox(), x = b2.x + b2.width / 2, y = b2.y + b2.height / 2;
    await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + dx, y + dy, { steps: 5 }); await p.mouse.up(); await p.waitForTimeout(300);
  };
  await f.evaluate(() => { closeAllPopovers(); openEditModalForStore(currentStores.find(s => s.name && s.name.includes('AV실'))); });
  await p.waitForTimeout(400);
  const e1 = await f.evaluate(() => ({ vis: [...document.querySelectorAll('#safety-zones-layer [data-zone-category="fire"]')].filter(g => g.style.display !== 'none').map(g => g.dataset.zoneId),
    sw: [...document.querySelectorAll('#edit-modal .color-swatch')].map(b => b.dataset.color), picker: !!document.querySelector('input[type="color"]#edit-color-picker') }));
  ok(e1.vis.join() === 'al1' && e1.sw.length === 8 && e1.sw.includes('#fbcfe8') && !e1.sw.includes('#e2e8f0') && !e1.picker, '21) 수정 창: 고른 영역 보임 · 색상표 8칸(핑크) ' + JSON.stringify(e1));
  await shot(p, 'shot_map_alarm_edit.png');
  const p0 = await posOf(); await dragLabel(-50, -30); const p1 = await posOf();
  ok(p1.x < p0.x && p1.y < p0.y, '21-1) 수정 창 연 채 이름표 끌기 ' + JSON.stringify([p0, p1]));
  await f.evaluate(() => cancelStoreEdit());
  ok(await f.evaluate(() => [...document.querySelectorAll('#safety-zones-layer [data-zone-category="fire"]')].every(g => g.style.display === 'none')), '21-2) 창 닫으면 다시 숨김');
  await f.evaluate(() => { toggleAddZoneMode(); setZoneCategory('fire'); });
  await p.waitForTimeout(400);
  const k0 = await f.evaluate(() => drawingZonePoints.length);
  await dragLabel(40, 25);
  const p2 = await posOf(), k1 = await f.evaluate(() => drawingZonePoints.length);
  ok(p2.x > p1.x && p2.y > p1.y && k0 === 0 && k1 === 0, '21-3) 구역 추가/편집 중 이름표 끌기 · 점 안 찍힘 ' + JSON.stringify([p1, p2, k1]));
  const hb = await fl.locator('.safety-zone-item[data-zone-id="al1"] polygon').boundingBox();
  await p.mouse.move(hb.x + 8, hb.y + 8); await p.waitForTimeout(300);
  const hov = await f.evaluate(() => { const e = document.querySelector('.safety-zone-item[data-zone-id="al1"] polygon'); return { h: e.matches(':hover'), fill: getComputedStyle(e).fill, w: getComputedStyle(e).strokeWidth }; });
  ok(hov.h && hov.w === '5px' && /rgba\(.*0\.\d+\)/.test(hov.fill), '21-4) 마우스 올려도 반투명 색 그대로 · 테두리만 굵게 ' + JSON.stringify(hov));
  await shot(p, 'shot_map_alarm_hover.png');
  await f.evaluate(() => exitAddZoneMode());
  // 22) 알람밸브 칸은 AV일 때만, 공조기 칸은 공조실일 때만 눈에 보임 (매장은 둘 다 안 보임)
  const r22 = await f.evaluate(() => {
    openEditModalForStore(currentStores.find(s => s.name && s.name.includes('AV실')));
    const see = () => ['alarm-group', 'hvac-ahu-group'].map(id => document.getElementById(id).getClientRects().length ? 1 : 0).join('');
    const pick = v => document.querySelector(`input[name="util-type-opt"][value="${v}"]`).click();
    const out = {}; ['AV', '공조실', 'EPS'].forEach(v => { pick(v); out[v] = see(); }); setEditType('store'); out.store = see(); cancelStoreEdit();
    return out;
  });
  ok(r22.AV === '10' && r22['공조실'] === '01' && r22.EPS === '00' && r22.store === '00', '22) 알람밸브 칸은 AV만 · 공조기 칸은 공조실만 ' + JSON.stringify(r22));
  // 23) 저장된 도형은 탭 잠금 · 알람밸브 영역 10 안쪽은 한 줄 · 후방복도는 수·점검에서 뺌 (결정 548)
  const r23 = await f.evaluate(() => {
    const code = FLOORS[currentFloorIdx].code, tabs = () => ['store', 'utility'].map(t => document.getElementById('tab-type-' + t).disabled ? 0 : 1).join('');
    const av = currentStores.find(s => s.name && s.name.includes('AV실'));
    openEditModalForStore(av); const util = tabs(); cancelStoreEdit();
    toggleAddStoreMode(); drawingPoints = [{ x: 9800, y: 4900 }, { x: 10000, y: 4900 }, { x: 10000, y: 5100 }, { x: 9800, y: 5100 }]; finishDrawingPolygon();
    const fresh = tabs(), id = currentStores[currentStores.length - 1].id; editNameInput.value = '새매장'; saveStoreEdit();
    const st = () => currentStores.find(s => s.id === id);
    openEditModalForStore(st()); const store = tabs(); cancelStoreEdit();
    saveFloorZones(code, getFloorZones(code).filter(z => z.category !== 'fire').concat([
      { id: 'j1', name: '알람밸브 영역 1', category: 'fire', geometry: 'polygon', points: [{ x: 9400, y: 4400 }, { x: 9900, y: 4400 }, { x: 9900, y: 4700 }, { x: 9400, y: 4700 }] },
      { id: 'j2', name: '알람밸브 영역 2', category: 'fire', geometry: 'polygon', points: [{ x: 9909, y: 4400 }, { x: 10300, y: 4400 }, { x: 10300, y: 4700 }, { x: 9907, y: 4700 }] }]));
    renderFloorZones(code);
    const plan = edgeFixPlan(8, 'shape').filter(u => u.zone === 'j2');
    window.confirm = () => true; openEdgeFix('shape'); edgeFixApply(); closeEdgeFix();
    const j2 = getFloorZones(code).find(z => z.id === 'j2').points.map(p => p.x);
    const count = () => { setStoreFilter('store'); return document.getElementById('store-total-count').textContent; };
    const n0 = count(); st().name = '1F 후방복도'; const n1 = count(); const lines = storeCheckLines().filter(l => l.includes('후방'));
    selectAndHighlightStore(st()); const badge = document.getElementById('status-badge').textContent, chip = document.getElementById('status-store-id').hidden; closeAllPopovers(); st().name = '새매장';
    return { util, fresh, store, plan: plan.length, j2: Math.min(...j2), n0, n1, lines, badge, chip };
  });
  ok(r23.util === '01' && r23.fresh === '11' && r23.store === '10', '23) 저장된 매장·기능실은 다른 탭 잠금, 새 도형은 둘 다 ' + JSON.stringify(r23));
  ok(r23.plan === 1 && r23.j2 === 9900, '23-1) 9 떨어진 알람밸브 영역이 먼저 그린 영역에 한 줄로 ' + r23.j2);
  ok(parseInt(r23.n1) === parseInt(r23.n0) - 1 && !r23.lines.length && r23.badge === '후방복도' && r23.chip, '23-2) 후방복도는 매장 수·점검에서 빠지고 창에 「후방복도」');
  ok(!p.errs.length, '7) 화면 오류 없음 ' + p.errs.join(' | '));
  await b.close(); srv.close();
  console.log(fail ? `\n${fail}개 실패` : '\n지도 공조존 시험 모두 통과');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
