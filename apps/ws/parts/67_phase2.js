/* ── 2단계 개선: 6번 열화상 R·S·T·N 상간 온도 추이 + FLIR/PDF · 8번 매장별 통합 디지털 폴더 ── */
let thTrendPanel = '';
let stFolderSel = '';
let stFolderTab = 'dw';
let stFolderQ = '';

async function openThTrend() {
  S.thtrend = null;
  go('thtrend');
  try {
    const r = await run('thermalList', S.token);
    if (r && r.ok) {
      S.thtrend = { rows: r.rows || [] };
      if (!thTrendPanel && S.thtrend.rows.length) thTrendPanel = S.thtrend.rows[0].panel;
    } else {
      S.thtrend = { rows: [] };
    }
  } catch (e) { S.thtrend = { rows: [] }; }
  if (S.view === 'thtrend') render();
}

function thTrendPick(p) { thTrendPanel = p; render(); }

function thTrendDlg() {
  const ym = rwToday().slice(0, 7);
  dialog('<h2 class="ehdh">열화상 R·S·T·N 측정값 추가</h2>' +
    '<label class="ehf">측정 연월 (YYYY-MM)<input id="thYm" class="inp" value="' + h(ym) + '" maxlength="7"></label>' +
    '<label class="ehf">분전반명<input id="thPanel" class="inp" placeholder="예: B1F LV-3 메인 분전반" value="' + h(thTrendPanel || '') + '"></label>' +
    '<label class="ehf">층<input id="thFloor" class="inp" placeholder="예: B1F" maxlength="10"></label>' +
    '<div style="display:grid;grid-template-columns:repeat(2,1fr);gap:8px">' +
      '<label class="ehf">R상 (°C)<input id="thR" class="inp" inputmode="decimal" placeholder="40.1"></label>' +
      '<label class="ehf">S상 (°C)<input id="thS" class="inp" inputmode="decimal" placeholder="39.8"></label>' +
      '<label class="ehf">T상 (°C)<input id="thT" class="inp" inputmode="decimal" placeholder="54.2"></label>' +
      '<label class="ehf">N상 (°C)<input id="thN" class="inp" inputmode="decimal" placeholder="38.9"></label>' +
    '</div>' +
    '<label class="ehf">FLIR 리포트 파일명<input id="thFlir" class="inp" placeholder="예: LV3_202701.atr"></label>' +
    '<div id="thM" class="ehmsg" role="alert"></div>' +
    '<div class="ehda"><button class="btn big" style="flex:1" onclick="closeDialog()">취소</button><button class="btn big pri" style="flex:2" onclick="thTrendSaveGo()">저장</button></div>');
}

async function thTrendSaveGo() {
  const d = {
    ym: $('thYm').value.trim(), panel: $('thPanel').value.trim(), floor: $('thFloor').value.trim(),
    r: $('thR').value.trim(), s: $('thS').value.trim(), t: $('thT').value.trim(), n: $('thN').value.trim(),
    flir: $('thFlir').value.trim()
  };
  try {
    const res = await run('thermalSave', S.token, d);
    if (!res.ok) { $('thM').textContent = res.error; return; }
    thTrendPanel = d.panel;
    closeDialog();
    toast('열화상 R·S·T·N 측정값을 저장했습니다');
    openThTrend();
  } catch (e) { $('thM').textContent = e.message || '저장 실패'; }
}

async function thTrendImport(inp) {
  const f = inp && inp.files && inp.files[0];
  if (!f) return;
  try {
    const txt = await f.text();
    let rows = [];
    if (f.name.toLowerCase().endsWith('.json')) {
      const j = JSON.parse(txt);
      rows = Array.isArray(j) ? j : (Array.isArray(j.rows) ? j.rows : []);
    } else {
      const lines = txt.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
      lines.forEach((ln, idx) => {
        const c = ln.split(',').map(x => x.trim());
        if (idx === 0 && !/^\d{4}-/.test(c[0])) return;
        if (c.length >= 6) rows.push({ ym: c[0], panel: c[1], floor: c[2] || '', r: c[3], s: c[4], t: c[5], n: c[6] || c[5], flir: c[7] || f.name });
      });
    }
    if (!rows.length) return toast('가져올 R·S·T·N 측정 행이 없습니다');
    const res = await run('thermalSave', S.token, { rows });
    if (!res.ok) return toast(res.error);
    toast(res.saved + '건의 열화상 데이터를 불러왔습니다');
    openThTrend();
  } catch (e) { toast('리포트 파일 읽기 실패'); }
  inp.value = '';
}

