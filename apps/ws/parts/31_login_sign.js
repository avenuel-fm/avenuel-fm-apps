/* ── 로그인 (이름 선택 + PIN 4자리) ── */
function ensureLoginNames() {
  if (S.loginNames || S.loginNamesBusy) return;
  S.loginNamesBusy = true;
  run('loginNames').then(r => {
    S.loginNamesBusy = false;
    const list = (r && r.ok && Array.isArray(r.items)) ? r.items : [];
    S.loginNames = list;
    const saved = store('ws_last_staff') || '';
    if (!S.loginStaff && saved && list.some(x => x.id === saved)) S.loginStaff = saved;
    if (S.view === 'login' || !S.token) render();
  }).catch(() => { S.loginNamesBusy = false; S.loginNames = []; if (S.view === 'login' || !S.token) render(); });
}
function pickLoginStaff(id) { S.loginStaff = String(id || ''); S.pin = ''; render(); }
function isMobileBioCapable() { return typeof window !== 'undefined' && !isPcIdleTarget() && !!window.WS_API && typeof PublicKeyCredential === 'function' && !!(navigator.credentials && navigator.credentials.create && navigator.credentials.get); }
function bioMap() { try { return JSON.parse(store('ws_bio_map') || '{}') || {}; } catch (e) { return {}; } }
function bioHasLocal(sid) { return !!(sid && bioMap()[sid]); }
function bioSetLocal(sid, cid) { if (!sid || !cid) return; const m = bioMap(); m[sid] = String(cid); store('ws_bio_map', JSON.stringify(m)); }
function bioClearLocal(sid) { if (!sid) return; const m = bioMap(); delete m[sid]; store('ws_bio_map', JSON.stringify(m)); }
function bioAutoGet(sid) { return !!(sid && store('ws_bio_auto_' + sid) === '1'); }
function bioAutoSet(sid, on) { if (sid) store('ws_bio_auto_' + sid, on ? '1' : null); }
function b64uToBuf(s) { const b = atob(String(s || '').replace(/-/g, '+').replace(/_/g, '/')); const a = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a.buffer; }
function bufToB64u(buf) { const a = new Uint8Array(buf); let s = ''; for (let i = 0; i < a.length; i++) s += String.fromCharCode(a[i]); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function renderLogin() {
  ensureLoginNames();
  if (!S.loginStaff) { const saved = store('ws_last_staff') || ''; if (saved) S.loginStaff = saved; }
  const list = Array.isArray(S.loginNames) ? S.loginNames : [];
  const opts = '<option value="">' + (S.loginNamesBusy ? '직원 목록 불러오는 중…' : '이름을 선택하세요') + '</option>' +
    list.map(x => '<option value="' + h(x.id) + '"' + (S.loginStaff === x.id ? ' selected' : '') + '>' + h(x.name) + (x.part ? ' (' + h(x.part) + ')' : '') + '</option>').join('');
  const dots = [0, 1, 2, 3].map(i => '<span class="pin-dot' + (i < S.pin.length ? ' on' : '') + '"></span>').join('');
  const keys = ['1','2','3','4','5','6','7','8','9'].map(n => '<button class="key" onclick="pinKey(\'' + n + '\')">' + n + '</button>').join('');
  const bioReady = isMobileBioCapable() && bioHasLocal(S.loginStaff);
  if (bioReady && bioAutoGet(S.loginStaff) && !S.bioAutoTried && !S.bioAutoSkip && !S.busy) {
    S.bioAutoTried = true;
    setTimeout(() => { if (S.view === 'login' && !S.busy && isMobileBioCapable() && bioHasLocal(S.loginStaff) && bioAutoGet(S.loginStaff)) doBioLogin(); }, 120);
  }
  const bioBox = bioReady
    ? '<button type="button" class="btn pri" id="btnBioLogin" onclick="doBioLogin()" style="width:100%;height:var(--control-h)"' + (S.busy ? ' disabled' : '') + '>' + (S.busy ? '<span class="spin"></span>' : '지문으로 로그인') + '</button>' +
      '<label style="display:flex;align-items:center;gap:var(--sp-2);font-size:var(--size-s);color:var(--ink);cursor:pointer"><input type="checkbox" id="chkBioAuto"' + (bioAutoGet(S.loginStaff) ? ' checked' : '') + ' onchange="bioAutoSet(S.loginStaff,this.checked)"><span>지문로그인 기본으로</span></label>' +
      '<span style="font-size:var(--size-s);color:var(--muted)">또는 아래 숫자판으로 PIN 입력</span>'
    : '';
  const loginKeyStyle = bioReady
    ? 'background:var(--white);border:1px solid var(--blue);color:var(--blue);font-size:var(--size-l);font-weight:600'
    : 'background:var(--blue);border-color:var(--blue);color:var(--white);font-size:var(--size-l);font-weight:600';
  return '<div style="max-width:420px;margin:0 auto;min-height:100vh;display:flex;flex-direction:column;padding:var(--sp-12) var(--sp-6) var(--sp-6);gap:var(--sp-6)">' +
    '<div style="text-align:center;display:flex;flex-direction:column;gap:var(--sp-1)"><small style="color:var(--muted)">잠실점 에비뉴엘 · 시설팀</small><b style="font-size:var(--size-xl)">업무지원</b>' + (window.WS_API ? '<span class="devchip">' + ICON.ok + '등록된 기기</span>' : '<small style="color:var(--muted)">v0.6 · 테스트판</small>') + '</div>' +
    '<div class="card" style="padding:var(--sp-6) var(--sp-4);display:flex;flex-direction:column;align-items:center;gap:var(--sp-3)"><b>' + (bioReady ? '이름 선택 · 로그인' : '이름 선택 · PIN 입력') + '</b><span style="font-size:var(--size-m);color:var(--muted)">' + (bioReady ? '본인 이름을 고른 뒤 지문 또는 PIN 입력' : '본인 이름을 고른 뒤 휴대폰 번호 뒷 4자리') + '</span>' +
    '<select id="loginStaff" aria-label="이름 선택" onchange="pickLoginStaff(this.value)" style="width:100%;height:var(--control-h);padding:0 var(--sp-3);border:1px solid var(--line);border-radius:var(--radius);background:var(--white);color:var(--ink);font-size:var(--size-m)">' + opts + '</select>' +
    '<div style="display:flex;gap:var(--sp-4)" aria-label="' + S.pin.length + '자리 입력됨">' + dots + '</div>' +
    bioBox +
    '<span id="pinMsg" style="font-size:var(--size-s);color:var(--red);min-height:18px" role="alert"></span></div>' +
    '<div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--sp-2);margin-top:auto">' + keys +
    '<button class="key" onclick="pinBack()" aria-label="지우기" style="border:none;background:none">⌫</button>' +
    '<button class="key" onclick="pinKey(\'0\')">0</button>' +
    '<button class="key" onclick="doLogin()" style="' + loginKeyStyle + '">' + (S.busy ? '<span class="spin"></span>' : '로그인') + '</button></div>' +
    '<small style="text-align:center;color:var(--muted);line-height:1.6">하루 첫 로그인 때 본인 서명을 받습니다<br>로그인은 다음 날 오전 6시까지 유지됩니다</small></div>';
}
function pinKey(n) { if (S.pin.length < 4) { S.pin += n; render(); if (S.pin.length === 4) doLogin(); } }
function pinBack() { S.pin = S.pin.slice(0, -1); render(); }
async function doLogin() {
  if (S.busy || S.pin.length !== 4) return;
  if (!S.loginStaff) { S.pin = ''; render(); if ($('pinMsg')) $('pinMsg').textContent = '이름을 먼저 골라 주세요.'; return; }
  S.busy = true; render();
  try {
    const r = await run('login', S.pin, deviceId(), null, S.loginStaff);
    S.busy = false;
    if (r.needSign) { S.sign = { mode: 'pin', pin: S.pin, staffId: S.loginStaff, name: r.name, part: r.part, busy: false, msg: '' }; S.pin = ''; S.view = 'sign'; render(); return; }
    if (!r.ok) { S.pin = ''; render(); $('pinMsg').textContent = r.error; return; }
    loggedIn(r, 'pin');
    await boot();
  } catch (e) { S.busy = false; S.pin = ''; render(); $('pinMsg').textContent = '연결 오류: ' + (e.message || e); }
}
async function doBioLogin() {
  if (S.busy || !isMobileBioCapable()) return;
  const sid = S.loginStaff, credId = bioMap()[sid];
  if (!sid || !credId) { if ($('pinMsg')) $('pinMsg').textContent = '이 기기에 등록된 지문이 없습니다. PIN으로 로그인해 주세요.'; return; }
  S.busy = true; render();
  try {
    const ch = await run('bioChallenge', sid, deviceId(), 'auth');
    if (!ch || !ch.ok) { S.busy = false; render(); if ($('pinMsg')) $('pinMsg').textContent = (ch && ch.error) || '지문 인증을 시작할 수 없습니다.'; return; }
    const assertion = await navigator.credentials.get({
      publicKey: {
        challenge: b64uToBuf(ch.challenge),
        allowCredentials: [{ type: 'public-key', id: b64uToBuf(credId), transports: ['internal'] }],
        userVerification: 'required',
        timeout: 60000
      }
    });
    if (!assertion || !assertion.rawId) throw new Error('지문 확인이 취소되었습니다.');
    const gotId = bufToB64u(assertion.rawId);
    const r = await run('bioLogin', sid, deviceId(), gotId, ch.challenge, null);
    S.busy = false;
    if (r && r.needSign) { S.sign = { mode: 'bio', credId: gotId, challenge: ch.challenge, staffId: sid, name: r.name, part: r.part, busy: false, msg: '' }; S.view = 'sign'; render(); return; }
    if (!r || !r.ok) { render(); if ($('pinMsg')) $('pinMsg').textContent = (r && r.error) || '지문 로그인에 실패했습니다. PIN으로 로그인해 주세요.'; return; }
    loggedIn(r, 'bio');
    await boot();
  } catch (e) {
    S.busy = false; render();
    const msg = (e && e.name === 'NotAllowedError') ? '지문 인증이 취소되었습니다. 다시 누르거나 PIN을 입력해 주세요.' : ('지문 오류: ' + (e && e.message ? e.message : e));
    if ($('pinMsg')) $('pinMsg').textContent = msg;
  }
}
async function bioRegisterNow() {
  if (!isMobileBioCapable() || !S.token || !S.user) return toast('모바일 기기에서만 지문을 등록할 수 있습니다.');
  const sid = S.user.staff_id;
  try {
    const ch = await run('bioChallenge', sid, deviceId(), 'reg');
    if (!ch || !ch.ok) return toast((ch && ch.error) || '지문 등록을 시작하지 못했습니다.');
    const uid = new TextEncoder().encode(sid);
    const cred = await navigator.credentials.create({
      publicKey: {
        challenge: b64uToBuf(ch.challenge),
        rp: { name: '에비뉴엘 업무지원' },
        user: { id: uid, name: sid, displayName: S.user.name || sid },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
        timeout: 60000
      }
    });
    if (!cred || !cred.rawId) return toast('지문 등록이 취소되었습니다.');
    const credId = bufToB64u(cred.rawId);
    const pk = (cred.response && typeof cred.response.getPublicKey === 'function' && cred.response.getPublicKey()) ? bufToB64u(cred.response.getPublicKey()) : '';
    const r = await run('bioRegister', S.token, deviceId(), credId, pk, ch.challenge, navigator.userAgent.slice(0, 60));
    if (!r || !r.ok) return toast((r && r.error) || '지문 등록을 저장하지 못했습니다.');
    bioSetLocal(sid, credId);
    S.bioPrompt = false;
    store('ws_bio_dismiss_' + sid, null);
    render();
    toast('이 휴대폰의 지문 로그인이 등록되었습니다.');
  } catch (e) {
    if (e && e.name === 'NotAllowedError') return toast('지문 등록이 취소되었습니다.');
    toast('지문 등록 오류: ' + (e && e.message ? e.message : e));
  }
}
async function bioRemoveNow() {
  if (!S.token || !S.user) return;
  if (!confirm('이 휴대폰에 등록된 지문 로그인을 해제할까요?')) return;
  try {
    const r = await run('bioRemove', S.token, deviceId());
    if (!r || !r.ok) return toast((r && r.error) || '해제하지 못했습니다.');
    bioClearLocal(S.user.staff_id);
    render();
    toast('이 휴대폰의 지문 로그인을 해제했습니다.');
  } catch (e) { toast('해제 오류: ' + (e && e.message ? e.message : e)); }
}
function bioDismissPrompt() {
  if (S.user && S.user.staff_id) store('ws_bio_dismiss_' + S.user.staff_id, '1');
  S.bioPrompt = false;
  render();
}
/** QR 화면(eq.html)에서 「앱에 로그인하기」로 왔으면 로그인 뒤 그 QR 화면으로 돌려보냄 (같은 사이트 eq.html?eq=고유번호 만) */
function afterLogin() {
  let a = '';
  try { a = sessionStorage.getItem('ws_after') || ''; sessionStorage.removeItem('ws_after'); } catch (e) {}
  try { const u = new URL(a, location.href); if (u.origin === location.origin && /\/eq\.html$/.test(u.pathname) && /^[2-9a-km-np-z]{12}$/.test(u.searchParams.get('eq') || '')) { location.href = u.href; return true; } } catch (e) {}
  return false;
}
function loggedIn(r, via) { S.token = r.token; store('ws_token', r.token); SHELL.set(r.token); S.user = r.user; S.bioAutoSkip = false; S.bioAutoTried = false; if (r.user && r.user.staff_id) { S.loginStaff = r.user.staff_id; store('ws_last_staff', r.user.staff_id); S.bioPrompt = (via !== 'bio') && isMobileBioCapable() && !bioHasLocal(r.user.staff_id) && !store('ws_bio_dismiss_' + r.user.staff_id); } S.pin = ''; S.sign = null; idleStart(); if (typeof wsCheckVersionOnLogin === 'function') wsCheckVersionOnLogin(); }
const OFFMSG = '이 기기에 저장했습니다. 신호가 잡히면 자동으로 보냅니다';   // 서버에 들어가기 전에는 「저장되었습니다」라고 하지 않음 (결정 222)
function logoutAsk() { if (window.WS_OFFLINE && WS_OFFLINE.count() && !confirm('아직 전송되지 않은 저장 대기 ' + WS_OFFLINE.count() + '건이 있습니다. 로그아웃해도 이 기기에 남아 있다가, 본인이 다시 로그인하면 보냅니다. 로그아웃할까요?')) return; logout(); }
if (window.WS_OFFLINE) { WS_OFFLINE.tokenFn = () => S.token; WS_OFFLINE.onSent = n => toast('저장 대기 ' + n + '건을 전송했습니다'); }
function logout(expired) { idleStop(); arcStop(); if (expired === 'idle') store('ws_idle_logout', '1'); const last = store('ws_last_staff') || (S.user && S.user.staff_id) || S.loginStaff || ''; if (last) store('ws_last_staff', last); S.loginStaff = last; S.bioAutoSkip = expired === undefined; S.bioAutoTried = false; store('ws_token', null); store('ws_main', null); SHELL.set(''); bootSeq++; S.token = ''; S.user = null; S.sign = null; S.pin = ''; S.view = 'login'; histReset(); render(); if (expired === 'idle') { const m = '10분간 입력이 없어 자동 로그아웃되었습니다.'; if ($('pinMsg')) $('pinMsg').textContent = m; toast(m); } else if (expired === true) toast('다시 로그인해 주세요.'); }

/* ── PC 10분 무입력 자동 로그아웃 (결정 482) — 마우스 PC 화면에서만 동작, 휴대폰·태블릿은 미적용 ── */
const IDLE_DEFAULT_MS = 10 * 60 * 1000;
let idleAt = 0, idleTick = null, idleLastTouch = 0;
function isPcIdleTarget() { return typeof window !== 'undefined' && !/Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '') && window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches && window.innerWidth >= 769; }
function idleLimitMs() { return (typeof window !== 'undefined' && Number(window.__WS_IDLE_MS) > 0) ? Number(window.__WS_IDLE_MS) : IDLE_DEFAULT_MS; }
function idleFmt(ms) { const s = Math.ceil(Math.max(0, ms) / 1000); return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); }
function idleText() { return idleAt ? idleFmt(idleAt - Date.now()) : idleFmt(idleLimitMs()); }
function idleDraw() { const el = $('idleTime'); if (el) el.textContent = idleText(); }
function idleReset() { if (!isPcIdleTarget() || !S.token || !S.user) return; idleAt = Date.now() + idleLimitMs(); idleDraw(); }
function idleTouch(force) { if (!idleAt) return; const now = Date.now(); if (!force && now - idleLastTouch < 500) return; idleLastTouch = now; idleReset(); }
function idleCheck() { if (!S.token || !S.user || !isPcIdleTarget()) { idleStop(); return; } const rem = idleAt - Date.now(); if (rem <= 0) { idleStop(); logout('idle'); return; } idleDraw(); }
function idleStart() { if (!isPcIdleTarget() || !S.token || !S.user) { idleStop(); return; } idleReset(); if (!idleTick) idleTick = setInterval(idleCheck, 1000); }
function idleStop() { if (idleTick) { clearInterval(idleTick); idleTick = null; } idleAt = 0; }
function idleWatchFrame(f) { try { const w = f && f.contentWindow; if (!w || w.__wsIdleHooked) return; w.__wsIdleHooked = true; ['pointerdown', 'keydown', 'wheel'].forEach(ev => w.addEventListener(ev, () => idleTouch(true), { passive: true, capture: true })); w.addEventListener('pointermove', () => idleTouch(false), { passive: true, capture: true }); } catch (e) {} }
if (typeof window !== 'undefined') {
  ['pointerdown', 'keydown', 'wheel', 'scroll', 'touchstart'].forEach(ev => window.addEventListener(ev, () => idleTouch(true), { passive: true, capture: true }));
  window.addEventListener('pointermove', () => idleTouch(false), { passive: true, capture: true });
  window.addEventListener('message', e => { if (e && e.data && e.data.type === 'ws-activity') idleTouch(false); });
}

