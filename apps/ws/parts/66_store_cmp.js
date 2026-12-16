
/* ── 매장명 비교·수정 (점검 메뉴 맨 아래, PC 전용): ① 지도앱 엑셀(기준) ② 전열필증 엑셀 ③ 앱 전열필증 DB ④ 열화상 리포트(선택) ── */
const SCMP_FLOORS = ['B3', 'B2', 'B1', '1F', '2F', '3F', '4F', '5F', '6F', '팝업'];
function scmpFloorNorm(s) {
  const t = String(s || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!t) return '';
  if (/팝업|POPUP/.test(t)) return '팝업';
  const bm = t.match(/^(?:지하|B)([1-3])(?:층|F)?$/);
  if (bm) return 'B' + bm[1];
  const fm = t.match(/^([1-6])(?:층|F)$/);
  if (fm) return fm[1] + 'F';
  return '';
}
function scmpNorm(s) {
  return String(s || '').replace(/\(주\)|주식회사|㈜/g, '').replace(/[\s\-_·.,/()[\]]+/g, '').toLowerCase();
}
function scmpFindCol(rows, pats) {
  for (let r = 0; r < Math.min(rows.length, 8); r++) {
    const row = rows[r] || [];
    for (let c = 0; c < row.length; c++) {
      const v = String(row[c] || '').replace(/\s+/g, '');
      if (pats.some(p => p.test(v))) return { headerRow: r, col: c };
    }
  }
  return null;
}
function scmpLoadJsZip() {
  if (window.JSZip) return Promise.resolve();
  return new Promise((ok, fail) => {
    const sc = document.createElement('script');
    sc.src = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';
    sc.onload = ok; sc.onerror = () => fail(new Error('JSZip을 불러오지 못했습니다'));
    document.head.appendChild(sc);
  });
}
function scmpInit() {
  if (!S.scmp) S.scmp = { mapFile: null, ehFile: null, ehDb: { loaded: false, loading: false, err: '', rows: [] }, thFile: null, floor: 'ALL', filter: 'all', q: '', sel: {}, busy: false, rowsCache: null };
  return S.scmp;
}
async function openScmp() {
  const st = scmpInit();
  go('scmp');
  if (!st.ehDb.loaded && !st.ehDb.loading) await scmpLoadDb();
}
async function scmpLoadDb() {
  const st = scmpInit();
  st.ehDb.loading = true; st.ehDb.err = ''; render();
  try {
    const r = await call('ehList', '1F');
    const list = (r && r.names ? r.names : []).map(x => ({
      floor: scmpFloorNorm(x[0]) || String(x[0] || ''),
      origName: String(x[1] || '').trim(),
      curName: String(x[1] || '').trim(),
      id: String(x[2] || '')
    })).filter(x => x.id && x.origName);
    st.ehDb = { loaded: true, loading: false, err: '', rows: list };
    st.rowsCache = null;
  } catch (e) {
    st.ehDb.loading = false; st.ehDb.err = e.message || '전열필증 DB를 불러오지 못했습니다';
  }
  render();
}
async function scmpPickMap(inp) {
  const f = inp && inp.files && inp.files[0]; if (!f) return;
  try {
    await loadXlsx();
    const wb = XLSX.read(await f.arrayBuffer(), { type: 'array' });
    const rows = [], seen = {};
    wb.SheetNames.forEach(sn => {
      const fl = scmpFloorNorm(sn); if (!fl) return;
      const aoa = XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, raw: false, defval: '' });
      const hit = scmpFindCol(aoa, [/^매장명$/, /^매장$/, /^상호/, /^점포/]);
      if (!hit) return;
      for (let r = hit.headerRow + 1; r < aoa.length; r++) {
        const name = String((aoa[r] || [])[hit.col] || '').trim();
        if (!name || /^(합계|총계|소계|매장명)$/.test(name)) continue;
        const k = fl + '|' + name;
        if (!seen[k]) { seen[k] = 1; rows.push({ floor: fl, name }); }
      }
    });
    if (!rows.length) { toast('지도 엑셀에서 층 시트와 매장명 열을 찾지 못했습니다.'); return; }
    const st = scmpInit();
    st.mapFile = { name: f.name, rows };
    st.rowsCache = null; st.sel = {};
    toast('지도 엑셀 불러옴 (' + rows.length + '곳)');
    render();
  } catch (e) { toast('지도 엑셀 읽기 오류: ' + (e.message || e)); }
  finally { inp.value = ''; }
}
async function scmpPickEh(inp) {
  const f = inp && inp.files && inp.files[0]; if (!f) return;
  try {
    await loadXlsx();
    const wb = XLSX.read(await f.arrayBuffer(), { type: 'array' });
    const rows = [], byKey = {};
    wb.SheetNames.forEach(sn => {
      const fl = scmpFloorNorm(sn); if (!fl) return;
      const ws = wb.Sheets[sn];
      const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });
      const hit = scmpFindCol(aoa, [/^매장명$/, /^사용장소$/, /^매장$/, /^상호/]);
      if (!hit) return;
      for (let r = hit.headerRow + 1; r < aoa.length; r++) {
        const name = String((aoa[r] || [])[hit.col] || '').trim();
        if (!name || /^(합계|총계|소계|매장명|사용장소)$/.test(name)) continue;
        const k = fl + '|' + name;
        if (!byKey[k]) {
          byKey[k] = { floor: fl, origName: name, curName: name, cells: [] };
          rows.push(byKey[k]);
        }
        byKey[k].cells.push({ sheetName: sn, r, c: hit.col });
      }
    });
    if (!rows.length) { toast('전열필증 엑셀에서 층 시트와 매장명 열을 찾지 못했습니다.'); return; }
    const st = scmpInit();
    st.ehFile = { name: f.name, wb, rows };
    st.rowsCache = null; st.sel = {};
    toast('전열필증 엑셀 불러옴 (' + rows.length + '곳)');
    render();
  } catch (e) { toast('전열필증 엑셀 읽기 오류: ' + (e.message || e)); }
  finally { inp.value = ''; }
}
function scmpParsePhotoName(fname) {
  const base = String(fname || '').replace(/\.[^.]+$/, '');
  const fm = base.match(/(B[1-3]F?|지하[1-3]층?|[1-6][F층]|팝업)/i);
  const fl = fm ? scmpFloorNorm(fm[1]) : '';
  const cleaned = base.replace(/(B[1-3]F?|지하[1-3]층?|[1-6][F층]|팝업)/ig, '').replace(/(일반|비상|열화상|실화상|EPS|분전반|전열|\d{6,8})/ig, '').replace(/[_\-]+/g, ' ').trim();
  return { floor: fl, name: cleaned || base };
}
async function scmpPickThermal(inp) {
  const files = inp && inp.files ? Array.from(inp.files) : []; if (!files.length) return;
  try {
    const items = [], seen = {};
    const addItem = (floor, name, src) => {
      const nm = String(name || '').trim(); if (!nm) return;
      const k = (floor || '') + '|' + nm;
      if (!seen[k]) { seen[k] = 1; items.push({ floor: floor || '', name: nm, src }); }
    };
    for (const f of files) {
      const ext = (f.name.split('.').pop() || '').toLowerCase();
      if (ext === 'xlsx' || ext === 'xls' || ext === 'csv') {
        await loadXlsx();
        const wb = XLSX.read(await f.arrayBuffer(), { type: 'array' });
        wb.SheetNames.forEach(sn => {
          const sfl = scmpFloorNorm(sn);
          const aoa = XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, raw: false, defval: '' });
          const hit = scmpFindCol(aoa, [/^매장명$/, /^측정대상/, /^장소$/, /^회로/, /^매장$/]);
          const fcol = scmpFindCol(aoa, [/^층$/]);
          if (!hit) return;
          for (let r = hit.headerRow + 1; r < aoa.length; r++) {
            const nm = String((aoa[r] || [])[hit.col] || '').trim();
            if (!nm || /^(합계|매장명|측정대상)$/.test(nm)) continue;
            const fl = sfl || (fcol ? scmpFloorNorm((aoa[r] || [])[fcol.col]) : '');
            addItem(fl, nm, f.name);
          }
        });
      } else if (ext === 'atr' || ext === 'zip') {
        await scmpLoadJsZip();
        const zip = await JSZip.loadAsync(await f.arrayBuffer());
        let found = 0;
        for (const zname of Object.keys(zip.files)) {
          if (!/\.(xml|json|txt)$/i.test(zname)) continue;
          const txt = await zip.files[zname].async('string');
          const matches = txt.match(/(?:측정대상|매장명|회로명)[^<\r\n:：]*[:：]\s*([^<\r\n"]{2,30})/g) || [];
          matches.forEach(m => {
            const v = m.replace(/^[^:：]+[:：]\s*/, '').trim();
            if (v) { const p = scmpParsePhotoName(v); addItem(p.floor || scmpParsePhotoName(f.name).floor, p.name, f.name); found++; }
          });
        }
        if (!found) {
          const p = scmpParsePhotoName(f.name);
          addItem(p.floor, p.name, f.name);
        }
      } else {
        const p = scmpParsePhotoName(f.name);
        addItem(p.floor, p.name, f.name);
      }
    }
    const st = scmpInit();
    const label = files.length === 1 ? files[0].name : files[0].name + ' 외 ' + (files.length - 1) + '건';
    st.thFile = { name: label, items };
    st.rowsCache = null;
    toast('열화상 자료 불러옴 (' + items.length + '곳)');
    render();
  } catch (e) { toast('열화상 자료 읽기 오류: ' + (e.message || e)); }
  finally { inp.value = ''; }
}
function scmpMatchOne(pool, used, floor, mapName) {
  const mn = scmpNorm(mapName);
  // 1) exact same floor & name
  for (let i = 0; i < pool.length; i++) {
    if (used[i]) continue;
    const x = pool[i], xfl = x.floor || '';
    if (xfl && xfl !== floor) continue;
    if ((x.origName || x.name) === mapName) { used[i] = 1; return { item: x, kind: 'exact' }; }
  }
  // 2) normalized match (spaces/(주)/case ignored)
  for (let i = 0; i < pool.length; i++) {
    if (used[i]) continue;
    const x = pool[i], xfl = x.floor || '';
    if (xfl && xfl !== floor) continue;
    if (mn && scmpNorm(x.origName || x.name) === mn) { used[i] = 1; return { item: x, kind: 'norm' }; }
  }
  // 3) containment match (len >= 2)
  if (mn.length >= 2) {
    for (let i = 0; i < pool.length; i++) {
      if (used[i]) continue;
      const x = pool[i], xfl = x.floor || '';
      if (xfl && xfl !== floor) continue;
      const xn = scmpNorm(x.origName || x.name);
      if (xn.length >= 2 && (mn.indexOf(xn) !== -1 || xn.indexOf(mn) !== -1)) { used[i] = 1; return { item: x, kind: 'sim' }; }
    }
  }
  return null;
}
function scmpBuildRows() {
  const st = scmpInit();
  if (st.rowsCache) return st.rowsCache;
  const mapRows = st.mapFile ? st.mapFile.rows : [];
  const ehRows = st.ehFile ? st.ehFile.rows : [];
  const dbRows = st.ehDb ? st.ehDb.rows : [];
  const thRows = st.thFile ? st.thFile.items : [];
  const uEh = {}, uDb = {}, uTh = {};
  const out = [];
  let seq = 0;
  mapRows.forEach(m => {
    const mEh = scmpMatchOne(ehRows, uEh, m.floor, m.name);
    const mDb = scmpMatchOne(dbRows, uDb, m.floor, m.name);
    const mTh = scmpMatchOne(thRows, uTh, m.floor, m.name);
    const hasDiff = (mEh && mEh.item.curName !== m.name) || (mDb && mDb.item.curName !== m.name) || (mTh && mTh.item.name !== m.name);
    const onlyMap = !mEh && !mDb && (ehRows.length > 0 || dbRows.length > 0);
    let status = 'ok', stLbl = '일치';
    if (onlyMap) { status = 'only'; stLbl = '전열에 없음'; }
    else if (hasDiff) {
      status = 'diff';
      const exactNorm = (!mEh || mEh.kind !== 'sim') && (!mDb || mDb.kind !== 'sim');
      stLbl = exactNorm ? '표기 다름' : '이름 다름';
    }
    out.push({ key: 'r' + (++seq), floor: m.floor, mapName: m.name, eh: mEh ? mEh.item : null, db: mDb ? mDb.item : null, th: mTh ? mTh.item : null, status, stLbl });
  });
  // Unmatched EH Excel rows
  ehRows.forEach((e, i) => {
    if (uEh[i]) return;
    const mDb = scmpMatchOne(dbRows, uDb, e.floor, e.origName);
    const mTh = scmpMatchOne(thRows, uTh, e.floor, e.origName);
    out.push({ key: 'r' + (++seq), floor: e.floor, mapName: '', eh: e, db: mDb ? mDb.item : null, th: mTh ? mTh.item : null, status: mapRows.length ? 'only' : (mDb && mDb.item.curName !== e.curName ? 'diff' : 'ok'), stLbl: mapRows.length ? '지도에 없음' : (mDb && mDb.item.curName !== e.curName ? '이름 다름' : '일치') });
  });
  // Unmatched EH DB rows
  dbRows.forEach((d, i) => {
    if (uDb[i]) return;
    const mTh = scmpMatchOne(thRows, uTh, d.floor, d.origName);
    out.push({ key: 'r' + (++seq), floor: d.floor, mapName: '', eh: null, db: d, th: mTh ? mTh.item : null, status: mapRows.length ? 'only' : 'ok', stLbl: mapRows.length ? '지도에 없음' : 'DB 등록됨' });
  });
  // Unmatched Thermal rows
  thRows.forEach((t, i) => {
    if (uTh[i]) return;
    out.push({ key: 'r' + (++seq), floor: t.floor || '미지정', mapName: '', eh: null, db: null, th: t, status: 'only', stLbl: '지도에 없음' });
  });
  const fo = f => { const idx = SCMP_FLOORS.indexOf(f); return idx === -1 ? 99 : idx; };
  out.sort((a, b) => fo(a.floor) - fo(b.floor) || (a.mapName || (a.db && a.db.origName) || (a.eh && a.eh.origName) || '').localeCompare(b.mapName || (b.db && b.db.origName) || (b.eh && b.eh.origName) || '', 'ko'));
  st.rowsCache = out;
  return out;
}
function scmpVisibleRows() {
  const st = scmpInit(), all = scmpBuildRows(), q = (st.q || '').trim().toLowerCase();
  return all.filter(r => {
    if (st.floor !== 'ALL' && r.floor !== st.floor) return false;
    if (st.filter !== 'all' && r.status !== st.filter) return false;
    if (q) {
      const hay = [r.floor, r.mapName, r.eh && r.eh.curName, r.db && r.db.curName, r.th && r.th.name].filter(Boolean).join(' ').toLowerCase();
      if (hay.indexOf(q) === -1) return false;
    }
    return true;
  });
}
function scmpSetFloor(f) { const st = scmpInit(); st.floor = f; render(); }
function scmpSetFilter(f) { const st = scmpInit(); st.filter = f; render(); }
function scmpSearch(v) { const st = scmpInit(); st.q = v; render(); const el = $('scmpQ'); if (el) { el.focus(); el.setSelectionRange(v.length, v.length); } }
function scmpTog(key, on) { const st = scmpInit(); if (on) st.sel[key] = 1; else delete st.sel[key]; render(); }
function scmpTogAll(on) {
  const st = scmpInit();
  scmpVisibleRows().forEach(r => { if (on) st.sel[r.key] = 1; else delete st.sel[r.key]; });
  render();
}
function scmpEdit(key, kind, val) {
  const st = scmpInit(), row = scmpBuildRows().find(r => r.key === key);
  if (!row) return;
  if (kind === 'eh' && row.eh) row.eh.curName = val;
  if (kind === 'db' && row.db) row.db.curName = val;
  const changed = (row.eh && row.eh.curName !== row.eh.origName) || (row.db && row.db.curName !== row.db.origName);
  if (changed) st.sel[key] = 1;
  const cntEl = $('scmpBtnCnt');
  if (cntEl) cntEl.textContent = String(scmpDbPending().length);
}
function scmpFitMap(key) {
  const st = scmpInit(), row = scmpBuildRows().find(r => r.key === key);
  if (!row || !row.mapName) return;
  if (row.eh) row.eh.curName = row.mapName;
  if (row.db) row.db.curName = row.mapName;
  st.sel[key] = 1;
  st.rowsCache = null;
  render();
}
function scmpDbPending() {
  const st = scmpInit();
  return scmpBuildRows().filter(r => st.sel[r.key] && r.db && r.db.curName.trim() && r.db.curName.trim() !== r.db.origName);
}
function scmpApplyDbAsk() {
  const list = scmpDbPending();
  if (!list.length) { toast('체크된 항목 중 변경된 앱 전열필증 DB 매장명이 없습니다.'); return; }
  const rowsHtml = list.map(r => '<tr><td>' + h(r.floor) + '</td><td>' + h(r.db.origName) + '</td><td><strong>' + h(r.db.curName.trim()) + '</strong></td></tr>').join('');
  dialog('<div class="dlg-h"><b>전열필증 DB 매장명 일괄 변경 확인 (' + list.length + '건)</b></div>' +
    '<div style="font-size:var(--size-s);color:var(--sub);margin-bottom:var(--sp-2)">아래 매장명이 앱 전열필증 DB(매장·기기 모두)에 바로 반영되며 수정 기록이 남습니다.</div>' +
    '<div style="max-height:280px;overflow:auto;border:1px solid var(--line);border-radius:var(--radius)"><table class="scmp-tbl"><thead><tr><th>층</th><th>바꾸기 전</th><th>바꾼 뒤</th></tr></thead><tbody>' + rowsHtml + '</tbody></table></div>' +
    '<div class="ehda"><button class="btn big" style="flex:1" onclick="closeDialog()">취소</button><button class="btn big pri" style="flex:1" onclick="scmpApplyDbGo()">확인 · DB 반영</button></div>');
}
async function scmpApplyDbGo() {
  const st = scmpInit(), list = scmpDbPending();
  closeDialog();
  if (!list.length || st.busy) return;
  st.busy = true; render();
  let okN = 0, failMsgs = [];
  for (const r of list) {
    try {
      const res = await call('ehStoreSave', { id: r.db.id, floor: r.db.floor, name: r.db.curName.trim() });
      if (res && res.ok !== false) okN++;
      else failMsgs.push(r.floor + ' ' + r.db.origName + ': ' + ((res && res.error) || '저장 실패'));
    } catch (e) {
      failMsgs.push(r.floor + ' ' + r.db.origName + ': ' + (e.message || e));
    }
  }
  st.busy = false; st.sel = {}; st.rowsCache = null;
  await scmpLoadDb();
  if (failMsgs.length) toast(okN + '건 반영, ' + failMsgs.length + '건 실패: ' + failMsgs[0]);
  else toast('전열필증 DB 매장명 ' + okN + '건을 반영했습니다.');
}
async function scmpExportEh() {
  const st = scmpInit();
  if (!st.ehFile || !st.ehFile.wb) { toast('먼저 ② 전열필증 엑셀 파일을 올려 주세요.'); return; }
  await loadXlsx();
  let modN = 0;
  st.ehFile.rows.forEach(row => {
    const nv = row.curName.trim();
    if (!nv || nv === row.origName) return;
    row.cells.forEach(cell => {
      const ws = st.ehFile.wb.Sheets[cell.sheetName];
      const addr = XLSX.utils.encode_cell({ r: cell.r, c: cell.c });
      if (!ws[addr]) ws[addr] = { t: 's', v: nv };
      else { ws[addr].t = 's'; ws[addr].v = nv; delete ws[addr].w; }
    });
    modN++;
  });
  const d = new Date(), ymd = d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
  XLSX.writeFile(st.ehFile.wb, '전열필증_매장명수정_' + ymd + '.xlsx');
  toast('수정된 전열필증 엑셀을 내려받았습니다 (' + modN + '곳 변경).');
}
async function scmpExportTh() {
  const st = scmpInit();
  if (!st.thFile || !st.thFile.items.length) { toast('먼저 ④ 열화상 리포트 자료를 올려 주세요.'); return; }
  await loadXlsx();
  const aoa = [['층', '열화상 매장명', '지도 기준명(추천)', '상태', '출처']];
  scmpBuildRows().forEach(r => {
    if (!r.th) return;
    const same = r.mapName && r.th.name === r.mapName;
    if (!same) aoa.push([r.floor, r.th.name, r.mapName || '(지도에 없음)', r.mapName ? '이름 다름' : '지도에 없음', r.th.src || '']);
  });
  if (aoa.length === 1) { toast('열화상 리포트와 지도 기준명이 모두 일치합니다.'); return; }
  const wb = XLSX.utils.book_new(), ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [{ wch: 8 }, { wch: 24 }, { wch: 24 }, { wch: 14 }, { wch: 26 }];
  XLSX.utils.book_append_sheet(wb, ws, '열화상_불일치');
  const d = new Date(), ymd = d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
  XLSX.writeFile(wb, '열화상_매장명_불일치_' + ymd + '.xlsx');
  toast('열화상 불일치 표를 내려받았습니다 (' + (aoa.length - 1) + '건).');
}
function renderScmp() {
  const st = scmpInit(), all = scmpBuildRows(), vis = scmpVisibleRows();
  const cOk = all.filter(r => r.status === 'ok').length;
  const cDiff = all.filter(r => r.status === 'diff').length;
  const cOnly = all.filter(r => r.status === 'only').length;
  const dbPend = scmpDbPending().length;
  const floors = ['ALL'].concat(SCMP_FLOORS.filter(f => all.some(r => r.floor === f)));
  const allVisChecked = vis.length > 0 && vis.every(r => st.sel[r.key]);
  const srcHtml =
    '<section class="scmp-sec"><div class="scmp-sh"><b>1. 비교 자료 불러오기</b><small>지도앱 엑셀 매장명을 기준으로 나머지 자료를 대조합니다</small></div>' +
    '<div class="scmp-grid">' +
      '<div class="scmp-box"><div class="scmp-tag"><span class="scmp-b fill">필수 · 기준</span> ① 지도앱 엑셀</div>' +
        '<div class="scmp-file">' + (st.mapFile ? '<strong>' + h(st.mapFile.name) + '</strong> (' + st.mapFile.rows.length + '곳)' : '아직 올리지 않음') + '</div>' +
        '<label class="btn sm">엑셀 파일 선택<input type="file" accept=".xlsx,.xls" onchange="scmpPickMap(this)" style="display:none"></label></div>' +
      '<div class="scmp-box"><div class="scmp-tag"><span class="scmp-b">필수</span> ② 전열필증 엑셀</div>' +
        '<div class="scmp-file">' + (st.ehFile ? '<strong>' + h(st.ehFile.name) + '</strong> (' + st.ehFile.rows.length + '곳)' : '아직 올리지 않음') + '</div>' +
        '<label class="btn sm">엑셀 파일 선택<input type="file" accept=".xlsx,.xls" onchange="scmpPickEh(this)" style="display:none"></label></div>' +
      '<div class="scmp-box"><div class="scmp-tag"><span class="scmp-b">필수</span> ③ 앱 전열필증 DB</div>' +
        '<div class="scmp-file">' + (st.ehDb.loading ? '불러오는 중…' : st.ehDb.err ? '<span class="scmp-err">' + h(st.ehDb.err) + '</span>' : '<strong>자동 불러옴</strong> (' + st.ehDb.rows.length + '곳)') + '</div>' +
        '<button class="btn sm" onclick="scmpLoadDb()">다시 불러오기</button></div>' +
      '<div class="scmp-box"><div class="scmp-tag"><span class="scmp-b opt">선택</span> ④ 열화상 리포트</div>' +
        '<div class="scmp-file">' + (st.thFile ? '<strong>' + h(st.thFile.name) + '</strong> (' + st.thFile.items.length + '곳)' : '필요할 때 추가') + '</div>' +
        '<label class="btn sm">.atr / 사진 / 엑셀 추가<input type="file" multiple accept=".atr,.zip,.xlsx,.xls,.csv,.jpg,.jpeg,.png" onchange="scmpPickThermal(this)" style="display:none"></label></div>' +
    '</div></section>';

  const fChips = floors.map(f => '<button class="scmp-chip' + (st.floor === f ? ' on' : '') + '" onclick="scmpSetFloor(\'' + f + '\')">' + (f === 'ALL' ? '전체' : h(f)) + '</button>').join('');
  const sChips = [
    ['all', '전체(' + all.length + ')'],
    ['diff', '이름 다름(' + cDiff + ')'],
    ['only', '한쪽만 있음(' + cOnly + ')'],
    ['ok', '일치(' + cOk + ')']
  ].map(x => '<button class="scmp-chip' + (st.filter === x[0] ? ' on' : '') + '" onclick="scmpSetFilter(\'' + x[0] + '\')">' + x[1] + '</button>').join('');

  const tbody = vis.length ? vis.map(r => {
    const stCls = r.status === 'ok' ? 'st-ok' : (r.status === 'diff' ? 'st-sim' : 'st-miss');
    const ehDiff = r.eh && r.mapName && r.eh.curName !== r.mapName;
    const dbDiff = r.db && r.mapName && r.db.curName !== r.mapName;
    const thTxt = r.th ? (h(r.th.name) + (r.mapName ? (r.th.name === r.mapName ? ' (일치)' : ' (다름)') : '')) : '—';
    return '<tr>' +
      '<td><input type="checkbox" ' + (st.sel[r.key] ? 'checked' : '') + ' onchange="scmpTog(\'' + r.key + '\',this.checked)"></td>' +
      '<td>' + h(r.floor) + '</td>' +
      '<td><span class="scmp-st ' + stCls + '">' + h(r.stLbl) + '</span></td>' +
      '<td>' + (r.mapName ? '<strong>' + h(r.mapName) + '</strong>' : '<span class="scmp-err">(지도에 없음)</span>') + '</td>' +
      '<td>' + (r.eh ? '<input class="scmp-inp' + (ehDiff ? ' diff' : '') + '" value="' + h(r.eh.curName) + '" oninput="scmpEdit(\'' + r.key + '\',\'eh\',this.value)">' : '—') + '</td>' +
      '<td>' + (r.db ? '<input class="scmp-inp' + (dbDiff ? ' diff' : '') + '" value="' + h(r.db.curName) + '" oninput="scmpEdit(\'' + r.key + '\',\'db\',this.value)">' : '—') + '</td>' +
      '<td>' + thTxt + '</td>' +
      '<td>' + (r.mapName && (r.eh || r.db) ? '<button class="btn sm" onclick="scmpFitMap(\'' + r.key + '\')">지도명으로</button>' : '—') + '</td>' +
    '</tr>';
  }).join('') : '<tr><td colspan="8" style="text-align:center;color:var(--sub);padding:var(--sp-6)">표시할 매장이 없습니다. 위에서 ① 지도앱 엑셀을 올려 비교를 시작해 주세요.</td></tr>';

  const tblHtml =
    '<section class="scmp-sec"><div class="scmp-sh"><b>2. 매장명 비교 및 수정</b><small>일치 ' + cOk + '곳 · 이름 다름 ' + cDiff + '곳 · 한쪽만 있음 ' + cOnly + '곳</small></div>' +
    '<div class="scmp-bar"><div class="scmp-chips">' + fChips + '</div><div class="scmp-chips">' + sChips + '<input id="scmpQ" class="scmp-q" value="' + h(st.q) + '" placeholder="매장명 검색" oninput="scmpSearch(this.value)"></div></div>' +
    '<div style="overflow-x:auto"><table class="scmp-tbl"><thead><tr>' +
      '<th style="width:34px"><input type="checkbox" ' + (allVisChecked ? 'checked' : '') + ' onchange="scmpTogAll(this.checked)"></th>' +
      '<th style="width:52px">층</th><th style="width:100px">상태</th><th style="width:18%">① 지도 기준명</th><th style="width:20%">② 전열필증 엑셀</th><th style="width:22%">③ 앱 전열필증 DB (직접 수정 가능)</th><th style="width:15%">④ 열화상 리포트</th><th style="width:105px">빠른 맞춤</th>' +
    '</tr></thead><tbody>' + tbody + '</tbody></table></div>' +
    '<div class="scmp-foot"><div class="scmp-finfo">체크 후 반영 시 변경 전·후 확인창을 한 번 더 보여 드립니다.</div>' +
      '<div class="scmp-fbtns">' +
        '<button class="btn sm" onclick="scmpExportEh()">전열 엑셀 수정본 받기</button>' +
        '<button class="btn sm" onclick="scmpExportTh()">열화상 불일치 표 받기</button>' +
        '<button class="btn sm pri" onclick="scmpApplyDbAsk()" ' + (st.busy ? 'disabled' : '') + '>선택 항목 전열 DB 반영 (<span id="scmpBtnCnt">' + dbPend + '</span>건)</button>' +
      '</div></div></section>';

  const mobWarn = CAN_PRINT ? '' : '<div class="banner b-gray">매장명 비교·수정은 넓은 PC 화면에서 사용하시는 것을 권장합니다.</div>';
  return topbar('업무지원 › 점검 ›', '매장명 비교·수정') + '<div class="wrap scmp-wrap">' + mobWarn + srcHtml + tblHtml + '</div>';
}