function thTrendPrint(panel, rows) {
  const w = window.open('', '_blank', 'width=860,height=1000');
  if (!w) return toast('팝업 차단을 해제해 주세요');
  w.document.write('<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>' + h(panel) + ' 열화상 R·S·T·N 비교 리포트</title>' +
    '<style>body{font-family:"Malgun Gothic",sans-serif;margin:28px;color:#18202B}h1{margin:0 0 6px;font-size:19px;color:#1E3A5F}p{margin:0 0 14px;color:#5F6B7A;font-size:12px}' +
    'table{width:100%;border-collapse:collapse;font-size:13px}th,td{border:1px solid #D8DDE5;padding:8px 10px;text-align:center}th{background:#F1F4F8;color:#1E3A5F}.err{color:#B42318;font-weight:700}@media print{button{display:none}}</style></head><body>' +
    '<h1>열화상 R·S·T·N 상간 온도 비교 리포트 · ' + h(panel) + '</h1><p>업무지원앱 자동 생성 PDF · 출력일 ' + rwToday() + '</p>' +
    '<table><thead><tr><th>측정 연월</th><th>R상</th><th>S상</th><th>T상</th><th>N상</th><th>상간차(ΔT)</th><th>FLIR 원본</th></tr></thead><tbody>' +
    rows.map(x => '<tr><td>' + h(x.ym) + '</td><td>' + x.r + '°C</td><td>' + x.s + '°C</td><td>' + x.t + '°C</td><td>' + x.n + '°C</td><td class="' + (Number(x.delta) >= 10 ? 'err' : '') + '">' + x.delta + '°C</td><td>' + h(x.flir || '-') + '</td></tr>').join('') +
    '</tbody></table><div style="margin-top:16px"><button onclick="window.print()">인쇄 / PDF 저장</button></div></body></html>');
  w.document.close();
}

