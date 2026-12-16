// 모바일 지문(WebAuthn) 로그인 시험 (결정 552)
// PC는 PIN만, 모바일은 지문 등록(1회 안내 + 하단/환경설정) · 지문 로그인(첫 로그인 서명 유지) · 해제
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');

let fail = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fail++; };
const FM = path.join(__dirname, '..', '..', '..', 'fm');
const PORT = 8141;

const USERS = {
  S001: { staff_id: 'S001', name: '홍길동', part: '전방파트', role: '소장', pin: '1234' },
  S002: { staff_id: 'S002', name: '김철수', part: '기건파트', role: '직원', pin: '5678' }
};
const BIO_CREDS = {};   // key: staff_id:device -> cred_id
const CHALLENGES = {};  // key: challenge -> { staff_id, device, kind }
let NEED_SIGN = true;
let TOK_SEQ = 0;
const LOGS = [];

const RPC = {
  ws_login_names() {
    return { ok: true, items: Object.values(USERS).map(u => ({ id: u.staff_id, name: u.name, part: u.part })) };
  },
  ws_login(a) {
    const u = USERS[a.p_staff_id];
    if (!u || a.p_pin !== u.pin) return { ok: false, error: 'PIN이 맞지 않습니다.' };
    if (NEED_SIGN && !a.p_sign_url) return { ok: false, needSign: true, name: u.name, part: u.part };
    NEED_SIGN = false;
    return { ok: true, token: u.staff_id + '.' + (Date.now() + 3600e3) + '.' + (++TOK_SEQ), user: { staff_id: u.staff_id, name: u.name, part: u.part, role: u.role } };
  },
  ws_bio_challenge(a) {
    const ch = 'ch_' + (++TOK_SEQ);
    CHALLENGES[ch] = { staff_id: a.p_staff_id, device: a.p_device, kind: a.p_kind };
    return { ok: true, challenge: ch };
  },
  ws_bio_register(a) {
    const c = CHALLENGES[a.p_challenge];
    if (!c || c.kind !== 'reg' || c.device !== a.p_device) return { ok: false, error: '인증 시간이 만료되었습니다.' };
    delete CHALLENGES[a.p_challenge];
    const sid = String(a.p_token || '').split('.')[0];
    BIO_CREDS[sid + ':' + a.p_device] = a.p_cred_id;
    LOGS.push('reg:' + sid);
    return { ok: true };
  },
  ws_bio_remove(a) {
    const sid = String(a.p_token || '').split('.')[0];
    delete BIO_CREDS[sid + ':' + a.p_device];
    LOGS.push('rem:' + sid);
    return { ok: true };
  },
  ws_bio_login(a) {
    const c = CHALLENGES[a.p_challenge];
    const u = USERS[a.p_staff_id];
    if (!c || !u || c.kind !== 'auth' || c.staff_id !== a.p_staff_id || c.device !== a.p_device) return { ok: false, error: '인증 시간이 만료되었습니다.' };
    if (BIO_CREDS[a.p_staff_id + ':' + a.p_device] !== a.p_cred_id) return { ok: false, error: '등록된 지문과 맞지 않습니다.' };
    if (NEED_SIGN && !a.p_sign_url) return { ok: false, needSign: true, name: u.name, part: u.part };
    delete CHALLENGES[a.p_challenge];
    NEED_SIGN = false;
    LOGS.push('bioLogin:' + u.staff_id + (a.p_sign_url ? '+sign' : ''));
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
  ws_admin_staff() { return { ok: true, toastSec: 2, staff: Object.values(USERS) }; },
  ws_risk_get() { return { ok: true, rows: [] }; }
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
    if (u.pathname.startsWith('/rpc/')) {
      const f = RPC[u.pathname.slice(5)] || (() => ({ ok: true }));
      try { j({ data: f(JSON.parse(body || '{}')) }); } catch (e) { j({ err: e.message }); }
      return;
    }
    const f = path.join(FM, decodeURIComponent(u.pathname));
    if (!f.startsWith(FM) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.statusCode = 404; return res.end(); }
    res.setHeader('content-type', /\.html$/.test(f) ? 'text/html; charset=utf-8' : /\.js$/.test(f) ? 'application/javascript' : /\.css$/.test(f) ? 'text/css' : 'application/octet-stream');
    res.end(fs.readFileSync(f));
  });
}).listen(PORT);

