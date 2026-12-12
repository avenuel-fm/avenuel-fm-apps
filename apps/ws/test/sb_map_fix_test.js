// 지도 11-28 고침 시험: 바닥 점선이 매장 위로 안 지나감 · 기능실 옮기면 바닥색 · 기능실 이름 바꾸기 · 연결선 이름표 누르면 고름
// 실행: node test/sb_map_fix_test.js
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
let fail = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fail++; };
const FM = path.join(__dirname, '..', '..', '..', 'fm');
const PORT = 8164;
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
// 구역 그리기: 종류를 고르고 점을 넣어 완료 (그리기 상태는 그대로 둠)
const zone = (f, cat, pts) => f.evaluate(([cat, pts]) => {
  if (!isZoneDrawingMode) toggleAddZoneMode();
  setZoneCategory(cat); if (typeof floorCenterlineOn !== 'undefined' && floorCenterlineOn) toggleCenterlineFloor();
  drawingZonePoints = pts; finishDrawingZone();
  const z = getFloorZones(FLOORS[currentFloorIdx].code); return z[z.length - 1];
}, [cat, pts]);
// 매장 그리기 → 수정 창이 열린 채로 그 도형
const drawStore = (f, pts) => f.evaluate(pts => { if (isZoneDrawingMode) exitAddZoneMode(); toggleAddStoreMode(); drawingPoints = pts; finishDrawingPolygon(); return currentStores[currentStores.length - 1].id; }, pts);
const bboxOf = (f, id) => f.evaluate(id => { const pts = parseSvgPathPoints(currentStores.find(s => s.id === id).polygonElement.getAttribute('d')); const xs = pts.map(q => q.x), ys = pts.map(q => q.y); return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }; }, id);