function renderThTrend() {
  if (!S.thtrend) return topbar('점검 ›', '열화상 R·S·T·N 온도 추이') + '<div class="wrap" style="text-align:center;padding:var(--sp-8)"><span class="spin" style="color:var(--blue)"></span></div>';
  const all = S.thtrend.rows || [];
  const panels = Array.from(new Set(all.map(x => x.panel)));
  if (!panels.includes(thTrendPanel)) thTrendPanel = panels[0] || '';
  const rows = all.filter(x => x.panel === thTrendPanel);
  let chart = '<div class="strow"><span class="fname"><small>등록된 열화상 R·S·T·N 측정 데이터가 없습니다. [+ 측정값 입력] 또는 리포트 파일을 불러오세요.</small></span></div>';
  if (rows.length) {
    const minT = 20, maxT = 70, cols = { r: '#1E3A5F', s: '#2563EB', t: '#B42318', n: '#5F6B7A' };
    const xAt = i => rows.length === 1 ? 240 : 45 + Math.round((i / (rows.length - 1)) * 410);
    const yAt = v => Math.round(130 - ((Math.min(maxT, Math.max(minT, Number(v))) - minT) / (maxT - minT)) * 100);
    const line = k => '<polyline fill="none" stroke="' + cols[k] + '" stroke-width="2.2" points="' + rows.map((r, i) => xAt(i) + ',' + yAt(r[k])).join(' ') + '"/>' +
      rows.map((r, i) => '<circle cx="' + xAt(i) + '" cy="' + yAt(r[k]) + '" r="3.5" fill="' + cols[k] + '"/>').join('');
    const svg = '<svg viewBox="0 0 500 155" style="width:100%;max-width:580px;border:1px solid var(--line2);background:#fff;display:block;margin-bottom:10px">' +
      '<line x1="30" y1="' + yAt(50) + '" x2="470" y2="' + yAt(50) + '" stroke="#D8DDE5" stroke-dasharray="4 3"/>' +
      line('r') + line('s') + line('t') + line('n') +
      rows.map((r, i) => '<text x="' + (xAt(i) - 18) + '" y="148" font-size="10" fill="#5F6B7A">' + h(r.ym) + '</text>').join('') + '</svg>';
    chart = '<div style="padding:var(--sp-3)">' +
      '<div class="p2-leg"><span><i style="background:#1E3A5F"></i>R상</span><span><i style="background:#2563EB"></i>S상</span><span><i style="background:#B42318"></i>T상</span><span><i style="background:#5F6B7A"></i>N상</span></div>' +
      svg +
      '<div style="overflow-x:auto"><table class="p2-tbl"><thead><tr><th>월</th><th>R</th><th>S</th><th>T</th><th>N</th><th>ΔT</th><th>FLIR</th></tr></thead><tbody>' +
      rows.map(r => '<tr><td><b>' + h(r.ym) + '</b></td><td>' + r.r + '°C</td><td>' + r.s + '°C</td><td>' + r.t + '°C</td><td>' + r.n + '°C</td>' +
        '<td class="' + (Number(r.delta) >= 10 ? 'errtxt' : '') + '">' + r.delta + '°C</td><td>' + h(r.flir || '-') + '</td></tr>').join('') +
      '</tbody></table></div></div>';
  }
  return topbar('점검 ›', '열화상 R·S·T·N 온도 추이') + '<div class="wrap list">' +
    '<div class="card"><div class="card-hd"><span>분전반별 R·S·T·N 상간 온도 비교</span><div style="display:flex;gap:6px;flex-wrap:wrap">' +
      '<button type="button" class="btn sm pri" onclick="thTrendDlg()">+ 측정값 입력</button>' +
      '<label class="btn sm" style="display:inline-flex;align-items:center;cursor:pointer">리포트 불러오기<input type="file" accept=".csv,.json" hidden onchange="thTrendImport(this)"></label>' +
      (rows.length ? '<button type="button" class="btn sm" onclick="thTrendPrint(\'' + h(thTrendPanel) + '\',S.thtrend.rows.filter(x=>x.panel===\'' + h(thTrendPanel) + '\'))">PDF 비교표</button>' : '') +
    '</div></div>' +
    (panels.length ? '<div style="padding:var(--sp-2) var(--sp-3);border-bottom:1px solid var(--line2)"><select class="inp" onchange="thTrendPick(this.value)">' +
      panels.map(p => '<option value="' + h(p) + '"' + (p === thTrendPanel ? ' selected' : '') + '>' + h(p) + '</option>').join('') + '</select></div>' : '') +
    chart + '</div></div>';
}

async function openStFolder() {
  S.stfolder = null;
  go('stfolder');
  try {
    const r = await run('storeFolderList', S.token, stFolderQ);
    S.stfolder = (r && r.ok) ? r : { dw: [], cs: [], df: [], cad: [] };
  } catch (e) { S.stfolder = { dw: [], cs: [], df: [], cad: [] }; }
  if (S.view === 'stfolder') render();
}

function stFolderPick(name) { stFolderSel = name; render(); }
function stFolderSetTab(t) { stFolderTab = t; render(); }
function stFolderSearch(v) { stFolderQ = v; render(); }

