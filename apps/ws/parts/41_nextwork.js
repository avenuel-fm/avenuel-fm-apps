/* ── 명일 작업 예정 (WS_서류작업 9장, 결정 62·68) ── */
const NW_WORDS = ['고소작업', '사다리', '용접', '페인트'];   // 비고에 있으면 비고 글자만 빨간색 (결정 158)
const NW_CHIPS = ['사다리', '고소작업', '용접', '페인트'];   // 비고 빠른 선택 버튼 순서
const NW_DEPTS = ['전방파트', '기건파트'];
function nwHot(t) { return NW_WORDS.some(w => String(t || '').indexOf(w) !== -1); }
function nwDanger(r) { return nwHot(r.work) || nwHot(r.note); }
function nwWordsIn(t) { return NW_CHIPS.filter(w => String(t || '').indexOf(w) !== -1); }
function nwMissing(r) { return !nwHot(r.note) && nwHot(r.work) ? nwWordsIn(r.work) : []; }
function nwBlank() { return { dept: (S.user && NW_DEPTS.indexOf(S.user.part) !== -1) ? S.user.part : NW_DEPTS[0], place: '', work: '', note: '' }; }
function nwLeaveOk() { return !(S.nw && S.nw.dirty) || confirm('저장하지 않은 내용이 있습니다. 저장하지 않고 나갈까요?'); }
async function openNw() { S.nw = null; const p = takePre('nw'); go('nw'); if (p) nwSet(p); await loadNw('', true); }
async function loadNw(date, quiet) {
  const r = await call('nextWorkGet', date);
  if (!r.ok) { toast(r.error); return; }
  if (quiet && S.nw && (S.nw.dirty || S.nw.busy || S.nw.date !== r.date)) return;   // 뒤에서 새로 받는 중 고쳤으면 그대로 (저장 때 겹침은 ver로 알림)
  nwSet(r);
}
function nwRowKey(x) { return [x.dept || '', x.place || '', x.work || '', x.note || ''].join('\x1f'); }
function nwSet(r) {
  const prev = S.nw;
  const dates = Array.isArray(r.dates) ? r.dates.slice() : (prev && Array.isArray(prev.dates) ? prev.dates.slice() : []);
  if (r.rows && r.rows.length) { if (dates.indexOf(r.date) === -1) dates.push(r.date); }
  else { const k = dates.indexOf(r.date); if (k !== -1) dates.splice(k, 1); }
  S.nw = {
    date: r.date, defaultDate: r.defaultDate || (prev && prev.defaultDate), workDay: r.workDay || (prev && prev.workDay),
    prevDate: r.prevDate !== undefined ? r.prevDate : (prev ? prev.prevDate : ''),
    dates, ver: r.ver, by: r.by,
    baseKeys: (r.rows || []).map(nwRowKey),
    rows: r.rows.length ? r.rows.map(x => Object.assign({}, x)) : [nwBlank()], dirty: false, busy: false, conflict: null
  };
  if (S.view === 'nw') render();
}
function nwCal() {
  const n = S.nw, d = n.defaultDate || n.date;
  pickDate({ cur: n.date, home: d, marks: n.dates || [], homeLbl: '기본 일자로 (' + Number(d.slice(5, 7)) + '월 ' + Number(d.slice(8, 10)) + '일)',
    fn: ds => { if (ds !== S.nw.date && nwLeaveOk()) loadNw(ds); } });
}
function nwKo(d, wd) { return new Date(d + 'T12:00:00+09:00').toLocaleDateString('ko-KR', Object.assign({ year: 'numeric', month: 'long', day: 'numeric' }, wd ? { weekday: 'short' } : {})); }
function nwMd(d) { return Number(d.slice(5, 7)) + '월 ' + Number(d.slice(8, 10)) + '일'; }
function nwState() {
  const n = S.nw;
  return n.dirty ? '<span class="nwstate dirty"><i class="dot"></i>저장 안 함</span>' : n.ver ? '<span class="nwstate">' + ICON.ok + '저장됨</span>' : '';
}
function renderNw() {
  const n = S.nw;
  if (!n) return topbar('서류작업 ›', '명일 작업') + '<div class="wrap list"><div class="banner b-gray">불러오는 중…</div></div>';
  const meta = nwMd(n.workDay) + ' 작성' + (n.ver ? ' · 마지막 저장 ' + h(String(n.ver).slice(5, 16).replace('-', '/')) + ' ' + h(n.by) : ' · 아직 저장 안 함');
  const wd = new Date(n.date + 'T12:00:00+09:00').toLocaleDateString('ko-KR', { weekday: 'short' });
  const prevBtn = n.prevDate ? '<button type="button" class="btn sm nwprev" onclick="nwLoadPrev()">이전 작업 불러오기 (' + Number(n.prevDate.slice(5, 7)) + '/' + Number(n.prevDate.slice(8, 10)) + ')</button>' : '';
  const rows = n.rows.map((r, i) => {
    const miss = nwMissing(r);
    const chips = NW_CHIPS.map(w => {
      const on = String(r.note || '').indexOf(w) !== -1;
      return '<button type="button" class="nwkw' + (on ? ' on' : '') + '" data-w="' + w + '" aria-pressed="' + on + '" onmousedown="event.preventDefault()" onclick="nwToggleKw(' + i + ',\'' + w + '\')">' + w + '</button>';
    }).join('');
    const hint = '<button type="button" class="nwhint' + (miss.length ? '' : ' hide') + '" onmousedown="event.preventDefault()" onclick="nwFillNote(' + i + ')">비고에 「' + h(miss.join(', ')) + '」 넣기</button>';
    return '<div class="nwrow' + (nwDanger(r) ? ' danger' : '') + (miss.length ? ' has-hint' : '') + '" data-i="' + i + '">' +
      '<span class="nwno">' + (i + 1) + '</span>' +
      '<div class="seg" role="group" aria-label="' + (i + 1) + '번 부서">' + NW_DEPTS.map(d => '<button type="button" class="' + (r.dept === d ? 'on' : '') + '" aria-pressed="' + (r.dept === d) + '" onclick="nwDept(' + i + ',\'' + d + '\')">' + d + '</button>').join('') + '</div>' +
      '<label class="f-work"><span>작업 내용</span><input class="inp" maxlength="100" value="' + h(r.work) + '" oninput="nwInput(' + i + ',\'work\',this)"></label>' +
      '<label class="f-place"><span>작업장소</span><input class="inp" maxlength="40" value="' + h(r.place) + '" oninput="nwInput(' + i + ',\'place\',this)"></label>' +
      '<label class="f-note"><span>비고</span><input class="inp' + (nwHot(r.note) ? ' nwhot' : '') + '" maxlength="40" value="' + h(r.note) + '" oninput="nwInput(' + i + ',\'note\',this)"></label>' +
      '<button type="button" class="btn nwdel" onclick="nwDel(' + i + ')" aria-label="' + (i + 1) + '번 줄 지우기">' + ICON.x + '</button>' +
      '<div class="nwkws" aria-label="비고 위험 작업 빠른 선택"><span class="nwkw-lbl">위험 표시</span>' + chips + hint + '</div></div>';
  }).join('');
  return topbar('서류작업 ›', '명일 작업') + '<div class="wrap list">' +
    '<div class="card" style="padding:var(--sp-4)"><div class="nwhead"><b>명일 작업 일정 현황</b>' +
    '<button class="nwdate" data-date="' + h(n.date) + '" onclick="nwCal()" aria-label="일자 바꾸기">' + ICON.cal + nwMd(n.date) + ' (' + wd + ')</button></div>' +
    '<div class="nwmeta-row"><div class="nwmeta">' + meta + '</div>' + prevBtn + '</div></div>' +
    '<div class="nwrows"><div class="nwhd" aria-hidden="true"><span>순번</span><span>부서</span><span>작업장소</span><span>작업 내용</span><span>비고</span><span></span></div>' + rows +
    '<button type="button" class="btn nwadd" onclick="nwAdd()"' + (n.rows.length >= 30 ? ' disabled' : '') + '>' + ICON.plus + '줄 더하기</button></div>' +
    '<div class="nwbar" id="nwBar"><span id="nwState">' + nwState() + '</span>' +
    '<button class="btn" onclick="nwImage()">' + ICON.dl + '그림으로 저장</button>' +
    '<button class="btn pri" id="nwSave" onclick="nwSave()"' + (n.busy ? ' disabled' : '') + '>' + (n.busy ? '<span class="spin"></span>' : '저장') + '</button></div></div>';
}
function nwDirty() { S.nw.dirty = true; const e = $('nwState'); if (e) e.innerHTML = nwState(); }
function nwSyncRow(i, rowEl) {
  const el = rowEl || document.querySelector('.nwrow[data-i="' + i + '"]');
  if (!el || !S.nw || !S.nw.rows[i]) return;
  const r = S.nw.rows[i], miss = nwMissing(r);
  el.classList.toggle('danger', nwDanger(r));
  el.classList.toggle('has-hint', miss.length > 0);
  const noteIn = el.querySelector('.f-note input');
  if (noteIn) {
    if (noteIn.value !== r.note) noteIn.value = r.note;
    noteIn.classList.toggle('nwhot', nwHot(r.note));
  }
  el.querySelectorAll('.nwkw').forEach(b => {
    const on = String(r.note || '').indexOf(b.getAttribute('data-w')) !== -1;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  });
  const hb = el.querySelector('.nwhint');
  if (hb) {
    hb.classList.toggle('hide', !miss.length);
    if (miss.length) hb.textContent = '비고에 「' + miss.join(', ') + '」 넣기';
  }
}
// 입력 중에는 다시 그리지 않음 (글자 칸 초점 유지) — 빨간색·칩·누락 안내만 바로 바꿈
function nwInput(i, k, el) {
  S.nw.rows[i][k] = el.value; nwDirty();
  nwSyncRow(i, el.closest('.nwrow'));
}
function nwToggleKw(i, w) {
  const r = S.nw && S.nw.rows[i]; if (!r) return;
  let cur = String(r.note || '').trim();
  if (cur.indexOf(w) !== -1) {
    cur = cur.split(w).join('').replace(/\s*,\s*,+/g, ', ').replace(/^[\s,]+|[\s,]+$/g, '').replace(/\s{2,}/g, ' ');
  } else {
    const next = cur ? cur + ', ' + w : w;
    if (next.length > 40) { toast('비고는 40자까지 입력할 수 있습니다'); return; }
    cur = next;
  }
  r.note = cur; nwDirty(); nwSyncRow(i);
}
function nwFillNote(i) {
  const r = S.nw && S.nw.rows[i]; if (!r) return;
  const miss = nwMissing(r); if (!miss.length) return;
  let cur = String(r.note || '').trim();
  for (const w of miss) {
    if (cur.indexOf(w) !== -1) continue;
    const next = cur ? cur + ', ' + w : w;
    if (next.length > 40) { toast('비고는 40자까지 입력할 수 있습니다'); break; }
    cur = next;
  }
  r.note = cur; nwDirty(); nwSyncRow(i);
}
async function nwLoadPrev() {
  const n = S.nw; if (!n || !n.prevDate || n.busy) return;
  const prev = n.prevDate;
  const r = await call('nextWorkGet', prev);
  if (!r.ok) { toast(r.error); return; }
  if (!r.rows || !r.rows.length) { toast('불러올 이전 작업이 없습니다'); return; }
  const cur = nwFilled();
  if (cur.length) {
    if (!confirm('지금 입력 중인 내용 아래에 ' + nwMd(prev) + ' 작업 ' + r.rows.length + '줄을 이어 붙일까요?')) return;
    const merged = cur.concat(r.rows.map(x => Object.assign({}, x)));
    const cut = merged.length > 30;
    S.nw.rows = merged.slice(0, 30);
    nwDirty(); render();
    toast(cut ? '30줄까지만 이어 붙였습니다. 확인 후 저장해 주세요' : nwMd(prev) + ' 작업을 이어 붙였습니다. 확인 후 저장해 주세요');
  } else {
    S.nw.rows = r.rows.map(x => Object.assign({}, x));
    nwDirty(); render();
    toast(nwMd(prev) + ' 작업 ' + r.rows.length + '줄을 불러왔습니다. 확인 후 저장해 주세요');
  }
}
function nwDept(i, d) { S.nw.rows[i].dept = d; nwDirty(); render(); }
function nwAdd() {
  S.nw.rows.push(nwBlank()); nwDirty(); render();
  const all = document.querySelectorAll('.nwrow .f-work input'); if (all.length) all[all.length - 1].focus();
}
function nwDel(i) {
  const r = S.nw.rows[i];
  if ((r.place || r.work || r.note) && !confirm((i + 1) + '번 줄을 지울까요?')) return;
  S.nw.rows.splice(i, 1); if (!S.nw.rows.length) S.nw.rows.push(nwBlank());
  nwDirty(); render();
}
function nwFilled() { return S.nw.rows.filter(r => (r.place || '').trim() || (r.work || '').trim() || (r.note || '').trim()); }
function nwConflict(r, mine) {
  S.nw.conflict = { r, mine };
  const who = h(r.by || '다른 사람');
  dialog('<div style="display:flex;align-items:center;margin-bottom:var(--sp-2)"><div class="fname"><b style="font-size:var(--size-l)">다른 사람이 먼저 저장했습니다</b><small>' + who + '님이 먼저 고쳤습니다 (서버 ' + r.rows.length + '줄 · 내 입력 ' + mine.length + '줄)</small></div><button class="back" onclick="closeDialog()" aria-label="닫기">✕</button></div>' +
    '<div class="banner b-info" style="margin-bottom:var(--sp-3)">바로 덮어쓰지 않고 내 입력을 지켜 두었습니다. 아래에서 반영 방법을 골라 주세요.</div>' +
    '<div class="nwcf-acts">' +
    '<button type="button" class="btn pri big" id="nwCfMerge" onclick="nwConflictMerge()">먼저 저장된 내용 뒤에 내 작업 이어 붙이기</button>' +
    '<button type="button" class="btn big" id="nwCfReload" onclick="nwConflictReload()">내 입력 버리고 새 내용 불러오기</button></div>');
}
function nwConflictMerge() {
  const c = S.nw && S.nw.conflict; if (!c) return;
  const seen = new Set(c.r.rows.map(nwRowKey));
  const base = new Set(S.nw.baseKeys || []);
  const added = c.mine.filter(x => { const k = nwRowKey(x); return !seen.has(k) && !base.has(k); });
  const merged = c.r.rows.map(x => Object.assign({}, x)).concat(added);
  const cut = merged.length > 30;
  S.nw.ver = c.r.ver; S.nw.by = c.r.by;
  S.nw.baseKeys = c.r.rows.map(nwRowKey);
  S.nw.rows = merged.length ? merged.slice(0, 30) : [nwBlank()];
  S.nw.dirty = true; S.nw.conflict = null;
  closeDialog(); render();
  toast(cut ? '30줄까지만 이어 붙였습니다. 확인 후 저장해 주세요' : (added.length ? '내 작업 ' + added.length + '줄을 이어 붙였습니다. 확인 후 저장해 주세요' : '먼저 저장된 내용과 같습니다. 확인 후 저장해 주세요'));
}
function nwConflictReload() {
  const c = S.nw && S.nw.conflict; if (!c) return;
  S.nw.conflict = null; closeDialog(); nwSet(c.r); toast('새 내용을 불러왔습니다');
}
async function nwSave() {
  const n = S.nw; if (n.busy) return;
  const mine = nwFilled().map(x => Object.assign({}, x));
  n.busy = true; render();
  try {
    const r = await call('nextWorkSave', n.date, mine, n.ver || '');
    if (r.conflict) { n.busy = false; render(); toast(r.error); nwConflict(r, mine); return; }
    if (!r.ok) { n.busy = false; render(); toast(r.error); return; }
    nwSet(r); toast('저장했습니다');
  } catch (e) { n.busy = false; render(); }
}

