/* ── 메인 메뉴 켜기·끄기 (노출현황, 결정 148 확장): 설정 표 「메인메뉴끄기」, 꺼짐이면 소장 포함 모든 인원에게서 숨김 ── */
const MENU = [
  ['docs', '서류작업', [['tbm', 'TBM'], ['nw', '명일 작업 예정'], ['att', '출근현황'], ['ahu', '온습도/공조기/에어커튼 입력'], ['log', '종합업무일지'], ['risk', '위험작업신청서'], ['work', '주간/야간 작업내역']]],
  ['inspect', '점검', [['fire', '소화기/소화전/공기호흡기 점검'], ['eh', '전열필증'], ['thermal', '열화상 리포트 자동 작성'], ['thtrend', '열화상 R·S·T·N 온도 추이'], ['meter', '계량기 검침'], ['cs', '공사장 점검'], ['defect', '매장 하자 점검'], ['stfolder', '매장별 통합 디지털 폴더'], ['nearmiss', '아차사고 제보 · 사례집'], ['eqcard', '핵심 설비 QR 이력카드'], ['storecmp', '매장명 비교·수정']]],
  ['spec', '시방서 검색', null], ['mat', '자재현황', null], ['sugwang', '수광비 자동입력', null], ['liveboard', '안전 현황판', null], ['map', '지도', null], ['maptest', '지도-테스트', null], ['cad', 'CAD', null]];
const menuRawOff = k => (S.menuOff || []).indexOf(k) !== -1;
const menuOff = k => isBoss() ? false : menuRawOff(k);
const menuCanOpen = () => isBoss();
/** 하위 메뉴 한 줄: 꺼졌거나 윗 메뉴가 꺼졌으면 아예 숨김. dis = 이 줄만 따로 막을 때(PC 전용 등) */
function subRow(key, fn, bg, col, ico, name, sm, dis) {
  if (menuOff(key) || menuOff(key.split('.')[0])) return '';
  const st = 'background:' + bg + ';color:' + col;
  const offCls = (menuRawOff(key) || menuRawOff(key.split('.')[0])) ? ' menu-off' : '';
  const grip = '<span class="sub-grip" aria-label="순서 이동" title="드래그하여 순서 변경">⋮⋮</span>';
  if (dis) return '<button class="row' + offCls + '" data-sub-key="' + h(key) + '" disabled style="opacity:.5;cursor:default">' + grip + '<span class="ico" style="' + st + '">' + ico + '</span><span class="fname"><b style="font-size:var(--size-m)">' + name + '</b></span></button>';
  return '<button class="row' + offCls + '" data-sub-key="' + h(key) + '" onclick="if(window.__subDragStop)return;' + fn + '">' + grip + '<span class="ico" style="' + st + '">' + ico + '</span><span class="fname"><b style="font-size:var(--size-m)">' + name + '</b><small>' + sm + '</small></span>' + ICON.chev + '</button>';
}
function subOrderRows(group, items) {
  const valid = (items || []).filter(x => x && x[1]);
  let saved = [];
  try { saved = JSON.parse(store('ws_sub_order_' + group) || '[]'); } catch (e) {}
  if (Array.isArray(saved) && saved.length) {
    valid.sort((a, b) => {
      const ia = saved.indexOf(a[0]), ib = saved.indexOf(b[0]);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return 0;
    });
  }
  return '<div class="sub-sort-list" data-sub-group="' + h(group) + '">' + valid.map(x => x[1]).join('') + '</div>';
}
function mountSubSort() {
  document.querySelectorAll('.sub-sort-list').forEach(list => {
    const group = list.getAttribute('data-sub-group');
    list.querySelectorAll('.sub-grip').forEach(grip => {
      grip.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); });
      grip.addEventListener('pointerdown', e => {
        if (e.button && e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        const row = grip.closest('.row');
        if (!row) return;
        let moved = false;
        const startY = e.clientY;
        row.classList.add('dragging');
        if (grip.setPointerCapture) { try { grip.setPointerCapture(e.pointerId); } catch (err) {} }
        const onMove = ev => {
          if (!moved && Math.abs(ev.clientY - startY) > 4) moved = true;
          const rows = Array.from(list.querySelectorAll(':scope > .row'));
          for (const target of rows) {
            if (target === row) continue;
            const rect = target.getBoundingClientRect();
            const mid = rect.top + rect.height / 2;
            if (ev.clientY < mid) {
              if (target.previousElementSibling !== row) list.insertBefore(row, target);
              break;
            }
            if (target === rows[rows.length - 1] && ev.clientY >= mid) {
              list.appendChild(row);
            }
          }
        };
        const onUp = () => {
          row.classList.remove('dragging');
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
          if (moved) {
            window.__subDragStop = true;
            setTimeout(() => { window.__subDragStop = false; }, 250);
            const order = Array.from(list.querySelectorAll(':scope > .row[data-sub-key]')).map(el => el.getAttribute('data-sub-key'));
            store('ws_sub_order_' + group, JSON.stringify(order));
          }
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
      });
    });
  });
}
const menuLabel = k => { for (const m of MENU) { if (m[0] === k) return m[1]; const x = (m[2] || []).find(y => m[0] + '.' + y[0] === k); if (x) return x[1]; } return k; };
async function setMenu(k, on) {
  const r = await call('adminSetMenu', (S.menuOff || []).filter(x => x !== k).concat(on ? [] : [k]));
  if (!r.ok) return toast(r.error);
  S.menuOff = r.off; render(); toast(menuLabel(k) + (on ? ' 켬 (전체 노출)' : ' 끔 (전체 숨김)'));
}
function menuAcc(k) { S.menuOpen = S.menuOpen || {}; S.menuOpen[k] = !S.menuOpen[k]; render(); }
const menuSeg = (k, label, off) => '<div class="seg setseg menuseg" role="group" aria-label="' + label + ' 켜기·끄기">' +
  '<button type="button" class="' + (off ? '' : 'on') + '" aria-pressed="' + !off + '" onclick="setMenu(\'' + k + '\',1)">켜짐</button><button type="button" class="' + (off ? 'on' : '') + '" aria-pressed="' + off + '" onclick="setMenu(\'' + k + '\',0)">꺼짐</button></div>';
