// 지도 외벽 안쪽 맞춤 인쇄 · 가로 전용 · 우측 3열 매장 목록 · 체크된 레이어 출력 시험
// 실행: node test/sb_map_print_test.js
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
let fail = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fail++; };
const FM = path.join(__dirname, '..', '..', '..', 'fm');
const PORT = 8149;
const exp = Date.now() + 3600e3, TOK = 'S001.' + exp + '.boss';

const room = (id, name, x, y) => `<path id="${id}" d="M${x - 100} ${y - 60}h200v120h-200z" fill="#e6f0fc" ds-x="${x}" ds-y="${y}" ds-width="200" ds-height="120"/><text x="${x}" y="${y}"><tspan>${name}</tspan></text>`;
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="9280 3880 1950 2080" width="1950" height="2080"><g id="vendor-root">${room('s1', '샤넬', 9600, 4200)}${room('s2', '구찌', 9900, 4200)}${room('s3', '에르메스', 9600, 4500)}${room('s4', '루이비통', 9900, 4500)}<rect id="outside-junk" x="9300" y="3900" width="100" height="100" fill="#ff0000"/></g></svg>`;

// L자형 닫힌 외벽 (9450..10400, 4050..4950, 끝점=시작점으로 닫힘)
const WALL_PTS = [
  { x: 9450, y: 4050 }, { x: 10400, y: 4050 }, { x: 10400, y: 4500 },
  { x: 10050, y: 4500 }, { x: 10050, y: 4950 }, { x: 9450, y: 4950 },
  { x: 9450, y: 4050 }
];
const KV = {
  lotte_floor_zones_1F: JSON.stringify([
    { id: 'w1', category: 'wall', name: '외벽', points: WALL_PTS, closed: true },
    { id: 'h1', category: 'hvac', name: '1F #1 공조기', points: [{ x: 9470, y: 4070 }, { x: 10000, y: 4070 }, { x: 10000, y: 4480 }, { x: 9470, y: 4480 }], color: '#3b82f6' }
  ]),
  lotte_symbols_1F: JSON.stringify([
    { id: 'sym1', type: 'powder_extinguisher', x: 9700, y: 4300, label: '소화기1' }
  ])
};

const RPC = {
  ws_bootstrap() { return { ok: true, user: { staff_id: 'S001', name: '홍길동', part: '전방파트', role: '소장' }, toastSec: 2.6, needSign: false, docs: { signs: 0 }, fire: { counts: { ok: 0, bad: 0, wait: 0, miss: 0, total: 0 } } }; },
  ws_map_load() { return { ok: true, kv: KV, vers: {}, bases: {}, canEdit: true, isBoss: true, canRestore: true, urls: { avenuel: Object.fromEntries(['6F', '5F', '4F', '3F', '2F', '1F', 'B1'].map(f => [f, 'http://localhost:' + PORT + '/floor.svg'])), dept: {}, castle: {} } }; },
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

(async () => {
  const b = await chromium.launch();
  const c = await b.newContext({ viewport: { width: 1280, height: 800 } });
  await c.route('https://cdn.jsdelivr.net/npm/@supabase/**', r => r.fulfill({ contentType: 'application/javascript', body: FAKE }));
  await c.route('https://fonts.googleapis.com/**', r => r.fulfill({ contentType: 'text/css', body: '' }));
  await c.addInitScript(t => { if (location.pathname === '/ws/app.html') localStorage.setItem('ws_token', t); }, TOK);
  const p = await c.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  await p.goto('http://localhost:' + PORT + '/ws/app.html');
  await p.locator('.grid6').waitFor();
  await p.click('.grid6 .tile:has-text("지도")');
  await p.frameLocator('iframe.mapframe').locator('#map-container svg').waitFor({ timeout: 15000 });
  await p.waitForTimeout(700);
  const f = p.frames().find(x => /\/map\/index\.html(\?.*)?$/.test(x.url()));

  // 1. 인쇄 드롭다운에 가로 전용 문구 있고 세로 옵션 없음
  const ddText = await f.locator('#print-dropdown-menu').textContent();
  ok(/가로 전용/.test(ddText) && !/세로/.test(ddText), '인쇄 드롭다운: 가로 전용 안내, 세로 옵션 없음');

  // 2. 기능실과 후방복도 추가 (매장 목록에서 제외되어야 함)
  await f.evaluate(() => {
    currentStores.push({ id: 'U1', name: '1F #1 공조실', type: 'utility', x: 9600, y: 4700 });
    currentStores.push({ id: 'C1', name: '후방복도', type: 'store', isCorridor: true, x: 9700, y: 4700 });
    const chkHvac = document.getElementById('chk-zone-hvac');
    if (chkHvac && !chkHvac.checked) { chkHvac.checked = true; chkHvac.dispatchEvent(new Event('change')); }
  });
  await p.waitForTimeout(200);

  const origViewBox = await f.evaluate(() => document.querySelector('#map-container svg').getAttribute('viewBox'));

  // 3. preparePrintView() 실행 및 print 미디어 에뮬레이션
  const res = await f.evaluate(() => {
    window.__printCleanup = preparePrintView();
    const svg = document.querySelector('#map-container svg');
    const clip = svg.querySelector('#print-outer-wall-clip path');
    const outline = svg.querySelector('#floor-outline-layer');
    const vendorRoot = svg.querySelector('#vendor-root');
    const hvac = svg.querySelector('#hvac-zones-layer');
    const sym = svg.querySelector('#map-symbols-layer');
    const listBox = document.getElementById('print-store-list-box');
    const items = listBox ? Array.from(listBox.querySelectorAll('.print-store-list-item span:last-child')).map(el => el.textContent) : [];
    return {
      hasClip: !!clip && (clip.getAttribute('d') || '').startsWith('M'),
      clipRule: clip ? clip.getAttribute('clip-rule') : null,
      vendorClipped: vendorRoot ? vendorRoot.getAttribute('clip-path') === 'url(#print-outer-wall-clip)' : false,
      outlineUnclipped: outline ? !outline.getAttribute('clip-path') : true,
      newViewBox: svg.getAttribute('viewBox'),
      preserve: svg.getAttribute('preserveAspectRatio'),
      hvacVisible: hvac ? getComputedStyle(hvac).display !== 'none' : false,
      symVisible: sym ? getComputedStyle(sym).display !== 'none' : false,
      hasListBox: !!listBox,
      items
    };
  });

  ok(res.hasClip && res.clipRule === 'evenodd', '외벽 클리핑 경로(#print-outer-wall-clip) 생성됨');
  ok(res.vendorClipped && res.outlineUnclipped, '도면 내부는 외벽 클리핑 적용, 외벽 테두리(#floor-outline-layer)는 유지');
  ok(res.newViewBox !== origViewBox && res.preserve === 'xMidYMid meet', 'viewBox가 외벽 영역에 맞춰 축소/확대됨: ' + res.newViewBox);

  const vbNums = res.newViewBox.split(/\s+/).map(Number);
  ok(vbNums[0] < 9450 && vbNums[0] > 9400 && vbNums[2] < 1000 && vbNums[2] > 950, 'viewBox 가로 범위가 외벽(9450~10400)에 밀착됨');
  ok(res.hvacVisible && res.symVisible, '체크된 레이어(공조존·심벌)가 인쇄 시 함께 표시됨');
  ok(res.hasListBox && res.items.includes('샤넬') && res.items.includes('구찌') && !res.items.includes('1F #1 공조실') && !res.items.includes('후방복도'), '우측 매장 목록: 순수 매장만 가나다순 표시 (' + res.items.join(', ') + ')');

  // 4. print 미디어에서 실제 스타일(3열 그리드, 우측 중간~하단 위치, transform 해제) 확인
  //    (실제 브라우저에서 iframe 내부 window.print()는 iframe 문서만 인쇄하므로 테스트에서 부모 iframe 숨김 해제)
  await p.addStyleTag({ content: '@media print { body > *:not(#print), .mapview, iframe.mapframe { display: block !important; } iframe.mapframe { position: fixed !important; inset: 0 !important; width: 100vw !important; height: 100vh !important; z-index: 99999 !important; } .topbar { display: none !important; } }' });
  await p.emulateMedia({ media: 'print' });
  await p.waitForTimeout(150);
  const printStyle = await f.evaluate(() => {
    const box = document.getElementById('print-store-list-box');
    const grid = box.querySelector('.print-store-list-grid');
    const csBox = getComputedStyle(box);
    const csGrid = getComputedStyle(grid);
    const cols = csGrid.gridTemplateColumns.trim().split(/\s+/).length;
    const mc = getComputedStyle(document.getElementById('map-container'));
    const hdr = getComputedStyle(document.querySelector('header'));
    return {
      boxDisplay: csBox.display,
      boxRect: box.getBoundingClientRect().toJSON(),
      vw: window.innerWidth,
      vh: window.innerHeight,
      cols,
      mcTransform: mc.transform,
      hdrDisplay: hdr.display
    };
  });
  ok(printStyle.boxDisplay === 'flex' && printStyle.cols === 3, 'print 미디어에서 매장 목록이 3열 그리드로 표시됨 (열 수: ' + printStyle.cols + ')');
  ok(printStyle.boxRect.top >= printStyle.vh * 0.45 && Math.abs(printStyle.boxRect.right - printStyle.vw) < 4, '매장 목록이 우측 중간~하단에 배치됨 ' + JSON.stringify({ top: printStyle.boxRect.top, right: printStyle.boxRect.right, vw: printStyle.vw, vh: printStyle.vh }));
  ok(printStyle.mcTransform === 'none' && printStyle.hdrDisplay === 'none', 'print 미디어에서 줌/팬 transform 해제 및 헤더 숨김');

  await shot(p, 'shot_map_print_1f.png');

  // 5. cleanup() 원상 복구 확인
  await p.emulateMedia({ media: 'screen' });
  const after = await f.evaluate(() => {
    window.__printCleanup();
    const svg = document.querySelector('#map-container svg');
    const vendorRoot = svg.querySelector('#vendor-root');
    return {
      viewBoxRestored: svg.getAttribute('viewBox'),
      clipRemoved: !svg.querySelector('#print-outer-wall-clip'),
      vendorUnclipped: vendorRoot ? !vendorRoot.getAttribute('clip-path') : true,
      listRemoved: !document.getElementById('print-store-list-box'),
      badgeRemoved: !document.getElementById('print-floor-badge'),
      classRemoved: !document.body.classList.contains('printing-map')
    };
  });
  ok(after.viewBoxRestored === origViewBox && after.clipRemoved && after.vendorUnclipped && after.listRemoved && after.badgeRemoved && after.classRemoved, '인쇄 완료 후 viewBox·클리핑·매장 목록·배지 완전 복구됨');

  // 6. 외벽이 없는 층 폴백 테스트
  const fallbackOk = await f.evaluate(() => {
    const origWallArea = window.wallArea;
    window.wallArea = () => null;
    const cl = preparePrintView();
    const hasList = !!document.getElementById('print-store-list-box');
    const noClip = !document.querySelector('#print-outer-wall-clip');
    cl();
    window.wallArea = origWallArea;
    return hasList && noClip;
  });
  ok(fallbackOk, '외벽이 없는 층에서도 오류 없이 폴백 인쇄 및 복구됨');

  ok(errs.length === 0, '페이지 JS 오류 없음' + (errs.length ? ': ' + errs.join('; ') : ''));

  await b.close();
  srv.close();
  console.log(fail ? `FAIL (${fail})` : 'ALL OK');
  process.exit(fail ? 1 : 0);
})();