/* 그림 파일(PNG) — 양식 v2 칸 순서 그대로, 색·글자·모서리는 공통 디자인 값(결정 150). 그림 칸 1000px를 2배(가로 2000px)로 그림 */
function nwDraw() {
  const n = S.nw, rows = nwFilled(), W = 1000, SC = 2, PAD = 32;
  const css = getComputedStyle(document.documentElement), T = k => css.getPropertyValue(k).trim();
  const NAVY = T('--navy'), SUB = T('--text-sub'), LINE = T('--line'), TINT = T('--tint'), ERR = T('--error'), R = parseInt(T('--radius'), 10);
  const COLS = [['구 분', 160], ['순번', 52], ['부 서', 110], ['작업장소', 150], ['작업 내용', 0], ['비 고', 130]];
  COLS[4][1] = W - PAD * 2 - COLS.reduce((a, c) => a + c[1], 0);
  const cv = document.createElement('canvas'), g = cv.getContext('2d');
  const font = (w, px) => { g.font = w + ' ' + px + 'px ' + T('--font'); };
  function wrap(t, maxW) {   // 칸 너비에 맞춰 글자 단위로 줄바꿈
    font(400, 15); const out = []; let line = '';
    for (const ch of String(t || '')) { if (g.measureText(line + ch).width > maxW && line) { out.push(line); line = ch; } else line += ch; }
    out.push(line); return out;
  }
  const cells = rows.map((r, i) => [String(i + 1), r.dept, r.place, r.work, r.note].map((t, j) => wrap(t, COLS[j + 1][1] - 24)));
  const rowH = cells.map(c => Math.max(40, 16 + Math.max(...c.map(l => l.length)) * 24));
  const tableY = 120, headH = 40, bodyH = Math.max(rowH.reduce((a, b) => a + b, 0), 80), TW = W - PAD * 2, TH = headH + bodyH, H = tableY + TH + 64;
  cv.width = W * SC; cv.height = H * SC; g.scale(SC, SC);
  g.fillStyle = T('--white'); g.fillRect(0, 0, W, H);
  g.textBaseline = 'middle';
  font(600, 24); g.fillStyle = NAVY; g.fillText('■ 에비뉴엘 시설팀 명일 작업 일정 현황', PAD, 48);
  function rr(x0, y0, w, hh, r) { g.beginPath(); g.moveTo(x0 + r, y0); g.arcTo(x0 + w, y0, x0 + w, y0 + hh, r); g.arcTo(x0 + w, y0 + hh, x0, y0 + hh, r); g.arcTo(x0, y0 + hh, x0, y0, r); g.arcTo(x0, y0, x0 + w, y0, r); g.closePath(); }
  const [yy, mm, dd] = n.date.split('-');
  let x = PAD; font(500, 15);
  const put = (t, box) => {
    const w = g.measureText(t).width + (box ? 24 : 0);
    if (box) { g.fillStyle = TINT; rr(x, 76, w, 32, R); g.fill(); g.strokeStyle = LINE; g.lineWidth = 1; g.stroke(); }
    g.fillStyle = NAVY; g.fillText(t, x + (box ? 12 : 0), 92);
    x += w + 8;
  };
  put('일자 :'); put(yy, 1); put('년'); put(String(Number(mm)), 1); put('월'); put(String(Number(dd)), 1); put('일');
  g.save(); rr(PAD, tableY, TW, TH, R); g.clip();
  g.fillStyle = TINT; g.fillRect(PAD, tableY, TW, headH);
  const colX = []; let cx = PAD; COLS.forEach(c => { colX.push(cx); cx += c[1]; });
  font(600, 15); g.fillStyle = NAVY; g.textAlign = 'center';
  COLS.forEach((c, j) => g.fillText(c[0], colX[j] + c[1] / 2, tableY + headH / 2));
  let y = tableY + headH;
  cells.forEach((c, i) => {
    if (nwDanger(rows[i])) { g.fillStyle = TINT; g.fillRect(colX[1], y, TW - COLS[0][1], rowH[i]); }
    if (i) { g.fillStyle = LINE; g.fillRect(colX[1], y, TW - COLS[0][1], 1); }
    font(400, 15);
    c.forEach((lines, j) => {
      const col = j + 1, left = col === 4;
      g.fillStyle = col === 5 && nwHot(rows[i].note) ? ERR : NAVY;   // 위험 낱말이 든 비고만 빨간색 (결정 158)
      g.textAlign = left ? 'left' : 'center';
      const top = y + rowH[i] / 2 - (lines.length - 1) * 12;
      lines.forEach((l, k) => g.fillText(l, left ? colX[col] + 12 : colX[col] + COLS[col][1] / 2, top + k * 24));
    });
    y += rowH[i];
  });
  g.fillStyle = LINE; colX.slice(1).forEach(cx2 => g.fillRect(cx2, tableY, 1, TH));
  g.fillRect(PAD, tableY + headH - 1, TW, 1);
  font(500, 15); g.fillStyle = NAVY; g.textAlign = 'center';
  g.fillText('㈜맥서브', PAD + COLS[0][1] / 2, tableY + headH + bodyH / 2 - 12); g.fillText('에비뉴엘 잠실점', PAD + COLS[0][1] / 2, tableY + headH + bodyH / 2 + 12);
  g.restore();
  g.strokeStyle = LINE; g.lineWidth = 1; rr(PAD + .5, tableY + .5, TW - 1, TH - 1, R); g.stroke();
  g.textAlign = 'left'; font(400, 13); g.fillStyle = SUB;
  g.fillText('※ 사다리, 위험물작업(용접·페인트) 작업은 빨간색으로 표시', PAD, tableY + TH + 28);
  return cv;
}
async function nwImage() {
  if (!nwFilled().length) { toast('작업을 한 줄 이상 입력해 주세요'); return; }
  if (S.nw.dirty) toast('저장하지 않은 내용도 그림에 들어갑니다');
  try { if (document.fonts) await document.fonts.ready; } catch (e) {}
  const url = nwDraw().toDataURL('image/png'), name = S.nw.date + '_명일작업예정.png';
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  // 앱 화면 안에서 내려받기가 막히는 휴대폰도 있어, 그림을 같이 보여 줌 (길게 눌러 저장)
  dialog('<div style="display:flex;align-items:center;margin-bottom:var(--sp-2)"><div class="fname"><b style="font-size:var(--size-l)">그림으로 저장</b><small>' + h(name) + '</small></div><button class="back" onclick="closeDialog()" aria-label="닫기">✕</button></div>' +
    '<img class="nwimg" id="nwImg" src="' + url + '" alt="명일 작업 일정 현황 ' + h(S.nw.date) + '">' +
    '<div class="banner b-info" style="margin-top:var(--sp-2)">내려받기가 되지 않으면 위 그림을 <b>길게 눌러 「이미지 저장」</b>을 고르세요.</div>' +
    '<a class="btn pri big" style="width:100%;margin-top:var(--sp-2)" href="' + url + '" download="' + h(name) + '">다시 내려받기</a>');
}

