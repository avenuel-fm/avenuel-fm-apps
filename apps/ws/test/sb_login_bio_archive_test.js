// 최종 사용자 기억 · 지문로그인 기본으로 · 1.1GB 초과 백업 소장 모바일 팝업 시험 (결정 556)
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');

let fail = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fail++; };
const FM = path.join(__dirname, '..', '..', '..', 'fm');
const PORT = 8142;

const USERS = {
  S001: { staff_id: 'S001', name: '홍길동', part: '전방파트', role: '소장', pin: '1234' },
  S002: { staff_id: 'S002', name: '김철수', part: '기건파트', role: '직원', pin: '5678' }
};
const BIO_CREDS = { 'S001:dev': 'Y3JlZC1zMDAx' };
let NOTICES = [
  { id: 1, jobId: 'Q-1', phase: 'started', bytesBefore: 1200000000, bytesAfter: 0, movedCount: 0, detail: '', createdAt: '2026-12-19 16:00', prevCompletedAt: '' },
  { id: 2, jobId: 'Q-1', phase: 'completed', bytesBefore: 1200000000, bytesAfter: 120000000, movedCount: 42, detail: '', elapsedSec: 192, createdAt: '2026-12-23 16:02', prevCompletedAt: '2026-12-19 16:02' }
];
const ACKED = [];
let QUOTA_OVER = false, GAS_HITS = 0, MANUAL_HITS = 0, STOP_HITS = 0, TOK_SEQ = 0;

const RPC = {
  ws_login_names() { return { ok: true, items: Object.values(USERS).map(u => ({ id: u.staff_id, name: u.name, part: u.part })) }; },
  ws_login(a) {
    const u = USERS[a.p_staff_id];
    if (!u || a.p_pin !== u.pin) return { ok: false, error: 'PIN이 맞지 않습니다.' };
    return { ok: true, token: u.staff_id + '.' + (Date.now() + 3600e3) + '.' + (++TOK_SEQ), user: { staff_id: u.staff_id, name: u.name, part: u.part, role: u.role } };
  },
  ws_bio_challenge() { return { ok: true, challenge: 'ch_' + (++TOK_SEQ) }; },
  ws_bio_login(a) {
    const u = USERS[a.p_staff_id];
    return { ok: true, token: u.staff_id + '.' + (Date.now() + 3600e3) + '.' + (++TOK_SEQ), user: { staff_id: u.staff_id, name: u.name, part: u.part, role: u.role } };
  },
  ws_bootstrap(a) {
    const sid = String(a.p_token || '').split('.')[0];
    const u = USERS[sid];
    if (!u) throw new Error('LOGIN');
    return { ok: true, user: { staff_id: u.staff_id, name: u.name, part: u.part, role: u.role }, toastSec: 2, needSign: false, docs: { signs: 1 }, fire: { counts: { ok: 1, bad: 0, wait: 0, miss: 0, total: 1 } } };
  },
  ws_menu() { return { ok: true, off: [] }; },
  ws_usage_todo() { return { ok: true, pending: [] }; },
  ws_storage_quota_status() { return { ok: true, bytes: QUOTA_OVER ? 1200000000 : 100000, limit: 943718400, target: 314572800, over: QUOTA_OVER, running: false }; },
  ws_archive_progress_get() {
    return { ok: true, running: true, jobId: 'Q-1', totalCount: 680, doneCount: 142, deletedCount: 140, currentDate: '2026-11-23', bytesBefore: 1701880627, bytesNow: 1200000000, lastError: '', drivePath: '내 드라이브 › 시설팀 통합업무 › 20_업무지원', etaSec: 260 };
  },
  ws_storage_summary() {
    return { ok: true, storageBytes: 1701880627, storageLimit: 1073741824, dbBytes: 96636764, dbLimit: 536870912, mau: 12, mauLimit: 50000, lastBackupAt: '2026-12-19 16:02', updatedAt: '17:20' };
  },
  ws_admin_staff() { return { ok: true, toastSec: 2, staff: Object.values(USERS) }; },
  ws_risk_get() { return { ok: true, rows: [] }; },
  ws_archive_notices_get(a) {
    const sid = String(a.p_token || '').split('.')[0];
    const u = USERS[sid];
    if (!u || u.role !== '소장') return { ok: true, items: [] };
    return { ok: true, items: NOTICES };
  },
  ws_archive_notices_ack(a) {
    (a.p_ids || []).forEach(id => ACKED.push(id));
    NOTICES = NOTICES.filter(n => !(a.p_ids || []).includes(n.id));
    return { ok: true };
  }
};

