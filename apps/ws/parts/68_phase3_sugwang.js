/* ── 3단계 개선(25·27·29번) + 수광비 자동입력 데이터 연동 ── */
let eqCardSel = '';
let swYm = '';

async function openNearMiss() {
  S.nearmiss = null; go('nearmiss');
  try { const r = await run('nearmissList', S.token); S.nearmiss = (r && r.ok) ? (r.rows || []) : []; }
  catch (e) { S.nearmiss = []; }
  if (S.view === 'nearmiss') render();
}
function nearMissDlg() {
  dialog('<h2 class="ehdh">아차사고 10초 제보</h2>' +
    '<label class="ehf">위치<input id="nmLoc" class="inp" placeholder="예: B1F 후방복도 분전반"></label>' +
    '<label class="ehf">위험 내용<input id="nmTitle" class="inp" placeholder="예: 분전반 앞 종이박스 적치"></label>' +
    '<label class="ehf">조치 전 상세<input id="nmBef" class="inp" placeholder="화재 시 차단 지연 우려"></label>' +
    '<div id="nmM" class="ehmsg" role="alert"></div>' +
    '<div class="ehda"><button class="btn big" style="flex:1" onclick="closeDialog()">취소</button><button class="btn big pri" style="flex:2" onclick="nearMissSaveGo()">제보 등록</button></div>');
}
async function nearMissSaveGo() {
  try {
    const r = await run('nearmissSave', S.token, { loc: $('nmLoc').value, title: $('nmTitle').value, before: $('nmBef').value });
    if (!r.ok) { $('nmM').textContent = r.error; return; }
    closeDialog(); toast('아차사고 제보가 등록되었습니다'); openNearMiss();
  } catch (e) { $('nmM').textContent = e.message || '저장 실패'; }
}
function nearMissResolveDlg(id) {
  dialog('<h2 class="ehdh">아차사고 조치 완료 기록</h2>' +
    '<label class="ehf">조치 후 결과 (After)<input id="nmAft" class="inp" placeholder="예: 가연물 전량 이동 및 적치금지 표지 부착"></label>' +
    '<div id="nmM2" class="ehmsg" role="alert"></div>' +
    '<div class="ehda"><button class="btn big" style="flex:1" onclick="closeDialog()">취소</button><button class="btn big pri" style="flex:2" onclick="nearMissResolveGo(' + id + ')">조치 완료</button></div>');
}
async function nearMissResolveGo(id) {
  try {
    const r = await run('nearmissSave', S.token, { id, after: $('nmAft').value });
    if (!r.ok) { $('nmM2').textContent = r.error; return; }
    closeDialog(); toast('조치 완료로 기록되었습니다'); openNearMiss();
  } catch (e) { $('nmM2').textContent = e.message || '저장 실패'; }
}
function renderNearMiss() {
  if (!S.nearmiss) return topbar('점검 ›', '아차사고 제보 · 사례집') + '<div class="wrap" style="text-align:center;padding:var(--sp-8)"><span class="spin" style="color:var(--blue)"></span></div>';
  const rows = S.nearmiss || [];
  return topbar('점검 ›', '아차사고 제보 · 사례집') + '<div class="wrap list">' +
    '<div class="card"><div class="card-hd"><span>아차사고 Before / After 사례집 (' + rows.length + '건)</span><button type="button" class="btn sm pri" onclick="nearMissDlg()">+ 10초 제보</button></div>' +
    (rows.length ? rows.map(x => '<div class="p3-ba-wrap"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px"><b>' + h(x.loc ? x.loc + ' · ' + x.title : x.title) + '</b>' +
      (x.status === '조치완료' ? '<span class="optag">조치완료</span>' : '<button type="button" class="btn sm pri" onclick="nearMissResolveDlg(' + x.id + ')">조치 입력</button>') + '</div>' +
      '<div class="p3-ba"><div class="p3-box bad"><small>조치 전 (' + h(x.reporter) + ' · ' + h(x.day) + ')</small><b>' + h(x.before || x.title) + '</b></div>' +
      '<div class="p3-box"><small>조치 후 (' + h(x.resolver || '대기중') + ')</small><b>' + h(x.after || '현장 조치 대기 중') + '</b></div></div></div>').join('')
      : '<div class="strow"><span class="fname"><small>등록된 아차사고 제보가 없습니다. [+ 10초 제보]를 눌러 등록하세요.</small></span></div>') +
    '</div></div>';
}

