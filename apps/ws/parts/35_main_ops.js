/* ── 메인 통합 운영 (1·4·6·7·8번): 교대 인수인계 · 이상징후 유무 · 월말 결산 · 반복고장 · 외주 작업 캘린더 ── */
let opsActive = 'handover';   // 'handover' | 'anomaly' | 'month' | 'repeat' | null
let opsShift = '주간';
let opsHoEdit = false;
let opsHoHist = false;
let opsHoHistFilter = '전체';
let opsHoHistQ = '';
let opsHoMonths = {};
let opsHoWeeks = {};
let opsCalSel = '';
let opsAnoHist = false;
let opsFrOpen = {};
function opsFrToggle(fl) { opsFrOpen[fl] = !opsFrOpen[fl]; render(); }

async function loadOpsSummary(ym) {
  if (!window.WS_API || !S.token || !S.user) return;
  try {
    const r = await run('opsSummary', S.token, ym || '');
    if (r && r.ok) {
      S.ops = r;
      if (!opsCalSel) opsCalSel = r.day || rwToday();
      if (S.view === 'main') render();
    }
  } catch (e) {}
}

function opsToggle(k) {
  opsActive = opsActive === k ? null : k;
  render();
}

function opsHoShift(sh) { opsShift = sh; render(); }
function opsHoEditToggle() { opsHoEdit = !opsHoEdit; render(); }
function opsHoHistToggle() { opsHoHist = !opsHoHist; render(); }
function opsHoHistSetFilter(f) { opsHoHistFilter = f; render(); }
function opsHoHistSearch(v) { opsHoHistQ = v; render(); }
function opsHoMonToggle(ym) { opsHoMonths[ym] = opsHoMonths[ym] === false ? true : false; render(); }
function opsHoWeekToggle(wk) { opsHoWeeks[wk] = opsHoWeeks[wk] === false ? true : false; render(); }
function opsCanEditHo() { return !!(S.user && ['소장', '부소장', '파트장'].includes(S.user.role)); }
function opsParseMemos(raw) {
  const s = String(raw || '').trim();
  if (!s) return [];
  if (s[0] === '[') {
    try {
      const a = JSON.parse(s);
      if (Array.isArray(a)) return a.filter(x => x && String(x.text || '').trim()).map(x => ({ text: String(x.text).trim(), by: String(x.by || ''), at: String(x.at || '') }));
    } catch (e) {}
  }
  return [{ text: s, by: '', at: '' }];
}
function opsNowHm() {
  const d = new Date();
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}
function opsHoToggleItem(i) {
  const cfg = S.ops && S.ops.handover && S.ops.handover.cfg;
  if (!cfg || !cfg[i]) return;
  cfg[i].on = !cfg[i].on;
  render();
}
function opsHoDel(i) {
  const cfg = S.ops && S.ops.handover && S.ops.handover.cfg;
  if (!cfg) return;
  cfg.splice(i, 1);
  render();
}
function opsHoAdd() {
  const inp = $('opsHoNew'), nm = inp ? inp.value.trim() : '';
  if (!nm) return toast('추가할 항목 이름을 입력해 주세요');
  const cfg = S.ops && S.ops.handover && S.ops.handover.cfg;
  if (!cfg) return;
  cfg.push({ id: 'c' + Date.now(), name: nm, on: true });
  if (inp) inp.value = '';
  render();
}
async function opsHoAddMemo() {
  const inp = $('opsHoMemo'), txt = inp ? inp.value.trim() : '';
  if (!txt) return toast('추가할 전달 메모를 입력해 주세요');
  const o = S.ops; if (!o || !o.handover) return;
  const cur = opsShift === '야간' ? (o.handover.night || (o.handover.night = {})) : (o.handover.day || (o.handover.day = {}));
  const list = opsParseMemos(cur.memo);
  list.push({ text: txt, by: (S.user && S.user.name) || '', at: opsNowHm() });
  cur.memo = JSON.stringify(list);
  if (inp) inp.value = '';
  await opsHoSave(false);
}
async function opsHoDelMemo(idx) {
  const o = S.ops; if (!o || !o.handover) return;
  const cur = opsShift === '야간' ? (o.handover.night || {}) : (o.handover.day || {});
  const list = opsParseMemos(cur.memo);
  if (idx < 0 || idx >= list.length) return;
  list.splice(idx, 1);
  cur.memo = list.length ? JSON.stringify(list) : '';
  await opsHoSave(false);
}
async function opsHoSave(ack) {
  const o = S.ops; if (!o || !o.handover || !window.WS_API || !S.token) return;
  const cur = opsShift === '야간' ? (o.handover.night || {}) : (o.handover.day || {});
  const list = opsParseMemos(cur.memo);
  const inp = $('opsHoMemo'), pending = inp ? inp.value.trim() : '';
  if (pending) {
    list.push({ text: pending, by: (S.user && S.user.name) || '', at: opsNowHm() });
    if (inp) inp.value = '';
  }
  const memo = list.length ? JSON.stringify(list) : '';
  const cfg = opsCanEditHo() ? o.handover.cfg : null;
  try {
    const r = await run('handoverSave', S.token, { day: o.day, shift: opsShift, memo, ack: !!ack, cfg });
    if (r && r.ok) {
      toast(ack ? opsShift + ' 인수인계를 확인했습니다' : '인수인계 내용을 저장했습니다');
      opsHoEdit = false;
      await loadOpsSummary(o.ym);
    }
  } catch (e) { toast('저장 실패: ' + (e && e.message ? e.message : e)); }
}

function opsAnoHistToggle() { opsAnoHist = !opsAnoHist; render(); }

async function opsAckAnomaly(key) {
  if (!window.WS_API || !S.token) return;
  const item = (S.ops && Array.isArray(S.ops.anomalies)) ? S.ops.anomalies.find(x => x.key === key) : null;
  const radarItem = !item && (S.ops && Array.isArray(S.ops.fireRadar)) ? S.ops.fireRadar.find(x => x.key === key) : null;
  const cat = item ? item.cat : (radarItem ? '화재 레이더' : '');
  const txt = item ? item.txt : (radarItem ? (radarItem.floor + ' ' + radarItem.store + ' · ' + (radarItem.reasons || []).join(', ')) : '');
  try {
    const r = await run('anomalyAck', S.token, key, cat, txt);
    if (r && r.ok && S.ops) {
      if (Array.isArray(S.ops.anomalies)) S.ops.anomalies = S.ops.anomalies.filter(x => x.key !== key);
      if (Array.isArray(S.ops.fireRadar)) S.ops.fireRadar = S.ops.fireRadar.filter(x => x.key !== key);
      if (!Array.isArray(S.ops.anomalyHistory)) S.ops.anomalyHistory = [];
      S.ops.anomalyHistory.unshift({
        day: r.day || S.ops.day || rwToday(),
        key,
        cat,
        txt,
        ackedBy: r.ackedBy || (S.user && S.user.name) || '',
        ackedAt: r.ackedAt || ''
      });
      toast('확인 처리했습니다');
      render();
    }
  } catch (e) { toast('확인 처리 실패'); }
}