const FAKE_SB = `window.supabase = { createClient() {
  const post = (u, b) => fetch(u, { method: 'POST', body: JSON.stringify(b) }).then(r => r.json());
  return {
    auth: { async getSession() { return { data: { session: { user: { email: 'team@avenuel-fm.app' } } } }; } },
    async rpc(fn, args) { const r = await post('/rpc/' + fn, args); return r.err ? { data: null, error: { message: r.err } } : { data: r.data, error: null }; },
    storage: { from() { return { async upload(p) { return { error: null }; }, getPublicUrl(p) { return { data: { publicUrl: 'https://fake/' + p } }; } }; } }
  };
} };`;

const srv = http.createServer((req, res) => {
  let body = ''; req.on('data', d => body += d); req.on('end', () => {
    const u = new URL(req.url, 'http://x');
    const j = o => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o)); };
    if (u.pathname === '/gas' && u.searchParams.get('api') === 'archiveQuota') { GAS_HITS++; return j({ ok: true }); }
    if (u.pathname === '/gas' && u.searchParams.get('api') === 'archiveManual') { MANUAL_HITS++; return j({ ok: true, done: true, n: 5 }); }
    if (u.pathname === '/gas' && u.searchParams.get('api') === 'archiveStop') { STOP_HITS++; return j({ ok: true, stopped: true }); }
    if (u.pathname.startsWith('/ws/ws-api.js') || u.pathname.startsWith('/ws/config.js')) {
      // fall through to static file with config.js URL rewrite
    }
    if (u.pathname.startsWith('/rest/v1/rpc/')) {
      const fn = u.pathname.slice('/rest/v1/rpc/'.length);
      const f = RPC[fn] || (() => ({ ok: true }));
      try { return j(f(JSON.parse(body || '{}'))); } catch (e) { return j({ error: e.message }); }
    }
    if (u.pathname.startsWith('/rpc/')) {
      const f = RPC[u.pathname.slice(5)] || (() => ({ ok: true }));
      try { j({ data: f(JSON.parse(body || '{}')) }); } catch (e) { j({ err: e.message }); }
      return;
    }
    const f = path.join(FM, decodeURIComponent(u.pathname));
    if (!f.startsWith(FM) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.statusCode = 404; return res.end(); }
    let txt = fs.readFileSync(f);
    if (u.pathname === '/ws/config.js') {
      txt = txt.toString('utf8').replace(/https:\/\/script\.google\.com\/[^']+/, 'http://localhost:' + PORT + '/gas');
    }
    res.setHeader('content-type', /\.html$/.test(f) ? 'text/html; charset=utf-8' : /\.js$/.test(f) ? 'application/javascript' : /\.css$/.test(f) ? 'text/css' : 'application/octet-stream');
    res.end(txt);
  });
}).listen(PORT);

const MOCK_WEBAUTHN = () => {
  window.PublicKeyCredential = function () {};
  const enc = new TextEncoder();
  window.__bioCalls = 0;
  window.__cancelBio = false;
  Object.defineProperty(navigator, 'credentials', {
    configurable: true,
    value: {
      async create() { return { id: 'cred1', rawId: enc.encode('cred-s001').buffer, response: { getPublicKey: () => enc.encode('pk').buffer } }; },
      async get() {
        window.__bioCalls++;
        if (window.__cancelBio) { const e = new Error('cancelled'); e.name = 'NotAllowedError'; throw e; }
        return { id: 'cred1', rawId: enc.encode('cred-s001').buffer, response: {} };
      }
    }
  });
};

