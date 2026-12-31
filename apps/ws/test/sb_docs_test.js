// Supabase 이관 3-2~3-5 화면 시험: 명일 작업 · TBM · 종합업무일지 · 출근현황 · 소화기(QR 점검 check-sb.html 포함) · 전열필증(eh-sb.html 포함) · 공사장 점검 · 환경설정가 Supabase 통로(ws-api.js)로 저장되는지 (fm/ws/app.html)
// 진짜 Supabase 대신 가짜(FAKE)를 씀 — 화면 → 통로 → DB 함수에 넘기는 값만 봄. DB 함수 자체 시험은 sql_test.js
// 먼저: python tools/build_fm.py   그다음: node test/sb_docs_test.js
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
let fail = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fail++; };
const FM = path.join(__dirname, '..', '..', '..', 'fm');
const PORT = Number(process.env.TEST_PORT) || 8132;
const TK = 'S001.' + (Date.now() + 3600e3) + '.abc';   // 화면이 보는 표 모양 (staff_id.만료ms.무작위)
const kst = () => new Date(Date.now() + 3 * 3600e3);   // 근무일 = 한국 시각 − 6시간
const D = kst().toISOString().slice(0, 10), T = new Date(Date.parse(D) + 864e5).toISOString().slice(0, 10);
const ver = () => new Date(Date.now() + 9 * 3600e3).toISOString().replace('T', ' ').replace('Z', '000');

/* 가짜 DB 함수 — 03_docs.sql 과 같은 답 모양 (간단히) */
const ME = { staff_id: 'S001', name: '홍길동', part: '전방파트', role: '소장' };
const NW = {}, TBM = {}, LOG = {}, CALLS = [], UPLOADS = [];
const KEYS = ['영업시간', '전기', '실온수', '시수', '중수', '식당시수', '식당온수', '식당가스', '식당분전반', '식기세척분전반', '매점분전반', '급탕', '환탕', '급탕탱크'];
const zero = () => Object.fromEntries(KEYS.map(k => [k, 0]));
const nwData = d => Object.assign({ date: d, ver: '', by: '', rows: [] }, NW[d]);
const logData = d => {
  const c = LOG[d];
  return { ok: true, day: d, prevDay: (Number(d.slice(0, 4)) - 1) + d.slice(4), workDay: D, cur: c ? c.cur : null, prev: null,
    vals: { c: {}, p: {}, y: {} }, month: { c: zero(), p: zero() }, year: { c: zero(), p: zero() },
    ver: c ? c.ver : '', by: c ? ME.name : '', pdf: c && c.pdf || null, night: c && c.night || '', tbm: JSON.parse(JSON.stringify(WK)),
    signs: { front: null, mech: null, vice: { name: '홍길동', img: SIGN_IMG }, boss: { name: '홍길동', img: SIGN_IMG } } };
};
const AT = {}, WK = { 전기방재: ['1층 등 교체'], 기계건축: [] };   // 서버가 주는 그날 주간작업
const AHU = {}, AHU_UNITS = [{ no: '7F-39', room: '공조실-4', place: '6층 더페어링,와인 라콘차' }, { no: '6F-36', room: '공조실-1', place: '6층 뮤지엄' }, { no: 'B3F-HVU1', room: '공조실-1', place: 'B3층 직원식당 주방 (외조기)' }];
var SIGN_IMG = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 120 60'%3E%3Cpath d='M8 40 C20 10 30 50 42 25 S60 45 70 20 S95 50 112 18' fill='none' stroke='%23123' stroke-width='4'/%3E%3C/svg%3E";
let WX_NONE = false, WX_AHU = '';
const ahuData = d => ({ ok: true, day: d, workDay: D, units: AHU_UNITS, rec: AHU[d] || null, wx: WX_NONE ? null : { weather: '맑음', tmin: 4, tmax: 13.5, humidity: 45 }, signs: { boss: { name: '홍길동', img: SIGN_IMG }, part: null } });
const attData = d => ({ ok: true, date: d, today: D, months: [D.slice(0, 7)], ju: Array(30).fill(1), upBy: ME.name, upAt: D + ' 08:00:00', canFix: true, canBoss: true, canHol: true,
  people: [{ sec: '전기', role: '소장', name: ME.name, v: '', raw: '', fix: null, hol: '' },
    { sec: '기계', role: '기사', name: '김철수', v: AT.fix ? AT.fix.v : '', raw: '', fix: AT.fix ? { by: ME.name, at: D + ' 09:00:00' } : null, hol: AT.hol || '' }] });
const FE = [], CHK = { exists: false };
const EH_F = ['B3', 'B2', 'B1', '1F', '2F', '3F', '4F', '5F', '6F', '팝업'];
const ehData = () => ({ ok: true, floor: '1F', floors: EH_F.map(f => ({ code: f, stores: f === '1F' ? 1 : 0, items: f === '1F' ? 1 : 0 })),
  stores: [{ id: 'WS-ES-1', no: 1, name: '카페', items: [{ id: 'WS-EH-1', no: '1F-1-1', name: '오븐', w: '3000', maker: 'S', m1: '갑', m2: '을', date: '2026-01-02', printed: '', token: 'abcdefghjkmp' }] }],
  names: [['1F', '카페', 'WS-ES-1']], empty: false, execUrl: '', dpi: 203 });
const STAFF = [{ staff_id: 'S001', name: '홍길동', part: '전방파트', role: '소장' }, { staff_id: 'S002', name: '김철수', part: '기건파트', role: '직원' }];
const RISK = [{ words: '(기본)', risk: '손 다침', kind: '베임', p: 1, s: 2, fixes: [{ t: '보호장갑', on: true }] },
  { words: '분전반, 배선', risk: '감전', kind: '감전', p: 2, s: 3, fixes: [{ t: '전원 차단', on: true }] }];