/* ── 근무일 첫 서명 (결정 56·60) — 서명하지 않으면 로그인되지 않음 ── */
function renderSign() {
  const g = S.sign;
  return '<div style="max-width:560px;margin:0 auto;min-height:100vh;display:flex;flex-direction:column;padding:var(--sp-8) var(--sp-4) var(--sp-6);gap:var(--sp-4)">' +
    '<div style="display:flex;flex-direction:column;gap:var(--sp-1)"><small style="color:var(--muted)">오늘 첫 로그인 · 본인 확인</small><b style="font-size:var(--size-xl)">' + h(g.name) + ' 님, 서명해 주세요</b>' +
    '<span style="font-size:var(--size-m);color:var(--sub);line-height:1.6">이 서명은 오늘 TBM 서명란에 로그인한 순서대로 들어갑니다. 오늘(오전 6시 ~ 다음 날 6시)은 다시 묻지 않습니다.</span></div>' +
    '<div class="spad keep-color" id="spad"><canvas class="g"></canvas><canvas class="i" aria-label="서명 칸"></canvas></div>' +
    '<div style="display:flex;gap:var(--sp-2);align-items:center"><button class="btn" id="sClr" onclick="SPAD.clear()" disabled>지우기</button><span id="sMsg" role="alert" style="flex:1;font-size:var(--size-s);color:var(--red)">' + h(g.msg) + '</span></div>' +
    '<div style="display:flex;flex-direction:column;gap:var(--sp-2);margin-top:auto">' +
    '<button class="btn pri big" id="sGo" onclick="doSign()" disabled>' + (g.busy ? '<span class="spin"></span>' : '서명하고 로그인') + '</button>' +
    ((g.mode === 'pin' || g.mode === 'bio') ? '<button class="btn" onclick="S.sign=null;S.view=\'login\';render()">' + (g.mode === 'bio' ? '로그인 화면으로' : 'PIN 다시 입력') + '</button>' : '<button class="btn" onclick="logout()">다른 사람으로 로그인</button>') +
    '</div></div>';
}
let SPAD = null;
function mountSign() {
  const box = $('spad'); if (!box) return;
  SPAD = makeSignPad(box, S.sign.name, has => { S.sign.msg = ''; $('sMsg').textContent = ''; $('sGo').disabled = !has || S.sign.busy; $('sClr').disabled = !SPAD || SPAD.empty(); });
}
function makeSignPad(box, ghostText, onChange, noResize) {   // noResize: 화면을 다시 그릴 때마다 만드는 칸(계량기)은 창 크기 듣기를 쌓지 않음
  box.classList.add('keep-color');
  const g = box.querySelector('canvas.g'), ink = box.querySelector('canvas.i');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  let len = 0, drawing = false, last = null;
  function size() { [g, ink].forEach(c => { c.width = Math.round(box.clientWidth * dpr); c.height = Math.round(box.clientHeight * dpr); }); ghost(); }
  function ghost() {   // 이름을 연회색 굵은 글자로 깔아 둠 (결정 46)
    const c = g.getContext('2d'); c.clearRect(0, 0, g.width, g.height);
    let fs = 64 * dpr; c.font = '800 ' + fs + 'px "Noto Sans KR", sans-serif';
    while (c.measureText(ghostText).width > g.width * 0.8 && fs > 18) { fs -= 2; c.font = '800 ' + fs + 'px "Noto Sans KR", sans-serif'; }
    c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = '#C5CCD6'; c.fillText(ghostText, g.width / 2, g.height / 2);
  }
  function pos(e) { const r = ink.getBoundingClientRect(); return { x: (e.clientX - r.left) * ink.width / r.width, y: (e.clientY - r.top) * ink.height / r.height }; }
  function dot(p) { const c = ink.getContext('2d'); c.fillStyle = '#18202B'; c.beginPath(); c.arc(p.x, p.y, 1.8 * dpr, 0, Math.PI * 2); c.fill(); }
  function mark() { box.classList.toggle('inked', len > 0); onChange(len > 0); }
  ink.addEventListener('pointerdown', e => { e.preventDefault(); ink.setPointerCapture(e.pointerId); drawing = true; last = pos(e); dot(last); len += 1; mark(); });
  ink.addEventListener('pointermove', e => {
    if (!drawing) return;
    const p = pos(e), c = ink.getContext('2d');
    c.lineWidth = 3.6 * dpr; c.lineCap = 'round'; c.lineJoin = 'round'; c.strokeStyle = '#18202B';
    c.beginPath(); c.moveTo(last.x, last.y); c.lineTo(p.x, p.y); c.stroke();
    len += Math.hypot(p.x - last.x, p.y - last.y); last = p; mark();
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(t => ink.addEventListener(t, () => { drawing = false; }));
  if (!noResize) window.addEventListener('resize', () => { if (len === 0 && box.isConnected) size(); });
  size();
  return {
    empty: () => len === 0,
    has: () => len > 120 * dpr,   // 너무 짧게 그은 서명은 받지 않음 (개선 A)
    clear: () => { ink.getContext('2d').clearRect(0, 0, ink.width, ink.height); len = 0; ghost(); mark(); },
    // 가로 600px 흑백 PNG — 바탕은 투명, 검은 글씨만 남김 (결정 60, 11-19 바탕 없앰)
    png: () => {
      const W = 600, H = Math.round(600 * ink.height / ink.width);
      const out = document.createElement('canvas'); out.width = W; out.height = H;
      const c = out.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, W, H); c.drawImage(ink, 0, 0, W, H);
      const im = c.getImageData(0, 0, W, H), d = im.data;
      for (let i = 0; i < d.length; i += 4) { const v = (d[i] + d[i + 1] + d[i + 2]) / 3 < 170 ? 0 : 255; d[i] = d[i + 1] = d[i + 2] = 0; d[i + 3] = v ? 0 : 255; }
      c.putImageData(im, 0, 0);
      return out.toDataURL('image/png');
    }
  };
}
async function doSign() {
  const g = S.sign;
  if (!g || g.busy || !SPAD) return;
  if (!SPAD.has()) { $('sMsg').textContent = '서명이 너무 짧습니다. 이름을 따라 크게 써 주세요.'; return; }
  const png = SPAD.png();
  g.busy = true; $('sGo').disabled = true; $('sGo').innerHTML = '<span class="spin"></span>';
  try {
    const r = g.mode === 'pin' ? await run('login', g.pin, deviceId(), png, g.staffId)
      : g.mode === 'bio' ? await run('bioLogin', g.staffId, deviceId(), g.credId, g.challenge, png)
      : await run('signToday', S.token, png);
    g.busy = false;
    if (!r.ok) { $('sMsg').textContent = r.error || '저장하지 못했습니다'; $('sGo').disabled = false; $('sGo').textContent = '서명하고 로그인'; if (r.needSign === undefined && (g.mode === 'pin' || g.mode === 'bio') && /PIN|잠|5번|지문|만료/.test(r.error || '')) { S.sign = null; S.view = 'login'; render(); $('pinMsg').textContent = r.error; } return; }
    if (g.mode === 'pin' || g.mode === 'bio') loggedIn(r, g.mode); else S.sign = null;
    S.view = 'loading'; render();
    await boot(true);
  } catch (e) {
    g.busy = false; $('sGo').disabled = false; $('sGo').textContent = '서명하고 로그인';
    if (String(e && e.message).indexOf('LOGIN') !== -1) { logout(true); return; }
    $('sMsg').textContent = '연결 오류: ' + (e.message || e) + ' — 다시 눌러 주세요';
  }
}
/* 로그인 확인. 늦게 끝난 확인(앞선 boot)은 무시하고, 이미 다른 화면이면 메인으로 보내지 않음 (결정 48) */
let bootSeq = 0;
async function boot(fromStart) {
  const my = ++bootSeq;
  let r;
  try { r = await run('bootstrap', S.token); }
  catch (e) {
    if (my !== bootSeq) return;
    if (String(e && e.message).indexOf('LOGIN') !== -1) { logout(fromStart !== true); return; }
    if (fromStart && S.view === 'main' && S.cached) { toast('서버에 연결하지 못했습니다. 지난번 화면입니다.'); return; }
    if (fromStart) { S.view = 'retry'; render(); return; }   // 연결 오류는 로그아웃하지 않음
    toast('서버 오류: ' + (e && e.message ? e.message : e)); throw e;
  }
  if (my !== bootSeq) return;
  const wasCached = S.cached && S.view === 'main';
  S.user = r.user; S.fire = r.fire; S.docs = r.docs || null; S.menuOff = r.menuOff || []; S.acTodo = r.acTodo || null; S.cached = false; S.fireAt = Date.now();
  S.ver = r.app && r.app.version; store('ws_ver', S.ver || null);
  if (r.toastSec) store('ws_toast_sec', String(r.toastSec));
  if (wasCached && !r.needSign) toast('최신 내용으로 불러왔습니다');
  if (!r.needSign) setTimeout(prefetch, 0);   // 메인이 뜬 뒤 TBM·명일 작업을 뒤에서 미리 받음
  if (!r.needSign) store('ws_main', JSON.stringify({ sid: r.user.staff_id, user: r.user, fire: r.fire, docs: r.docs, menuOff: S.menuOff }));   // 다음 접속 때 먼저 보여 줄 메인 화면
  if (r.needSign) { S.sign = { mode: 'token', name: r.user.name, part: r.user.part, busy: false, msg: '' }; S.view = 'sign'; render(); return; }   // 표는 있는데 오늘 서명이 없음
  if (typeof wsCheckVersionOnLogin === 'function') wsCheckVersionOnLogin();
  if (afterLogin()) return;
  idleStart();
  arcStart();
  if (window.WS_API && typeof loadOpsSummary === 'function') loadOpsSummary();
  if (['login', 'loading', 'retry', 'sign'].indexOf(S.view) !== -1) {
    if (typeof mtResumePos === 'function' && mtResumePos()) return;
    go('main');
  }
  else if (S.view === 'main') render();   // 먼저 보여 준 지난번 화면을 새 숫자로
}
let arcTimer = null, arcBusy = false, arcShownIds = '';
function arcStop() { if (arcTimer) { clearInterval(arcTimer); arcTimer = null; } arcShownIds = ''; }
function arcStart() {
  if (!window.WS_API || !S.token || !S.user || S.user.role !== '소장' || isPcIdleTarget()) { arcStop(); return; }
  checkArchiveNotices();
  if (!arcTimer) arcTimer = setInterval(checkArchiveNotices, 30000);
}
function fmtGb(b) { const n = Number(b) || 0; return n >= 1073741824 ? (n / 1073741824).toFixed(2) + 'GB' : Math.round(n / 1048576) + 'MB'; }
function fmtElapsed(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  if (s < 60) return s + '초';
  const m = Math.floor(s / 60), r = s % 60;
  if (m < 60) return m + '분' + (r ? ' ' + r + '초' : '');
  const hr = Math.floor(m / 60), rm = m % 60;
  return hr + '시간' + (rm ? ' ' + rm + '분' : '');
}
async function checkArchiveNotices() {
  if (arcBusy || !window.WS_API || !S.token || !S.user || S.user.role !== '소장' || isPcIdleTarget()) return;
  arcBusy = true;
  try {
    const r = await run('archiveNoticesGet', S.token);
    if (!r || !r.ok || !Array.isArray(r.items) || !r.items.length) return;
    const ids = r.items.map(x => x.id);
    const key = ids.join(',');
    if (key === arcShownIds && $('arcNoticeModal')) return;
    arcShownIds = key;
    const rows = r.items.map(x => {
      const ttl = x.phase === 'started' ? '구글 드라이브 백업 시작' : x.phase === 'completed' ? '구글 드라이브 백업 완료' : '구글 드라이브 백업 확인';
      const msg = x.phase === 'started'
        ? '전체 저장소 용량(' + fmtGb(x.bytesBefore) + ')이 80%를 넘어 최근 300MB만 남기고 오래된 순 백업·삭제를 시작했습니다.' + (x.detail ? ' (' + x.detail + ')' : '')
        : '작업내용: ' + x.movedCount + '건 드라이브 백업 · 남은 용량 ' + fmtGb(x.bytesAfter) + (x.detail ? ' (' + x.detail + ')' : '');
      const prevTxt = x.phase === 'completed'
        ? (x.elapsedSec ? ' · 경과시간: ' + fmtElapsed(x.elapsedSec) : '') + ' · 이전 백업일시: ' + (x.prevCompletedAt || '없음 (첫 백업)')
        : '';
      return '<div style="padding:var(--sp-2) 0;border-bottom:1px solid var(--line)"><b style="font-size:var(--size-m);color:var(--ink)">' + h(ttl) + '</b><div style="font-size:var(--size-s);color:var(--sub);margin-top:2px">' + h(msg) + '</div>' + (x.createdAt || prevTxt ? '<small style="color:var(--muted)">' + h((x.createdAt || '') + prevTxt) + '</small>' : '') + '</div>';
    }).join('');
    dialog('<div id="arcNoticeModal"><h3 style="margin:0 0 var(--sp-2);font-size:var(--size-l)">저장소 자동 백업 알림</h3>' + rows +
      '<div style="display:flex;justify-content:flex-end;margin-top:var(--sp-4)"><button type="button" class="btn pri" id="btnArcNoticeOk" onclick="ackArchiveNotices([' + ids.join(',') + '])">확인</button></div></div>');
  } catch (e) {} finally { arcBusy = false; }
}
async function ackArchiveNotices(ids) {
  closeDialog();
  arcShownIds = '';
  try { await run('archiveNoticesAck', S.token, ids); } catch (e) {}
}
function renderLoading() {
  return '<div class="wrap" style="min-height:70vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:var(--sp-3)"><span class="spin" style="color:var(--blue);width:32px;height:32px"></span><span style="color:var(--sub)">불러오는 중…</span></div>';
}
function renderRetry() {
  return '<div class="wrap" style="min-height:70vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:var(--sp-3);text-align:center"><b style="font-size:var(--size-l)">서버에 연결하지 못했습니다</b><span style="color:var(--sub);line-height:1.6">신호를 확인하고 다시 시도해 주세요.<br>로그인은 그대로 유지됩니다.</span><button class="btn pri big" onclick="S.view=\'loading\';render();boot(true)">다시 시도</button><button class="btn" onclick="logout()">다른 사람으로 로그인</button></div>';
}

