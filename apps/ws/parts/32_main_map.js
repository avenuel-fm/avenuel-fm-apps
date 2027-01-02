/* ── 메인 ── */
function renderMain() {
  const u = S.user;
  const today = new Date().toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' });
  const c = S.fire ? S.fire.counts : null;
  const soon = (b = '작업중', sm = '준비 중', ico = ICON.soon) => '<button class="tile soon" disabled><span class="ico">' + ico + '</span><span class="ttx"><b>' + b + '</b><small>' + sm + '</small></span></button>';
  const isOff = k => typeof menuRawOff === 'function' && menuRawOff(k);
  // 노출현황에서 끈 칸: 소장 포함 모든 인원의 메인 화면에서 숨김 (소장은 점선으로 구분 표시)
  const t = (key, label, sub, ico) => menuOff(key) ? '' : '<button class="tile' + (isOff(key) ? ' menu-off' : '') + '" onclick="tile(\'' + key + '\')"><span class="ico">' + ico + '</span><span class="ttx"><b>' + label + '</b><small>' + sub + '</small></span></button>';
  const bioCard = (typeof isMobileBioCapable === 'function' && isMobileBioCapable() && S.bioPrompt && u && !bioHasLocal(u.staff_id))
    ? '<div class="card strow" id="bioPromptCard" style="border:1px solid var(--blue)"><span class="fname"><b>이 휴대폰에 지문 로그인 등록</b><small>다음부터 PIN 대신 지문으로 바로 로그인할 수 있습니다.</small></span>' +
      '<button type="button" class="btn sm pri" id="btnBioPromptReg" onclick="bioRegisterNow()">지문 등록</button>' +
      '<button type="button" class="btn sm" id="btnBioPromptLater" onclick="bioDismissPrompt()">나중에</button></div>'
    : '';
  const csN = S.ops && typeof S.ops.csCount === 'number' ? S.ops.csCount : null;
  const csBad = S.ops && typeof S.ops.csBad === 'number' ? S.ops.csBad : 0;
  const todayStr = (S.ops && S.ops.day) || (typeof rwToday === 'function' ? rwToday() : new Date().toISOString().slice(0, 10));
  const dayNum = Number(String(todayStr).slice(8, 10));
  const csAlerts = [];
  if (dayNum >= 1 && dayNum <= 5 && !menuOff('inspect') && !menuOff('inspect.fire') && c) {
    csAlerts.push({ tag: '소화기', cls: 'hot', text: '정기점검 기간 (매월 1~5일) · ' + (c.ok + c.bad) + ' / ' + c.total + '대 완료', go: '점검 이동 ›', act: "window.go('fire')" });
  }
  const dwSched = (S.ops && Array.isArray(S.ops.dwSchedules)) ? S.ops.dwSchedules : [];
  dwSched.forEach(s => {
    if (s.fire === todayStr) csAlerts.push({ tag: '소방점검', cls: '', text: (s.name || s.tenant || '현장') + ' · 금일 소방점검 예정일', go: '확인 ›', act: 'openCs()' });
    if (s.end === todayStr && !s.done) csAlerts.push({ tag: '준공예정', cls: 'dash', text: (s.name || s.tenant || '현장') + ' · 금일 준공 예정일 (공사종료)', go: '확인 ›', act: 'openCs()' });
  });
  const csAlertBox = csAlerts.length
    ? '<div class="cs-alert-box">' + csAlerts.map(a =>
        '<button type="button" class="cs-alert-item" onclick="' + a.act + '"><span class="cs-alert-l">' +
        '<span class="optag' + (a.cls ? ' ' + a.cls : '') + '">' + a.tag + '</span>' +
        '<span class="cs-alert-txt">' + h(a.text) + '</span></span>' +
        '<span class="cs-alert-go">' + a.go + '</span></button>').join('') + '</div>'
    : '';
  const csBtn = (menuOff('inspect') || menuOff('inspect.cs')) ? '' :
    '<div class="cs-quick-row"><button type="button" class="cs-quick' + ((isOff('inspect') || isOff('inspect.cs')) ? ' menu-off' : '') + '" onclick="openCs()"><span class="cs-quick-l"><span class="cs-ico">⛑️</span>금일 공사장 점검</span>' +
    '<span class="cs-quick-r">' + (csBad > 0 ? '<span class="optag hot">미흡 ' + csBad + '</span>' : '') + '<span class="optag">' + (csN != null ? csN + '곳 ›' : '바로가기 ›') + '</span></span></button>' +
    csAlertBox + '</div>';
  const gearSvg = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.86 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';
  const mapTestBtn = menuOff('maptest') ? '' :
    '<div class="cs-quick-row"><button type="button" class="cs-quick' + (isOff('maptest') ? ' menu-off' : '') + '" id="btnMapTest" onclick="tile(\'maptest\')"><span class="cs-quick-l"><span class="cs-ico">🗺️</span>지도-테스트</span>' +
    '<span class="cs-quick-r"><span class="optag">신규 도형·연결선 ›</span></span></button></div>';
  return topbar('잠실점 에비뉴엘 · ' + today, '업무지원') + '<div class="wrap" style="display:flex;flex-direction:column;gap:var(--sp-3)">' +
    '<div class="verbar"><span class="verbar-r">' + (menuOff('liveboard') ? '' : '<button type="button" class="verbar-live' + (isOff('liveboard') ? ' menu-off' : '') + '" id="btnLiveBoard" onclick="openLiveBoard()">안전 현황판</button>') + '<button type="button" class="verbar-gear" id="btnOpenSet" onclick="openSet()" title="환경설정" aria-label="환경설정">' + gearSvg + '</button></span></div>' +
    bioCard +
    '<div class="grid6">' +
    t('docs', '서류작업', 'TBM' + (S.docs ? ' · 오늘 서명 ' + S.docs.signs + '명' : ' · 명일 작업 예정'), '📄') +
    t('inspect', '점검', c ? '소화기 ' + (c.ok + c.bad) + ' / ' + c.total + '대' : '소화기 점검', '✅') +
    t('spec', '시방서 검색', '도면협의 지침 찾기', '🔎') +
    t('map', '지도', '에비뉴엘 도면', '🗺️') +
    t('cad', 'CAD', '도면 보기 · 올리기', '📐') +   // CAD (WS_CAD.md): 전 직원 열람·업로드. 환경설정에서 끄기 가능 (결정 210)
    (menuOff('mat') ? '' : soon('자재현황', '준비중', '📦')) +
    (menuOff('sugwang') ? '' : ((typeof isPcIdleTarget === 'function' ? isPcIdleTarget() : window.innerWidth >= 769)
      ? '<button type="button" class="tile' + (isOff('sugwang') ? ' menu-off' : '') + '" onclick="openSugwang()"><span class="ico">⚡</span><span class="ttx"><b>수광비 자동입력</b><small>자동화 웹화면 연동</small></span></button>'
      : '<button type="button" class="tile soon' + (isOff('sugwang') ? ' menu-off' : '') + '" style="opacity:.6;cursor:pointer" onclick="toast(\'수광비 자동입력은 PC에서 실행해 주세요.\')"><span class="ico">⚡</span><span class="ttx"><b>수광비 자동입력</b><small>PC 전용</small></span></button>')) +
    '</div>' + csBtn + mapTestBtn + mainTodo() + (typeof renderMainOps === 'function' ? renderMainOps() : '') +
    '</div>';
}
/* ── 지도 (결정 130): 도면 앱(fm/map)을 이 화면 안에 띄움 → 주소창은 업무지원 그대로. 자료는 PIN 로그인 표로만 (supabase/13_map.sql) ── */
function renderMap() {
  if (typeof themeDark === 'function' && themeDark()) toggleTheme();   // 어둡게 상태에서도 지도 열면 밝게 모드로 강제 전환
  const mf = S.mapFocus;
  const riskBar = mf
    ? '<div class="map-riskbar"><span><b>화재 위험 포커스 · ' + h(mf.floor || '') + ' ' + h(mf.store || '') + '</b> (' + h((mf.reasons || []).join(' · ')) + ')</span><button type="button" class="btn sm" onclick="S.mapFocus=null;render()">닫기</button></div>'
    : '';
  return '<div class="mapview keep-color">' + topbar('업무지원 ›', '지도') + riskBar + '<iframe class="mapframe keep-color" src="../map/index.html?v=0.26.146" title="에비뉴엘 도면" allow="fullscreen" onload="idleWatchFrame(this)"></iframe>' +
    '<button class="btn mapback" onclick="back()">' + ICON.back + '뒤로</button></div>';   // 뒤로는 왼쪽 아래 작은 버튼 (결정 160)
}
/* ── 지도-테스트: 기존 지도는 유지한 채 신규 도형·연결선 엔진을 독립 테스트 ── */
function renderMapTest() {
  if (typeof themeDark === 'function' && themeDark()) toggleTheme();
  return '<div class="mapview keep-color">' + topbar('업무지원 ›', '지도-테스트') +
    '<iframe class="mapframe keep-color" src="../map-test/index.html?v=0.26.147" title="에비뉴엘 지도 테스트" allow="fullscreen" onload="idleWatchFrame(this)"></iframe>' +
    '<button class="btn mapback" onclick="back()">' + ICON.back + '뒤로</button></div>';
}
/** 지도 전체화면: 지도 칸을 화면 가득 + 되면 기기 전체화면 (아이폰은 기기 전체화면이 없어 화면 가득만) */
function mapFull(on) {
  document.body.classList.toggle('mapfull', !!on);
  const d = document;
  try {
    if (on && !d.fullscreenElement && d.documentElement.requestFullscreen) d.documentElement.requestFullscreen().catch(() => {});
    if (!on && d.fullscreenElement) d.exitFullscreen().catch(() => {});
  } catch (e) { /* 전체화면을 못 해도 화면 가득은 됨 */ }
}
document.addEventListener('fullscreenchange', () => {   // 기기 뒤로 가기로 전체화면이 풀리면 지도 단추도 되돌림
  if (document.fullscreenElement || !document.body.classList.contains('mapfull')) return;
  const fr = document.querySelector('iframe.mapframe');
  if (fr && fr.contentWindow && fr.contentWindow.toggleMapFullscreen) fr.contentWindow.toggleMapFullscreen(false);
  else mapFull(false);
});
window.WS_MAP = { full: on => mapFull(on), load: () => call('mapLoad'), save: (k, v, ver) => call('mapSave', k, v, ver), base: (k, v) => call('mapBase', k, v),
  days: () => call('mapDays'), at: at => call('mapAt', at), restore: day => call('mapRestore', day), mark: b => call('mapMark', b),
  getRiskFocus: () => S.mapFocus || null };   // 기록·되돌리기 (결정 132) · 저장 차수 (결정 382) · 화재 위험 포커스 연동
