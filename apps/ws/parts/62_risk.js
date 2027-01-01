/* ── 서류작업 › 위험작업신청서 (WS_위험작업신청서, 결정 236): 손으로 쓴 신청서를 찍는 대로 저장 · 일자별 4열 · 검색 · 확대 · 인쇄 A4 ── */
const RW_FLOORS = ['B3', 'B2', 'B1', '1F', '2F', '3F', '4F', '5F', '6F', '10F', '외곽'];   // 서버 ws_rw_floors 와 같게
function rwToday() { const d = new Date(), p = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); }
function rwCutDay(n) { const d = new Date(); d.setDate(d.getDate() - n); const p = x => String(x).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); }
async function openRw() {
  S.rw = S.rw || { list: null, q: '', qv: '', day: rwToday(), co: '', floor: '', open: {}, keys: [], admin: false };
  go('rw'); await loadRw();
}
async function loadRw() {
  const k = S.rw, r = await call('rwList', k.q, '', '');
  if (!r.ok) return toast(r.error || '불러오지 못했습니다');
  k.list = r.list; k.admin = r.admin; if (S.view === 'rw') render();
  rwFlush();
}
function rwDays(list) { const g = []; list.forEach(x => { const l = g[g.length - 1]; if (l && l.day === x.day) l.list.push(x); else g.push({ day: x.day, list: [x] }); }); return g; }
function rwDay(d) { return d.slice(0, 4) + '-' + d.slice(5, 7) + '-' + d.slice(8, 10); }
function rwCap(x) {
  return '<button type="button" class="rwcap rwcap-b" onclick="rwEdit(\'' + x.id + '\')" aria-label="문구 수정">' +
    (x.co ? h(x.co) : '<span class="rwno">(업체 미입력)</span>') + (x.floor ? ' · ' + h(x.floor) : '') +
    '<br>' + h(x.at) + '<span class="rwed">수정</span></button>';
}
function rwTile(x) {
  return '<div class="rwt"><button type="button" class="ph43 rwim" onclick="rwView(\'' + x.id + '\')" aria-label="사진 크게 보기"><img src="' + h(x.src) + '" loading="lazy" alt="위험작업신청서 ' + h(x.day) + '"></button>' +
    (S.rw.admin ? '<button type="button" class="rwx" onclick="rwDel(\'' + x.id + '\')" aria-label="사진 지우기">✕</button>' : '') + rwCap(x) + '</div>';
}
function rwDayHtml(d, defOpen, cls) {
  const k = S.rw, open = d.day in k.open ? k.open[d.day] : defOpen;
  return '<button type="button" class="csacc' + (cls ? ' ' + cls : '') + (open ? ' on' : '') + '" aria-expanded="' + open + '" onclick="rwAcc(\'' + d.day + '\',' + (defOpen ? 1 : 0) + ')"><b>' + rwDay(d.day) + '</b><span class="csn">' + d.list.length + '장</span><span class="csar" aria-hidden="true"></span></button>' +
    (open ? '<div class="rwg">' + d.list.map(rwTile).join('') + '</div>' : '');
}
function rwResHtml() {
  const k = S.rw; if (!k.list) return '<div class="banner b-gray">불러오는 중…</div>';
  if (!k.list.length) return '<div class="banner b-gray">' + (k.q ? '찾는 사진이 없습니다' : '저장된 사진이 없습니다. 위 버튼으로 신청서를 찍어 주세요') + '</div>';
  const days = rwDays(k.list);
  if (k.q) return days.map((d, i) => rwDayHtml(d, i === 0, '')).join('');
  const cut = rwCutDay(14), recent = [], older = [];
  days.forEach(d => (d.day >= cut ? recent : older).push(d));
  const mons = [];
  older.forEach(d => {
    const m = d.day.slice(0, 7); let M = mons.find(y => y.m === m);
    if (!M) mons.push(M = { m, n: 0, days: [] });
    M.days.push(d); M.n += d.list.length;
  });
  return recent.map((d, i) => rwDayHtml(d, i === 0, '')).join('') +
    mons.map(M => {
      const key = 'm:' + M.m, open = key in k.open ? k.open[key] : false;
      return '<button type="button" class="csacc whmo' + (open ? ' on' : '') + '" aria-expanded="' + open + '" onclick="rwAcc(\'' + key + '\',0)"><b>' + M.m.slice(0, 4) + '년 ' + Number(M.m.slice(5)) + '월</b><span class="csn">' + M.n + '장</span><span class="csar" aria-hidden="true"></span></button>' +
        (open ? M.days.map((d, j) => rwDayHtml(d, j === 0, 'rwsub')).join('') : '');
    }).join('');
}
function rwJobs() { return window.WS_OFFLINE ? WS_OFFLINE.list().filter(j => j.kind === 'rw_add' && j.state !== 'failed') : []; }
function rwPendHtml() { const n = rwJobs().length; return n ? '<div class="banner b-warn rwpend">올리기 대기 중 ' + n + '장 — 연결되면 자동으로 올라갑니다 <button class="btn sm" onclick="rwFlush()">지금 올리기</button></div>' : ''; }
function rwRedraw() { const k = S.rw, a = $('rwRes'), b = $('rwPend'); if (a) a.innerHTML = rwResHtml(); if (b) b.innerHTML = rwPendHtml(); const c = $('rwN'); if (c && k.list) c.textContent = k.list.length; }
function rwAcc(key, defOpen) { const k = S.rw, cur = key in k.open ? k.open[key] : !!defOpen; k.open[key] = !cur; rwRedraw(); }
function renderRw() {
  const k = S.rw, fl = RW_FLOORS.map(f => '<button type="button" class="rwfl' + (k.floor === f ? ' on' : '') + '" aria-pressed="' + (k.floor === f) + '" onclick="rwFloor(\'' + f + '\')">' + f + '</button>').join('');
  const pick = cam => '<label class="btn' + (cam ? ' pri' : '') + '">' + (cam ? ICON.cam + ' 사진찍기' : ICON.folder + ' 갤러리에서 선택') + '<input type="file" accept="image/*"' + (cam ? ' capture="environment"' : ' multiple') + ' hidden onchange="rwAdd(this)"></label>';
  return topbar('서류작업 ›', '위험작업신청서') + '<div class="wrap list">' +
    '<div class="cssec"><label class="cssrch"><input id="rwQ" type="search" enterkeyhint="search" placeholder="날짜 · 업체명 · 위치 검색" aria-label="날짜 업체명 위치 검색" value="' + h(k.qv) + '" oninput="S.rw.qv=this.value" onkeydown="if(event.key===\'Enter\')rwSearch()"></label><button class="btn pri" onclick="rwSearch()">검색하기</button></div>' +
    '<div class="card rwadd"><div class="tbpb">' + pick(true) + pick(false) + '</div><small class="rwhint">찍거나 고르면 바로 저장됩니다. 날짜 태그 <input id="rwDay" type="date" value="' + h(k.day) + '" onchange="S.rw.day=this.value||rwToday()" aria-label="날짜 태그"> (기본: 오늘)</small>' +
    '<label class="rwlb">업체명 · 매장명 (직접 입력, 선택)</label><input id="rwCo" class="inp" maxlength="30" placeholder="예: OO인테리어" value="' + h(k.co) + '" oninput="S.rw.co=this.value">' +
    '<label class="rwlb">위치 (선택)</label><div class="rwfls">' + fl + '</div><small class="rwhint">비워 둬도 저장됩니다. 이후 저장하는 사진에 같은 값이 붙습니다.</small></div>' +
    '<div id="rwPend">' + rwPendHtml() + '</div>' +
    '<div class="cssec">' + (k.q ? '「' + h(k.q) + '」 검색 결과' : '최근 15일 · 이전 월별') + ' · <span id="rwN">' + (k.list ? k.list.length : '…') + '</span>장</div>' +
    '<div id="rwRes" class="card rwres">' + rwResHtml() + '</div>' +
    '<div class="nwbar" id="rwBar"><button type="button" class="btn pri" id="rwSaveB" onclick="rwSave()"' + (k.pdfBusy ? ' disabled' : '') + '>' + (k.pdfBusy ? '<span class="spin"></span>' : '저장') + '</button><button type="button" class="btn" onclick="rwPrint()">' + ICON.print + '인쇄 A4</button></div></div>';
}
function rwFloor(f) { const k = S.rw; k.floor = k.floor === f ? '' : f; render(); }
function rwSearch() { const k = S.rw; k.q = k.qv.trim(); k.open = {}; loadRw(); }
/* 사진 넣기: 글자가 읽히게 2400px·85%로 줄임(일반 현장 사진 1600px·70%보다 덜 줄임). 같은 사진을 연달아 고르면 건너뜀 */
async function rwAdd(el) {
  const fs = Array.from(el.files || []); el.value = ''; if (!fs.length) return;
  if (!window.WS_OFFLINE) return toast('바로가기 주소로 연 앱에서 저장해 주세요');
  const k = S.rw; let dup = 0;
  for (const f of fs) {
    const key = f.name + '|' + f.size + '|' + f.lastModified;
    if (k.keys.indexOf(key) !== -1) { dup++; continue; }
    try {
      const data = await shrinkJpeg(f, 2400, 0.85), r = await WS_OFFLINE.keep({ kind: 'rw_add', token: S.token, label: '위험작업신청서 사진', args: { day: k.day || rwToday(), co: k.co.trim(), floor: k.floor, data } });
      if (!r.ok) { toast(r.error); break; }
      k.keys.push(key); if (k.keys.length > 60) k.keys.shift();
    } catch (e) { toast(e.message); }
  }
  if (dup) toast(dup + '장은 이미 저장한 사진이라 건너뜁니다');
  rwRedraw(); WS_OFFLINE.flush();
}
const RW_NET = /fetch|network|load failed|연결|timeout|offline/i;
function rwFlush() { return window.WS_OFFLINE && WS_OFFLINE.flush(true); }
/* 올리기는 「보낼 일 상자」(offline.js, 결정 222)가 맡음: 기기에 보관 → 자동 재전송, 입력한 본인이 로그인했을 때만. 고유 번호 = job.id */
if (window.WS_OFFLINE) {
  WS_OFFLINE.handler('rw_add', async (j, ctx) => {
    const a = j.args; let r;
    try { r = await run('rwAdd', ctx.token, a.day, a.co, a.floor, a.data, j.id); }
    catch (e) {
      const m = String(e && e.message);
      if (m.indexOf('LOGIN') !== -1) logout(true);
      else if (RW_NET.test(m)) throw new Error('offline');   // 한글 통신 오류 문구도 상자가 「신호 문제」로 알아보게
      throw e;
    }
    const k = S.rw;
    if (r && r.ok && k && k.list && !k.list.some(x => x.id === r.item.id)) { k.list.push(r.item); k.list.sort((x, y) => x.day < y.day ? 1 : x.day > y.day ? -1 : 0); }
    return r;
  });
  WS_OFFLINE.on(() => { if (S.view === 'rw' && S.rw) rwRedraw(); });
}
async function rwDel(id) {
  if (!confirm('이 사진을 지울까요?')) return;
  const r = await call('rwDelete', id); if (!r.ok) return toast(r.error);
  const k = S.rw; k.list = k.list.filter(x => x.id !== id); rwRedraw(); toast('지웠습니다');
}
/* 사진 크게 보기: 이전·다음 · 확대 100~400% (스크롤로 이동) */
function rwView(id) { const k = S.rw, i = k.list.findIndex(x => x.id === id); if (i < 0) return; k.v = { i, z: 1 }; rwViewDraw(); }
function rwViewDraw() {
  const k = S.rw, v = k.v, x = k.list[v.i];
  $('layer').innerHTML = '<div class="rwv" role="dialog" aria-modal="true"><div class="rwvh"><span>' + h(rwDay(x.day)) + ' · ' + h(x.co || '(업체 미입력)') + (x.floor ? ' · ' + h(x.floor) : '') + ' · ' + h(x.at) + '</span><button type="button" class="btn sm" onclick="rwEdit(\'' + x.id + '\')">수정</button><button type="button" class="btn sm" onclick="rwClose()">닫기</button></div>' +
    '<div class="rwvb"><img src="' + h(x.src) + '" style="width:' + v.z * 100 + '%" alt="신청서 사진"></div>' +
    '<div class="rwvf"><button class="btn sm" onclick="rwNav(-1)"' + (v.i ? '' : ' disabled') + '>이전</button><button class="btn sm" onclick="rwZoom(-0.5)" aria-label="작게">−</button><b>' + Math.round(v.z * 100) + '%</b><button class="btn sm" onclick="rwZoom(0.5)" aria-label="크게">＋</button><button class="btn sm" onclick="rwNav(1)"' + (v.i < k.list.length - 1 ? '' : ' disabled') + '>다음</button></div></div>';
}
function rwClose() { S.rw.v = null; closeDialog(); }
function rwNav(d) { const v = S.rw.v; v.i = Math.max(0, Math.min(S.rw.list.length - 1, v.i + d)); v.z = 1; rwViewDraw(); }
function rwZoom(d) { const v = S.rw.v; v.z = Math.max(1, Math.min(4, v.z + d)); rwViewDraw(); }
/* 저장된 사진 문구(날짜·업체명·위치) 수정 */
function rwEdit(id) {
  const k = S.rw, x = k && k.list && k.list.find(y => y.id === id); if (!x) return;
  k.ed = { id: x.id, day: x.day, co: x.co || '', floor: x.floor || '', fromView: !!k.v, busy: false };
  rwEditDraw();
}
function rwEditDraw() {
  const e = S.rw.ed; if (!e) return;
  const fl = RW_FLOORS.map(f => '<button type="button" class="rwfl' + (e.floor === f ? ' on' : '') + '" aria-pressed="' + (e.floor === f) + '" onclick="rwEdFloor(\'' + f + '\')">' + f + '</button>').join('');
  dialog('<h2 class="ehdh">신청서 문구 수정</h2>' +
    '<label class="rwlb" for="rwEdDay">날짜 태그</label><input id="rwEdDay" class="inp" type="date" value="' + h(e.day) + '" onchange="S.rw.ed.day=this.value">' +
    '<label class="rwlb" for="rwEdCo">업체명 · 매장명</label><input id="rwEdCo" class="inp" maxlength="30" placeholder="예: OO인테리어" value="' + h(e.co) + '" oninput="S.rw.ed.co=this.value" onkeydown="if(event.key===\'Enter\')rwEditSave()">' +
    '<label class="rwlb">위치 (선택)</label><div class="rwfls">' + fl + '</div>' +
    '<div class="ehda"><button type="button" class="btn big" style="flex:1" onclick="rwEditClose()">취소</button><button type="button" class="btn pri big" style="flex:1" onclick="rwEditSave()"' + (e.busy ? ' disabled' : '') + '>저장</button></div>');
}
function rwEdFloor(f) { const e = S.rw.ed; if (!e) return; e.floor = e.floor === f ? '' : f; rwEditDraw(); }
function rwEditClose() {
  const k = S.rw, e = k && k.ed; k.ed = null;
  if (e && e.fromView) rwView(e.id); else closeDialog();
}
async function rwEditSave() {
  const k = S.rw, e = k && k.ed; if (!e || e.busy) return;
  e.busy = true; rwEditDraw();
  const r = await call('rwUpdate', e.id, e.day, e.co.trim(), e.floor);
  e.busy = false;
  if (!r.ok) { rwEditDraw(); return toast(r.error || '수정하지 못했습니다'); }
  const i = k.list.findIndex(x => x.id === r.item.id);
  if (i >= 0) k.list[i] = r.item;
  k.list.sort((a, b) => a.day < b.day ? 1 : a.day > b.day ? -1 : 0);
  k.ed = null; rwRedraw();
  if (e.fromView) rwView(r.item.id); else closeDialog();
  toast('수정했습니다');
}
/* 현재 화면에 펼쳐져(활성화) 있는 날짜 묶음만 추림 */
function rwOpenDays() {
  const k = S.rw; if (!k || !k.list || !k.list.length) return [];
  const days = rwDays(k.list), isOn = (key, def) => key in k.open ? k.open[key] : def;
  if (k.q) return days.filter((d, i) => isOn(d.day, i === 0));
  const cut = rwCutDay(14), recent = [], older = [];
  days.forEach(d => (d.day >= cut ? recent : older).push(d));
  const out = recent.filter((d, i) => isOn(d.day, i === 0)), mons = [];
  older.forEach(d => {
    const m = d.day.slice(0, 7); let M = mons.find(y => y.m === m);
    if (!M) mons.push(M = { m, days: [] }); M.days.push(d);
  });
  mons.forEach(M => { if (isOn('m:' + M.m, false)) M.days.forEach((d, j) => { if (isOn(d.day, j === 0)) out.push(d); }); });
  return out;
}
function rwPrintHtml(days) {
  const k = S.rw, total = days.reduce((s, d) => s + d.list.length, 0);
  return '<style>@page{size:A4;margin:10mm}.rwpr{font-family:"Noto Sans KR",sans-serif;color:#000}.rwpr h1{font-size:15pt;margin:0 0 1mm}.rwpr h2{font-size:11pt;margin:4mm 0 2mm;border-bottom:.3mm solid #000}' +
    '.rwpr .g{display:grid;grid-template-columns:repeat(4,1fr);gap:2mm}.rwpr .t{break-inside:avoid;font-size:7pt;line-height:1.3}.rwpr .b{aspect-ratio:4/3;background:#eceff3;display:flex;align-items:center;justify-content:center}.rwpr img{max-width:100%;max-height:100%;display:block}</style>' +
    '<div class="rwpr"><h1>위험작업신청서</h1><div style="font-size:8pt">에비뉴엘 잠실점 시설팀 · ' + (k.q ? '검색: ' + h(k.q) + ' · ' : '') + '출력 ' + rwToday() + ' · ' + total + '장</div>' +
    days.map(d => '<h2>' + rwDay(d.day) + ' (' + d.list.length + '장)</h2><div class="g">' + d.list.map(x => '<div class="t"><div class="b"><img src="' + h(x.src) + '" alt=""></div>' + (x.co ? h(x.co) : '(업체 미입력)') + (x.floor ? ' · ' + h(x.floor) : '') + ' ' + h(x.at.slice(6)) + '</div>').join('') + '</div>').join('') + '</div>';
}
/* 저장 = 현재 펼쳐져 있는(활성화된) 날짜의 사진을 A4 PDF 파일로 내려받기 */
async function rwSave() {
  const k = S.rw; if (!k || k.pdfBusy) return;
  if (!k.list || !k.list.length) return toast('저장할 사진이 없습니다');
  const days = rwOpenDays();
  if (!days.length) return toast('저장할 날짜를 먼저 펼쳐 주세요');
  k.pdfBusy = true; render();
  const name = (days.length === 1 ? days[0].day : rwToday()) + '_위험작업신청서.pdf';
  const wrap = document.createElement('div');
  wrap.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;overflow:hidden;z-index:-1';
  wrap.innerHTML = '<div class="rwpdf" style="width:794px;padding:28px;background:#fff;box-sizing:border-box">' + rwPrintHtml(days) + '</div>';
  document.body.appendChild(wrap);
  try {
    await loadH2p();
    const im = [...wrap.querySelectorAll('img')];
    await Promise.all(im.map(i => i.decode ? i.decode().catch(() => {}) : null));
    const keepY = window.scrollY; window.scrollTo(0, 0);
    let out;
    try {
      out = await html2pdf().set({ margin: 0, filename: name, image: { type: 'jpeg', quality: 0.9 },
        html2canvas: { scale: 2, useCORS: true, backgroundColor: '#ffffff', scrollX: 0, scrollY: 0, x: 0, y: 0, windowWidth: 794 },
        jsPDF: { unit: 'px', format: [794, 1123], orientation: 'portrait', hotfixes: ['px_scaling'] }, pagebreak: { mode: ['css'] } }).from(wrap.querySelector('.rwpdf')).outputPdf('blob');
    } finally { window.scrollTo(0, keepY); }
    const isBlob = out instanceof Blob, url = isBlob ? URL.createObjectURL(out) : out;
    const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    if (isBlob) setTimeout(() => URL.revokeObjectURL(url), 5000);
    toast('PDF로 저장했습니다');
  } catch (e) { toast('저장하지 못했습니다: ' + (e && e.message ? e.message : e)); }
  finally { k.pdfBusy = false; wrap.remove(); if (S.view === 'rw') render(); }
}
/* 인쇄 = A4 세로. 현재 펼쳐져 있는(활성화된) 날짜의 사진만 일자별로, 한 줄 4장 */
function rwPrint() {
  const k = S.rw; if (!k.list || !k.list.length) return toast('인쇄할 사진이 없습니다');
  const days = rwOpenDays();
  if (!days.length) return toast('인쇄할 날짜를 먼저 펼쳐 주세요');
  $('print').innerHTML = rwPrintHtml(days);
  const im = [...$('print').querySelectorAll('img')];
  Promise.all(im.map(i => i.decode ? i.decode().catch(() => {}) : null)).then(() => setTimeout(() => window.print(), 100));
}
