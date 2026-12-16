// 지도 AV존 버튼(클릭 통과) · 소장/부소장/관리자 전용 메뉴·레이어 · 기능실 주요 기능실 필수 선택 경고 시험
// 실행: node test/sb_map_av_perm_test.js
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
let fail = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fail++; };
const FM = path.join(__dirname, '..', '..', '..', 'fm');
const PORT = 8151;
const exp = Date.now() + 3600e3;
let role = '소장';
const kv = {
  lotte_floor_zones_1F: JSON.stringify([
    { id: 'av1', category: 'fire', geometry: 'polygon', name: '1F AV #1', color: '#dc2626', points: [{ x: 9450, y: 4050 }, { x: 9850, y: 4050 }, { x: 9850, y: 4350 }, { x: 9450, y: 4350 }] },
    { id: 'av2', category: 'fire', geometry: 'polygon', name: '1F AV #2', color: '#dc2626', points: [{ x: 10000, y: 4050 }, { x: 10300, y: 4050 }, { x: 10300, y: 4350 }, { x: 10000, y: 4350 }] }
  ])
};
const RPC = {
  ws_bootstrap() { return { ok: true, user: { staff_id: 'S001', name: '홍길동', part: '전방파트', role }, toastSec: 2.6, needSign: false, docs: { signs: 0 }, fire: { counts: { ok: 0, bad: 0, wait: 0, miss: 0, total: 0 } } }; },
  ws_map_load() {
    const canEdit = ['소장', '부소장', '파트장', '옵저버'].includes(role);
    const canUploadLayer = ['소장', '부소장', '관리자'].includes(role);
    return { ok: true, role, canEdit, canUploadLayer, isBoss: role === '소장', kv: Object.assign({}, kv), vers: {}, bases: {},
      urls: { avenuel: Object.fromEntries(['6F', '5F', '4F', '3F', '2F', '1F', 'B1'].map(f => [f, 'http://localhost:' + PORT + '/floor.svg'])), dept: {}, castle: {} } };
  },
  ws_map_save() { return { ok: true, ver: 'v' + Date.now() }; },
  ws_map_base() { return { ok: true, sha: 'x' }; }
};
const FAKE = `window.supabase = { createClient() {
  const post = (u, b) => fetch(u, { method: 'POST', body: JSON.stringify(b) }).then(r => r.json());
  return { auth: { async getSession() { return { data: { session: { user: { email: 'team@avenuel-fm.app' } } } }; } },
    async rpc(fn, args) { const r = await post('/rpc/' + fn, args); return { data: r.data, error: null }; },
    storage: { from() { return { getPublicUrl(p) { return { data: { publicUrl: p } }; } }; } } };
} };`;
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="9280 3880 1950 2080" width="1950" height="2080"><g><path id="st1" d="M9500 4100h300v200h-300z" fill="#dfe7f0" ds-x="9650" ds-y="4200" ds-width="300" ds-height="200"/><text x="9650" y="4200"><tspan>쇼메</tspan></text></g></svg>`;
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

async function openAs(b, r) {
  role = r;
  const c = await b.newContext({ viewport: { width: 1280, height: 800 } });
  await c.route('https://cdn.jsdelivr.net/npm/@supabase/**', req => req.fulfill({ contentType: 'application/javascript', body: FAKE }));
  await c.route('https://fonts.googleapis.com/**', req => req.fulfill({ contentType: 'text/css', body: '' }));
  await c.addInitScript(t => { if (location.pathname === '/ws/app.html') localStorage.setItem('ws_token', t); }, 'S001.' + exp + '.tok');
  const p = await c.newPage(); p.errs = [];
  p.on('pageerror', e => p.errs.push(e.message));
  await p.goto('http://localhost:' + PORT + '/ws/app.html');
  await p.locator('.grid6').waitFor();
  await p.click('.grid6 .tile:has-text("지도")');
  await p.frameLocator('iframe.mapframe').locator('#map-container svg').waitFor({ timeout: 15000 });
  await p.waitForTimeout(500);
  return [p, p.frames().find(x => /\/map\/index\.html(\?.*)?$/.test(x.url())), p.frameLocator('iframe.mapframe'), c];
}

const adminVis = f => f.evaluate(() => {
  const vis = id => { const e = document.getElementById(id); return !!e && getComputedStyle(e).display !== 'none'; };
  return {
    corridorMenu: vis('menu-item-corridor'),
    floorLayer: vis('layer-item-floor'),
    wallLayer: vis('layer-item-wall'),
    corridorLayer: vis('layer-item-corridor')
  };
});

(async () => {
  const b = await chromium.launch();
  // ── 1) 소장: AV존 버튼 위치·전체 활성화·클릭 통과 + 전용 4항목 보임 + 기능실 필수 선택 경고 ──
  const [p, f, fl, c1] = await openAs(b, '소장');
  const pos = await f.evaluate(() => {
    const h = document.getElementById('btn-map-hvac').getBoundingClientRect();
    const a = document.getElementById('btn-map-av').getBoundingClientRect();
    return { hTop: Math.round(h.top), aTop: Math.round(a.top), below: a.top > h.top };
  });
  ok(pos.below, '1) AV존 버튼이 공조존 버튼 바로 아래에 위치 ' + JSON.stringify(pos));

  await fl.locator('#btn-map-av').click();
  await p.waitForTimeout(200);
  const avOn = await f.evaluate(() => {
    const zs = Array.from(document.querySelectorAll('#safety-zones-layer .safety-zone-item[data-zone-category="fire"]'));
    return {
      pressed: document.getElementById('btn-map-av').getAttribute('aria-pressed'),
      shown: zs.filter(g => g.style.display === 'inline').length,
      passThrough: zs.every(g => g.querySelector('polygon, polyline')?.style.pointerEvents === 'none')
    };
  });
  ok(avOn.pressed === 'true' && avOn.shown === 2 && avOn.passThrough, '2) AV존 클릭 시 이 층 AV구역 전체 활성화 · 클릭 통과 적용 ' + JSON.stringify(avOn));
  await shot(p, 'shot_map_av_zone_on.png');

  // AV존 켠 상태에서 아래 매장(쇼메) 클릭이 통과해 현황 창이 열림 (구역 면 위 · 이름표 밖 모서리 클릭)
  await fl.locator('#st1').click({ position: { x: 6, y: 6 } });
  await p.waitForTimeout(200);
  const stOpen = await f.evaluate(() => getComputedStyle(document.getElementById('status-modal')).display !== 'none' && document.getElementById('status-store-name').textContent === '쇼메');
  ok(stOpen, '2-1) AV존 켠 상태에서도 아래 매장(쇼메) 클릭 통과해 현황 창 열림');
  await f.evaluate(() => closeAllPopovers());
  await fl.locator('#btn-map-av').click();
  await p.waitForTimeout(150);
  ok(await f.evaluate(() => Array.from(document.querySelectorAll('#safety-zones-layer .safety-zone-item[data-zone-category="fire"]')).every(g => g.style.display === 'none')), '2-2) AV존 다시 누르면 모두 비활성화');

  // 소장: 전용 4항목 모두 보임
  const vBoss = await adminVis(f);
  ok(vBoss.corridorMenu && vBoss.floorLayer && vBoss.wallLayer && vBoss.corridorLayer, '3) 소장: 후방복도 다시 맞추기·바닥·외벽·후방복도 4개 모두 보임 ' + JSON.stringify(vBoss));

  // 기능실 주요 기능실 미선택 → 경고 팝업 → 저장 차단 → 선택 후 정상 저장
  await f.evaluate(() => {
    toggleAddStoreMode();
    drawingPoints = [{ x: 10400, y: 4500 }, { x: 10600, y: 4500 }, { x: 10600, y: 4700 }, { x: 10400, y: 4700 }];
    finishDrawingPolygon();
    setEditType('utility');
    document.getElementById('edit-name').value = '3번 공간';
    document.querySelectorAll('input[name="util-type-opt"]').forEach(r => r.checked = false);
  });
  await fl.locator('#edit-modal button:has-text("저장")').click();
  await p.waitForTimeout(200);
  const warn = await f.evaluate(() => ({
    popup: !!document.getElementById('util-kind-warn-modal'),
    msg: document.getElementById('util-kind-warn-modal')?.innerText || '',
    stillOpen: getComputedStyle(document.getElementById('edit-modal')).display !== 'none'
  }));
  ok(warn.popup && /주요 기능실이 선택되지 않았습니다/.test(warn.msg) && warn.stillOpen, '4) 기능실 주요 기능실 미선택 시 저장 차단 · 경고 팝업 표시 ' + JSON.stringify(warn));
  await shot(p, 'shot_map_util_warn.png');
  await fl.locator('#btn-util-warn-ok').click();
  await p.waitForTimeout(150);
  await fl.locator('input[name="util-type-opt"][value="EPS"]').check();
  await fl.locator('#edit-modal button:has-text("저장")').click();
  await p.waitForTimeout(250);
  const savedOk = await f.evaluate(() => getComputedStyle(document.getElementById('edit-modal')).display === 'none' && currentStores.some(s => s.type === 'utility' && /EPS|3번 공간/.test(s.name)));
  ok(savedOk, '5) 주요 기능실 선택 후 정상 저장');
  ok(!p.errs.length, '6) 소장 화면 오류 없음 ' + p.errs.join('|'));
  await c1.close();

  // ── 2) 파트장: 전용 4항목 모두 숨김 ──
  const [p2, f2, , c2] = await openAs(b, '파트장');
  const vPt = await adminVis(f2);
  ok(!vPt.corridorMenu && !vPt.floorLayer && !vPt.wallLayer && !vPt.corridorLayer, '7) 파트장: 전용 4개 항목 모두 숨김 ' + JSON.stringify(vPt));
  await c2.close();

  // ── 3) 관리자: 전용 4항목 모두 보임 ──
  const [p3, f3, , c3] = await openAs(b, '관리자');
  const vAdm = await adminVis(f3);
  ok(vAdm.corridorMenu && vAdm.floorLayer && vAdm.wallLayer && vAdm.corridorLayer, '8) 관리자: 전용 4개 항목 모두 보임 ' + JSON.stringify(vAdm));
  await c3.close();

  // ── 4) 직원: 전용 4항목 모두 숨김 ──
  const [p4, f4, , c4] = await openAs(b, '직원');
  const vStf = await adminVis(f4);
  ok(!vStf.corridorMenu && !vStf.floorLayer && !vStf.wallLayer && !vStf.corridorLayer, '9) 직원: 전용 4개 항목 모두 숨김 ' + JSON.stringify(vStf));
  await c4.close();

  await b.close(); srv.close();
  console.log(fail ? `\nAV존·권한·기능실 필수 시험 실패 ${fail}개` : '\nAV존·권한·기능실 필수 시험 모두 통과');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); srv.close(); process.exit(1); });
