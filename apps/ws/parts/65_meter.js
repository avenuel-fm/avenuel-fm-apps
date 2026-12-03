/* ── 점검 › 계량기 검침 (WS_계량기검침, 결정 414): 월말 검침. 전기 = 사진(저장) + 검침값 → 엑셀(매장명·검침값). 수도 = 냉수·온수·환수 전월·금월 + 매장 직원 서명 → PDF. 수도 사진은 보고 적는 용도라 보내지 않음 ── */
const MT_KIND = { elec: '전기계량기 수검침', water: '수도계량기 수검침' };
const MT_TYPES = ['냉수', '온수', '환수'];
const MT_NUM = /^(\d{1,9}(\.\d{1,3})?)?$/;
function mtKey() { return Math.random().toString(36).slice(2, 10); }
function mtMeter(t) { return { k: mtKey(), t: t || '', prev: '', v: '', photo: null }; }
function mtStore(kind) { return { k: mtKey(), name: '', signer: '', sign: null, meters: kind === 'water' ? MT_TYPES.map(mtMeter) : [mtMeter()] }; }
function openMeter() {
  if (!window.WS_API) return toast('계량기 검침은 바로가기 앱(Supabase)에서만 열립니다');
  go('meter');
}
function renderMeter() {
  const R = (k, name, sm) => '<button class="row" onclick="openMt(\'' + k + '\')"><span class="ico" style="background:var(--blue-bg);color:var(--blue)">' + ICON.meter + '</span><span class="fname"><b style="font-size:var(--size-m)">' + name + '</b><small>' + sm + '</small></span>' + ICON.chev + '</button>';
  return topbar('점검 ›', '계량기 검침') + '<div class="wrap list">' + R('elec', MT_KIND.elec, '사진 · 검침값 · 엑셀 받기') + R('water', MT_KIND.water, '냉수·온수·환수 · 매장 서명 · PDF') + '</div>';
}
async function openMt(kind) {
  mtClear(); S.mt = { kind, ym: rwToday().slice(0, 7), stores: null, ph: {} }; go('mt'); await mtLoad(S.mt.ym);
}
function mtClear() { if (S.mt && S.mt.ph) { Object.values(S.mt.ph).forEach(u => URL.revokeObjectURL(u)); S.mt.ph = {}; } }
function mtSet(r) {
  const g = S.mt; g.stores = r.stores.length ? r.stores : [mtStore(g.kind)]; g.saved = r.saved; g.ch = {}; g.dirty = false; g.pdfUrl = null;
}
async function mtLoad(ym) {
  const g = S.mt; let r; try { r = await call('mtGet', g.kind, ym); } catch (e) { return; }
  if (S.mt !== g || g.ym !== ym) return;
  if (!r.ok) return toast(r.error || '불러오지 못했습니다');
  mtSet(r); if (S.view === 'mt') render();
}
function mtLeaveOk() { return !(S.mt && S.mt.dirty) || confirm('저장하지 않은 내용이 있습니다. 저장하지 않고 나갈까요?'); }
function mtMonth(d) {
  const g = S.mt, [y, m] = g.ym.split('-').map(Number), x = new Date(Date.UTC(y, m - 1 + d, 1)).toISOString().slice(0, 7);
  if (g.busy || x > rwToday().slice(0, 7) || !mtLeaveOk()) return;
  mtClear(); g.stores = null; g.dirty = false; g.ym = x; render(); mtLoad(x);
}
function mtState() {
  const g = S.mt, all = (g.stores || []).flatMap(s => s.meters), n = all.filter(m => m.v !== '').length;
  return '입력 ' + n + '/' + all.length + (g.dirty ? ' · <b>저장 안 함</b>' : g.saved ? ' · 저장됨' : '');
}
function mtTouch(i) { const g = S.mt; g.ch[g.stores[i].k] = 1; g.dirty = true; g.pdfUrl = null; const e = $('mtState'); if (e) e.innerHTML = mtState(); }
// 수도: 값이 바뀌면 받은 서명은 지움 (서명한 숫자와 달라지므로)
function mtUnsign(i) {
  const s = S.mt.stores[i]; if (!s.sign) return;
  s.sign = null; s.signer = ''; const e = $('mtf-' + s.k); if (e) e.innerHTML = mtFoot(s, i); toast('값이 바뀌어 ' + (s.name || '매장') + ' 서명을 다시 받아야 합니다');
}
function mtName(i, el) { S.mt.stores[i].name = el.value; mtTouch(i); }
function mtIn(i, j, f, el) { S.mt.stores[i].meters[j][f] = el.value.trim(); mtUnsign(i); mtTouch(i); }
function mtAddStore() { const g = S.mt; if (g.stores.length >= 200) return toast('매장은 200곳까지 넣을 수 있습니다'); g.stores.push(mtStore(g.kind)); render(); }
async function mtRmStore(i) {
  const g = S.mt, s = g.stores[i]; if (g.busy || !confirm((s.name || '이 매장') + '을(를) 이 달 검침에서 삭제할까요?\n바로 삭제되며 되돌릴 수 없습니다.')) return;
  g.busy = true; render();
  let r; try { r = await call('mtSave', { kind: g.kind, ym: g.ym, removed: [s.k], stores: [] }); } catch (e) { g.busy = false; render(); return; }
  g.busy = false;
  if (!r.ok) { render(); return toast(r.error || '삭제하지 못했습니다'); }
  g.stores.splice(g.stores.indexOf(s), 1); delete g.ch[s.k]; g.saved = true; g.dirty = Object.keys(g.ch).length > 0; g.pdfUrl = null;
  if (!g.stores.length) g.stores.push(mtStore(g.kind));
  render(); toast('삭제했습니다');
}
function mtAddMeter(i) { const L = S.mt.stores[i].meters; if (L.length >= 10) return toast('계량기는 매장마다 10개까지 넣을 수 있습니다'); L.push(mtMeter(S.mt.kind === 'water' ? MT_TYPES[0] : '')); mtUnsign(i); mtTouch(i); render(); }
function mtRmMeter(i, j) { const L = S.mt.stores[i].meters, m = L[j]; if ((m.v || m.photo) && !confirm('이 계량기를 지울까요?')) return; L.splice(j, 1); mtUnsign(i); mtTouch(i); render(); }
async function mtPhoto(i, j, el) {
  const f = (el.files || [])[0]; el.value = ''; if (!f) return;
  const g = S.mt, m = g.stores[i].meters[j];
  try {
    const data = await shrinkJpeg(f, 1600, 0.7);
    if (g.kind === 'elec') { m.photo = { data, src: data }; mtTouch(i); } else { if (g.ph[m.k]) URL.revokeObjectURL(g.ph[m.k]); g.ph[m.k] = URL.createObjectURL(f); }
    render(); mtAsk(i, j);
  } catch (e) { toast(e.message); }
}
// 사진을 크게 보면서 숫자 넣기. shortcut: 숫자 자동 읽기 없음 — 실제 계량기 사진으로 시험한 뒤 붙임
function mtAsk(i, j) {
  const g = S.mt, s = g.stores[i], m = s.meters[j], src = g.kind === 'elec' ? m.photo.src : g.ph[m.k];
  dialog('<h2 class="ehdh">' + h((s.name || '매장') + ' · ' + (m.t || '계량기 ' + (j + 1))) + '</h2><div class="whim mtbig"><img src="' + h(src) + '" alt="계량기 사진"></div>' +
    '<p class="ehdp">사진을 보고 검침값을 넣어 주세요.</p><input class="inp" id="mtv" inputmode="decimal" maxlength="12" aria-label="검침값" value="' + h(m.v) + '">' +
    '<div class="ehda"><button class="btn big" onclick="closeDialog()">닫기</button><button class="btn big pri" onclick="mtAskOk(' + i + ',' + j + ')">넣기</button></div>');
}
function mtAskOk(i, j) {
  const v = $('mtv').value.trim(), m = S.mt.stores[i].meters[j];
  if (v !== m.v) { m.v = v; mtUnsign(i); mtTouch(i); }
  closeDialog(); render();
}
let MTPAD = null;
function mtSign(i) {
  const s = S.mt.stores[i];
  if (!s.name.trim()) return toast('매장명을 먼저 넣어 주세요');
  if (!s.meters.length || s.meters.some(m => m.v === '')) return toast('금월 검침값을 모두 넣은 뒤 서명을 받아 주세요');
  dialog('<h2 class="ehdh">매장 직원 서명 · ' + h(s.name) + '</h2><table class="mtt"><tr><th>구분</th><th>전월</th><th>금월</th></tr>' + s.meters.map(m => '<tr><td>' + h(m.t) + '</td><td>' + h(m.prev) + '</td><td><b>' + h(m.v) + '</b></td></tr>').join('') + '</table>' +
    '<div class="spad" id="mtsp"><canvas class="g"></canvas><canvas class="i" aria-label="서명 칸"></canvas></div>' +
    '<div id="mtsm" role="alert" class="ehmsg"></div><div class="ehda"><button class="btn big" onclick="closeDialog()">취소</button><button class="btn big" onclick="MTPAD.clear()">지우기</button><button class="btn big pri" onclick="mtSignOk(' + i + ')">서명 완료</button></div>');
  MTPAD = makeSignPad($('mtsp'), '서명', () => { const m = $('mtsm'); if (m) m.textContent = ''; });
}
function mtSignOk(i) {
  const s = S.mt.stores[i];
  if (!MTPAD.has()) { $('mtsm').textContent = '서명이 너무 짧습니다. 크게 써 주세요.'; return; }
  const data = MTPAD.png(); s.signer = ''; s.sign = { data, src: data }; closeDialog(); mtTouch(i); render();
}
function mtFoot(s, i) {
  return s.sign ? '<span>매장 서명 ✓</span><button class="btn sm" onclick="mtSign(' + i + ')">다시 받기</button>' : '<span>매장 직원 서명 전</span><button class="btn sm" onclick="mtSign(' + i + ')">서명 받기</button>';
}
function mtCell(s, i, m, j) {
  const g = S.mt, w = g.kind === 'water', src = w ? g.ph[m.k] : m.photo && m.photo.src, nm = h((s.name || '매장 ' + (i + 1)) + ' ' + (m.t || '계량기 ' + (j + 1)));
  const pick = cam => '<label class="btn dfbt' + (cam ? ' dfcam' : '') + '">' + (cam ? ICON.cam + ' 카메라' : ICON.folder + ' 파일') + '<input type="file" accept="image/*"' + (cam ? ' capture="environment"' : '') + ' hidden onchange="mtPhoto(' + i + ',' + j + ',this)"></label>';
  const inp = (f, label) => '<input class="inp mtv" data-f="' + f + '" inputmode="decimal" maxlength="12" placeholder="' + label + '" aria-label="' + nm + ' ' + label + '" value="' + h(m[f]) + '" oninput="mtIn(' + i + ',' + j + ',\'' + f + '\',this)">';
  const head = w ? '<select aria-label="구분" onchange="mtIn(' + i + ',' + j + ',\'t\',this)">' + MT_TYPES.map(t => '<option' + (t === m.t ? ' selected' : '') + '>' + t + '</option>').join('') + '</select>' : '<b>계량기 ' + (j + 1) + '</b>';
  return '<div class="mtc"><div class="mth">' + head + '<button class="btn sm" onclick="mtRmMeter(' + i + ',' + j + ')" aria-label="' + nm + ' 지우기">' + ICON.x + '</button></div>' +
    '<div class="whim dfph">' + (src ? '<img src="' + h(src) + '" alt="' + nm + ' 사진" onclick="mtAsk(' + i + ',' + j + ')">' : pick(1)) + '</div><div class="whbs">' + (src ? pick(1) : pick(0)) + '</div>' +
    (w ? '<small>전월</small>' + inp('prev', '전월') + '<small>금월</small>' + inp('v', '금월') : inp('v', '검침값')) + '</div>';
}
function mtCard(s, i) {
  const w = S.mt.kind === 'water';
  return '<div class="card mts"><div class="mtn"><input class="inp" maxlength="40" placeholder="매장명 입력" aria-label="매장명 ' + (i + 1) + '" value="' + h(s.name) + '" oninput="mtName(' + i + ',this)"></div>' +
    '<div class="mtg' + (w ? ' w' : '') + '">' + s.meters.map((m, j) => mtCell(s, i, m, j)).join('') + '</div><button class="btn mtadd" onclick="mtAddMeter(' + i + ')">+ 계량기 추가</button>' +
    (w ? '<div class="mtf" id="mtf-' + s.k + '">' + mtFoot(s, i) + '</div>' : '') +
    '<button class="btn sm mtdel" onclick="mtRmStore(' + i + ')"' + (S.mt.busy ? ' disabled' : '') + '>매장 삭제</button></div>';
}
function renderMt() {
  const g = S.mt, w = g.kind === 'water', [y, m] = g.ym.split('-');
  const nav = '<div class="mtm"><button class="btn" onclick="mtMonth(-1)" aria-label="이전 달">‹</button><b>' + y + '년 ' + Number(m) + '월 검침</b><button class="btn" onclick="mtMonth(1)" aria-label="다음 달"' + (g.ym >= rwToday().slice(0, 7) ? ' disabled' : '') + '>›</button></div>';
  if (!g.stores) return topbar('계량기 검침 ›', MT_KIND[g.kind]) + '<div class="wrap list">' + nav + '<div class="banner b-gray">불러오는 중…</div></div>';
  const bar = '<div class="nwbar"><span id="mtState">' + mtState() + '</span><button class="btn" onclick="' + (w ? 'mtPdf()' : 'mtExcel()') + '"' + (g.busy ? ' disabled' : '') + '>' + (w ? (g.pdfUrl ? 'PDF 보기' : 'PDF 저장') : '엑셀 받기') + '</button>' +
    '<button class="btn pri" onclick="mtSave()"' + (g.busy ? ' disabled' : '') + '>' + (g.busy ? '<span class="spin"></span>' : '저장') + '</button></div>';
  return topbar('계량기 검침 ›', MT_KIND[g.kind]) + '<div class="wrap list">' + nav + g.stores.map(mtCard).join('') + '<button class="btn mtadd" onclick="mtAddStore()">+ 매장 추가</button>' + bar + '</div>';
}
async function mtSave(quiet) {
  const g = S.mt; if (g.busy) return false;
  if (!g.dirty) { if (!quiet) toast('고친 내용이 없습니다'); return true; }
  const filled = s => s.meters.some(m => m.v !== '' || m.photo);
  const list = g.stores.filter(s => g.ch[s.k] && (s.name.trim() || filled(s)));
  if (list.some(s => !s.name.trim())) { toast('매장명을 입력해 주세요'); return false; }
  const bad = list.find(s => s.meters.some(m => !MT_NUM.test(m.v.replace(/,/g, '')) || !MT_NUM.test(m.prev.replace(/,/g, ''))));
  if (bad) { toast(bad.name + ': 검침값은 숫자만 넣어 주세요'); return false; }
  g.busy = true; render();
  try {
    const r = await call('mtSave', { kind: g.kind, ym: g.ym, stores: list });
    g.busy = false;
    if (!r.ok) { render(); toast(r.error || '저장하지 못했습니다'); return false; }
    mtSet(r); render(); if (!quiet) toast('저장했습니다');
    return true;
  } catch (e) { g.busy = false; render(); return false; }
}
function mtNum(v) { return v === '' ? '' : Number(String(v).replace(/,/g, '')); }
async function mtExcel() {
  if (!await mtSave(true)) return;
  const g = S.mt, rows = g.stores.filter(s => s.name.trim()).flatMap(s => s.meters.map(m => [s.name, mtNum(m.v)]));
  if (!rows.length) return toast('매장과 검침값을 먼저 넣어 주세요');
  try { await loadXlsx(); } catch (e) { return toast(e.message); }
  const wb = XLSX.utils.book_new(), ws = XLSX.utils.aoa_to_sheet([['매장명', '검침값']].concat(rows)); ws['!cols'] = [{ wch: 24 }, { wch: 14 }];
  XLSX.utils.book_append_sheet(wb, ws, g.ym); XLSX.writeFile(wb, '전기검침_' + g.ym + '.xlsx');
}
const MT_CSS = '.whp td,.whp th{text-align:center;vertical-align:middle;height:30px}.whp .mtsg{max-width:150px;max-height:48px}';
// A4 한 쪽에 계량기 24줄까지, 매장은 쪽 사이에서 나누지 않음
function mtPages() {
  const g = S.mt, [y, m] = g.ym.split('-'), pages = [[]]; let n = 0;
  g.stores.filter(s => s.name.trim()).forEach(s => { const c = Math.max(2, s.meters.length); if (n + c > 24 && n) { pages.push([]); n = 0; } pages[pages.length - 1].push(s); n += c; });
  return pages.map((L, k) => '<div class="pg"><h1>수도계량기 검침표</h1><div class="sub">에비뉴엘 잠실점 시설팀 · 검침월 ' + y + '년 ' + Number(m) + '월 · 확인자 ' + h((S.user && S.user.name) || '') + (pages.length > 1 ? ' · ' + (k + 1) + '/' + pages.length + '쪽' : '') + '</div>' +
    '<table><tr><th style="width:200px">매장명</th><th style="width:70px">구분</th><th>전월 검침값</th><th>금월 검침값</th><th style="width:180px">매장 확인(서명)</th></tr>' +
    L.map(s => s.meters.map((x, j) => { const span = v => j ? '' : '<td rowspan="' + s.meters.length + '">' + v + '</td>'; return '<tr>' + span(h(s.name)) + '<td>' + h(x.t) + '</td><td>' + h(x.prev) + '</td><td>' + h(x.v) + '</td>' + span(s.sign ? '<img class="mtsg" src="' + h(s.sign.src) + '" alt="">' : '') + '</tr>'; }).join('')).join('') +
    '</table>' + whFt('수도계량기 검침표') + '</div>').join('');
}
async function mtPdf() {
  const g = S.mt; if (g.busy) return;
  const show = () => { const a = document.createElement('a'); a.href = g.pdfUrl; a.dataset.pv = JSON.stringify({ name: '수도계량기 검침표', sub: g.ym }); pdfOpen(a); };
  if (g.pdfUrl) return show();
  if (!await mtSave(true)) return;
  if (!g.stores.some(s => s.name.trim())) return toast('매장과 검침값을 먼저 넣어 주세요');
  g.busy = true; render();
  const wrap = document.createElement('div'); wrap.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;overflow:hidden;z-index:-1';
  wrap.innerHTML = '<style>' + WH_CSS + MT_CSS + '</style><div class="whp" style="width:794px">' + mtPages() + '</div>'; document.body.appendChild(wrap);
  try {
    await loadH2p(); await whFit(wrap);
    const keepY = window.scrollY; window.scrollTo(0, 0);
    let blob; try {
      blob = await html2pdf().set({ margin: 0, filename: g.ym + '_수도검침.pdf', image: { type: 'jpeg', quality: 0.9 },
        html2canvas: { scale: 2, useCORS: true, backgroundColor: '#ffffff', scrollX: 0, scrollY: 0, x: 0, y: 0, windowWidth: 794 },
        jsPDF: { unit: 'px', format: [794, 1123], orientation: 'portrait', hotfixes: ['px_scaling'] }, pagebreak: { mode: ['css'] } }).from(wrap.querySelector('.whp')).outputPdf('blob');
    } finally { window.scrollTo(0, keepY); }
    g.pdfUrl = URL.createObjectURL(blob); g.busy = false; render(); show();
  } catch (e) { g.busy = false; render(); toast('PDF를 만들지 못했습니다: ' + (e && e.message ? e.message : e)); }
  wrap.remove();
}