function opsOpenMapRisk(floor, store, reasonsStr) {
  const allRadars = (S.ops && Array.isArray(S.ops.fireRadar)) ? S.ops.fireRadar : [];
  S.mapFocus = {
    floor: floor || '',
    store: store || '',
    reasons: String(reasonsStr || '').split('|').filter(Boolean),
    items: allRadars.map(r => ({ floor: r.floor || '', store: r.store || '', level: r.level || '', reasons: Array.isArray(r.reasons) ? r.reasons : [] }))
  };
  tile('map');
}

function openMonthlyReport() {
  const m = (S.ops && S.ops.monthlyReport) || {};
  const ym = m.ym || rwToday().slice(0, 7);
  const kpis = '<div class="rep-kpis">' +
    '<div class="rep-kpi"><small>소화기 점검률</small><b>' + (m.firePct != null ? m.firePct : 100) + '% (' + (m.fireDone || 0) + '/' + (m.fireTotal || 0) + ')</b></div>' +
    '<div class="rep-kpi"><small>공사장 순찰 · 미흡</small><b>' + (m.csChecks || 0) + '회 · ' + (m.csBad || 0) + '건</b></div>' +
    '<div class="rep-kpi"><small>이상징후 확인 조치</small><b>' + (m.anomalyAcked || 0) + '건 완료</b></div>' +
    '<div class="rep-kpi"><small>TBM · 업무일지 작성</small><b>' + (m.tbmDays || 0) + '일 · ' + (m.logDays || 0) + '일</b></div>' +
    '<div class="rep-kpi"><small>전열기기 · 리튬</small><b>' + (m.ehTotal || 0) + '대 (리튬 ' + (m.ehLithium || 0) + ')</b></div>' +
    '<div class="rep-kpi"><small>종이 서류 절감 추정</small><b>약 ' + (m.paperSaved || 0) + '장</b></div>' +
  '</div>';
  const rows = '<div class="card" style="margin-bottom:var(--sp-3)">' +
    '<div class="card-hd"><span>' + h(ym) + ' 시설안전 예방 활동 세부 실적</span></div>' +
    '<div class="strow"><span class="fname"><b>소방 설비 점검</b><small>당월 완료 ' + (m.fireDone || 0) + '대 / 전체 ' + (m.fireTotal || 0) + '대 (이상 ' + (m.fireBad || 0) + '건)</small></span><span class="optag">' + (m.firePct != null ? m.firePct : 100) + '%</span></div>' +
    '<div class="strow"><span class="fname"><b>공사장·하자 예방</b><small>공사장 순찰 ' + (m.csChecks || 0) + '회 · 하자 등록 ' + (m.defectCnt || 0) + '건</small></span><span class="optag">관리중</span></div>' +
    '<div class="strow"><span class="fname"><b>주·야간 작업 및 안전서류</b><small>주간 ' + (m.workDay || 0) + '건 · 야간 ' + (m.workNight || 0) + '건 · TBM ' + (m.tbmDays || 0) + '일</small></span><span class="optag">디지털 보관</span></div>' +
  '</div>';
  dialog('<h2 class="ehdh">' + h(ym) + ' 월간 안전·예방 성과 보고서</h2>' + kpis + rows +
    '<div class="ehda"><button class="btn big" style="flex:1" onclick="closeDialog()">닫기</button><button class="btn big pri" style="flex:2" onclick="printMonthlyReport()">보고용 A4 인쇄 / PDF</button></div>');
}

function printMonthlyReport() {
  const m = (S.ops && S.ops.monthlyReport) || {};
  const ym = m.ym || rwToday().slice(0, 7);
  const w = window.open('', '_blank', 'width=860,height=1000');
  if (!w) return toast('팝업 차단을 해제해 주세요');
  w.document.write('<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>' + ym + ' 월간 안전·예방 성과 보고서</title>' +
    '<style>body{font-family:"Malgun Gothic",sans-serif;margin:28px;color:#18202B}h1{margin:0 0 6px;font-size:20px;color:#1E3A5F}p{margin:0 0 16px;color:#5F6B7A;font-size:12px}' +
    '.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:16px}.box{border:1px solid #D8DDE5;padding:12px}.box small{display:block;color:#5F6B7A;font-size:11px}.box b{display:block;font-size:18px;color:#1E3A5F;margin-top:4px}' +
    'table{width:100%;border-collapse:collapse;font-size:13px}th,td{border:1px solid #D8DDE5;padding:9px 10px;text-align:left}th{background:#F1F4F8;color:#1E3A5F}@media print{button{display:none}}</style></head><body>' +
    '<h1>롯데백화점 에비뉴엘 잠실점 · ' + ym + ' 시설안전 예방 성과 보고서</h1><p>업무지원앱 자동 집계 리포트 · 출력일 ' + rwToday() + '</p>' +
    '<div class="grid"><div class="box"><small>소화기 점검률</small><b>' + (m.firePct != null ? m.firePct : 100) + '% (' + (m.fireDone || 0) + '/' + (m.fireTotal || 0) + ')</b></div>' +
    '<div class="box"><small>공사장 순찰 · 미흡</small><b>' + (m.csChecks || 0) + '회 · ' + (m.csBad || 0) + '건</b></div>' +
    '<div class="box"><small>이상징후 확인 조치</small><b>' + (m.anomalyAcked || 0) + '건</b></div>' +
    '<div class="box"><small>TBM 전자서명</small><b>' + (m.tbmDays || 0) + '일 (100% 디지털)</b></div>' +
    '<div class="box"><small>전열기기 · 리튬</small><b>' + (m.ehTotal || 0) + '대 (리튬 ' + (m.ehLithium || 0) + ')</b></div>' +
    '<div class="box"><small>종이 서류 절감</small><b>약 ' + (m.paperSaved || 0) + '장</b></div></div>' +
    '<table><thead><tr><th>구분</th><th>당월 실적</th><th>비고</th></tr></thead><tbody>' +
    '<tr><td>소방 설비 점검</td><td>' + (m.fireDone || 0) + ' / ' + (m.fireTotal || 0) + '대 (' + (m.firePct != null ? m.firePct : 100) + '%)</td><td>이상 발생 ' + (m.fireBad || 0) + '건</td></tr>' +
    '<tr><td>공사장 점검</td><td>' + (m.csChecks || 0) + '회 순찰</td><td>미흡 지적 ' + (m.csBad || 0) + '건</td></tr>' +
    '<tr><td>주·야간 작업 / 일지</td><td>주간 ' + (m.workDay || 0) + '건 · 야간 ' + (m.workNight || 0) + '건</td><td>종합업무일지 ' + (m.logDays || 0) + '일</td></tr>' +
    '<tr><td>하자 점검</td><td>' + (m.defectCnt || 0) + '건 등록</td><td>기한 관리 자동 연동</td></tr>' +
    '</tbody></table><div style="margin-top:16px"><button onclick="window.print()">인쇄 / PDF 저장</button></div></body></html>');
  w.document.close();
}