function menuSetHtml() {
  return MENU.map(m => {
    const k = m[0], subs = m[2], off = menuRawOff(k);
    if (!subs) return '<div class="strow"><span class="fname"><b>' + m[1] + '</b>' + (k === 'mat' ? '<small>준비중</small>' : '') + '</span>' + menuSeg(k, m[1], off) + '</div>';
    const open = !!(S.menuOpen && S.menuOpen[k]), on = subs.filter(x => !menuRawOff(k + '.' + x[0])).length;
    return '<div class="strow"><button type="button" class="menuacc" aria-expanded="' + open + '" onclick="menuAcc(\'' + k + '\')"><span class="chev' + (open ? ' open' : '') + '">' + ICON.chev + '</span><span class="fname"><b>' + m[1] + '</b><small>하위 ' + subs.length + '개 중 ' + on + '개 노출</small></span></button>' + menuSeg(k, m[1], off) + '</div>' +
      (open ? subs.map(x => '<div class="strow menusub"><span class="fname"><b>' + x[1] + '</b></span>' + menuSeg(k + '.' + x[0], x[1], menuRawOff(k + '.' + x[0])) + '</div>').join('') : '');
  }).join('');
}
function tile(k) { if (k === 'inspect') go('inspect'); else if (k === 'docs') go('docs'); else if (k === 'spec') { if (window.WS_API) openSpec(); else toast('시방서 검색은 바로가기 앱(Supabase)에서만 열립니다'); } else if (k === 'cad') { if (window.WS_API) go('cad'); else toast('CAD는 바로가기 앱(Supabase)에서만 열립니다'); } else if (k === 'map') { if (window.WS_API) { if (typeof themeDark === 'function' && themeDark()) toggleTheme(); go('map'); } else toast('지도는 바로가기 앱(Supabase)에서만 열립니다'); } else if (k === 'maptest') { if (typeof themeDark === 'function' && themeDark()) toggleTheme(); go('maptest'); } }

