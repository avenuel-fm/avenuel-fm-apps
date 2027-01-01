// 구역 추가/편집 시 선택 항목만 표시 & 모바일 지도 실행 시 층선택 창 기본 숨김 시험
// 실행: node test/sb_map_zone_isolate_test.js
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
let fail = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fail++; };
const FM = path.join(__dirname, '..', '..', '..', 'fm');
const PORT = 8153;
const exp = Date.now() + 3600e3, TOK = 'S001.' + exp + '.boss';

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="9280 3880 1950 2080" width="1950" height="2080"><g><path id="s1" d="M9500 4200h260v160h-260z" fill="#e6f0fc" ds-x="9630" ds-y="4280" ds-width="260" ds-height="160"/><text x="9630" y="4280" text-anchor="middle"><tspan>샤넬</tspan></text></g></svg>`;
const KV = {
  lotte_floor_zones_1F: JSON.stringify([
    { id: 'z_fire', category: 'fire', name: 'AV-1', points: [{ x: 9450, y: 4100 }, { x: 9850, y: 4100 }, { x: 9850, y: 4450 }, { x: 9450, y: 4450 }] },
    { id: 'z_wall', category: 'wall', name: '외벽', points: [{ x: 9400, y: 4050 }, { x: 10200, y: 4050 }, { x: 10200, y: 4700 }, { x: 9400, y: 4700 }, { x: 9400, y: 4050 }], closed: true },
    { id: 'z_floor', category: 'floor', name: '바닥1', points: [{ x: 9420, y: 4080 }, { x: 10180, y: 4080 }, { x: 10180, y: 4680 }, { x: 9420, y: 4680 }] },
    { id: 'z_hvac', category: 'hvac', name: '1F #1 공조기', ahu: '1F #1', points: [{ x: 9460, y: 4120 }, { x: 9900, y: 4120 }, { x: 9900, y: 4500 }, { x: 9460, y: 4500 }], color: '#3b82f6' }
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

async function openMap(b, opts) {
  const c = await b.newContext(opts);
  await c.route('https://cdn.jsdelivr.net/npm/@supabase/**', r => r.fulfill({ contentType: 'application/javascript', body: FAKE }));
  await c.route('https://fonts.googleapis.com/**', r => r.fulfill({ contentType: 'text/css', body: '' }));
  await c.addInitScript(t => { if (location.pathname === '/ws/app.html') localStorage.setItem('ws_token', t); }, TOK);
  const p = await c.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  await p.goto('http://localhost:' + PORT + '/ws/app.html');
  await p.locator('.grid6').waitFor({ timeout: 15000 });
  await p.click('.grid6 .tile:has-text("지도")');
  await p.frameLocator('iframe.mapframe').locator('#map-container svg').waitFor({ timeout: 15000 });
  await p.waitForTimeout(600);
  const f = p.frames().find(x => /\/map\/index\.html(\?.*)?$/.test(x.url()));
  return { c, p, f, errs };
}

(async () => {
  const b = await chromium.launch();

  // 1. PC: 구역 추가/편집 시 선택 항목만 표시
  const pc = await openMap(b, { viewport: { width: 1400, height: 900 } });
  const vis = () => pc.f.evaluate(() => {
    const svg = document.querySelector('#map-container svg');
    const isVis = (sel) => { const el = svg.querySelector(sel); return !!el && getComputedStyle(el).display !== 'none'; };
    return {
      fire: isVis('#safety-zones-layer .safety-zone-item[data-zone-category="fire"]'),
      wall: isVis('#safety-zones-layer .safety-zone-item[data-zone-category="wall"]'),
      floor: document.getElementById('map-container').classList.contains('show-floor-outline'),
      hvac: isVis('#hvac-zones-layer .hvac-zone')
    };
  });

  // 진입 전: 기본 wall=true, fire/floor/hvac=false
  const before = await vis();
  ok(before.wall && !before.fire && !before.floor && !before.hvac, '진입 전 기본 상태: 외벽만 켜짐 ' + JSON.stringify(before));

  // 구역 추가/편집 진입 (기본: fire = 알람밸브 영역)
  await pc.f.evaluate(() => toggleAddZoneMode());
  const onFire = await vis();
  ok(onFire.fire && !onFire.wall && !onFire.floor && !onFire.hvac, '알람밸브 영역 선택: fire만 표시, 외벽·바닥·공조존 숨김 ' + JSON.stringify(onFire));

  // 외벽 선택
  await pc.f.evaluate(() => setZoneCategory('wall'));
  const onWall = await vis();
  ok(!onWall.fire && onWall.wall && !onWall.floor && !onWall.hvac, '외벽 선택: wall만 표시, 알람밸브·바닥·공조존 숨김 ' + JSON.stringify(onWall));

  // 바닥 선택
  await pc.f.evaluate(() => setZoneCategory('floor'));
  const onFloor = await vis();
  ok(!onFloor.fire && !onFloor.wall && onFloor.floor && !onFloor.hvac, '바닥 선택: floor만 표시, 알람밸브·외벽·공조존 숨김 ' + JSON.stringify(onFloor));

  // 공조존 선택
  await pc.f.evaluate(() => setZoneCategory('hvac'));
  const onHvac = await vis();
  ok(!onHvac.fire && !onHvac.wall && !onHvac.floor && onHvac.hvac, '공조존 선택: hvac만 표시, 알람밸브·외벽·바닥 숨김 ' + JSON.stringify(onHvac));

  // 종료 시 원래 상태 복구
  await pc.f.evaluate(() => exitAddZoneMode());
  const after = await vis();
  ok(after.wall && !after.fire && !after.floor && !after.hvac, '구역 추가/편집 종료 시 원래 레이어 상태 복구됨 ' + JSON.stringify(after));
  ok(pc.errs.length === 0, 'PC JS 오류 없음');
  await pc.c.close();

  // 2. 모바일 세로(412x915): 지도 실행 시 층선택 창 기본 숨김
  const mobP = await openMap(b, { viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true });
  const pHidden = await mobP.f.evaluate(() => ({
    hidden: document.getElementById('floor-panel').classList.contains('hidden'),
    btnActive: document.getElementById('btn-map-floor').classList.contains('active-panel-btn')
  }));
  ok(pHidden.hidden && !pHidden.btnActive, '모바일 세로(412x915): 층선택 창 기본 숨김');
  await mobP.c.close();

  // 3. 모바일 가로(844x390, 터치): 지도 실행 시 층선택 창 기본 숨김
  const mobL = await openMap(b, { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true });
  const lHidden = await mobL.f.evaluate(() => ({
    hidden: document.getElementById('floor-panel').classList.contains('hidden'),
    btnActive: document.getElementById('btn-map-floor').classList.contains('active-panel-btn')
  }));
  ok(lHidden.hidden && !lHidden.btnActive, '모바일 가로(844x390, 터치): 층선택 창 기본 숨김');
  await mobL.c.close();

  await b.close();
  srv.close();
  console.log(fail ? `FAIL (${fail})` : 'ALL OK');
  process.exit(fail ? 1 : 0);
})();