let lbHistGuard = false;
function closeLiveBoard(fromPop, keepHist) {
  const el = $('liveBoardOverlay');
  if (el) el.remove();
  if (!keepHist && lbHistGuard) {
    lbHistGuard = false;
    if (!fromPop) { try { histSkip(); history.back(); } catch (e) {} }
  }
}

let lbFloorOpen = {};

function lbToggleFloor(fl) {
  lbFloorOpen[fl] = lbFloorOpen[fl] === false ? true : false;
  openLiveBoard(true);
}

function lbToggleAllFloors() {
  const radars = (S.ops && Array.isArray(S.ops.fireRadar)) ? S.ops.fireRadar : [];
  const fls = Array.from(new Set(radars.map(r => r.floor || '기타')));
  const anyClosed = fls.some((fl, i) => (i === 0 ? lbFloorOpen[fl] === false : lbFloorOpen[fl] !== true));
  fls.forEach(fl => { lbFloorOpen[fl] = anyClosed; });
  openLiveBoard(true);
}

function openLiveBoard(isRerender) {
  closeLiveBoard(false, true);
  if (!isRerender && !lbHistGuard) {
    try { lbHistGuard = true; history.pushState({ v: 'liveboard' }, ''); } catch (e) {}
  }
  const o = S.ops || {}, lb = o.liveBoard || {}, radars = Array.isArray(o.fireRadar) ? o.fireRadar : [];
  const anos = Array.isArray(o.anomalies) ? o.anomalies : [];
  const fc = (S.fire && S.fire.counts) || {};
  const fireTot = lb.fireTotal != null ? lb.fireTotal : (fc.total || 0);
  const fireDone = lb.fireDone != null ? lb.fireDone : ((fc.ok || 0) + (fc.bad || 0));
  const firePct = lb.firePct != null ? lb.firePct : (fireTot ? Math.round((fireDone / fireTot) * 100) : 100);
  const fireRemain = Math.max(0, fireTot - fireDone);

  const flOrder = ['B3', 'B2', 'B1', '1F', '2F', '3F', '4F', '5F', '6F', '7F', '8F', '9F', '10F', 'POPUP'];
  const byFl = {};
  radars.forEach(fr => {
    const fl = fr.floor || '기타';
    (byFl[fl] = byFl[fl] || []).push(fr);
  });
  const flKeys = Object.keys(byFl).sort((a, b) => {
    const ia = flOrder.indexOf(a), ib = flOrder.indexOf(b);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return a.localeCompare(b);
  });
  const hiCnt = radars.filter(x => x.level === '상').length;
  const midCnt = radars.length - hiCnt;
  const anoCats = {};
  anos.forEach(a => { const c = a.cat || '기타'; anoCats[c] = (anoCats[c] || 0) + 1; });
  const anoDesc = Object.keys(anoCats).length
    ? Object.keys(anoCats).map(k => k + ' ' + anoCats[k] + '건').join(' · ')
    : '미확인 이상징후 없음';

  const radarAccHtml = flKeys.length
    ? flKeys.map((fl, idx) => {
        const list = byFl[fl];
        const isOpen = idx === 0 ? lbFloorOpen[fl] !== false : lbFloorOpen[fl] === true;
        const hasHi = list.some(x => x.level === '상');
        return '<div class="lb-acc">' +
          '<button type="button" class="lb-acc-hd" onclick="lbToggleFloor(\'' + h(fl) + '\')">' +
            '<span class="l"><span class="optag' + (hasHi ? ' hot' : '') + '">' + h(fl) + '</span><span>' + h(fl) + ' 구역 (' + list.length + '건)</span></span>' +
            '<span>' + (isOpen ? '▾ 접기' : '▸ 펼치기') + '</span>' +
          '</button>' +
          (isOpen ? '<div class="lb-acc-bd">' + list.map(fr =>
            '<div class="strow"><span class="fname"><b><span class="fr-lv' + (fr.level === '상' ? ' hi' : '') + '">위험도 ' + h(fr.level) + '</span>' + h(fr.store) + '</b><small>' + h((fr.reasons || []).join(' · ')) + '</small></span>' +
            '<button type="button" class="btn sm" onclick="closeLiveBoard();opsOpenMapRisk(\'' + h(fr.floor) + '\',\'' + h(fr.store) + '\',\'' + h((fr.reasons || []).join('|')) + '\')">지도 보기 ›</button></div>'
          ).join('') + '</div>' : '') +
        '</div>';
      }).join('')
    : '<div class="strow"><span class="fname"><small>현재 화재 위험 중첩 매장이 없습니다.</small></span></div>';

  const div = document.createElement('div');
  div.id = 'liveBoardOverlay';
  div.className = 'lb-wrap';
  div.innerHTML = '<div class="lb-hd"><div><h2>에비뉴엘 잠실점 · 실시간 안전관리 현황판</h2><small>업무지원앱 LIVE 집계 · 기준 시각 ' + h(lb.updatedAt || opsNowHm()) + '</small></div>' +
    '<div style="display:flex;gap:8px"><button type="button" class="btn sm" style="background:#fff;color:var(--navy)" onclick="openMonthlyReport()">월간 성과 PDF</button>' +
    '<button type="button" class="btn sm" style="background:#fff;color:var(--navy)" onclick="closeLiveBoard()">닫기</button></div></div>' +
    '<div class="lb-body">' +
      '<div class="lb-kpis">' +
        '<div class="lb-kpi"><small>당월 소화기 점검률</small><b>' + firePct + '%</b></div>' +
        '<div class="lb-kpi"><small>화재 위험</small><b class="' + (radars.length ? 'err' : '') + '">' + radars.length + '건' + (radars.length ? ' (주의)' : ' (안전)') + '</b></div>' +
        '<div class="lb-kpi"><small>금일 미확인 이상징후</small><b class="' + ((lb.anoCnt || 0) ? 'err' : '') + '">' + (lb.anoCnt || 0) + '건</b></div>' +
        '<div class="lb-kpi"><small>월 종이 서류 절감</small><b>약 ' + (lb.paperSaved || 0) + '장</b></div>' +
      '</div>' +
      '<div class="lb-sum">' +
        '<div class="lb-sum-hd"><b>핵심 안전 지표 3대 요약</b><span class="optag">자동 요약</span></div>' +
        '<div class="lb-sum-grid">' +
          '<div class="lb-sum-item"><small>① 당월 소화기 점검률</small><b>' + fireDone + ' / ' + fireTot + '대 완료 (' + firePct + '%)</b><span class="' + (fireRemain ? 'err' : '') + '">' + (fireRemain ? '미점검·이상 ' + fireRemain + '대 확인 필요' : '전 대수 점검 완료') + '</span></div>' +
          '<div class="lb-sum-item"><small>② 화재 위험</small><b>' + flKeys.length + '개 층 · 총 ' + radars.length + '건 감지</b><span class="' + (radars.length ? 'err' : '') + '">' + (radars.length ? '위험도 상 ' + hiCnt + '건 · 중 ' + midCnt + '건' : '중첩 위험 매장 없음') + '</span></div>' +
          '<div class="lb-sum-item"><small>③ 금일 미확인 이상징후</small><b>총 ' + (lb.anoCnt || 0) + '건 ' + ((lb.anoCnt || 0) ? '확인 대기' : '완료') + '</b><span>' + h(anoDesc) + '</span></div>' +
        '</div>' +
      '</div>' +
      '<div class="card"><div class="card-hd"><span>금일 화재 위험 현황</span><div style="display:flex;align-items:center;gap:6px">' +
        (flKeys.length ? '<button type="button" class="btn sm" onclick="lbToggleAllFloors()">전체 펼치기/접기</button>' : '') +
        '<span class="optag' + (radars.length ? ' hot' : '') + '">' + radars.length + '건</span></div></div>' +
        radarAccHtml +
      '</div>' +
      '<div class="card"><div class="card-hd"><span>당월 예방 활동 요약</span></div>' +
        '<div class="strow"><span class="fname"><b>공사장 안전 순찰</b><small>당월 ' + (lb.csChecks || 0) + '회 실시 · 금일 미흡 ' + (lb.csBadToday || 0) + '건</small></span><span class="optag">정상 가동</span></div>' +
        '<div class="strow"><span class="fname"><b>TBM 안전서명 · 이상징후 확인</b><small>TBM ' + (lb.tbmDays || 0) + '일 작성 · 이상징후 확인 ' + (lb.ackedMonth || 0) + '건</small></span><span class="optag">디지털 보관</span></div>' +
      '</div>' +
    '</div>' +
    '<div class="backbar"><button type="button" class="btn big" onclick="closeLiveBoard()">' + ICON.back + '뒤로</button></div>';
  document.body.appendChild(div);
}