async function openRca() {
  S.rca = null; go('rca');
  try { const r = await run('rcaList', S.token); S.rca = (r && r.ok) ? (r.rows || []) : []; }
  catch (e) { S.rca = []; }
  if (S.view === 'rca') render();
}
function rcaDlg() {
  dialog('<h2 class="ehdh">반복고장 근본원인(RCA) 등록</h2>' +
    '<label class="ehf">대상 매장/설비<input id="rcTgt" class="inp" placeholder="예: 6F 식당가 OO매장"></label>' +
    '<label class="ehf">90일 반복 횟수<input id="rcCnt" class="inp" inputmode="numeric" value="3"></label>' +
    '<label class="ehf">근본원인<input id="rcCause" class="inp" placeholder="예: 그리스 트랩 청소 주기 장기화"></label>' +
    '<label class="ehf">영구 재발방지 대책<input id="rcPlan" class="inp" placeholder="예: 청소 주기 월 2회로 단축 및 매장 교육"></label>' +
    '<div id="rcM" class="ehmsg" role="alert"></div>' +
    '<div class="ehda"><button class="btn big" style="flex:1" onclick="closeDialog()">취소</button><button class="btn big pri" style="flex:2" onclick="rcaSaveGo()">저장</button></div>');
}
async function rcaSaveGo() {
  try {
    const r = await run('rcaSave', S.token, { target: $('rcTgt').value, cnt: $('rcCnt').value, cause: $('rcCause').value, plan: $('rcPlan').value });
    if (!r.ok) { $('rcM').textContent = r.error; return; }
    closeDialog(); toast('근본대책을 등록했습니다'); openRca();
  } catch (e) { $('rcM').textContent = e.message || '저장 실패'; }
}
async function rcaDone(id) {
  try { await run('rcaSave', S.token, { id, status: '개선완료' }); toast('개선 완료로 처리했습니다'); openRca(); }
  catch (e) { toast('처리 실패'); }
}
function renderRca() {
  if (!S.rca) return topbar('업무지원 ›', '반복고장 근본원인(RCA)') + '<div class="wrap" style="text-align:center;padding:var(--sp-8)"><span class="spin" style="color:var(--blue)"></span></div>';
  const rows = S.rca || [];
  return topbar('업무지원 ›', '반복고장 근본원인(RCA)') + '<div class="wrap list">' +
    '<div class="card"><div class="card-hd"><span>반복고장 근본원인 · 영구대책 보드 (' + rows.length + '건)</span><button type="button" class="btn sm pri" onclick="rcaDlg()">+ 대책 등록</button></div>' +
    (rows.length ? rows.map(x => '<div class="strow"><span class="fname"><b><span class="optag' + (x.status === '추적중' ? ' hot' : '') + '">90일 ' + x.cnt + '회</span> ' + h(x.target) + '</b>' +
      '<small>원인: ' + h(x.cause || '-') + ' → 대책: ' + h(x.plan) + '</small></span>' +
      (x.status === '개선완료' ? '<span class="optag">개선완료</span>' : '<button type="button" class="btn sm pri" onclick="rcaDone(' + x.id + ')">완료 처리</button>') + '</div>').join('')
      : '<div class="strow"><span class="fname"><small>등록된 근본원인(RCA) 대책이 없습니다.</small></span></div>') +
    '</div></div>';
}

