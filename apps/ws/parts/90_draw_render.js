/* ── 그리기 ── */
function render() {
  let html;
  if (S.view === 'loading') html = renderLoading();
  else if (S.view === 'retry') html = renderRetry();
  else if (S.view === 'device') html = renderDevice();
  else if (S.view === 'sign' && S.sign) html = renderSign();
  else if (!S.token || S.view === 'login') html = renderLogin();
  else if (S.view === 'pdf' && S.pdf) html = renderPdf();
  else if (S.view === 'docs') html = renderDocs();
  else if (S.view === 'tbm') html = renderTbm();
  else if (S.view === 'nw') html = renderNw();
  else if (S.view === 'log') html = renderLog();
  else if (S.view === 'ahu') html = renderAhu();
  else if (S.view === 'clim') html = renderClim();
  else if (S.view === 'use') html = renderUse();
  else if (S.view === 'rep' && S.rep) html = renderRep();
  else if (S.view === 'kw') html = renderKw();
  else if (S.view === 'uhr') html = renderUhr();   // 전 직원 (결정 218)
  else if (S.view === 'map') html = renderMap();
  else if (S.view === 'maptest') html = renderMapTest();
  else if (S.view === 'spec') html = S.sp ? renderSpec() : renderMain();
  else if (S.view === 'att') html = renderAtt();
  else if (S.view === 'attup') html = renderAttUp();
  else if (S.view === 'inspect') html = renderInspect();
  else if (S.view === 'cad') html = renderCad();
  else if (S.view === 'fire') html = renderFire();
  else if (S.view === 'qr') html = renderQr();
  else if (S.view === 'hyd') html = renderHyd();
  else if (S.view === 'hydfl') html = S.hq ? renderHydFloor() : renderHyd();
  else if (S.view === 'eh') html = renderEh();
  else if (S.view === 'thtrend') html = renderThTrend();
  else if (S.view === 'stfolder') html = renderStFolder();
  else if (S.view === 'nearmiss') html = renderNearMiss();
  else if (S.view === 'rca') html = renderRca();
  else if (S.view === 'eqcard') html = renderEqCard();
  else if (S.view === 'sugwang') html = renderSugwang();
  else if (S.view === 'cs') html = renderCs();
  else if (S.view === 'csck') html = renderCsCk();
  else if (S.view === 'rw') html = renderRw();
  else if (S.view === 'wh') html = renderWh();
  else if (S.view === 'df') html = renderDf();
  else if (S.view === 'meter') html = renderMeter();
  else if (S.view === 'mt') html = renderMt();
  else if (S.view === 'scmp') html = renderScmp();
  else if (S.view === 'status') html = renderStatus();
  else if (S.view === 'floor') html = S.st ? renderFloor() : renderStatus();
  else if (S.view === 'set') html = renderSet();
  else if (S.view === 'risk' && isBoss()) html = renderRisk();
  else html = renderMain();
  if (S.view !== 'map' && S.view !== 'maptest') document.body.classList.remove('mapfull');
  if (PARENT[S.view] && S.token && S.user && S.view !== 'map' && S.view !== 'maptest' && S.view !== 'cad' && S.view !== 'sugwang') {   // 지도·CAD·수광비는 자체 왼쪽 아래 뒤로만. 아래 뒤로 버튼 (위 < 는 뺌, 결정 102). 저장 줄이 있으면 그 줄 맨 왼쪽에 (WS-25)
    const h2 = withBack(html);
    html = h2 !== html ? h2 : html + '<div class="wrap backbar"><button class="btn big" onclick="back()">' + ICON.back + '뒤로</button></div>';
  }
  $('app').innerHTML = html;
  if (['docs', 'inspect', 'fire'].includes(S.view) && typeof mountSubSort === 'function') mountSubSort();
  if (S.view === 'spec' && S.sp && S.sp.boot) spDraw();
  if (S.view === 'qr') { drawQrs(); qrMarkPartial(); }
  if (S.view === 'sign') mountSign();
  if (S.view === 'mt' && S.mt) mtPads();
  if (S.view === 'pdf') pvDraw();
}

(async function start() {
  render();   // 「불러오는 중」 — 저장된 표를 확인하는 동안 PIN 화면을 보이지 않음 (결정 48)
  if (window.WS_API) {   // 메일 기기등록 없이 바로 접속 (기존 세션 정리만 백그라운드 수행)
    WS_API.device().catch(() => null);
    S.dev = null; S.device = null;
    S.view = 'loading';
  }
  if (!tokenAlive(S.token)) {
    store('ws_token', null); S.token = '';
    const t = await SHELL.get();
    if (tokenAlive(t)) { S.token = t; store('ws_token', t); }
  } else SHELL.set(S.token);
  if (!S.token) { S.view = 'login'; render(); return; }
  // 이 기기에 기억한 지난번 메인 화면을 먼저 보여 주고, 서버 확인은 뒤에서 (로딩 개선, 결정 76). 표의 주인이 같을 때만
  let m = null; try { m = JSON.parse(store('ws_main') || 'null'); } catch (e) {}
  if (m && m.user && m.sid === String(S.token).split('.')[0]) { S.user = m.user; S.fire = m.fire; S.docs = m.docs; S.menuOff = m.menuOff || []; S.cached = true; S.view = 'main'; render(); }
  await boot(true);
})();

function wsVerLt(a, b) {
  const pa = String(a || '').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const pb = String(b || '').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    if ((pa[i] || 0) < (pb[i] || 0)) return true;
    if ((pa[i] || 0) > (pb[i] || 0)) return false;
  }
  return false;
}
let wsVerLastChk = 0, wsVerReloading = false;
function wsLocalDay() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
async function wsCheckVersion(force) {
  if (!window.WS_API || !window.WS_VERSION || wsVerReloading) return;
  const now = Date.now();
  if (!force && now - wsVerLastChk < 30000) return;
  wsVerLastChk = now;
  try {
    const res = await fetch('version.json?t=' + now, { cache: 'no-store' });
    if (!res.ok) return;
    const j = await res.json();
    const latest = j && j.version ? String(j.version).trim() : '';
    if (!latest || !wsVerLt(window.WS_VERSION, latest)) return;
    try {
      const prev = JSON.parse(sessionStorage.getItem('ws_ver_reloaded') || 'null');
      if (prev && prev.v === latest && now - prev.at < 30000) return;
      sessionStorage.setItem('ws_ver_reloaded', JSON.stringify({ v: latest, at: now }));
    } catch (e) {}
    wsVerReloading = true;
    toast('새 버전(v' + latest + ')으로 업데이트되었습니다. 2초 후 자동으로 새로고침합니다…');
    setTimeout(() => location.reload(), 2000);
  } catch (e) {}
}
function wsCheckVersionOnLogin() {
  if (!window.WS_API || !window.WS_VERSION) return;
  const today = wsLocalDay();
  let need = false;
  if (store('ws_ver_chk_day') !== today) {
    store('ws_ver_chk_day', today);
    need = true;
  }
  if (typeof isPcIdleTarget === 'function' && isPcIdleTarget() && store('ws_idle_logout') === '1') {
    store('ws_idle_logout', null);
    need = true;
  }
  if (need) wsCheckVersion(true);
}
if (window.WS_API && window.WS_VERSION) {
  setInterval(() => {
    if (typeof isPcIdleTarget === 'function' && !isPcIdleTarget()) wsCheckVersion();
  }, 30 * 60 * 1000);
}