function opsGo(go) {
  if (go === 'clim') openClim();
  else if (go === 'meter') openMeter();
  else if (go === 'eh') openEh();
  else if (go === 'df') openDf();
  else if (go === 'ahu') openAhu();
  else if (go === 'thtrend') openThTrend();
  else if (go === 'fire') window.go('fire');
}

function opsCalSelect(d) { opsCalSel = d; render(); }
function opsCalMove(delta) {
  const curYm = (S.ops && S.ops.ym) || rwToday().slice(0, 7);
  const [y, m] = curYm.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + delta, 1));
  const nextYm = dt.getUTCFullYear() + '-' + String(dt.getUTCMonth() + 1).padStart(2, '0');
  const today = rwToday();
  opsCalSel = nextYm === today.slice(0, 7) ? today : nextYm + '-01';
  loadOpsSummary(nextYm);
}
function opsCalToday() {
  const td = rwToday();
  opsCalSel = td;
  loadOpsSummary(td.slice(0, 7));
}

function renderOpsPanel() {
  const o = S.ops;
  if (!o || !opsActive) return '';
  if (opsActive === 'handover') {
    const ho = o.handover || {}, cfg = ho.cfg || [], st = ho.stats || {};
    if (opsHoHist) {
      const hist = Array.isArray(ho.history) ? ho.history : [];
      const byDay = {};
      hist.forEach(x => { (byDay[x.day] = byDay[x.day] || {})[x.shift] = x; });
      const days = Object.keys(byDay).sort((a, b) => a < b ? 1 : -1);
      const q = String(opsHoHistQ || '').trim().toLowerCase();
      const byMon = {};
      days.forEach(day => {
        const blocks = [];
        ['주간', '야간'].forEach(sh => {
          if (opsHoHistFilter !== '전체' && opsHoHistFilter !== sh) return;
          const row = byDay[day][sh];
          const ms = row ? opsParseMemos(row.memo) : [];
          const hit = !q || day.toLowerCase().includes(q) || (row && row.ackedBy && row.ackedBy.toLowerCase().includes(q)) || ms.some(m => m.text.toLowerCase().includes(q) || m.by.toLowerCase().includes(q));
          if (!hit || (!row && q)) return;
          if (!row && !ms.length) return;
          const ackBadge = row && row.ackedBy ? '<span class="optag hot">' + h(row.ackedBy) + ' 확인(' + h(row.ackedAt) + ')</span>' : '<span class="optag lock">미확인</span>';
          blocks.push('<div class="ho-hshift"><div class="ho-hshift-top"><b>' + sh + ' 인수인계</b>' + ackBadge + '</div>' +
            (ms.length ? '<ul class="ho-hul">' + ms.map(m => '<li>' + h(m.text) + (m.by || m.at ? '<span>' + h([m.by, m.at].filter(Boolean).join(' · ')) + '</span>' : '') + '</li>').join('') + '</ul>'
              : '<div style="font-size:12px;color:var(--muted)">전달 메모 없음</div>') + '</div>');
        });
        if (blocks.length) {
          const ymKey = day.slice(0, 7);
          const dNum = Number(day.slice(8, 10));
          const wNum = Math.ceil(dNum / 7);
          const wkKey = ymKey + '-W' + wNum;
          const mMap = byMon[ymKey] = byMon[ymKey] || {};
          (mMap[wNum] = mMap[wNum] || []).push('<div class="ho-hday"><div class="ho-hday-hd">' + h(day) + (day === o.day ? ' (오늘)' : '') + '</div>' + blocks.join('') + '</div>');
        }
      });
      const monKeys = Object.keys(byMon).sort((a, b) => a < b ? 1 : -1);
      const cards = monKeys.map((ymKey, idx) => {
        const mMap = byMon[ymKey];
        const wNums = Object.keys(mMap).map(Number).sort((a, b) => b - a);
        const dayTotal = wNums.reduce((s, w) => s + mMap[w].length, 0);
        const open = q ? true : (idx === 0 ? opsHoMonths[ymKey] !== false : opsHoMonths[ymKey] === true);
        const [my, mm] = ymKey.split('-');
        const lastD = new Date(Date.UTC(Number(my), Number(mm), 0)).getUTCDate();
        const weekCards = open ? wNums.map((w, wIdx) => {
          const list = mMap[w];
          const wkKey = ymKey + '-W' + w;
          const wOpen = q ? true : (idx === 0 && wIdx === 0 ? opsHoWeeks[wkKey] !== false : opsHoWeeks[wkKey] === true);
          const d1 = (w - 1) * 7 + 1, d2 = Math.min(w * 7, lastD);
          return '<div class="ho-wacc"><button type="button" class="ho-wacc-hd" onclick="opsHoWeekToggle(\'' + wkKey + '\')">' +
            '<span>' + w + '주차 (' + Number(mm) + '/' + d1 + '~' + Number(mm) + '/' + d2 + ' · ' + list.length + '일)</span>' +
            '<span>' + (wOpen ? '▾' : '▸') + '</span></button>' +
            (wOpen ? '<div class="ho-wacc-bd">' + list.join('') + '</div>' : '') + '</div>';
        }).join('') : '';
        return '<div class="ho-acc"><button type="button" class="ho-acc-hd" onclick="opsHoMonToggle(\'' + ymKey + '\')">' +
          '<span>' + Number(my) + '년 ' + Number(mm) + '월 (' + dayTotal + '일)</span>' +
          '<span>' + (open ? '▾' : '▸') + '</span></button>' +
          (open ? '<div class="ho-acc-bd">' + weekCards + '</div>' : '') + '</div>';
      }).join('');
      return '<div class="card"><div class="card-hd"><span>교대 인수인계 지난 내역</span><button type="button" class="btn sm" onclick="opsHoHistToggle()">‹ 오늘 인수인계</button></div>' +
        '<div style="padding:var(--sp-2) var(--sp-3);display:flex;gap:6px;flex-wrap:wrap;align-items:center;justify-content:space-between;border-bottom:1px solid var(--line2)">' +
        '<div class="seg ho-seg"><button type="button" class="' + (opsHoHistFilter === '전체' ? 'on' : '') + '" onclick="opsHoHistSetFilter(\'전체\')">전체</button>' +
        '<button type="button" class="' + (opsHoHistFilter === '주간' ? 'on' : '') + '" onclick="opsHoHistSetFilter(\'주간\')">주</button>' +
        '<button type="button" class="' + (opsHoHistFilter === '야간' ? 'on' : '') + '" onclick="opsHoHistSetFilter(\'야간\')">야</button></div>' +
        '<input class="inp" style="flex:1;min-width:160px;height:32px" placeholder="날짜·작성자·메모 검색" value="' + h(opsHoHistQ) + '" oninput="opsHoHistSearch(this.value)"></div>' +
        '<div style="padding:0 var(--sp-3) var(--sp-3)">' + (cards || '<div class="strow"><span class="fname"><small>조건에 맞는 인수인계 내역이 없습니다.</small></span></div>') + '</div></div>';
    }
    const cur = opsShift === '야간' ? (ho.night || {}) : (ho.day || {});
    const memos = opsParseMemos(cur.memo);
    const canEdit = opsCanEditHo();
    const autoText = {
      work: opsShift === '주간' ? '금일 주간작업 ' + (st.dayWork || 0) + '건 등록' : '금일 야간작업 ' + (st.nightWork || 0) + '건 등록',
      risk: '금일 위험작업신청서 ' + (st.risk || 0) + '건',
      defect: '3일 이내 처리기한 임박 하자 ' + (st.defect || 0) + '건',
      eh: '3일 이내 만료 예정 POPUP 필증 ' + (st.popup || 0) + '곳',
      memo: memos.length ? '직접 전달 메모 ' + memos.length + '건 등록됨' : '등록된 전달 메모 없음'
    };
    const editBox = (canEdit && opsHoEdit)
      ? '<div class="card" style="margin-bottom:var(--sp-2)"><div class="card-hd"><span>브리핑 항목 편집 (추가 · 삭제 · 표시)</span></div>' +
        cfg.map((x, i) => '<div class="strow"><span class="fname"><b>' + h(x.name) + '</b></span><button type="button" class="btn sm ' + (x.on ? 'pri' : '') + '" onclick="opsHoToggleItem(' + i + ')">' + (x.on ? '포함' : '제외') + '</button><button type="button" class="btn sm warn" onclick="opsHoDel(' + i + ')">삭제</button></div>').join('') +
        '<div class="strow"><input class="inp" id="opsHoNew" placeholder="새 브리핑 항목 이름" maxlength="30"><button type="button" class="btn sm pri" onclick="opsHoAdd()">+ 추가</button></div></div>'
      : '';
    const memoBox = '<div class="ho-mbox"><div class="ho-mhd"><span>' + opsShift + ' 직접 전달 메모 (' + memos.length + '건)</span></div>' +
      (memos.length ? memos.map((m, idx) => '<div class="ho-mrow"><div><div class="ho-mtxt">' + (idx + 1) + '. ' + h(m.text) + '</div>' +
        (m.by || m.at ? '<div class="ho-mmeta">' + h([m.by, m.at].filter(Boolean).join(' · ')) + '</div>' : '') +
        '</div><button type="button" class="ho-mdel" onclick="opsHoDelMemo(' + idx + ')" title="삭제">×</button></div>').join('')
        : '<div class="strow"><span class="fname"><small>아래 칸에 입력 후 + 버튼을 눌러 메모를 추가하세요.</small></span></div>') +
      '</div>';
    return '<div class="card"><div class="card-hd"><span class="ho-title"><b>교대 인수인계</b><small>' + h(o.day) + '</small></span><div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">' +
      '<div class="seg ho-seg"><button type="button" class="' + (opsShift === '주간' ? 'on' : '') + '" onclick="opsHoShift(\'주간\')">주</button><button type="button" class="' + (opsShift === '야간' ? 'on' : '') + '" onclick="opsHoShift(\'야간\')">야</button></div>' +
      '<button type="button" class="btn sm" onclick="opsHoHistToggle()">지난 내역</button>' +
      (canEdit ? '<button type="button" class="btn sm" onclick="opsHoEditToggle()">' + (opsHoEdit ? '편집 닫기' : '항목 편집') + '</button>' : '') + '</div></div>' +
      '<div style="padding:var(--sp-2) var(--sp-3)">' + editBox +
      cfg.filter(x => x.on && x.id !== 'memo').map(x => '<div class="strow"><span class="fname"><b>' + h(x.name) + '</b><small>' + h(autoText[x.id] || '직접 추가 항목') + '</small></span></div>').join('') +
      memoBox +
      '<div style="margin-top:var(--sp-2);display:flex;gap:6px;flex-wrap:wrap"><input class="inp" id="opsHoMemo" style="flex:1;min-width:180px" placeholder="' + opsShift + ' 전달 메모 입력" onkeydown="if(event.key===\'Enter\')opsHoAddMemo()">' +
      '<button type="button" class="btn sm" onclick="opsHoAddMemo()">+ 추가</button>' +
      '<button type="button" class="btn sm pri" onclick="opsHoSave(true)">' + (cur.ackedBy ? h(cur.ackedBy) + ' 확인(' + h(cur.ackedAt) + ')' : opsShift + ' 인수인계 확인') + '</button></div></div></div>';
  }
  if (opsActive === 'anomaly') {
    const list = o.anomalies || [];
    const radars = Array.isArray(o.fireRadar) ? o.fireRadar : [];
    const hist = Array.isArray(o.anomalyHistory) ? o.anomalyHistory : [];
    if (opsAnoHist) {
      const pendingRows = list.map(a => '<div class="strow"><span class="fname"><b><span class="optag' + (a.err ? ' err' : '') + '">' + h(a.cat) + '</span> ' + h(a.txt) + '</b><small>발생일 ' + h(o.day || '') + '</small></span>' +
        '<span class="optag lock">미확인</span>' +
        '<button type="button" class="btn sm pri" onclick="opsAckAnomaly(\'' + h(a.key) + '\')">확인함</button></div>').join('');
      const histRows = hist.map(x => '<div class="strow"><span class="fname"><b>' + (x.cat ? '<span class="optag">' + h(x.cat) + '</span> ' : '') + h(x.txt || x.key) + '</b>' +
        '<small>일자 ' + h(x.day) + (x.ackedAt ? ' · 확인시각 ' + h(x.ackedAt) : '') + '</small></span>' +
        '<span class="optag hot">' + h(x.ackedBy || '-') + ' 확인</span></div>').join('');
      return '<div class="card"><div class="card-hd"><span>이상징후 전체 리스트</span>' +
        '<button type="button" class="btn sm" onclick="opsAnoHistToggle()">‹ 미확인 목록</button></div>' +
        (pendingRows || histRows ? pendingRows + histRows : '<div class="strow"><span class="fname"><small>기록된 이상징후가 없습니다.</small></span></div>') + '</div>';
    }
    const frOrder = ['6F', '5F', '4F', '3F', '2F', '1F', 'B1', 'B2', 'POPUP'];
    const frGroups = {};
    radars.forEach(fr => {
      const fl = String(fr.floor || '기타').trim().toUpperCase() || '기타';
      (frGroups[fl] = frGroups[fl] || []).push(fr);
    });
    const frFloors = Object.keys(frGroups).sort((a, b) => {
      const ia = frOrder.indexOf(a), ib = frOrder.indexOf(b);
      if (ia >= 0 && ib >= 0) return ia - ib;
      if (ia >= 0) return -1;
      if (ib >= 0) return 1;
      return a.localeCompare(b, 'ko');
    });
    const radarCard = radars.length
      ? '<div class="card fr-card"><div class="card-hd"><span>화재 위험 통합 (' + radars.length + '건)</span><span class="optag hot">우선 확인</span></div>' +
        frFloors.map(fl => {
          const items = frGroups[fl];
          const isOpen = !!opsFrOpen[fl];
          const hiCnt = items.filter(x => x.level === '상').length;
          return '<div class="fr-acc' + (isOpen ? ' open' : '') + '">' +
            '<button type="button" class="fr-acc-hd" onclick="opsFrToggle(\'' + h(fl) + '\')">' +
              '<span class="fr-acc-l"><span class="fr-acc-arr">' + (isOpen ? '▾' : '▸') + '</span>' +
              '<span class="fr-acc-fl">' + h(fl) + '</span>' +
              '<span class="fr-acc-sub">' + (hiCnt ? '위험도 상 ' + hiCnt + '곳 포함' : '소화기 미점검') + '</span></span>' +
              '<span class="optag' + (hiCnt ? ' err' : '') + '">' + items.length + '건</span></button>' +
            (isOpen ? '<div class="fr-acc-body">' + items.map(fr =>
              '<div class="strow"><span class="fname"><b><span class="fr-lv' + (fr.level === '상' ? ' hi' : '') + '">위험도 ' + h(fr.level) + '</span>' + h(fr.store) + '</b>' +
              '<small>' + h((fr.reasons || []).join(' · ')) + '</small></span>' +
              '<button type="button" class="btn sm" onclick="opsOpenMapRisk(\'' + h(fr.floor) + '\',\'' + h(fr.store) + '\',\'' + h((fr.reasons || []).join('|')) + '\')">지도 보기 ›</button>' +
              '<button type="button" class="btn sm pri" onclick="opsAckAnomaly(\'' + h(fr.key) + '\')">확인함</button></div>').join('') + '</div>' : '') +
            '</div>';
        }).join('') + '</div>'
      : '';
    return radarCard + '<div class="card"><div class="card-hd"><span>오늘 확인이 필요한 이상 징후 (' + list.length + '건)</span>' +
      '<button type="button" class="btn sm" onclick="opsAnoHistToggle()">이상징후 리스트 보기</button></div>' +
      (list.length ? list.map(a => '<div class="strow"><span class="fname"><b><span class="optag' + (a.err ? ' err' : '') + '">' + h(a.cat) + '</span> ' + h(a.txt) + '</b></span>' +
        '<button type="button" class="btn sm" onclick="opsGo(\'' + a.go + '\')">보기 ›</button>' +
        '<button type="button" class="btn sm pri" onclick="opsAckAnomaly(\'' + h(a.key) + '\')">확인함</button></div>').join('')
      : '<div class="strow"><span class="fname"><small>현재 확인이 필요한 이상 징후가 없습니다.</small></span></div>') + '</div>';
  }
  if (opsActive === 'month') {
    const mc = o.monthClose || {};
    const cutoff = mc.cutoffDate || mc.closeDate || '';
    const start = mc.startDate || mc.openDate || '';
    const mcRange = cutoff ? ('수집 기준일: ' + h(cutoff) + ' (말일 1일 전)') : '매월 말일 1일 전 기준 수집';
    const rangeSub = (start && cutoff) ? (h(start) + ' ~ ' + h(cutoff) + ' 기준') : '말일 1일 전 기준';
    const td = rwToday();
    const [ty, tm] = td.slice(0, 7).split('-').map(Number);
    const pd = new Date(Date.UTC(ty, tm - 2, 1));
    const prevYm = pd.getUTCFullYear() + '-' + String(pd.getUTCMonth() + 1).padStart(2, '0');
    return '<div class="card"><div class="card-hd"><span>' + h(mc.ym || '') + ' 월말 결산 보고서</span><span class="optag">' + mcRange + '</span></div>' +
      '<div class="strow"><span class="fname"><b>월간 안전·예방 성과 보고서 (PDF)</b><small>' + rangeSub + ' · 점검률 · 위험시정 · 종이절감</small></span><button type="button" class="btn sm pri" onclick="openMonthlyReport()">열기 ›</button></div>' +
      '<div class="strow"><span class="fname"><b>수도계량기 검침표 (PDF)</b><small>지난달(' + h(prevYm) + ') 월말 검침표 PDF 바로 열기</small></span><button type="button" class="btn sm" onclick="openMtLastMonthFile(\'water\')">열기 ›</button></div>' +
      '<div class="strow"><span class="fname"><b>전기계량기 검침 (엑셀)</b><small>지난달(' + h(prevYm) + ') 월말 검침표 엑셀 바로 받기</small></span><button type="button" class="btn sm" onclick="openMtLastMonthFile(\'elec\')">열기 ›</button></div>' +
      '<div class="strow"><span class="fname"><b>AHU·온습도·공조기 리포트</b><small>' + rangeSub + ' · AHU 기록 ' + (mc.ahu || 0) + '일</small></span><button type="button" class="btn sm" onclick="openRep(\'hvac\')">열기 ›</button></div></div>';
  }
  if (opsActive === 'repeat') {
    const top = o.repeatTop5 || [];
    return '<div class="card"><div class="card-hd"><span>최근 90일 반복 고장·작업 TOP 5</span><button type="button" class="btn sm pri" onclick="openRca()">근본원인(RCA) 관리 ›</button></div>' +
      (top.length ? top.map((x, i) => '<div class="strow" style="align-items:flex-start"><span class="fname"><b>' + (i + 1) + '. ' + h(x.name) + ' (' + x.cnt + '건)</b><small>' + (x.logs || []).map(h).join('<br>') + '</small></span></div>').join('')
      : '<div class="strow"><span class="fname"><small>최근 90일 기록이 없습니다.</small></span></div>') + '</div>';
  }
  return '';
}