async function openEqCard() {
  S.eqcard = null; go('eqcard');
  try { const r = await run('equipCardList', S.token); S.eqcard = (r && r.ok) ? (r.rows || []) : []; }
  catch (e) { S.eqcard = []; }
  if (S.view === 'eqcard') render();
}
function eqCardDlg() {
  dialog('<h2 class="ehdh">핵심 설비 QR 카드 등록</h2>' +
    '<label class="ehf">설비 코드<input id="eqCode" class="inp" placeholder="예: AHU-08"></label>' +
    '<label class="ehf">설비명<input id="eqName" class="inp" placeholder="예: B2F 북측 공조기 8호"></label>' +
    '<label class="ehf">위치(층)<input id="eqFl" class="inp" placeholder="예: B2F"></label>' +
    '<label class="ehf">기본 제원<input id="eqSpec" class="inp" placeholder="예: 22kW · V벨트 B-78 3본"></label>' +
    '<label class="ehf">최근 수리·교체<input id="eqRep" class="inp" placeholder="예: 11/15 프리필터 교체"></label>' +
    '<label class="ehf">최근 열화상<input id="eqTh" class="inp" placeholder="예: 베어링 41.2°C (정상)"></label>' +
    '<div id="eqM" class="ehmsg" role="alert"></div>' +
    '<div class="ehda"><button class="btn big" style="flex:1" onclick="closeDialog()">취소</button><button class="btn big pri" style="flex:2" onclick="eqCardSaveGo()">저장</button></div>');
}
async function eqCardSaveGo() {
  try {
    const r = await run('equipCardSave', S.token, { code: $('eqCode').value, name: $('eqName').value, floor: $('eqFl').value, spec: $('eqSpec').value, repair: $('eqRep').value, thermal: $('eqTh').value });
    if (!r.ok) { $('eqM').textContent = r.error; return; }
    closeDialog(); toast('설비 이력 카드를 저장했습니다'); openEqCard();
  } catch (e) { $('eqM').textContent = e.message || '저장 실패'; }
}
function renderEqCard() {
  if (!S.eqcard) return topbar('점검 ›', '핵심 설비 QR 이력카드') + '<div class="wrap" style="text-align:center;padding:var(--sp-8)"><span class="spin" style="color:var(--blue)"></span></div>';
  const rows = S.eqcard || [];
  if (!eqCardSel && rows.length) eqCardSel = rows[0].code;
  const cur = rows.find(x => x.code === eqCardSel) || rows[0];
  return topbar('점검 ›', '핵심 설비 QR 이력카드') + '<div class="wrap list">' +
    '<div class="card"><div class="card-hd"><span>핵심 설비 QR 이력 (' + rows.length + '대)</span><div style="display:flex;gap:6px">' +
      '<button type="button" class="btn sm" onclick="openSpec()">시방서 ›</button>' +
      '<button type="button" class="btn sm pri" onclick="eqCardDlg()">+ 설비 등록</button></div></div>' +
    (rows.length ? '<div style="padding:var(--sp-2) var(--sp-3);border-bottom:1px solid var(--line2)"><select class="inp" onchange="eqCardSel=this.value;render()">' +
      rows.map(x => '<option value="' + h(x.code) + '"' + (cur && x.code === cur.code ? ' selected' : '') + '>' + h(x.floor + ' · ' + x.name + ' (' + x.code + ')') + '</option>').join('') + '</select></div>' +
      '<div class="strow"><span class="fname"><b>기본 제원</b><small>' + h(cur.spec || '-') + '</small></span><span class="optag">' + h(cur.code) + '</span></div>' +
      '<div class="strow"><span class="fname"><b>최근 열화상 · 점검</b><small>' + h(cur.thermal || '-') + '</small></span></div>' +
      '<div class="strow"><span class="fname"><b>최근 수리 · 교체 이력</b><small>' + h(cur.repair || '-') + '</small></span></div>'
      : '<div class="strow"><span class="fname"><small>등록된 설비 QR 카드가 없습니다. [+ 설비 등록]을 눌러 추가하세요.</small></span></div>') +
    '</div></div>';
}

