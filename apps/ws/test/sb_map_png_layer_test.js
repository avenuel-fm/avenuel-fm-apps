// 지도 PNG 사용자 레이어 시험:
//  1) 편집 › PNG 불러오기 → 파일명(확장자 제외)이 레이어명으로 자동 입력
//  2) 사방(8방향) 크기 조절 손잡이 + 이동 + 투명도 조절 후 확인 → 로컬(IndexedDB) 저장
//  3) 층 다시 열어도 로컬 PNG 유지 · 보기 켜기/끄기 · 잠금 · 수정 · 삭제
//  4) 파트장·직원: 업로드 버튼 숨김(로컬만 가능), 레이어 메뉴 + PNG로 로컬 불러오기 가능
//  5) 소장·부소장·관리자: 업로드 버튼 표시 → 서버(lotte_png_*) 공유 저장 → 다른 직원에게 [공유] 표시
// 실행: node test/sb_map_png_layer_test.js
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
let fail = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fail++; };
const FM = path.join(__dirname, '..', '..', '..', 'fm');
const PORT = 8149;
const exp = Date.now() + 3600e3;
const kv = {}, vers = {};
let role = '소장';
const RPC = {
  ws_bootstrap() { return { ok: true, user: { staff_id: 'S001', name: '홍길동', part: '전방파트', role }, toastSec: 2.6, needSign: false, docs: { signs: 0 }, fire: { counts: { ok: 0, bad: 0, wait: 0, miss: 0, total: 0 } } }; },
  ws_map_load() {
    const canEdit = ['소장', '부소장', '파트장', '옵저버'].includes(role);
    const canUploadLayer = ['소장', '부소장', '관리자'].includes(role);
    return { ok: true, role, canEdit, canUploadLayer, isBoss: role === '소장', kv: Object.assign({}, kv), vers: Object.assign({}, vers), bases: {},
      urls: { avenuel: Object.fromEntries(['6F', '5F', '4F', '3F', '2F', '1F', 'B1'].map(f => [f, 'http://localhost:' + PORT + '/floor.svg'])), dept: {}, castle: {} } };
  },
  ws_map_save(a) {
    const isPng = /^lotte_png_/.test(a.p_k || '');
    if (isPng && !['소장', '부소장', '관리자'].includes(role)) return { ok: false, error: '사용자 레이어 업로드는 소장·부소장·관리자만 할 수 있습니다' };
    if (!isPng && !['소장', '부소장', '파트장', '옵저버'].includes(role)) return { ok: false, error: '지도는 소장·부소장·파트장·옵저버만 고칠 수 있습니다' };
    if (a.p_v === null) { delete kv[a.p_k]; vers[a.p_k] = ''; } else { kv[a.p_k] = a.p_v; vers[a.p_k] = 'v' + Date.now(); }
    return { ok: true, ver: vers[a.p_k] };
  },
  ws_map_base() { return { ok: true, sha: 'x' }; }
};
const FAKE = `window.supabase = { createClient() {
  const post = (u, b) => fetch(u, { method: 'POST', body: JSON.stringify(b) }).then(r => r.json());
  return { auth: { async getSession() { return { data: { session: { user: { email: 'team@avenuel-fm.app' } } } }; } },
    async rpc(fn, args) { const r = await post('/rpc/' + fn, args); return { data: r.data, error: null }; },
    storage: { from() { return { getPublicUrl(p) { return { data: { publicUrl: p } }; } }; } } };
} };`;
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="9280 3880 1950 2080" width="1950" height="2080"><g><path id="st1" d="M9500 4100h300v200h-300z" fill="#dfe7f0" ds-x="9650" ds-y="4200" ds-width="300" ds-height="200"/><text x="9650" y="4200"><tspan>쇼메</tspan></text></g></svg>`;
// 1x1 빨간 PNG 바이너리
const SAMPLE_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');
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
  p.on('dialog', d => d.accept());
  await p.goto('http://localhost:' + PORT + '/ws/app.html');
  await p.locator('.grid6').waitFor();
  await p.click('.grid6 .tile:has-text("지도")');
  await p.frameLocator('iframe.mapframe').locator('#map-container svg').waitFor({ timeout: 15000 });
  await p.waitForTimeout(500);
  return [p, p.frames().find(x => /\/map\/index\.html(\?.*)?$/.test(x.url())), p.frameLocator('iframe.mapframe'), c];
}

(async () => {
  const b = await chromium.launch();
  // ── 1) 소장: 편집 › PNG 불러오기 → 8방향 크기 조절 → 투명도 → 로컬 저장 → 업로드(공유) ──
  const [p, f, fl, c1] = await openAs(b, '소장');
  await fl.locator('#btn-edit-menu').click();
  ok(await fl.locator('#menu-item-png').isVisible(), '1) 편집 메뉴에 「PNG 불러오기」 표시');
  await fl.locator('#png-layer-file').setInputFiles({ name: '1F_소방배관도.png', mimeType: 'image/png', buffer: SAMPLE_PNG });
  await p.waitForTimeout(300);

  const edit1 = await f.evaluate(() => ({
    banner: getComputedStyle(document.getElementById('png-guide-banner')).display !== 'none',
    name: document.getElementById('png-name-input').value,
    handles: Array.from(document.querySelectorAll('#png-edit-handles .png-resize-handle')).map(e => e.getAttribute('data-dir')).sort().join(','),
    st: pngEditState ? { x: pngEditState.x, y: pngEditState.y, w: pngEditState.w, h: pngEditState.h, op: pngEditState.opacity } : null
  }));
  ok(edit1.banner && edit1.name === '1F_소방배관도' && edit1.handles === 'e,n,ne,nw,s,se,sw,w', '2) 파일명이 레이어명으로 자동 입력 · 사방 8방향 손잡이 표시 ' + JSON.stringify(edit1));

  // 동쪽(e) 손잡이 끌어 크기 조절 + 투명도 55% (지도 panX·panY는 고정 유지)
  const pan0 = await f.evaluate(() => ({ panX, panY }));
  const eHandle = await f.evaluate(() => { const r = document.querySelector('#png-edit-handles .png-resize-handle[data-dir="e"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  const frBox = await p.locator('iframe.mapframe').boundingBox();
  await p.mouse.move(frBox.x + eHandle.x, frBox.y + eHandle.y);
  await p.mouse.down();
  await p.mouse.move(frBox.x + eHandle.x + 60, frBox.y + eHandle.y, { steps: 4 });
  await p.mouse.up();
  await f.evaluate(() => { document.getElementById('png-opacity-input').value = '55'; onPngOpacityInput('55'); });
  await p.waitForTimeout(150);
  const resized = await f.evaluate(() => ({ w: pngEditState.w, op: pngEditState.opacity, panX, panY }));
  ok(resized.w > edit1.st.w && resized.op === 55 && resized.panX === pan0.panX && resized.panY === pan0.panY, '3) 사방 손잡이로 크기 조절 · 투명도 55% · 지도 고정 유지 ' + JSON.stringify([edit1.st.w, pan0, resized]));
  await shot(p, 'shot_map_png_place.png');

  // 확인 → 로컬 저장 (서버 kv에는 아직 안 올라감)
  await fl.locator('#btn-png-confirm').click();
  await p.waitForTimeout(300);
  const afterLocal = await f.evaluate(() => ({
    imgCount: document.querySelectorAll('#user-png-layer image').length,
    imgOp: document.querySelector('#user-png-layer image')?.getAttribute('opacity'),
    pointerEv: document.getElementById('user-png-layer')?.style.pointerEvents,
    rowText: document.getElementById('user-png-layer-list')?.innerText || '',
    hasUpload: !!document.querySelector('#user-png-layer-list .png-act-btn.is-pri')
  }));
  ok(afterLocal.imgCount === 1 && afterLocal.imgOp === '0.55' && afterLocal.pointerEv === 'none' && /로컬/.test(afterLocal.rowText) && /1F_소방배관도/.test(afterLocal.rowText) && afterLocal.hasUpload && !Object.keys(kv).some(k => k.startsWith('lotte_png_')), '4) 확인 시 로컬 저장 · 매장 위 클릭 통과 · 소장에게 [업로드] 버튼 표시 ' + JSON.stringify(afterLocal));

  // 층 다시 열어도 로컬 PNG 유지 + 레이어 메뉴 캡처
  await f.evaluate(() => selectFloor(currentFloorIdx, true));
  await p.waitForTimeout(400);
  ok(await f.evaluate(() => document.querySelectorAll('#user-png-layer image').length === 1), '5) 층 다시 열어도 로컬 사용자 레이어 유지');

  // 수정 기능 확인
  await fl.locator('#btn-symbol-menu').click();
  await p.waitForTimeout(150);
  await shot(p, 'shot_map_png_menu.png');
  await fl.locator('#user-png-layer-list button:has-text("수정")').click();
  await p.waitForTimeout(200);
  await fl.locator('#png-name-input').fill('1F_소방배관_수정');
  await fl.locator('#btn-png-confirm').click();
  await p.waitForTimeout(250);
  ok(await f.evaluate(() => /1F_소방배관_수정/.test(document.getElementById('user-png-layer-list').innerText)), '6) 사용자 레이어 수정(이름 변경) 정상 저장');

  // 업로드 버튼 클릭 → 서버 공유 저장
  await fl.locator('#btn-symbol-menu').click();
  await fl.locator('#user-png-layer-list button:has-text("업로드")').click();
  await p.waitForTimeout(400);
  const sharedKeys = Object.keys(kv).filter(k => k.startsWith('lotte_png_'));
  const afterUp = await f.evaluate(() => document.getElementById('user-png-layer-list').innerText);
  ok(sharedKeys.length === 2 && /공유/.test(afterUp) && !/로컬/.test(afterUp), '7) 업로드 클릭 시 서버 공유 저장 · 목록에 [공유] 표시 ' + JSON.stringify(sharedKeys));
  ok(!p.errs.length, '8) 소장 화면 오류 없음 ' + p.errs.join('|'));
  await c1.close();

  // ── 2) 파트장: 공유 레이어 보임 · 업로드/공유수정/공유삭제 불가 · 로컬 PNG는 가능 ──
  const [p2, f2, fl2, c2] = await openAs(b, '파트장');
  const pt = await f2.evaluate(() => ({
    imgCount: document.querySelectorAll('#user-png-layer image').length,
    list: document.getElementById('user-png-layer-list').innerText,
    btns: document.querySelectorAll('#user-png-layer-list .png-act-btn').length
  }));
  ok(pt.imgCount === 1 && /공유/.test(pt.list) && /1F_소방배관_수정/.test(pt.list) && pt.btns === 0, '9) 파트장: 공유 레이어 보임 · 공유 수정/삭제 버튼 없음 ' + JSON.stringify(pt));
  await fl2.locator('#png-layer-file').setInputFiles({ name: '개인메모.png', mimeType: 'image/png', buffer: SAMPLE_PNG });
  await p2.waitForTimeout(250);
  await fl2.locator('#btn-png-confirm').click();
  await p2.waitForTimeout(250);
  const ptLoc = await f2.evaluate(() => ({
    hasUpload: !!document.querySelector('#user-png-layer-list .png-act-btn.is-pri'),
    hasEdit: !!document.querySelector('#user-png-layer-list button:not(.is-pri):not(.is-del)'),
    hasDel: !!document.querySelector('#user-png-layer-list .png-act-btn.is-del')
  }));
  ok(!ptLoc.hasUpload && ptLoc.hasEdit && ptLoc.hasDel, '10) 파트장: 로컬 PNG 추가·수정·삭제는 가능 · [업로드] 버튼 없음 ' + JSON.stringify(ptLoc));
  // 로컬 삭제
  await fl2.locator('#btn-symbol-menu').click();
  await fl2.locator('#user-png-layer-list .png-act-btn.is-del').click();
  await p2.waitForTimeout(250);
  ok(await f2.evaluate(() => !/개인메모/.test(document.getElementById('user-png-layer-list').innerText)), '11) 로컬 사용자 레이어 삭제 정상 동작');
  await c2.close();

  // ── 3) 관리자: 공유 레이어 수정·삭제 및 업로드 가능 ──
  const [p3, f3, fl3, c3] = await openAs(b, '관리자');
  const adm = await f3.evaluate(() => ({
    canUp: mapStore.canUploadLayer,
    delBtn: !!document.querySelector('#user-png-layer-list .png-act-btn.is-del')
  }));
  ok(adm.canUp && adm.delBtn, '12) 관리자: 공유 업로드 권한 있음 · 공유 레이어 수정/삭제 가능 ' + JSON.stringify(adm));
  await fl3.locator('#btn-symbol-menu').click();
  await fl3.locator('#user-png-layer-list .png-act-btn.is-del').click();
  await p3.waitForTimeout(300);
  ok(await f3.evaluate(() => document.querySelectorAll('#user-png-layer image').length === 0) && !Object.keys(kv).some(k => k.startsWith('lotte_png_img_')), '13) 관리자: 공유 레이어 삭제 시 서버 이미지도 함께 정리');
  ok(!p3.errs.length, '14) 관리자 화면 오류 없음 ' + p3.errs.join('|'));
  await c3.close();

  await b.close(); srv.close();
  console.log(fail ? `\nPNG 사용자 레이어 시험 실패 ${fail}개` : '\nPNG 사용자 레이어 시험 모두 통과');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); srv.close(); process.exit(1); });
