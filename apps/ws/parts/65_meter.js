/* ── 점검 › 계량기 검침 (WS_계량기검침, 결정 414): 월말 검침. 전기 = 사진(저장) + 검침값 → 엑셀(매장명·검침값). 수도 = 냉수·온수·환수 전월·금월 + 매장 직원 서명 → PDF. 수도 사진은 보고 적는 용도라 보내지 않음 ── */
const MT_KIND = { elec: '전기계량기 수검침', water: '수도계량기 수검침' };
const MT_TYPES = ['냉수', '온수', '환수'];
const MT_NAMES = ['일반', '비상'];   // 전기 계량기 기본 이름: 번갈아 (결정 430). 기본 이름이면 회색 글자
// 수도 매장 32곳(29_meter.sql ws_mt_preset_)의 층: 매장 번호 w01~w32 순서
const MT_FLOOR = 'B3F B1F B1F 1F 1F 1F 1F 1F 1F 1F 1F 1F 1F 1F 2F 2F 2F 2F 3F 4F 4F 6F 6F 6F 6F 6F 6F 6F 6F 6F 6F 6F'.split(' ');
const MT_FLOORS = ['', 'B3F', 'B2F', 'B1F', '1F', '2F', '3F', '4F', '5F', '6F', '7F', '8F', '9F', '10F', '옥상'];
const MT_ZONE1 = ['B3F', 'B2F', 'B1F', '1F', '2F'];
const MT_ZONE = ['1구역 (B3F~2F)', '2구역 (3F~6F)'];
function mtNo(s) { const m = /^w(\d\d)$/.exec(s.k); return m ? Number(m[1]) : 0; }
function mtFloor(s) { return (s && s.floor) || MT_FLOOR[mtNo(s) - 1] || ''; }
function mtZone(s) { const fl = mtFloor(s); if (fl) return MT_ZONE1.includes(fl) ? 0 : 1; const n = mtNo(s); return n && n <= 18 ? 0 : 1; }   // PDF 구역 구분용
function mtTypeCls(t) { return t === '냉수' ? 't-c' : t === '온수' ? 't-h' : t === '환수' ? 't-r' : ''; }
const MT_NUM = /^(\d{1,9}(\.\d{1,3})?)?$/;
const MT_SNUM = /^-?(\d{1,9}(\.\d{1,3})?)?$/;
function mtKey() { return Math.random().toString(36).slice(2, 10); }
function mtMeter(t) { return { k: mtKey(), t: t || '', mul: '', prev: '', v: '', use: '', broken: false, photo: null }; }
function mtStore(kind) {
  const m = kind === 'water' ? MT_TYPES.map(mtMeter) : [Object.assign(mtMeter(MT_NAMES[0]), { mul: '1' })];
  return { k: mtKey(), name: '', floor: '', note: '', signer: '', sign: null, meters: m };
}
function openMeter() {
  if (!window.WS_API) return toast('계량기 검침은 바로가기 앱(Supabase)에서만 열립니다');
  go('meter');
}
function renderMeter() {
  const R = (k, name, sm) => '<button class="row" onclick="openMt(\'' + k + '\')"><span class="ico" style="background:var(--blue-bg);color:var(--blue)">' + ICON.meter + '</span><span class="fname"><b style="font-size:var(--size-m)">' + name + '</b><small>' + sm + '</small></span>' + ICON.chev + '</button>';
  return topbar('점검 ›', '계량기 검침') + '<div class="wrap list">' + R('elec', MT_KIND.elec, '사진 · 검침값 · 엑셀 받기') + R('water', MT_KIND.water, '냉수·온수·환수 · 매장 서명 · PDF') + '</div>';
}
const MT_POS_KEY = 'ws_mt_pos';
function mtPosSave() {
  try {
    const g = S.mt; if (!g || !g.kind) return;
    sessionStorage.setItem(MT_POS_KEY, JSON.stringify({ kind: g.kind, ym: g.ym, idx: g.idx || 0, list: !!g.list, fromList: !!g.fromList, ts: Date.now() }));
  } catch (e) {}
}
function mtPosClear() { try { sessionStorage.removeItem(MT_POS_KEY); } catch (e) {} }
function mtResumePos() {
  if (!window.WS_API) return false;
  let p = null;
  try { p = JSON.parse(sessionStorage.getItem(MT_POS_KEY) || 'null'); } catch (e) {}
  if (!p || !MT_KIND[p.kind] || !p.ym || Date.now() - (p.ts || 0) > 1800000) { mtPosClear(); return false; }
  openMt(p.kind, p);
  toast('이전 검침 화면으로 복구했습니다');
  return true;
}
async function openMt(kind, restore) {
  mtClear();
  const ym = (restore && restore.ym) || rwToday().slice(0, 7);
  S.mt = { kind, ym, stores: null, ph: {}, avg3: {}, mgr: false, list: !!(restore && restore.list), fromList: !!(restore && restore.fromList), idx: (restore && Number(restore.idx)) || 0, removed: [], reordered: false };
  mtPosSave();
  go('mt');
  await mtLoad(ym, !!(restore && restore.list));
}
let mtCamStream = null;
function mtCamStop() {
  if (mtCamStream) { try { mtCamStream.getTracks().forEach(t => t.stop()); } catch (e) {} mtCamStream = null; }
}
function mtClear() { mtCamStop(); if (S.mt && S.mt.ph) { Object.values(S.mt.ph).forEach(u => { if (String(u).startsWith('blob:')) URL.revokeObjectURL(u); }); S.mt.ph = {}; } }
function mtSet(r) {
  const g = S.mt; g.stores = r.stores.length ? r.stores : [mtStore(g.kind)]; g.saved = r.saved; g.avg3 = r.avg3 || {}; g.stores.forEach(x => { x.snap = mtSnap(x); if (g.kind === 'elec') x.meters.forEach((m, j) => { m.t = m.t || MT_NAMES[j % 2]; }); }); g.ch = {}; g.dirty = false; g.pdfUrl = null;
  g.idx = Math.max(0, Math.min(g.idx || 0, g.stores.length - 1));
}
async function mtLoad(ym, forceList) {
  const g = S.mt; let r; try { r = await call('mtGet', g.kind, ym); } catch (e) { return; }
  if (S.mt !== g || g.ym !== ym) return;
  if (!r.ok) return toast(r.error || '불러오지 못했습니다');
  mtSet(r); g.list = !!forceList; if (S.view === 'mt') { mtRestore(); render(); }
}
// 저장 전 입력(값·이름·서명, 사진 제외)을 휴대폰에 담아 둠 — 앱이 꺼져도 이어서 입력 (결정 430)
function mtDraftKey() { return 'ws_mt_draft_' + ((S.user && S.user.name) || '') + '_' + S.mt.kind + '_' + S.mt.ym; }
function mtDraft() {
  const g = S.mt, L = (g.stores || []).filter(s => g.ch[s.k]).map(s => Object.assign({}, s, { meters: s.meters.map(m => Object.assign({}, m, { photo: null })) }));
  store(mtDraftKey(), L.length ? JSON.stringify(L) : null);
}
function mtRestore() {
  const g = S.mt; let L = null; try { L = JSON.parse(store(mtDraftKey())); } catch (e) { }
  if (!L || !L.length) return;
  if (!confirm('저장하지 않은 입력이 휴대폰에 남아 있습니다. 이어서 입력할까요?\n(사진은 다시 찍어야 합니다)')) return store(mtDraftKey(), null);
  L.forEach(d => {
    const i = g.stores.findIndex(s => s.k === d.k), old = i < 0 ? [] : g.stores[i].meters;
    d.meters.forEach(m => { const o = old.find(x => x.k === m.k); m.photo = o ? o.photo : null; });
    if (i < 0) g.stores.push(d); else g.stores[i] = d;
    g.ch[d.k] = 1;
  });
  g.dirty = true; g.list = false;
}
function mtLeaveOk() {
  if (!(S.mt && S.mt.dirty)) return true;
  if (!confirm('저장하지 않은 내용이 있습니다. 저장하지 않고 나갈까요?')) return false;
  store(mtDraftKey(), null); return true;
}
function mtBack() {
  const g = S.mt;
  if (g && g.mgr) {
    const dirty = g.dirty || g.reordered || (g.removed && g.removed.length);
    if (dirty && !confirm('저장하지 않은 내용이 있습니다. 저장하지 않고 나갈까요?')) return;
    store(mtDraftKey(), null);
    g.mgr = false; g.dirty = false; g.reordered = false; g.removed = []; g.list = false; g.fromList = false;
    if (dirty) { mtClear(); g.stores = null; render(); mtLoad(g.ym, false); }
    else { render(); window.scrollTo(0, 0); }
    return;
  }
  if (g && g.list) {
    g.list = false; g.fromList = false;
    render(); window.scrollTo(0, 0);
    return;
  }
  if (g && g.fromList) {
    g.list = true; g.fromList = false;
    render(); window.scrollTo(0, 0);
    return;
  }
  if (!mtLeaveOk()) return;
  if (g) g.dirty = false;
  mtPosClear();
  go('meter');
}
function mtNavStore(d) {
  const g = S.mt; if (!g || !g.stores || !g.stores.length) return;
  const n = (g.idx || 0) + d;
  if (n < 0 || n >= g.stores.length) return;
  g.idx = n; mtPosSave(); render(); window.scrollTo(0, 0);
}
function mtListToggle() {
  const g = S.mt; if (!g) return;
  g.list = !g.list; g.fromList = false; g.mgr = false; mtPosSave(); render(); window.scrollTo(0, 0);
}
function mtMonth(d) {
  const g = S.mt, [y, m] = g.ym.split('-').map(Number), x = new Date(Date.UTC(y, m - 1 + d, 1)).toISOString().slice(0, 7);
  if (g.busy || x > rwToday().slice(0, 7) || !mtLeaveOk()) return;
  mtClear(); g.stores = null; g.dirty = false; g.ym = x; mtPosSave(); render(); mtLoad(x);
}
function mtState() {
  const g = S.mt, all = (g.stores || []).flatMap(s => s.meters), n = all.filter(m => m.v !== '' || (m.use || '') !== '' || !!m.broken).length;
  return '입력 ' + n + '/' + all.length + (g.dirty ? ' · <b>저장 안 함</b>' : g.saved ? ' · 저장됨' : '');
}
function mtTouch(i) { const g = S.mt; g.ch[g.stores[i].k] = 1; g.dirty = true; g.pdfUrl = null; mtDraft(); const e = $('mtState'); if (e) e.innerHTML = mtState(); }
// 수도: 서명할 때 있던 숫자를 고치면 서명을 지움. 비어 있던 칸을 나중에 채우는 것은 그대로 둠 (결정 428)
function mtSnap(s) { const o = {}; s.meters.forEach(m => { if (m.prev !== '' || m.v !== '' || (m.use || '') !== '' || m.broken) o[m.k] = [m.t, m.prev, m.v, !!m.broken, m.use || '']; }); return o; }
function mtUnsign(i) {
  const s = S.mt.stores[i]; if (!s.sign) return;
  const same = Object.entries(s.snap || {}).every(([k, a]) => { const m = s.meters.find(x => x.k === k); return m && m.t === a[0] && (a[1] === '' || m.prev === a[1]) && (a[2] === '' || m.v === a[2]) && !!m.broken === !!a[3] && (a[4] === '' || (m.use || '') === a[4]); });
  if (same) return;
  mtSignClear(i); toast('값이 바뀌어 ' + (s.name || '매장') + ' 서명을 다시 받아야 합니다');
}
function mtName(i, el) { S.mt.stores[i].name = el.value; mtTouch(i); }
function mtNote(i, el) { S.mt.stores[i].note = el.value; mtTouch(i); }
function mtMul(m) {
  const s = String((m && m.mul) || '').replace(/,/g, '').trim();
  const n = s && MT_NUM.test(s) ? Number(s) : 1;
  return n > 0 ? n : 1;
}
function mtLow(m) { return !m.broken && m.v !== '' && m.prev !== '' && mtNum(m.v) < mtNum(m.prev); }   // 계량기 교체일 수 있어 알리기만 함
function mtEq(m) { return !m.broken && m.v !== '' && m.prev !== '' && mtNum(m.v) === mtNum(m.prev); }
function mtAnomaly(m) {
  if (m.broken) return '';
  const u = mtUsage(m);
  if (u.val === null || u.val <= 0) return '';
  const avg = Number((S.mt && S.mt.avg3 && S.mt.avg3[m.k]) || 0);
  if (!(avg > 0)) return '';
  const pct = Math.round(((u.val - avg) / avg) * 100);
  const avgTxt = Number.isInteger(avg) ? avg.toLocaleString('ko-KR') : Number(avg.toFixed(1)).toLocaleString('ko-KR');
  if (pct >= 20) return '3개월 평균(' + avgTxt + ') 대비 +' + pct + '% 급증 (누수·오입력 확인)';
  if (pct <= -20) return '3개월 평균(' + avgTxt + ') 대비 ' + pct + '% 급감 (계량기 이상·오입력 확인)';
  return '';
}
function mtWarn(m) { return mtLow(m) ? '전월보다 적은 값입니다' : mtEq(m) ? '전월과 같은 값입니다' : mtAnomaly(m); }
function mtUsage(m) {
  const us = String((m && m.use) || '').replace(/,/g, '').trim();
  if (us !== '' && MT_SNUM.test(us) && us !== '-') {
    const d = Math.round(Number(us) * 1000) / 1000;
    const txt = Number.isInteger(d) ? d.toLocaleString('ko-KR') : Number(d.toFixed(3)).toLocaleString('ko-KR');
    return { txt, bad: d <= 0, val: d, manual: true };
  }
  if (m.broken) return { txt: '고장', bad: true, val: null, manual: false };
  const vs = String(m.v || '').replace(/,/g, '').trim(), ps = String(m.prev || '').replace(/,/g, '').trim();
  if (!vs || !ps || !MT_NUM.test(vs) || !MT_NUM.test(ps)) return { txt: '-', bad: false, val: null, manual: false };
  const d = Math.round((Number(vs) - Number(ps)) * mtMul(m) * 1000) / 1000;
  const txt = Number.isInteger(d) ? d.toLocaleString('ko-KR') : Number(d.toFixed(3)).toLocaleString('ko-KR');
  return { txt, bad: d <= 0, val: d, manual: false };
}
function mtBroken(i, j, checked) {
  const m = S.mt.stores[i].meters[j];
  m.broken = !!checked;
  if (m.broken) m.v = '';
  mtUnsign(i); mtTouch(i); render();
}
function mtIn(i, j, f, el) {
  const m = S.mt.stores[i].meters[j]; m[f] = el.value.trim();
  if (f === 'prev' || f === 'v') m.use = '';
  mtUnsign(i); mtTouch(i);
  if (f === 't') el.className = 'mttype ' + mtTypeCls(m.t);
  const c = el.closest('.mtc'), w = mtWarn(m), u = mtUsage(m);
  if (c) {
    c.classList.toggle('low', !!w);
    const lo = c.querySelector('.mtlow'); if (lo) lo.textContent = w;
    const ue = c.querySelector('.mtuse');
    if (ue) { ue.className = 'mtuse' + (u.bad ? ' bad' : ''); const ui = ue.querySelector('.mtuse-in'); if (ui) ui.value = u.val !== null ? u.txt : ''; }
  }
}
function mtUseIn(i, j, el) {
  const m = S.mt.stores[i].meters[j];
  m.use = el.value.trim();
  mtUnsign(i); mtTouch(i);
  const u = mtUsage(m), ue = el.closest('.mtuse'), c = el.closest('.mtc'), w = mtWarn(m);
  if (ue) ue.className = 'mtuse' + (u.bad ? ' bad' : '');
  if (c) { c.classList.toggle('low', !!w); const lo = c.querySelector('.mtlow'); if (lo) lo.textContent = w; }
}
function mtUseBlur(i, j, el) {
  const m = S.mt.stores[i].meters[j];
  const w = mtWarn(m); if (w) toast(w);
  if (m.use) return;
  const u = mtUsage(m);
  el.value = u.val !== null ? u.txt : '';
  const ue = el.closest('.mtuse');
  if (ue) ue.className = 'mtuse' + (u.bad ? ' bad' : '');
}
function mtBlur(i, j) { const w = mtWarn(S.mt.stores[i].meters[j]); if (w) toast(w); }
function mtLabel(i, j, el) { S.mt.stores[i].meters[j].t = el.value.trim(); el.classList.toggle('def', MT_NAMES.includes(el.value.trim())); mtTouch(i); }
function mtLabelEnd(i, j, el) { if (!el.value.trim()) { el.value = MT_NAMES[j % 2]; mtLabel(i, j, el); } }   // 비우면 기본 이름
function mtAddStore() {
  const g = S.mt; if (g.stores.length >= 200) return toast('매장은 200곳까지 넣을 수 있습니다');
  const s = mtStore(g.kind); g.stores.push(s); g.q = ''; g.list = false; g.del = false; render(); mtScrollCard(s.k);
}
function mtDelToggle() { S.mt.del = !S.mt.del; render(); }
async function mtRmStore(i) {
  const g = S.mt, s = g.stores[i]; if (g.busy || !confirm((s.name || '이 매장') + '을(를) 이 달 검침에서 삭제할까요?\n바로 삭제되며 되돌릴 수 없습니다.')) return;
  g.busy = true; render();
  let r; try { r = await call('mtSave', { kind: g.kind, ym: g.ym, removed: [s.k], stores: [] }); } catch (e) { g.busy = false; render(); return; }
  g.busy = false;
  if (!r.ok) { render(); return toast(r.error || '삭제하지 못했습니다'); }
  g.stores.splice(g.stores.indexOf(s), 1); delete g.ch[s.k]; mtDraft(); g.saved = true; g.dirty = Object.keys(g.ch).length > 0; g.pdfUrl = null;
  if (!g.stores.length) g.stores.push(mtStore(g.kind));
  render(); toast('삭제했습니다');
}
function mtRmPhoto(i, j) {
  const g = S.mt, m = g.stores[i].meters[j];
  if (g.kind === 'elec') { if (!m.photo) return; m.photo = null; mtTouch(i); }
  else { if (!g.ph[m.k]) return; URL.revokeObjectURL(g.ph[m.k]); delete g.ph[m.k]; }
  render();
}
function mtAddMeter(i) { const L = S.mt.stores[i].meters; if (L.length >= 10) return toast('계량기는 매장마다 10개까지 넣을 수 있습니다'); L.push(mtMeter(S.mt.kind === 'water' ? MT_TYPES[0] : MT_NAMES[L.length % 2])); mtUnsign(i); mtTouch(i); render(); }
function mtRmMeter(i, j) { const L = S.mt.stores[i].meters, m = L[j]; if ((m.v || m.photo) && !confirm('이 계량기를 지울까요?')) return; L.splice(j, 1); mtUnsign(i); mtTouch(i); render(); }
function mtCamClose() { mtCamStop(); closeDialog(); }
function mtCamNative(i, j) {
  mtCamStop(); closeDialog(); mtPosSave();
  const inp = $('mtf-' + i + '-' + j);
  if (inp) inp.click();
}
async function mtCamOpen(i, j) {
  mtPosSave();
  if (!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)) return mtCamNative(i, j);
  mtCamStop();
  const g = S.mt, s = g.stores[i], m = s.meters[j];
  dialog('<h2 class="ehdh">' + h((s.name || '매장') + ' · ' + (g.kind === 'water' ? (m.t || '계량기 ' + (j + 1)) : '계량기 촬영')) + '</h2>' +
    '<div class="mtcam-box"><video id="mtCamV" class="mtcam-v" autoplay playsinline muted></video><div id="mtCamSt" class="mtcam-st">카메라를 켜는 중…</div></div>' +
    '<div class="ehda"><button class="btn big" onclick="mtCamClose()">닫기</button><button class="btn big" onclick="mtCamNative(' + i + ',' + j + ')">기본 카메라</button><button class="btn big pri" id="mtCamBtn" disabled onclick="mtCamSnap(' + i + ',' + j + ')">촬영</button></div>');
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1600 }, height: { ideal: 1200 } }, audio: false });
    const v = $('mtCamV');
    if (!v) { stream.getTracks().forEach(t => t.stop()); return; }
    mtCamStream = stream;
    v.srcObject = stream;
    await v.play();
    const st = $('mtCamSt'); if (st) st.style.display = 'none';
    const btn = $('mtCamBtn'); if (btn) btn.disabled = false;
  } catch (e) {
    mtCamNative(i, j);
  }
}
function mtCamSnap(i, j) {
  const v = $('mtCamV'); if (!v || !v.videoWidth) return;
  const max = 1600, sc = Math.min(1, max / Math.max(v.videoWidth, v.videoHeight));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(v.videoWidth * sc)); c.height = Math.max(1, Math.round(v.videoHeight * sc));
  const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(v, 0, 0, c.width, c.height);
  const data = c.toDataURL('image/jpeg', 0.72);
  mtCamStop(); closeDialog();
  const g = S.mt, m = g.stores[i].meters[j];
  if (g.kind === 'elec') { m.photo = { data, src: data }; mtTouch(i); }
  else { if (g.ph[m.k] && String(g.ph[m.k]).startsWith('blob:')) URL.revokeObjectURL(g.ph[m.k]); g.ph[m.k] = data; }
  render(); mtAsk(i, j);
}
async function mtPhoto(i, j, el) {
  const f = (el.files || [])[0]; el.value = ''; if (!f) return;
  const g = S.mt, m = g.stores[i].meters[j];
  try {
    const data = await shrinkJpeg(f, 1600, 0.7);
    if (g.kind === 'elec') { m.photo = { data, src: data }; mtTouch(i); } else { if (g.ph[m.k] && String(g.ph[m.k]).startsWith('blob:')) URL.revokeObjectURL(g.ph[m.k]); g.ph[m.k] = URL.createObjectURL(f); }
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
  const w = mtWarn(m); if (w) toast(w);
}
// 매장 카드 안 서명칸 (결정 428, 소화기 QR 점검의 서명칸 모양). 화면에 완전히 보일 때만 입력 가능 · 짧은 터치 자동 무시
function mtSignBox(s, i) {
  return (s.sign ? '<div class="spad mtpad inked"><img src="' + h(s.sign.src) + '" alt="매장 서명"></div>' : '<div class="spad mtpad"><canvas class="g"></canvas><canvas class="i" aria-label="' + h(s.name || '매장 ' + (i + 1)) + ' 서명 칸"></canvas><div class="mts-lock-msg">서명 칸이 화면에 모두 보이도록<br>아래로 스크롤해 주세요</div></div>') +
    '<div class="mtsa"><small role="status"></small><button class="btn sm" onclick="mtSignClear(' + i + ')">지우기</button></div>';
}
function mtSignSync() {
  if (S.view !== 'mt' || !S.mt || S.mt.kind !== 'water' || S.mt.list || S.mt.mgr) return;
  const topEl = document.querySelector('.top'), barEl = document.querySelector('.nwbar');
  const topLim = topEl ? topEl.getBoundingClientRect().bottom : 0;
  const botLim = barEl ? barEl.getBoundingClientRect().top : window.innerHeight;
  document.querySelectorAll('.spad.mtpad:not(.inked)').forEach(box => {
    const r = box.getBoundingClientRect();
    const full = r.height > 0 && r.top >= topLim - 1 && r.bottom <= botLim + 1;
    box.classList.toggle('locked', !full);
  });
}
function mtPad(i) {
  const s = S.mt.stores[i], e = $('mtsg-' + s.k); if (!e || s.sign) return;
  const box = e.querySelector('.spad');
  box.addEventListener('pointerdown', ev => {
    mtSignSync();
    if (box.classList.contains('locked')) ev.stopImmediatePropagation();
  }, true);
  const pad = makeSignPad(box, '서명', () => {}, true);
  const keep = () => {
    if (pad.empty()) return;
    if (!pad.has()) { pad.clear(); const sm = e.querySelector('small'); if (sm) sm.textContent = '짧은 터치는 무시되었습니다.'; return; }
    const data = pad.png(); s.signer = ''; s.sign = { data, src: data }; s.snap = mtSnap(s); e.querySelector('small').textContent = '서명했습니다. 저장을 눌러 주세요.'; mtTouch(i);
  };
  ['pointerup', 'pointercancel'].forEach(t => box.addEventListener(t, keep));
}
function mtPads() {
  (S.mt.stores || []).forEach((s, i) => mtPad(i));
  mtSignSync();
  if (!window._mtSignWatch) {
    window._mtSignWatch = true;
    window.addEventListener('scroll', mtSignSync, { passive: true });
    window.addEventListener('resize', mtSignSync, { passive: true });
  }
}
function mtSignClear(i) {
  const s = S.mt.stores[i], had = !!s.sign, e = $('mtsg-' + s.k); s.sign = null; s.signer = ''; if (had) mtTouch(i);
  if (e) { e.innerHTML = mtSignBox(s, i); mtPad(i); }
}
function mtCell(s, i, m, j) {
  const g = S.mt, w = g.kind === 'water', src = w ? g.ph[m.k] : m.photo && m.photo.src, nm = h((s.name || '매장 ' + (i + 1)) + ' ' + (w ? (m.t || '계량기 ' + (j + 1)) : '검침값')), warn = mtWarn(m), u = mtUsage(m);
  const phMsg = !src ? '사진이 입력되지 않았습니다' : (!w && m.photo && !m.photo.id ? '사진이 저장되지 않았습니다' : '');
  const pickCam = '<button type="button" class="btn dfbt dfcam" onclick="mtCamOpen(' + i + ',' + j + ')">' + ICON.cam + ' 카메라</button>';
  const pickFile = '<label class="btn dfbt mtfile">' + ICON.folder + ' 파일첨부<input type="file" accept="image/*" hidden onclick="mtPosSave()" onchange="mtPhoto(' + i + ',' + j + ',this)"></label>';
  const fileIn = '<input type="file" id="mtf-' + i + '-' + j + '" accept="image/*" capture="environment" hidden onchange="mtPhoto(' + i + ',' + j + ',this)">';
  const emptyPick = w ? pickCam : '<div class="mtcam-row">' + pickCam + pickFile + '</div>';
  const phBox = '<div class="whim dfph' + (phMsg ? ' no-photo' : '') + '">' + (src ? '<img src="' + h(src) + '" alt="' + nm + ' 사진" onclick="mtAsk(' + i + ',' + j + ')">' : emptyPick) + '</div>' + fileIn +
    (src ? '<div class="whbs">' + pickCam + (!w ? pickFile : '') + '<button class="btn sm mtphdel" onclick="mtRmPhoto(' + i + ',' + j + ')" aria-label="' + nm + ' 사진 지우기">삭제</button></div>' : '') +
    (phMsg ? '<small class="mtph-warn" role="status">' + phMsg + '</small>' : '');
  const inp = (f, label) => '<input class="inp mtv" data-f="' + f + '" inputmode="decimal" maxlength="12" placeholder="' + label + '" aria-label="' + nm + ' ' + label + '" value="' + h(m[f]) + '" oninput="mtIn(' + i + ',' + j + ',\'' + f + '\',this)"' + (f === 'v' ? ' onblur="mtBlur(' + i + ',' + j + ')"' : '') + '>';
  const curInp = m.broken ? '<input class="inp mtv" data-f="v" aria-label="' + nm + ' 금월" value="고장" disabled>' : inp('v', '금월');
  const mul = !w ? mtMul(m) : 1;
  const useLbl = !w && mul !== 1 ? '사용량 (×' + mtFmt(String(mul)) + ')' : '사용량';
  const useVal = u.manual ? h(m.use) : (u.val !== null ? h(u.txt) : '');
  const usePh = m.broken ? '고장 (직접 입력)' : '-';
  const useRow = '<div class="mtuse' + (u.bad ? ' bad' : '') + '"><span>' + useLbl + '</span><input class="inp mtuse-in" data-f="use" inputmode="decimal" maxlength="13" placeholder="' + usePh + '" aria-label="' + nm + ' 사용량" value="' + useVal + '" oninput="mtUseIn(' + i + ',' + j + ',this)" onblur="mtUseBlur(' + i + ',' + j + ',this)"></div>';
  const brk = '<label class="mtbrk' + (m.broken ? ' on' : '') + '"><input type="checkbox"' + (m.broken ? ' checked' : '') + ' onchange="mtBroken(' + i + ',' + j + ',this.checked)">고장</label>';
  const head = w ? '<span class="mttype ' + mtTypeCls(m.t) + '">' + h(m.t) + '</span>' + brk : '<span class="mttype">검침값</span>' + brk;
  return '<div class="mtc' + (warn ? ' low' : '') + '"><div class="mth">' + head + '</div>' + phBox +
    '<small>전월</small>' + inp('prev', '전월') + '<small>금월</small>' + curInp + useRow + '<small class="mtlow" role="status">' + h(warn) + '</small></div>';
}
function mtCard(s, i) {
  const fl = mtFloor(s);
  if (S.mt.kind === 'water') {
    return '<div class="card mts w" id="mtc-' + s.k + '"><div class="mtn-b">' + (fl ? '<span class="mtfl-tag">' + h(fl) + '</span>' : '') + '<span class="nm">' + h(s.name || '이름 없는 매장') + '</span></div>' +
      '<div class="mts-body"><div class="mtg w">' + s.meters.map((m, j) => mtCell(s, i, m, j)).join('') + '</div>' +
      '<b class="mtsl">매장 직원 서명</b><div id="mtsg-' + s.k + '">' + mtSignBox(s, i) + '</div></div></div>';
  }
  const m0 = s.meters[0] || (s.meters = [mtMeter(MT_NAMES[0])])[0];
  const meta = ['배율 ' + mtFmt(String(mtMul(m0))), m0.t].filter(Boolean).join(' · ');
  return '<div class="card mts w" id="mtc-' + s.k + '"><div class="mtn-b">' + (fl ? '<span class="mtfl-tag">' + h(fl) + '</span>' : '') + '<span class="nm">' + h(s.name || '이름 없는 매장') + '</span>' + (meta ? '<span class="mtmeta">' + h(meta) + '</span>' : '') + '</div>' +
    '<div class="mts-body">' + mtCell(s, i, m0, 0) +
    '<div class="mtnote"><small>특이사항</small><input class="inp" maxlength="200" placeholder="특이사항 입력 (다음 달에도 이어짐)" aria-label="' + h(s.name || '매장 ' + (i + 1)) + ' 특이사항" value="' + h(s.note || '') + '" oninput="mtNote(' + i + ',this)"></div></div></div>';
}
// 저장한 달은 목록으로 보여 줌 (결정 424). 매장명을 누르면 입력 화면의 그 매장으로 (상단 머리줄 아래로 여유 있게 스크롤)
function mtScrollCard(k) {
  const e = k && $('mtc-' + k);
  if (!e) return window.scrollTo(0, 0);
  const top = document.querySelector('.top'), off = (top ? top.getBoundingClientRect().height : 56) + 12;
  window.scrollTo(0, Math.max(0, e.getBoundingClientRect().top + window.scrollY - off));
}
function mtEdit(k) {
  const g = S.mt;
  g.fromList = !!g.list;
  if (k && g.stores) { const i = g.stores.findIndex(s => s.k === k); if (i >= 0) g.idx = i; }
  g.list = false; g.mgr = false; mtPosSave(); render(); window.scrollTo(0, 0);
}
// 매장 관리 (수도·전기 공통: 추가 · 삭제 · 층 · 매장명 · 계량기 종류/배율 · 마우스 드래그 순서 이동)
let mtDragIdx = -1;
function mtMgrOpen() {
  const g = S.mt;
  g.mgr = true; g.removed = []; g.reordered = false;
  render(); window.scrollTo(0, 0);
}
function mtMgrAdd() {
  const g = S.mt; if (g.stores.length >= 200) return toast('매장은 200곳까지 넣을 수 있습니다');
  const s = mtStore(g.kind); g.stores.push(s); g.ch[s.k] = 1; g.dirty = true; g.reordered = true;
  render();
  const row = document.querySelector('.mtmgr-row[data-k="' + s.k + '"]');
  if (row) { row.scrollIntoView({ block: 'center' }); const inp = row.querySelector('.mtmgr-nm'); if (inp) inp.focus(); }
}
function mtMgrFloor(i, v) {
  const s = S.mt.stores[i]; s.floor = v; mtTouch(i); render();
}
function mtMgrName(i, v) {
  S.mt.stores[i].name = v; mtTouch(i);
}
function mtMgrMul(i, v) {
  const s = S.mt.stores[i], m0 = s.meters[0] || (s.meters = [mtMeter(MT_NAMES[0])])[0];
  m0.mul = v.trim(); mtTouch(i);
}
function mtMgrKind(i, v) {
  const s = S.mt.stores[i], m0 = s.meters[0] || (s.meters = [mtMeter(MT_NAMES[0])])[0];
  m0.t = v; mtTouch(i);
}
function mtMgrNote(i, v) {
  S.mt.stores[i].note = v; mtTouch(i);
}
function mtMgrType(i, t, on) {
  const s = S.mt.stores[i];
  if (on) {
    if (!s.meters.some(m => m.t === t)) {
      s.meters.push(mtMeter(t));
      s.meters.sort((a, b) => MT_TYPES.indexOf(a.t) - MT_TYPES.indexOf(b.t));
      mtUnsign(i); mtTouch(i);
    }
  } else {
    const rest = s.meters.filter(m => m.t !== t);
    if (!rest.length) { toast('계량기 종류는 1개 이상 선택해 주세요'); return render(); }
    s.meters = rest; mtUnsign(i); mtTouch(i);
  }
  render();
}
function mtMgrRm(i) {
  const g = S.mt, s = g.stores[i];
  if (!confirm((s.name || '이 매장') + '을(를) 이 달 검침에서 삭제할까요?')) return;
  g.stores.splice(i, 1); delete g.ch[s.k];
  g.removed = g.removed || []; g.removed.push(s.k);
  g.dirty = true; g.reordered = true;
  render();
}
function mtDragStart(ev, i) {
  if (ev.target && ev.target.closest('input,select,button,label')) { ev.preventDefault(); return; }
  mtDragIdx = i;
  ev.dataTransfer.effectAllowed = 'move';
  try { ev.dataTransfer.setData('text/plain', String(i)); } catch (e) {}
  if (ev.currentTarget) ev.currentTarget.classList.add('dragging');
}
function mtDragOver(ev, i) {
  if (mtDragIdx < 0 || mtDragIdx === i) return;
  ev.preventDefault();
  ev.dataTransfer.dropEffect = 'move';
  document.querySelectorAll('.mtmgr-row.drop-before').forEach(el => el.classList.remove('drop-before'));
  if (ev.currentTarget) ev.currentTarget.classList.add('drop-before');
}
function mtDragLeave(el) { if (el) el.classList.remove('drop-before'); }
function mtDropRow(ev, to) {
  ev.preventDefault();
  const from = mtDragIdx; mtDragEnd();
  if (from < 0 || from === to) return;
  mtMgrMove(from, to);
}
function mtDragEnd() {
  mtDragIdx = -1;
  document.querySelectorAll('.mtmgr-row.dragging,.mtmgr-row.drop-before').forEach(el => el.classList.remove('dragging', 'drop-before'));
}
function mtMgrMove(from, to) {
  const g = S.mt;
  if (from < 0 || to < 0 || from >= g.stores.length || to >= g.stores.length || from === to) return;
  const [item] = g.stores.splice(from, 1);
  g.stores.splice(to, 0, item);
  g.reordered = true; g.dirty = true;
  render();
}
async function mtMgrSave() {
  const g = S.mt; if (g.busy) return;
  if (g.stores.some(s => !s.name.trim())) return toast('매장명을 입력해 주세요');
  if (g.kind === 'elec') {
    const badMul = g.stores.find(s => s.meters.some(m => m.mul && !MT_NUM.test(String(m.mul).replace(/,/g, ''))));
    if (badMul) return toast(badMul.name + ': 배율은 숫자만 넣어 주세요');
  }
  const changed = g.stores.filter(s => g.ch[s.k]);
  if (!changed.length && !(g.removed && g.removed.length) && !g.reordered) {
    g.mgr = false; g.list = false; render(); window.scrollTo(0, 0); return;
  }
  g.busy = true; render();
  try {
    const pd = { kind: g.kind, ym: g.ym, removed: g.removed || [], stores: changed };
    if (g.reordered) pd.order = g.stores.map(s => s.k);
    const r = await call('mtSave', pd);
    g.busy = false;
    if (!r.ok) { render(); return toast(r.error || '저장하지 못했습니다'); }
    store(mtDraftKey(), null); mtSet(r);
    g.mgr = false; g.list = false; g.removed = []; g.reordered = false;
    render(); window.scrollTo(0, 0); toast('매장 정보를 저장했습니다');
  } catch (e) { g.busy = false; render(); }
}
function mtMgrBody() {
  const g = S.mt, w = g.kind === 'water';
  let lastFl = null, out = '';
  g.stores.forEach((s, i) => {
    const fl = mtFloor(s), sec = fl || '층 미지정';
    if (sec !== lastFl) { out += '<div class="mtmgr-sec">' + h(sec) + '</div>'; lastFl = sec; }
    const opts = MT_FLOORS.map(f => '<option value="' + h(f) + '"' + (f === fl ? ' selected' : '') + '>' + (f || '층') + '</option>').join('');
    const dragAttr = ' draggable="true" ondragstart="mtDragStart(event,' + i + ')" ondragover="mtDragOver(event,' + i + ')" ondragleave="mtDragLeave(this)" ondrop="mtDropRow(event,' + i + ')" ondragend="mtDragEnd()"';
    if (w) {
      const chks = MT_TYPES.map(t => {
        const on = s.meters.some(m => m.t === t);
        return '<label class="mtmgr-chk' + (on ? ' on' : '') + '"><input type="checkbox"' + (on ? ' checked' : '') + ' onchange="mtMgrType(' + i + ',\'' + t + '\',this.checked)"><span class="' + mtTypeCls(t) + '">' + t + '</span></label>';
      }).join('');
      out += '<div class="mtmgr-row" data-k="' + s.k + '" data-i="' + i + '"' + dragAttr + '>' +
        '<span class="mtmgr-grip" title="끌어서 순서 변경">⋮⋮</span>' +
        '<select class="mtmgr-fl" aria-label="층" onchange="mtMgrFloor(' + i + ',this.value)">' + opts + '</select>' +
        '<input class="inp mtmgr-nm" maxlength="40" placeholder="매장명 입력" aria-label="매장명" value="' + h(s.name) + '" oninput="mtMgrName(' + i + ',this.value)">' +
        '<div class="mtmgr-types">' + chks + '</div>' +
        '<button class="btn sm mtmgr-del" onclick="mtMgrRm(' + i + ')"' + (g.busy ? ' disabled' : '') + '>삭제</button></div>';
    } else {
      const m0 = s.meters[0] || (s.meters = [mtMeter(MT_NAMES[0])])[0];
      const kinds = ['일반', '비상', ''];
      const kopts = kinds.map(k => '<option value="' + h(k) + '"' + (k === (m0.t || '') ? ' selected' : '') + '>' + (k || '구분없음') + '</option>').join('');
      out += '<div class="mtmgr-row elec" data-k="' + s.k + '" data-i="' + i + '"' + dragAttr + '>' +
        '<span class="mtmgr-grip" title="끌어서 순서 변경">⋮⋮</span>' +
        '<select class="mtmgr-fl" aria-label="층" onchange="mtMgrFloor(' + i + ',this.value)">' + opts + '</select>' +
        '<input class="inp mtmgr-nm" maxlength="40" placeholder="구분(매장명) 입력" aria-label="매장명" value="' + h(s.name) + '" oninput="mtMgrName(' + i + ',this.value)">' +
        '<div class="mtmgr-mulw"><small>배율입력</small><input class="inp mtmgr-mul" inputmode="decimal" maxlength="8" placeholder="1" aria-label="배율입력" value="' + h(m0.mul || '') + '" oninput="mtMgrMul(' + i + ',this.value)"></div>' +
        '<select class="mtmgr-kind" aria-label="종류" onchange="mtMgrKind(' + i + ',this.value)">' + kopts + '</select>' +
        '<button class="btn sm mtmgr-del" onclick="mtMgrRm(' + i + ')"' + (g.busy ? ' disabled' : '') + '>삭제</button>' +
        '<div class="mtmgr-note-row"><span class="mtmgr-note-lbl">특이사항</span><input class="inp mtmgr-note" maxlength="200" placeholder="특이사항 입력 (다음 달에도 이어짐)" aria-label="특이사항" value="' + h(s.note || '') + '" oninput="mtMgrNote(' + i + ',this.value)"></div></div>';
    }
  });
  return out ? '<div class="card">' + out + '</div>' : '<div class="banner b-gray">등록된 매장이 없습니다</div>';
}
function mtBody() {
  const g = S.mt;
  if (g.list) return mtList(g.stores);
  if (!g.stores || !g.stores.length) return '<div class="banner b-gray">등록된 매장이 없습니다</div>';
  g.idx = Math.max(0, Math.min(g.idx || 0, g.stores.length - 1));
  return mtCard(g.stores[g.idx], g.idx);
}
function mtList(stores) {
  const g = S.mt, w = g.kind === 'water';
  const mSt = m => {
    const hasUse = String((m && m.use) || '').trim() !== '';
    if (m.broken && !hasUse) return '<span class="mtst-brk">고장</span>';
    if (m.v !== '' || hasUse) return '<span class="mtst-ok">완료</span>';
    return '<span class="mtst-no">미입력</span>';
  };
  const grpSt = ms => {
    if (!ms.length) return '<span class="mtst-na">-</span>';
    if (ms.some(m => m.broken && String(m.use || '').trim() === '')) return '<span class="mtst-brk">고장</span>';
    if (ms.every(m => m.v !== '' || String(m.use || '').trim() !== '')) return '<span class="mtst-ok">완료</span>';
    return '<span class="mtst-no">미입력</span>';
  };
  let lastFl = null;
  const rows = stores.filter(s => s.name.trim()).map(s => {
    const fl = mtFloor(s) || '추가 매장';
    let sep = '';
    if (fl !== lastFl) { sep = '<tr class="mtfl"><td colspan="' + (w ? 5 : 4) + '">' + h(fl) + '</td></tr>'; lastFl = fl; }
    if (w) {
      return sep + '<tr><td class="n"><button onclick="mtEdit(\'' + s.k + '\')">' + h(s.name) + (mtFloor(s) ? '<small>' + mtFloor(s) + '</small>' : '') + '</button></td>' +
        MT_TYPES.map(t => '<td>' + grpSt(s.meters.filter(m => m.t === t)) + '</td>').join('') +
        '<td aria-label="' + (s.sign ? '서명 받음' : '서명 전') + '">' + (s.sign ? '<span class="mtst-ok">✓</span>' : '<span class="mtst-no">미서명</span>') + '</td></tr>';
    }
    const m0 = s.meters[0] || mtMeter(''), sub = [mtFloor(s), m0.t].filter(Boolean).join(' · ');
    const phSt = m0.photo ? (m0.photo.id ? '<span class="mtst-ok">완료</span>' : '<span class="mtst-no">미저장</span>') : '<span class="mtst-no">미등록</span>';
    return sep + '<tr><td class="n"><button onclick="mtEdit(\'' + s.k + '\')">' + h(s.name) + (sub ? '<small>' + h(sub) + '</small>' : '') + '</button></td>' +
      '<td>' + h(mtFmt(String(mtMul(m0)))) + '</td><td>' + mSt(m0) + '</td><td>' + phSt + '</td></tr>';
  }).join('');
  if (!rows) return '<div class="banner b-gray">저장한 매장이 없습니다</div>';
  return '<div class="card"><table class="mtl ' + (w ? 'w' : 'e') + '"><tr><th class="n">' + (w ? '매장명' : '구분') + '</th>' + (w ? MT_TYPES.map(t => '<th class="' + mtTypeCls(t) + '">' + t + '</th>').join('') + '<th>서명</th>' : '<th>배율</th><th>검침</th><th>사진</th>') + '</tr>' + rows + '</table></div>';
}
function renderMt() {
  const g = S.mt, w = g.kind === 'water', [y, m] = g.ym.split('-');
  const nav = '<div class="mtm"><button class="btn" onclick="mtMonth(-1)" aria-label="이전 달">‹</button><b>' + y + '년 ' + Number(m) + '월 검침</b><button class="btn" onclick="mtMonth(1)" aria-label="다음 달"' + (g.ym >= rwToday().slice(0, 7) ? ' disabled' : '') + '>›</button></div>';
  if (!g.stores) return topbar('계량기 검침 ›', MT_KIND[g.kind]) + '<div class="wrap list">' + nav + '<div class="banner b-gray">불러오는 중…</div></div>';
  if (g.mgr) {
    const hd = '<div class="mtmgr-hd"><b>' + (w ? '수도계량기' : '전기계량기') + ' 매장 관리 (' + g.stores.length + '곳)</b><small>왼쪽 ⋮⋮ 를 끌어 순서를 바꿀 수 있습니다</small></div>';
    const act = '<div class="mtact"><button class="btn" onclick="mtMgrAdd()">+ 매장 추가</button></div>';
    const dirty = g.dirty || g.reordered || (g.removed && g.removed.length);
    const bar = '<div class="nwbar"><span>총 ' + g.stores.length + '곳' + (dirty ? ' · <b>저장 안 함</b>' : '') + '</span><button class="btn pri" onclick="mtMgrSave()"' + (g.busy ? ' disabled' : '') + '>' + (g.busy ? '<span class="spin"></span>' : '저장') + '</button></div>';
    return topbar('계량기 검침 ›', MT_KIND[g.kind]) + '<div class="wrap list">' + hd + act + '<div id="mtBody">' + mtMgrBody() + '</div>' + bar + '</div>';
  }
  const pdfBtn = w ? (g.pdfUrl ? '<button class="btn" onclick="mtPdf()"' + (g.busy ? ' disabled' : '') + '>PDF 보기</button>' : '') : '<button class="btn" onclick="mtExcel()"' + (g.busy ? ' disabled' : '') + '>엑셀 받기</button>';
  const bar = '<div class="nwbar"><span id="mtState">' + mtState() + '</span>' + pdfBtn +
    '<button class="btn pri" onclick="' + (g.list ? 'mtEdit()' : 'mtSave()') + '"' + (g.busy ? ' disabled' : '') + '>' + (g.busy ? '<span class="spin"></span>' : g.list ? '수정' : '저장') + '</button></div>';
  const act = '<div class="mtact"><button class="btn" onclick="mtListToggle()">' + (g.list ? '입력 화면' : '목록 보기') + '</button><button class="btn" onclick="mtMgrOpen()">매장 관리</button></div>';
  let storeNav = '';
  if (!g.list && g.stores.length) {
    const idx = Math.max(0, Math.min(g.idx || 0, g.stores.length - 1)), fl = mtFloor(g.stores[idx]);
    storeNav = '<div class="mtnav"><button class="btn" onclick="mtNavStore(-1)"' + (idx <= 0 ? ' disabled' : '') + '>‹ 이전 매장</button>' +
      '<span class="mtnav-idx">' + (fl ? h(fl) + ' · ' : '') + (idx + 1) + ' / ' + g.stores.length + '</span>' +
      '<button class="btn" onclick="mtNavStore(1)"' + (idx >= g.stores.length - 1 ? ' disabled' : '') + '>다음 매장 ›</button></div>';
  }
  return topbar('계량기 검침 ›', MT_KIND[g.kind]) + '<div class="wrap list">' + nav + act + '<div id="mtBody">' + mtBody() + '</div>' + storeNav + bar + '</div>';
}
async function mtSave(quiet) {
  const g = S.mt; if (g.busy) return false;
  if (!g.dirty && (quiet || g.saved)) {
    if (!quiet) {
      if (g.kind === 'water' && !g.pdfUrl) { await mtBuildPdf(true); return true; }
      toast('저장된 상태입니다');
    }
    return true;
  }
  const filled = s => s.sign || s.meters.some(m => m.v !== '' || (m.use || '') !== '' || m.broken || m.photo);
  const list = g.stores.filter(s => g.ch[s.k] && (s.name.trim() || filled(s)));
  if (list.some(s => !s.name.trim())) { toast('매장명을 입력해 주세요'); return false; }
  const bad = list.find(s => s.meters.some(m => !MT_NUM.test(m.v.replace(/,/g, '')) || !MT_NUM.test(m.prev.replace(/,/g, ''))));
  if (bad) { toast(bad.name + ': 검침값은 숫자만 넣어 주세요'); return false; }
  const badUse = list.find(s => s.meters.some(m => { const u = String(m.use || '').replace(/,/g, '').trim(); return u !== '' && (!MT_SNUM.test(u) || u === '-'); }));
  if (badUse) { toast(badUse.name + ': 사용량은 숫자만 넣어 주세요'); return false; }
  g.busy = true; render();
  try {
    const r = await call('mtSave', { kind: g.kind, ym: g.ym, stores: list });
    g.busy = false;
    if (!r.ok) { render(); toast(r.error || '저장하지 못했습니다'); return false; }
    const keepY = window.scrollY;
    store(mtDraftKey(), null); mtSet(r); render();
    if (!quiet) {
      window.scrollTo(0, keepY);
      if (g.kind === 'water') await mtBuildPdf(true);
      else toast('저장했습니다');
    }
    return true;
  } catch (e) { g.busy = false; render(); return false; }
}
function mtNum(v) { return v === '' ? '' : Number(String(v).replace(/,/g, '')); }
function mtExcelModel() {
  const g = S.mt, [y, m] = g.ym.split('-').map(Number);
  const pm = m === 1 ? 12 : m - 1;
  const items = [];
  g.stores.filter(s => s.name.trim()).forEach(s => {
    const m0 = s.meters[0] || mtMeter('');
    const u = mtUsage(m0);
    items.push({
      floor: mtFloor(s),
      name: s.name.trim(),
      mul: mtMul(m0),
      kind: m0.t || '',
      prev: m0.prev !== '' ? mtNum(m0.prev) : '',
      cur: m0.broken ? '고장' : (m0.v !== '' ? mtNum(m0.v) : ''),
      use: u.val !== null ? u.val : (m0.broken ? '고장' : ''),
      note: (s.note || '').trim()
    });
  });
  return { title: y + '년 수검침 매장 전력사용량', prevLbl: pm + '월지침', curLbl: m + '월지침', ym: g.ym, items };
}
async function mtExcel(skipSave) {
  if (!skipSave && !await mtSave(true)) return;
  const md = mtExcelModel();
  if (!md.items.length) return toast('매장과 검침값을 먼저 넣어 주세요');
  try { await loadExcelJs(); } catch (e) { return toast(e.message); }
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet(md.ym);
  const bd = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
  const bdSoft = { top: { style: 'thin' }, bottom: { style: 'thin', color: { argb: 'FFCBD2DB' } }, left: { style: 'thin' }, right: { style: 'thin' } };
  ws.columns = [{ width: 10 }, { width: 28 }, { width: 9 }, { width: 9 }, { width: 15 }, { width: 15 }, { width: 28 }];
  ws.mergeCells('A1:G1');
  const tCell = ws.getCell('A1'); tCell.value = md.title; tCell.font = { name: '맑은 고딕', bold: true, size: 15 }; tCell.alignment = { vertical: 'middle' }; ws.getRow(1).height = 28;
  const hdr = ws.addRow(['층', '구 분', '배율', '종류', md.prevLbl, md.curLbl, '특이사항']);
  hdr.height = 24;
  hdr.eachCell(c => { c.font = { name: '맑은 고딕', bold: true, size: 11 }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCEAF7' } }; c.alignment = { horizontal: 'center', vertical: 'middle' }; c.border = bd; });
  let rIdx = 3;
  const spans = [];
  md.items.forEach((it, idx) => {
    const r1 = rIdx, r2 = rIdx + 1;
    const row1 = ws.addRow([it.floor, it.name, it.mul, it.kind, it.prev, it.cur, it.note]);
    const row2 = ws.addRow(['', '', '사용량', '', '', it.use, '']);
    row1.height = 22; row2.height = 22;
    ws.mergeCells(r2, 3, r2, 4);
    ws.mergeCells(r1, 7, r2, 7);
    const sameNext = idx + 1 < md.items.length && md.items[idx + 1].floor === it.floor && md.items[idx + 1].name === it.name;
    row1.eachCell((c, col) => {
      c.font = { name: '맑은 고딕', bold: col <= 2, size: 10 };
      c.alignment = { horizontal: col === 5 || col === 6 ? 'right' : col === 7 ? 'left' : 'center', vertical: 'middle', wrapText: col === 7 };
      if ((col === 5 || col === 6) && typeof c.value === 'number') c.numFmt = '#,##0.###';
      c.border = bd;
    });
    row2.eachCell((c, col) => {
      c.font = { name: '맑은 고딕', bold: true, size: 10 };
      if (col >= 3 && col <= 6) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEAF1DD' } };
      c.alignment = { horizontal: col === 5 || col === 6 ? 'right' : 'center', vertical: 'middle' };
      if ((col === 5 || col === 6) && typeof c.value === 'number') c.numFmt = '#,##0.###';
      c.border = sameNext && col >= 3 && col <= 6 ? bdSoft : bd;
    });
    spans.push({ floor: it.floor, name: it.name, r1, r2 });
    rIdx += 2;
  });
  // 같은 층 세로 병합 (층 칸 배경색 없음 = 흰 바탕), 같은 매장명(같은 층+이름) 세로 병합 (구분선 없이 한 칸)
  for (let i = 0; i < spans.length; ) {
    let j = i;
    while (j + 1 < spans.length && spans[j + 1].floor === spans[i].floor) j++;
    if (spans[j].r2 > spans[i].r1) ws.mergeCells(spans[i].r1, 1, spans[j].r2, 1);
    const fc = ws.getCell(spans[i].r1, 1);
    fc.alignment = { horizontal: 'center', vertical: 'middle' }; fc.font = { name: '맑은 고딕', bold: true, size: 10 }; fc.border = bd;
    i = j + 1;
  }
  for (let i = 0; i < spans.length; ) {
    let j = i;
    while (j + 1 < spans.length && spans[j + 1].floor === spans[i].floor && spans[j + 1].name === spans[i].name) j++;
    ws.mergeCells(spans[i].r1, 2, spans[j].r2, 2);
    const nc = ws.getCell(spans[i].r1, 2);
    nc.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; nc.font = { name: '맑은 고딕', bold: true, size: 10 }; nc.border = bd;
    i = j + 1;
  }
  const buf = await wb.xlsx.writeBuffer();
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  a.download = md.ym + '_전기계량기_검침표.xlsx'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
const MT_CSS = '.mtp{font-family:"Noto Sans KR","Malgun Gothic",sans-serif;color:#1E3A5F;background:#FFFFFF}.mtp *{box-sizing:border-box}' +
  '.mtp .pg{width:1123px;height:793px;padding:30px 34px;overflow:hidden;background:#FFFFFF;page-break-after:always;break-after:page}.mtp .pg:last-child{page-break-after:auto;break-after:auto}' +
  '.mtp .mtp-hd{background:#1E3A5F;color:#FFFFFF;padding:12px 18px;border-radius:2px;display:flex;align-items:center;justify-content:space-between;margin-bottom:12px}' +
  '.mtp .mtp-hd .tl{display:flex;align-items:baseline;gap:10px}.mtp .mtp-hd h1{margin:0;font-size:19px;font-weight:700}' +
  '.mtp .mtp-hd .zn{font-size:13px;font-weight:600;padding-left:10px;border-left:1px solid #4A698E;color:#E6EEF8}.mtp .mtp-hd .meta{font-size:12px;color:#E6EEF8}' +
  '.mtp .mtp-card{border:1px solid #D8DDE5;border-radius:2px;overflow:hidden}' +
  '.mtp table{width:100%;border-collapse:collapse;table-layout:fixed}' +
  '.mtp th{background:#FFFFFF;border-bottom:2px solid #1E3A5F;border-right:1px solid #D8DDE5;height:32px;padding:0 5px;font-size:12px;font-weight:700;text-align:center;vertical-align:middle;white-space:nowrap}' +
  '.mtp th:last-child,.mtp td:last-child{border-right:0}.mtp th.c-c{color:#1F5FA8}.mtp th.c-h{color:#B42318}.mtp th.c-r{color:#18202B}.mtp th.u{background:#F1F4F8;color:#5F6B7A}' +
  '.mtp td{border-bottom:1px solid #D8DDE5;border-right:1px solid #E6EAF0;height:29px;padding:0 6px;font-size:12px;text-align:center;vertical-align:middle;overflow:hidden;white-space:nowrap;color:#1E3A5F}' +
  '.mtp tr:last-child td{border-bottom:0}.mtp tr.fl-top td{border-top:2px solid #1E3A5F}' +
  '.mtp td.fl{font-weight:700;color:#1E3A5F;background:#F8FAFC}.mtp td.l{text-align:left;padding-left:8px;font-weight:600;color:#18202B}' +
  '.mtp td.r{text-align:right;font-variant-numeric:tabular-nums}.mtp td.prev{color:#5F6B7A}.mtp td.b{font-weight:700;color:#1E3A5F}.mtp td.u{background:#F1F4F8;font-weight:700;color:#1E3A5F}.mtp td.bad{color:#B42318;font-weight:700}' +
  '.mtp img{display:block;margin:0 auto;max-width:90px;max-height:25px}';
function mtFmt(v) { return v === '' ? '' : h(Number(String(v).replace(/,/g, '')).toLocaleString('ko-KR', { maximumFractionDigits: 3 })); }
function mtPdfUse(m) {
  if (!m) return { txt: '', bad: false };
  const us = String(m.use || '').replace(/,/g, '').trim();
  if (us !== '' && MT_SNUM.test(us) && us !== '-') {
    const d = Math.round(Number(us) * 1000) / 1000;
    return { txt: mtFmt(d), bad: d <= 0 };
  }
  if (m.broken) return { txt: '고장', bad: true };
  if (m.prev === '' || m.v === '') return { txt: '', bad: false };
  const p = mtNum(m.prev), c = mtNum(m.v);
  if (p === '' || c === '' || isNaN(p) || isNaN(c)) return { txt: '', bad: false };
  const d = Math.round((c - p) * 1000) / 1000;
  return { txt: mtFmt(d), bad: d <= 0 };
}
// A4 가로: 구역마다 따로 시작, 한 쪽 20줄. PC 목록 디자인 통일 + 전월/금월/사용량 12열
function mtPages() {
  const g = S.mt, [y, m] = g.ym.split('-'), pages = [];
  MT_ZONE.forEach((zn, z) => {
    let n = 20, lastFl = null;
    g.stores.filter(s => s.name.trim() && mtZone(s) === z).forEach(s => {
      const by = MT_TYPES.map(t => s.meters.filter(x => x.t === t)), c = Math.max(1, ...by.map(a => a.length));
      if (n + c > 20) { pages.push({ zn, rows: [] }); n = 0; lastFl = null; }
      const fl = mtFloor(s), flChanged = lastFl !== null && fl !== lastFl;
      lastFl = fl;
      n += c;
      for (let j = 0; j < c; j++) {
        const span = (v, cls) => j ? '' : '<td rowspan="' + c + '"' + (cls ? ' class="' + cls + '"' : '') + '>' + v + '</td>';
        const trCls = j === 0 && flChanged ? ' class="fl-top"' : '';
        pages[pages.length - 1].rows.push('<tr' + trCls + '>' + span(fl, 'fl') + span(h(s.name), 'l') + by.map(a => {
          const item = a[j], u = mtPdfUse(item);
          const curCls = item && (item.broken || u.bad) ? 'r bad' : 'r b';
          const useCls = u.bad ? 'r u bad' : 'r u';
          return '<td class="r prev">' + (item ? mtFmt(item.prev) : '') + '</td><td class="' + curCls + '">' + (item ? (item.broken ? '고장' : mtFmt(item.v)) : '') + '</td><td class="' + useCls + '">' + u.txt + '</td>';
        }).join('') + span(s.sign ? '<img src="' + h(s.sign.src) + '" alt="">' : '') + '</tr>');
      }
    });
  });
  return pages.map((p, k) => '<div class="pg"><div class="mtp-hd"><div class="tl"><h1>수도계량기 검침표</h1><span class="zn">백 검침 ' + p.zn.replace('~', ' ~ ') + '</span></div>' +
    '<div class="meta">에비뉴엘 잠실점 시설팀 · ' + y + '년 ' + Number(m) + '월 · 확인자 ' + h((S.user && S.user.name) || '') + ' · ' + (k + 1) + '/' + pages.length + '쪽</div></div>' +
    '<div class="mtp-card"><table><tr><th style="width:44px">층</th><th style="width:162px;text-align:left;padding-left:8px">매장명</th><th class="c-c">전월냉수</th><th class="c-c">금월냉수</th><th class="u">사용량</th><th class="c-h">전월온수</th><th class="c-h">금월온수</th><th class="u">사용량</th><th class="c-r">전월환수</th><th class="c-r">금월환수</th><th class="u">사용량</th><th style="width:94px">매장 서명</th></tr>' + p.rows.join('') + '</table></div></div>').join('');
}
async function mtBuildPdf(afterSave) {
  const g = S.mt; if (!g || g.busy) return false;
  if (!g.stores || !g.stores.some(s => s.name.trim())) { if (afterSave) toast('저장했습니다'); return false; }
  g.busy = true; render();
  const wrap = document.createElement('div'); wrap.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;overflow:hidden;z-index:-1';
  wrap.innerHTML = '<style>' + MT_CSS + '</style><div class="mtp" style="width:1123px">' + mtPages() + '</div>'; document.body.appendChild(wrap);
  try {
    await loadH2p(); await Promise.all(Array.from(wrap.querySelectorAll('img'), im => im.decode().catch(() => {})));
    const keepY = window.scrollY; window.scrollTo(0, 0);
    let blob; try {
      blob = await html2pdf().set({ margin: 0, filename: g.ym + '_수도계량기_검침표.pdf', image: { type: 'jpeg', quality: 0.9 },
        html2canvas: { scale: 2, useCORS: true, backgroundColor: '#ffffff', scrollX: 0, scrollY: 0, x: 0, y: 0, windowWidth: 1123 },
        jsPDF: { unit: 'px', format: [1123, 794], orientation: 'landscape', hotfixes: ['px_scaling'] }, pagebreak: { mode: ['css'] } }).from(wrap.querySelector('.mtp')).outputPdf('blob');
    } finally { window.scrollTo(0, keepY); }
    if (g.pdfUrl) URL.revokeObjectURL(g.pdfUrl);
    g.pdfUrl = URL.createObjectURL(blob); g.busy = false; render();
    if (afterSave) toast('저장하고 PDF를 만들었습니다');
    wrap.remove();
    return true;
  } catch (e) {
    g.busy = false; render(); wrap.remove();
    if (afterSave) toast('저장했습니다 (PDF 생성 실패)');
    else toast('PDF를 만들지 못했습니다: ' + (e && e.message ? e.message : e));
    return false;
  }
}
async function mtPdf() {
  const g = S.mt; if (g.busy) return;
  const show = () => { const a = document.createElement('a'); a.href = g.pdfUrl; a.dataset.pv = JSON.stringify({ name: g.ym + '_수도계량기_검침표.pdf', sub: g.ym }); pdfOpen(a); };
  if (g.pdfUrl) return show();
  if (!await mtSave(true)) return;
  if (await mtBuildPdf(false)) show();
}
async function openMtLastMonthFile(kind) {
  if (!window.WS_API) return toast('계량기 검침은 바로가기 앱(Supabase)에서만 열립니다');
  const td = rwToday();
  const [yy, mm] = td.slice(0, 7).split('-').map(Number);
  const d = new Date(Date.UTC(yy, mm - 2, 1));
  const prevYm = d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0');
  let r;
  try { r = await call('mtGet', kind, prevYm); } catch (e) { return; }
  if (!r || !r.ok || !Array.isArray(r.stores) || !r.stores.length || !r.saved) {
    return toast(prevYm + ' 저장된 ' + (kind === 'water' ? '수도' : '전기') + ' 검침 데이터가 없습니다');
  }
  mtClear();
  S.mt = { kind, ym: prevYm, stores: null, ph: {}, avg3: {}, mgr: false, list: false, fromList: false, idx: 0, removed: [], reordered: false };
  mtSet(r);
  if (kind === 'water') {
    if (await mtBuildPdf(false) && S.mt && S.mt.pdfUrl) {
      const a = document.createElement('a');
      a.href = S.mt.pdfUrl;
      a.dataset.pv = JSON.stringify({ name: prevYm + '_수도계량기_검침표.pdf', sub: prevYm });
      pdfOpen(a);
    }
  } else {
    await mtExcel(true);
  }
}