async function sugwangCheckServer() {
  try {
    const c = new AbortController();
    const tid = setTimeout(() => c.abort(), 1500);
    const res = await fetch('http://127.0.0.1:8089/api/status', { cache: 'no-store', signal: c.signal });
    clearTimeout(tid);
    return res.ok;
  } catch (e) { return false; }
}
async function openSugwang(ym) {
  if (typeof isPcIdleTarget === 'function' && !isPcIdleTarget()) {
    toast('수광비 자동입력은 PC에서 실행해 주세요.');
    return;
  }
  swYm = ym || swYm || rwToday().slice(0, 7);
  S.sugwang = null; go('sugwang');
  const [r, online] = await Promise.all([
    run('sugwangExport', S.token, swYm).catch(() => null),
    sugwangCheckServer()
  ]);
  S.sugwang = (r && r.ok) ? r : { ym: swYm, waterStores: [], elecStores: [], synced: null };
  S.sugwang.online = online;
  if (S.view === 'sugwang') render();
}
function sugwangDownloadJson() {
  const d = S.sugwang; if (!d) return;
  const blob = new Blob([JSON.stringify({ source: 'avenuel-ws', ym: d.ym, exportedAt: new Date().toISOString(), waterStores: d.waterStores || [], elecStores: d.elecStores || [] }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'ws_sugwang_' + d.ym + '.json'; a.click();
  URL.revokeObjectURL(a.href); toast('수광비 연동 JSON 파일을 내려받았습니다');
}
async function sugwangSendLocal() {
  const d = S.sugwang; if (!d) return;
  try {
    const res = await fetch('http://127.0.0.1:8089/api/import_ws_baek_json', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: 'avenuel-ws', ym: d.ym, waterStores: d.waterStores || [], elecStores: d.elecStores || [] })
    });
    if (res.ok) toast('로컬 수광비 프로그램(8089)으로 전송했습니다');
    else toast('수광비 프로그램 응답 오류 (JSON 파일 내려받기를 이용해 주세요)');
  } catch (e) { toast('로컬 수광비 프로그램이 꺼져 있습니다. [JSON 내보내기]를 이용해 주세요.'); }
}
async function sugwangImportResult(inp) {
  const f = inp && inp.files && inp.files[0]; if (!f) return;
  try {
    const payload = JSON.parse(await f.text());
    const r = await run('sugwangSave', S.token, swYm, payload);
    if (!r.ok) return toast(r.error);
    toast(swYm + ' 수광비 정산 결과를 저장했습니다'); openSugwang(swYm);
  } catch (e) { toast('수광비 JSON 읽기 실패'); }
  inp.value = '';
}
function renderSugwang() {
  if (!S.sugwang) return topbar('업무지원 ›', '수광비 자동입력') + '<div class="wrap" style="text-align:center;padding:var(--sp-8)"><span class="spin" style="color:var(--blue)"></span></div>';
  const d = S.sugwang, wn = (d.waterStores || []).length, en = (d.elecStores || []).length;
  const bar = '<div class="card" style="margin-bottom:var(--sp-2)"><div class="card-hd" style="flex-wrap:wrap;gap:8px">' +
    '<span>수광비 자동화 연동 (' + h(d.ym) + ' · 수도 ' + wn + ' · 전기 ' + en + ')</span>' +
    '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
      '<input type="month" class="inp" style="width:140px;height:32px" value="' + h(d.ym) + '" onchange="openSugwang(this.value)">' +
      '<button type="button" class="btn sm" onclick="sugwangDownloadJson()">JSON 내보내기</button>' +
      '<button type="button" class="btn sm pri" onclick="sugwangSendLocal()">로컬 전송</button>' +
      '<label class="btn sm" style="display:inline-flex;align-items:center;cursor:pointer">결과 불러오기<input type="file" accept=".json" hidden onchange="sugwangImportResult(this)"></label>' +
      '<a class="btn sm" href="http://127.0.0.1:8089/" target="_blank" rel="noopener">새 창 열기</a>' +
      '<button type="button" class="btn sm" onclick="openSugwang(swYm)">다시 연결</button>' +
    '</div></div></div>';
  const backFoot = '<div style="margin-top:var(--sp-3);padding-top:var(--sp-2);border-top:1px solid var(--line);display:flex;justify-content:flex-start"><button type="button" class="btn sm" onclick="back()">' + ICON.back + '뒤로</button></div>';
  if (d.online) {
    return '<div class="mapview keep-color">' + topbar('업무지원 ›', '수광비 자동입력') +
      '<div style="padding:var(--sp-2) var(--sp-3);background:var(--white);border-bottom:1px solid var(--line)">' + bar + '</div>' +
      '<iframe class="mapframe keep-color" src="http://127.0.0.1:8089/" title="수광비 자동화 웹화면" onload="idleWatchFrame(this)"></iframe>' +
      '<div style="padding:var(--sp-2) var(--sp-3);background:var(--white);border-top:1px solid var(--line);display:flex;justify-content:flex-start"><button type="button" class="btn sm" onclick="back()">' + ICON.back + '뒤로</button></div>' +
    '</div>';
  }
  return topbar('업무지원 ›', '수광비 자동입력') + '<div class="wrap list">' + bar +
    '<div class="card"><div class="strow" style="align-items:flex-start;gap:10px">' +
      '<span class="fname"><b>로컬 수광비 자동화 서버(127.0.0.1:8089)에 연결할 수 없습니다</b>' +
      '<small>PC에 <code>수광비_자동화.exe</code>가 없거나 아직 실행되지 않았습니다. 아래 순서대로 설치·실행해 주세요.</small></span>' +
      '<span class="optag' + (d.synced ? '' : ' lock') + '">' + (d.synced ? '정산 저장됨' : '미실행') + '</span>' +
    '</div>' +
    '<div style="padding:0 var(--sp-3) var(--sp-3);display:flex;flex-direction:column;gap:8px">' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
        '<a class="btn sm pri" href="https://github.com/avenuel-fm/avenuel-fm-apps/tree/agy/sugwang/apps/sugwang" target="_blank" rel="noopener">실행파일 / 설치 안내 보기</a>' +
        '<button type="button" class="btn sm" onclick="openSugwang(swYm)">다시 연결</button>' +
      '</div>' +
      '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:8px;font-size:12px">' +
        '<div style="padding:8px 10px;border:1px solid var(--line);border-radius:var(--radius);background:var(--tint)"><b>1단계 · 파일 준비</b><div style="color:var(--text-sub);margin-top:2px">공유 폴더 또는 배포본의 <code>수광비_자동화.exe</code>를 PC 원하는 위치(바탕화면 등)에 저장합니다.</div></div>' +
        '<div style="padding:8px 10px;border:1px solid var(--line);border-radius:var(--radius);background:var(--tint)"><b>2단계 · 프로그램 실행</b><div style="color:var(--text-sub);margin-top:2px"><code>수광비_자동화.exe</code>를 더블클릭해 실행합니다. (Windows 보호 경고가 뜨면 <b>추가 정보 → 실행</b> 클릭)</div></div>' +
        '<div style="padding:8px 10px;border:1px solid var(--line);border-radius:var(--radius);background:var(--tint)"><b>3단계 · 화면 연동</b><div style="color:var(--text-sub);margin-top:2px">실행 후 이 화면에서 <b>[다시 연결]</b> 버튼을 누르면 자동화 웹화면이 바로 열립니다.</div></div>' +
      '</div>' +
    '</div></div>' +
    backFoot +
    '</div>';
}