const MOCK_WEBAUTHN = () => {
  window.PublicKeyCredential = function () {};
  const enc = new TextEncoder();
  Object.defineProperty(navigator, 'credentials', {
    configurable: true,
    value: {
      async create() {
        const raw = enc.encode('cred-s001-mobile').buffer;
        return { id: 'cred1', rawId: raw, response: { getPublicKey: () => enc.encode('pk-s001').buffer } };
      },
      async get() {
        const raw = enc.encode('cred-s001-mobile').buffer;
        return { id: 'cred1', rawId: raw, response: {} };
      }
    }
  });
};

(async () => {
  const b = await chromium.launch();
  try {
    // 1. PC 환경: 지문 UI가 전혀 보이지 않아야 함
    NEED_SIGN = false;
    const pcCtx = await b.newContext({ viewport: { width: 1280, height: 800 } });
    await pcCtx.route('https://cdn.jsdelivr.net/npm/@supabase/**', r => r.fulfill({ contentType: 'application/javascript', body: FAKE_SB }));
    await pcCtx.route('https://fonts.googleapis.com/**', r => r.fulfill({ contentType: 'text/css', body: '' }));
    await pcCtx.addInitScript(MOCK_WEBAUTHN);
    const pc = await pcCtx.newPage();
    pc.on('dialog', d => d.accept());
    await pc.goto('http://localhost:' + PORT + '/ws/app.html');
    await pc.locator('#loginStaff').waitFor();
    await pc.selectOption('#loginStaff', 'S001');
    await pc.evaluate(() => { localStorage.setItem('ws_bio_map', JSON.stringify({ S001: 'Y3JlZC1zMDAxLW1vYmlsZQ' })); });
    await pc.reload();
    await pc.locator('#loginStaff').waitFor();
    ok(await pc.locator('#btnBioLogin').count() === 0, '1) PC 로그인 화면에는 지문 로그인 버튼 없음');
    await pc.selectOption('#loginStaff', 'S001');
    for (const d of '1234') await pc.click('.key:has-text("' + d + '")');
    await pc.locator('.grid6').waitFor();
    ok(await pc.locator('#bioPromptCard').count() === 0 && await pc.locator('#btnBioFoot').count() === 0, '2) PC 메인 화면에는 지문 등록 안내/버튼 없음');
    await pcCtx.close();

    // 2. 모바일 환경: PIN 로그인 → 1회 등록 안내 → 지문 등록 → 지문 로그인(첫 서명 유지) → 해제
    NEED_SIGN = false;
    const mobCtx = await b.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    await mobCtx.route('https://cdn.jsdelivr.net/npm/@supabase/**', r => r.fulfill({ contentType: 'application/javascript', body: FAKE_SB }));
    await mobCtx.route('https://fonts.googleapis.com/**', r => r.fulfill({ contentType: 'text/css', body: '' }));
    await mobCtx.addInitScript(MOCK_WEBAUTHN);
    const mob = await mobCtx.newPage();
    const errs = [];
    mob.on('pageerror', e => errs.push(e.message));
    mob.on('dialog', d => d.accept());

    await mob.goto('http://localhost:' + PORT + '/ws/app.html');
    await mob.locator('#loginStaff').waitFor();
    ok(await mob.locator('#btnBioLogin').count() === 0, '3) 모바일 미등록 상태에서는 지문 버튼 없음');

    await mob.selectOption('#loginStaff', 'S001');
    for (const d of '1234') await mob.tap('.key:has-text("' + d + '")');
    await mob.locator('.grid6').waitFor();
    ok(await mob.locator('#bioPromptCard').isVisible() && await mob.locator('#btnBioFoot').count() === 0 && await mob.locator('#btnOpenSet').isVisible(), '4) 모바일 PIN 로그인 직후 1회 지문 등록 안내 및 환경설정 버튼 표시 (메인 하단 지문 버튼 없음)');

    await mob.tap('#btnBioPromptReg');
    await mob.waitForFunction(() => !document.querySelector('#bioPromptCard'));
    ok(LOGS.includes('reg:S001'), '5) 지문 등록 완료 후 안내 카드 닫힘');

    // 환경설정에도 지문 로그인 카드 표시 확인
    await mob.tap('button:has-text("환경설정")');
    await mob.locator('#btnSetBioRemove').waitFor();
    ok(await mob.locator('#btnSetBioRemove').isVisible(), '6) 환경설정 안 「지문 로그인」 카드에 지문 해제 버튼 표시');

    // 로그아웃 후 지문 로그인 버튼 및 이름 전환 확인
    await mob.tap('button:has-text("로그아웃")');
    await mob.locator('#btnBioLogin').waitFor();
    const bioStyle = await mob.locator('#btnBioLogin').evaluate(el => getComputedStyle(el).backgroundColor);
    const shotDir = 'C:\\Users\\Administrator\\.gemini\\antigravity\\brain\\2cd198a6-e491-40c8-82cb-cf5dd517e933\\scratch';
    if (fs.existsSync(shotDir)) await mob.screenshot({ path: path.join(shotDir, 'shot_mobile_bio_login.png') });
    ok(await mob.locator('#btnBioLogin').isVisible() && bioStyle !== 'rgb(255, 255, 255)', '7) 등록된 직원은 모바일 로그인 화면에 「지문으로 로그인」 주요 버튼 표시');

    await mob.selectOption('#loginStaff', 'S002');
    ok(await mob.locator('#btnBioLogin').count() === 0, '8) 지문 미등록 직원으로 이름 바꾸면 지문 버튼 숨김');
    await mob.selectOption('#loginStaff', 'S001');
    ok(await mob.locator('#btnBioLogin').isVisible(), '9) 등록된 직원으로 다시 바꾸면 지문 버튼 재표시');

    // 지문 로그인 + 하루 첫 로그인 서명 연계
    NEED_SIGN = true;
    await mob.tap('#btnBioLogin');
    await mob.locator('#spad').waitFor();
    ok(await mob.locator('#spad').isVisible(), '10) 지문 로그인 시에도 하루 첫 로그인 본인 서명 화면으로 이동');
    const box = await mob.locator('#spad canvas.i').boundingBox();
    await mob.mouse.move(box.x + 30, box.y + 40);
    await mob.mouse.down();
    await mob.mouse.move(box.x + 220, box.y + 80, { steps: 10 });
    await mob.mouse.move(box.x + 80, box.y + 130, { steps: 10 });
    await mob.mouse.up();
    await mob.tap('#sGo');
    await mob.locator('.grid6').waitFor();
    ok(LOGS.includes('bioLogin:S001+sign'), '11) 서명 후 지문 로그인 완료 및 메인 진입');

    // 이미 서명된 날 지문 로그인 → 서명 없이 바로 진입
    await mob.tap('button:has-text("로그아웃")');
    await mob.locator('#btnBioLogin').waitFor();
    await mob.tap('#btnBioLogin');
    await mob.locator('.grid6').waitFor();
    ok(LOGS.includes('bioLogin:S001'), '12) 당일 서명 완료 후에는 지문만으로 바로 메인 진입');

    // 지문 해제 (환경설정 안에서)
    await mob.tap('#btnOpenSet');
    await mob.locator('#btnSetBioRemove').waitFor();
    await mob.tap('#btnSetBioRemove');
    await mob.locator('#btnSetBioReg').waitFor();
    await mob.tap('button:has-text("로그아웃")');
    await mob.locator('#loginStaff').waitFor();
    ok(await mob.locator('#btnBioLogin').count() === 0 && LOGS.includes('rem:S001'), '13) 환경설정에서 지문 해제 후 로그인 화면에서 지문 버튼 사라짐');

    // 일반 직원(S002): 환경설정 메뉴 열리고 4개 항목(장비 전력·단가, 저장 대기, 지문 로그인, 기기 등록 풀기)만 표시
    await mob.selectOption('#loginStaff', 'S002');
    for (const d of '5678') await mob.tap('.key:has-text("' + d + '")');
    await mob.locator('#btnOpenSet').waitFor();
    await mob.tap('#btnOpenSet');
    await mob.locator('#btnSetKw').waitFor();
    const setTxt = await mob.locator('.wrap.list').textContent();
    ok(setTxt.includes('장비 전력 · 단가') && setTxt.includes('저장 대기') && setTxt.includes('지문 로그인') && setTxt.includes('기기 등록 풀기') && !setTxt.includes('메인 메뉴') && !setTxt.includes('알림 표시 시간'), '14) 일반 직원 환경설정에 4개 항목만 표시되고 관리자 항목 숨김');
    ok(errs.length === 0, '15) 모바일 지문 로그인·환경설정 흐름 화면 오류 없음 (' + errs.join(', ') + ')');

    await mobCtx.close();
  } finally {
    await b.close();
    srv.close();
  }
  console.log(fail ? '\nFAIL ' + fail : '\n모바일 지문 로그인 시험 모두 통과');
  process.exit(fail ? 1 : 0);
})();
