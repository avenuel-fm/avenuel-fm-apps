// 복사된 실제 지도 기반 「지도-테스트」(fm/map-test) 통합 검증 시험
// 실행: node test/sb_map_test_engine_test.js
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
let fail = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fail++; };
const FM = path.join(__dirname, '..', '..', '..', 'fm');
const PORT = 8156;
const exp = Date.now() + 3600e3, TOK = 'S001.' + exp + '.boss';

const room = (id, name, x, y) => `<path id="${id}" d="M${x - 100} ${y - 60}h200v120h-200z" fill="#e6f0fc" ds-x="${x}" ds-y="${y}" ds-width="200" ds-height="120"/><text x="${x}" y="${y}" text-anchor="middle"><tspan>${name}</tspan></text>`;
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="9280 3880 1950 2080" width="1950" height="2080"><g>${room('s1', '샤넬', 9600, 4200)}${room('s2', '에르메스', 9800, 4200)}${room('s3', '디올', 9600, 4600)}</g></svg>`;

const WALL_PTS = [
  { x: 9400, y: 4000 }, { x: 10500, y: 4000 }, { x: 10500, y: 4900 },
  { x: 9400, y: 4900 }, { x: 9400, y: 4000 }
];
const KV = {
  lotte_floor_zones_1F: JSON.stringify([{ id: 'w1', category: 'wall', name: '외벽', points: WALL_PTS, closed: true }]),
  // 운영 지도의 기존 연결선 (지도-테스트에서는 불러오지 않고 0건으로 시작해야 함)
  lotte_util_lines_1F: JSON.stringify([{ id: 'old_prod_line', subType: 'power', sourceName: '샤넬', targetName: 'EPS-1', points: [{ x: 9500, y: 4200 }, { x: 9600, y: 4200 }] }])
};
const SAVED_KEYS = [];

const RPC = {
  ws_bootstrap() { return { ok: true, user: { staff_id: 'S001', name: '홍길동', part: '전방파트', role: '소장' }, toastSec: 2.6, needSign: false, docs: { signs: 0 }, fire: { counts: { ok: 0, bad: 0, wait: 0, miss: 0, total: 0 } } }; },
  ws_ops_summary() { return { ok: true, day: '2027-01-02', ym: '2027-01', csCount: 0, csBad: 0, handover: { cfg: [], stats: {}, day: {}, night: {}, history: [] }, anomalies: [], anomalyHistory: [], fireRadar: [], monthlyReport: {}, liveBoard: {}, monthClose: { isOpen: true }, repeatTop5: [], calendar: [], dwSchedules: [] }; },
  ws_map_load() { return { ok: true, kv: KV, vers: {}, bases: {}, canEdit: true, isBoss: true, canRestore: true, urls: { avenuel: Object.fromEntries(['6F', '5F', '4F', '3F', '2F', '1F', 'B1'].map(f => [f, 'http://localhost:' + PORT + '/floor.svg'])), dept: {}, castle: {} } }; },
  ws_map_save(a) { SAVED_KEYS.push(a.p_k); KV[a.p_k] = a.p_v; return { ok: true, ver: 'v' + Date.now() }; },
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
  const c = await b.newContext({ viewport: { width: 1360, height: 860 } });
  await c.route('https://cdn.jsdelivr.net/npm/@supabase/**', r => r.fulfill({ contentType: 'application/javascript', body: FAKE }));
  await c.route('https://fonts.googleapis.com/**', r => r.fulfill({ contentType: 'text/css', body: '' }));
  await c.addInitScript(t => { if (location.pathname === '/ws/app.html') localStorage.setItem('ws_token', t); }, TOK);
  const p = await c.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));

  await p.goto('http://localhost:' + PORT + '/ws/app.html');
  await p.locator('#btnMapTest').waitFor({ timeout: 15000 });
  ok(await p.locator('.grid6 .tile:has-text("지도")').count() === 1, '기존 메인 「지도」 타일 유지됨');
  await p.click('#btnMapTest');
  await p.frameLocator('iframe.mapframe').locator('#map-container svg').waitFor({ timeout: 15000 });
  await p.waitForTimeout(700);
  const f = p.frames().find(x => /\/map-test\/index\.html(\?.*)?$/.test(x.url()));
  ok(!!f, '「지도-테스트」 버튼으로 복사된 실제 지도(fm/map-test) 열림');

  // 1. 기존 운영 연결선 제외 + 후방복도/바닥 메뉴 숨김 + 테스트 배지
  const initCheck = await f.evaluate(() => ({
    oldLines: (getFloorUtilityLines('1F') || []).length,
    hasTestPill: !!document.querySelector('.mt-test-pill'),
    corridorHidden: getComputedStyle(document.getElementById('menu-item-corridor')).display === 'none',
    floorBtnHidden: getComputedStyle(document.getElementById('btn-zone-cat-floor')).display === 'none',
    hasWallClip: !!document.querySelector('#mt-outer-wall-clip')
  }));
  ok(initCheck.oldLines === 0 && initCheck.hasTestPill, '기존 운영 연결선 제외(0건 시작) · 테스트 모드 배지 표시');
  ok(initCheck.corridorHidden && initCheck.floorBtnHidden, '후방복도 및 바닥 구역 메뉴 숨김 처리됨');
  ok(initCheck.hasWallClip, '외벽 밖 자동 가림 클리핑(#mt-outer-wall-clip) 적용됨');

  // 2. 공유 경계선 1줄 렌더링 (샤넬 9500..9700 ↔ 에르메스 9700..9900 at x=9700)
  const shared = await f.evaluate(() => {
    const segs = Array.from(document.querySelectorAll('#mt-shared-borders-layer line'));
    const at9700 = segs.filter(l => Math.abs(Number(l.getAttribute('x1')) - 9700) < 1 && Math.abs(Number(l.getAttribute('x2')) - 9700) < 1 && Number(l.getAttribute('y1')) < 4300).length;
    return { total: segs.length, at9700 };
  });
  ok(shared.at9700 === 1, '맞닿은 매장(샤넬·에르메스) 경계선이 1줄로만 그려짐 ' + JSON.stringify(shared));

  // 3. 마우스 휠 클릭(button===1) 드래그 도면 이동
  const panRes = await f.evaluate(() => {
    const x0 = panX, y0 = panY;
    viewport.dispatchEvent(new MouseEvent('mousedown', { button: 1, clientX: 400, clientY: 400, bubbles: true }));
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 470, clientY: 440, bubbles: true }));
    window.dispatchEvent(new MouseEvent('mouseup', { button: 1, bubbles: true }));
    return { dx: panX - x0, dy: panY - y0 };
  });
  ok(panRes.dx === 70 && panRes.dy === 40, '마우스 휠 클릭 드래그로 도면 이동됨 ' + JSON.stringify(panRes));

  // 4. 새 복도 기준(외벽 안 빈 공간) 길찾기 + 서버 별도 키(lotte_test_*) 저장 검증
  const routeRes = await f.evaluate(async () => {
    // 기능실 1개 추가
    toggleAddStoreMode();
    drawingPoints = [{ x: 10050, y: 4550 }, { x: 10250, y: 4550 }, { x: 10250, y: 4700 }, { x: 10050, y: 4700 }];
    finishDrawingPolygon();
    setEditType('utility');
    document.querySelector('input[name="util-type-opt"][value="EPS"]').click();
    saveStoreEdit();
    const u = currentStores.find(s => s.type === 'utility');
    const st = currentStores.find(s => s.name === '샤넬');
    const r = routeBetweenStores(u, st);
    await mapStore.flush();
    return { ok: r.ok, pts: r.points ? r.points.length : 0 };
  });
  ok(routeRes.ok && routeRes.pts >= 2, '확정 외벽 안 빈 공간(복도)으로 길찾기 성공 ' + JSON.stringify(routeRes));
  ok(SAVED_KEYS.length > 0 && SAVED_KEYS.every(k => k.startsWith('lotte_test_')), '서버 저장 시 모든 키가 lotte_test_* 별도 키로 저장됨 (운영 키 보호): ' + JSON.stringify(SAVED_KEYS));

  // 5. 신규 수정사항 6건 검증:
  //    ① 연결 요약 삭제 ② 외벽 밖 새 도형 즉시 클리핑 ③ 도형 전부 숨기기 토글+층이동 복구
  //    ④ 외벽 맞춤정리 삭제 + 도형 맞춤정리 ⑤ 기능실 후방복도(평소 클릭불가·편집클릭·연결선 통과) ⑥ 우측 상단 빨간 층표시(1층)
  const v2 = await f.evaluate(async () => {
    const noSummary = !document.getElementById('mt-summary-card');
    const noWallFix = !document.getElementById('btn-wall-fix');
    const bigLbl = document.getElementById('mt-floor-big-label')?.textContent;
    const dockRect = document.querySelector('.mt-top-right-dock')?.getBoundingClientRect().toJSON();
    const hasBackCorRadio = !!document.querySelector('input[name="util-type-opt"][value="후방복도"]') && !document.querySelector('input[name="util-type-opt"][value="영업창고"]');

    // 외벽(x=9400) 바깥(x=9320)까지 그린 새 매장 → 즉시 #custom-stores-top-layer에 #mt-outer-wall-clip 적용됨
    toggleAddStoreMode();
    drawingPoints = [{ x: 9320, y: 4140 }, { x: 9480, y: 4140 }, { x: 9480, y: 4260 }, { x: 9320, y: 4260 }];
    finishDrawingPolygon();
    setEditType('utility');
    document.querySelector('input[name="util-type-opt"][value="후방복도"]').click();
    saveStoreEdit();
    exitAddStoreMode();

    const customClip = document.querySelector('#custom-stores-top-layer')?.getAttribute('clip-path') === 'url(#mt-outer-wall-clip)';
    const corEl = document.querySelector('.mt-util-corridor');
    const corPeView = corEl ? getComputedStyle(corEl).pointerEvents : '';
    toggleAddStoreMode();
    const corPeEdit = corEl ? getComputedStyle(corEl).pointerEvents : '';
    exitAddStoreMode();

    // 도형 전부 숨기기 토글 + 층 이동 시 자동 복구
    mtToggleHideAllShapes();
    const hiddenOn = document.body.classList.contains('mt-hide-all-shapes');
    await selectFloor(FLOORS.findIndex(fl => fl.code === '2F'));
    const hiddenAfterFl = document.body.classList.contains('mt-hide-all-shapes');
    const bigLbl2F = document.getElementById('mt-floor-big-label')?.textContent;
    await selectFloor(FLOORS.findIndex(fl => fl.code === '1F'));

    return { noSummary, noWallFix, bigLbl, bigLbl2F, dockRight: dockRect ? dockRect.right : 0, hasBackCorRadio, customClip, corPeView, corPeEdit, hiddenOn, hiddenAfterFl };
  });
  ok(v2.noSummary && v2.noWallFix, '연결 요약 카드 삭제 · 외벽 맞춤 정리 버튼 삭제됨');
  ok(v2.bigLbl === '1층' && v2.bigLbl2F === '2층' && v2.dockRight > 1200, '우측 상단 2열 빨간 층 표시(1층→2층) 적용됨 ' + JSON.stringify({ bigLbl: v2.bigLbl, bigLbl2F: v2.bigLbl2F }));
  ok(v2.customClip, '외벽 바깥까지 그린 새 도형에 즉시 외벽 가림 클리핑 적용됨');
  ok(v2.hasBackCorRadio && v2.corPeView === 'none' && v2.corPeEdit !== 'none', '기능실 영업창고→후방복도 변경 · 평소 클릭불가 / 편집모드 클릭가능 ' + JSON.stringify({ corPeView: v2.corPeView, corPeEdit: v2.corPeEdit }));
  ok(v2.hiddenOn && !v2.hiddenAfterFl, '도형 전부 숨기기 토글 동작 및 층 이동 시 자동 다시 보이기');

  // 6. 신규 5건 검증: ① 남색 층표시·40px 버튼 ② 시작 시 층선택 패널 기본 숨김 ③ 외벽 곡선 도형 직선화 ④ 매장명 이동 가능 ⑤ 첫 점 수직/수평/45° 가이드·스냅
  const v3 = await f.evaluate(() => {
    const floorHidden = document.getElementById('floor-panel').classList.contains('hidden');
    const bigBtnCs = getComputedStyle(document.getElementById('btn-map-floor'));
    const upBtnCs = getComputedStyle(document.getElementById('btn-floor-up'));
    // 첫 점(10000, 4400) 기준 수직·수평·45도 자석 스냅 + 가이드라인 확인
    drawingPoints = [{ x: 10000, y: 4400 }];
    const sV = mtSnapToFirstPoint({ x: 10005, y: 4600 }, true);
    const hasGuide = !!document.querySelector('#mt-first-pt-guide line');
    const sH = mtSnapToFirstPoint({ x: 10200, y: 4404 }, false);
    const s45 = mtSnapToFirstPoint({ x: 10102, y: 4498 }, false);
    mtClearFirstPtGuide();
    drawingPoints = [];
    // 곡선 외벽 점 5개 → 외벽 바깥 직선 모서리로 단순화 확인
    const wallSegs = [[{ x: 10500, y: 4000 }, { x: 10500, y: 4900 }]];
    const curved = [{ x: 10300, y: 4200 }, { x: 10500, y: 4200 }, { x: 10498, y: 4300 }, { x: 10497, y: 4400 }, { x: 10500, y: 4500 }, { x: 10300, y: 4500 }];
    const sq = mtSquareOuterWallRun(curved, wallSegs);
    // 매장 도형 편집 진입 시 매장명 이동 가능(lbl-movable + pointerEvents auto)
    const ch = currentStores.find(s => s.name === '샤넬');
    startShapeEdit(ch);
    const lblMovable = ch.textElement.classList.contains('lbl-movable') && getComputedStyle(ch.textElement).pointerEvents !== 'none';
    endShapeEdit();
    return {
      floorHidden,
      bigBg: bigBtnCs.backgroundColor,
      bigH: parseFloat(bigBtnCs.height),
      upH: parseFloat(upBtnCs.height),
      sV, sH, s45, hasGuide,
      sqLen: sq ? sq.length : 0,
      sqMaxX: sq ? Math.max(...sq.map(q => q.x)) : 0,
      lblMovable
    };
  });
  ok(v3.floorHidden, '지도 시작 시 층 선택 화면(#floor-panel) 기본 숨김');
  ok(v3.bigBg === 'rgb(30, 58, 95)' && v3.bigH === 40 && v3.upH === 40, '층표시 디자인 가이드 남색(#1E3A5F) · 위아래 버튼 40px 맞춤 ' + JSON.stringify({ bigBg: v3.bigBg, bigH: v3.bigH, upH: v3.upH }));
  ok(v3.sqLen > 0 && v3.sqLen < 6 && v3.sqMaxX > 10500, '곡선 외벽 매장 도형 → 외벽 바깥쪽 직선 사각형 모서리로 단순화됨 ' + JSON.stringify({ sqLen: v3.sqLen, sqMaxX: v3.sqMaxX }));
  ok(v3.lblMovable, '매장 도형 편집 시 매장명 드래그 이동 활성화됨');
  ok(v3.hasGuide && v3.sV.x === 10000 && v3.sH.y === 4400 && Math.abs((v3.s45.x - 10000) - (v3.s45.y - 4400)) < 0.2, '첫 점 기준 수직·수평·45° 가이드라인 및 자석 스냅 동작');

  // 7. 최신 수정 3건 검증 (2층 ATM·6층 하트 인포 속성 / 매장·도형 그리기+Enter+30px 복도 지우개 / 기존 바닥 삭제)
  const v4 = await f.evaluate(() => {
    // 2번: INFO_NAMES 정규식 확인 (2F ATM, 6F 녹색 하트/제세동기/AED)
    const infoMatch = INFO_NAMES.test('ATM') && INFO_NAMES.test('자동제세동기') && INFO_NAMES.test('심장충격기') && INFO_NAMES.test('하트');
    // 3번: 안내 문구 + 지우개 버튼 + 30px 네모 복도 지우개 + Enter/완료 시 저장 후 뷰어 복귀
    const bannerTxt = (document.querySelector('#drawing-guide-banner .guide-content')?.textContent || '').trim();
    const hasEraserBtn = !!document.getElementById('btn-corridor-eraser');
    toggleAddStoreMode();
    mtToggleCorridorEraser();
    const eraserActive = !!window.mtCorridorEraserOn;
    mtStampCorridorEraser({ x: 9600, y: 4500 });
    const svg = document.querySelector('#map-container svg');
    const eLayer = svg.querySelector('#mt-corridor-eraser-layer');
    const eRects = eLayer ? eLayer.querySelectorAll('rect[fill="#ffffff"]').length : 0;
    const eClip = eLayer ? eLayer.getAttribute('clip-path') : '';
    // 지우개 레이어가 매장·외벽 레이어보다 아래(DOM 앞)에 있는지 확인
    const children = Array.from(svg.children);
    const idxEraser = children.indexOf(eLayer);
    const idxStores = children.indexOf(svg.querySelector('#vendor-stores-layer'));
    const idxWalls = children.indexOf(svg.querySelector('#safety-zones-layer'));
    const belowProtected = idxEraser >= 0 && idxEraser < idxStores && idxEraser < idxWalls;
    mtCompleteDrawingAndExit();
    const exitedToViewer = !isDrawingMode && !window.mtCorridorEraserOn;
    // 4번: 바닥 구역 주입 후 mtPurgeFloorZones()로 삭제 확인
    const zs = getFloorZones('1F');
    zs.push({ id: 'test_floor_1', category: 'floor', geometry: 'polygon', points: [{ x: 9500, y: 4100 }, { x: 9600, y: 4100 }, { x: 9600, y: 4200 }] });
    saveFloorZones('1F', zs);
    mtPurgeFloorZones();
    const floorZonesLeft = getFloorZones('1F').filter(z => z.category === 'floor').length;
    const floorUserEmpty = (svg.querySelector('#floor-user')?.children.length || 0) === 0;
    return { infoMatch, bannerTxt, hasEraserBtn, eraserActive, eRects, eClip, belowProtected, exitedToViewer, floorZonesLeft, floorUserEmpty };
  });
  ok(v4.infoMatch, '2층 ATM · 6층 녹색 하트(AED/제세동기) 인포 속성(INFO_NAMES) 포함됨');
  ok(v4.bannerTxt.includes('매장/도형 그리기') && v4.hasEraserBtn && v4.exitedToViewer, '매장/도형 그리기 문구 · 지우개 버튼 · 완료/Enter 시 저장 후 뷰어 모드 복귀');
  ok(v4.eraserActive && v4.eRects >= 1 && v4.eClip === 'url(#mt-outer-wall-clip)' && v4.belowProtected, '30px 네모 복도 지우개: 외벽 안쪽 클립 + 매장·기능실·외벽 보호(아래 레이어) 동작');
  ok(v4.floorZonesLeft === 0 && v4.floorUserEmpty, '기존 바닥 구역 삭제 완료 (복도가 바닥 기능 대체)');

  await shot(p, 'shot_map_test_real.png');
  ok(errs.length === 0, '페이지 JS 오류 없음' + (errs.length ? ': ' + errs.join('; ') : ''));

  await b.close();
  srv.close();
  console.log(fail ? `FAIL (${fail})` : 'ALL OK');
  process.exit(fail ? 1 : 0);
})();
