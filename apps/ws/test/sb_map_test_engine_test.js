// 메인 「지도-테스트」 버튼 및 신규 도형·연결선 엔진 통합 시험
// 실행: node test/sb_map_test_engine_test.js
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
let fail = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fail++; };
const FM = path.join(__dirname, '..', '..', '..', 'fm');
const PORT = 8155;
const exp = Date.now() + 3600e3, TOK = 'S001.' + exp + '.boss';

const RPC = {
  ws_bootstrap() { return { ok: true, user: { staff_id: 'S001', name: '홍길동', part: '전방파트', role: '소장' }, toastSec: 2.6, needSign: false, docs: { signs: 0 }, fire: { counts: { ok: 0, bad: 0, wait: 0, miss: 0, total: 0 } } }; },
  ws_ops_summary() { return { ok: true, day: '2027-01-02', ym: '2027-01', csCount: 0, csBad: 0, handover: { cfg: [], stats: {}, day: {}, night: {}, history: [] }, anomalies: [], anomalyHistory: [], fireRadar: [], monthlyReport: {}, liveBoard: {}, monthClose: { isOpen: true }, repeatTop5: [], calendar: [], dwSchedules: [] }; }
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
  ok(await p.locator('.grid6 .tile:has-text("지도")').count() === 1, '기존 메인 「지도」 버튼 그대로 유지됨');
  await p.click('#btnMapTest');
  await p.frameLocator('iframe.mapframe').locator('#mt-svg').waitFor({ timeout: 15000 });
  await p.waitForTimeout(400);

  const f = p.frames().find(x => /\/map-test\/index\.html(\?.*)?$/.test(x.url()));
  ok(!!f, '「지도-테스트」 버튼으로 독립 테스트 지도(fm/map-test) 열림');

  // 1. 공유 경계선 1줄 중복 제거 확인 (샤넬 340..540 ↔ 에르메스 540..740)
  const shared = await f.evaluate(() => {
    const segs = Array.from(document.querySelectorAll('#mt-shapes-stroke line'));
    const at540 = segs.filter(l => Math.abs(Number(l.getAttribute('x1')) - 540) < 1 && Math.abs(Number(l.getAttribute('x2')) - 540) < 1 && Number(l.getAttribute('y1')) < 300);
    return { total: segs.length, at540: at540.length };
  });
  ok(shared.at540 === 1, '맞닿은 매장(샤넬·에르메스) 경계선이 겹치지 않고 1줄로만 그려짐 ' + JSON.stringify(shared));

  // 2. 외벽 밖 자동 가림 (원본 좌표 유지 + 이름표 안쪽 표시)
  const maskCheck = await f.evaluate(() => {
    const eps = mtState.data.floors['1F'].shapes.find(s => s.id === 'u_1f_eps1');
    const origMinX = Math.min(...eps.points.map(q => q.x));
    const hasClip = !!document.querySelector('#mt-outer-wall-clip polygon');
    const lbl = Array.from(document.querySelectorAll('.mt-shape-label')).find(t => t.textContent === '1F EPS-1');
    return { origMinX, hasClip, lblX: lbl ? Number(lbl.getAttribute('x')) : 0 };
  });
  ok(maskCheck.origMinX === 55 && maskCheck.hasClip && maskCheck.lblX > 100, '외벽 밖 가림: 원본 좌표(x=55) 보존, 클리핑 적용, 이름표 건물 안쪽(x=' + maskCheck.lblX + ')');

  // 3. 마우스 휠 클릭(가운데 버튼, button===1) 드래그 도면 이동 (도형 그리기 모드 중에도 작동)
  const panRes = await f.evaluate(() => {
    mtSetMode('shape');
    const x0 = mtState.panX, y0 = mtState.panY;
    const vp = document.getElementById('mt-viewport');
    vp.dispatchEvent(new MouseEvent('mousedown', { button: 1, clientX: 300, clientY: 300, bubbles: true }));
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 380, clientY: 350, bubbles: true }));
    window.dispatchEvent(new MouseEvent('mouseup', { button: 1, bubbles: true }));
    const dx = mtState.panX - x0, dy = mtState.panY - y0;
    mtSetMode('view');
    return { dx, dy };
  });
  ok(panRes.dx === 80 && panRes.dy === 50, '마우스 휠 클릭 드래그로 도면 이동됨 ' + JSON.stringify(panRes));

  // 4. 겹침 자동 보정: 에르메스(540..740) 안쪽(x=700)까지 찍어 그려도 x=740 벽면에 자동 밀착
  const ovRes = await f.evaluate(() => {
    mtSetMode('shape');
    document.getElementById('sel-shape-kind').value = 'store';
    document.getElementById('inp-shape-name').value = '프라다';
    mtState.drawingPts = [{ x: 700, y: 110 }, { x: 900, y: 110 }, { x: 900, y: 270 }, { x: 700, y: 270 }];
    mtFinishPolygon();
    const pr = mtState.data.floors['1F'].shapes.find(s => s.name === '프라다');
    const minX = pr ? Math.min(...pr.points.map(q => q.x)) : 0;
    const segsAt740 = Array.from(document.querySelectorAll('#mt-shapes-stroke line')).filter(l => Math.abs(Number(l.getAttribute('x1')) - 740) < 1 && Math.abs(Number(l.getAttribute('x2')) - 740) < 1 && Number(l.getAttribute('y1')) < 300).length;
    mtSetMode('view');
    return { minX, segsAt740 };
  });
  ok(ovRes.minX === 740 && ovRes.segsAt740 === 1, '겹침 자동 보정(x=740 밀착) + 공유 경계선 1줄 유지 ' + JSON.stringify(ovRes));

  // 5. 층간 배지(▲ 2F) 클릭 이동 · 레이어 유지 · 미연결 매장 강조
  const flowRes = await f.evaluate(() => {
    const badge = document.querySelector('.mt-inter-badge');
    const badgeTxt = badge ? badge.textContent : '';
    mtToggleMissingHighlight();
    const missCount = document.querySelectorAll('.mt-missing-outline').length;
    if (badge) badge.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const movedFl = mtState.floor;
    const conn2F = document.querySelectorAll('#mt-conn-layer .mt-conn-path').length;
    mtSelectFloor('1F');
    return { badgeTxt, missCount, movedFl, conn2F };
  });
  ok(/▲ 2F/.test(flowRes.badgeTxt) && flowRes.movedFl === '2F' && flowRes.conn2F >= 1, '층간 배지(▲ 2F) 클릭 시 2F 이동 및 점선 경로 표시 ' + JSON.stringify(flowRes));
  ok(flowRes.missCount >= 1, '미연결 매장 자동 강조 표시됨 (' + flowRes.missCount + '곳)');

  // 6. 위층(2F) 복사 시 기존 데이터 덮어쓰기 확인창 표시
  const copyModalOpen = await f.evaluate(() => {
    mtCopyFloor(-1);
    const open = document.getElementById('mt-confirm-modal').classList.contains('open');
    mtCloseConfirmModal();
    return open;
  });
  ok(copyModalOpen, '위층(2F) 복사 시 기존 외벽·기능실 존재 → 덮어쓰기 확인창 표시됨');

  // 7. 최대 연결 6개 제한 확인 (샤넬에 6개까지 채운 뒤 7번째 차단)
  const limRes = await f.evaluate(() => {
    const baseLen = mtState.data.connections.length;
    while (mtState.data.connections.filter(c => c.toFloor === '1F' && c.toId === 's_1f_chanel').length < 6) {
      mtState.data.connections.push({ id: 'c_lim_' + Math.random(), utilType: 'power', specVal: '30', powerKind: '일반', fromFloor: '1F', fromId: 'u_1f_eps1', toFloor: '1F', toId: 's_1f_chanel', relayId: null, segments: {}, blocked: false });
    }
    mtRecalcAll(false);
    mtSetMode('connect');
    const eps = mtState.data.floors['1F'].shapes.find(s => s.id === 'u_1f_eps1');
    const ch = mtState.data.floors['1F'].shapes.find(s => s.id === 's_1f_chanel');
    mtState.connPick = { fromId: eps.id, fromFloor: '1F' };
    const beforeTry = mtState.data.connections.length;
    document.querySelector('.mt-shape-fill[data-id="s_1f_chanel"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const afterTry = mtState.data.connections.length;
    const toast = document.getElementById('mt-toast').textContent;
    mtSetMode('view');
    return { beforeTry, afterTry, toast };
  });
  ok(limRes.afterTry === limRes.beforeTry && /6\/6/.test(limRes.toast), '매장당 최대 6개 제한: 7번째 추가 차단됨 (' + limRes.toast + ')');

  await shot(p, 'shot_map_test_engine.png');
  ok(errs.length === 0, '페이지 JS 오류 없음' + (errs.length ? ': ' + errs.join('; ') : ''));

  await b.close();
  srv.close();
  console.log(fail ? `FAIL (${fail})` : 'ALL OK');
  process.exit(fail ? 1 : 0);
})();
