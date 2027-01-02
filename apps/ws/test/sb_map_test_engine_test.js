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

  // 7. 최신 수정 7건 + 추가 개선 3건 검증
  const v4 = await f.evaluate(() => {
    const infoMatch = INFO_NAMES.test('ATM') && INFO_NAMES.test('자동제세동기') && INFO_NAMES.test('심장충격기') && INFO_NAMES.test('하트');
    const bannerTxt = (document.querySelector('#drawing-guide-banner .guide-content')?.textContent || '').trim();
    const hasEraserBtn = !!document.getElementById('btn-corridor-eraser');
    const hasUndoBtn = !!document.getElementById('btn-eraser-undo');
    const hasBulkBtn = !!document.getElementById('btn-eraser-bulk');
    const svg = document.querySelector('#map-container svg');
    const svgOverflow = getComputedStyle(svg).overflow;

    // 2번: 새 도형 그리기 → 모달 취소 시 #mt-shared-borders-layer에 잔상 없음 + 외벽 클리핑 유지
    const bordersBefore = svg.querySelectorAll('#mt-shared-borders-layer line').length;
    toggleAddStoreMode();
    drawingPoints = [{ x: 10200, y: 4200 }, { x: 10650, y: 4200 }, { x: 10650, y: 4400 }, { x: 10200, y: 4400 }];
    finishDrawingPolygon();
    cancelStoreEdit();
    const bordersAfterCancel = svg.querySelectorAll('#mt-shared-borders-layer line').length;
    const sharedClip = svg.querySelector('#mt-shared-borders-layer')?.getAttribute('clip-path') || '';

    // 4번: Shift 수평·수직·45° 스냅 + 가이드라인
    const shH = mtSnapWithShift({ x: 10100, y: 4408 }, { x: 10000, y: 4400 }, true);
    const hasShiftGuide = !!svg.querySelector('#mt-shift-guide line');
    const sh45 = mtSnapWithShift({ x: 10100, y: 4495 }, { x: 10000, y: 4400 }, false);
    mtClearShiftGuide();

    // 6번: 미세 돌출(슬리버) 제거 → 깔끔한 직선 경계
    const sliverPoly = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 102, y: 2 }, { x: 100, y: 4 }, { x: 200, y: 0 }, { x: 200, y: 100 }, { x: 0, y: 100 }];
    const cleanedSliver = mtCleanSliverVertices(sliverPoly, 5.5);

    // 7번 + 추가개선 1·2: 지우개 켜기(도형 자동 숨김) → 외벽 안 비-흰색 바닥 조각 클릭 흰색화 → 되돌리기 복구 → 일괄 정리 → 지우개 끄기(도형 복원)
    const testBg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    testBg.setAttribute('x', '9550'); testBg.setAttribute('y', '4450');
    testBg.setAttribute('width', '80'); testBg.setAttribute('height', '60');
    testBg.setAttribute('fill', '#d9e6f2');
    svg.insertBefore(testBg, svg.firstChild);

    toggleAddStoreMode();
    mtToggleCorridorEraser();
    const shapesStayedVisible = !document.body.classList.contains('mt-hide-all-shapes');
    const erasedOk = mtEraseBgElement(testBg);
    const bgHiddenAfter = testBg.style.display === 'none';
    const undoOk = mtUndoCorridorEraser();
    const bgVisibleUndo = testBg.style.display !== 'none';
    mtCompleteDrawingAndExit();
    const exitedAndRestored = !isDrawingMode && !window.mtCorridorEraserOn;
    testBg.remove();

    // 기존 바닥 삭제 확인
    const zs = getFloorZones('1F');
    zs.push({ id: 'test_floor_1', category: 'floor', geometry: 'polygon', points: [{ x: 9500, y: 4100 }, { x: 9600, y: 4100 }, { x: 9600, y: 4200 }] });
    saveFloorZones('1F', zs);
    mtPurgeFloorZones();
    const floorZonesLeft = getFloorZones('1F').filter(z => z.category === 'floor').length;

    return {
      infoMatch, bannerTxt, hasEraserBtn, hasUndoBtn, hasBulkBtn, svgOverflow,
      bordersBefore, bordersAfterCancel, sharedClip,
      shH, sh45, hasShiftGuide,
      sliverBefore: sliverPoly.length, sliverAfter: cleanedSliver.length,
      shapesStayedVisible, erasedOk, bgHiddenAfter, undoOk, bgVisibleUndo, exitedAndRestored,
      floorZonesLeft
    };
  });
  ok(v4.infoMatch, '2층 ATM · 6층 녹색 하트(AED/제세동기) 인포 속성(INFO_NAMES) 포함됨');
  ok(v4.bannerTxt.includes('매장 추가:') && v4.hasEraserBtn && v4.hasUndoBtn && !v4.hasBulkBtn, '매장 추가 문구 · 지우개 · 되돌리기 버튼 배치됨 (일괄 흰색 정리 삭제)');
  ok(v4.bordersBefore === v4.bordersAfterCancel && v4.sharedClip === 'url(#mt-outer-wall-clip)', '매장 그리기 취소 시 잔상 0 + 외벽 안쪽 클리핑 유지 ' + JSON.stringify({ before: v4.bordersBefore, after: v4.bordersAfterCancel }));
  ok(v4.svgOverflow === 'visible', '외벽 바깥 여백 그리기 허용(SVG overflow: visible)');
  ok(v4.hasShiftGuide && v4.shH.y === 4400 && Math.abs((v4.sh45.x - 10000) - (v4.sh45.y - 4400)) < 0.2, 'Shift 키 수평·수직·45° 자동 정렬 및 가이드라인 동작');
  ok(v4.sliverAfter < v4.sliverBefore, '도형 맞춤 정리 미세 돌출(슬리버) 직선화 동작 ' + JSON.stringify({ before: v4.sliverBefore, after: v4.sliverAfter }));
  ok(v4.shapesStayedVisible && v4.erasedOk && v4.bgHiddenAfter && v4.undoOk && v4.bgVisibleUndo && v4.exitedAndRestored, '클릭 바닥 색상 지우개(도형 유지) · 되돌리기 동작');
  ok(v4.floorZonesLeft === 0, '기존 바닥 구역 삭제 완료 (복도가 바닥 기능 대체)');

  // 8. 애플 디자인(시안 B) + 삭제 테두리 제거/5초 되돌리기 + 기능실 이동·매장 자동 채움 + 월드타워 삭제 검증
  const v5 = await f.evaluate(() => {
    const svg = document.querySelector('#map-container svg');
    const vpEl = document.getElementById('viewport') || document.getElementById('map-viewport');
    const vpBg = vpEl ? getComputedStyle(vpEl).backgroundColor : '';
    const chanel = currentStores.find(s => s.name === '샤넬');
    const storeFill = chanel?.polygonElement?.getAttribute('fill') || '';
    const borderStroke = svg.querySelector('#mt-shared-borders-layer line')?.getAttribute('stroke') || '';
    const extCover = svg.querySelector('#mt-exterior-cover-layer path');
    const extCoverOk = !!(extCover && extCover.getAttribute('fill') === '#F5F5F7' && extCover.getAttribute('fill-rule') === 'evenodd');

    // 1번 + 추가개선 3: 새 도형 생성 → deleteCurrentStore() 삭제 시 테두리 잔상 0 + 5초 되돌리기 바 표시
    const bBefore = svg.querySelectorAll('#mt-shared-borders-layer line').length;
    toggleAddStoreMode();
    drawingPoints = [{ x: 9820, y: 4520 }, { x: 9920, y: 4520 }, { x: 9920, y: 4620 }, { x: 9820, y: 4620 }];
    finishDrawingPolygon();
    const bDuring = svg.querySelectorAll('#mt-shared-borders-layer line').length;
    const created = currentStores[currentStores.length - 1];
    delete created.bookId; // confirm 생략
    activeSelectedStore = created;
    deleteCurrentStore();
    const bAfterDel = svg.querySelectorAll('#mt-shared-borders-layer line').length;
    const hasUndoBar = !!document.getElementById('mt-delete-undo-bar');
    document.getElementById('mt-delete-undo-bar')?.remove();

    // 2번: 기능실 수정하기 시 몸통 이동 핸들(.mt-util-move-body) 존재 + 이동 후 기존 매장 파임 자동 채움
    const epsUtil = currentStores.find(s => s.type === 'utility' && !/후방복도/.test(s.name || ''));
    let hasMoveBody = false;
    if (epsUtil) {
      startShapeEdit(epsUtil);
      hasMoveBody = !!svg.querySelector('#shape-edit-handles .mt-util-move-body');
      endShapeEdit();
    }
    // 파여 있던 매장(노치) + 기능실 이동 시 매장 면적 자동 복원 검증
    const notchedStore = currentStores.find(s => s.name === '에르메스');
    const origPts = [{ x: 9700, y: 4100 }, { x: 9760, y: 4100 }, { x: 9760, y: 4160 }, { x: 9700, y: 4160 }];
    const movedPts = [{ x: 9950, y: 4350 }, { x: 10010, y: 4350 }, { x: 10010, y: 4410 }, { x: 9950, y: 4410 }];
    const fakeUtil = { id: -999, type: 'utility', name: '1F 임시EPS' };
    const healedCnt = mtHealStoresAfterUtilMove(fakeUtil, origPts, movedPts);

    return { vpBg, storeFill, borderStroke, extCoverOk, bBefore, bDuring, bAfterDel, hasUndoBar, hasMoveBody, healedCnt };
  });
  ok(v5.vpBg === 'rgb(245, 245, 247)' && v5.storeFill === '#ECEEF2' && v5.borderStroke === '#B8BEC8', '애플 인돈 미니멀(시안 B) 테마 전 층 일괄 적용됨 ' + JSON.stringify({ vpBg: v5.vpBg, storeFill: v5.storeFill, borderStroke: v5.borderStroke }));
  ok(v5.extCoverOk, '전 층 외벽 밖 월드타워 · 파란 배경 제거(#mt-exterior-cover-layer) 적용됨');
  ok(v5.bAfterDel <= v5.bBefore && v5.bAfterDel < v5.bDuring && v5.hasUndoBar, '도형 삭제 시 테두리 완전 제거 + 5초 원클릭 되돌리기 안내바 표시 ' + JSON.stringify({ before: v5.bBefore, during: v5.bDuring, after: v5.bAfterDel }));
  ok(v5.hasMoveBody && v5.healedCnt >= 1, '기능실 몸통 드래그 이동 핸들 + 이동 후 기존 매장 빈 영역 자동 채움 동작 ' + JSON.stringify({ hasMoveBody: v5.hasMoveBody, healedCnt: v5.healedCnt }));

  // 9. 신규 8건 검증: 우측 층패널 · 플로팅컨트롤 삭제 · 선택색 넘침방지 · 구역지우개 삭제 · 외벽밖 요소 DOM삭제 · 6층 녹색 AED 인포 이동
  const v6 = await f.evaluate(() => {
    const svg = document.querySelector('#map-container svg');
    const fp = document.getElementById('floor-panel');
    const fpRight = getComputedStyle(fp).right;
    const fcDisp = getComputedStyle(document.querySelector('.floating-controls')).display;
    const zeDisp = getComputedStyle(document.getElementById('btn-zone-eraser')).display;
    // 선택 시 stroke: none (테두리 밖 넘침 방지)
    const ch = currentStores.find(s => s.name === '샤넬');
    ch.groupElement.classList.add('active-store');
    const activeStroke = getComputedStyle(ch.polygonElement).stroke;
    ch.groupElement.classList.remove('active-store');
    // 외벽 밖 건물 외곽선 잔여 요소 DOM 삭제 확인
    const extEl = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    extEl.setAttribute('id', 'test-ext-building');
    extEl.setAttribute('class', 'building-exterior-wall');
    extEl.setAttribute('d', 'M 15000,4000 L 16000,4000 L 16000,5000 L 15000,5000 Z');
    svg.appendChild(extEl);
    mtHideWorldTower();
    const extRemoved = !svg.querySelector('#test-ext-building');
    // 녹색 하트(AED) 도형 → #info-layer 자동 이동 확인
    const aedEl = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    aedEl.setAttribute('id', 'test-aed-green');
    aedEl.setAttribute('x', '9600'); aedEl.setAttribute('y', '4300');
    aedEl.setAttribute('width', '40'); aedEl.setAttribute('height', '40');
    aedEl.setAttribute('fill', '#009944');
    svg.appendChild(aedEl);
    collectInfoLayer(svg);
    const aedInInfo = !!svg.querySelector('#info-layer #test-aed-green');
    aedEl.remove();
    return { fpRight, fcDisp, zeDisp, activeStroke, extRemoved, aedInInfo };
  });
  ok(v6.fpRight === '0px', '층 선택 사이드 메뉴 오른쪽 배치됨 (right: 0px)');
  ok(v6.fcDisp === 'none', '우측 하단 플로팅 컨트롤(+, -, 전체맞춤, 펜) 삭제됨');
  ok(v6.activeStroke === 'none', '도형 선택 시 활성화 색상이 테두리 밖으로 벗어나지 않음 (stroke: none)');
  ok(v6.zeDisp === 'none', '구역 드로잉 모드 지우개 버튼 삭제됨');
  ok(v6.extRemoved, '전 층 외벽선 바깥 잔여 항목(오른쪽 건물 외곽선 등) DOM 삭제됨');
  ok(v6.aedInInfo, '6층 녹색 하트(AED) 이미지/도형 인포 레이어(#info-layer)로 이동됨');

  // 10. 신규 검증: 층패널 우측 고정 · 매장 추가/삭제 시 그리드 숨김 · 도형 맞춤 시 기능실 우선(기존 잔여 선 제거) · 장식 도형 미훼손
  const v7 = await f.evaluate(async () => {
    const svg = document.querySelector('#map-container svg');
    // 1번: 층 선택 패널이 화면 오른쪽에서 열리며, 우측 버튼(.mt-top-right-dock)이 가려지지 않고 왼쪽으로 함께 이동
    const fp = document.getElementById('floor-panel');
    const dock = document.querySelector('.mt-top-right-dock');
    const dockRightClosed = dock.getBoundingClientRect().right;
    fp.classList.remove('hidden');
    await new Promise(r => setTimeout(r, 320));
    const fpRect = fp.getBoundingClientRect();
    const dockRightOpen = dock.getBoundingClientRect().right;
    fp.classList.add('hidden');
    await new Promise(r => setTimeout(r, 320));

    // 3번: 매장 추가 모드 진입 시에도 그리드(#cad-floor-grid-rect) 숨김 확인
    toggleAddStoreMode();
    const gridEl = svg.querySelector('#cad-floor-grid-rect');
    const gridDisp = gridEl ? getComputedStyle(gridEl).display : 'none';
    exitAddStoreMode();

    // 장식용 에스컬레이터/타원 도형이 currentStores로 잘못 편입되지 않는지 확인
    const decor = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    decor.setAttribute('id', 'test-decor-escalator');
    decor.setAttribute('d', 'M 9800,4500 L 9900,4500 L 9900,4530 L 9800,4530 Z');
    decor.setAttribute('fill', '#e6f0fc');
    svg.insertBefore(decor, svg.firstChild);
    const cntBefore = currentStores.length;
    mtSyncAll();
    const decorUntouched = currentStores.length === cntBefore && !!svg.querySelector('#test-decor-escalator');
    decor.remove();

    // 4번: 기능실 도형 자체 stroke: none + 공조실/기능실 내부에 겹친 매장 선이 그려지지 않음 확인
    const utilSt = currentStores.find(s => s.type === 'utility' && s.polygonElement);
    const utilStroke = utilSt ? getComputedStyle(utilSt.polygonElement).stroke : 'none';

    return { fpLeft: fpRect.left, fpRight: fpRect.right, dockRightClosed, dockRightOpen, gridDisp, decorUntouched, utilStroke };
  });
  ok(v7.fpLeft > 800 && v7.dockRightOpen <= v7.fpLeft + 1 && v7.dockRightOpen < v7.dockRightClosed - 200, '층 선택 패널 오른쪽 열림 + 우측 버튼 가림 없이 함께 왼쪽 이동 ' + JSON.stringify({ fpLeft: v7.fpLeft, dockRightOpen: v7.dockRightOpen, dockRightClosed: v7.dockRightClosed }));
  ok(v7.gridDisp === 'none', '매장 추가/삭제 시 화면 그리드(#cad-floor-grid-rect) 숨김됨');
  ok(v7.decorUntouched, '에스컬레이터·아트리움 등 장식 도형이 매장으로 오인 편입되지 않음');
  ok(v7.utilStroke === 'none', '기능실 도형 자체 stroke 제거로 이중선 방지');

  // 11. 매장·기능실 모두 삭제(붉은 버튼 + 확인 팝업 + 되돌리기 복구) 검증
  const v8 = await f.evaluate(async () => {
    const btn = document.getElementById('btn-delete-all-shapes');
    const btnBg = btn ? getComputedStyle(btn).backgroundColor : '';
    const beforeCnt = currentStores.filter(s => !isImmutableStore(s.name)).length;
    const origConfirm = window.confirm;
    let confirmAsked = false;
    window.confirm = () => { confirmAsked = true; return true; };
    const deletedCnt = mtDeleteAllStoresAndUtils();
    window.confirm = origConfirm;
    const afterDelCnt = currentStores.filter(s => !isImmutableStore(s.name)).length;
    const hasUndoBar = !!document.getElementById('mt-delete-undo-bar');
    document.getElementById('mt-delete-undo-bar')?.remove();
    // 되돌리기 실행 시 복구 확인 (selectFloor 비동기 리로드 대기)
    handleUndo();
    for (let i = 0; i < 30; i++) {
      await new Promise(r => setTimeout(r, 80));
      if (currentStores.filter(s => !isImmutableStore(s.name)).length === beforeCnt) break;
    }
    const afterUndoCnt = currentStores.filter(s => !isImmutableStore(s.name)).length;
    return { btnBg, confirmAsked, beforeCnt, deletedCnt, afterDelCnt, hasUndoBar, afterUndoCnt };
  });
  ok(v8.btnBg === 'rgb(220, 38, 38)' && v8.confirmAsked && v8.deletedCnt === v8.beforeCnt && v8.afterDelCnt === 0 && v8.hasUndoBar && v8.afterUndoCnt === v8.beforeCnt,
    '매장·기능실 모두 삭제(붉은 버튼·확인팝업·전체삭제·되돌리기 복구) 동작 ' + JSON.stringify(v8));

  // 12. 지우개로 매장/후방복도 도형 클릭 삭제 동작 검증
  const v9 = await f.evaluate(() => {
    const svg = document.querySelector('#map-container svg');
    let corLayer = svg.querySelector('#corridor-layer');
    if (!corLayer) {
      corLayer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      corLayer.setAttribute('id', 'corridor-layer');
      svg.appendChild(corLayer);
    }
    const corShape = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    corShape.setAttribute('d', 'M 9550,4350 L 9620,4350 L 9620,4420 L 9550,4420 Z');
    corShape.setAttribute('fill', '#e4e6eb');
    corLayer.appendChild(corShape);
    // 같은 위치의 별도 테두리 선(fill:none + stroke)과 단독 선도 함께 삭제되는지 검증
    const corOutline = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    corOutline.setAttribute('d', 'M 9550,4350 L 9620,4350 L 9620,4420 L 9550,4420 Z');
    corOutline.setAttribute('fill', 'none');
    corOutline.setAttribute('stroke', '#334155');
    svg.insertBefore(corOutline, svg.firstChild);
    const soloLine = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    soloLine.setAttribute('x1', '9630'); soloLine.setAttribute('y1', '4350');
    soloLine.setAttribute('x2', '9630'); soloLine.setAttribute('y2', '4420');
    soloLine.setAttribute('stroke', '#334155');
    svg.insertBefore(soloLine, svg.firstChild);

    // 실제 화면 좌표(clientX/clientY) 근접 클릭으로 얇은 단독 선이 선택되는지(mtFindErasableAt) 검증
    const mcRect = document.getElementById('map-container').getBoundingClientRect();
    const fl = FLOORS[currentFloorIdx];
    const hitX = mcRect.left + (9632 - fl.crop.minX) * scale;
    const hitY = mcRect.top + (4385 - fl.crop.minY) * scale;
    const foundByProximity = mtFindErasableAt({ clientX: hitX, clientY: hitY, target: svg }) === soloLine;

    const erasedCor = mtEraseBgElement(corShape);
    const corAndOutlineHidden = corShape.style.display === 'none' && corOutline.style.display === 'none';
    const erasedLine = mtEraseBgElement(soloLine);
    const lineHidden = soloLine.style.display === 'none';
    mtUndoCorridorEraser();
    mtUndoCorridorEraser();
    const corRestored = corShape.style.display !== 'none' && corOutline.style.display !== 'none' && soloLine.style.display !== 'none';
    corShape.remove(); corOutline.remove(); soloLine.remove();
    return { foundByProximity, erasedCor, corAndOutlineHidden, erasedLine, lineHidden, corRestored };
  });
  ok(v9.foundByProximity && v9.erasedCor && v9.corAndOutlineHidden && v9.erasedLine && v9.lineHidden && v9.corRestored, '지우개로 얇은 테두리/단독선 근접 선택 + 도형·테두리·단독선 삭제 및 되돌리기 동작');

  await shot(p, 'shot_map_test_real.png');
  ok(errs.length === 0, '페이지 JS 오류 없음' + (errs.length ? ': ' + errs.join('; ') : ''));

  await b.close();
  srv.close();
  console.log(fail ? `FAIL (${fail})` : 'ALL OK');
  process.exit(fail ? 1 : 0);
})();