(async () => {
  const b = await chromium.launch();
  try {
    // 1. PC 소장 로그인: 백업 알림 팝업이 뜨지 않아야 함 (모바일 전용)
    const pcCtx = await b.newContext({ viewport: { width: 1280, height: 800 } });
    await pcCtx.route('https://cdn.jsdelivr.net/npm/@supabase/**', r => r.fulfill({ contentType: 'application/javascript', body: FAKE_SB }));
    await pcCtx.route('https://fonts.googleapis.com/**', r => r.fulfill({ contentType: 'text/css', body: '' }));
    const pc = await pcCtx.newPage();
    await pc.goto('http://localhost:' + PORT + '/ws/app.html');
    await pc.locator('#loginStaff').waitFor();
    await pc.selectOption('#loginStaff', 'S001');
    for (const d of '1234') await pc.click('.key:has-text("' + d + '")');
    await pc.locator('.grid6').waitFor();
    await pc.waitForTimeout(300);
    ok(await pc.locator('#arcNoticeModal').count() === 0, '1) PC 소장 화면에서는 백업 팝업 미표시 (모바일 전용)');
    await pcCtx.close();

    // 2. 모바일 일반 직원(S002): 백업 알림 팝업 미표시 + 최종 사용자 기억
    const mobCtx = await b.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    await mobCtx.route('https://cdn.jsdelivr.net/npm/@supabase/**', r => r.fulfill({ contentType: 'application/javascript', body: FAKE_SB }));
    await mobCtx.route('https://fonts.googleapis.com/**', r => r.fulfill({ contentType: 'text/css', body: '' }));
    await mobCtx.route('**/rest/v1/rpc/ws_storage_summary', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify(RPC.ws_storage_summary()) }));
    await mobCtx.addInitScript(MOCK_WEBAUTHN);
    const mob = await mobCtx.newPage();
    mob.on('dialog', d => d.accept());

    await mob.goto('http://localhost:' + PORT + '/ws/app.html');
    await mob.locator('#loginStaff').waitFor();
    await mob.selectOption('#loginStaff', 'S002');
    for (const d of '5678') await mob.tap('.key:has-text("' + d + '")');
    await mob.locator('.grid6').waitFor();
    await mob.waitForTimeout(300);
    ok(await mob.locator('#arcNoticeModal').count() === 0, '2) 일반 직원 모바일에서는 소장 전용 백업 팝업 미표시');

    // 로그아웃 후 최종 사용자(S002) 기억 확인
    await mob.tap('button:has-text("로그아웃")');
    await mob.locator('#loginStaff').waitFor();
    ok(await mob.locator('#loginStaff').inputValue() === 'S002', '3) 로그아웃 후에도 최종 로그인 사용자(김철수) 이름 기억');

    // 소장(S001) 지문 등록 세팅 후 「지문로그인 기본으로」 체크 + 로그인
    await mob.evaluate(() => { localStorage.setItem('ws_bio_map', JSON.stringify({ S001: 'Y3JlZC1zMDAx' })); });
    await mob.selectOption('#loginStaff', 'S001');
    await mob.locator('#chkBioAuto').waitFor();
    await mob.check('#chkBioAuto');
    await mob.tap('#btnBioLogin');
    await mob.locator('.grid6').waitFor();

    // 3. 소장 모바일 로그인 시 백업 시작/완료 팝업 표시 및 확인 처리
    await mob.locator('#arcNoticeModal').waitFor();
    const modalTxt = await mob.locator('#arcNoticeModal').textContent();
    ok(modalTxt.includes('구글 드라이브 백업 시작') && modalTxt.includes('구글 드라이브 백업 완료') && modalTxt.includes('작업내용: 42건 드라이브 백업') && modalTxt.includes('경과시간: 3분 12초') && modalTxt.includes('이전 백업일시: 2026-12-19 16:02'), '4) 소장 모바일 로그인 시 백업 시작·완료 팝업 및 작업내용·경과시간·이전 백업일시 표시');
    await mob.tap('#btnArcNoticeOk');
    await mob.waitForFunction(() => !document.querySelector('#arcNoticeModal'));
    ok(ACKED.length === 2 && NOTICES.length === 0, '5) 소장 팝업 확인 클릭 시 서버 확인 처리 완료');

    // 4. 새로고침(세션 제거 후 앱 재진입) 시 최종 사용자 S001 기억 + 「지문로그인 기본으로」 자동 지문창 실행
    await mob.evaluate(() => { localStorage.removeItem('ws_token'); });
    await mob.reload();
    await mob.locator('.grid6').waitFor();
    ok(await mob.evaluate(() => window.__bioCalls >= 1), '6) 「지문로그인 기본으로」 체크 후 재접속 시 자동으로 지문 로그인 실행');
    await mob.waitForTimeout(200);
    ok(await mob.locator('#arcNoticeModal').count() === 0, '7) 이미 확인한 백업 알림은 재로그인 시 다시 뜨지 않음');

    // 5. 취소해도 무한 반복되지 않는지 확인
    await mob.evaluate(() => { localStorage.removeItem('ws_token'); });
    await mob.addInitScript(() => { window.__cancelBio = true; });
    await mob.reload();
    await mob.locator('#loginStaff').waitFor();
    await mob.waitForTimeout(350);
    const callsAfterCancel = await mob.evaluate(() => window.__bioCalls);
    ok(callsAfterCancel === 1 && await mob.locator('#loginStaff').inputValue() === 'S001', '8) 자동 지문 취소 시 무한 반복 없이 1회만 실행 + 최종 사용자 S001 유지');

    // 6. 사진/PDF 업로드 시 1.1GB 초과하면 ?api=archiveQuota 호출 확인
    QUOTA_OVER = true;
    await mob.evaluate(() => { window.__cancelBio = false; });
    await mob.tap('#btnBioLogin');
    await mob.locator('.grid6').waitFor();
    await mob.evaluate(async () => {
      await WS_API.run('signToday', localStorage.getItem('ws_token'), 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=');
    });
    await mob.waitForTimeout(300);
    ok(GAS_HITS >= 1, '9) 사진·PDF 업로드 시 1.1GB 초과하면 즉시 백업(?api=archiveQuota) 호출');

    // 7. 소장 환경설정 「저장소 백업 · 백업 중단」 + 드라이브 경로 + 예상 남은 시간 + 중단 후 즉시 백업 확인
    await mob.tap('#btnOpenSet');
    await mob.locator('#setBackupCard').waitFor();
    const bkTxt = await mob.locator('#setBackupCard').textContent();
    ok(bkTxt.includes('1.58 / 1.00 GB') && bkTxt.includes('2026-12-19 16:02') && bkTxt.includes('내 드라이브 › 시설팀 통합업무 › 20_업무지원') && bkTxt.includes('목표 300MB') && bkTxt.includes('처리 142건') && bkTxt.includes('약 4분 20초 남음') && await mob.locator('#btnSetBackupStop').isVisible(), '10) 소장 환경설정에 용량·폴더 경로·진행률·예상 남은 시간·백업 중단 버튼 표시');
    await mob.tap('#btnSetBackupStop');
    await mob.locator('#btnSetBackupNow').waitFor();
    ok(STOP_HITS >= 1 && await mob.locator('#backupProgressBox').count() === 0, '10-1) 백업 중단 클릭 시 ?api=archiveStop 호출 및 진행 상자 닫힘');
    await mob.tap('#btnSetBackupNow');
    await mob.waitForTimeout(300);
    ok(MANUAL_HITS >= 1, '11) 소장 즉시 백업 클릭 시 ?api=archiveManual 호출');

    // 8. 일반 직원(S002) 환경설정에는 즉시 백업 버튼 미표시
    await mob.tap('button:has-text("로그아웃")');
    await mob.locator('#loginStaff').waitFor();
    await mob.selectOption('#loginStaff', 'S002');
    for (const d of '5678') await mob.tap('.key:has-text("' + d + '")');
    await mob.locator('#btnOpenSet').waitFor();
    await mob.tap('#btnOpenSet');
    await mob.locator('#btnSetKw').waitFor();
    ok(await mob.locator('#btnSetBackupNow').count() === 0, '12) 일반 직원 환경설정에는 즉시 백업 버튼 미표시');

    // 9. /fm/index.html 하단 Supabase 사용량 요약 확인
    await mob.goto('http://localhost:' + PORT + '/index.html');
    await mob.locator('#sbSummary .sb-box').waitFor();
    const sumTxt = await mob.locator('#sbSummary').textContent();
    const overCount = await mob.locator('#sbSummary .sb-val.over').count();
    const shotDir = 'C:\\Users\\Administrator\\.gemini\\antigravity\\brain\\2cd198a6-e491-40c8-82cb-cf5dd517e933\\scratch';
    if (fs.existsSync(shotDir)) await mob.screenshot({ path: path.join(shotDir, 'shot_fm_summary.png'), fullPage: true });
    ok(sumTxt.includes('Supabase 사용량 요약') && sumTxt.includes('158%') && sumTxt.includes('2026-12-19 16:02') && overCount === 1, '13) /fm/ 메인 화면 하단에 Supabase 사용량 요약 및 초과 강조 표시');

    await mobCtx.close();
  } finally {
    await b.close();
    srv.close();
  }
  console.log(fail ? '\nFAIL ' + fail : '\n최종사용자·지문기본·1.1GB백업 시험 모두 통과');
  process.exit(fail ? 1 : 0);
})();