function renderStFolder() {
  if (!S.stfolder) return topbar('점검 ›', '매장별 통합 디지털 폴더') + '<div class="wrap" style="text-align:center;padding:var(--sp-8)"><span class="spin" style="color:var(--blue)"></span></div>';
  const d = S.stfolder, dw = d.dw || [], cs = d.cs || [], df = d.df || [], cad = d.cad || [];
  const names = [];
  const seen = {};
  const addName = nm => { const k = String(nm || '').trim(); if (k && !seen[k]) { seen[k] = 1; names.push(k); } };
  dw.forEach(x => addName(x.name || x.tenant));
  cs.forEach(x => addName(x.name));
  df.forEach(x => addName(x.store));
  const q = String(stFolderQ || '').trim().toLowerCase();
  const filtered = q ? names.filter(n => n.toLowerCase().includes(q)) : names;
  if (!stFolderSel || !filtered.includes(stFolderSel)) stFolderSel = filtered[0] || '';
  const norm = s => String(s || '').replace(/\s+/g, '').toLowerCase();
  const keyN = norm(stFolderSel);
  const myDw = dw.find(x => norm(x.name) === keyN || (x.tenant && keyN.includes(norm(x.tenant))));
  const myCs = cs.filter(x => norm(x.name) === keyN || (myDw && x.dwStoreId === myDw.id));
  const myDf = df.filter(x => norm(x.store) === keyN || (myDw && myDw.tenant && norm(x.store).includes(norm(myDw.tenant))));
  const myCad = cad.filter(x => !keyN || norm(x.title).includes(keyN) || (myDw && myDw.tenant && norm(x.title).includes(norm(myDw.tenant))));
  const dwDocs = myDw ? (myDw.docs || []) : [];
  const csDocs = myCs.flatMap(x => x.docs || []);
  const badSum = csDocs.reduce((s, x) => s + (Number(x.bad) || 0), 0);
  const docsMap = { dw: dwDocs, cs: csDocs, df: myDf, cad: myCad };
  const curList = docsMap[stFolderTab] || [];

  const steps = '<div class="p2-steps">' +
    '<div class="p2-step' + (dwDocs.length ? ' done' : '') + '">1. 도면협의 ' + dwDocs.length + '건</div>' +
    '<div class="p2-step' + (myCad.length ? ' done' : '') + '">2. 도면파일 ' + myCad.length + '건</div>' +
    '<div class="p2-step' + (badSum > 0 ? ' warn' : (csDocs.length ? ' done' : '')) + '">3. 공사장 미흡 ' + badSum + '</div>' +
    '<div class="p2-step' + (myDf.length ? ' warn' : ' done') + '">4. 하자 ' + myDf.length + '건</div>' +
    '<div class="p2-step' + (dwDocs.length && badSum === 0 && myDf.length === 0 ? ' done' : '') + '">5. 오픈 준비</div></div>';

  return topbar('점검 ›', '매장별 통합 디지털 폴더') + '<div class="wrap list">' +
    '<div class="card"><div class="card-hd"><span>매장 선택 (' + filtered.length + '곳)</span></div>' +
      '<div style="padding:var(--sp-2) var(--sp-3);display:flex;gap:8px;flex-wrap:wrap">' +
        '<input class="inp" style="flex:1;min-width:160px" placeholder="매장명 검색" value="' + h(stFolderQ) + '" oninput="stFolderSearch(this.value)">' +
        (filtered.length ? '<select class="inp" style="flex:1;min-width:180px" onchange="stFolderPick(this.value)">' +
          filtered.map(n => '<option value="' + h(n) + '"' + (n === stFolderSel ? ' selected' : '') + '>' + h(n) + '</option>').join('') + '</select>' : '') +
      '</div></div>' +
    (stFolderSel ? '<div class="card"><div class="card-hd"><span>' + h(stFolderSel) + ' 통합 문서 폴더</span></div>' +
      '<div style="padding:var(--sp-3)">' + steps +
      '<div class="p2-ftabs">' +
        '<button type="button" class="btn sm' + (stFolderTab === 'dw' ? ' pri' : '') + '" onclick="stFolderSetTab(\'dw\')">도면협의서 (' + dwDocs.length + ')</button>' +
        '<button type="button" class="btn sm' + (stFolderTab === 'cs' ? ' pri' : '') + '" onclick="stFolderSetTab(\'cs\')">공사장 점검 (' + csDocs.length + ')</button>' +
        '<button type="button" class="btn sm' + (stFolderTab === 'df' ? ' pri' : '') + '" onclick="stFolderSetTab(\'df\')">하자 점검 (' + myDf.length + ')</button>' +
        '<button type="button" class="btn sm' + (stFolderTab === 'cad' ? ' pri' : '') + '" onclick="stFolderSetTab(\'cad\')">매장 도면파일 (' + myCad.length + ')</button>' +
      '</div>' +
      '<div class="card" style="border-color:var(--line2)">' +
        (curList.length ? curList.map(it => '<div class="strow"><span class="fname"><b>' + h(it.title) + '</b><small>' + h(it.meta || '') + '</small></span>' +
          (it.url ? '<a class="btn sm" href="' + h(it.url) + '" target="_blank" rel="noopener">열기</a>' : '<span class="optag">기록됨</span>') + '</div>').join('')
          : '<div class="strow"><span class="fname"><small>해당 폴더에 등록된 문서가 없습니다.</small></span></div>') +
      '</div></div></div>' : '') +
    '</div>';
}
