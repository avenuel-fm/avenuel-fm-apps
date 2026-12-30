// 지도 휴대폰 화면 시험 (결정 160): 뒤로 작은 버튼 · 윗줄 숨기기 · 전체화면 · 선택 글자 흰색 · 새 매장 글자 줄바꿈 · 인포 레이어
// 실행: node test/sb_map_mobile_test.js
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
let fail = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fail++; };
const FM = path.join(__dirname, '..', '..', '..', 'fm');
const PORT = 8135;
const exp = Date.now() + 3600e3, TOK = 'S001.' + exp + '.boss';
const RPC = {
  ws_bootstrap() { return { ok: true, user: { staff_id: 'S001', name: '홍길동', part: '전방파트', role: '소장' }, toastSec: 2.6, needSign: false, docs: { signs: 0 }, fire: { counts: { ok: 0, bad: 0, wait: 0, miss: 0, total: 0 } } }; },
  ws_map_load() { return { ok: true, kv: {}, vers: {}, bases: {}, canEdit: true, isBoss: true, urls: { avenuel: Object.fromEntries(['6F', '5F', '4F', '3F', '2F', '1F', 'B1'].map(f => [f, 'http://localhost:' + PORT + '/floor.svg'])), dept: {}, castle: {} } }; },
  ws_map_save() { return { ok: true, ver: 'v' + Date.now() }; },
  ws_map_base() { return { ok: true, sha: 'x' }; }
};
const FAKE = `window.supabase = { createClient() {
  const post = (u, b) => fetch(u, { method: 'POST', body: JSON.stringify(b) }).then(r => r.json());
  return { auth: { async getSession() { return { data: { session: { user: { email: 'team@avenuel-fm.app' } } } }; } },
    async rpc(fn, args) { const r = await post('/rpc/' + fn, args); return { data: r.data, error: null }; },
    storage: { from() { return { getPublicUrl(p) { return { data: { publicUrl: p } }; } }; } } };
} };`;
const room = (id, name, x, y) => `<path id="${id}" d="M${x - 150} ${y - 100}h300v200h-300z" fill="#dfe7f0" ds-x="${x}" ds-y="${y}" ds-width="300" ds-height="200"/><text x="${x}" y="${y}"><tspan>${name}</tspan></text>`;
const poi = (name, x, y) => `<g group-type="POI_GROUP" name="${name}"><image width="50" height="50" href="data:image/gif;base64,R0lGODlhAQABAAAAACw=" x="${x}" y="${y}"/></g>`;
const plate = (id, x, y, tf) => `<path id="${id}" d="M${x} ${y} L${x + 50} ${y} L${x + 50} ${y + 50} L${x} ${y + 50} Z" fill="#67615d" stroke="#ffffff"${tf ? ` transform="${tf}"` : ''}/>`;
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="9280 3880 1950 2080" width="1950" height="2080"><g>${room('a', '아그라', 9600, 4200)}${plate('pl-ev', 9890, 4590, 'matrix(1,0,0,1,10,10)')}${plate('pl-door', 10000, 4600)}${poi('엘리베이터', 9900, 4600)}${poi('Tax Refund', 9950, 4600)}${poi('출입구', 10000, 4600)}</g></svg>`;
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
  return [p, p.frames().find(x => /\/map\/index\.html(\?.*)?$/.test(x.url())), p.frameLocator('iframe.mapframe')];
}
const vis = (f, sel) => f.evaluate(s => { const e = document.querySelector(s); return !!e && getComputedStyle(e).display !== 'none' && e.getClientRects().length > 0; }, sel);

(async () => {
  const b = await chromium.launch();
  // ── 항목 3: 어둡게 상태에서 지도 버튼 누르면 밝게 모드로 강제 전환 + 지도 화면 반전 제외 ──
  {
    const cDark = await b.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true });
    await cDark.route('https://cdn.jsdelivr.net/npm/@supabase/**', r => r.fulfill({ contentType: 'application/javascript', body: FAKE }));
    await cDark.route('https://fonts.googleapis.com/**', r => r.fulfill({ contentType: 'text/css', body: '' }));
    await cDark.addInitScript(t => { if (location.pathname === '/ws/app.html') { localStorage.setItem('ws_token', t); localStorage.setItem('fm_theme', 'dark'); } }, TOK);
    const pd = await cDark.newPage();
    await pd.goto('http://localhost:' + PORT + '/ws/app.html');
    await pd.locator('.grid6').waitFor();
    const beforeDark = await pd.evaluate(() => document.documentElement.getAttribute('data-theme'));
    await pd.click('.grid6 .tile:has-text("지도")');
    await pd.frameLocator('iframe.mapframe').locator('#map-container svg').waitFor({ timeout: 15000 });
    const afterMap = await pd.evaluate(() => ({ theme: document.documentElement.getAttribute('data-theme'), saved: localStorage.getItem('fm_theme'), keep: !!document.querySelector('.mapview.keep-color') }));
    ok(beforeDark === 'dark' && afterMap.theme === 'light' && afterMap.saved === 'light' && afterMap.keep, 'N3) 어둡게 상태에서 지도 버튼 누르면 밝게 모드로 강제 변경 · 반전 제외 ' + JSON.stringify(afterMap));
    await cDark.close();
  }

  const [p, f, fl] = await open(b, { viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true });
  const noV = await f.evaluate(() => Array.from(document.querySelectorAll('script[src], link[rel="stylesheet"][href^="css"]')).map(e => e.getAttribute('src') || e.getAttribute('href')).filter(u => !/^https?:/.test(u) && !/\?v=/.test(u)));
  ok(!noV.length, 'M0) 지도 화면 파일은 모두 판 번호(?v=)가 붙음 — 없으면 옛 파일이 남아 화면이 깨짐 (' + noV.join(',') + ')');
  // ── 항목 4·5: 모바일 기본 메뉴 숨김 · 매장/기능실 버튼 없음 ──
  ok(await vis(f, '#btn-menu-tab') && !await vis(f, 'header') && /메뉴/.test(await fl.locator('#btn-menu-tab').innerText()) && !/숨기기/.test(await fl.locator('#btn-menu-tab').innerText()), 'N4) 모바일: 처음 열면 메뉴 숨김이 기본 · 「메뉴」 탭만 보임');
  ok(!await vis(f, '#btn-map-store') && !await vis(f, '#btn-map-utility') && await vis(f, '#btn-map-hvac') && await vis(f, '#btn-fullscreen'), 'N5) 모바일: 매장·기능실 버튼 없음 (공조존·전체화면만)');
  await shot(p, 'shot_map_mobile_first.png');
  // ── 항목 1: 모바일 공조존 버튼 클릭 시 왼쪽 하단 위치표 없음 ──
  await fl.locator('#btn-map-hvac').tap(); await p.waitForTimeout(200);
  ok(!await vis(f, '#hvac-legend'), 'N1) 모바일: 공조존 클릭 시 왼쪽 하단 위치표 없음');
  await fl.locator('#btn-map-hvac').tap(); await p.waitForTimeout(150);
  // ── 항목 6: 모바일 그리기 메뉴는 빨간색·검은색·전부지우기만 ──
  await fl.locator('#btn-toggle-freehand').tap(); await p.waitForTimeout(200);
  const fhMob = await f.evaluate(() => {
    const shown = e => !!e && getComputedStyle(e).display !== 'none' && e.getClientRects().length > 0;
    const dots = Array.from(document.querySelectorAll('.freehand-colors .color-dot')).filter(shown).map(e => e.getAttribute('data-color'));
    const btns = Array.from(document.querySelectorAll('.freehand-btns > button')).filter(shown).map(e => e.id || e.innerText.trim());
    const extra = ['.freehand-tool-badge', '.freehand-tool-selector', '.freehand-sizes'].some(s => shown(document.querySelector(s)));
    const tb = document.querySelector('.freehand-toolbar').getBoundingClientRect();
    return { dots, btns, extra, tbLeft: Math.round(tb.left), tbRight: Math.round(tb.right), vw: innerWidth };
  });
  ok(fhMob.dots.join(',') === '#ef4444,#0f172a' && fhMob.btns.join(',') === 'btn-fh-clear' && !fhMob.extra && fhMob.tbLeft > 90 && fhMob.tbRight <= fhMob.vw, 'N6) 모바일 그리기: 빨강·검정·전부지우기 3개만 · 뒤로 버튼과 안 겹침 ' + JSON.stringify(fhMob));
  await shot(p, 'shot_map_mobile_freehand.png');
  await fl.locator('#btn-toggle-freehand').tap(); await p.waitForTimeout(150);
  // ── 항목 7: 층 선택 패널 닫기 버튼이 볼드체 「닫기」 네모박스 ──
  await fl.locator('#btn-map-floor').tap(); await p.waitForTimeout(200);
  const flClose = await f.evaluate(() => {
    const b = document.querySelector('#floor-panel .panel-btn-close');
    if (!b) return null;
    const cs = getComputedStyle(b);
    return { txt: b.innerText.trim(), weight: Number(cs.fontWeight), border: cs.borderTopWidth, vis: cs.display !== 'none' };
  });
  ok(flClose && flClose.vis && flClose.txt === '닫기' && flClose.weight >= 700 && parseFloat(flClose.border) >= 1, 'N7) 층 선택 닫기 버튼: 볼드체 「닫기」 네모박스 ' + JSON.stringify(flClose));
  await shot(p, 'shot_map_mobile_floor_close.png');
  await fl.locator('#floor-panel .panel-btn-close').tap(); await p.waitForTimeout(150);
  // ── 항목 2: 모바일에서 기존 매장·구역 수정 불가 (심벌·설비연결 제외) ──
  await f.evaluate(() => selectAndHighlightStore(currentStores.find(s => s.name === '아그라'))); await p.waitForTimeout(200);
  const mobRo = await f.evaluate(() => {
    const editBtnVis = getComputedStyle(document.getElementById('btn-status-edit')).display !== 'none';
    openEditModalForStore(currentStores.find(s => s.name === '아그라'));
    const editOpen = getComputedStyle(document.getElementById('edit-modal')).display !== 'none';
    openZoneModal({ id: 'z_test', category: 'fire', geometry: 'polygon', name: '테스트', points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }] });
    const zoneOpen = getComputedStyle(document.getElementById('zone-modal')).display !== 'none';
    closeAllPopovers();
    return { editBtnVis, editOpen, zoneOpen };
  });
  ok(!mobRo.editBtnVis && !mobRo.editOpen && !mobRo.zoneOpen, 'N2) 모바일: 기존 매장·구역 수정 불가 ' + JSON.stringify(mobRo));

  // 메뉴를 펼쳐서 기존 휴대폰 상단 메뉴 항목 검증 (M1~M7)
  const mFit = await f.evaluate(() => {
    const c = FLOORS[currentFloorIdx].crop, vw = viewport.clientWidth, vh = viewport.clientHeight, fitS = Math.min(vw / c.width, vh / c.height) * 0.98;
    return { panel: document.getElementById('floor-panel').classList.contains('hidden'), fit: Math.abs(scale - fitS) < 1e-6, dbg: [scale, fitS, vw, vh, c.width, c.height] };
  });
  ok(mFit.panel, 'M1) 휴대폰: 처음엔 층 선택 사이드바 접힘');
  ok(mFit.fit, 'M2) 지도가 화면에 꽉 차게 (층 전체) ' + JSON.stringify(mFit.dbg));
  await fl.locator('#btn-menu-tab').tap(); await p.waitForTimeout(200);
  const m0 = await f.evaluate(() => {
    const shown = s => { const e = document.querySelector(s); return !!e && getComputedStyle(e).display !== 'none' && e.getClientRects().length > 0; };
    const badge = Array.from(document.querySelectorAll('#current-floor-indicator span')).filter(s => getComputedStyle(s).display !== 'none').map(s => s.textContent).join('|');
    const tabs = Array.from(document.querySelectorAll('#mainboard-tabs .mainboard-building-tab')).map(t => t.innerText.replace(/\s/g, ''));
    const hb = Array.from(document.querySelectorAll('.header-actions > *')).filter(e => getComputedStyle(e).display !== 'none' && e.getClientRects().length).map(e => e.getBoundingClientRect()).filter(r => r.width > 0).map(r => ({ top: r.top + r.height / 2, left: r.left }));
    return { badge, tabs,
      hist: shown('#btn-hist'), print: shown('#print-dropdown-wrapper'), png: shown('#btn-png'), oneRow: hb.length >= 3 && hb.every(r => Math.abs(r.top - hb[0].top) < 2), hbt: hb.map(r => Math.round(r.top) + '/' + Math.round(r.left)),
      words: ['#btn-symbol-menu', '#btn-edit-menu'].map(s => document.querySelector(s).innerText.trim()).join('|'), fitBtn: shown('#btn-fit-view') };
  });
  ok(/^\S+$/.test(m0.badge) && !/부티크|럭셔리/.test(m0.badge), 'M3) 층 표시는 층만 (' + m0.badge + ')');
  ok(m0.tabs.join(',') === ',›' && await f.locator('#mainboard-tabs .mainboard-building-tab svg').count() === 2, 'M4) 에비뉴엘·타점은 그림만 (' + m0.tabs.join(',') + ')');
  ok(!m0.hist && !m0.print && !m0.png, 'M5) 기록·인쇄·PNG 버튼 없음');
  ok(m0.oneRow && m0.words === '|', 'M6) 레이어·편집·되돌리기는 그림만 한 줄 (' + m0.words + ') ' + m0.hbt.join(','));
  await fl.locator('#btn-edit-menu').tap();
  const em = await f.evaluate(() => Array.from(document.querySelectorAll('#edit-dropdown-menu .dropdown-item')).filter(e => getComputedStyle(e).display !== 'none').map(e => e.innerText.trim()));
  ok(em.length === 2 && /심벌/.test(em[0]) && /설비연결/.test(em[1]), 'M7) 편집 메뉴는 심벌·연결선만 (' + em.join(',') + ')');
  await f.evaluate(() => closeEditDropdown());
  // ── 모바일 레이어 메뉴: 1열 표시 · 세로 스크롤 가능 · 화면 안 ──
  await fl.locator('#btn-symbol-menu').tap(); await p.waitForTimeout(150);
  const layMob = await f.evaluate(() => {
    const m = document.getElementById('symbol-filter-dropdown-menu');
    const cols = getComputedStyle(m.querySelector('.layer-cols')).gridTemplateColumns.trim().split(/\s+/).length;
    const cs = getComputedStyle(m), r = m.getBoundingClientRect();
    return { cols, oy: cs.overflowY, sh: m.scrollHeight, ch: m.clientHeight, left: Math.round(r.left), right: Math.round(r.right), vw: innerWidth };
  });
  ok(layMob.cols === 1 && (layMob.oy === 'auto' || layMob.oy === 'scroll') && layMob.left >= 0 && layMob.right <= layMob.vw + 1, 'N8) 모바일 레이어 메뉴: 1열 · 세로 스크롤 · 화면 안 ' + JSON.stringify(layMob));
  await shot(p, 'shot_map_mobile_layer_1col.png');
  await f.evaluate(() => closeSymbolFilterDropdown());
  ok(m0.fitBtn, 'M8) +/− 밑에 「화면 맞춤」 버튼');
  await f.evaluate(() => { zoomIn(); zoomIn(); panX += 200; updateTransform(); });
  await fl.locator('#btn-fit-view').tap(); await p.waitForTimeout(150);
  ok(await f.evaluate(() => { const c = FLOORS[currentFloorIdx].crop; return Math.abs(scale - Math.min(viewport.clientWidth / c.width, viewport.clientHeight / c.height) * 0.98) < 1e-6; }), 'M9) 「화면 맞춤」을 누르면 층 전체가 다시 꽉 차게');
  await f.evaluate(() => { if (!document.getElementById('floor-panel').classList.contains('hidden')) toggleFloorPanel(); });
  const r = await p.evaluate(() => { const bk = document.querySelector('.mapback').getBoundingClientRect(), fr = document.querySelector('iframe.mapframe').getBoundingClientRect(); return { bk: [bk.left, bk.bottom, bk.width], fr: fr.bottom, h: innerHeight, bar: document.querySelectorAll('.backbar').length }; });
  ok(r.bar === 0 && r.bk[0] < 30 && r.h - r.bk[1] < 40 && r.bk[2] < 120 && r.h - r.fr < 2, '1) 뒤로: 아래 넓은 줄 없음 · 왼쪽 아래 작은 버튼 · 지도가 화면 아래까지 (' + r.bk.map(Math.round).join(',') + ')');
  await shot(p, 'shot_map_mobile.png');
  ok(await vis(f, '#btn-menu-tab') && await vis(f, 'header'), '2) 휴대폰: 메뉴 펼친 상태에서 「메뉴 숨기기」 탭 보임');
  await fl.locator('#btn-menu-tab').tap();
  ok(!await vis(f, 'header') && /메뉴/.test(await fl.locator('#btn-menu-tab').innerText()) && !/숨기기/.test(await fl.locator('#btn-menu-tab').innerText()), '3) 탭을 누르면 윗줄 숨김 · 「메뉴」 탭만 남음');
  await shot(p, 'shot_map_mobile_hidden.png');
  await fl.locator('#btn-menu-tab').tap();
  ok(await vis(f, 'header'), '4) 다시 누르면 윗줄 내려옴');

  const fit = await f.evaluate(() => !document.querySelector('.floating-controls [title="화면 맞춤"]') && document.querySelector('.map-top-right-group #btn-fullscreen') !== null);
  ok(fit, '5) 「전체화면」 단추가 오른쪽 위 매장·기능실 줄에 (아래 화면 맞춤 단추는 옮김)');
  await fl.locator('#btn-fullscreen').tap(); await p.waitForTimeout(400);
  const full = await f.evaluate(() => Array.from(document.querySelectorAll('button')).filter(e => { const r = e.getBoundingClientRect(); return getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden' && r.width > 0 && r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight && !e.closest('[style*="display:none"], [style*="display: none"]'); }).map(e => e.id || e.className));
  const pf = await p.evaluate(() => { const fr = document.querySelector('iframe.mapframe').getBoundingClientRect(); return document.body.classList.contains('mapfull') && fr.top === 0 && fr.height >= innerHeight - 1; });
  ok(pf && /종료/.test(await fl.locator('#btn-fullscreen').innerText()), '6) 전체화면: 지도 칸이 화면 가득 · 단추 글자 「종료」');
  ok(full.length === 1 && full[0] === 'btn-fullscreen', '7) 전체화면에서는 종료 단추만 보임 (' + full.join(',') + ')');
  await shot(p, 'shot_map_mobile_full.png');
  await fl.locator('#btn-fullscreen').tap(); await p.waitForTimeout(400);
  ok(await p.evaluate(() => !document.body.classList.contains('mapfull')) && await vis(f, 'header') && /전체화면/.test(await fl.locator('#btn-fullscreen').innerText()), '8) 종료하면 원래 화면');

  const info = await f.evaluate(() => { const l = document.getElementById('info-layer'); const names = l ? Array.from(l.querySelectorAll('g[group-type]')).map(g => g.getAttribute('name')) : []; const top = document.getElementById('custom-stores-top-layer'); return { names, after: !top || !!(top.compareDocumentPosition(l) & Node.DOCUMENT_POSITION_FOLLOWING), pe: l && l.style.pointerEvents }; });
  ok(info.names.join() === '엘리베이터,Tax Refund' && info.pe === 'none', '9) 인포 레이어: 엘리베이터·택스리펀드만 묶음 (출입구는 뺌) · 눌러도 그리기 안 막음');
  await f.evaluate(() => { drawingPoints = [{ x: 10300, y: 5100 }, { x: 10420, y: 5100 }, { x: 10420, y: 5250 }, { x: 10300, y: 5250 }]; finishDrawingPolygon(); closeAllPopovers(); });
  await p.waitForTimeout(300);
  const order = await f.evaluate(() => { const l = document.getElementById('info-layer'), top = document.getElementById('custom-stores-top-layer'); return !!(top.compareDocumentPosition(l) & Node.DOCUMENT_POSITION_FOLLOWING); });
  ok(order, '10) 매장을 그린 뒤에도 인포 레이어가 그린 매장보다 위');
  await f.evaluate(() => onInfoLayerChange(false));
  ok(await f.evaluate(() => document.getElementById('info-layer').style.display === 'none'), '11) 레이어 메뉴 「인포」 끄면 숨김');
  const pl = await f.evaluate(() => ({ ev: !!document.querySelector('#info-layer #pl-ev'), door: !document.getElementById('pl-door').closest('#info-layer'),
    tint: Array.from(document.querySelectorAll('#info-layer image')).every(i => i.getAttribute('filter') === 'url(#info-tint)') && !!document.getElementById('info-tint') }));
  ok(pl.ev && pl.door, '11-1) 인포 그림 밑 받침 사각형도 인포 레이어로 (끄면 바닥 보임) · 출입구 받침은 그대로');
  ok(pl.tint, '11-2) 인포 그림 색을 하나로 (남색 바탕 · 흰 그림)');
  await f.evaluate(() => onInfoLayerChange(true));
  // 결정 378: 인포 열쇠 + 지우개 칠 → 고칠 때마다 인포 그림이 두 배로 늘던 문제
  const grow = await f.evaluate(() => {
    const c = FLOORS[currentFloorIdx].code, zs = getFloorZones(c), n = () => document.querySelectorAll('#info-layer g[group-type]').length;
    zs.push({ id: 'zone_m10', category: 'erase', geometry: 'stroke', w: 20, keep: 'info', points: [{ x: 10500, y: 5080 }, { x: 10550, y: 5080 }] });
    saveFloorZones(c, zs); renderFloorZones(c);
    const n0 = n(), kb = [];
    for (let i = 0; i < 5; i++) { bringZoneLayersToFront(); syncSvgCache(); kb.push(svgCache.get(c).length); }
    return { n0, n: n(), kb, use: !!document.querySelector('#eraser-defs use[href="#info-layer"]') };
  });
  ok(grow.n === grow.n0 && grow.kb.every(v => v === grow.kb[0]) && grow.use, 'M10) 인포 열쇠 칠 뒤 여러 번 고쳐도 인포 그림·도면 크기 그대로 ' + JSON.stringify(grow));
  const dd = await f.evaluate(async () => {
    const cnt = () => (svgCache.get(FLOORS[currentFloorIdx].code).match(/group-type="POI_GROUP"/g) || []).length;
    syncSvgCache(); const base = cnt();
    const l = document.getElementById('info-layer'), g = l.querySelector('g[group-type]');
    l.appendChild(g.cloneNode(true)); l.appendChild(g.cloneNode(true)); syncSvgCache();
    const before = document.querySelectorAll('#info-layer g[group-type]').length;
    await selectFloor(currentFloorIdx, true);
    const saved = cnt() - base;
    return { before, after: document.querySelectorAll('#info-layer g[group-type]').length, saved };
  });
  ok(dd.before === dd.after + 2 && dd.saved === 0, 'M11) 이미 겹쳐 늘어난 인포 그림은 층을 열 때 하나만 남기고 저장 ' + JSON.stringify(dd));
  await f.evaluate(() => { const c = FLOORS[currentFloorIdx].code; saveFloorZones(c, getFloorZones(c).filter(z => z.id !== 'zone_m10')); renderFloorZones(c); });

  // 삼각형·ㄱ자: 도형 안 가장 큰 네모의 가운데 (결정 302)
  const shp = await f.evaluate(() => {
    const ns = 'http://www.w3.org/2000/svg', svg = document.querySelector('#map-container svg'), g = document.createElementNS(ns, 'g'); svg.appendChild(g);
    const put = (d, name) => { const pa = document.createElementNS(ns, 'path'), t = document.createElementNS(ns, 'text'); pa.setAttribute('d', d); g.append(pa, t); layoutStoreLabel(t, name, pa);
      const tb = t.getBBox(), pts = [[tb.x, tb.y], [tb.x + tb.width, tb.y], [tb.x, tb.y + tb.height], [tb.x + tb.width, tb.y + tb.height]];
      return { inside: pts.every(([x, y]) => { const q = svg.createSVGPoint(); q.x = x; q.y = y; return pa.isPointInFill(q); }), x: +t.getAttribute('x'), lines: t.querySelectorAll('tspan').length }; };
    const r = { tri: put('M9300 3900L9700 4300L9300 4300Z', '메종키츠네'), ell: put('M9300 4400H9700V4500H9400V4800H9300Z', '젠틀몬스터 하우스') };
    g.remove(); return r;
  });
  ok(shp.tri.inside && shp.tri.lines === 1, '13-1) 삼각형: 이름이 한 줄로 도형 안에 (' + JSON.stringify(shp.tri) + ')');
  ok(shp.ell.inside && Math.abs(shp.ell.x - 9500) < 10, '13-2) ㄱ자: 넓은 쪽 네모의 가운데 (' + JSON.stringify(shp.ell) + ')');
  await f.evaluate(() => selectAndHighlightStore(currentStores.find(s => s.name === '아그라'))); await p.waitForTimeout(300);
  ok(await f.evaluate(() => getComputedStyle(currentStores.find(s => s.name === '아그라').textElement).fill === 'rgb(255, 255, 255)'), '14) 선택한 매장 이름은 흰색');
  ok(!p.errs.length, '15) 화면 오류 없음 (휴대폰)' + (p.errs.length ? ': ' + p.errs.join(' / ') : ''));

  // ── 태블릿(820px): 매장·기능실 버튼 있음 · 그리기 전체 메뉴 있음 · 공조존 위치표 없음 ──
  const [tp, tf, tfl] = await open(b, { viewport: { width: 820, height: 1024 } });
  ok(await vis(tf, '#btn-map-store') && await vis(tf, '#btn-map-utility'), 'N5-T) 태블릿: 매장·기능실 버튼 보임');
  await tfl.locator('#btn-map-hvac').click(); await tp.waitForTimeout(150);
  ok(!await vis(tf, '#hvac-legend'), 'N1-T) 태블릿(≤1024px): 공조존 위치표 없음 (데스크탑만)');
  await tfl.locator('#btn-toggle-freehand').click(); await tp.waitForTimeout(150);
  const fhTab = await tf.evaluate(() => {
    const shown = e => !!e && getComputedStyle(e).display !== 'none' && e.getClientRects().length > 0;
    return { dots: Array.from(document.querySelectorAll('.freehand-colors .color-dot')).filter(shown).length, btns: Array.from(document.querySelectorAll('.freehand-btns > button')).filter(shown).length };
  });
  ok(fhTab.dots === 4 && fhTab.btns === 4, 'N6-T) 태블릿 그리기: 모든 색·버튼 표시 ' + JSON.stringify(fhTab));
  await tp.context().close();

  // ── PC(1280px): 공조존 위치표 있음 · 매장/기능실 닫기 네모박스 · 새 매장 줄바꿈 ──
  const [q, g, gl] = await open(b, { viewport: { width: 1280, height: 800 } });
  ok(!await vis(g, '#btn-menu-tab') && await q.evaluate(() => !!document.querySelector('.mapback')), '16) PC: 메뉴 숨기기 탭 없음 · 뒤로 작은 버튼');
  await gl.locator('#btn-map-hvac').click(); await q.waitForTimeout(150);
  ok(await vis(g, '#hvac-legend'), 'N1-P) PC(≥1025px): 공조존 클릭 시 왼쪽 하단 위치표 표시');
  await gl.locator('#btn-map-hvac').click(); await q.waitForTimeout(100);
  await gl.locator('#btn-map-store').click(); await q.waitForTimeout(150);
  const stClose = await g.evaluate(() => {
    const b = document.querySelector('#store-panel .panel-btn-close');
    return b ? { txt: b.innerText.trim(), weight: Number(getComputedStyle(b).fontWeight), vis: getComputedStyle(b).display !== 'none' } : null;
  });
  ok(stClose && stClose.vis && stClose.txt === '닫기' && stClose.weight >= 700, 'N7-P) 매장 패널 닫기 버튼: 볼드체 「닫기」 네모박스 ' + JSON.stringify(stClose));
  await shot(q, 'shot_map_pc_panel_close.png');
  await gl.locator('#store-panel .panel-btn-close').click(); await q.waitForTimeout(100);
  await g.evaluate(() => { drawingPoints = [{ x: 10300, y: 5100 }, { x: 10420, y: 5100 }, { x: 10420, y: 5250 }, { x: 10300, y: 5250 }]; finishDrawingPolygon(); closeAllPopovers(); });
  await q.waitForTimeout(300);
  const cs = await g.evaluate(() => currentStores.find(s => s.isCustom).bookId);
  await g.evaluate(id => openEditModalForStore(currentStores.find(s => s.bookId === id)), cs);
  await gl.locator('#edit-name').fill('아주 긴 이름의 새로운 기능실 공간');
  await gl.locator('#edit-modal button:has-text("저장")').click(); await q.waitForTimeout(300);
  const lab = await g.evaluate(id => { const s = currentStores.find(x => x.bookId === id), t = s.textElement, bx = s.polygonElement.getBBox(); const lines = Array.from(t.querySelectorAll('tspan')); return { size: t.getAttribute('font-size'), anchor: t.getAttribute('text-anchor'), n: lines.length, fits: lines.every(l => l.getComputedTextLength() <= bx.width), mid: lines.every(l => Math.abs(parseFloat(l.getAttribute('x')) - bx.x - bx.width / 2) < 0.1), weight: t.getAttribute('font-weight'), all: lines.map(l => l.textContent).join('') }; }, cs);
  ok(lab.size === '20' && lab.weight === '400' && lab.anchor === 'middle' && lab.n >= 2 && lab.fits && lab.mid && lab.all.replace(/\s/g, '') === '아주긴이름의새로운기능실공간', '12) 새 매장 글자 20·보통(옆 매장과 같음) · 길면 다음 줄 · 사각형 정중앙 (' + lab.n + '줄)');
  await g.evaluate(() => selectFloor(currentFloorIdx, true)); await q.waitForTimeout(400);
  ok(await g.evaluate(id => currentStores.find(x => x.bookId === id).textElement.querySelectorAll('tspan').length >= 2, cs), '13) 다시 열어도 줄바꿈 유지');
  ok(!q.errs.length, '17) 화면 오류 없음 (PC)' + (q.errs.length ? ': ' + q.errs.join(' / ') : ''));
  await b.close(); srv.close();
  console.log(fail ? '\n휴대폰 지도 시험 실패 ' + fail + '개' : '\n휴대폰 지도 시험 통과');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log('ERR ' + e.message); srv.close(); process.exit(1); });