/* ── 환경설정 (소장만, 결정 102): 알림 시간, 직원 추가·편집·삭제·PIN ── */
const ROLES = ['소장', '부소장', '파트장', '직원', '관리자', '옵저버'];   // 옵저버: 파트 「관리」 고정 (결정 138)
function isBoss() { return !!S.user && S.user.role === '소장'; }
function canManageStaff() { return !!S.user && ['소장', '부소장', '관리자'].includes(S.user.role); }
let setBkTimer = null;
function setBkStop() { if (setBkTimer) { clearInterval(setBkTimer); setBkTimer = null; } }
function fmtEta(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  if (s < 60) return '약 ' + s + '초 남음';
  return '약 ' + Math.floor(s / 60) + '분 ' + (s % 60) + '초 남음';
}
async function refreshSetBackup() {
  if (S.view !== 'set' || !isBoss() || !window.WS_API || !S.token) { setBkStop(); return; }
  try {
    const [pr, sm] = await Promise.all([run('archiveProgressGet', S.token).catch(() => null), run('storageSummary').catch(() => null)]);
    if (S.set) {
      if (pr && pr.ok) S.set.progress = pr;
      if (sm && sm.ok) S.set.summary = sm;
      if (S.view === 'set') render();
    }
    if (!pr || !pr.running) setBkStop();
  } catch (e) {}
}
async function openSet() {
  setBkStop();
  if (!canManageStaff()) { S.set = { basicOnly: true }; go('set'); return; }
  S.set = null; go('set');
  try {
    const r = await call('adminStaff'); if (!r.ok) { toast(r.error); return back(); }
    if (!isBoss()) { r.staffOnly = true; }
    else if (window.WS_API) {
      const [k, sm, pr] = await Promise.all([call('riskGet').catch(() => null), run('storageSummary').catch(() => null), run('archiveProgressGet', S.token).catch(() => null)]);
      r.riskN = k && k.ok ? k.rows.length : null;
      r.summary = sm && sm.ok ? sm : null;
      r.progress = pr && pr.ok ? pr : null;
      if (r.progress && r.progress.running) setBkTimer = setInterval(refreshSetBackup, 5000);
    }   // 위험성 목록·저장소 요약·백업 진행률은 Supabase 판(소장만)
    S.set = r; if (S.view === 'set') render();
  } catch (e) {}
}
async function stopManualBackup() {
  if (!isBoss() || !window.WS_API || !S.token) return;
  if (!confirm('진행 중인 백업을 중단할까요?')) return;
  setBkStop();
  const b = $('btnSetBackupStop');
  if (b) { b.disabled = true; b.textContent = '중단 중…'; }
  try {
    const r = await run('archiveStop', S.token);
    if (r && r.ok === false) return toast(r.error || '백업을 중단하지 못했습니다.');
    if (S.set && S.set.progress) S.set.progress.running = false;
    if (S.view === 'set') render();
    toast('진행 중인 백업을 중단했습니다.');
  } catch (e) {
    toast('백업 중단 오류: ' + (e && e.message ? e.message : e));
  }
}
async function runManualBackup() {
  if (!isBoss() || !window.WS_API || !S.token) return;
  if (!confirm('지금 바로 구글드라이브(시설팀 통합업무 › 20_업무지원)로 백업하고 Supabase 저장소 파일을 오래된 순으로 300MB 이하가 될 때까지 삭제할까요?')) return;
  const b = $('btnSetBackupNow');
  if (b) { b.disabled = true; b.textContent = '백업 중…'; }
  if (!setBkTimer) setBkTimer = setInterval(refreshSetBackup, 5000);
  try {
    const r = await run('archiveManualNow', S.token);
    if (r && r.ok === false) { toast(r.error || '즉시 백업을 시작하지 못했습니다.'); }
    else { toast(r && r.done ? ('즉시 백업 완료 (' + (r.n || 0) + '건 이동 · 삭제 ' + (r.deleted || 0) + '건)') : '즉시 백업을 시작했습니다. 진행 상황과 남은 시간을 표시합니다.'); }
    refreshSetBackup();
  } catch (e) {
    toast('즉시 백업 오류: ' + (e && e.message ? e.message : e));
  } finally {
    if (b) { b.disabled = false; b.textContent = '즉시 백업'; }
  }
}
function renderSet() {
  const r = S.set;
  if (!r) return topbar('업무지원 ›', '환경설정') + '<div class="wrap" style="text-align:center;padding:var(--sp-8)"><span class="spin" style="color:var(--blue)"></span></div>';
  const secs = [1, 1.5, 2, 2.6, 3, 4, 5];
  const kwHtml = window.WS_API ? '<h3 class="sth" style="margin-top:var(--sp-2)">장비 전력 · 단가</h3><div class="card strow"><span class="fname"><b>공조기·에어커튼 kW · 전기 단가</b><small>가동시간 리포트의 전력량(kWh)·예상 요금에 씀 · 빈 칸은 환산에서 뺌</small></span><button class="btn sm pri" id="btnSetKw" onclick="openKw()">고치기</button></div>' : '';
  const offHtml = window.WS_OFFLINE ? '<h3 class="sth" style="margin-top:var(--sp-2)">저장 대기</h3><div class="card strow"><span class="fname"><b>전송 안 된 입력 ' + WS_OFFLINE.count() + '건</b><small>신호가 없을 때 이 기기에 쌓인 입력</small></span><button class="btn sm" id="btnSetOffline" onclick="WS_OFFLINE.open()">목록 보기</button></div>' : '';
  const bioHtml = (typeof isMobileBioCapable === 'function' && isMobileBioCapable() && S.user)
    ? '<h3 class="sth" style="margin-top:var(--sp-2)">지문 로그인</h3><div class="card strow"><span class="fname"><b>' + (bioHasLocal(S.user.staff_id) ? '이 휴대폰에 등록됨' : '미등록') + '</b><small>모바일에서만 사용 · PC는 PIN 입력만 지원</small></span>' +
      (bioHasLocal(S.user.staff_id) ? '<button class="btn sm warn" id="btnSetBioRemove" onclick="bioRemoveNow()">지문 해제</button>' : '<button class="btn sm pri" id="btnSetBioReg" onclick="bioRegisterNow()">지문 등록</button>') + '</div>'
    : '';
  if (r.basicOnly) {
    return topbar('업무지원 ›', '환경설정') + '<div class="wrap list">' + kwHtml + offHtml + bioHtml + '</div>';
  }
  const staffHtml = '<div style="display:flex;align-items:center;margin-top:var(--sp-2)"><h3 class="sth" style="flex:1">직원 ' + r.staff.length + '명</h3><button class="btn sm pri" onclick="staffDlg()">+ 직원 추가</button></div>' +
    '<div class="card">' + r.staff.map(x => '<div class="strow"><span class="fname"><b>' + h(x.name) + '</b><small>' + h(x.part) + ' · ' + h(x.role) + ' · ' + h(x.staff_id) + '</small></span>' +
      '<button class="btn sm" onclick="staffDlg(\'' + x.staff_id + '\')">편집</button><button class="btn sm" onclick="staffPinDlg(\'' + x.staff_id + '\')">PIN 변경</button>' +
      (x.staff_id === S.user.staff_id ? '' : '<button class="btn sm warn" onclick="staffDel(\'' + x.staff_id + '\')">삭제</button>') + '</div>').join('') + '</div>';
  if (r.staffOnly) {
    return topbar('업무지원 ›', '환경설정') + '<div class="wrap list">' + kwHtml + staffHtml + offHtml + bioHtml + '</div>';
  }
  return topbar('업무지원 ›', '환경설정') + '<div class="wrap list">' +
    '<h3 class="sth">알림 표시 시간</h3><div class="card" style="padding:var(--sp-3) var(--sp-4)"><small style="color:var(--muted)">저장·동기화가 끝나면 아래에 뜨는 알림이 보이는 시간입니다. 알림이 여러 개면 0.5초 쉬고 다음 알림을 보여 줍니다.</small>' +
    '<div class="seg setseg" role="group" aria-label="알림 표시 시간" style="margin-top:var(--sp-2)">' + secs.map(v => '<button type="button" class="' + (Number(r.toastSec) === v ? 'on' : '') + '" aria-pressed="' + (Number(r.toastSec) === v) + '" onclick="setToastSec(' + v + ')">' + v + '초</button>').join('') + '</div></div>' +
    kwHtml +
    (window.WS_API ? '<h3 class="sth" style="margin-top:var(--sp-2)">TBM 위험성 목록</h3><div class="card strow"><span class="fname"><b>위험성 목록' + (r.riskN != null ? ' ' + r.riskN + '줄' : '') + '</b><small>TBM 작업 내용의 낱말로 위험요인·개선조치를 고르는 표</small></span><button class="btn sm pri" onclick="openRisk()">고치기</button></div>' : '') +
    '<h3 class="sth" style="margin-top:var(--sp-2)">노출현황</h3><div class="card">' + menuSetHtml() +
    '</div><small style="color:var(--muted);line-height:1.6">메뉴 이름을 누르면 하위 메뉴가 펼쳐집니다. 꺼짐으로 설정된 메뉴는 <b>소장을 포함한 모든 인원</b>의 메인 화면과 하위 목록에서 보이지 않으며, 윗 메뉴를 끄면 하위 메뉴도 모두 숨겨집니다.</small>' +
    staffHtml +
    offHtml + bioHtml +
    ((window.WS_API && isBoss()) ? (() => {
      const pr = r.progress, running = !!(pr && pr.running);
      const tgt = (pr && pr.targetBytes) || 314572800;
      const pct = running
        ? ((pr.bytesBefore > tgt && pr.bytesNow >= 0)
            ? Math.min(100, Math.max(0, Math.round(((pr.bytesBefore - pr.bytesNow) / (pr.bytesBefore - tgt)) * 100)))
            : (pr.totalCount > 0 ? Math.min(100, Math.round((pr.doneCount / pr.totalCount) * 100)) : 0))
        : 0;
      const etaTxt = running ? (pr.etaSec != null ? fmtEta(pr.etaSec) : '예상 남은 시간 계산 중…') : '';
      const drivePath = (pr && pr.drivePath) || '내 드라이브 › 시설팀 통합업무 › 20_업무지원';
      const nowGb = running && pr.bytesNow ? (Number(pr.bytesNow) / 1073741824).toFixed(2) + ' GB → 목표 300MB' : (pr ? pr.doneCount + ' / ' + (pr.totalCount || '?') + '건' : '');
      const progBox = running
        ? '<div id="backupProgressBox" style="padding:var(--sp-3) var(--sp-4);border-top:1px solid var(--line)">' +
          '<div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:4px;font-size:var(--size-s);font-weight:600"><span>백업 진행 중 · ' + h(nowGb) + ' (' + pct + '%)</span><span style="color:var(--blue)">' + h(etaTxt) + '</span></div>' +
          '<div style="height:6px;background:var(--tint);border-radius:var(--radius);margin:6px 0;overflow:hidden"><div style="height:100%;background:var(--blue);width:' + pct + '%"></div></div>' +
          '<small style="color:var(--muted)">' + (pr.currentDate ? '처리 중: ' + h(pr.currentDate) + ' · ' : '') + '처리 ' + (pr.doneCount || 0) + '건 · Supabase 삭제: ' + (pr.deletedCount || 0) + '건</small>' +
          (pr.lastError ? '<div style="font-size:var(--size-s);color:var(--red);margin-top:4px">오류: ' + h(pr.lastError) + '</div>' : '') +
          '</div>'
        : '';
      return '<h3 class="sth" style="margin-top:var(--sp-2)">저장소 백업</h3><div class="card" id="setBackupCard"><div class="strow"><span class="fname"><b>Supabase 저장소' +
        (r.summary ? ' · ' + ((Number(r.summary.storageBytes) || 0) / 1073741824).toFixed(2) + ' / 1.00 GB' : '') +
        '</b><small>80% 초과 시 최근 300MB만 남기고 오래된 순 자동 백업·삭제<br>백업 폴더: ' + h(drivePath) +
        (r.summary && r.summary.lastBackupAt ? '<br>마지막 백업: ' + h(r.summary.lastBackupAt) : '') + '</small></span>' +
        '<button class="btn sm ' + (running ? 'warn' : 'pri') + '" id="' + (running ? 'btnSetBackupStop' : 'btnSetBackupNow') + '" onclick="' + (running ? 'stopManualBackup()' : 'runManualBackup()') + '">' + (running ? '백업 중단' : '즉시 백업') + '</button></div>' + progBox + '</div>';
    })() : '') +
    '</div>';
}
/* ── TBM 위험성 목록 편집 (Supabase 이관 3-6, 시안 docs/시안/WS-Supabase_위험성목록) — 목록 전체를 한 번에 저장 ── */
async function openRisk() {
  S.rk = null; go('risk');
  const r = await call('riskGet'); if (!r.ok) { toast(r.error); return back(); }
  S.rk = { rows: r.rows, open: -1, dirty: false, busy: false }; if (S.view === 'risk') render();
}
function renderRisk() {
  const k = S.rk, lv = (p, s) => { const v = p * s; return '<b class="tblv ' + (v >= 6 ? 'hi' : v >= 3 ? 'mid' : 'lo') + '">' + (v >= 6 ? '상' : v >= 3 ? '중' : '하') + ' · ' + v + '</b>'; };
  if (!k) return topbar('환경설정 ›', 'TBM 위험성 목록') + '<div class="wrap" style="text-align:center;padding:var(--sp-8)"><span class="spin" style="color:var(--blue)"></span></div>';
  const card = (r, i) => {
    const ed = k.open === i, seg = c => '<div class="seg tbseg" role="group" aria-label="' + (c === 'p' ? '가능성' : '중대성') + '">' + [1, 2, 3].map(n => '<button type="button" class="' + (r[c] === n ? 'on' : '') + '" aria-pressed="' + (r[c] === n) + '" onclick="rkSet(' + i + ',\'' + c + '\',' + n + ')">' + n + '</button>').join('') + '</div>';
    return '<div class="card tbw"><div class="tbh"><span class="nwno">' + (i + 1) + '</span><span class="fname"><b>' + h(r.risk || '(위험요인 없음)') + '</b><small>' + h(r.words) + '</small></span>' +
      '<button class="btn sm" aria-label="위로" onclick="rkMove(' + i + ',-1)"' + (i ? '' : ' disabled') + '>↑</button><button class="btn sm" aria-label="아래로" onclick="rkMove(' + i + ',1)"' + (i < k.rows.length - 1 ? '' : ' disabled') + '>↓</button>' +
      '<button class="btn sm" onclick="rkOpen(' + i + ')">' + (ed ? '닫기' : '고치기') + '</button></div>' +
      (ed ? '<div class="tbedit">' +
        '<label class="tbf"><span>낱말 <em>쉼표로 · 작업 내용에 이 낱말이 있으면 이 줄을 고름</em></span><input class="inp" maxlength="200" value="' + h(r.words) + '" oninput="rkIn(' + i + ',\'words\',this)"></label>' +
        '<label class="tbf"><span>위험요인</span><input class="inp" maxlength="100" value="' + h(r.risk) + '" oninput="rkIn(' + i + ',\'risk\',this)"></label>' +
        '<label class="tbf"><span>재해형태</span><input class="inp" maxlength="30" value="' + h(r.kind) + '" oninput="rkIn(' + i + ',\'kind\',this)"></label>' +
        '<div class="tbf"><span>위험성 <em>가능성 × 중대성</em></span><div class="tbrisk"><small>가능성</small>' + seg('p') + '<small>중대성</small>' + seg('s') + lv(r.p, r.s) + '</div></div>' +
        '<div class="tbf"><span>개선조치 <em>4개까지 · ✓ = TBM에서 미리 체크</em></span><div class="tbfx">' +
          [0, 1, 2, 3].map(j => { const f = r.fixes[j] || { t: '', on: false }; return '<div class="tbown" style="align-items:center"><label style="display:flex;align-items:center;gap:var(--sp-1);white-space:nowrap"><input type="checkbox" aria-label="미리 체크"' + (f.on ? ' checked' : '') + ' onchange="rkFix(' + i + ',' + j + ',\'on\',this)">✓</label><input class="inp" maxlength="100" placeholder="개선조치 ' + (j + 1) + '" value="' + h(f.t) + '" oninput="rkFix(' + i + ',' + j + ',\'t\',this)"></div>'; }).join('') +
        '</div></div><button class="btn warn" onclick="rkDel(' + i + ')">이 줄 지우기</button></div>'
       : '<div class="tbf"><span>위험성</span><div class="tbrisk">' + h(r.kind) + ' ' + lv(r.p, r.s) + '</div></div>' +
         '<div class="tbf"><span>개선조치</span><small style="color:var(--sub)">' + r.fixes.filter(f => f.t).map(f => (f.on ? '✓ ' : '') + h(f.t)).join(' · ') + '</small></div>') + '</div>';
  };
  return topbar('환경설정 ›', 'TBM 위험성 목록') + '<div class="wrap list"><div class="banner b-gray" style="line-height:1.6">맨 위 「(기본)」 줄은 낱말이 맞는 줄이 없을 때 씁니다. 순서는 ↑↓ 로 바꿉니다 (위에 있는 줄을 먼저 찾음).</div>' +
    k.rows.map(card).join('') +
    '<div class="nwbar"><span id="rkSt">' + (k.dirty ? '고친 내용 있음' : '저장됨') + '</span><button class="btn" onclick="rkAdd()"' + (k.rows.length >= 200 ? ' disabled' : '') + '>+ 줄 추가</button>' +
    '<button class="btn pri" onclick="rkSave()"' + (k.busy ? ' disabled' : '') + '>' + (k.busy ? '<span class="spin"></span>' : '저장') + '</button></div></div>';
}
function rkDirty() { S.rk.dirty = true; const e = $('rkSt'); if (e) e.textContent = '고친 내용 있음'; }
function rkIn(i, c, el) { S.rk.rows[i][c] = el.value; rkDirty(); }
function rkSet(i, c, n) { S.rk.rows[i][c] = n; rkDirty(); render(); }
function rkFix(i, j, c, el) { const f = S.rk.rows[i].fixes; while (f.length <= j) f.push({ t: '', on: false }); f[j][c] = c === 'on' ? el.checked : el.value; rkDirty(); }
function rkOpen(i) { S.rk.open = S.rk.open === i ? -1 : i; render(); }
function rkMove(i, d) { const L = S.rk.rows, j = i + d; if (j < 0 || j >= L.length) return; [L[i], L[j]] = [L[j], L[i]]; if (S.rk.open === i) S.rk.open = j; else if (S.rk.open === j) S.rk.open = i; rkDirty(); render(); }
function rkDel(i) { if (!confirm('「' + (S.rk.rows[i].risk || (i + 1) + '번') + '」 줄을 지울까요? (저장해야 반영)')) return; S.rk.rows.splice(i, 1); S.rk.open = -1; rkDirty(); render(); }
function rkAdd() { S.rk.rows.push({ words: '', risk: '', kind: '', p: 1, s: 1, fixes: [] }); S.rk.open = S.rk.rows.length - 1; rkDirty(); render(); window.scrollTo(0, document.body.scrollHeight); }
async function rkSave() {
  const k = S.rk; k.busy = true; render();
  try {
    const r = await call('riskSave', k.rows);
    if (!r.ok) return toast(r.error);
    k.rows = r.rows; k.dirty = false; k.open = -1; if (S.set) S.set.riskN = r.rows.length; toast('위험성 목록 ' + r.rows.length + '줄 저장');
  } finally { k.busy = false; if (S.rk === k) render(); }
}
