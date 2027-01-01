/* ── 종합업무일지 (WS_종합업무일지 15.3.22, 결정 116) — PC 전용, B4 가로 한 장 ── */
const LG_METERS = [['시수', '에비뉴엘 시수'], ['중수', '에비뉴엘 중수'], ['식당시수', '직원식당 시수'], ['식당온수', '직원식당 온수'], ['식당가스', '직원식당 가스'], ['식당분전반', '직원식당 분전반'],
  ['식기세척분전반', '식기세척실 분전반'], ['매점분전반', '직원식당 매점 분전반']];   // 급탕·환탕·급탕탱크·실온수는 안 씀 (사용자 11-13)
const LG_FIELDS = ['영업시간', '날씨', '최저', '최고', '최고풍속', '미세먼지', '미세먼지등급', '전기', '비고'].concat(LG_METERS.map(m => m[0]));
const LG_NUMS = ['영업시간', '최저', '최고', '최고풍속', '미세먼지', '전기'].concat(LG_METERS.map(m => m[0]));
const LG_LABELS = Object.assign({ '영업시간': '영업시간', '최저': '최저 기온', '최고': '최고 기온', '최고풍속': '최고풍속', '미세먼지': '미세먼지', '전기': '전기 일일사용량' }, Object.fromEntries(LG_METERS));
const LG_DEPTS = ['전기방재', '기계건축'], LG_LINES = 10, LG_MAX = 15, LG_GRADES = ['', '좋음', '보통', '나쁨', '매우나쁨'];
const lgPc = () => window.innerWidth >= 1024;
function lgNumOk(v) { const raw = String(v == null ? '' : v).replace(/,/g, '').trim(); return raw === '' || /^-?\d+(\.\d+)?$/.test(raw); }
function lgBads() {
  const f = (S.lg && S.lg.f) || {}, pf = (S.lg && S.lg.pf) || {};
  const b = LG_NUMS.filter(k => !lgNumOk(f[k])).map(k => ({ k, label: LG_LABELS[k] || k }));
  Object.keys(pf).forEach(k => { if (!lgNumOk(pf[k])) b.push({ pk: k, label: '전년 ' + (LG_LABELS[k] || k) }); });
  return b;
}
function lgAddDays(ds, delta) { return new Date(Date.parse(ds + 'T00:00:00Z') + delta * 86400e3).toISOString().slice(0, 10); }
function lgShiftDay(delta) {
  const g = S.lg; if (!g) return;
  const next = lgAddDays(g.day, delta);
  if (next > g.srv.workDay) return;
  if (lgLeaveOk()) loadLog(next);
}
function lgWorkEst(list) {
  return (list || []).reduce((sum, t) => sum + Math.max(1, Math.ceil(String(t || '').trim().length / 46)), 0);
}
function lgOvText(list) {
  const est = lgWorkEst(list);
  return est > 16 ? 'B4 한 장을 넘길 수 있습니다 · 내용을 줄여 주세요' : est > 13 ? '줄이 길어 인쇄 시 글자가 작아질 수 있습니다' : '';
}
async function openLog() { S.lg = null; go('log'); await loadLog(''); }
async function loadLog(day) {
  const r = await call('logGet', day);
  if (!r.ok) { toast(r.error); return; }
  lgSet(r);
}
function lgSet(r) {
  const f = {}, cur = r.cur || {};
  LG_FIELDS.forEach(k => { f[k] = cur[k] || ''; });
  const works = {};
  LG_DEPTS.forEach(d => { const w = (cur.works && cur.works[d]) || []; works[d] = Array.from({ length: Math.min(LG_MAX, Math.max(LG_LINES, w.length)) }, (_, i) => w[i] || ''); });
  // 서버가 준 주간작업 중 일지에 아직 없는 글만 마지막 글 아래에 덧붙임 (파트마다 15줄까지, 저장은 직원이 [저장]). 일지를 먼저 저장해도 뒤에 넣은 주간작업이 들어옴 (사용자 11-27, 결정 350)
  const tbm = r.tbm || {}; let auto = false;
  LG_DEPTS.forEach(d => {
    const w = works[d], have = new Set(w.map(x => String(x).trim()));
    (tbm[d] || []).forEach(t => {
      t = String(t || '').trim(); if (!t || have.has(t)) return;
      let k = w.length; while (k && !String(w[k - 1]).trim()) k--;
      if (k >= LG_MAX) return;
      if (k === w.length) w.push('');
      w[k] = t; have.add(t); auto = true;
    });
  });
  S.lg = { srv: r, day: r.day, f, pf: {}, works, ver: r.ver, by: r.by, pdf: r.pdf, dirty: auto, busy: false };
  if (S.view === 'log') render();
  if (r.day === r.workDay) lgAirLoad(r);
  // Supabase 판: 공조기·에어커튼은 구글을 거쳐 늦게 옴(6~9초) → 일지를 먼저 보여 주고 그 칸만 나중에 채움
  if (r.acLater) r.acLater.then(ac => { r.ac = ac; delete r.acLater; const el = S.lg && S.lg.srv === r && document.querySelector('#app .lgac'); if (el) el.outerHTML = lgAc(ac, true); });
}
async function lgWaitAc() {
  const g = S.lg, r = g && g.srv;
  if (!r || !r.acLater) return;
  try {
    const ac = await r.acLater;
    if (S.lg === g && g.srv === r) {
      r.ac = ac; delete r.acLater;
      const el = document.querySelector('#app .lgac');
      if (el) el.outerHTML = lgAc(ac, true);
    }
  } catch (e) {}
}
async function lgAcRetry() {
  const g = S.lg, r = g && g.srv;
  if (!r || !window.WS_API) return;
  r.ac = null;
  const el = document.querySelector('#app .lgac');
  if (el) el.outerHTML = lgAc(null, true);
  let res; try { res = await run('logAc', S.token, r.day, r.prevDay || ''); } catch (e) {}
  if (!S.lg || S.lg.srv !== r) return;
  r.ac = res && res.ac ? res.ac : { err: '가동시간 기록을 불러오지 못했습니다' };
  const el2 = document.querySelector('#app .lgac');
  if (el2) el2.outerHTML = lgAc(r.ac, true);
}
/* ── 대기환경정보 상자 (결정 404·406): 오늘 일지만. 미세먼지 칸이 비었으면 지금 값을 넣어 둠 (저장은 직원이 [저장]) ── */
const LG_AIR = [['pm10', '미세먼지'], ['pm25', '초미세먼지'], ['o3', '오존'], ['dust', '황사']];
let lgAirTab = 'pm10';
function lgAir(a) {
  if (!a) return '<div class="lgair" hidden></div>';
  const r = a[lgAirTab], td = (v, g) => '<td class="ctr c ' + (/나쁨/.test(g) ? 'up' : g === '좋음' ? 'g1' : '') + '">' + h(v || '—') + '</td>';
  return '<div class="lgair"><div class="lgsec">대기환경정보 <small>' + (lgAirTab === 'dust' ? '황사 값은 네이버 날씨에 없습니다' : '네이버 날씨 ' + h(a.at) + ' 기준') + '</small><div class="seg lgairt">' + LG_AIR.map(([k, n]) => '<button type="button" class="' + (k === lgAirTab ? 'on' : '') + '" aria-pressed="' + (k === lgAirTab) + '" onclick="lgAirPick(\'' + k + '\')">' + n + '</button>').join('') + '</div></div>' +
    '<table class="lgt"><thead><tr><th>관측지점</th><th>현재</th><th>오전</th><th>오후</th></tr></thead><tr><td class="ctr">' + h(a.station) + '</td>' + (r ? td(r.now, r.grade) + td(r.am, r.am) + td(r.pm, r.pm) : td() + td() + td()) + '</tr></table></div>';
}
function lgAirShow() { const el = S.view === 'log' && document.querySelector('#app .lgair'); if (el) el.outerHTML = lgAir(S.lg.srv.air); }
function lgAirPick(k) { lgAirTab = k; lgAirShow(); }
async function lgAirLoad(srv) {
  let a; try { a = await run('logAir', S.token); } catch (e) { return; }
  if (!a || !a.ok || !S.lg || S.lg.srv !== srv) return;
  srv.air = a; lgAirShow();
  [['미세먼지', a.pm10.now], ['미세먼지등급', LG_GRADES.indexOf(a.pm10.grade) > 0 ? a.pm10.grade : '']].forEach(([k, v]) => {
    if (!v || S.lg.f[k] || (k === '미세먼지등급' && S.lg.f['미세먼지'] !== a.pm10.now)) return;
    const el = document.querySelector('#app .lgin[data-k="' + k + '"]');
    if (el) { el.value = v; lgIn(el); } else { S.lg.f[k] = v; S.lg.dirty = true; }
  });
}
function lgLeaveOk() { return !(S.lg && S.lg.dirty) || confirm('저장하지 않은 내용이 있습니다. 저장하지 않고 나갈까요?'); }
function lgCal() {
  const g = S.lg, t = g.srv.workDay;
  pickDate({ cur: g.day, home: t, max: t, homeLbl: '오늘 일지로 (' + Number(t.slice(5, 7)) + '월 ' + Number(t.slice(8, 10)) + '일)',
    fn: ds => { if (ds !== S.lg.day && lgLeaveOk()) loadLog(ds); } });
}
function lgN(v) { const n = Number(String(v == null ? '' : v).replace(/,/g, '')); return String(v == null ? '' : v).trim() !== '' && isFinite(n) ? n : null; }
function lgF(v) { return v == null ? '' : (Math.round(v * 10) / 10).toLocaleString('ko-KR'); }
function lgRate(c, p) { if (c == null || !p) return ['—', '']; const r = (c - p) / p * 100; return [(r > 0 ? '+' : '') + r.toFixed(1) + '%', r > 0 ? 'up' : r < 0 ? 'dn' : '']; }
/** 화면에서 고친 오늘 값 */
function lgCur(k) { return lgN(S.lg.f[k]); }
/** 전년 값: 서버 값이 있으면 그 값, 비어 있으면 화면에서 직접 입력한 전년 값 */
function lgPrevVal(k) { const s = S.lg.srv, sv = s.vals.p[k]; return sv != null ? sv : lgN((S.lg.pf || {})[k]); }
/** 전년 누계: 서버 누계 + (전년 일일 값이 비어 있었을 때 직접 입력한 값) */
function lgPrevSum(kind, k) { const s = S.lg.srv, sv = s.vals.p[k]; return s[kind].p[k] + (sv == null ? (lgN((S.lg.pf || {})[k]) || 0) : 0); }
/** 누계 = 서버 누계 − 저장된 오늘 값 + 화면의 오늘 값 → 입력하는 동안 바로 맞음 */
function lgSum(kind, k) { const s = S.lg.srv, saved = s.vals.c[k]; return s[kind].c[k] - (saved || 0) + (lgCur(k) || 0); }
function lgBars(k, edit) {
  const s = S.lg.srv, noPrev = s.vals.p[k] == null, pv = lgPrevVal(k);
  const rows = [['일일', pv, lgCur(k)], ['월누계', lgPrevSum('month', k), lgSum('month', k)], ['년누계', lgPrevSum('year', k), lgSum('year', k)]];
  return rows.map(([l, p, c], idx) => {
    const mx = Math.max(p || 0, c || 0) || 1, rt = lgRate(c, p);
    const pCell = idx === 0 && edit && noPrev
      ? '<span class="p"><input class="lgin lgpin' + (!lgNumOk((S.lg.pf || {})[k]) ? ' bad' : '') + '" data-pk="' + k + '" value="' + h((S.lg.pf || {})[k] || '') + '" oninput="lgPrevIn(this)" inputmode="decimal" placeholder="전년" aria-label="전년 ' + k + '"></span>'
      : '<span class="p">' + lgF(p) + '</span>';
    return '<div class="lgbr" data-row="' + idx + '"><span class="lgbl">' + l + '</span><div class="lgbars"><i class="b0" style="width:' + ((p || 0) / mx * 100) + '%"></i><i class="b1" style="width:' + ((c || 0) / mx * 100) + '%"></i></div>' +
      '<span class="lgbv">' + pCell + '<span class="c">' + lgF(c) + '</span></span><span class="lgrt ' + rt[1] + '">' + rt[0] + '</span></div>';
  }).join('');
}
/** 공조기·에어커튼 가동 (결정 120): 온습도 앱 기록. 막대 끝 = 12시간, 미가동 = 빨간 점선, 아직 입력 안 함 = 회색 */
function lgAc(ac, edit) {
  const head = '<div class="lgsec">공조기 · 에어커튼 가동 <small>온습도 앱 기록 자동 · 그날 장비별 가동시간 합</small></div>';
  if (!ac) return '<div class="lgac">' + head + '<div class="acerr"><span>온습도 앱 기록을 불러오는 중…</span></div></div>';
  if (ac.err) return '<div class="lgac">' + head + '<div class="acerr"><span>온습도 앱 기록을 불러오지 못했습니다. 잠시 뒤 다시 열어 주세요.</span>' +
    (edit && window.WS_API ? '<button type="button" class="btn sm" onclick="lgAcRetry()">다시 불러오기</button>' : '') + '</div></div>';
  const v = x => x == null ? '—' : lgF(x);
  const blk = k => '<div class="acb" data-ac="' + k.name + '"><div class="ach"><b>' + k.name + '</b><span>입력 ' + k.entered + '/' + k.total + '대 · 미가동 ' + k.off + '대</span></div>' +
    '<div class="acs">' + [['일일', 'd'], ['월누계', 'm'], ['년누계', 'y']].map(([l, x]) => '<div><small>' + l + ' (시간)</small><em>' + v(k.c[x]) + '</em><i>전년 ' + v(k.p[x]) + '</i></div>').join('') + '</div>' +
    '<div class="acu">' + k.groups.map(([g, hs]) => '<div class="acg" style="flex:' + hs.length + '"><div class="bb">' + hs.map(x => x === 0 ? '<i class="off"></i>' : x == null ? '<i class="na"></i>' : '<i style="height:' + Math.min(100, x / 12 * 100) + '%" title="' + x + '시간"></i>').join('') + '</div><div class="gl">' + g + '</div></div>').join('') + '</div></div>';
  return '<div class="lgac">' + head + '<div class="lgac2">' + blk(ac.hvac) + blk(ac.curtain) + '</div>' +
    '<div class="aclg"><span><i style="background:#1F5FA8"></i>가동시간 (막대 끝 = 12시간)</span><span><i style="border:1px dashed #C0261A"></i>미가동</span><span><i style="background:#E3E7EC"></i>아직 입력 안 함</span></div></div>';
}
function lgSheet(edit) {
  const g = S.lg, s = g.srv, f = g.f, pv = s.prev || {}, yv = (s.vals && s.vals.y) || {};
  const inp = (k, w) => {
    if (!edit) return h(f[k]);
    const bad = LG_NUMS.indexOf(k) !== -1 && !lgNumOk(f[k]) ? ' bad' : '';
    const ttl = k === '영업시간' && yv[k] != null ? ' title="전일 ' + h(lgF(yv[k])) + '"' : '';
    return '<input class="lgin' + bad + '" data-k="' + k + '" value="' + h(f[k]) + '" oninput="lgIn(this)" inputmode="' + (k === '날씨' ? 'text' : 'decimal') + '"' + (w ? ' style="text-align:center"' : '') + ttl + ' aria-label="' + k + '">';
  };
  const grade = edit ? '<select class="lgin" data-k="미세먼지등급" onchange="lgIn(this)" aria-label="미세먼지 등급">' + LG_GRADES.map(x => '<option' + (x === f['미세먼지등급'] ? ' selected' : '') + '>' + x + '</option>').join('') + '</select>' : h(f['미세먼지등급']);
  const dd = s.day, wd = '일월화수목금토'[new Date(dd + 'T12:00:00+09:00').getDay()], pwd = '일월화수목금토'[new Date(s.prevDay + 'T12:00:00+09:00').getDay()];
  const uDay = s.useDay || lgAddDays(dd, -1);
  const uPrev = s.usePrevDay || (function (d) { const y = Number(d.slice(0, 4)) - 1, md = d.slice(5), lp = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0; return y + '-' + (md === '02-29' && !lp ? '02-28' : md); })(uDay);
  const ko = d => Number(d.slice(0, 4)) + '년 ' + Number(d.slice(5, 7)) + '월 ' + Number(d.slice(8, 10)) + '일';
  const yy = d => d.slice(2);
  const pE = lgPrevVal('전기'), cE = lgCur('전기'), yE = yv['전기'], r1 = lgRate(cE, pE), r2 = lgRate(cE, yE);
  const pECell = edit && s.vals.p['전기'] == null
    ? '<input class="lgin' + (!lgNumOk((g.pf || {})['전기']) ? ' bad' : '') + '" data-pk="전기" value="' + h((g.pf || {})['전기'] || '') + '" oninput="lgPrevIn(this)" inputmode="decimal" placeholder="직접 입력" aria-label="전년 전기 일일사용량">'
    : lgF(pE);
  // 10줄 넘으면 줄 높이를 줄여 B4 한 장에 그대로 들어가게 함
  const lh = n => n > LG_LINES ? Math.max(18, Math.floor(LG_LINES * 28 / n)) : 28;
  const work = d => {
    const list = g.works[d], ov = edit ? lgOvText(list) : '';
    return '<div class="lgwork"><div class="lgsec">금일작업 · ' + d + (edit ? '<span class="lgov" id="lgOv_' + d + '"' + (ov ? '' : ' hidden') + '>' + h(ov) + '</span>' : '') + '</div><ol style="--lh:' + lh(list.length) + 'px;--fs:' + (list.length > LG_LINES ? 12.5 : 13.5) + 'px">' + list.map((t, i) => '<li><span class="n">' + (i + 1) + '</span>' +
      (edit ? '<input class="lgin" maxlength="100" data-d="' + d + '" data-i="' + i + '" value="' + h(t) + '" placeholder=" " oninput="lgWork(this)" aria-label="' + d + ' ' + (i + 1) + '번">' : '<span>' + h(t) + '</span>') + '</li>').join('') + '</ol>' +
      (edit && list.length < LG_MAX ? '<button class="btn sm lgadd" onclick="lgAddLine(\'' + d + '\')">+ 줄 추가</button>' : '') + '</div>';
  };
  return '<div class="lgs">' +
    '<div class="lghead"><div><h1>에비뉴엘 종합업무일지</h1><div class="d">' + ko(dd) + ' (' + wd + ') · 잠실점 에비뉴엘 시설관리</div></div>' + lgAir(s.air) +
    '<table class="lgsign"><tr><th>전방책임자</th><th>기건책임자</th><th>시설부소장</th><th>시설소장</th></tr><tr>' +
    ['front', 'mech', 'vice', 'boss'].map(k => { const x = (s.signs || {})[k]; return '<td>' + (x && x.img ? '<img src="' + h(x.img) + '" alt="' + h(x.name) + ' 서명">' : '') + '</td>'; }).join('') + '</tr></table></div>' +
    '<div class="lgtop"><div><div class="lgsec">영업 · 날씨 <small>전년 = ' + ko(s.prevDay) + ' (' + pwd + ')</small></div>' +
    '<table class="lgt"><thead><tr><th style="width:96px">구분</th><th>영업시간</th><th>월누계</th><th>월영업일수</th><th>날씨</th><th>최저 (℃)</th><th>최고 (℃)</th><th>최고풍속 (m/s)</th><th>미세먼지 (㎍/㎥)</th><th>미세먼지 등급</th></tr></thead>' +
    '<tr><th class="rh">' + s.prevDay.slice(0, 4) + '</th><td class="p">' + h(pv['영업시간'] || '') + '</td><td class="p">' + lgF(s.month.p['영업시간']) + '</td><td class="p">' + Number(s.prevDay.slice(8)) + '</td><td class="p ctr">' + h(pv['날씨'] || '') + '</td><td class="p">' + h(pv['최저'] || '') + '</td><td class="p">' + h(pv['최고'] || '') + '</td><td class="p">' + (pv['최고풍속'] ? h(pv['최고풍속']) : '—') + '</td><td class="p">' + h(pv['미세먼지'] || '') + '</td><td class="p ctr">' + h(pv['미세먼지등급'] || '') + '</td></tr>' +
    '<tr><th class="rh">' + dd.slice(0, 4) + '</th><td class="c">' + inp('영업시간') + '</td><td class="c" id="lgHours">' + lgF(lgSum('month', '영업시간')) + '</td><td class="c">' + Number(dd.slice(8)) + '</td><td class="c ctr">' + inp('날씨', 1) + '</td><td class="c">' + inp('최저') + '</td><td class="c">' + inp('최고') + '</td><td class="c">' + inp('최고풍속') + '</td><td class="c">' + inp('미세먼지') + '</td><td class="c ctr">' + grade + '</td></tr></table></div>' +
    '<div><div class="lgsec">전기 일일사용량 <small>kWh</small></div><table class="lgt"><thead><tr><th>' + yy(uPrev) + '</th><th>' + yy(uDay) + '</th><th>전년대비</th><th>전일대비</th></tr></thead>' +
    '<tr><td class="p">' + pECell + '</td><td class="c">' + inp('전기') + '</td><td id="lgE1" class="' + r1[1] + '">' + r1[0] + '</td><td id="lgE2" class="' + r2[1] + '">' + r2[0] + '</td></tr></table></div></div>' +
    '<div><div class="lgsec">에너지 사용량 <small>막대 = 같은 줄 안에서 전년과 비교<span class="lglg"><i style="background:#CBD2DB"></i>' + yy(uPrev) + '</span><span class="lglg"><i style="background:#1F5FA8"></i>' + yy(uDay) + '</span> · 증감율 빨강 = 늘어남</small></div>' +
    '<div class="lgegrid">' + LG_METERS.map(([k, nm]) => '<div class="lgmc"><div class="lgmh"><b>' + nm + '</b>' + (edit ? '<span class="lgmh-r">' + (yv[k] != null ? '<span class="lgprev">전일 ' + lgF(yv[k]) + '</span>' : '') + inp(k) + '</span>' : '') + '</div><div data-bars="' + k + '">' + lgBars(k, edit) + '</div></div>').join('') + '</div></div>' +
    lgAc(s.ac, edit) +
    '<div class="lgworks"><div class="lgwk2">' + work('전기방재') + work('기계건축') + '</div></div>' +
    '<div class="lgfoot">- 1 / 1 -</div></div>';
}
function lgState() {
  const g = S.lg;
  return g.dirty ? '<span class="nwstate dirty"><i class="dot"></i>저장 안 함</span>' : g.ver ? '<span class="nwstate">' + ICON.ok + '저장됨 · ' + h(String(g.ver).slice(5, 16).replace('-', '/')) + ' ' + h(g.by) + '</span>' : '<span class="nwstate" style="color:var(--muted)">아직 저장 안 함</span>';
}
function lgZoom() { return Math.min(1, (Math.min(window.innerWidth, 1680) - 34) / 1589); }
function renderLog() {
  const g = S.lg;
  if (!lgPc()) return topbar('서류작업 ›', '종합업무일지') + '<div class="wrap"><div class="card lgpc" style="padding:var(--sp-6)"><b>PC에서 열어 주세요</b><p style="color:var(--sub);margin:var(--sp-2) 0 0">종합업무일지는 B4 한 장 크기라 PC 화면(가로 1024px 이상)에서만 씁니다.</p></div></div>';
  if (!g) return topbar('서류작업 ›', '종합업무일지') + '<div class="wrap list"><div class="banner b-gray">불러오는 중…</div></div>';
  const md = d => Number(d.slice(5, 7)) + '월 ' + Number(d.slice(8, 10)) + '일 (' + '일월화수목금토'[new Date(d + 'T12:00:00+09:00').getDay()] + ')';
  return topbar('서류작업 ›', '종합업무일지') + '<div class="lgwrap">' +
    '<div style="display:flex;align-items:center;gap:var(--sp-2);margin-bottom:var(--sp-3)">' +
    '<button type="button" class="lgnav" onclick="lgShiftDay(-1)" aria-label="이전 날">‹ 이전 날</button>' +
    '<button class="nwdate" data-date="' + h(g.day) + '" onclick="lgCal()" aria-label="일자 바꾸기">' + ICON.cal + md(g.day) + '</button>' +
    '<button type="button" class="lgnav" onclick="lgShiftDay(1)"' + (g.day >= g.srv.workDay ? ' disabled' : '') + ' aria-label="다음 날">다음 날 ›</button>' +
    (g.day < g.srv.workDay ? '<span style="font-size:var(--size-s);color:var(--muted)">지난 날짜입니다 · 고치면 저장할 수 있습니다</span>' : '') + '</div>' +
    '<div id="lgSheet" style="zoom:' + lgZoom() + '">' + lgSheet(true) + '</div>' +
    '<div class="nwbar" id="lgBar">' + docBar(lgDoc()) + '</div></div>';
}
function lgDoc() { const g = S.lg; return { sid: 'lgState', state: lgState(), print: 'lgPrint()', id: 'lgSave', save: 'lgSave()', busy: g.busy, pdfBusy: g.pdfBusy, pdf: g.pdf && !g.dirty ? { url: g.pdf.url, pv: { name: g.day + '_종합업무일지.pdf', sub: '서류작업 › 종합업무일지 ›' } } : null }; }
function lgDirty() { S.lg.dirty = true; const e = $('lgState'); if (e) e.innerHTML = lgState(); docSlotSet(lgDoc()); }
// 입력 중에는 다시 그리지 않음 (초점 유지) — 계산 칸만 바꿈
function lgIn(el) {
  const k = el.dataset.k; S.lg.f[k] = el.value;
  if (LG_NUMS.indexOf(k) !== -1) el.classList.toggle('bad', !lgNumOk(el.value));
  lgDirty();
  const s = S.lg.srv;
  document.querySelectorAll('[data-bars]').forEach(b => { const m = b.dataset.bars; if (m === k) b.innerHTML = lgBars(m, true); });
  if (k === '영업시간') $('lgHours').textContent = lgF(lgSum('month', '영업시간'));
  if (k === '전기') { const c = lgCur('전기'); [['lgE1', lgPrevVal('전기')], ['lgE2', s.vals.y['전기']]].forEach(([id, p]) => { const r = lgRate(c, p), e = $(id); e.textContent = r[0]; e.className = r[1]; }); }
}
// 전년 빈 칸 직접 입력 (초점 유지하며 막대·증감율·누계만 갱신)
function lgPrevIn(el) {
  const k = el.dataset.pk; S.lg.pf[k] = el.value;
  el.classList.toggle('bad', !lgNumOk(el.value));
  lgDirty();
  if (k === '전기') {
    const r = lgRate(lgCur('전기'), lgPrevVal('전기')), e = $('lgE1');
    if (e) { e.textContent = r[0]; e.className = r[1]; }
    return;
  }
  const box = document.querySelector('[data-bars="' + k + '"]');
  if (!box) return;
  const rows = [[lgPrevVal(k), lgCur(k)], [lgPrevSum('month', k), lgSum('month', k)], [lgPrevSum('year', k), lgSum('year', k)]];
  rows.forEach(([p, c], idx) => {
    const row = box.querySelector('.lgbr[data-row="' + idx + '"]'); if (!row) return;
    const mx = Math.max(p || 0, c || 0) || 1, rt = lgRate(c, p);
    const b0 = row.querySelector('.b0'), b1 = row.querySelector('.b1'), rEl = row.querySelector('.lgrt');
    if (b0) b0.style.width = ((p || 0) / mx * 100) + '%';
    if (b1) b1.style.width = ((c || 0) / mx * 100) + '%';
    if (idx > 0) { const pEl = row.querySelector('.lgbv .p'); if (pEl) pEl.textContent = lgF(p); }
    if (rEl) { rEl.textContent = rt[0]; rEl.className = 'lgrt ' + rt[1]; }
  });
}
function lgAddLine(d) {
  const w = S.lg.works[d]; if (w.length >= LG_MAX) return;
  w.push(''); $('lgSheet').innerHTML = lgSheet(true);
  const e = document.querySelector('.lgin[data-d="' + d + '"][data-i="' + (w.length - 1) + '"]'); if (e) e.focus();
}
function lgWork(el) {
  const d = el.dataset.d;
  S.lg.works[d][Number(el.dataset.i)] = el.value;
  const ov = $('lgOv_' + d), msg = lgOvText(S.lg.works[d]);
  if (ov) { ov.textContent = msg; ov.hidden = !msg; }
  lgDirty();
}
function lgFitPrint(sheet) {
  if (!sheet || sheet.scrollHeight <= 1120) return;
  const steps = [[12.5, 22, 12], [12, 20, 10], [11.5, 18, 10], [11, 16, 8], [10.5, 14, 8]];
  for (let i = 0; i < steps.length && sheet.scrollHeight > 1120; i++) {
    const [fs, lh, gap] = steps[i];
    sheet.style.gap = gap + 'px';
    sheet.querySelectorAll('.lgwork ol').forEach(ol => {
      ol.style.setProperty('--fs', fs + 'px');
      ol.style.setProperty('--lh', lh + 'px');
      ol.style.lineHeight = '1.2';
    });
  }
}
function lgFittedSheet() {
  const wrap = document.createElement('div');
  wrap.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;overflow:hidden;z-index:-1';
  const box = document.createElement('div');
  box.style.cssText = 'width:1587px;background:#fff';
  box.innerHTML = lgSheet(false);
  wrap.appendChild(box); document.body.appendChild(wrap);
  lgFitPrint(box.firstChild);
  const html = box.innerHTML;
  wrap.remove();
  return html;
}
function lgPayload() {
  const g = S.lg, d = Object.assign({}, g.f, { works: {} });
  LG_DEPTS.forEach(x => { d.works[x] = g.works[x].map(t => t.trim()).filter(Boolean); });
  const prev = {};
  Object.keys(g.pf || {}).forEach(k => {
    const v = String(g.pf[k] || '').trim();
    if (v !== '' && g.srv.vals.p[k] == null) prev[k] = v;
  });
  if (Object.keys(prev).length) d.prev = prev;
  return d;
}
/* 인쇄 = B4 가로 한 장. 종이 틀(1587×1120)을 0.867배 → 364×257mm */
async function lgPrint() {
  if (S.lg && S.lg.srv && S.lg.srv.acLater) {
    toast('가동시간을 불러온 뒤 인쇄합니다');
    await lgWaitAc();
  }
  $('print').innerHTML = '<style>@page{size:364mm 257mm;margin:0}</style><div style="zoom:.8668">' + lgFittedSheet() + '</div>';
  setTimeout(() => window.print(), 300);
}
// [저장] = 일지 저장 + PDF 만들기 한 번에 (결정 176)
async function lgSave() {
  const g = S.lg; if (g.busy) return;
  const bads = lgBads();
  if (bads.length) {
    const el = bads[0].pk ? document.querySelector('#app .lgin[data-pk="' + bads[0].pk + '"]') : document.querySelector('#app .lgin[data-k="' + bads[0].k + '"]');
    if (el) el.focus();
    toast(bads[0].label + ' 칸에는 숫자만 넣어 주세요');
    return;
  }
  g.busy = true; g.pdfBusy = true; render();
  try {
    if (g.srv && g.srv.acLater) await lgWaitAc();
    await loadH2p();
    const wrap = document.createElement('div'); wrap.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;overflow:hidden;z-index:-1';
    const box = document.createElement('div'); box.style.cssText = 'width:1587px;background:#fff'; box.innerHTML = lgSheet(false);
    wrap.appendChild(box); document.body.appendChild(wrap);
    lgFitPrint(box.firstChild);
    let uri;
    try {
      try { if (document.fonts) await document.fonts.ready; } catch (e) {}
      const keepY = window.scrollY; window.scrollTo(0, 0);
      try {
        uri = await html2pdf().set({
          margin: 0, filename: g.day + '_종합업무일지.pdf', image: { type: 'jpeg', quality: 0.92 },
          html2canvas: { scale: 2, useCORS: true, backgroundColor: '#ffffff', scrollX: 0, scrollY: 0, x: 0, y: 0, windowWidth: 1587 },   // 야간 그림이 Supabase 주소여도 PDF에 들어가게
          jsPDF: { unit: 'mm', format: [364, 257], orientation: 'landscape' }, pagebreak: { mode: ['legacy'] }
        }).from(box.firstChild).outputPdf('datauristring');
      } finally { window.scrollTo(0, keepY); }
    } finally { wrap.remove(); }
    const r = await call('logSavePdf', g.day, uri, g.dirty || !g.ver ? lgPayload() : null, g.ver || '');
    if (r.conflict) { lgSet(r); toast(r.error); return; }
    if (!r.ok) { g.busy = false; g.pdfBusy = false; render(); toast(r.error); return; }
    lgSet(r); toast(r.warn || '저장하고 PDF도 만들었습니다');
  } catch (e) { g.busy = false; g.pdfBusy = false; render(); toast('PDF를 만들지 못했습니다: ' + (e && e.message ? e.message : e)); }
}