function renderMainOps() {
  if (!window.WS_API) return '';
  const o = S.ops;
  const anoN = (o && Array.isArray(o.anomalies) ? o.anomalies.length : 0) + (o && Array.isArray(o.fireRadar) ? o.fireRadar.length : 0);
  const mc = (o && o.monthClose) || {};
  const mcBadge = '<span class="optag">' + (mc.cutoffDate ? h(mc.cutoffDate.slice(5)) + ' 기준' : '상시 열람') + '</span>';

  const opsBtns = '<div class="ops4">' +
    '<button type="button" class="opbtn' + (opsActive === 'handover' ? ' on' : '') + '" onclick="opsToggle(\'handover\')"><span class="opbtn-l"><span class="opbtn-ico">📋</span><span><b>교대 인수인계</b><small>주·야간 브리핑</small></span></span><span class="optag">오늘</span></button>' +
    '<button type="button" class="opbtn' + (opsActive === 'anomaly' ? ' on' : '') + '" onclick="opsToggle(\'anomaly\')"><span class="opbtn-l"><span class="opbtn-ico">🚨</span><span><b>이상징후 유무</b><small>소화기 미완료·위험도</small></span></span><span class="optag' + (anoN ? ' err' : '') + '">' + anoN + '건</span></button>' +
    '<button type="button" class="opbtn' + (opsActive === 'month' ? ' on' : '') + '" onclick="opsToggle(\'month\')"><span class="opbtn-l"><span class="opbtn-ico">📊</span><span><b>월말 결산</b><small>상시 열람 · 말일 1일 전</small></span></span>' + mcBadge + '</button>' +
    '<button type="button" class="opbtn' + (opsActive === 'repeat' ? ' on' : '') + '" onclick="opsToggle(\'repeat\')"><span class="opbtn-l"><span class="opbtn-ico">🔧</span><span><b>반복고장</b><small>90일 TOP 5</small></span></span><span class="optag">조회</span></button>' +
    '</div>';

  // 8번 외부업체 작업 현황 캘린더 & 금일 작업 예정 현황
  const ym = (o && o.ym) || rwToday().slice(0, 7);
  const [yy, mm] = ym.split('-').map(Number);
  const firstDow = new Date(Date.UTC(yy, mm - 1, 1)).getUTCDay();
  const lastDay = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  const calList = ((o && o.calendar) || []).filter(ev => ev.type !== '위험');
  const dwList = (o && o.dwSchedules) || [];
  const byDay = {};
  calList.forEach(ev => { (byDay[ev.day] = byDay[ev.day] || []).push(ev); });
  const todayStr = rwToday();
  const selD = opsCalSel || (o && o.day) || todayStr;
  const selEvs = byDay[selD] || [];

  const slots = [];
  for (let i = 0; i < firstDow; i++) slots.push(null);
  for (let d = 1; d <= lastDay; d++) slots.push(d);
  while (slots.length % 7 !== 0) slots.push(null);

  const weekRows = [];
  for (let i = 0; i < slots.length; i += 7) {
    const wk = slots.slice(i, i + 7);
    const daysHtml = wk.map((d, idx) => {
      if (!d) return '<div class="op-cald empty"></div>';
      const ds = ym + '-' + String(d).padStart(2, '0'), evs = byDay[ds] || [];
      const isToday = ds === todayStr, hasDanger = evs.some(x => x.type === '위험');
      const revs = dwList.filter(s => s.review === ds);
      const fires = dwList.filter(s => s.fire === ds);
      const badges = [
        evs.length ? '<span class="op-cnt' + (hasDanger ? ' hot' : '') + '">' + evs.length + '건</span>' : '',
        ...revs.map(s => '<span class="op-dwchip rev" title="도면협의 검토일">검토·' + h(s.tenant || s.name) + '</span>'),
        ...fires.map(s => '<span class="op-dwchip fire" title="소방 점검 예정일">소방·' + h(s.tenant || s.name) + '</span>')
      ].filter(Boolean).join('');
      const cls = 'op-cald' + (idx === 0 ? ' sun' : '') + (isToday ? ' today' : '') + (ds === selD ? ' on' : '');
      return '<button type="button" class="' + cls + '" onclick="opsCalSelect(\'' + ds + '\')">' +
        '<span class="op-caltop"><b>' + d + '</b>' + (isToday ? '<span class="op-today">오늘</span>' : '') + '</span>' +
        '<span class="op-cbadges">' + badges + '</span></button>';
    }).join('');

    const valid = wk.filter(Boolean);
    const wMinStr = ym + '-' + String(valid[0]).padStart(2, '0');
    const wMaxStr = ym + '-' + String(valid[valid.length - 1]).padStart(2, '0');
    const spans = dwList.filter(s => !s.done && s.start && (s.end || s.start) >= todayStr && (s.end || s.start) >= wMinStr && s.start <= wMaxStr);
    const lanesHtml = spans.length ? '<div class="op-lanes">' + spans.map(s => {
      const sStart = s.start < wMinStr ? wMinStr : s.start;
      const sEndRaw = s.end || s.start;
      const sEnd = sEndRaw > wMaxStr ? wMaxStr : sEndRaw;
      const d1 = Number(sStart.slice(8, 10)), d2 = Number(sEnd.slice(8, 10));
      const c1 = wk.indexOf(d1) + 1, c2 = wk.indexOf(d2) + 1;
      if (c1 < 1 || c2 < c1) return '';
      const contL = s.start < wMinStr, contR = sEndRaw > wMaxStr;
      return '<div class="op-lane"><button type="button" class="op-span' + (s.done ? ' done' : '') + '" onclick="openCs()" style="grid-column:' + c1 + ' / span ' + (c2 - c1 + 1) + '" title="' + h(s.name) + ' 공사기간 (' + h(s.start) + '~' + h(sEndRaw) + ')' + (s.done ? ' · 공사완료' : '') + '">' +
        '<span class="op-sline' + (contL ? ' cont-l' : '') + (contR ? ' cont-r' : '') + '"></span>' +
        (contL ? '' : '<span class="op-scap-l"></span>') +
        (contR ? '' : '<span class="op-scap-r"></span>') +
        '<span class="op-sbox">' + h(s.name) + '</span></button></div>';
    }).join('') + '</div>' : '';

    weekRows.push('<div class="op-calw"><div class="op-caldays">' + daysHtml + '</div>' + lanesHtml + '</div>');
  }

  const selRevs = dwList.filter(s => s.review === selD);
  const selFires = dwList.filter(s => s.fire === selD);
  const selWorks = dwList.filter(s => !s.done && s.start && (s.end || s.start) >= todayStr && selD >= s.start && selD <= (s.end || s.start));
  const dwBoard = [
    ...selRevs.map(s => '<div class="strow"><span class="fname"><b>' + h(s.name) + '</b><small>도면협의 검토일' + (s.co ? ' · ' + h(s.co) : '') + '</small></span><span class="op-dwchip rev">검토일</span></div>'),
    ...selFires.map(s => '<div class="strow"><span class="fname"><b>' + h(s.name) + '</b><small>소방 점검 예정일' + (s.co ? ' · ' + h(s.co) : '') + '</small></span><span class="op-dwchip fire">소방예정</span></div>'),
    ...selWorks.map(s => '<div class="strow"><span class="fname"><b>' + h(s.name) + '</b><small>공사기간 (' + h(s.start) + '~' + h(s.end || s.start) + ')' + (s.co ? ' · ' + h(s.co) : '') + '</small></span><span class="optag">공사중</span></div>')
  ].join('');
  const workBoard = selEvs.map(e => '<div class="strow"><span class="fname"><b>' + h(e.fl) + ' · ' + h(e.co) + '</b><small>' + h(e.desc) + '</small></span><span class="optag' + (e.type === '위험' ? ' hot' : '') + '">' + h(e.type) + '</span></div>').join('');
  const boardCnt = selEvs.length + selRevs.length + selFires.length;

  const calHtml = '<div class="op-calwrap">' +
    '<div class="card"><div class="card-hd op-calhead"><span>' + yy + '년 ' + mm + '월</span>' +
      '<div class="op-calnav"><button type="button" class="btn sm" onclick="opsCalMove(-1)" title="이전 달">‹</button>' +
      '<button type="button" class="btn sm" onclick="opsCalToday()">오늘</button>' +
      '<button type="button" class="btn sm" onclick="opsCalMove(1)" title="다음 달">›</button></div></div>' +
      '<div class="op-caldow">' + ['일', '월', '화', '수', '목', '금', '토'].map(w => '<div class="op-calh">' + w + '</div>').join('') + '</div>' +
      weekRows.join('') +
      '<div class="op-calleg"><span><span class="op-cnt">15건</span> 일반</span>' +
      '<span><span class="op-today">오늘</span> 오늘</span>' +
      '<span><span class="op-legspan"><span class="op-sbox">현장명</span></span> 공사기간</span>' +
      '<span><span class="op-dwchip rev">검토·매장</span> 검토일</span>' +
      '<span><span class="op-dwchip fire">소방·매장</span> 소방예정</span></div></div>' +
    '<div class="card"><div class="card-hd op-boardhead"><span>금일 작업 예정 현황</span></div>' +
      (dwBoard ? '<div class="op-bsec">도면협의 일정 (' + h(selD) + ')</div>' + dwBoard : '') +
      (workBoard ? '<div class="op-bsec">시설팀 업무 예정</div>' + workBoard : '') +
      (!dwBoard && !workBoard ? '<div class="strow"><span class="fname"><small>해당 날짜에 등록된 일정이 없습니다.</small></span></div>' : '') +
    '</div></div>';

  return opsBtns + renderOpsPanel() + calHtml;
}