const RW = [], WD = [], WN = [], WR = [], HJ = [], MT = {}; let WF = 0;
const CSITE = { id: 'WS-CS-1', name: '5F 리모와', work: '인테리어', co: 'A사' }, CS = {};
const feData = () => ({ ok: true, items: FE, execUrl: '', label: { w: 50, h: 50, dpi: 203 } });
const RPC = {
  ws_bootstrap: () => ({ ok: true, user: ME, toastSec: 1, needSign: false, docs: { day: D, signs: 1 }, fire: { counts: { ok: 0, bad: 0, wait: 0, miss: 0, total: 0 }, window: { start: 1, end: 5 }, day: 14, ym: D.slice(0, 7) } }),
  ws_next_work_get: a => {
    const dt = a.p_date || T;
    const dates = Object.keys(NW).filter(k => NW[k] && NW[k].rows && NW[k].rows.length).sort().reverse();
    const prevDate = dates.filter(k => k < dt)[0] || '';
    return Object.assign({ ok: true, defaultDate: T, workDay: D, prevDate, dates }, nwData(dt));
  },
  ws_next_work_save: a => {
    const cur = nwData(a.p_date);
    if (a.p_ver !== cur.ver) return Object.assign({ ok: false, conflict: true, error: cur.by + '님이 먼저 고쳤어요. 새 내용을 불러왔습니다.' }, cur);
    NW[a.p_date] = { ver: ver(), by: ME.name, rows: a.p_rows };
    return Object.assign({ ok: true }, nwData(a.p_date));
  },
  ws_tbm_get: () => {
    const t = TBM[D];
    return { ok: true, day: D, today: D, signs: [{ no: 1, id: 'SG1', name: ME.name, part: ME.part, role: '소장', at: '08:01', img: '/public/sign/x.png' }], manager: { name: ME.name, img: '' },
      risks: [{ words: ['(기본)'], risk: '공구 손 다침', kind: '베임', p: 1, s: 1, fixes: [{ t: '보호장갑 착용', on: true }] }],
      works: t ? t.works : nwData(D).rows.map(r => Object.assign({ n: '' }, r)), checks: t ? t.checks : null, saved: !!t, by: t ? ME.name : '', at: t ? t.at : '',
      photos: { meet: t && t.meet || '', chant: '' }, pdf: t && t.pdf || null };
  },
  ws_tbm_save: a => {
    const t = TBM[D] = Object.assign(TBM[D] || {}, { works: a.p_d.works, checks: a.p_d.checks, at: ver() });
    if (a.p_files.meet) t.meet = a.p_files.meet.url;
    return { ok: true, at: t.at };
  },
  ws_tbm_save_pdf: a => {
    if (a.p_d) RPC.ws_tbm_save({ p_d: a.p_d, p_files: a.p_files });
    const t = TBM[D]; if (!t) return { ok: false, error: '먼저 [저장]을 눌러 주세요' };
    t.pdf = { id: 'f1', at: ver(), signs: a.p_sign_ids.length, url: a.p_files.pdf.url, shared: true };
    return { ok: true, warn: '', pdf: t.pdf };
  },
  // 공조기 환기온도 (12_ahu.sql) — 고친 칸만 합침
  ws_ahu_get: a => ahuData(a.p_day || D),
  ws_ahu_save: a => {
    const r = AHU[a.p_day] = AHU[a.p_day] || { temps: {}, authors: [] };
    Object.entries(a.p_c).forEach(([k, v]) => { if (k !== 'temps') r[k] = v === '' ? null : Number(v); });
    Object.entries(a.p_c.temps || {}).forEach(([u, o]) => { r.temps[u] = Object.assign(r.temps[u] || {}, ...Object.entries(o).map(([t, v]) => ({ [t]: v === '' ? null : Number(v) }))); });
    if (r.authors.indexOf(ME.name) === -1) r.authors.push(ME.name);
    r.ver = ver(); r.by = ME.name;
    return ahuData(a.p_day);
  },
  ws_ahu_save_pdf: a => { if (!AHU[a.p_day]) return { ok: false, error: '먼저 [저장]을 눌러 주세요' }; AHU[a.p_day].pdf = { url: a.p_file.url, at: ver() }; return ahuData(a.p_day); },
  ws_log_get: a => logData(a.p_day || D),
  ws_log_save: a => {
    const d = a.p_day, c = LOG[d];
    if (a.p_ver !== (c ? c.ver : '')) return Object.assign(logData(d), { ok: false, conflict: true, error: '홍길동님이 먼저 고쳤어요. 새 내용을 불러왔습니다.' });
    LOG[d] = { ver: ver(), cur: Object.assign({}, a.p_d), night: a.p_files.night ? a.p_files.night.url : a.p_d.night === '-' ? '' : c && c.night, pdf: c && c.pdf };
    return logData(d);
  },
  ws_att_get: a => attData(a.p_date || D),
  ws_att_fix: a => { AT.fix = { name: a.p_name, v: a.p_value }; return attData(a.p_date); },
  ws_att_holiday: a => { AT.hol = a.p_days.join(','); return attData(a.p_date || D); },
  ws_att_put: a => ({ ok: true, count: a.p_rows.length }),
  ws_fe_list: () => feData(),
  ws_fe_add: a => { FE.push({ id: 'WS-FE-1', floor: a.p_d.floor, store: a.p_d.store, no: 1, name: a.p_d.store + '-소화기1', token: 'abcdefghjkmn', created: '' }); return Object.assign(feData(), { added: [a.p_d.store + '-소화기1'] }); },
  ws_label_save: a => ({ ok: true, label: { w: a.p_w, h: a.p_h, dpi: 203 } }),
  ws_fe_status: a => ({ ok: true, ym: D.slice(0, 7), curYm: D.slice(0, 7), day: 14, window: { start: 1, end: 5 }, isCurrent: true, months: [D.slice(0, 7)],
    items: [{ id: 'WS-FE-1', floor: '1F', store: '카페', name: '카페-소화기1', no: 1, state: 'ok', checkId: 'WS-FC-1', at: D + ' 10:00:00', late: true }], counts: { ok: 1, bad: 0, wait: 0, miss: 0, total: 1 } }),
  ws_fe_detail: () => ({ ok: true, name: '카페-소화기1', floor: '1F', ym: D.slice(0, 7), state: '이상없음', at: D + ' 10:00:00', late: true,
    photo: '/storage/v1/object/public/ws-files/fire/abcdefghjkmn/p.jpg', signA: '/storage/v1/object/public/ws-files/fire/abcdefghjkmn/m.png', signB: '' }),
  ws_check_init: () => ({ ok: true, fe: { name: '카페-소화기1', floor: '1F', store: '카페' }, ym: D.slice(0, 7), monthLabel: '이번 달', window: { start: 1, end: 5 }, day: 14, late: true, early: false, exists: CHK.exists, photo: { w: 640, q: 0.6 } }),
  ws_check_past: () => ({ ok: true, rows: [{ ym: D.slice(0, 7), state: 'ok', day: '12-03', late: false, text: '외관.압력 이상없음' }] }),
  ws_check_submit: a => { CHK.exists = true; return { ok: true, state: a.p_d.state, late: true, checkId: 'WS-FC-1', name: '카페-소화기1', at: D + ' 10:00:00' }; },
  /* 3-5 전열필증 · 공사장 점검 */
  ws_eh_list: () => ehData(),
  ws_eh_save: a => Object.assign(ehData(), { saved: '1F-1-2' }),
  ws_eh_import: () => ehData(),
  ws_eh_view: a => a.p_qr === 'abcdefghjkmp' ? { ok: true, item: { id: 'WS-EH-1', no: '1F-1-1', name: '오븐', w: '3000', maker: 'S', m1: '갑', m2: '을', date: '2026-01-02', floor: '1F', store: '카페' } }
    : { ok: false, error: '삭제된 필증입니다. 시설팀에 알려 주세요.', no: '1F-1-9' },
  ws_cs_home: () => ({ ok: true, day: D, admin: true, items: [{ t: '정리정돈·통로', d: '통로 확보', use: true }], sites: [CSITE], today: CS.check ? [CS.check] : [], past: [] }),
  ws_cs_get: a => ({ ok: true, date: D, round: a.p_round || 1, site: CSITE, items: CS.items || [{ t: '정리정돈·통로', d: '통로 확보', st: '', memo: '', photos: [] }],
    check: CS.check || null, rounds: CS.check ? [CS.check] : [] }),
  ws_cs_save: a => {
    let n = 0;
    CS.items = a.p_list.map(x => Object.assign({}, x, { photos: x.photos.map(ph => ({ id: ph.id || 'P' + (++n), at: ph.at, src: ph.file ? ph.file.url : '' })) }));
    CS.check = Object.assign(CS.check || { id: 'WS-CK-1', date: D, site: CSITE.id, round: 1, name: CSITE.name, work: '', co: '', by: ME.name, at: D + ' 14:00:00', pdf: null }, { ok: 1, bad: 0, na: 0, saved: ver(), stale: false });
    return { ok: true, items: CS.items.map(x => x.photos.map(ph => ph.id)), check: CS.check, rounds: [CS.check] };
  },
  ws_cs_save_pdf: a => { CS.check.pdf = { url: a.p_file.url, at: ver() }; return { ok: true, check: CS.check, rounds: [CS.check], warn: '' }; },
  /* 위험작업신청서 */
  ws_rw_list: () => ({ ok: true, admin: true, floors: ['B3', 'B2', 'B1', '1F', '2F', '3F', '4F', '5F', '6F', '10F', '외곽'], list: RW.map(r => r.item) }),
  ws_rw_add: a => {
    const x = RW.find(r => r.cid === a.p_cid);
    if (x) return { ok: true, dup: true, item: x.item };
    const item = { id: 'WS-RK-' + (RW.length + 1), day: a.p_day || D, co: a.p_co, floor: a.p_floor, by: ME.name, at: '11/24 09:1' + RW.length, src: a.p_file.url };
    RW.push({ cid: a.p_cid, item }); return { ok: true, item };
  },
  ws_rw_update: a => {
    const r = RW.find(x => x.item.id === a.p_id); if (!r) return { ok: false, error: '없음' };
    r.item = Object.assign({}, r.item, { day: a.p_day || r.item.day, co: a.p_co || '', floor: a.p_floor || '' });
    return { ok: true, item: r.item };
  },
  ws_rw_delete: a => { const i = RW.findIndex(r => r.item.id === a.p_id); RW.splice(i, 1); return { ok: true }; },
  ws_dw_list: () => ({ ok: true, floors: [], list: WD.slice() }),
  ws_dw_save: a => {
    const d = a.p_d, pic = (l, old) => (l || []).map(x => x.file ? { id: 'F' + (++WF), src: x.file.url } : (old || []).find(y => y.id === x.id)).filter(Boolean);
    const old = WD.find(x => x.id === d.id), item = { id: d.id || 'WS-WD-' + (WD.length + 1), day: d.day, parts: d.parts, workers: d.workers, floor: d.floor, content: d.content, mats: d.mats.filter(m => m.n), note: d.note,
      before: pic(d.before, old && old.before), after: pic(d.after, old && old.after), by: ME.name, at: '11/24 10:00' };
    if (old) WD[WD.indexOf(old)] = item; else WD.push(item); return { ok: true, item };
  },
  ws_dw_delete: a => { WD.splice(WD.findIndex(x => x.id === a.p_id), 1); return { ok: true }; },
  ws_dn_list: () => ({ ok: true, floors: [], list: WN.slice() }),
  ws_dn_save: a => {
    const d = a.p_d, pic = (l, old) => (l || []).map(x => x.file ? { id: 'F' + (++WF), src: x.file.url } : (old || []).find(y => y.id === x.id)).filter(Boolean);
    const old = WN.find(x => x.id === d.id), item = { id: d.id || 'WS-WN-' + (WN.length + 1), day: d.day, co: d.co, floor: d.floor, content: d.content, note: d.note,
      photos: pic(d.photos, old && old.photos), fire: pic(d.fire, old && old.fire), pledge: pic(d.pledge, old && old.pledge), rest: (d.rest || []).map(x => ({ name: x.name, pics: pic(x.pics, old && [].concat(...(old.rest || []).map(y => y.pics))) })), by: ME.name, at: '11/24 10:00' };
    if (old) WN[WN.indexOf(old)] = item; else WN.push(item); return { ok: true, item };
  },
  ws_dn_delete: a => { WN.splice(WN.findIndex(x => x.id === a.p_id), 1); return { ok: true }; },
  ws_dr_list: () => ({ ok: true, list: WR.slice() }),
  ws_dr_save: a => {
    const d = a.p_d, old = WR.find(x => x.id === d.id), item = { id: d.id || 'WS-WR-' + (WR.length + 1), day: d.day, note: d.note,
      pics: d.pics.map(x => x.file ? { id: 'F' + (++WF), src: x.file.url } : old.pics.find(y => y.id === x.id)).filter(Boolean), cold: (d.cold || []).map(x => x.file ? { id: 'F' + (++WF), src: x.file.url } : old.cold.find(y => y.id === x.id)).filter(Boolean), by: ME.name, at: '11/28 22:00' };
    if (old) WR[WR.indexOf(old)] = item; else WR.push(item); return { ok: true, item };
  },
  ws_dr_delete: a => { WR.splice(WR.findIndex(x => x.id === a.p_id), 1); return { ok: true }; },
  ws_hj_list: a => ({ ok: true, list: HJ.filter(x => (!a.p_q || JSON.stringify(x).indexOf(a.p_q) !== -1) && (!a.p_to || x.day === a.p_to)) }),
  ws_hj_save: a => {
    const d = a.p_d, one = (x, old) => x && x.file ? { id: 'F' + (++WF), src: x.file.url } : x && x.id && old && old.id === x.id ? old : null, old = HJ.find(x => x.id === d.id);
    const item = { id: d.id || 'WS-HJ-' + (HJ.length + 1), day: d.day, due: new Date(Date.parse(d.day) + 10 * 864e5).toISOString().slice(0, 10), items: d.items.map((x, i) => ({ k: x.k, n: x.n, t: x.t, photo: one(x.photo, old && old.items.find(y => y.k === x.k) && old.items.find(y => y.k === x.k).photo) })),
      signSite: one(d.signSite, old && old.signSite), signFm: one(d.signFm, old && old.signFm), by: ME.name, at: '11/25 10:00' };
    if (old) HJ[HJ.indexOf(old)] = item; else HJ.push(item); return { ok: true, item };
  },
  ws_mt_get: a => ({ ok: true, ym: a.p_ym, saved: !!MT[a.p_kind + a.p_ym], stores: JSON.parse(JSON.stringify(MT[a.p_kind + a.p_ym] || [])) }),
  ws_mt_save: a => {
    const d = a.p_d, f = p => p && p.file ? { id: 'f' + p.file.path, src: p.file.url } : p;
    let cur = JSON.parse(JSON.stringify(MT[d.kind + d.ym] || []));
    if (Array.isArray(d.removed) && d.removed.length) cur = cur.filter(s => !d.removed.includes(s.k));
    (d.stores || []).forEach(s => {
      const one = Object.assign({}, s, { sign: f(s.sign), meters: s.meters.map(m => Object.assign({}, m, { photo: f(m.photo) })) });
      const idx = cur.findIndex(x => x.k === s.k);
      if (idx >= 0) cur[idx] = one; else cur.push(one);
    });
    if (Array.isArray(d.order)) {
      const pos = Object.fromEntries(d.order.map((k, i) => [k, i]));
      cur.sort((x, y) => (pos[x.k] ?? 999999) - (pos[y.k] ?? 999999));
    }
    MT[d.kind + d.ym] = cur;
    return RPC.ws_mt_get({ p_kind: d.kind, p_ym: d.ym });
  },
  ws_hj_delete: a => { HJ.splice(HJ.findIndex(x => x.id === a.p_id), 1); return { ok: true }; },
  /* 3-6 환경설정 */
  ws_admin_staff: () => ({ ok: true, toastSec: 2.6, staff: STAFF }),
  ws_risk_get: () => ({ ok: true, rows: RISK }),
  ws_risk_save: a => { RISK.splice(0, RISK.length, ...a.p_rows.filter(r => r.risk)); return { ok: true, rows: RISK }; },
  ws_admin_set_toast: a => ({ ok: true, toastSec: a.p_sec }),
  ws_admin_staff_save: a => { STAFF.push({ staff_id: 'S004', name: a.p_d.name, part: a.p_d.part, role: a.p_d.role }); return { ok: true, staff: STAFF }; },
  ws_admin_staff_pin: a => ({ ok: true, staff_id: a.p_staff_id, name: '김철수' }),
  ws_admin_staff_remove: a => { STAFF.splice(STAFF.findIndex(x => x.staff_id === a.p_staff_id), 1); return { ok: true, staff: STAFF }; },
  ws_log_save_pdf: a => {
    if (a.p_d) { const s = RPC.ws_log_save(a); if (!s.ok) return s; }
    LOG[a.p_day].pdf = { id: 'f2', at: ver(), url: a.p_files.pdf.url };
    return Object.assign(logData(a.p_day), { warn: '' });
  }
};
const FAKE = `window.supabase = { createClient() {
  const post = (u, b) => fetch(u, { method: 'POST', body: JSON.stringify(b) }).then(r => r.json());
  return {
    auth: { async getSession() { return { data: { session: { user: { email: 'team@avenuel-fm.app' } } } }; }, async signOut() { return {}; } },
    async rpc(fn, args) { const r = await post('/rpc/' + fn, args); return r.err ? { data: null, error: { message: r.err } } : { data: r.data, error: null }; },
    storage: { from() { return {
      async upload(p, blob) { const r = await post('/upload', { p, type: blob.type, size: blob.size }); return r.err ? { error: { message: r.err } } : { error: null }; },
      getPublicUrl(p) { return { data: { publicUrl: location.origin + '/storage/v1/object/public/ws-files/' + p } }; } }; } }
  };
} };`;
const H2P = "window.html2pdf=function(){const o={set(){return o},from(el){window.__pdfHtml=el&&el.innerHTML||'';return o},outputPdf(){return Promise.resolve('data:application/pdf;filename=generated.pdf;base64,'+btoa('%PDF-1.4 '+'x'.repeat(300)))}};return o};";
// 앱 안 PDF 보기 시험용 pdf.js 흉내: %PDF 로 시작하는 자료면 2쪽, 아니면 읽기 실패
const PDFJS_FAKE = "window.pdfjsLib={GlobalWorkerOptions:{},getDocument(src){window.PV_SRC=src;const ok=src.data&&src.data[0]===37&&src.data[1]===80;return{promise:ok?Promise.resolve({numPages:2,getPage:async i=>({getViewport:({scale})=>({width:842*scale,height:595*scale}),render:({canvasContext})=>{canvasContext.fillRect(0,0,20,20);window.PV_DRAWN=(window.PV_DRAWN||0)+1;return{promise:Promise.resolve()}}})}):Promise.reject(new Error('Invalid PDF structure'))}}};";
let AC_ASKED = '', WX_ASKED = '', AC_N = 0, AC_DELAY = 0, AC_FAIL = false, GAS_PDF = [], UP_FAIL_ONCE = 0;
const srv = http.createServer((req, res) => {
  let body = ''; req.on('data', d => body += d); req.on('end', () => {
    const u = new URL(req.url, 'http://x');
    const j = o => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o)); };
    if (u.pathname.startsWith('/rpc/')) {
      const fn = u.pathname.slice(5), a = JSON.parse(body || '{}');
      CALLS.push({ fn, a });
      if (a.p_token !== TK && !/^ws_(check_|eh_view)/.test(fn)) return j({ err: 'LOGIN' });   // QR 점검·필증 보기는 표 없이
      if (fn === 'ws_log_ac') {   // 공조기·에어커튼 가동시간 (19_climate.sql, 결정 194) — 늦게 와도 일지가 먼저 보이는지
        AC_N++; AC_ASKED = fn + ' ' + a.p_day + ' ' + a.p_prev;
        if (AC_FAIL) return setTimeout(() => j({ data: { ok: false, error: '일시 오류' } }), AC_DELAY);
        const k = n => ({ name: n, total: 2, entered: 1, off: 0, groups: [['1층', [3.5, null]]], c: { d: 3.5, m: 10, y: 100 }, p: { d: 2, m: 9, y: 90 } });
        return setTimeout(() => j({ data: { ok: true, day: a.p_day, ac: { hvac: k('공조기'), curtain: k('에어커튼') } } }), AC_DELAY);
      }
      try { return j({ data: RPC[fn](a) }); } catch (e) { return j({ err: e.message }); }
    }
    if (u.pathname === '/upload') { if (UP_FAIL_ONCE > 0 && --UP_FAIL_ONCE === 0) return j({ err: '네트워크 오류' }); UPLOADS.push(JSON.parse(body)); return j({}); }
    if (/^\/storage\/v1\/object\/public\/ws-files\/.+\.pdf$/.test(u.pathname)) {   // 버킷 공개 PDF (없는 것은 404)
      if (/missing/.test(u.pathname)) { res.statusCode = 404; return res.end(); }
      res.setHeader('content-type', 'application/pdf'); return res.end(Buffer.from('%PDF-1.4 bucket ' + 'x'.repeat(100)));
    }
    const f = path.join(FM, decodeURIComponent(u.pathname));
    if (!f.startsWith(FM) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.statusCode = 404; return res.end(); }
    res.setHeader('content-type', /\.html$/.test(f) ? 'text/html; charset=utf-8' : /\.js$/.test(f) ? 'application/javascript' : 'application/octet-stream');
    res.end(fs.readFileSync(f));
  });
}).listen(PORT);
const last = fn => CALLS.filter(c => c.fn === fn).pop();
// 알림 글자는 앞 화면 것이 투명하게 남아 있을 수 있어, 서버(가짜)에 그 함수가 새로 왔는지로 기다림
const called = async (fn, n0) => { for (let i = 0; i < 80; i++) { if (CALLS.filter(c => c.fn === fn).length > n0) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
const count = fn => CALLS.filter(c => c.fn === fn).length;

(async () => {
  const b = await chromium.launch();
  const c = await b.newContext({ viewport: { width: 1280, height: 900 } });
  await c.route('https://cdn.jsdelivr.net/npm/@supabase/**', r => r.fulfill({ contentType: 'application/javascript', body: FAKE }));
  await c.route('https://fonts.googleapis.com/**', r => r.fulfill({ contentType: 'text/css', body: '' }));
  await c.route('https://cdnjs.cloudflare.com/**', r => r.fulfill({ contentType: 'application/javascript', body: r.request().url().indexOf('html2pdf') !== -1 ? H2P : /pdf\.js\/[\d.]+\/pdf\.min\.js$/.test(r.request().url()) ? PDFJS_FAKE : '' }));
  await c.route('https://script.google.com/**', r => {   // 구글 웹앱 ?api=logac (날씨 채우기) · ?api=pdf
    const u = new URL(r.request().url());
    if (u.searchParams.get('api') === 'pdf') {   // 드라이브로 옮긴 PDF 대신 받기
      GAS_PDF.push(u.searchParams.get('id'));
      const good = /^DRIVE/.test(u.searchParams.get('id'));
      return r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(good ? { ok: true, name: 'a.pdf', b64: Buffer.from('%PDF-1.4 drive').toString('base64') } : { ok: false, error: '볼 수 없는 파일입니다' }) });
    }
    if (u.searchParams.get('api') === 'air') return r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ ok: true, station: '송파구', at: '13:00', pm10: { now: '31', grade: '보통', am: '보통', pm: '좋음' }, pm25: { now: '23', grade: '보통', am: '한때나쁨', pm: '좋음' }, o3: { now: '0.001', grade: '좋음', am: '보통', pm: '보통' } }) });
    if (u.searchParams.get('wx') === '1') { WX_NONE = false; WX_AHU = u.searchParams.get('day'); return r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"ok":true}' }); }   // 공조기 화면 날씨 읽기
    WX_ASKED = u.searchParams.get('api') + ' ' + u.searchParams.get('day');   // ?api=logac = 날씨 빠진 날 채우기만 (기다리지 않음)
    r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ ok: true, day: u.searchParams.get('day') }) });
  });
  await c.addInitScript(tk => { try { localStorage.setItem('ws_token', tk); localStorage.setItem('ws_dev_at', '2026-11-14'); } catch (e) {} }, TK);
  const p = await c.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => d.accept());
  const toast = t => p.locator('.toast', { hasText: t }).waitFor({ timeout: 8000 }).then(() => true, () => false);
  await p.goto('http://localhost:' + PORT + '/ws/app.html');
  await p.locator('.grid6').waitFor();

  // ── 명일 작업 ──
  await p.evaluate(() => openNw()); await p.locator('.nwrow').first().waitFor();
  ok(await p.locator('.nwdate').getAttribute('data-date') === T, '1) 명일 작업: 기본 일자 내일 (Supabase에서 불러옴)');
  await p.fill('.nwrow .f-work input', '1층 등 교체'); await p.fill('.nwrow .f-place input', '1층');
  await p.click('#nwSave');
  ok(await toast('저장했습니다'), '2) 명일 작업 저장 → 「저장했습니다」');
  const ns = last('ws_next_work_save').a;
  ok(ns.p_date === T && ns.p_ver === '' && ns.p_rows.length === 1 && ns.p_rows[0].work === '1층 등 교체', '3) DB 함수에 일자·줄·ver 넘김');
  ok(/저장됨/.test(await p.locator('#nwState').innerText()), '4) 화면에 「저장됨」');
  NW[T].ver = ver() + 'x'; NW[T].by = '김철수';   // 다른 사람이 먼저 고침
  await p.fill('.nwrow .f-note input', '오전'); await p.click('#nwSave');
  ok(await toast('김철수님이 먼저 고쳤어요') && await p.locator('#nwCfMerge').isVisible(), '5) 겹치면 안내하고 선택 창 표시');
  await p.click('#nwCfReload');

  // ── TBM ──
  NW[D] = { ver: ver(), by: ME.name, rows: [{ dept: '전방파트', place: '1층', work: '등 교체', note: '' }] };
  await p.evaluate(() => openTbm()); await p.locator('.tbw').first().waitFor();
  ok(/등 교체/.test(await p.locator('.tbw').first().innerText()), '6) TBM: 오늘 명일 작업에서 작업 표');
  await p.locator('.tbph').first().locator('input[type=file]').nth(1).setInputFiles(path.join(__dirname, 'gauge.jpg'));
  await p.waitForFunction(() => S.tbm && S.tbm.up.meet);
  await p.click('.nwbar button:text-is("저장")');
  ok(await toast('저장하고 PDF도 만들었습니다'), '7) TBM 저장 (PDF도 같이, 결정 176)');
  const up = UPLOADS.find(x => /^tbm_meet\//.test(x.p)), ts = last('ws_tbm_save_pdf').a;
  ok(up && /^tbm_meet\/\d{4}-\d{2}\/[a-z0-9]+\.jpg$/.test(up.p) && up.type === 'image/jpeg', '8) 회의 사진을 버킷 tbm_meet/ 아래 JPEG로 올림 ' + (up && up.p));
  ok(ts.p_files.meet && ts.p_files.meet.path === up.p && !('meet' in ts.p_d) && ts.p_d.works.length === 1, '9) DB 함수에는 사진 주소만 (사진 내용은 안 보냄)');
  ok(ts.p_files.pdf && await p.locator('.nwbar button.pri').count() === 0, '10) 저장 하나로 PDF까지 · 남색 저장 버튼은 [PDF 보기]로 바뀜');
  const pu = UPLOADS.find(x => /^tbm_pdf\//.test(x.p)), tp = last('ws_tbm_save_pdf').a;
  ok(pu && pu.type === 'application/pdf' && /\.pdf$/.test(pu.p) && tp.p_files.pdf.path === pu.p && tp.p_sign_ids.join() === 'SG1', '11) PDF를 버킷 tbm_pdf/ 에 올리고 서명 번호 넘김');
  ok(await p.locator('a.btn', { hasText: 'PDF 보기' }).first().getAttribute('href') === tp.p_files.pdf.url, '12) [PDF 보기] = 버킷 공개 주소');
  { await p.evaluate(() => { window.__pr = 0; window.print = () => { window.__pr++; }; });
    const btns = await p.locator('.nwbar').first().locator('.btn').allInnerTexts();
    await p.click('.nwbar button:has-text("인쇄 (A4)")'); await p.waitForFunction(() => window.__pr === 1);
    const pr = await p.evaluate(() => ({ pg: document.querySelectorAll('#print .tbp .pg').length, a4: /size:A4 landscape/.test(document.getElementById('print').innerHTML) }));
    ok(/PDF 보기/.test(btns[btns.length - 2]) && /인쇄 \(A4\)/.test(btns[btns.length - 1]) && pr.pg === 2 && pr.a4, '12-1) TBM [PDF 보기] 오른쪽 [인쇄 (A4)] → A4 가로 2쪽 인쇄 ' + JSON.stringify(pr));
    await p.evaluate(() => { document.getElementById('print').innerHTML = ''; }); }
  // ── 앱 안 PDF 보기 (계정 선택 창 없이) ──
  const pages0 = c.pages().length;
  await p.click('.nwbar a.btn:has-text("PDF 보기")');
  await p.locator('#pvPages canvas').nth(1).waitFor();
  await p.waitForFunction(() => window.PV_DRAWN >= 2);
  ok(c.pages().length === pages0 && await p.evaluate(() => S.view) === 'pdf' && /PDF 보기/.test(await p.locator('.top').innerText()), 'PV1) [PDF 열기] → 새 창 없이 앱 안 「PDF 보기」');
  ok(await p.evaluate(() => PV_SRC.data && String.fromCharCode(...PV_SRC.data.slice(0, 8)) === '%PDF-1.4') && new RegExp(D + "_TBM\.pdf").test(await p.locator('.pv-tool').innerText()) && /2쪽 · 서명 1명/.test(await p.locator('.pv-tool').innerText()),
    'PV2) 버킷 PDF를 받아 2쪽 그림, 이름·쪽 수·서명 수');
  const w1 = await p.evaluate(() => parseFloat($('pvC1').style.width));
  await p.click('.pv-zoom button[aria-label="크게"]'); await p.waitForFunction(() => window.PV_DRAWN >= 4);
  const w2 = await p.evaluate(() => parseFloat($('pvC1').style.width));
  ok(w1 > 600 && w1 <= 960 && Math.abs(w2 - w1 * 1.5) < 2 && (await p.locator('#pvZ').innerText()) === '150%', 'PV3) 크게 → 150% (' + Math.round(w1) + ' → ' + Math.round(w2) + 'px)');
  await p.click('.pv-zoom button[aria-label="작게"]');
  ok((await p.locator('#pvZ').innerText()) === '100%' && await p.locator('.pv-zoom button[aria-label="작게"]').isDisabled(), 'PV4) 작게 → 100%, 더 작게는 막힘');
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('.pv-bar button:has-text("내려받기")')]);
  ok(dl.suggestedFilename() === D + '_TBM.pdf', 'PV5) 내려받기: ' + dl.suggestedFilename());
  await p.evaluate(() => { navigator.share = async o => { window.SHARED = o; }; });
  await p.click('.pv-bar button:has-text("공유")');
  ok(await p.evaluate(() => window.SHARED && window.SHARED.url) === tp.p_files.pdf.url, 'PV6) 공유 = PDF 링크 (받는 사람은 로그인 없이 봄)');
  await p.click('.pv-bar button:has-text("뒤로")');
  ok(await p.evaluate(() => S.view) === 'tbm' && await p.locator('.nwbar a.btn:has-text("PDF 보기")').count() === 1, 'PV7) 뒤로 → TBM 화면 그대로');
  const openPv = async (url, name) => { await p.evaluate(([u, n]) => { const a = document.createElement('a'); a.href = u; a.dataset.pv = JSON.stringify({ name: n, sub: '시험 ›' }); pdfOpen(a); }, [url, name]); };
  await openPv('https://drive.google.com/file/d/DRIVE_abcdefghijklmnop123/view', 'old.pdf');
  await p.locator('#pvPages canvas').nth(1).waitFor();
  ok(GAS_PDF.pop() === 'DRIVE_abcdefghijklmnop123' && await p.evaluate(() => String.fromCharCode(...PV_SRC.data.slice(0, 14))) === '%PDF-1.4 drive', 'PV8) 드라이브로 옮긴 PDF는 구글 웹앱 ?api=pdf 가 대신 받아 보여 줌');
  await openPv('https://drive.google.com/file/d/PRIVATE_abcdefghijklmnop12/view', 'p.pdf');
  await p.locator('.pv-state[role=alert]').waitFor();
  ok(/볼 수 없는 파일입니다/.test(await p.locator('.pv-state').innerText()) && await p.locator('.pv-state a[target=_blank]').getAttribute('href') === 'https://drive.google.com/file/d/PRIVATE_abcdefghijklmnop12/view', 'PV9) 공유 안 된 드라이브 파일: 안내 + [새 창에서 열기]');
  await openPv('http://localhost:' + PORT + '/storage/v1/object/public/ws-files/tbm_pdf/2026-11/missing.pdf', 'm.pdf');
  await p.locator('.pv-state[role=alert]').waitFor();
  ok(/404/.test(await p.locator('.pv-state').innerText()) && await p.locator('.pv-state button:has-text("다시 시도")').count() === 1 && await p.locator('.pv-bar button:has-text("내려받기")').isDisabled(), 'PV10) 못 받으면 [다시 시도], 내려받기 막힘');
  await p.click('.pv-bar button:has-text("뒤로")');
  ok(await p.evaluate(() => S.view) === 'tbm', 'PV11) 실패 화면에서도 뒤로 → TBM');
  // 「PDF 저장됨 …」 안내 줄 링크 — PDF 뒤 서명이 늘면 아래 버튼이 [PDF로 저장]이 되어 이 링크만 남음 (11-14 휴대폰에서 계정 창)
  const pages1 = c.pages().length;
  await p.click('.banner a:has-text("PDF 보기")');
  await p.locator('#pvPages canvas').nth(1).waitFor();
  ok(c.pages().length === pages1 && await p.evaluate(() => S.view) === 'pdf' && new RegExp(D + "_TBM\.pdf").test(await p.locator('.pv-tool').innerText()), 'PV12) 안내 줄 [PDF 열기]도 새 창 없이 앱 안에서');
  await p.click('.pv-bar button:has-text("뒤로")');
  await p.evaluate(() => loadTbm(true));
  ok(/\/ws-files\/tbm_meet\//.test(await p.locator('.tbph img').first().getAttribute('src')), '13) 다시 불러오면 회의 사진은 버킷 주소로 보임');

  // ── 종합업무일지 (PC) ──
  AC_DELAY = 4000;
  const t0 = Date.now(); await p.evaluate(() => { openLog(); }); await p.locator('#lgSheet').waitFor();
  const t1 = Date.now() - t0, wait = await p.locator('.lgac .acerr').innerText();
  ok(t1 < 2500 && /불러오는 중/.test(wait), '14-1) 일지: 공조기를 기다리지 않고 먼저 보임 (' + t1 + 'ms · ' + wait + ')');
  await p.locator('.acb[data-ac="공조기"]').waitFor({ timeout: 8000 }); AC_DELAY = 0;
  ok(await p.locator('.lgac .acerr').count() === 0, '14-2) 도착하면 그 칸만 채움');
  ok(AC_ASKED === 'ws_log_ac ' + D + ' ' + (Number(D.slice(0, 4)) - 1) + D.slice(4) && WX_ASKED === 'logac ' + D && await p.locator('.acb[data-ac="공조기"]').count() === 1, '14) 일지: 공조기 가동시간은 Supabase ws_log_ac 에서 · 구글은 날씨 채우기만 (' + AC_ASKED + ' / ' + WX_ASKED + ')');
  const lsg = await p.locator('#lgSheet .lgsign td').evaluateAll(t => t.map(x => { const i = x.querySelector('img'); return i ? i.alt : ''; }).join(','));
  ok(lsg === ',,홍길동 서명,홍길동 서명', '14-3) 일지 서명란: 서버가 고른 서명 그림 (부소장·소장 칸) ' + lsg);
  await p.locator('#lgSheet .lghead').screenshot({ path: path.join(__dirname, 'shot_sb_log_sign.png') });
  await p.locator('.lgair table').waitFor();
  const aq = await p.evaluate(() => [S.lg.f['미세먼지'], S.lg.f['미세먼지등급'], document.querySelector('.lgair table').innerText.replace(/\s+/g, ' ')]);
  ok(aq[0] === '31' && aq[1] === '보통' && /송파구 31 보통 좋음/.test(aq[2]), 'AQ1) 대기환경정보 상자 + 빈 미세먼지 칸에 값·등급 넣음 ' + JSON.stringify(aq));
  await p.locator('#lgSheet .lghead').screenshot({ path: path.join(__dirname, 'shot_sb_log_air.png') });
  await p.click('.lgairt button:has-text("초미세먼지")');
  ok(/23 한때나쁨 좋음/.test(await p.locator('.lgair table').innerText().then(t => t.replace(/\s+/g, ' '))), 'AQ2) 초미세먼지 탭');
  const cl = await p.locator('.lgair .lgt td').evaluateAll(a => a.map(x => getComputedStyle(x).color));
  ok(cl[2] === 'rgb(192, 38, 26)' && cl[3] === 'rgb(31, 95, 168)' && cl[1] !== cl[2] && cl[1] !== cl[3], 'AQ2b) 글자색: 나쁨 빨강 · 좋음 파랑 · 보통 검정 ' + cl.join(' / '));
  await p.click('.lgairt button:has-text("황사")');
  ok(/황사 값은 네이버 날씨에 없습니다/.test(await p.locator('.lgair').innerText()), 'AQ3) 황사 탭은 값 없음 안내');
  await p.click('.lgairt button >> text="미세먼지"');
  await p.fill('input.lgin[data-k="전기"]', '1234');
  const n15 = count('ws_log_save_pdf'); await p.click('#lgSave');
  ok(await called('ws_log_save_pdf', n15) && await toast('저장하고 PDF도 만들었습니다'), '15) 일지 저장 = 저장 + PDF 한 번에 (결정 176)');
  const ls = last('ws_log_save_pdf').a;
  ok(ls.p_day === D && ls.p_ver === '' && ls.p_d['전기'] === '1234' && ls.p_d.works['전기방재'][0] === '1층 등 교체' && Object.keys(ls.p_files).join() === 'pdf', '16) DB 함수에 숫자·금일작업(서버가 준 주간작업) 넘김');
  ok(AC_N === 1, '17) 저장 뒤 공조기는 10분 기억 (구글 다시 안 부름)');
  // 일지를 먼저 저장한 뒤 주간작업이 더 들어오면: 이미 있는 줄은 그대로, 없는 것만 아래에 덧붙임 (결정 350)
  WK.전기방재.push('2층 문 수리'); WK.기계건축.push('B1 배관 점검');
  await p.evaluate(d => loadLog(d), D); await p.waitForFunction(() => S.lg && S.lg.dirty);
  const wk2 = await p.evaluate(() => [S.lg.works['전기방재'].slice(0, 3), S.lg.works['기계건축'].slice(0, 2), S.lg.works['전기방재'].length]);
  ok(JSON.stringify(wk2) === JSON.stringify([['1층 등 교체', '2층 문 수리', ''], ['B1 배관 점검', ''], 10]), '16-1) 저장된 일지에 새 주간작업만 덧붙임 (같은 글 두 번 안 넣음) ' + JSON.stringify(wk2));
  WK.전기방재.splice(1); WK.기계건축.splice(0);
  await p.evaluate(() => { S.lg.dirty = false; }); await p.evaluate(d => loadLog(d), D);
  ok(await p.evaluate(() => S.lg.dirty === false && S.lg.works['전기방재'][1] === ''), '16-2) 덧붙일 것이 없으면 「저장 안 함」 아님');
  const lp = ls, lu = UPLOADS.find(x => /^log_pdf\//.test(x.p));
  ok(lu && lp.p_files.pdf.path === lu.p && await p.locator('#lgBar button.pri').count() === 0, '18-19) PDF는 버킷 log_pdf/ 에, 저장 자리는 [PDF 보기]로');
  ok(await p.locator('#lgBar a', { hasText: 'PDF 보기' }).getAttribute('href') === lp.p_files.pdf.url, '20) 일지 [PDF 보기] = 버킷 주소');
  // 공조기 로딩 중 저장 시 도착 대기 후 PDF 생성 + 실패 시 [다시 불러오기]
  const yDay = new Date(Date.parse(D + 'T00:00:00Z') - 86400e3).toISOString().slice(0, 10);
  AC_FAIL = true;
  await p.evaluate(d => loadLog(d), yDay);
  await p.locator('.lgac .acerr button:has-text("다시 불러오기")').waitFor();
  ok(await p.locator('.lgac .acerr button:has-text("다시 불러오기")').count() === 1, '20-1) 공조기 불러오기 실패 시 [다시 불러오기] 버튼 표시');
  AC_FAIL = false;
  await p.click('.lgac .acerr button:has-text("다시 불러오기")');
  await p.locator('.acb[data-ac="공조기"]').waitFor();
  ok(await p.locator('.lgac .acerr').count() === 0, '20-2) [다시 불러오기] 클릭 → 공조기·에어커튼 가동시간 채워짐');
  const yDay2 = new Date(Date.parse(D + 'T00:00:00Z') - 2 * 86400e3).toISOString().slice(0, 10);
  AC_DELAY = 1200;
  await p.evaluate(d => loadLog(d), yDay2);
  await p.locator('.lgac .acerr').waitFor();
  await p.fill('input.lgin[data-k="전기"]', '555');
  const n20 = count('ws_log_save_pdf'); await p.click('#lgSave');
  ok(await called('ws_log_save_pdf', n20) && await p.evaluate(() => /data-ac="공조기"/.test(window.__pdfHtml || '') && !/불러오는 중/.test(window.__pdfHtml || '')), '20-3) 공조기 로딩 중 [저장] 눌러도 도착 기다린 뒤 PDF 생성');
  AC_DELAY = 0;
  await p.evaluate(d => loadLog(d), D);
  await p.locator('.acb[data-ac="공조기"]').waitFor();
  await p.screenshot({ path: path.join(__dirname, 'shot_sb_log.png') });

  // ── 공조기 환기온도 (결정 128): PC = 종이 위에 바로 ──
  WX_NONE = true;   // 날씨가 빈 날: 화면이 구글에 읽기를 시킨 뒤 다시 받음 (A1의 습도 45%)
  await p.evaluate(() => openAhu()); await p.locator('#ahuSheet').waitFor();
  ok(WX_AHU === D, 'A0) 날씨가 비면 ?api=logac&wx=1 로 읽게 함 ' + WX_AHU);
  const sh = await p.locator('#ahuSheet').innerText();
  ok(/에비뉴엘 AHU · 환기온도 점검일지/.test(sh) && /파트장/.test(sh) && /습도\s*45%/.test(sh) && /B3F-HVU1/.test(sh) && await p.locator('#ahuBar .back-in').count() === 1, 'A1) 공조기 PC: B4 종이 · 서명란 파트장 · 날씨·습도 자동 · 외조기 · 아래 줄 [뒤로]');
  ok(await p.locator('.hvsign img').count() === 1 && await p.locator('.hvsign td').nth(1).locator('img[alt="홍길동 서명"]').count() === 1, 'A1b) 서명란: 소장 칸에 그날 서명 그림, 파트장 칸은 빈 칸');
  await p.locator('.hvsh').screenshot({ path: path.join(__dirname, 'shot_sb_ahu_sign.png') });
  await p.fill('input.lgin[data-u="7F-39"][data-t="12"]', '22.3'); await p.fill('input.lgin[data-k="out_t12"]', '9.8');
  ok(/저장 안 함/.test(await p.locator('#ahuState').innerText()), 'A2) 고치면 「저장 안 함」');
  const na = count('ws_ahu_save_pdf'), nsv = count('ws_ahu_save'); await p.click('#ahuSave');
  ok(await called('ws_ahu_save', nsv) && await toast('저장하고 PDF도 만들었습니다') && JSON.stringify(last('ws_ahu_save').a.p_c) === '{"temps":{"7F-39":{"12":"22.3"}},"out_t12":"9.8"}' && last('ws_ahu_save').a.p_day === D, 'A3) 저장: 고친 칸만 넘김 ' + JSON.stringify(last('ws_ahu_save').a.p_c));
  ok(await called('ws_ahu_save_pdf', na), 'A4) 공조기 저장 = 저장 + PDF (결정 176)');
  const au = UPLOADS.find(x => /^ahu_pdf\//.test(x.p));
  ok(au && last('ws_ahu_save_pdf').a.p_file.path === au.p && await p.locator('#ahuBar a', { hasText: 'PDF 보기' }).getAttribute('href') === last('ws_ahu_save_pdf').a.p_file.url, 'A5) PDF는 버킷 ahu_pdf/ 에, [PDF 보기] = 그 주소');
  await p.screenshot({ path: path.join(__dirname, 'shot_sb_ahu_pc.png') });
  // 휴대폰 = 11:00·16:00 골라 한 대씩
  await p.setViewportSize({ width: 390, height: 800 });
  await p.evaluate(() => { S.ahu.slot = '16'; render(); });
  ok(await p.locator('.hvr').count() === 3 && /11:00 · 22\.3℃/.test(await p.locator('.hvr').first().innerText()) && /입력 1\/3/.test(await p.locator('#ahuCnt12').innerText()), 'A6) 휴대폰: 16:00 고르면 줄마다 12:00 값 회색, 입력 수');
  await p.fill('.hvr input[data-u="6F-36"]', '23.5'); await p.fill('input.inp[data-k="cw_t16"]', '7.4');
  ok(/입력 1\/3/.test(await p.locator('#ahuCnt16').innerText()), 'A7) 넣는 동안 입력 수 바뀜 (16:00 1/3)');
  const ns2 = count('ws_ahu_save'); await p.click('#ahuSave');
  ok(await called('ws_ahu_save', ns2) && JSON.stringify(last('ws_ahu_save').a.p_c) === '{"temps":{"6F-36":{"16":"23.5"}},"cw_t16":"7.4"}' && AHU[D].temps['7F-39']['12'] === 22.3, 'A8) 휴대폰 저장도 고친 칸만 (12:00 값 그대로)');
  await p.screenshot({ path: path.join(__dirname, 'shot_sb_ahu_m.png'), fullPage: true });
  await p.setViewportSize({ width: 1280, height: 900 });
  // 칸 검사 (김종우 PC 「저장 안 함」 11-20): 숫자 아닌 글자 → 서버에 안 보내고 그 칸 빨갛게 + 이유를 아래 줄에
  await p.evaluate(() => { window.print = () => {}; render(); });
  const n9 = count('ws_ahu_save');
  await p.fill('input.lgin[data-u="7F-39"][data-t="16"]', '정지'); await p.click('#ahuSave');
  await p.screenshot({ path: path.join(__dirname, 'shot_sb_ahu_bad.png') });
  const er = await p.locator('#ahuState').innerText();
  ok(count('ws_ahu_save') === n9 && /고칠 칸 1개/.test(er) && /7F-39 16:00/.test(er) && await p.locator('input.lgin.bad[data-u="7F-39"][data-t="16"]').count() === 1, 'A9) 글자 넣고 저장 → 서버에 안 보냄 · 칸 빨간 표시 · 이유가 아래 줄에 남음 ' + er);
  await p.fill('input.lgin[data-u="7F-39"][data-t="16"]', '23,5℃');
  ok(/저장 안 함/.test(await p.locator('#ahuState').innerText()) && await p.locator('input.lgin.bad').count() === 0, 'A10) 「23,5℃」는 숫자로 봐 줌 → 빨간 표시 사라짐');
  ok(await p.evaluate(() => ahuCheck('cw_t16', '45') === '' && ahuCheck('cw_t16', '50') === '' && /−?-5 ~ 50/.test(ahuCheck('cw_t16', '51'))), 'A10b) 냉수공급온도 50까지 넣을 수 있음 (결정 242)');
  const n11 = count('ws_ahu_save'); await p.click('#ahuSave');
  ok(await called('ws_ahu_save', n11) && await toast('저장하고 PDF도 만들었습니다') && last('ws_ahu_save').a.p_c.temps['7F-39']['16'] === '23.5', 'A11) 쉼표·℃는 「23.5」로 고쳐 보냄 ' + JSON.stringify(last('ws_ahu_save').a.p_c));
  await p.waitForFunction(() => !S.ahu.busy && !S.ahu.pdfBusy);   // 저장 뒤 PDF 만드는 동안은 값을 넣어도 먼저 저장하지 않음
  await p.fill('input.lgin[data-u="7F-39"][data-t="12"]', '22.9'); const nb = count('ws_ahu_save');
  await p.click('button:has-text("인쇄 (B4)")');
  ok(await called('ws_ahu_save', nb) && last('ws_ahu_save').a.p_c.temps['7F-39']['12'] === '22.9', 'A12) 저장 안 한 값이 있으면 인쇄 전에 먼저 저장');
  await p.locator('#ahuState', { hasText: '저장됨' }).waitFor();
  const sv = await p.evaluate(() => { const g = S.ahu; return ahuLate({ temps: { '7F-39': { 16: '30' } }, out_t12: '8' }, { temps: { '7F-39': { 16: '29' } }, out_t12: '8' }) || [g.v.temps['7F-39'][16], JSON.stringify(g.ch)]; });
  ok(sv[0] === '30' && sv[1] === '{"temps":{"7F-39":{"16":"30"}}}', 'A13) 저장하는 사이 더 넣은 값은 다시 「저장 안 함」으로 남김 ' + sv);

  // ── 출근현황 (3-3) ──
  await p.setViewportSize({ width: 390, height: 800 });
  await p.evaluate(() => openAtt()); await p.locator('.atorg').waitFor();
  ok(/김철수/.test(await p.locator('.atorg').innerText()) && last('ws_att_get').a.p_date === '', '21) 출근현황: Supabase에서 그날 표');
  await p.evaluate(() => atFixSave(S.at.r.people.findIndex(x => x.name === '김철수'), '연'));
  ok(await toast('김철수 → 연'), '22) 그날 고치기 → 안내');
  const af = last('ws_att_fix').a;
  ok(af.p_date === D && af.p_name === '김철수' && af.p_value === '연', '23) DB 함수에 날짜·이름·상태 넘김');
  await p.evaluate(() => { S.at.hol = ['토', '월']; return atHolSave(S.at.r.people.findIndex(x => x.name === '김철수')); });
  ok(last('ws_att_holiday').a.p_days.join() === '토,월' && await toast('김철수 저장'), '24) 기본 휴일 저장');
  const xr = await p.evaluate(() => run('attPut', S.token, S.at.r.date.slice(0, 7), [{ sec: '전기', role: '소장', name: '홍길동', days: [''] }],
    'data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,' + btoa('PK' + 'x'.repeat(200))));
  const xu = UPLOADS.find(x => /^roster_xlsx\//.test(x.p)), xp = last('ws_att_put').a;
  ok(xr.ok && xu && /^roster_xlsx\/\d{4}-\d{2}\/[a-z0-9]+\.xlsx$/.test(xu.p) && /spreadsheetml/.test(xu.type) && xp.p_file.path === xu.p, '25) 엑셀 원본을 버킷 roster_xlsx/ 에 올리고 주소만 넘김 ' + (xu && xu.p));
  await p.screenshot({ path: path.join(__dirname, 'shot_sb_att.png') });

  // ── 소화기 (3-4) ──
  await p.evaluate(() => openQr()); await p.waitForFunction(() => S.qr);
  ok(await p.evaluate(() => qrUrl('abcdefghjkmn')) === 'http://localhost:' + PORT + '/ws/?fe=abcdefghjkmn', '26) QR 주소 = 바로가기 주소(설정 없으면 앱 폴더) + ?fe=');
  await p.evaluate(() => addDialog()); await p.fill('#aStore', '카페'); await p.fill('#aCount', '2'); await p.click('#aBtn');
  ok(await toast('카페-소화기1 등록') && last('ws_fe_add').a.p_d.store === '카페' && last('ws_fe_add').a.p_d.count === '2', '27) 소화기 등록 → DB 함수에 층·매장·개수');
  const lb = await p.evaluate(() => run('labelSave', S.token, '60', 40));
  ok(lb.ok && last('ws_label_save').a.p_w === 60 && last('ws_label_save').a.p_h === 40, '28) 라벨 크기 저장 (숫자로)');
  await p.evaluate(() => openStatus('')); await p.waitForFunction(() => S.st);
  await p.evaluate(() => detail('WS-FC-1')); await p.locator('.ph43 img').waitFor();
  ok(/\/ws-files\/fire\//.test(await p.locator('.ph43 img').getAttribute('src')) && last('ws_fe_detail').a.p_check_id === 'WS-FC-1', '29) 점검 내용 보기: 사진은 버킷 주소');

  // ── QR 점검 입력 check-sb.html (매장 직원, 기기 등록 없이) ──
  const q = await c.newPage(); q.on('pageerror', e => errs.push('check-sb: ' + e.message)); q.on('dialog', d => d.accept());
  await q.goto('http://localhost:' + PORT + '/ws/check-sb.html?fe=abcdefghjkmn');
  await q.waitForFunction(() => /카페-소화기1/.test(document.body.innerText));
  ok(last('ws_check_init').a.p_qr === 'abcdefghjkmn', '30) QR 점검 화면: Supabase에서 소화기 이름을 받아 보여 줌');
  const n0 = UPLOADS.length;
  const png = 'data:image/png;base64,' + Buffer.from('x'.repeat(300)).toString('base64'), jpg = 'data:image/jpeg;base64,' + Buffer.from('y'.repeat(900)).toString('base64');
  const r1 = await q.evaluate(([png, jpg]) => FM_CHECK.submit('abcdefghjkmn', { photo: jpg, signA: png, signB: png, state: '이상없음', overwrite: false }), [png, jpg]);
  const ups = UPLOADS.slice(n0), cs = last('ws_check_submit').a;
  ok(r1.ok && ups.length === 3 && ups.every(u => /^fire\/abcdefghjkmn\/\d{4}-\d{2}\/[a-z0-9]+\.(jpg|png)$/.test(u.p)) && cs.p_files.photo.path === ups.find(u => /\.jpg$/.test(u.p)).p && cs.p_d.state === '이상없음' && !('photo' in cs.p_d), '31) 사진·손글씨 3개를 fire/{QR}/ 아래에 올리고 주소만 넘김');
  const uj = ups.find(u => u.type === 'image/jpeg');
  ok(uj && uj.size === 900, '32) 사진은 화면이 줄인 그대로 (다시 줄이지 않음)');
  const n1 = UPLOADS.length;
  const r2 = await q.evaluate(([png, jpg]) => FM_CHECK.submit('abcdefghjkmn', { photo: jpg, signA: png, signB: png, state: '이상없음', overwrite: false }), [png, jpg]);
  ok(r2.ok === false && r2.exists === true && UPLOADS.length === n1, '33) 이번 달 이미 있으면 올리기 전에 물음 (버킷에 안 남김)');
  await q.screenshot({ path: path.join(__dirname, 'shot_sb_check.png') });
  // 결정 398: 상태 → 상태입력 → 서명, 빠진 것이 있으면 [전송하기] 꺼짐
  const miss = () => q.locator('#miss').innerText();
  ok(await q.locator('#send').isDisabled() && (await miss()) === '비어 있는 항목: 사진, 상태, 상태입력, 서명' && await q.locator('.seg button.on').count() === 0 && await q.locator('#stText').getAttribute('placeholder') === '외관.압력 이상없음' && /3\. 상태입력[\s\S]*「외관\.압력 이상없음」[\s\S]*서명/.test(await q.locator('.main').innerText()), '33-2) 처음: 상태 안 골라짐 · 회색 미리 문구 · 안내 · 빠진 4가지 표시');
  await q.evaluate(j => { S.photo = j; renderShot(); update(); }, jpg);
  await q.click('#sBad');
  ok(await q.locator('#stText').getAttribute('placeholder') === '이상 내용을 적어 주세요', '33-3) 이상 있음 → 안내·미리 문구가 「이상 내용」');
  await q.click('#sOk'); await q.fill('#stText', '   ');
  ok((await miss()) === '비어 있는 항목: 상태입력, 서명', '33-4) 빈칸만 적으면 상태입력은 아직 빈 것');
  await q.fill('#stText', '외관.압력 이상없음');
  ok((await miss()) === '비어 있는 항목: 서명' && await q.locator('#send').isDisabled(), '33-5) 서명만 빠지면 서명만 표시');
  await q.locator('#padS').scrollIntoViewIfNeeded();
  await q.locator('#padS').evaluate(e => e.scrollIntoView({ block: 'center' }));
  const bx = await q.locator('#padS canvas.i').boundingBox();
  await q.mouse.move(bx.x + 30, bx.y + 60); await q.mouse.down();
  for (let k = 0; k < 20; k++) await q.mouse.move(bx.x + 30 + k * 10, bx.y + 50 + (k % 2) * 25);
  await q.mouse.up();
  ok(await q.locator('#send').isEnabled() && (await miss()) === '', '33-6) 서명까지 하면 [전송하기] 켜짐');
  CHK.exists = false; await q.evaluate(() => { S.init.exists = false; });
  const n2 = UPLOADS.length, c2 = CALLS.filter(x => x.fn === 'ws_check_submit').length;
  await q.click('#send'); await q.waitForSelector('text=보냈습니다');
  const sent = last('ws_check_submit').a;
  ok(CALLS.filter(x => x.fn === 'ws_check_submit').length === c2 + 1 && sent.p_d.text === '외관.압력 이상없음' && UPLOADS.length === n2 + 2 && Object.keys(sent.p_files).sort().join() === 'name,photo', '33-7) 전송: 상태입력 글자 + 사진·서명 2개만 올림');

  // 결정 446: 로그인 안 한 사람 + 이번 달 점검 끝 → 지난 점검 내용 → [재입력]
  CHK.exists = true;
  const gc = await b.newContext({ viewport: { width: 390, height: 844 } }), g = await gc.newPage(); g.on('pageerror', e => errs.push('check-sb 비로그인: ' + e.message));
  await gc.route('https://cdn.jsdelivr.net/npm/@supabase/**', r => r.fulfill({ contentType: 'application/javascript', body: FAKE })); await gc.route('https://fonts.googleapis.com/**', r => r.fulfill({ contentType: 'text/css', body: '' }));
  await g.goto('http://localhost:' + PORT + '/ws/check-sb.html?fe=abcdefghjkmn'); await g.locator('#redo').waitFor();
  ok(/지난 점검 내용[\s\S]*외관\.압력 이상없음/.test(await g.locator('.main').innerText()) && !await g.locator('#send').count(), '33-8) 비로그인 · 점검 끝난 QR: 지난 점검 내용');
  await g.click('#redo'); await g.click('button:has-text("새로 입력")'); await g.locator('#send').waitFor();
  ok(await g.evaluate(() => S.redo === true), '33-9) 재입력 → 입력 화면 (전송하면 덮어씀)');
  await gc.close(); CHK.exists = false;

  // ── 전열필증 (3-5) ──
  await p.setViewportSize({ width: 1280, height: 900 });
  await p.evaluate(() => openEh()); await p.waitForFunction(() => S.eh);
  ok(last('ws_eh_list').a.p_floor === '1F' && await p.evaluate(() => ehUrl('abcdefghjkmp')) === 'http://localhost:' + PORT + '/ws/?eh=abcdefghjkmp', '34) 전열필증: Supabase 목록, 필증 QR = 앱 폴더 + ?eh=');
  const es = await p.evaluate(() => run('ehSave', S.token, { esId: 'WS-ES-1', name: '포트', w: '800', m1: '갑', date: '2026-01-03' }));
  ok(es.saved === '1F-1-2' && last('ws_eh_save').a.p_d.name === '포트', '35) 기기 추가 → DB 함수에 그대로');
  const SH = { '1F': [['층 : 1'], ['카페'], ['No', '관리번호', '기기명', '용량(W)', '제조사', '관리책임자', '', '승인일자'],
      ['1', '1F-4-1', '오븐', '3,000', 'S', '갑', '을', '24.08,29'], ['2', '', '히터', '', '(폐기)', '갑', '', '']],
    'B1F': [['층 : B1'], ['매장명 : 빵집'], ['No', '관리번호', '기기명'], ['1', 'B1F-2-1', '토스터']] };
  const n36 = count('ws_eh_import');
  const ec = await p.evaluate(sh => run('ehImport', S.token, sh, false), SH);
  ok(ec.ok && ec.check.stores === 2 && ec.check.items === 3 && ec.check.renumbered === 1 && ec.check.bfix === 1 && ec.check.gone === 1 && count('ws_eh_import') === n36, '36) 엑셀 미리 셈은 화면에서 (매장 2·기기 3·새 번호 1·B1F→B1 1·폐기 1)');
  const ei = await p.evaluate(sh => run('ehImport', S.token, sh, true), SH), ea = last('ws_eh_import').a.p_data;
  const it3 = ea.items.find(x => x.name === '히터'), ov = ea.items.find(x => x.name === '오븐');
  ok(ei.ok && ei.check.items === 3 && ea.stores.length === 2 && ea.stores[0].no === 4 && ea.stores[1].no === 2 && it3.no === '1F-4-2' && it3.gone === true && ov.date === '2024-08-29' && ov.w === '3000' && ov.m2 === '을' && ea.items.find(x => x.name === '토스터').no === 'B1-2-1',
    '37) 엑셀 가져오기: 나눠 읽은 매장·기기만 넘김 (관리번호·날짜·폐기)');
  ok(ea.replace === false, '37) 처음 가져오기는 바꿔 넣기 아님');
  const SH2 = { '2F': [['전열기  관리대장 (2026)'], ['', '', '층 :', '2'], ['', '', '매장명 :', '사파이어 라운지'], ['No', '관리번호', '기기명', '사용처', '용량(W)'], ['1', '2F-2-1', '공기청정기', '사파이어 라운지', '70']] };
  await p.evaluate(sh => run('ehImport', S.token, sh, true), SH2);
  const ea2 = last('ws_eh_import').a.p_data;
  ok(ea2.stores[0].name === '사파이어 라운지' && ea2.stores[0].no === 2 && ea2.items[0].no === '2F-2-1', '37) 새 양식 엑셀 (「매장명 :」 옆 칸)');
  await p.evaluate(() => ehImportDlg(true)); await p.waitForSelector('.dialog .banner.b-red');   // 이 시험 화면은 휴대폰 폭이라 단추 대신 바로 엶
  await p.evaluate(sh => { S.ehX = sh; }, SH);
  await p.evaluate(() => { $('ehXo').innerHTML = '<button id="ehXb"></button>'; return ehXSave(); });
  ok(last('ws_eh_import').a.p_data.replace === true, '37) 엑셀 다시 가져오기: 「모두 지움」 안내 → 바꿔 넣기로 넘김');
  const e = await c.newPage(); e.on('pageerror', x => errs.push('eh-sb: ' + x.message));
  await e.goto('http://localhost:' + PORT + '/ws/?eh=abcdefghjkmp');
  await e.locator('.eht').waitFor();
  const et = await e.locator('.eht').innerText();
  ok(/eh-sb\.html\?eh=abcdefghjkmp$/.test(e.url()) && /1F-1-1/.test(et) && /1F · 카페/.test(et) && /3,000 W/.test(et) && /갑 \/ 을/.test(et) && /2026\.01\.02/.test(et), '38) 필증 QR 보기(?eh= → eh-sb.html): 로그인 없이 필증 내용');
  await e.goto('http://localhost:' + PORT + '/ws/app.html?eh=abcdefghjkmp');
  await e.locator('.eht').waitFor();
  ok(/eh-sb\.html\?eh=abcdefghjkmp$/.test(e.url()), '38-2) app.html?eh= 로 열어도 로그인 없이 eh-sb.html 로 이동');
  await e.goto('http://localhost:' + PORT + '/ws/eh-sb.html?eh=zzzzzzzzzzzz');
  await e.locator('.banner').waitFor();
  ok(/삭제된 필증/.test(await e.locator('.banner').innerText()), '39) 삭제된 필증 → 안내');

  // ── 공사장 점검 (3-5) ──
  await p.setViewportSize({ width: 390, height: 800 });
  await p.evaluate(() => openCs()); await p.waitForFunction(() => S.cs && S.cs.ok);
  ok(await p.locator('text=5F 리모와').count() > 0, '40) 공사장 점검: Supabase에서 현장 목록');
  await p.evaluate(d => csOpen(d, 'WS-CS-1', 1), D); await p.waitForFunction(() => S.ck && S.ck.items);
  const jpgB64 = 'data:image/jpeg;base64,' + fs.readFileSync(path.join(__dirname, 'gauge.jpg')).toString('base64');
  const n41 = UPLOADS.length;
  await p.evaluate(src => { S.ck.items[0].st = '양호'; S.ck.items[0].photos.push({ id: '', src, at: '14:05' }); csDirty(true); return csFlush(); }, jpgB64);
  const cu = UPLOADS.slice(n41), csv = last('ws_cs_save').a;
  ok(cu.length === 1 && /^cs_photo\/\d{4}-\d{2}\/[a-z0-9]+\.jpg$/.test(cu[0].p) && csv.p_list[0].photos[0].file.path === cu[0].p && !('data' in csv.p_list[0].photos[0]) && csv.p_round === 1 && csv.p_site === 'WS-CS-1',
    '41) 새 사진은 버킷 cs_photo/ 에 올리고 주소만 넘김 ' + (cu[0] && cu[0].p));
  ok(await p.evaluate(() => S.ck.items[0].photos[0].id) === 'P1', '42) 저장 뒤 사진에 DB 번호가 붙음 (다시 안 올림)');
  const n43 = UPLOADS.length;
  await p.evaluate(() => { S.ck.items[0].memo = '통로 확보됨'; csDirty(true); return csFlush(); });
  ok(UPLOADS.length === n43 && last('ws_cs_save').a.p_list[0].photos[0].id === 'P1' && !last('ws_cs_save').a.p_list[0].photos[0].file, '43) 다시 저장: 예전 사진은 번호만 (다시 안 올림)');
  const n44 = count('ws_cs_save_pdf');
  await p.evaluate(() => csPdf());
  ok(await called('ws_cs_save_pdf', n44), '44) 공사장 PDF 저장');
  const cpu = UPLOADS.find(x => /^cs_pdf\//.test(x.p));
  ok(cpu && cpu.type === 'application/pdf' && last('ws_cs_save_pdf').a.p_file.path === cpu.p && last('ws_cs_save_pdf').a.p_ck_id === 'WS-CK-1', '45) PDF를 버킷 cs_pdf/ 에 올리고 점검 번호와 함께');
  await p.screenshot({ path: path.join(__dirname, 'shot_sb_cs.png') });

  // ── 위험작업신청서 (결정 236) ──
  await p.evaluate(() => openRw()); await p.waitForFunction(() => S.rw && S.rw.list);
  ok(await p.locator('.rwfl').count() === 11 && await p.locator('.rwadd input[type=file]').count() === 2, 'R1) 위험작업신청서: 사진찍기·갤러리 · 위치 버튼 11개 (B3~10F·외곽)');
  await p.fill('#rwCo', 'OO인테리어'); await p.click('.rwfl >> text="3F"');
  const nr = count('ws_rw_add'), nu = UPLOADS.length;
  await p.locator('.rwadd input[type=file]').nth(1).setInputFiles(path.join(__dirname, 'gauge.jpg'));
  ok(await called('ws_rw_add', nr), 'R2) 사진을 고르면 바로 저장');
  const ra = last('ws_rw_add').a, ru = UPLOADS.slice(nu);
  ok(ru.length === 1 && /^risk_photo\/\d{4}-\d{2}\/[a-z0-9]+\.jpg$/.test(ru[0].p) && ra.p_file.path === ru[0].p && ra.p_co === 'OO인테리어' && ra.p_floor === '3F' && /^[0-9a-f]{32}$/.test(ra.p_cid) && /^\d{4}-\d{2}-\d{2}$/.test(ra.p_day) && !('data' in ra),
    'R3) 사진은 버킷 risk_photo/ 에, 업체명·위치·날짜 태그·고유 번호와 함께 ' + (ru[0] && ru[0].p));
  await p.waitForFunction(() => document.querySelectorAll('.rwt').length === 1);
  ok(/OO인테리어/.test(await p.locator('.rwcap').first().innerText()) && /3F/.test(await p.locator('.rwcap').first().innerText()), 'R4) 일자별 목록에 사진 아래 업체명·위치·시간');
  await p.locator('.rwadd input[type=file]').nth(1).setInputFiles(path.join(__dirname, 'gauge.jpg'));
  await new Promise(r => setTimeout(r, 800));
  ok(count('ws_rw_add') === nr + 1 && await p.locator('.rwt').count() === 1, 'R5) 같은 사진을 또 고르면 건너뜀 (두 번 저장 안 됨)');
  await p.evaluate(() => { window.__run = window.run; window.run = () => Promise.reject(new Error('Failed to fetch')); });
  await p.locator('.rwadd input[type=file]').nth(1).setInputFiles({ name: 'b.jpg', mimeType: 'image/jpeg', buffer: fs.readFileSync(path.join(__dirname, 'gauge.jpg')) });
  await p.waitForFunction(() => rwJobs().length === 1 && rwJobs()[0].tries > 0);
  ok(/올리기 대기 중 1장/.test(await p.locator('#rwPend').innerText()) && await p.locator('.rwt').count() === 1, 'R6) 통신 불량: 「올리기 대기 중 1장」 · 아직 목록에 안 들어감');
  await p.evaluate(() => { window.run = window.__run; return rwFlush(); });
  await p.waitForFunction(() => rwJobs().length === 0 && document.querySelectorAll('.rwt').length === 2);
  ok(await p.locator('#rwPend').innerText() === '' && count('ws_rw_add') === nr + 2, 'R7) 연결되면 자동으로 올라가고 대기 표시가 사라짐');
  await p.screenshot({ path: path.join(__dirname, 'shot_sb_rw.png'), fullPage: true });
  await p.locator('.rwim').first().click(); await p.locator('.rwv').waitFor();
  await p.click('.rwvf >> text="＋"');
  ok(/150%/.test(await p.locator('.rwvf b').innerText()) && await p.locator('.rwvf button >> text="이전"').isDisabled(), 'R8) 사진 크게 보기: 확대 · 첫 장이면 이전 막힘');
  await p.click('.rwvf >> text="다음"'); ok(/100%/.test(await p.locator('.rwvf b').innerText()), 'R9) 다음 사진으로 넘기면 100%로');
  await p.click('.rwvh >> text="닫기"'); ok(await p.locator('.rwv').count() === 0, 'R10) 닫기');
  await p.locator('.rwx').first().click();
  await p.waitForFunction(() => document.querySelectorAll('.rwt').length === 1);
  ok(count('ws_rw_delete') === 1, 'R11) ✕로 지움 (되묻기 뒤, 전 직원)');
  await p.evaluate(() => { window.run = () => Promise.reject(new Error('Failed to fetch')); });
  await p.locator('.rwadd input[type=file]').nth(1).setInputFiles({ name: 'c.jpg', mimeType: 'image/jpeg', buffer: fs.readFileSync(path.join(__dirname, 'gauge.jpg')) });
  await p.waitForFunction(() => rwJobs().length === 1 && rwJobs()[0].tries > 0);
  const n12 = count('ws_rw_add');
  await p.reload(); await p.waitForFunction(() => window.WS_OFFLINE && S.user);
  await p.evaluate(() => openRw());
  ok(await called('ws_rw_add', n12), 'R12) 앱을 닫았다 열어도 대기 사진이 남아 자동으로 올라감');
  await p.waitForFunction(() => document.querySelectorAll('.rwcap').length >= 1);
  await p.locator('.rwcap').first().click(); await p.locator('#rwEdCo').waitFor();
  await p.fill('#rwEdCo', '수정된업체'); await p.locator('.dialog .rwfl >> text="5F"').click();
  await p.click('.dialog .btn.pri');
  await p.waitForFunction(() => !document.querySelector('#rwEdCo') && /수정된업체/.test(document.querySelector('.rwcap').innerText));
  ok(count('ws_rw_update') === 1 && /수정된업체/.test(await p.locator('.rwcap').first().innerText()) && /5F/.test(await p.locator('.rwcap').first().innerText()), 'R13) 목록 문구 눌러 업체명·위치 수정');
  await p.locator('.rwim').first().click(); await p.locator('.rwv').waitFor();
  await p.click('.rwvh >> text="수정"'); await p.locator('#rwEdCo').waitFor();
  await p.fill('#rwEdCo', '뷰어수정업체'); await p.click('.dialog .btn.pri');
  await p.waitForFunction(() => document.querySelector('.rwvh') && /뷰어수정업체/.test(document.querySelector('.rwvh').innerText));
  ok(count('ws_rw_update') === 2 && /뷰어수정업체/.test(await p.locator('.rwvh').innerText()), 'R14) 크게 보기에서도 문구 수정 후 바로 반영');
  await p.click('.rwvh >> text="닫기"');
  await p.fill('#rwDay', '2025-10-15');
  const nr15 = count('ws_rw_add');
  await p.locator('.rwadd input[type=file]').nth(1).setInputFiles({ name: 'old.jpg', mimeType: 'image/jpeg', buffer: fs.readFileSync(path.join(__dirname, 'gauge.jpg')) });
  ok(await called('ws_rw_add', nr15), 'R15a) 15일 이전 과거 날짜 사진 저장');
  await p.waitForFunction(() => document.querySelector('.csacc.whmo') && /2025년 10월/.test(document.querySelector('.csacc.whmo').innerText));
  ok(await p.locator('.csacc.whmo').first().getAttribute('aria-expanded') === 'false', 'R15b) 15일 이전 사진은 월별 아코디언(접힘)으로 묶임');
  await p.locator('.csacc.whmo').first().click();
  await p.waitForFunction(() => document.querySelector('.csacc.rwsub') && /2025-10-15/.test(document.querySelector('.csacc.rwsub').innerText));
  ok(await p.locator('.csacc.whmo').first().getAttribute('aria-expanded') === 'true', 'R15c) 월별 아코디언 펼치면 해당 월 일자·사진 표시');
  const prBoth = await p.evaluate(() => { window.__pr = window.print; window.print = () => {}; $('print').innerHTML = ''; rwPrint(); window.print = window.__pr; return $('print').innerText; });
  ok(/2025-10-15/.test(prBoth) && /2장/.test(prBoth), 'R16a) 인쇄: 펼쳐진 최근 날짜와 월별 날짜 모두 포함');
  await p.locator('.csacc.whmo').first().click();
  await p.waitForFunction(() => document.querySelector('.csacc.whmo').getAttribute('aria-expanded') === 'false');
  const prOne = await p.evaluate(() => { window.__pr = window.print; window.print = () => {}; $('print').innerHTML = ''; rwPrint(); window.print = window.__pr; return $('print').innerText; });
  ok(!/2025-10-15/.test(prOne) && /1장/.test(prOne), 'R16b) 인쇄: 접힌 월의 날짜는 인쇄에서 제외');
  await p.locator('#rwRes > .csacc').first().click();
  await p.waitForFunction(() => document.querySelector('#rwRes > .csacc').getAttribute('aria-expanded') === 'false');
  const prNone = await p.evaluate(() => { window.__pr = window.print; let c = 0; window.print = () => { c++; }; $('print').innerHTML = ''; rwPrint(); window.print = window.__pr; return { c, html: $('print').innerHTML }; });
  ok(prNone.c === 0 && prNone.html === '', 'R16c) 인쇄: 펼쳐진 날짜가 없으면 인쇄하지 않고 안내');
  await p.locator('#rwRes > .csacc').first().click();
  await p.locator('.csacc.whmo').first().click();
  const rwBtns = await p.locator('#rwBar button').allInnerTexts();
  ok(rwBtns.length === 3 && /뒤로/.test(rwBtns[0]) && rwBtns[1].trim() === '저장' && /인쇄 A4/.test(rwBtns[2]), 'R17a) 하단 줄: 뒤로(왼) · 저장 · 인쇄 A4(오른쪽 하단) 순서');
  const [rwdl] = await Promise.all([p.waitForEvent('download'), p.click('#rwSaveB')]);
  ok(/위험작업신청서\.pdf$/.test(rwdl.suggestedFilename()), 'R17b) 하단 [저장] 클릭 시 펼쳐진 날짜 PDF 내려받기 ' + rwdl.suggestedFilename());
  await p.screenshot({ path: path.join(__dirname, 'shot_sb_rw.png'), fullPage: true });


  // ── 주간/야간 작업내역 (결정 240) ──
  await p.evaluate(() => openWh()); await p.waitForFunction(() => S.wh && S.wh.d.list);
  const wjpg = fs.readFileSync(path.join(__dirname, 'gauge.jpg'));
  const xjf = (n, x) => ({ name: n + '.jpg', mimeType: 'image/jpeg', buffer: Buffer.concat([wjpg, Buffer.from(x || n)]) });
  ok(await p.locator('.whf .rwfl').count() === 11 && await p.locator('.whck input').count() === 2 && await p.locator('.whpc input[type=file]').count() === 8 && await p.locator('#whBar button').count() >= 3, 'W1) 주간작업: 위치 버튼 11개 · 파트 체크 2 · 사진 칸 4개(전 2·후 2, 카메라·파일) · 아래 줄(뒤로·인쇄·PDF·저장)');
  await p.locator('.whck input').first().check(); await p.click('.whf .rwfl >> text="2F"');
  await p.locator('.whf textarea').first().fill('복도 조명 안정기 교체');
  await p.locator('.whpc').nth(0).locator('input[type=file]').nth(1).setInputFiles([xjf('a1')]); await p.locator('.whpc').nth(2).locator('input[type=file]').nth(1).setInputFiles([xjf('a2')]);
  await p.waitForFunction(() => S.wh.d.f.before.length === 2 && S.wh.d.f.before.every(Boolean));
  ok((await p.locator('.whdp .whpc h4').allInnerTexts()).join() === '작업 전 1,작업 후 1,작업 전 2,작업 후 2' && await p.locator('.whdpr').count() === 2 && await p.locator('.whdp > .whdpa .whadd').count() === 1 && await p.evaluate(() => getComputedStyle(document.querySelectorAll('.whdpr')[1]).borderTopStyle) === 'solid', 'W1a) 주간 사진: 작업 전·후 짝 2줄 · 짝 사이 구분선 · 아래 ＋ 칸');
  await p.screenshot({ path: path.join(__dirname, 'shot_sb_wh_day_m.png'), fullPage: true });
  await p.locator('.whmat input').nth(0).fill('안정기 32W'); await p.locator('.whmat input').nth(1).fill('2'); await p.locator('.whmat input').nth(2).fill('개');
  const xwu = UPLOADS.length, xnsave = count('ws_dw_save');
  await p.click('#whBar .btn.pri'); await p.waitForFunction(() => !S.wh.d.busy && S.wh.d.list.length === 1);
  const xwa = last('ws_dw_save').a.p_d, xwup = UPLOADS.slice(xwu);
  ok(count('ws_dw_save') === xnsave + 1 && xwup.length === 2 && xwup.every(u => /^dw_photo\/\d{4}-\d{2}\/[a-z0-9]+\.jpg$/.test(u.p)) && xwa.before.length === 2 && xwa.before[0].file.path === xwup[0].p && !('data' in xwa.before[0]) && xwa.after.length === 0 &&
    xwa.parts[0] === '전기방재' && xwa.floor === '2F' && xwa.mats[0].n === '안정기 32W' && xwa.mats[0].u === '개', 'W2) 저장: 사진 2장 버킷 dw_photo/ 에 올림 · 파트·위치·자재 줄을 함께 넘김');
  ok(await p.locator('.whrow').count() === 1 && await p.evaluate(() => !S.wh.d.f.id && !S.wh.d.f.before.length && !S.wh.d.f.content), 'W3) 저장 뒤 빈 양식 · 목록에 한 줄');
  await p.locator('.whrow').click(); await p.waitForFunction(() => S.wh.d.f.id && S.wh.d.f.before.length === 2);
  await p.locator('.whpc').nth(0).locator('.whbs input').setInputFiles([xjf('c1')]);
  await new Promise(r => setTimeout(r, 800));
  ok(await p.evaluate(() => S.wh.d.f.before.length) === 2 && await p.evaluate(() => !!S.wh.d.f.before[0].data), 'W4) 작업 전 사진은 2칸 (이미 찬 칸에 다시 고르면 바꿈)');
  const xnu2 = UPLOADS.length; await p.click('#whBar .btn.pri'); await p.waitForFunction(() => !S.wh.d.busy && !S.wh.d.dirty);
  ok(UPLOADS.length === xnu2 + 1 && !!last('ws_dw_save').a.p_d.before[0].file && !!last('ws_dw_save').a.p_d.before[1].id && last('ws_dw_save').a.p_d.id === 'WS-WD-1' && WD.length === 1, 'W5) 고쳐 저장: 있던 사진은 번호만, 바꾼 사진 1장만 올림 · 같은 번호로 덮어씀');
  await p.locator('.whrow').click(); await p.waitForFunction(() => S.wh.d.f.id && S.wh.d.f.before.length === 2);
  await p.locator('.whx').first().click(); ok(await p.evaluate(() => S.wh.d.f.before.filter(Boolean).length) === 1 && /저장 안 함/.test(await p.locator('#whState').innerText()), 'W6) 사진 ✕ (되묻기 뒤) → 「저장 안 함」');
  await p.screenshot({ path: path.join(__dirname, 'shot_sb_wh_day.png'), fullPage: true });
  await p.locator('.whdpa .whadd').click(); await p.locator('.whdpa .whadd').click();
  ok(await p.locator('.whdpr').count() === 4 && await p.locator('.whdpa').count() === 0, 'W6a) 주간 ＋ 칸: 짝(작업 전·후)이 하나씩 늘고 4짝에서 사라짐');
  const xdv = p.viewportSize(); await p.setViewportSize({ width: 1100, height: 900 });
  const xdp = await p.evaluate(() => { const r = [...document.querySelectorAll('.whdpr')].map(e => e.getBoundingClientRect()); return Math.abs(r[0].top - r[1].top) < 3 && r[1].left > r[0].right && r[2].top > r[0].bottom - 2 && getComputedStyle(document.querySelectorAll('.whdpr')[1], '::before').borderLeftStyle === 'solid'; });
  await p.locator('.whdp').screenshot({ path: path.join(__dirname, 'shot_sb_wh_day_pc.png') }); await p.setViewportSize(xdv);
  ok(xdp, 'W6b) PC: 한 줄에 두 짝 · 가운데 세로 구분선 · 셋째 짝은 다음 줄');
  await p.evaluate(() => whPrint()); await new Promise(r => setTimeout(r, 400));
  ok(await p.evaluate(() => $('print').querySelectorAll('.pg').length) === 1 && /안정기 32W/.test(await p.evaluate(() => $('print').innerText)) && await p.evaluate(() => $('print').querySelectorAll('.cell').length) === 1, 'W7) 주간 인쇄: 1쪽 · 사진은 있는 것만 · 사용자재 표');
  await p.click('.seg >> text="야간작업"'); await p.waitForFunction(() => S.wh.n.list);
  ok(await p.locator('.whf').count() === 1 && await p.locator('button >> text="신규작성"').count() === 1 && await p.evaluate(() => !S.wh.n.f.id), 'W8) 야간작업 탭: 열면 바로 빈 신규작성 양식');
  await p.click('button >> text="신규작성"');
  await p.locator('.whf input.inp[maxlength="30"]').first().fill('OO인테리어'); await p.click('.whf .rwfl >> text="3F"'); await p.locator('.whf textarea').first().fill('매장 천장 방염 도장');
  for (let i = 0; i < 5; i++) {   // 파일 버튼은 칸마다 한 장 (여러 장 고르기는 일부 휴대폰에서 「불러올 수 없음」)
    if (i >= 2) await p.locator('.whsec').nth(0).locator('.whadd').click();
    await p.locator('.whsec').nth(0).locator('.whpc').nth(i).locator('input[type=file]').nth(1).setInputFiles([xjf('n' + (i + 1))]);
    await p.waitForFunction(n => S.wh.n.f.photos.length === n, i + 1);
  }
  const xfc = p.locator('.whsec').nth(1).locator('.whpc').nth(0);   // 방염집기 1: 집기·서류 칸마다 [파일]은 칸 아래 (.whbs)
  await xfc.locator('.whbs input').nth(0).setInputFiles([xjf('f1')]);
  await p.waitForFunction(() => S.wh.n.f.photos.length === 5 && S.wh.n.f.fire.length === 1);
  const xn0 = count('ws_dn_save'); await p.evaluate(() => whSave());
  ok(count('ws_dn_save') === xn0 && await toast('방염집기 1에 방염서류 사진도 넣어 주세요'), 'W8a) 방염집기 한쪽 사진만 있으면 저장 막고 안내');
  await xfc.locator('.whbs input').nth(1).setInputFiles([xjf('f2')]);
  await p.waitForFunction(() => S.wh.n.f.fire.length === 2 && S.wh.n.f.fire[1]);
  const xs0 = p.locator('.whsec').nth(0), xcnt = () => xs0.locator('.whpc').count();
  ok(await xcnt() === 5 && await p.locator('.whsec').nth(1).locator('.whpc').count() === 2, 'W8b) 야간: 현장 사진 5장 → 칸 5개 · 방염집기는 빈 칸 2개 (처음 2칸) · 한 곳에 사진 입력 2개');
  ok(await xs0.locator('.whplus').count() === 0 && await xs0.locator('.whg > .whadd').count() === 1, 'W8e) 현장 사진 ＋는 아래 줄이 아니라 마지막 칸 다음 칸');
  await xs0.screenshot({ path: path.join(__dirname, 'shot_sb_wh_photos.png') });
  await xs0.locator('.whadd').click(); const x6 = await xcnt();
  for (let i = 0; i < 14; i++) await xs0.locator('.whadd').click();
  ok(x6 === 6 && await xcnt() === 20 && await xs0.locator('.whadd').count() === 0, 'W8c) ＋ 칸: 칸이 하나씩 늘고 20칸에서 사라짐');
  const xvp = p.viewportSize(); await p.setViewportSize({ width: 1100, height: 900 });
  const xpc = await p.evaluate(() => { const g = document.querySelector('.whfg'), q = g.querySelector('.whpc'), t = q.querySelectorAll('.whfp'); return { cols: getComputedStyle(g).gridTemplateColumns.split(' ').length, side: Math.abs(t[0].getBoundingClientRect().top - t[1].getBoundingClientRect().top) < 3 && t[1].getBoundingClientRect().left > t[0].getBoundingClientRect().left }; });
  const xfs = p.locator('.whsec').nth(1), xfa = await p.evaluate(() => { const g = document.querySelector('.whfg'), a = g.querySelector('.whadd'), c = g.querySelectorAll('.whpc'); return a && !g.parentNode.querySelector('.whplus') && a.getBoundingClientRect().top > c[1].getBoundingClientRect().bottom - 2 && Math.abs(a.getBoundingClientRect().left - c[0].getBoundingClientRect().left) < 3 && /방염집기 추가/.test(a.innerText); });
  await xfs.screenshot({ path: path.join(__dirname, 'shot_sb_wh_fire.png') });
  ok(xfa, 'W8f) PC 방염집기: ＋ 칸은 아래 긴 줄이 아니라 다음 줄 왼쪽 칸');
  await xfs.locator('.whadd').click(); ok(await xfs.locator('.whpc').count() === 3, 'W8g) 방염집기 ＋ 칸 누르면 3곳');
  ok(await p.evaluate(() => { const c = document.querySelectorAll('.whfg > .whpc'); return getComputedStyle(c[1], '::after').borderLeftStyle === 'solid' && getComputedStyle(c[2], '::before').borderTopStyle === 'solid' && getComputedStyle(c[1], '::before').display === 'none'; }), 'W8h) PC 방염집기: 가운데 세로 구분선 · 다음 줄 위 가로 구분선');
  await xfs.screenshot({ path: path.join(__dirname, 'shot_sb_wh_fire.png') });
  await p.setViewportSize(xvp);
  ok(xpc.cols === 4 && xpc.side,'W8d) PC: 사진 4열 (방염집기 한 곳 = 2칸, 집기사진|방염서류 가로 나란히)');
  ok(await p.evaluate(() => whPages('n').split('class="pg"').length - 1) === 3, 'W9) 야간 쪽 수: 내용+현장 사진 · 각서 · 방염서류 1장 = 3쪽 (각서 없으면 「미첨부」 쪽)');
  await p.evaluate(() => whPrint()); await new Promise(r => setTimeout(r, 400));
  ok(/각서 미첨부/.test(await p.evaluate(() => $('print').innerText)) && await p.evaluate(() => $('print').querySelectorAll('.fa img,.fb img').length) === 2, 'W10) 인쇄: 각서 미첨부 표시 · 방염집기 한 곳이 한 쪽(집기사진 + 방염서류)');
  const xpl = p.locator('.whsec').nth(2);
  ok(await xpl.locator('.whpc').count() === 1 && await xpl.locator('.whg > .whadd').count() === 1 && await xpl.locator('.whplus').count() === 0 && await p.locator('.whf input[multiple]').count() === 0, 'W10a) 각서: 1칸 + 오른쪽 ＋ 칸 · 파일 버튼은 한 장씩(여러 장 고르기 없음)');
  await xpl.locator('.whadd').click(); ok(await xpl.locator('.whpc').count() === 2, 'W10b) 각서 ＋ 칸 누르면 2칸');
  ok(await p.locator('.whst').count() === 0 && !/식당가/.test(await p.locator('.whf').innerText()) && await p.locator('.cltabs [role=tab]').count() === 3, 'W10j) 야간작업 탭에는 식당가 점검 칸 없음 · 탭 3개 (결정 358)');
  await p.locator('.whsec').nth(2).screenshot({ path: path.join(__dirname, 'shot_sb_wh_pledge.png') });
  const xnn = UPLOADS.length; await p.click('#whBar .btn.pri'); await p.waitForFunction(() => !S.wh.n.busy && S.wh.n.list.length === 1);
  const xna = last('ws_dn_save').a.p_d, xnup = UPLOADS.slice(xnn);
  ok(xnup.length === 7 && xnup.every(u => /^dw_photo\//.test(u.p)) && xna.co === 'OO인테리어' && xna.floor === '3F' && xna.photos.length === 5 && xna.fire.length === 2 && xna.pledge.length === 0 && !('rest' in xna), 'W11) 야간 저장: 현장 5 · 방염집기 2 · 각서 0 → 버킷 dw_photo/ 에 7장 · 식당가(rest)는 안 보냄 = 옛 칸 그대로');
  ok(!/각서 없음/.test(await p.locator('.whrow').first().innerText()) , 'W12) 목록: 「각서 없음」 표시 없음');
  await p.screenshot({ path: path.join(__dirname, 'shot_sb_wh_night.png'), fullPage: true });
  await p.locator('.whrow').click(); await p.waitForFunction(() => S.wh.n.f.id);
  await p.locator('.whsec').nth(2).locator('.whpc').nth(0).locator('input[type=file]').nth(1).setInputFiles([xjf('p1')]);
  await p.waitForFunction(() => S.wh.n.f.pledge.length === 1);
  await p.locator('.whim').first().click(); await p.locator('.rwv').waitFor(); await p.click('.rwvh >> text="닫기"');
  await p.click('.whdel'); await p.waitForFunction(() => S.wh.n.f && !S.wh.n.f.id && !S.wh.n.f.photos.length);
  ok(WN.length === 0 && count('ws_dn_delete') === 1, 'W13) 이 작업 삭제 (되묻기 뒤) · 사진 크게 보기 열고 닫기');
  // ── 야간 식당가 점검 탭 (결정 358) ──
  await p.click('.seg >> text="야간 식당가 점검"'); await p.waitForFunction(() => S.wh.tab === 'r' && S.wh.r.list);
  const xrs = p.locator('.whf .whsec').first();
  ok(await xrs.locator('.whpc').count() === 2 && (await xrs.locator('.whpc h4').allInnerTexts()).join() === '사진 1,사진 2' && /2 \/ 30/.test(await xrs.locator('.whadd').innerText()) &&
    await p.locator('.whf input[placeholder="매장명 입력"]').count() === 0 && !/가스누설경보기|주방전경|매장 추가/.test(await p.locator('.whf').innerText()), 'WR1) 식당가 탭: 사진 1·2 두 칸 + ＋(2 / 30) · 매장명·가스누설경보기·주방전경·매장 추가 없음');
  ok(await xrs.locator('.whbs input[multiple]').count() === 2 && await xrs.locator('.dfph input[multiple]').count() === 0, 'WR2) [파일]은 여러 장 고르기 · [카메라]는 한 장');
  const xr0 = count('ws_dr_save'); await p.evaluate(() => whSave()); ok(count('ws_dr_save') === xr0 && await toast('사진을 한 장 이상 넣어 주세요'), 'WR3) 사진 없으면 저장 막음');
  await xrs.locator('.whpc').nth(1).locator('.whbs input').setInputFiles(['a', 'b', 'c', 'd'].map(n => xjf('r' + n)));
  await p.waitForFunction(() => S.wh.r.f.pics.filter(Boolean).length === 4);
  ok(await p.evaluate(() => !S.wh.r.f.pics[0] && S.wh.r.f.pics.length === 5) && await xrs.locator('.whpc').count() === 5 && /5 \/ 30/.test(await xrs.locator('.whadd').innerText()), 'WR4) 사진 2의 [파일]에서 4장 → 사진 2~5에 차례로 · 칸이 5칸으로 늘어남');
  await xrs.locator('.whpc').nth(0).locator('.whbs input').setInputFiles(['e', 'f'].map(n => xjf('r' + n)));
  await p.waitForFunction(() => S.wh.r.f.pics.filter(Boolean).length === 6);
  ok(await p.evaluate(() => S.wh.r.f.pics.length === 6 && S.wh.r.f.pics.every(Boolean)), 'WR5) 사진 1에서 2장 → 사진 1 + 다음 빈 칸(사진 6), 찬 칸은 건너뜀');
  for (let i = 0; i < 30; i++) { if (!(await xrs.locator('.whadd').count())) break; await xrs.locator('.whadd').click(); }
  ok(await xrs.locator('.whpc').count() === 30 && await xrs.locator('.whadd').count() === 0, 'WR6) ＋ 칸: 30칸에서 사라짐');
  await xrs.locator('.whpc').nth(28).locator('.whbs input').setInputFiles(['g', 'h', 'i'].map(n => xjf('r' + n)));
  await p.waitForFunction(() => S.wh.r.f.pics[29]); ok(await p.evaluate(() => S.wh.r.f.pics.length === 30) && await toast('사진은 30장까지 넣을 수 있습니다'), 'WR7) 30칸 넘는 사진은 안 넣고 안내');
  await p.locator('.whf textarea').fill('3층 경보기 점검등 꺼짐');
  ok(await p.evaluate(() => whPages('r').split('class="pg"').length - 1) === 2 && /사진 30/.test(await p.evaluate(() => whPages('r'))), 'WR8) 인쇄: 한 쪽 6장 → 8장이면 2쪽 · 사진 번호표');
  await p.screenshot({ path: path.join(__dirname, 'shot_sb_wh_rest.png'), fullPage: true });
  const xru = UPLOADS.length; await p.click('#whBar .btn.pri'); await p.waitForFunction(() => !S.wh.r.busy && S.wh.r.list.length === 1);
  const xra = last('ws_dr_save').a.p_d;
  ok(Array.isArray(xra.cold) && xra.cold.length === 0, 'WR9a) 냉동창고 판넬 칸이 비어도 저장됨');
  ok(xra.pics.length === 8 && UPLOADS.length - xru === 8 && xra.note === '3층 경보기 점검등 꺼짐' && /사진 8장/.test(await p.locator('.whrow').first().innerText()), 'WR9) 저장: 빈 칸 빼고 8장 올림 · 목록 「사진 8장」');
  await p.locator('.whrow').click(); await p.waitForFunction(() => S.wh.r.f.id); await p.click('.whdel'); await p.waitForFunction(() => !S.wh.r.f.id);
  ok(WR.length === 0, 'WR10) 식당가 점검 삭제');
  ok(await p.locator('.whf .whsec').count() === 2 && /5층 냉동창고 판넬/.test(await p.locator('.whf .whsec').nth(1).innerText()) && await p.locator('.whf .whsec').nth(1).locator('input[multiple]').count() === 2, 'WR12) 식당가 사진 아래 5층 냉동창고 판넬 칸 (2칸 · 파일 여러 장)');
  await p.locator('.whf .whsec').nth(1).locator('.whbs input').first().setInputFiles(['c1', 'c2', 'c3'].map(n => xjf('r' + n)));
  await p.waitForFunction(() => S.wh.r.f.cold.length === 3);
  ok(await p.evaluate(() => { const t = whPages('r'); return t.split('class="pg"').length === 2 && t.includes('5층 냉동창고 판넬'); }), 'WR13) 인쇄: 판넬 사진 제목으로 따로');
  await p.screenshot({ path: path.join(__dirname, 'shot_sb_wh_rest.png'), fullPage: true });
  await p.evaluate(() => whSave()); await p.waitForFunction(() => !S.wh.r.busy && !S.wh.r.dirty);
  ok(last('ws_dr_save').a.p_d.cold.length === 3 && last('ws_dr_save').a.p_d.cold.every(x => x.file) && last('ws_dr_save').a.p_d.pics.length === 0, 'WR14) 판넬 사진만으로 저장 · 올림');
  await p.evaluate(() => whTab('d')); await p.evaluate(() => { S.wh.d.f = whNew('d'); S.wh.d.dirty = false; render(); });
  for (const x of ['4F', '3F', '5F', '5F']) await p.click('.whf .rwfl >> text="' + x + '"');
  ok(await p.evaluate(() => S.wh.d.f.floor) === '3F, 4F' && await p.locator('.whf .rwfl.on').count() === 2, 'WR15) 작업위치 여러 개 · 층 순서 · 다시 누르면 빠짐');
  await p.evaluate(() => { S.wh.d.f = whNew('d'); S.wh.d.dirty = false; whTab('r'); });
  const xrv = p.viewportSize(); await p.setViewportSize({ width: 375, height: 800 });
  ok(await p.evaluate(() => { const t = [...document.querySelectorAll('.cltabs [role=tab]')]; return t.every(b => b.scrollWidth <= b.clientWidth + 1 && b.getBoundingClientRect().height < 60); }), 'WR11) 휴대폰: 탭 3개 글자가 넘치지 않음');
  await p.locator('.cltabs').screenshot({ path: path.join(__dirname, 'shot_sb_wh_tabs_m.png') });
  await p.setViewportSize(xrv);
  await p.click('.seg >> text="주간작업"'); await p.locator('.whrow').click(); await p.waitForFunction(() => S.wh.d.f.id);
  await p.click('.whdel'); await p.waitForFunction(() => !S.wh.d.f.id);
  ok(WD.length === 0 && await p.locator('.whrow').count() === 0, 'W14) 주간작업 삭제 → 목록에서 사라짐 · 새 양식으로');
  ok(await p.evaluate(() => JSON.stringify(whWeek('2026-11-24'))) === '["2026-11-22","2026-11-28"]', 'W15) 주(일~토) 계산');
  WD.push({ id: 'X2', day: '2026-11-24', parts: ['기계건축'], workers: 'a', floor: '2F', content: '새 작업', mats: [], note: '', before: [], after: [] },
    { id: 'X1', day: '2026-11-03', parts: ['전기방재'], workers: 'a', floor: 'B1', content: '옛 작업', mats: [], note: '', before: [], after: [] },
    { id: 'X3', day: '2026-10-05', parts: ['전기방재'], workers: 'a', floor: '1F', content: '지난달', mats: [], note: '', before: [], after: [] });
  await p.evaluate(() => whLoad('d')); await p.waitForFunction(() => S.wh.d.list.length === 3);
  ok(await p.locator('.csacc.whmo').count() === 2 && await p.locator('.csacc.whwk').count() === 2 && await p.locator('.whrow').count() === 1, 'W16) 목록 아코디언: 월 2 · (펼친 달의) 주 2 · 가장 최근 주만 펼침 → 1줄');
  await p.locator('.csacc.whwk').nth(1).click(); ok(await p.locator('.whrow').count() === 2, 'W17) 주 머리줄 누르면 펼침');
  await p.click('button >> text="주간보고작성"'); await p.locator('.whrep').waitFor();
  await p.evaluate(() => { window.loadExcelJs = async () => {}; window.whExcel = async (l, f, t, ps) => { window.XR = { n: l.map(x => x.id), f, t, ps }; }; });
  await p.locator('.whrep input[type=date]').fill('2026-11-25'); await p.locator('.whrep .whck input').nth(1).check();
  await p.click('.whrep >> text="엑셀 저장"'); await p.waitForFunction(() => window.XR);
  const xrr = await p.evaluate(() => window.XR);
  ok(xrr.f === "2026-11-22" && xrr.t === "2026-11-28" && xrr.n.join() === "X2" && xrr.ps.length === 2, 'W18) 주간보고: 기준일 주(일~토)·고른 파트의 작업만 엑셀 만들기에 넘김');
  // 개선 1: 사진 삭제 후 같은 파일 재등록 허용
  await p.evaluate(() => { S.wh.d.f = whNew('d'); S.wh.d.keys = []; S.wh.d.dirty = false; render(); });
  const xre = xjf('re1', 'same-content');
  await p.locator('.whpc').nth(0).locator('.whbs input').setInputFiles([xre]);
  await p.waitForFunction(() => !!S.wh.d.f.before[0]);
  await p.locator('.whx').first().click();
  await p.waitForFunction(() => !S.wh.d.f.before[0]);
  await p.locator('.whpc').nth(1).locator('.whbs input').setInputFiles([xre]);
  await p.waitForFunction(() => !!S.wh.d.f.after[0]);
  ok(await p.evaluate(() => !!S.wh.d.f.after[0] && !S.wh.d.f.before[0]), 'W19) 사진 지운 뒤 같은 파일을 다른 칸에 다시 넣어도 중복 차단 없이 등록됨');
  // 개선 2: 주간작업 수정 모드 배너 · 새 작업 쓰기 / 신규작성 버튼
  await p.evaluate(() => { S.wh.d.dirty = false; });
  await p.locator('.whrow').first().click(); await p.waitForFunction(() => S.wh.d.f.id === 'X2');
  ok(await p.locator('.whmode').count() === 1 && /기존 작업 수정 중/.test(await p.locator('.whmode').innerText()) && await p.locator('button:has-text("신규작성")').count() === 1, 'W20) 주간작업 수정 중 배너 + 새 작업 쓰기 · 신규작성 버튼 표시');
  await p.screenshot({ path: path.join(__dirname, 'shot_wh_edit_mode.png'), fullPage: true });
  await p.click('.whmode button:has-text("새 작업 쓰기")'); await p.waitForFunction(() => !S.wh.d.f.id);
  ok(await p.locator('.whmode').count() === 0 && await p.evaluate(() => !S.wh.d.f.id && !S.wh.d.dirty), 'W20a) 「새 작업 쓰기」 클릭 시 빈 양식으로 초기화');
  // 개선 3: 대량 사진 저장 진행 상태 표시 + 실패 시 이미 올린 사진 유지 후 이어 올리기
  await p.evaluate(() => { whTab('r'); S.wh.r.f = whNew('r'); S.wh.r.keys = []; S.wh.r.dirty = false; render(); });
  await p.locator('.whf .whsec').first().locator('.whpc').nth(0).locator('.whbs input').setInputFiles(['p1', 'p2', 'p3'].map(n => xjf('res_' + n)));
  await p.waitForFunction(() => S.wh.r.f.pics.filter(Boolean).length === 3);
  await p.evaluate(() => { window._progs = []; const _orig = whState; window._whObs = new MutationObserver(() => { const t = ($('whState') || {}).innerText || ''; if (t && window._progs[window._progs.length - 1] !== t) window._progs.push(t); }); window._whObs.observe($('app'), { subtree: true, childList: true, characterData: true }); });
  UP_FAIL_ONCE = 2; const xru0 = UPLOADS.length;
  await p.click('#whBar .btn.pri'); await p.waitForFunction(() => !S.wh.r.busy);
  const kept1 = await p.evaluate(() => S.wh.r.f.pics.filter(p => p && p.file).length);
  ok(UPLOADS.length === xru0 + 1 && kept1 === 1 && await p.evaluate(() => S.wh.r.dirty), 'W21) 2번째 사진 업로드 실패 시 이미 올린 1장은 유지되고 저장 안 함 상태 유지');
  await p.click('#whBar .btn.pri'); await p.waitForFunction(() => !S.wh.r.busy && !S.wh.r.dirty);
  const progs = await p.evaluate(() => { window._whObs.disconnect(); return window._progs; });
  ok(UPLOADS.length === xru0 + 3 && last('ws_dr_save').a.p_d.pics.length === 3 && progs.some(t => /사진 올리는 중 \(\d+\/\d+\)/.test(t)), 'W22) 재시도 시 앞 1장은 건너뛰고 나머지 2장만 이어 올림 + 진행 상태 표시 (' + progs.join(' -> ') + ')');
  WD.length = 0; WR.length = 0;
  // ── 계량기 검침 (결정 414) ──
  await p.evaluate(() => go('inspect'));
  const mrows = await p.locator('.wrap.list .row').allInnerTexts(), mi = mrows.findIndex(x => /열화상/.test(x));
  ok(/계량기 검침/.test(mrows[mi + 1]), 'M1) 점검: 「계량기 검침」이 열화상 바로 아래');
  await p.evaluate(() => openMeter()); await p.locator('.wrap.list .row').first().click(); await p.waitForFunction(() => S.view === 'mt' && S.mt.stores);
  const eMetaCol = await p.evaluate(() => { const el = document.querySelector('.mtn-b .mtmeta'); return el ? getComputedStyle(el).color : ''; });
  ok(await p.evaluate(() => !S.mt.list) && await p.locator('#mtq').count() === 0 && await p.locator('.mtpad').count() === 0 && await p.locator('.mtn-b').count() === 1 && await p.locator('.mtnote input').count() === 1 && await p.locator('.mtcam-row .dfcam').count() === 1 && await p.locator('.mtcam-row .mtfile').count() === 1 && eMetaCol === 'rgb(255, 255, 255)', 'M2) 전기: 첫 화면 입력·카메라+파일첨부 나란히·배율/종류 흰색·특이사항 입력칸');
  await p.click('button:has-text("매장 관리")');
  ok(await p.locator('.mtmgr-mulw small', { hasText: '배율입력' }).count() === 1 && await p.locator('.mtmgr-kind').count() === 1 && await p.locator('.mtmgr-note').count() === 1, 'M15) 전기 매장 관리: 배율입력·일반/비상·특이사항 입력칸');
  await p.locator('.mtmgr-fl').first().selectOption('B1F');
  await p.locator('.mtmgr-nm').first().fill('예시매장');
  await p.locator('.mtmgr-mul').first().fill('40');
  await p.locator('.mtmgr-kind').first().selectOption('일반');
  await p.locator('.mtmgr-note').first().fill('EPS실 2번');
  await p.click('.nwbar .btn.pri'); await p.waitForFunction(() => !S.mt.mgr && !S.mt.busy);
  ok(await p.evaluate(() => !S.mt.list && S.mt.stores[0].note === 'EPS실 2번'), 'M15-a) 전기 매장 관리 저장 후 입력 화면 복귀 · 특이사항 반영');
  ok(await p.locator('.dfph.no-photo').count() === 1 && /사진이 입력되지 않았습니다/.test(await p.locator('.mtph-warn').first().innerText()), 'M20-0) 사진 미입력 시 붉은색 강조 · 안내문구');
  await p.locator('.mtc').first().locator('input[type=file]').first().setInputFiles([xjf('h1')]);
  await p.locator('#mtv').fill('12512'); await p.click('.dialog .btn.pri');
  ok(await p.locator('.mtphdel').count() === 1 && /사진이 저장되지 않았습니다/.test(await p.locator('.mtph-warn').first().innerText()), 'M20-a) 찍은 사진 옆에 사진 지우기 단추 · 저장 전 안내문구');
  await p.locator('.mtphdel').first().click();
  ok(await p.locator('.mtphdel').count() === 0 && await p.evaluate(() => !S.mt.stores[0].meters[0].photo), 'M20) 사진 지우기 단추로 사진 비움');
  await p.locator('.mtc').first().locator('input[type=file]').first().setInputFiles([xjf('h1')]);
  await p.locator('#mtv').fill('12512'); await p.click('.dialog .btn.pri');
  await p.locator('.mtc').first().locator('input.mtv[data-f=prev]').fill('12500');
  ok(await p.locator('.mtuse .mtuse-in').first().inputValue() === '480', 'M16) 전기: 사용량 = (금월-전월) × 배율 (12×40=480)');
  await p.locator('.mtuse .mtuse-in').first().fill('500');
  ok(await p.evaluate(() => mtExcelModel().items[0].use === 500), 'M16-a) 전기: 사용량 직접 수정 반영');
  await p.locator('.mtuse .mtuse-in').first().fill('');
  await p.locator('.mtuse .mtuse-in').first().blur();
  const mu = UPLOADS.length;
  await p.click('.nwbar .btn.pri'); await p.waitForFunction(() => S.mt.saved && !S.mt.dirty);
  const ms = last('ws_mt_save').a.p_d;
  ok(UPLOADS.length === mu + 1 && ms.stores[0].meters[0].v === '12512' && ms.stores[0].meters[0].mul === '40' && ms.stores[0].note === 'EPS실 2번' && ms.stores[0].meters[0].photo.file && await p.evaluate(() => !S.mt.list), 'M3) 전기: 사진·배율·특이사항 저장 · 입력 화면 유지');
  await p.evaluate(() => { S.mt.stores[0].meters[0].prev = '12512'; render(); });
  ok(await p.locator('.mtc.low').count() === 1 && /전월과 같은 값입니다/.test(await p.locator('.mtc.low .mtlow').innerText()), 'M24) 전기: 전월과 같거나 작으면 경고');
  await p.evaluate(() => { S.mt.stores[0].meters[0].prev = '12500'; render(); });
  const xm = await p.evaluate(() => mtExcelModel());
  ok(/수검침 매장 전력사용량/.test(xm.title) && xm.items.length === 1 && xm.items[0].floor === 'B1F' && xm.items[0].mul === 40 && xm.items[0].use === 480 && xm.items[0].note === 'EPS실 2번', 'M4) 전기 엑셀 모델 = 층·구분·배율·종류·지침·사용량·특이사항');
  await p.evaluate(() => openMt('water')); await p.waitForFunction(() => S.mt.kind === 'water' && S.mt.stores);
  await p.evaluate(() => { S.mt.stores[0].name = '예시매장'; mtTouch(0); render(); });
  ok(await p.evaluate(() => !S.mt.list) && await p.locator('button:has-text("PDF 저장")').count() === 0 && await p.locator('button:has-text("PDF 보기")').count() === 0 && await p.locator('label:has-text("파일")').count() === 0 && !(await p.locator('.mtsa').innerText()).includes('손가락으로 서명'), 'M13-a) 수도 첫 화면=입력 · PDF저장 버튼 없음 · 카메라전용 · 서명 안내문구 삭제');
  for (let i = 0; i < 3; i++) await p.locator('.mtc').nth(i).locator('input.mtv[data-f=v]').fill(String(100 + i));
  const wu = UPLOADS.length;
  await p.locator('.mtc').first().locator('input[type=file]').first().setInputFiles([xjf('h2')]); await p.click('.dialog .btn.pri');
  await p.locator('.mtpad').first().scrollIntoViewIfNeeded();
  await p.evaluate(() => { window.scrollBy(0, 200); mtSignSync(); });
  const mbx = await p.locator('.mtpad canvas.i').first().boundingBox();
  await p.mouse.move(mbx.x + 20, mbx.y + 40); await p.mouse.down(); await p.mouse.move(mbx.x + 30, mbx.y + 42, { steps: 2 }); await p.mouse.up();
  ok(await p.evaluate(() => !S.mt.stores[0].sign) && /짧은 터치는 무시/.test(await p.locator('.mtsa small').innerText()), 'M13-b) 짧은 터치 서명은 자동 지우고 무시');
  await p.mouse.move(mbx.x + 20, mbx.y + 40); await p.mouse.down(); await p.mouse.move(mbx.x + 200, mbx.y + 90, { steps: 8 }); await p.mouse.move(mbx.x + 280, mbx.y + 40, { steps: 8 }); await p.mouse.up();
  ok(await p.evaluate(() => !!S.mt.stores[0].sign) && await p.locator('.mtdel').count() === 0 && await p.locator('.mtadd').count() === 0 && await p.locator('.mth select').count() === 0 && await p.locator('.mtn-b').count() === 1 && await p.locator('.mtbrk').count() === 3 && await p.evaluate(() => !mtCard({ k: 'w01', name: 'a', meters: [], sign: null }, 0).includes('mtdel')), 'M13) 수도: 시안B 헤더·서명칸·고장 체크박스 · 계량기추가/드롭다운/매장삭제 제거');
  await p.click('.nwbar .btn.pri'); await p.waitForFunction(() => S.mt.saved && !S.mt.dirty && !S.mt.busy);
  const mw = last('ws_mt_save').a.p_d.stores[0];
  ok(UPLOADS.length === wu + 1 && !mw.signer && mw.sign.file && mw.meters.map(m => m.t).join() === '냉수,온수,환수' && mw.meters.every(m => m.photo === null), 'M5) 수도: 서명만 올리고 사진은 안 보냄');
  const mpg = await p.evaluate(() => mtPages());
  const fnOk = await p.evaluate(() => mtPdf.toString().includes("g.ym + '_수도계량기_검침표.pdf'") && mtExcel.toString().includes("md.ym + '_전기계량기_검침표.xlsx'"));
  ok(fnOk && /수도계량기 검침표/.test(mpg) && /<img src=/.test(mpg) && /mtp-hd/.test(mpg) && /전월냉수/.test(mpg) && /금월냉수/.test(mpg) && /전월온수/.test(mpg) && /금월온수/.test(mpg) && /전월환수/.test(mpg) && /금월환수/.test(mpg) && (mpg.match(/<th class="u">사용량<\/th>/g) || []).length === 3, 'M6) 수도 검침표 PC 스타일 · 전월/금월 냉·온·환 · 사용량 3열 · 서명 그림 · 년월 파일명');
  ok(await p.evaluate(() => !S.mt.list) && await p.locator('.mtc').count() === 3, 'M10) 저장해도 입력 화면 위치 유지');
  await p.click('button:has-text("목록 보기")');
  ok(await p.evaluate(() => S.view === 'mt' && S.mt.list) && await p.locator('.mtl tr:not(.mtfl)').count() === 2 && await p.locator('.mtl th').count() === 5 && await p.locator('.mtl .mtst-ok').count() >= 4 && await p.locator('.mtc').count() === 0, 'M23) 수도 목록 보기 → 입력 유무 5열(가로스크롤 없음)');
  await p.click('.mtl .n button'); ok(await p.locator('.mtc').count() === 3 && await p.evaluate(() => !S.mt.list), 'M11) 목록에서 매장을 누르면 해당 매장 입력 화면');
  const cols = await p.evaluate(() => Array.from(document.querySelectorAll('.mttype')).map(e => getComputedStyle(e).color));
  const lowHide = await p.evaluate(() => getComputedStyle(document.querySelector('.mtc small.mtlow')).display === 'none');
  ok(cols[0] === 'rgb(31, 95, 168)' && cols[1] === 'rgb(180, 35, 24)' && cols[2] === 'rgb(24, 32, 43)' && lowHide, 'M21) 냉수 파랑·온수 빨강·환수 검정 · 평소 전월보다 작음 숨김');
  await p.locator('.mtc').first().locator('input.mtv[data-f=prev]').fill('7');
  ok(await p.evaluate(() => !!S.mt.stores[0].sign), 'M14) 서명 뒤 빈 칸을 채우면 서명 유지');
  ok(await p.locator('.mtc').first().locator('.mtuse .mtuse-in').inputValue() === '93' && await p.evaluate(() => mtPages().includes('<td class="r u">93</td>')), 'M28) 금월 입력 시 사용량(금월-전월) 자동 계산 표시 · PDF 사용량 칸 반영');
  await p.locator('.mtc').nth(2).locator('.mtbrk input').check();
  const brkUseIn = p.locator('.mtc').nth(2).locator('.mtuse .mtuse-in');
  ok(await p.locator('.mtc').nth(2).locator('input.mtv[data-f=v]').isDisabled() && !(await brkUseIn.isDisabled()) && (await brkUseIn.getAttribute('placeholder')).includes('고장'), 'M29) 고장 체크 시 금월 입력 비활성화 · 사용량 입력은 가능');
  await brkUseIn.fill('75');
  ok(await p.evaluate(() => mtPages().includes('<td class="r u">75</td>') && S.mt.stores[0].meters[2].use === '75'), 'M29-a) 고장 체크 상태에서도 사용량 수동 입력 및 PDF 반영');
  await brkUseIn.fill('');
  await p.locator('.mtc').nth(2).locator('.mtbrk input').uncheck();
  await p.locator('.mtc').first().locator('input.mtv[data-f=v]').fill('7');
  const eqCol = await p.evaluate(() => { const el = document.querySelector('.mtc.low small.mtlow'); return el && getComputedStyle(el).display === 'block' && getComputedStyle(el).color === 'rgb(180, 35, 24)' && /전월과 같은 값입니다/.test(el.textContent); });
  ok(await p.locator('.mtc.low').count() === 1 && eqCol, 'M17-a) 금월이 전월과 같으면 빨간색 경고문구');
  await p.locator('.mtc').first().locator('input.mtv[data-f=v]').fill('3');
  const lowCol = await p.evaluate(() => { const el = document.querySelector('.mtc.low small.mtlow'); return el && getComputedStyle(el).display === 'block' && getComputedStyle(el).color === 'rgb(180, 35, 24)' && /전월보다 적은 값입니다/.test(el.textContent); });
  ok(await p.locator('.mtc.low').count() === 1 && lowCol, 'M17) 금월이 전월보다 작으면 빨간색 경고문구');
  await p.evaluate(() => { S.mt.avg3[S.mt.stores[0].meters[0].k] = 100; });
  await p.locator('.mtc').first().locator('input.mtv[data-f=v]').fill('70');
  const dropMsg = await p.evaluate(() => document.querySelector('.mtc.low small.mtlow').textContent);
  ok(/사용량이 줄었으니 계량기 이상 확인바람/.test(dropMsg), 'M25) 3개월 평균 대비 30% 이상 감소 시 경고문구');
  await p.evaluate(() => { S.mt.avg3 = {}; });
  await p.locator('.mtc').first().locator('input.mtv[data-f=v]').fill('999');
  ok(await p.evaluate(() => !S.mt.stores[0].sign && S.mt.dirty), 'M7) 값을 고치면 서명을 다시 받음');
  await p.evaluate(async () => { S.mt.dirty = false; S.mt.stores = null; await mtLoad(S.mt.ym); });   // 저장 안 하고 앱이 꺼진 것처럼 다시 불러옴 (확인 창은 자동 「예」)
  ok(await p.evaluate(() => S.mt.dirty && S.mt.stores[0].meters[0].v === '999' && !S.mt.list), 'M18) 저장 전 입력을 이어서');
  await p.evaluate(() => {
    S.mt.stores = [1, 2, 3, 4, 5, 19].map(n => Object.assign(mtStore('water'), { k: 'w' + String(n).padStart(2, '0'), name: n === 1 ? '직원식당' : n === 19 ? '미용실' : '매장' + n }));
    S.mt.stores[0].meters.forEach(m => { m.v = '116873'; }); S.mt.stores[0].sign = { id: 's', src: 'data:image/png;base64,iVBORw0KGgo=' };
    S.mt.dirty = false; S.mt.list = false; S.mt.mgr = false; S.mt.idx = 0; render();
  });
  ok(await p.locator('.mts').count() === 1 && await p.locator('.mtnav .btn').count() === 2 && /직원식당/.test(await p.locator('.mtn-b .nm').innerText()), 'M9-a) 단일 매장 카드 표시 · 하단 이전/다음 매장 버튼');
  await p.click('button:has-text("다음 매장")');
  ok(await p.evaluate(() => S.mt.idx === 1) && /매장2/.test(await p.locator('.mtn-b .nm').innerText()), 'M9-b) 다음 매장 버튼으로 순차 이동');
  await p.click('button:has-text("목록 보기")');
  const allFl = await p.locator('.mtl .n small').allInnerTexts(), pg = await p.evaluate(() => mtPages());
  const flSeps = await p.locator('.mtl tr.mtfl').allInnerTexts();
  ok(await p.locator('.mtz').count() === 0 && await p.locator('#mtq').count() === 0 && await p.locator('button:has-text("미입력")').count() === 0 && allFl[0] === 'B3F' && allFl[allFl.length - 1] === '3F' && flSeps.join(',') === 'B3F,B1F,1F,3F' && (pg.match(/class="pg"/g) || []).length === 2 && /백 검침 1구역 \(B3F ~ 2F\)/.test(pg) && /116,873/.test(pg), 'M9) 수도: 구역 나눔·검색창·미입력 버튼 없음 · 층별 구분선 · PDF는 구역별 2쪽');
  await p.click('button:has-text("매장 관리")');
  ok(await p.locator('.mtmgr-row').count() === 6 && await p.locator('.mtmgr-grip').count() === 6, 'M26) 매장 관리 화면 열림 · 드래그 손잡이 표시');
  await p.click('button:has-text("+ 매장 추가")');
  await p.locator('.mtmgr-row').last().locator('.mtmgr-fl').selectOption('2F');
  await p.locator('.mtmgr-row').last().locator('.mtmgr-nm').fill('신규매장');
  await p.locator('.mtmgr-row').last().locator('.mtmgr-chk input').nth(2).uncheck();
  await p.evaluate(() => mtMgrMove(6, 0));
  await p.locator('.mtmgr-row').nth(1).locator('.mtmgr-del').click();
  await p.click('.nwbar .btn.pri'); await p.waitForFunction(() => !S.mt.mgr && !S.mt.busy);
  const mgSave = last('ws_mt_save').a.p_d;
  const firstK = await p.evaluate(() => S.mt.stores[0].k);
  ok(mgSave.order && mgSave.order[0] === firstK && mgSave.removed.length === 1 && await p.evaluate(() => S.mt.stores[0].name === '신규매장' && S.mt.stores[0].floor === '2F' && S.mt.stores[0].meters.map(m => m.t).join() === '냉수,온수'), 'M27) 매장 관리: 층·이름·계량기 종류 편집 · 순서 이동 · 삭제 저장');
  await p.click('button:has-text("목록 보기")');
  await p.locator('.mtl .n button').first().click();
  const vis = await p.evaluate(k => { const t = document.querySelector('.top').getBoundingClientRect().bottom, c = document.getElementById('mtc-' + k).getBoundingClientRect().top; return c >= t - 1; }, firstK);
  const tagBg = await p.evaluate(() => { const el = document.querySelector('.mtn-b .mtfl-tag'); return el ? getComputedStyle(el).backgroundColor : ''; });
  ok(vis && tagBg === 'rgba(0, 0, 0, 0)', 'M22) 매장명 클릭 시 상단 머리줄 아래에 매장명이 가려지지 않고 보임 · 층 표시 흰 네모 없음');
  await p.evaluate(() => back());
  ok(await p.evaluate(() => S.view === 'mt' && S.mt.list), 'M23-a) 목록에서 매장 클릭 후 뒤로가기 = 목록 보기로 복귀');
  await p.evaluate(() => back());
  ok(await p.evaluate(() => S.view === 'mt' && !S.mt.list), 'M23-b) 목록 보기 → 뒤로가기 = 입력(첫 화면)');
  await p.evaluate(() => back());
  ok(await p.evaluate(() => S.view === 'meter'), 'M23-c) 입력(첫 화면) → 뒤로가기 = 계량기 검침 메뉴');
  await p.evaluate(() => { S.view = 'mt'; S.mt.dirty = false; S.mt.saved = false; S.mt.ch = {}; S.mt.list = false; render(); });
  await p.click('.nwbar .btn.pri'); await p.waitForFunction(() => S.mt.saved && !S.mt.busy);
  ok(last('ws_mt_save').a.p_d.stores.length === 0 && await p.evaluate(() => S.mt.saved && !S.mt.list), 'M12) 아무것도 안 넣어도 저장 · 입력 화면 유지');
  const camAndPos = await p.evaluate(() => {
    const hasCamBtn = !!document.querySelector('button.dfcam[onclick^="mtCamOpen"]');
    const hasFallbackIn = !!document.querySelector('input[type=file][id^="mtf-"]');
    S.mt.idx = 2; mtPosSave();
    const savedPos = JSON.parse(sessionStorage.getItem('ws_mt_pos') || 'null');
    const okPos = savedPos && savedPos.kind === 'water' && savedPos.idx === 2;
    mtPosClear();
    return { hasCamBtn, hasFallbackIn, okPos, cleared: !sessionStorage.getItem('ws_mt_pos') };
  });
  ok(camAndPos.hasCamBtn && camAndPos.hasFallbackIn && camAndPos.okPos && camAndPos.cleared, 'M30) 내장 카메라 버튼 · 기본 카메라 폴백 · 새로고침 복구 위치 저장/해제');
  await p.evaluate(() => { S.mt.dirty = false; go('inspect'); });
  // ── 하자점검 (결정 266) ──
  await p.evaluate(() => go('inspect'));
  ok(/매장 하자 점검/.test(await p.locator('.wrap.list .row').nth(-2).innerText()) && /매장명 비교·수정/.test(await p.locator('.wrap.list .row').last().innerText()), 'H0) 점검 그룹 아래에 「매장 하자 점검」 · 맨 아래 「매장명 비교·수정」');
  await p.evaluate(() => openDf()); await p.waitForFunction(() => S.df && S.df.list);
  ok(await p.locator('.dfc').count() === 1 && await p.locator('.dfplus').count() === 1 && await p.locator('.dfc .dfcam input[type=file]').count() === 1 && await p.locator('.dfc .whbs input[type=file]').count() === 1 && !/사진 없음/.test(await p.locator('.dfc').innerText()), 'H1) 하자 칸 1개 + 「+」 · 현장명·하자내용 · 카메라(사진 자리 한가운데)·파일 · 「사진 없음」 글자 없음');
  const hbar = await p.locator('#dfBar .btn').allInnerTexts();
  ok(hbar.length === 4 && /뒤로/.test(hbar[0]) && /인쇄 A4/.test(hbar[1]) && /PDF 생성/.test(hbar[2]) && /저장/.test(hbar[3]), 'H2) 아래 버튼: 뒤로 · 인쇄 A4 · PDF 생성 · 저장 ' + hbar.join('|'));
  await p.locator('.dfc').first().locator('input.inp').fill('B1 기계실'); await p.locator('.dfc').first().locator('textarea').fill('천장 누수 자국');
  await p.locator('.dfc').first().locator('input[type=file]').nth(1).setInputFiles([xjf('h1')]);
  await p.waitForFunction(() => S.df.f.items[0].photo);
  ok(await p.locator('.dfc').first().locator('.dfph img').count() === 1 && await p.locator('.dfc').first().locator('.dfcam').count() === 0, 'H3) 사진을 넣으면 사진 칸에 사진이 붙음');
  await p.click('.dfplus'); await p.waitForFunction(() => S.df.f.items.length === 2); await p.click('.dfplus'); await p.waitForFunction(() => S.df.f.items.length === 3);
  const hnm = await p.evaluate(() => S.df.f.items.map(x => x.n).join('|'));
  ok(hnm === 'B1 기계실|B1 기계실 2|B1 기계실 3', 'H4) 「+」 → 새 칸 현장명 = 첫 칸 현장명 + 순서 숫자 ' + hnm);
  await p.locator('.dfc').nth(1).locator('textarea').fill('배관 보온재 탈락');
  const hvp = p.viewportSize(); await p.setViewportSize({ width: 390, height: 800 });
  const hc1 = await p.evaluate(() => getComputedStyle(document.querySelector('.dfg')).gridTemplateColumns.split(' ').length);
  await p.setViewportSize({ width: 1100, height: 900 });
  const hc2 = await p.evaluate(() => getComputedStyle(document.querySelector('.dfg')).gridTemplateColumns.split(' ').length);
  await p.setViewportSize(hvp);
  ok(hc1 === 2 && hc2 === 4, 'H5) 휴대폰 2열 · PC 4열 (' + hc1 + ' · ' + hc2 + ')');
  for (const key of ['signSite']) {
    await p.locator('.dfsb').nth(0).click(); await p.locator('#dfsp').waitFor();
    const bx = await p.locator('#dfsp canvas.i').boundingBox();
    await p.mouse.move(bx.x + 20, bx.y + 40); await p.mouse.down(); for (let i = 0; i < 14; i++) await p.mouse.move(bx.x + 20 + i * 18, bx.y + (i % 2 ? 140 : 40)); await p.mouse.up();
    await p.click('.dialog .btn.pri'); await p.waitForFunction(k => S.df.f[k] && S.df.f[k].data, key);
  }
  ok(await p.locator('.dfsb').count() === 1 && await p.locator('.dfsb img').count() === 1 && await p.evaluate(() => /^data:image\/png/.test(S.df.f.signSite.data)) && !/시설팀 서명/.test(await p.locator('.dfsgs').innerText()), 'H6) 서명은 현장책임자 1개 (시설팀 서명란 없음): 눌러서 손글씨 창 → 확인하면 서명 칸에 그림');
  await p.locator('.dfsb').first().click(); await p.locator('#dfsp').waitFor(); await p.click('.dialog .btn.pri');
  ok(await p.locator('#dfsm').innerText().then(x => /너무 짧/.test(x)), 'H7) 서명 안 쓰고 확인 → 막고 안내'); await p.click('.dialog .btn >> text="취소"');
  await p.evaluate(() => dfPrint()); await new Promise(r => setTimeout(r, 400));
  const hpr = await p.evaluate(() => { const t = $('print'), due = dfDue(S.df.f.day); return { pg: t.querySelectorAll('.pg').length, cells: t.querySelectorAll('.cell').length, cols: /repeat\(4,/.test(t.querySelector('.gr').getAttribute('style')) ? 4 : 0, tx: t.innerText, due, sg: t.querySelectorAll('.sgb img').length, trs: t.querySelectorAll('tr').length }; });
  ok(hpr.pg === 1 && hpr.cells === 1 && hpr.cols === 4 && hpr.trs === 4 && !/사진 없음/.test(hpr.tx) && /No\.1 B1 기계실/.test(hpr.tx) && /위 하자 내용을 확인했으며 기한 내 처리하겠습니다\./.test(hpr.tx) && hpr.tx.indexOf(hpr.due.slice(0, 4) + '년 ' + Number(hpr.due.slice(5, 7)) + '월 ' + Number(hpr.due.slice(8)) + '일') !== -1 && hpr.sg === 1 && /현장책임자/.test(hpr.tx) && !/시설팀 \(서명\)/.test(hpr.tx), 'H8) 인쇄: 1쪽 · 사진 있는 항목만 4열(사진 없음 칸 생략) · 하자내용 표 · 확인 문구 · 처리 기한(작성일 +10일) · 서명 1칸(현장책임자) ' + JSON.stringify(hpr).slice(0, 160));
  ok(await p.evaluate(() => dfDue('2026-11-25') === '2026-12-05' && dfDue('2026-12-25') === '2027-01-04'), 'H9) 처리 기한 = 작성일 + 10일 (달·해 넘김)');
  await p.evaluate(() => { window.html2pdf = function () { const o = { set() { return o; }, from() { return o; }, outputPdf() { return Promise.resolve(new Blob(['%PDF-1.4 ' + 'x'.repeat(300)], { type: 'application/pdf' })); } }; return o; }; });
  const hs0 = count('ws_hj_save'), hu0 = UPLOADS.length;
  await p.click('#dfPdfB'); await p.waitForFunction(() => S.view === 'pdf');
  const hsa = last('ws_hj_save').a.p_d, hup = UPLOADS.slice(hu0);
  ok(count('ws_hj_save') === hs0 + 1 && hup.length === 2 && hup.filter(u => /\.png$/.test(u.p)).length === 1 && hsa.items.length === 3 && hsa.items[0].photo.file && hsa.signSite.file && !('signFm' in hsa) && !('data' in hsa.items[0].photo), 'H10) PDF 생성 → 먼저 자동 저장 (사진 1·서명 1 파일로 올리고 주소만 넘김) → PDF 화면');
  await p.evaluate(() => back()); await p.waitForFunction(() => S.view === 'df');
  ok(/PDF 보기/.test(await p.locator('#dfPdfB').innerText()) && await p.evaluate(() => !!S.df.f.id && !S.df.dirty) && /저장됨/.test(await p.locator('#dfState').innerText()), 'H11) 돌아오면 버튼이 「PDF 보기」 · 「저장됨」');
  const hs1 = count('ws_hj_save'); await p.click('#dfPdfB'); await p.waitForFunction(() => S.view === 'pdf'); await p.evaluate(() => back()); await p.waitForFunction(() => S.view === 'df');
  ok(count('ws_hj_save') === hs1, 'H12) 「PDF 보기」는 다시 저장하지 않고 그 PDF를 엶');
  await p.locator('.dfc').first().locator('textarea').fill('천장 누수 자국 (수정)');
  ok(/PDF 생성/.test(await p.locator('#dfPdfB').innerText()) && /저장 안 함/.test(await p.locator('#dfState').innerText()), 'H13) 고치면 다시 「PDF 생성」 · 「저장 안 함」');
  const hu1 = UPLOADS.length; await p.click('#dfBar .btn.pri'); await p.waitForFunction(() => !S.df.busy && !S.df.f.id && S.df.list.length === 1);
  ok(UPLOADS.length === hu1 && !!last('ws_hj_save').a.p_d.items[0].photo.id && !!last('ws_hj_save').a.p_d.signSite.id && last('ws_hj_save').a.p_d.id === 'WS-HJ-1' && HJ.length === 1 && await p.locator('.dfc').count() === 1, 'H14) 저장: 있던 사진·서명은 번호만 · 같은 번호로 덮어씀 · 빈 양식으로');
  ok(await p.locator('.csacc.whmo').count() === 1 && /\d{4}년 \d{1,2}월/.test(await p.locator('.csacc.whmo').innerText()) && await p.locator('.dfrow').count() === 1, 'H16) 저장된 목록: 월별 아코디언 (가장 최근 달은 펼침)');
  await p.click('.csacc.whmo'); const hcl = await p.locator('.dfrow').count(); await p.click('.csacc.whmo');
  ok(hcl === 0 && await p.locator('.dfrow').count() === 1, 'H17) 달 줄을 누르면 접고 펴짐');
  ok(await p.locator('.dfq').count() === 1 && await p.evaluate(() => { const q = document.querySelector('.dfq'), c = document.getElementById('dfCnt'); return !!q && q.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING; }), 'H23) 목록 위쪽에 검색창');
  await p.fill('.dfq', '없는말'); await p.waitForFunction(() => /찾는 하자점검서가 없습니다/.test(document.getElementById('dfList').innerText));
  ok(/검색 결과 · 0건/.test(await p.locator('#dfCnt').innerText()) && await p.evaluate(() => document.activeElement.classList.contains('dfq')), 'H24) 검색: 없으면 안내 · 입력칸은 그대로(글자 끊김 없음)');
  await p.fill('.dfq', '천장'); await p.waitForFunction(() => document.querySelectorAll('.dfrow').length === 1);
  await p.fill('.dfq', ''); await p.waitForFunction(() => /저장된 하자점검서 · 1건/.test(document.getElementById('dfCnt').innerText));
  await p.screenshot({ path: path.join(__dirname, 'shot_sb_defect.png'), fullPage: true });
  await p.locator('.whrow').click(); await p.waitForFunction(() => S.df.f.id);
  await p.locator('.dfact .whdel').waitFor();
  ok(await p.evaluate(() => { const a = document.querySelector('.dfact'), b = a.querySelector('.dfdlb'), d = a.querySelector('.whdel'); return b.getBoundingClientRect().left > d.getBoundingClientRect().left && /PDF 내려받기/.test(b.innerText); }), 'H18) 삭제 줄 오른쪽 끝에 「PDF 내려받기」');
  const hd0 = count('ws_hj_save'), hu2 = UPLOADS.length;
  const [hjdl1] = await Promise.all([p.waitForEvent('download'), p.click('.dfdlb')]);
  await p.waitForFunction(() => !!S.df.pdfUrl);
  ok(/^2026-\d\d-\d\d_하자점검\.pdf$/.test(hjdl1.suggestedFilename()) && count('ws_hj_save') === hd0 + 1 && UPLOADS.length === hu2 && /PDF 보기/.test(await p.locator('#dfPdfB').innerText()), 'H19) PDF 내려받기: 파일로 저장(파일명 날짜_하자점검.pdf) · 저장 뒤 만든 PDF 를 그대로 · 버튼이 「PDF 보기」로');
  const hd1 = count('ws_hj_save'); const [dl2] = await Promise.all([p.waitForEvent('download'), p.click('.dfdlb')]);
  ok(count('ws_hj_save') === hd1 && !!dl2.suggestedFilename(), 'H20) 이미 만든 PDF 는 다시 만들지 않고 바로 내려받음');
  await p.evaluate(() => { go('inspect'); }); await p.evaluate(() => openDf()); await p.waitForFunction(() => S.view === 'df' && S.df.list);
  ok(await p.evaluate(() => !S.df.f.id && !S.df.dirty) && await p.locator('.dfc').count() === 1 && await p.locator('.dfact').count() === 0, 'H25) 하자점검 메뉴를 다시 누르면 빈 양식 (전에 열었던 점검서 안 남음)');
  // 여러 직원 합치기 (결정 340): 다른 직원이 같은 날·같은 매장(국밥집)을 먼저 저장해 둠
  const hday = await p.evaluate(() => S.df.f.day);
  HJ.push({ id: 'WS-HJ-9', day: hday, due: hday, items: [{ k: 'o1', n: '국밥집', t: '문 틀어짐', photo: null }, { k: 'o2', n: '국밥집 2', t: '타일 깨짐', photo: null }], signSite: null, signFm: null, by: '남', at: '' });
  await p.locator('.dfc').first().locator('input.inp').fill('국밥집'); await p.locator('.dfc').first().locator('textarea').fill('조명 고장');
  await p.click('.dfplus'); await p.waitForFunction(() => S.df.f.items.length === 4);
  const hm = await p.evaluate(() => ({ id: S.df.f.id, n: S.df.f.items.map(x => x.n + ':' + x.t).join('|') }));
  ok(hm.id === 'WS-HJ-9' && hm.n === '국밥집:문 틀어짐|국밥집 2:타일 깨짐|국밥집 3:조명 고장|국밥집 4:', 'H26) 「＋」 → 다른 직원 칸을 불러와 합치고, 내 칸·새 칸은 현장명 숫자를 이어 붙임 ' + hm.n);
  HJ[HJ.length - 1].items.push({ k: 'o3', n: '국밥집 5', t: '누수', photo: null });   // 그사이 다른 직원이 또 저장
  await p.locator('.dfc').nth(3).locator('textarea').fill('도어 고장'); await p.click('#dfBar .btn.pri'); await p.waitForFunction(() => !S.df.busy && !S.df.f.id);
  const hsv = last('ws_hj_save').a.p_d;
  ok(hsv.id === 'WS-HJ-9' && hsv.items.map(x => x.n).join('|') === '국밥집|국밥집 2|국밥집 5|국밥집 3|국밥집 4' && hsv.items.every(x => x.k), 'H27) 저장 직전에도 합침 → 남이 그사이 넣은 칸도 지우지 않음 ' + hsv.items.map(x => x.n).join('|'));
  // 끝 숫자만 다른 'B1'과 'B2'는 합쳐지지 않음 + 남이 지운 칸 되살아남 방지
  HJ.push({ id: 'WS-HJ-B1', day: hday, due: hday, items: [{ k: 'b1k', n: 'B1', t: '누수', photo: null }], signSite: null, signFm: null, by: '남', at: '' });
  await p.evaluate(() => dfLoad()); await p.waitForFunction(() => S.df.list.some(x => x.id === 'WS-HJ-B1'));
  await p.locator('.dfc').first().locator('input.inp').fill('B2');
  const b2Mate = await p.evaluate(() => dfFindMate());
  ok(b2Mate === null, 'H27-1) 끝 숫자만 다른 B1과 B2는 같은 점검서로 합치지 않음');
  HJ.splice(HJ.findIndex(x => x.id === 'WS-HJ-B1'), 1);
  HJ.splice(HJ.findIndex(x => x.id === 'WS-HJ-9'), 1); await p.evaluate(() => dfLoad()); await p.waitForFunction(() => S.df.list.length === 1);
  // 개선 1~3 검증 (목록 상태 배지·새 점검서 쓰기·작성일·최근 매장 칩·동료 점검서 안내·PDF 작성자/사진 생략/쪽 나눔)
  const hrowTx = await p.locator('.dfrow').first().innerText();
  const hsgCols = await p.evaluate(() => getComputedStyle(document.querySelector('.dfsgs')).gridTemplateColumns.split(' ').length);
  ok(/서명 완료/.test(hrowTx) && /D-\d+|오늘 마감|기한 지남/.test(hrowTx) && hsgCols === 1, 'H28) 목록에 서명·기한 배지 표시 · 서명 칸 1열 정렬 ' + hrowTx.replace(/\n/g, ' '));
  await p.locator('.whrow').first().click(); await p.waitForFunction(() => !!S.df.f.id);
  ok(await p.locator('.dfnewb').count() === 1, 'H29a) 저장된 점검서 열면 「새 점검서 쓰기」 버튼 표시');
  await p.click('.dfnewb'); await p.waitForFunction(() => !S.df.f.id);
  ok(await p.evaluate(() => !S.df.f.id && S.df.f.items.length === 1 && !S.df.dirty), 'H29b) 「새 점검서 쓰기」 → 빈 양식으로 돌아감');
  await p.evaluate(() => dfSetDay('2026-11-01'));
  ok(await p.evaluate(() => S.df.f.day === '2026-11-01') && /2026년 11월 11일/.test(await p.locator('.dfdue').innerText()), 'H30) 작성일 변경 → 처리 기한(+10일) 즉시 반영');
  await p.evaluate(() => { S.df.f = dfNew(); S.df.dirty = false; render(); });
  ok(await p.locator('.dfchip').count() >= 1, 'H31a) 최근 매장 칩 표시');
  await p.locator('.dfchip').first().click();
  ok(await p.evaluate(() => S.df.f.items[0].n === 'B1 기계실'), 'H31b) 최근 매장 칩 누르면 첫 칸 현장명 자동 입력');
  await p.evaluate(() => { S.df.f = dfNew(); S.df.dirty = false; render(); });
  await p.locator('.dfc').first().locator('input.inp').fill('B1기계실');
  ok(/띄어쓰기를 맞추면/.test(await p.locator('#dfMate').innerText()), 'H31c) 같은 날 동료 점검서와 띄어쓰기 다를 때 안내 배너 표시');
  await p.click('#dfMate .btn');
  ok(await p.evaluate(() => S.df.f.items[0].n === 'B1 기계실') && /자동으로 합쳐집니다/.test(await p.locator('#dfMate').innerText()), 'H31d) 「맞추기」 클릭 → 매장명 통일 및 합치기 안내');
  const nm31 = await p.evaluate(() => {
    const keep = S.df.f, card = (n, k) => ({ k, n, t: '', photo: null });
    S.df.f = { ...dfNew(), items: [card('국밥집 B 1', 'm1'), card('국밥집 B 1 2', 'm2'), card('국밥집 B 2', 'm3')] };
    dfMatchName('국밥집 B1'); const a = S.df.f.items.map(x => x.n).join('|');
    S.df.f = { ...dfNew(), items: [card('국밥집', 'r1'), card('국밥집 2', 'r2')] }; S.df.rm = [];
    dfRm(0); const b = S.df.f.items[0].n;
    S.df.f = keep; S.df.rm = []; S.df.dirty = false; render();
    return a + ' / ' + b;
  });
  ok(nm31 === '국밥집 B1|국밥집 B1 2|국밥집 B 2 / 국밥집', 'H31e) 끝 숫자 있는 이름 맞추기 · 첫 칸을 지워도 매장명 유지 ' + nm31);
  await p.evaluate(() => {
    S.df.f = { id: 'WS-HJ-OTHER', day: '2026-10-01', due: '2026-10-11', by: '박담당', signSite: null,
      items: Array.from({ length: 6 }, (_, i) => ({ k: 'long' + i, n: 'B1 매장 ' + (i + 1), t: '가나다라마바사아자차카타파하 '.repeat(14), photo: null })) };
    dfPrint();
  });
  await new Promise(r => setTimeout(r, 300));
  const hpr2 = await p.evaluate(() => ({ pg: $('print').querySelectorAll('.pg').length, gr: $('print').querySelectorAll('.gr').length, tx: $('print').innerText }));
  ok(/작성자 박담당/.test(hpr2.tx) && hpr2.gr === 0 && hpr2.pg >= 2, 'H32) PDF/인쇄: 실제 작성자(f.by) 표기 · 사진 없으면 사진 격자 생략 · 긴 내용 자동 쪽 나눔 ' + JSON.stringify({ pg: hpr2.pg, gr: hpr2.gr }));
  await p.evaluate(() => { S.df.f = dfNew(); S.df.dirty = false; render(); });
  await p.locator('.whrow').click(); await p.waitForFunction(() => S.df.f.id);
  await p.click('.whdel'); await p.waitForFunction(() => !S.df.f.id && S.df.list.length === 0);
  ok(HJ.length === 0 && count('ws_hj_delete') === 1, 'H15) 삭제 (되묻기 뒤) → 목록에서 사라짐');
  await p.evaluate(() => { TOASTQ.length = 0; }); await new Promise(r => setTimeout(r, 3500));   // 앞 알림 줄 비우기 (뒤 시험의 알림이 밀리지 않게)

  // ── 환경설정 (3-6) ──
  await p.evaluate(() => openSet()); await p.locator('.strow').first().waitFor();
  ok(await p.locator('.strow').count() >= 2 && /김철수/.test(await p.locator('.wrap.list').innerText()), '46) 환경설정: Supabase에서 직원 목록');
  await p.evaluate(() => setToastSec(1.5));
  ok(last('ws_admin_set_toast').a.p_sec === 1.5 && await toast('알림 시간 1.5초로 저장'), '47) 알림 시간 저장');
  await p.evaluate(() => staffDlg()); await p.fill('#sfN', '박민수'); await p.fill('#sfX', '1357'); await p.click('#sfB');
  ok(await toast('박민수 님을 추가했습니다') && last('ws_admin_staff_save').a.p_d.pin === '1357' && last('ws_admin_staff_save').a.p_d.staff_id === '', '48) 직원 추가 → DB 함수에 이름·PIN');
  await p.evaluate(() => staffPinDlg('S002')); await p.fill('#spX', '9753'); await p.click('#spB');
  ok(await toast('김철수 님의 PIN을 바꿨습니다') && last('ws_admin_staff_pin').a.p_pin === '9753', '49) PIN 변경');
  await p.evaluate(() => staffDel('S004'));
  ok(await toast('박민수 님을 삭제했습니다') && last('ws_admin_staff_remove').a.p_staff_id === 'S004', '50) 직원 삭제');
  ok(/위험성 목록 2줄/.test(await p.locator('.wrap.list').innerText()), '51) 환경설정에 「TBM 위험성 목록 2줄」');
  await p.click('button[onclick="openRisk()"]'); await p.locator('.tbw').first().waitFor();
  ok(await p.locator('.tbw').count() === 2, '52) 위험성 목록 편집 화면: 2줄');
  await p.click('.tbw:nth-of-type(3) button[aria-label="위로"]');   // 2번째 카드(배너 다음) 위로
  ok(await p.evaluate(() => S.rk.rows[0].risk) === '감전' && /고친 내용 있음/.test(await p.locator('#rkSt').innerText()), '53) ↑ 로 순서 바꿈');
  await p.click('button[onclick="rkAdd()"]');
  await p.locator('.tbedit input').nth(0).fill('사다리, 고소'); await p.locator('.tbedit input').nth(1).fill('떨어짐');
  await p.locator('.tbedit .tbseg').nth(1).locator('button', { hasText: '3' }).click();
  await p.locator('.tbedit .tbown input.inp').nth(1).fill('2인 1조'); await p.locator('.tbedit .tbown input[type=checkbox]').nth(1).check();
  await p.click('button[onclick="rkSave()"]');
  ok(await toast('위험성 목록 3줄 저장'), '54) 줄 추가 → 저장');
  const rs = last('ws_risk_save').a.p_rows;
  ok(rs.length === 3 && rs[0].risk === '감전' && rs[2].words === '사다리, 고소' && rs[2].s === 3 && rs[2].fixes[1].t === '2인 1조' && rs[2].fixes[1].on === true && /저장됨/.test(await p.locator('#rkSt').innerText()),
    '55) DB 함수에 순서·낱말·중대성·개선조치(✓) 넘김');
  await p.screenshot({ path: path.join(__dirname, 'shot_sb_risk.png'), fullPage: true });
  ok(!errs.length, '화면 오류 없음' + (errs.length ? ': ' + errs.join(' / ') : ''));
  await b.close(); srv.close();
  console.log(fail ? '\n화면 시험 실패 ' + fail + '개' : '\n3-2~3-6 화면 시험 통과');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log('ERR ' + e.message); srv.close(); process.exit(1); });