const bbox = (f, id) => f.evaluate(id => { const el = currentStores.find(s => s.id === id).polygonElement; const r = el.getBoundingClientRect(); return { x: r.x + 6, y: r.y + 6 }; }, id);   // 글자(가운데)를 피해 모서리 가까이를 잡음
(async () => {
  const b = await chromium.launch();
  const [p, f, fl] = await open(b, { viewport: { width: 1400, height: 900 } });
  const box = await p.locator('iframe.mapframe').boundingBox();
  // 1) 바닥 점선 마스크에 매장 모양이 구멍으로 들어감 · 매장이 바뀌면 새로
  const m1 = await f.evaluate(() => {
    const code = FLOORS[currentFloorIdx].code, zs = getFloorZones(code);
    zs.push({ id: 'zone_fl1', category: 'floor', geometry: 'polygon', points: [{ x: 9300, y: 3950 }, { x: 11200, y: 3950 }, { x: 11200, y: 5900 }, { x: 9300, y: 5900 }] });
    saveFloorZones(code, zs); renderFloorZones(code);
    const n0 = document.querySelectorAll('#floor-mask-stores > *').length, st = document.querySelectorAll('.store-polygon:not([data-corridor-src])').length;
    return { n0, st };
  });
  const id = await drawStore(f, [{ x: 10000, y: 5000 }, { x: 10100, y: 5000 }, { x: 10100, y: 5080 }, { x: 10000, y: 5080 }]);
  await f.evaluate(() => { currentEditType = 'store'; editNameInput.value = '새매장'; saveStoreEdit(); });
  const n1 = await f.evaluate(() => document.querySelectorAll('#floor-mask-stores > *').length);
  ok(m1.n0 > 0 && n1 === m1.n0 + 1, '1) 바닥 점선 마스크에 매장 모양이 들어감 · 매장을 더하면 새로 (' + m1.n0 + ' → ' + n1 + ')');
  // 그림으로: 점선이 매장(새매장) 가운데를 지나는 바닥을 그려 보고, 점선 점(검정)이 매장 안에 안 보이는지
  await f.evaluate(() => {
    const code = FLOORS[currentFloorIdx].code, zs = getFloorZones(code);
    zs.push({ id: 'zone_fl2', category: 'floor', geometry: 'polygon', points: [{ x: 10050, y: 4900 }, { x: 10300, y: 4900 }, { x: 10300, y: 5200 }, { x: 10050, y: 5200 }] });
    saveFloorZones(code, zs); renderFloorZones(code);
  });
  const lineInStore = await f.evaluate(() => {   // 점선 위 한 점이 매장 안(10050,5040)에 있어도 마스크가 가림 → 마스크 안에서 그 점은 검정(구멍)
    const mask = document.querySelector('#floor-union-mask'), pts = Array.from(mask.querySelectorAll('#floor-mask-stores path')).map(q => q.getAttribute('d'));
    return pts.length;
  });
  ok(lineInStore >= 1, '1-1) 마스크에 매장 도형 ' + lineInStore + '개');
  await shot(p, 'shot_sb_map_fix_floorline.png');

  // 2) 기능실 옮기면 옮긴 자리의 바닥색
  const uid = await drawStore(f, [{ x: 9600, y: 4750 }, { x: 9700, y: 4750 }, { x: 9700, y: 4830 }, { x: 9600, y: 4830 }]);
  await f.evaluate(() => { currentEditType = 'utility'; editNameInput.value = 'EPS'; });
  const c0 = await bbox(f, uid), cor = await f.evaluate(() => { const m = document.querySelector('#map-container svg').getScreenCTM(); return { x: m.a * 9530 + m.e, y: m.d * 4515 + m.f }; });   // 후방복도 왼쪽 조각(매장 b 에 안 걸린 곳)
  const fillOf = () => f.evaluate(id => currentStores.find(s => s.id === id).polygonElement.getAttribute('fill'), uid);
  await p.mouse.move(box.x + c0.x, box.y + c0.y); await p.mouse.down(); await p.mouse.move(box.x + cor.x, box.y + cor.y, { steps: 8 }); await p.mouse.up(); await p.waitForTimeout(300);
  const f1 = await fillOf();
  ok(f1.toLowerCase() === '#b4bfcc', '2) 기능실을 후방복도 위로 옮기면 후방복도 색 ' + f1);
  const c1 = await bbox(f, uid);
  await p.mouse.move(box.x + c1.x, box.y + c1.y); await p.mouse.down(); await p.mouse.move(box.x + c1.x + 40, box.y + c1.y - 260, { steps: 8 }); await p.mouse.up(); await p.waitForTimeout(300);
  const f2 = await fillOf();
  ok(f2.toLowerCase() === '#ffffff' && await f.evaluate(() => currentEditColor.toLowerCase()) === '#ffffff', '3) 바닥만 있는 곳으로 옮기면 흰색 바닥 · 수정 창 색도 같이 ' + f2);
  await f.evaluate(() => { saveStoreEdit(); });
  ok((await f.evaluate(id => currentStores.find(s => s.id === id).fillColor, uid)).toLowerCase() === '#ffffff', '3-1) 저장해도 바닥색 그대로');

  // 4) 기능실 이름 바꾸기: 「24번EPS」 → 층 붙은 이름으로 바뀜
  await f.evaluate(id => selectAndHighlightStore(currentStores.find(s => s.id === id)), uid); await p.waitForTimeout(200);
  await fl.locator('#btn-status-edit').click(); await p.waitForTimeout(300);
  await fl.locator('#edit-name').fill('24번EPS');
  await fl.locator('.btn-sm-primary:has-text("저장")').first().click(); await p.waitForTimeout(400);
  const nm = await f.evaluate(id => { const s = currentStores.find(x => x.id === id); return [s.name, s.textElement.textContent]; }, uid);
  ok(/24번EPS/.test(nm[0]) && /24번EPS/.test(nm[1]), '4) 기능실 이름 바꾸기 → 지도 글자도 바뀜 ' + JSON.stringify(nm));
  // 6) 연결선 이름표를 누르면 그 연결선이 골라짐 (삭제 확인 창 없이)
  const t6 = await f.evaluate(() => {
    const code = FLOORS[currentFloorIdx].code, LINE = { id: 'L6', subType: 'elec', subTypeLabel: '전기', className: 'util-line-eps', sourceName: '기능실A', targetName: '매장B', specText: '30A', points: [{ x: 9500, y: 4100 }, { x: 9900, y: 4300 }] };
    saveFloorUtilityLines(code, [LINE]);
    activeSelectedUtilLineId = 'L6'; renderFloorUtilityLines();
    const lab = document.querySelector('#utility-lines-layer .util-spec-badge-group');
    activeSelectedUtilLineId = null;   // 아직 안 고른 상태에서
    window.__confirms = 0; window.confirm = () => { window.__confirms++; return false; };
    lab.style.display = 'block';
    lab.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    return { sel: activeSelectedUtilLineId, confirms: window.__confirms, hasLab: !!lab };
  });
  ok(t6.hasLab && t6.sel === 'L6' && t6.confirms === 0, '6) 연결선 이름표를 누르면 그 연결선이 골라짐 (확인 창 없음) ' + JSON.stringify(t6));

  // 7) 꼭짓점 하나씩 끌기 + 다른 도형 꼭짓점에 자석
  const aId = await drawStore(f, [{ x: 10400, y: 4100 }, { x: 10500, y: 4100 }, { x: 10500, y: 4180 }, { x: 10400, y: 4180 }]);
  await f.evaluate(() => { currentEditType = 'store'; editNameInput.value = '자석A'; saveStoreEdit(); });
  const bId = await drawStore(f, [{ x: 10600, y: 4300 }, { x: 10700, y: 4300 }, { x: 10700, y: 4380 }, { x: 10600, y: 4380 }]);
  await f.evaluate(() => { currentEditType = 'store'; editNameInput.value = '자석B'; saveStoreEdit(); });
  await f.evaluate(id => selectAndHighlightStore(currentStores.find(s => s.id === id)), bId); await p.waitForTimeout(200);
  await fl.locator('#btn-status-edit').click(); await p.waitForTimeout(400);
  const nV = await f.evaluate(() => document.querySelectorAll('#shape-edit-handles circle[data-vertex]').length);
  const nR = await f.evaluate(() => document.querySelectorAll('#shape-edit-handles rect.shape-handle').length);
  ok(nV === 4 && nR === 0, '7) 꼭짓점마다 동그란 점 4개 (네모 손잡이 없음) ' + nV + '/' + nR);
  const scrOf = (sel, id) => f.evaluate(([sel, id]) => { const el = sel === 'v' ? document.querySelector('#shape-edit-handles circle[data-vertex="0"]') : currentStores.find(s => s.id === id).polygonElement; const r = el.getBoundingClientRect(); return sel === 'v' ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : { x: r.x + r.width, y: r.y + r.height }; }, [sel, id]);   // A 오른쪽 아래 모서리 = (10500,4180)
  const v0 = await scrOf('v'), aBR = await scrOf('a', aId);
  await p.mouse.move(box.x + v0.x, box.y + v0.y); await p.mouse.down();
  await p.mouse.move(box.x + aBR.x + 4, box.y + aBR.y + 3, { steps: 8 });
  const midGuide = await f.evaluate(() => ({ lines: document.querySelectorAll('#shape-edit-handles line:not([data-edge])').length, ring: document.querySelectorAll('#shape-edit-handles circle:not(.shape-handle)').length }));
  await p.mouse.up(); await p.waitForTimeout(300);
  const pts = await f.evaluate(id => shapePts(currentStores.find(s => s.id === id).polygonElement), bId);
  const near = pts.filter(q => Math.abs(q.x - 10500) < 2.5 && Math.abs(q.y - 4180) < 2.5);   // 놓을 때 옆 도형과 1px 띄우는 기존 규칙(결정 380)으로 점이 하나 더 생길 수 있음
  ok(near.length >= 1, '7-1) 옆 도형 꼭짓점 가까이 가져가면 그 꼭짓점에 붙음 ' + JSON.stringify(pts));
  ok(pts.some(q => Math.abs(q.x - 10700) < 0.6 && Math.abs(q.y - 4300) < 0.6) && pts.some(q => Math.abs(q.x - 10700) < 0.6 && Math.abs(q.y - 4380) < 0.6) && pts.some(q => Math.abs(q.x - 10600) < 0.6 && Math.abs(q.y - 4380) < 0.6), '7-2) 나머지 꼭짓점은 그대로');
  ok(midGuide.lines === 2 && midGuide.ring === 1, '7-3) 끄는 동안 안내선 2줄 + 붙음 동그라미 ' + JSON.stringify(midGuide));
  const gone = await f.evaluate(() => document.querySelectorAll('#shape-edit-handles line:not([data-edge])').length);
  ok(gone === 0, '7-4) 놓으면 안내선 사라짐');

  await f.evaluate(() => cancelStoreEdit());
  // 8) 외벽선에 자석 · 9) 테두리 눌러 끌면 꼭짓점 생김 · 10) Ctrl+Z · 11) 후방복도 겹치면 합침
  const W = [{ x: 9300, y: 3950 }, { x: 11200, y: 3950 }, { x: 11200, y: 5900 }, { x: 9300, y: 5900 }];
  await zone(f, 'wall', W); await zone(f, 'wall', [W[3], W[0]]);   // 외벽 닫기
  await f.evaluate(() => focusStoreAt(9420, 4100)); await p.waitForTimeout(400);
  const cId = await drawStore(f, [{ x: 9420, y: 4100 }, { x: 9520, y: 4100 }, { x: 9520, y: 4180 }, { x: 9420, y: 4180 }]);
  await f.evaluate(() => { currentEditType = 'store'; editNameInput.value = '벽자석'; saveStoreEdit(); });
  await f.evaluate(id => selectAndHighlightStore(currentStores.find(s => s.id === id)), cId); await p.waitForTimeout(200);
  await fl.locator('#btn-status-edit').click(); await p.waitForTimeout(400);
  const w2s = (x, y) => f.evaluate(([x, y]) => { const m = document.querySelector('#map-container svg').getScreenCTM(); return { x: m.a * x + m.e, y: m.d * y + m.f }; }, [x, y]);
  const cv0 = await scrOf('v'), wallTo = await w2s(9308, 4140);
  await p.mouse.move(box.x + cv0.x, box.y + cv0.y); await p.mouse.down(); await p.mouse.move(box.x + wallTo.x, box.y + wallTo.y, { steps: 8 });
  const wGuide = await f.evaluate(() => document.querySelectorAll('#shape-edit-handles circle:not(.shape-handle)').length);
  await p.mouse.up(); await p.waitForTimeout(300);
  const cp = await f.evaluate(id => shapePts(currentStores.find(s => s.id === id).polygonElement), cId);
  ok(cp.some(q => Math.abs(q.x - 9300) < 2.5) && wGuide === 1, '8) 꼭짓점을 외벽선 가까이 끌면 외벽선에 붙음 ' + JSON.stringify(cp[0]) + ' 동그라미 ' + wGuide);
  const n0 = cp.length, e1 = await w2s((cp[3].x + cp[0].x) / 2, (cp[3].y + cp[0].y) / 2);
  await p.mouse.move(box.x + e1.x, box.y + e1.y); await p.mouse.down(); await p.mouse.move(box.x + e1.x, box.y + e1.y + 25, { steps: 6 }); await p.mouse.up(); await p.waitForTimeout(300);
  const cp2 = await f.evaluate(id => shapePts(currentStores.find(s => s.id === id).polygonElement), cId);
  ok(cp2.length === n0 + 1, '9) 테두리를 눌러 끌면 꼭짓점이 하나 생김 ' + n0 + ' → ' + cp2.length);
  await p.keyboard.press('Control+z'); await p.waitForTimeout(200);
  const cp3 = await f.evaluate(id => shapePts(currentStores.find(s => s.id === id).polygonElement), cId);
  ok(cp3.length === n0, '10) Ctrl+Z 로 방금 끌기 되돌림 ' + cp3.length);
  await p.keyboard.press('Control+z'); await p.waitForTimeout(200);
  const cp4 = await f.evaluate(id => shapePts(currentStores.find(s => s.id === id).polygonElement), cId);
  ok(cp4.length === 4 && Math.abs(cp4[0].x - 9420) < 0.6, '10-1) 한 번 더 누르면 처음 모양 ' + JSON.stringify(cp4[0]));
  await f.evaluate(() => cancelStoreEdit());
  // 11) 후방복도 두 개가 겹치면 하나로
  const mkCor = async pts => { const id = await drawStore(f, pts); await f.evaluate(() => { setEditType('store'); document.getElementById('edit-corridor').click(); saveStoreEdit(); }); return id; };
  const r1 = await mkCor([{ x: 9800, y: 4600 }, { x: 9900, y: 4600 }, { x: 9900, y: 4680 }, { x: 9800, y: 4680 }]);
  const r2 = await mkCor([{ x: 9960, y: 4620 }, { x: 10060, y: 4620 }, { x: 10060, y: 4700 }, { x: 9960, y: 4700 }]);
  const cnt = () => f.evaluate(([a, b]) => getCustomStores(FLOORS[currentFloorIdx].code).filter(c => c.id === a || c.id === b).length, [r1, r2]);
  const before = await cnt();
  await f.evaluate(id => { openEditModalForStore(currentStores.find(s => s.id === id)); const pe = currentStores.find(s => s.id === id).polygonElement; pe.setAttribute('d', 'M9800 4600L9980 4600L9980 4680L9800 4680Z'); saveStoreEdit(); }, r1);   // 오른쪽으로 늘려 두 번째와 겹침
  await p.waitForTimeout(400);
  const after = await cnt(), mb = await f.evaluate(id => (getCustomStores(FLOORS[currentFloorIdx].code).find(c => c.id === id) || {}).base, r1);
  ok(before === 2 && after === 1 && /10060/.test(mb || ''), '11) 후방복도가 겹치면 하나로 합쳐짐 ' + before + ' → ' + after + ' ' + mb);

  // 12) 기능실 이름을 바꾸고 옮겨도 그 도형을 누르면 연결선이 보임 · 연결선의 이름도 같이 바뀜
  const s12 = await drawStore(f, [{ x: 10800, y: 5000 }, { x: 10900, y: 5000 }, { x: 10900, y: 5080 }, { x: 10800, y: 5080 }]);
  await f.evaluate(() => { currentEditType = 'store'; editNameInput.value = '연결매장'; saveStoreEdit(); });
  const u12 = await drawStore(f, [{ x: 10600, y: 5300 }, { x: 10700, y: 5300 }, { x: 10700, y: 5380 }, { x: 10600, y: 5380 }]);
  await f.evaluate(() => { currentEditType = 'utility'; editNameInput.value = '4번 EPS'; saveStoreEdit(); });
  await f.evaluate(([s, u]) => {
    const code = FLOORS[currentFloorIdx].code, S = currentStores.find(x => x.id === s), U = currentStores.find(x => x.id === u);
    saveFloorUtilityLines(code, [{ id: 'L12', auto: true, subType: 'elec', subTypeLabel: '전기', className: 'util-line-eps', sourceStoreId: S.id, sourceName: S.name, targetStoreId: U.id, targetName: U.name, specText: '30A', points: [{ x: 10650, y: 5340 }, { x: 10850, y: 5040 }] }]);
    renderFloorUtilityLines();
  }, [s12, u12]);
  await f.evaluate(id => selectAndHighlightStore(currentStores.find(s => s.id === id)), u12); await p.waitForTimeout(200);
  await fl.locator('#btn-status-edit').click(); await p.waitForTimeout(300);
  const c12 = await f.evaluate(id => { const r = currentStores.find(s => s.id === id).polygonElement.getBoundingClientRect(); return { x: r.x + 6, y: r.y + 6 }; }, u12);
  await p.mouse.move(box.x + c12.x, box.y + c12.y); await p.mouse.down(); await p.mouse.move(box.x + c12.x + 30, box.y + c12.y + 20, { steps: 6 }); await p.mouse.up(); await p.waitForTimeout(200);
  await fl.locator('#edit-name').fill('24번EPS');
  await fl.locator('.btn-sm-primary:has-text("저장")').first().click(); await p.waitForTimeout(500);
  await f.evaluate(() => { activeHighlightedStore = null; renderFloorUtilityLines(); });
  await f.evaluate(id => selectAndHighlightStore(currentStores.find(s => s.id === id)), u12); await p.waitForTimeout(300);
  const v12 = await f.evaluate(() => Array.from(document.querySelectorAll('#utility-lines-layer g')).filter(g => g.style.display !== 'none').length);
  const n12 = await f.evaluate(() => getFloorUtilityLines(FLOORS[currentFloorIdx].code).map(l => l.targetName));
  ok(v12 >= 1 && /24번EPS/.test(n12[0]), '12) 기능실 이름을 바꾸고 옮겨도 누르면 연결선이 보임 · 연결선 이름도 바뀜 ' + v12 + ' ' + JSON.stringify(n12));

  // 13) 연결선에 남은 순번(id)이 밀려 다른 매장 것이 돼도 그 매장에는 안 보임 (결정 434)
  const other = await drawStore(f, [{ x: 11100, y: 5000 }, { x: 11200, y: 5000 }, { x: 11200, y: 5080 }, { x: 11100, y: 5080 }]);
  await f.evaluate(() => { currentEditType = 'store'; editNameInput.value = '남의매장'; saveStoreEdit(); });
  const v13 = await f.evaluate(([o, s]) => {
    const code = FLOORS[currentFloorIdx].code, ls = getFloorUtilityLines(code);
    ls.forEach(l => { delete l.sourceBook; delete l.targetBook; l.sourceStoreId = o; });
    saveFloorUtilityLines(code, ls); activeHighlightedStore = null; renderFloorUtilityLines();
    const shown = id => { highlightUtilityLinesForStore(currentStores.find(x => x.id === id)); return Array.from(document.querySelectorAll('.util-line-item-group')).filter(g => g.style.display !== 'none').length; };
    return [shown(o), shown(s)];
  }, [other, s12]);
  ok(v13[0] === 0 && v13[1] === 1, '13) 순번이 밀려도 연결선은 제 매장에만 ' + JSON.stringify(v13));

  // 14) 도형 맞춤 정리: 5 떨어지고 겹친 변이 한 줄로 · 매장은 그대로 · 되돌리기 (결정 438)
  const a14 = await drawStore(f, [{ x: 10000, y: 5500 }, { x: 10100, y: 5500 }, { x: 10100, y: 5600 }, { x: 10000, y: 5600 }]);
  await f.evaluate(() => { currentEditType = 'store'; editNameInput.value = '고정매장'; saveStoreEdit(); });
  const b14 = await drawStore(f, [{ x: 10200, y: 5500 }, { x: 10300, y: 5500 }, { x: 10300, y: 5600 }, { x: 10200, y: 5600 }]);
  await f.evaluate(() => { currentEditType = 'utility'; editNameInput.value = '9번 공조실'; saveStoreEdit(); });
  const xs14 = () => f.evaluate(([a, b]) => [a, b].map(id => shapePts(currentStores.find(s => s.id === id).polygonElement).map(q => q.x + ',' + q.y).join(' ')), [a14, b14]);
  await f.evaluate(id => { const el = currentStores.find(s => s.id === id).polygonElement; el.setAttribute('d', 'M 10105,5500 L 10300,5500 L 10300,5600 L 10097,5600 Z'); persistCustomShape(el); }, b14);
  const q0 = await xs14();
  await f.evaluate(() => openEdgeFix());
  const n14 = await f.evaluate(() => edgeFixState.list.length);
  await fl.locator('#edge-fix-next').click();
  await shot(p, 'shot_map_edge_fix.png');
  await f.evaluate(() => { window.confirm = () => true; });
  await fl.locator('#edge-fix-apply').click(); await p.waitForTimeout(300);
  const q1 = await xs14(), left = await f.evaluate(id => edgeFixState.list.filter(x => x.el === currentStores.find(s => s.id === id).polygonElement).length, b14);
  ok(n14 >= 1 && q1[0] === q0[0] && /(^| )10100,5500/.test(q1[1]) && /(^| )10100,5600/.test(q1[1]) && left === 0, '14) 틈·겹침이 한 줄로 · 매장 그대로 ' + JSON.stringify([n14, q1[1]]));
  await fl.locator('#edge-fix-undo').click(); await p.waitForTimeout(300);
  ok((await xs14())[1] === q0[1], '14-1) 방금 적용 되돌리기');
  await f.evaluate(() => closeEdgeFix());
  ok(await f.evaluate(() => !document.querySelector('#edge-fix-layer') && !document.querySelector('#edge-fix-bar')), '14-2) 닫으면 표시 없음');
  // 16) 직선 정리 · 겹침 가운데 나누기 · 안에 든 것은 그대로 · 직각 버튼 없음 (결정 450)
  const v16 = await f.evaluate(() => {
    const R = (x0, y0, x1, y1) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
    const jag = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 101.5, y: 40 }, { x: 99, y: 42 }, { x: 100.5, y: 100 }, { x: 0, y: 100 }];
    const st = edgeStraighten(jag, () => null, 3), sp = edgeSplit(R(0, 0, 100, 100), R(80, 0, 200, 100));
    const xs = l => [Math.min(...l.map(p => p.x)), Math.max(...l.map(p => p.x))];
    return { n: st.length, right: st.filter(p => p.x > 50).map(p => p.x), a: xs(sp.a), b: xs(sp.b), na: sp.a.length, inside: edgeSplit(R(0, 0, 100, 100), R(10, 10, 30, 30)), none: edgeSplit(R(0, 0, 10, 10), R(10, 0, 20, 10)), ortho: !!document.querySelector('.btn-toggle-ortho'), wall: !!document.getElementById('btn-wall-fix') };
  });
  ok(v16.n === 4 && v16.right[0] === v16.right[1], '16) 곧은 변의 점을 없애고 수직으로 ' + JSON.stringify(v16));
  ok(v16.a[1] === 90 && v16.b[0] === 90 && v16.na === 4 && v16.inside === 'inside' && v16.none === null, '16-1) 겹친 폭의 가운데에서 나눔 · 안에 든 것·맞닿기만 한 것은 그대로');
  ok(!v16.ortho && v16.wall, '16-2) 직각 버튼 없음 · 외벽 맞춤 정리 버튼 있음');

  // 17) 외벽 맞춤 정리: 외벽 가까운 점들이 외벽선에 붙고 줄어듦 · 되돌리기
  const v17 = await f.evaluate(() => {
    const code = wallFloorCode(), z = wallZonesOf(code)[0], a = z.points[0], b = z.points[1], L = Math.hypot(b.x - a.x, b.y - a.y), u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L }, n = { x: -u.y, y: u.x };
    const at = (t, off) => ({ x: a.x + u.x * t + n.x * off, y: a.y + u.y * t + n.y * off });
    const st = currentStores.find(s => s.isCustom && s.type !== 'utility' && !isCorridorEl(s.polygonElement)), el = st.polygonElement, d0 = el.getAttribute('d');
    el.setAttribute('d', pointsToPathD([at(10, 0), at(20, 2), at(30, -2), at(40, 3), at(50, 0), at(50, 60), at(10, 60)])); persistCustomShape(el);
    const before = el.getAttribute('d');
    window.confirm = () => true;
    openEdgeFix('wall'); const found = edgeFixState.list.some(i => i.el === el), title = document.getElementById('edge-fix-bar').textContent.includes('외벽 맞춤 정리');
    edgeFixApply(); const q = shapePts(el), dist = q.map(p => Math.abs((p.x - a.x) * n.x + (p.y - a.y) * n.y));
    edgeFixRevert(); const back = el.getAttribute('d') === before; closeEdgeFix(); el.setAttribute('d', d0); persistCustomShape(el);
    return { found, title, n: q.length, onLine: dist.filter(v => v < 0.2).length, back };
  });
  ok(v17.found && v17.title && v17.n === 4 && v17.onLine === 2 && v17.back, '17) 외벽 맞춤 정리: 점 7 → 4 · 외벽선에 붙음 · 되돌리기 ' + JSON.stringify(v17));

  // 18) 매장명 회전 버튼: 누를 때마다 90도씩(0→90→180→270→0) 회전 · 다시 열어도 유지 · 취소 시 복구
  const v18 = await f.evaluate(async () => {
    const pick = () => currentStores.find(s => s.isCustom && s.type !== 'utility' && !isCorridorEl(s.polygonElement));
    const id = pick().id, st = () => currentStores.find(s => s.id === id);
    openEditModalForStore(st());
    editNameInput.value = '회전 매장';
    const btn = document.getElementById('edit-rotate');
    const lbl0 = btn.textContent.trim();
    btn.click(); const lbl90 = btn.textContent.trim(), tr90 = st().textElement.getAttribute('transform') || '';
    btn.click(); const lbl180 = btn.textContent.trim();
    btn.click(); const lbl270 = btn.textContent.trim();
    btn.click(); const lblBack0 = btn.textContent.trim();
    btn.click(); // 90°로 저장
    saveStoreEdit();
    await selectFloor(currentFloorIdx, true); await new Promise(r => setTimeout(r, 500));
    const afterReload = st().textElement.getAttribute('transform') || '';
    openEditModalForStore(st());
    const reloadedBtn = document.getElementById('edit-rotate').textContent.trim();
    document.getElementById('edit-rotate').click(); // 180° 미리보기 후 취소
    cancelStoreEdit();
    const afterCancel = st().textElement.getAttribute('transform') || '';
    openEditModalForStore(st());
    document.getElementById('edit-rotate').click(); document.getElementById('edit-rotate').click(); document.getElementById('edit-rotate').click(); // 0° 복귀
    saveStoreEdit();
    const tr0 = st().textElement.getAttribute('transform') || '';
    return { lbl0, lbl90, lbl180, lbl270, lblBack0, tr90, afterReload, reloadedBtn, afterCancel, tr0 };
  });
  ok(/0°/.test(v18.lbl0) && /90°/.test(v18.lbl90) && /180°/.test(v18.lbl180) && /270°/.test(v18.lbl270) && /0°/.test(v18.lblBack0) && /^rotate\(90 /.test(v18.tr90) && /^rotate\(90 /.test(v18.afterReload) && /90°/.test(v18.reloadedBtn) && /^rotate\(90 /.test(v18.afterCancel) && !v18.tr0, '18) 매장명 90° 회전 버튼 · 재로드 유지 · 취소 복구 ' + JSON.stringify(v18));

  // 19) 얇은 겹침(폭 약 3)도 가운데에서 나눔 · 지도를 누르면 심벌명 바로 없어짐 (결정 452)
  const v19 = await f.evaluate(([ia, ib]) => {
    const P = t => t.split(' ').map(q => { const [x, y] = q.split(',').map(Number); return { x, y }; });
    const els = [ia, ib].map(id => currentStores.find(s => s.id === id).polygonElement), d0 = els.map(e => e.getAttribute('d'));
    [P('9987.5,5608.8 9987.5,5561.6 9769.3,5561.6 9769.3,5448.1 9702.2,5448.1 9702.2,5656.3'),
     P('9441.7,5699.7 9410.4,5509.9 9520,5510 9520,5560 9625,5560 9625,5510 9705,5510 9705.1,5655.8')].forEach((q, i) => { els[i].setAttribute('d', pointsToPathD(q)); persistCustomShape(els[i]); });
    const over = () => polygonClipping.intersection(...els.map(e => [shapePts(e).map(q => [q.x, q.y])])).reduce((t, p) => t + ringArea(p[0]), 0);
    window.confirm = () => true;
    const before = over(); openEdgeFix(); edgeFixApply(); const after = over(), pts = els.map(e => shapePts(e).length);
    edgeFixRevert(); closeEdgeFix(); els.forEach((e, i) => { e.setAttribute('d', d0[i]); persistCustomShape(e); });
    showSymbolBubble('시험', 10, 10); const b = document.getElementById('symbol-name-bubble'), shown = b.style.display;
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    return { before, after, pts, shown, hidden: b.style.display };
  }, [a14, b14]);
  ok(v19.before > 300 && v19.after < 5 && v19.shown === 'block' && v19.hidden === 'none', '19) 얇은 겹침 나눔 · 심벌명 바로 숨김 ' + JSON.stringify(v19));

  // 15) 다른 층에서 온 선의 이름표에 층 · 후방복도는 연결선 끝이 아님
  const v15 = await f.evaluate(() => [utilDefaultLabel({ subTypeLabel: '전기 비상', specText: '75A', originName: '2번 EPS', originFloor: '1F' }), utilDefaultLabel({ subTypeLabel: '전기', originName: '1F 2번 EPS', originFloor: '1F' })]);
  ok(v15[0] === '전기 비상 (75A)/1F 2번 EPS' && v15[1] === '전기/1F 2번 EPS', '15) 이름표에 층 ' + JSON.stringify(v15));

  ok(!p.errs.length, '5)화면 오류 없음 ' + p.errs.join(' | '));
  await b.close(); srv.close();
  console.log(fail ? `\n${fail}개 실패` : '\n지도 고침 시험 모두 통과');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
