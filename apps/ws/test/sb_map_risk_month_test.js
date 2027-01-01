// 이상징후 위험도 체크(소화기 1~5일 미완료 · 지도 붉은점 · 위험내역) & 월말결산 상시 열람 시험
// 실행: node test/sb_map_risk_month_test.js
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
let fail = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fail++; };
const FM = path.join(__dirname, '..', '..', '..', 'fm');
const PORT = 8151;
const exp = Date.now() + 3600e3, TOK = 'S001.' + exp + '.boss';

const room = (id, name, x, y) => `<path id="${id}" d="M${x - 130} ${y - 80}h260v160h-260z" fill="#e6f0fc" ds-x="${x}" ds-y="${y}" ds-width="260" ds-height="160"/><text x="${x}" y="${y}" text-anchor="middle"><tspan>${name}</tspan></text>`;
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="9280 3880 1950 2080" width="1950" height="2080"><g>${room('s1', '메종키츠네', 9650, 4300)}${room('s2', '아미', 10050, 4300)}${room('s3', '에르메스', 9650, 4600)}</g></svg>`;

const RPC = {
  ws_bootstrap() { return { ok: true, user: { staff_id: 'S001', name: '홍길동', part: '전방파트', role: '소장' }, toastSec: 2.6, needSign: false, docs: { signs: 0 }, fire: { counts: { ok: 10, bad: 0, wait: 3, miss: 0, total: 13 } } }; },
  ws_ops_summary() {
    return {
      ok: true, day: '2027-01-01', ym: '2027-01', csCount: 0, csBad: 0,
      handover: { cfg: [], stats: {}, day: {}, night: {}, history: [] },
      anomalies: [],
      anomalyHistory: [],
      fireRadar: [
        { key: 'fr:5F:메종키츠네', floor: '5F', store: '메종키츠네', level: '상', score: 2, reasons: ['소화기 1~5일 미점검(2대)', '리튬배터리 전열기 사용'] },
        { key: 'fr:5F:아미', floor: '5F', store: '아미', level: '중', score: 1, reasons: ['소화기 1~5일 미점검(1대)'] },
        { key: 'fr:1F:샤넬', floor: '1F', store: '샤넬', level: '중', score: 1, reasons: ['소화기 1~5일 미점검(1대)'] }
      ],
      monthlyReport: { ym: '2026-12', startDate: '2026-12-01', cutoffDate: '2026-12-30', firePct: 98, fireDone: 100, fireTotal: 102, csChecks: 12, csBad: 1, tbmDays: 28, logDays: 30, ehTotal: 40, ehLithium: 3, anomalyAcked: 5, workDay: 20, workNight: 15, defectCnt: 4, paperSaved: 450 },
      liveBoard: { updatedAt: '10:00', firePct: 98, fireDone: 100, fireTotal: 102, radarCnt: 2, anoCnt: 0, csBadToday: 0, ackedMonth: 5, csChecks: 12, tbmDays: 28, paperSaved: 450 },
      monthClose: { ym: '2026-12', startDate: '2026-12-01', cutoffDate: '2026-12-30', openDate: '2026-12-01', closeDate: '2026-12-30', isOpen: true, water: 42, elec: 48, ahu: 30, eh: 40 },
      repeatTop5: [], calendar: [], dwSchedules: []
    };
  },
  ws_map_load() { return { ok: true, kv: {}, vers: {}, bases: {}, canEdit: true, isBoss: true, canRestore: true, urls: { avenuel: Object.fromEntries(['6F', '5F', '4F', '3F', '2F', '1F', 'B1'].map(f => [f, 'http://localhost:' + PORT + '/floor.svg'])), dept: {}, castle: {} } }; },
  ws_map_save() { return { ok: true, ver: 'v' + Date.now() }; },
  ws_map_base() { return { ok: true, sha: 'x' }; }
};

const FAKE = `window.supabase = { createClient() {
  const post = (u, b) => fetch(u, { method: 'POST', body: JSON.stringify(b) }).then(r => r.json());
  return { auth: { async getSession() { return { data: { session: { user: { email: 'team@avenuel-fm.app' } } } }; } },
    async rpc(fn, args) { const r = await post('/rpc/' + fn, args); return { data: r.data, error: null }; },
    storage: { from() { return { getPublicUrl(p) { return { data: { publicUrl: p } }; } }; } } };
} };`;

const srv = http.createServer((req, res) => {
  let body = ''; req.on('data', d => body += d); req.on('end', () => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname.startsWith('/rpc/')) { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ data: (RPC[u.pathname.slice(5)] || (() => ({ ok: true })))(JSON.parse(body || '{}')) })); }
    if (u.pathname === '/floor.svg') { res.setHeader('content-type', 'image/svg+xml'); return res.end(SVG); }
    const f = path.join(FM, decodeURIComponent(u.pathname));
    if (!f.startsWith(FM) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.statusCode = 404; return res.end(); }
    res.setHeader('content-type', /\.html$/.test(f) ? 'text/html; charset=utf-8' : /\.js$/.test(f) ? 'application/javascript' : /\.css$/.test(f) ? 'text/css' : 'application/octet-stream');
    res.end(fs.readFileSync(f));
  });
}).listen(PORT);

const shot = (p, name) => p.screenshot({ path: path.join(process.env.SHOT_DIR || path.join(__dirname, '..'), name) });

(async () => {
  const b = await chromium.launch();
  const c = await b.newContext({ viewport: { width: 1280, height: 860 } });
  await c.route('https://cdn.jsdelivr.net/npm/@supabase/**', r => r.fulfill({ contentType: 'application/javascript', body: FAKE }));
  await c.route('https://fonts.googleapis.com/**', r => r.fulfill({ contentType: 'text/css', body: '' }));
  await c.addInitScript(t => { if (location.pathname === '/ws/app.html') localStorage.setItem('ws_token', t); }, TOK);
  const p = await c.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));

  await p.goto('http://localhost:' + PORT + '/ws/app.html');
  await p.locator('.ops4').waitFor({ timeout: 15000 });
  await p.waitForTimeout(400);

  // 1. 월말 결산 버튼 상시 클릭 가능 및 말일 1일 전 기준일 표시
  const monthBtn = p.locator('.ops4 .opbtn:has-text("월말 결산")');
  const monthLocked = await monthBtn.evaluate(el => el.classList.contains('locked'));
  ok(!monthLocked, '월말 결산 버튼: 잠금(locked) 없이 상시 클릭 가능');
  await monthBtn.click();
  await p.waitForTimeout(200);
  const monthCardText = await p.locator('.card:has-text("월말 결산 보고서")').textContent();
  ok(/2026-12-30/.test(monthCardText) && /말일 1일 전/.test(monthCardText), '월말 결산 패널: 말일 1일 전 기준일(2026-12-30) 표시');

  // 2. 이상징후 유무 버튼 → 「화재 위험 통합」 명칭 + 층별 아코디언 확인 (전열기 고부하 없음)
  await p.locator('.ops4 .opbtn:has-text("이상징후 유무")').click();
  await p.waitForTimeout(200);
  const radarCard = p.locator('.fr-card');
  const radarHd = await radarCard.locator('.card-hd').textContent();
  ok(/화재 위험 통합/.test(radarHd) && !/레이더/.test(radarHd), '카드 명칭: 「화재 위험 통합」으로 변경됨 (' + radarHd.trim() + ')');
  const accCount = await radarCard.locator('.fr-acc').count();
  const initialBodyCount = await radarCard.locator('.fr-acc-body').count();
  ok(accCount === 2 && initialBodyCount === 0, '층별 아코디언(5F, 1F) 기본 접힘 상태');
  await radarCard.locator('.fr-acc-hd:has-text("5F")').click();
  await p.waitForTimeout(150);
  const openedText = await radarCard.locator('.fr-acc-body').textContent();
  ok(/메종키츠네/.test(openedText) && /아미/.test(openedText) && !/전열기 고부하/.test(openedText), '5F 아코디언 펼침: 5F 매장 리스트 표시 · 전열기 고부하 없음');

  // 3. 5F 메종키츠네 「지도 보기 ›」 클릭 → 1층이 아닌 5F로 이동 + 매장명 아래 붉은점·위험내역 표시
  await radarCard.locator('.strow:has-text("메종키츠네") button:has-text("지도 보기")').click();
  await p.frameLocator('iframe.mapframe').locator('#map-container svg').waitFor({ timeout: 15000 });
  await p.waitForTimeout(800);
  const f = p.frames().find(x => /\/map\/index\.html(\?.*)?$/.test(x.url()));

  const curFloorCode = await f.evaluate(() => FLOORS[currentFloorIdx].code);
  ok(curFloorCode === '5F', '지도 보기 클릭 시 1층이 아니라 해당 매장 층(5F)으로 이동됨 (현재 층: ' + curFloorCode + ')');

  const pinInfo = await f.evaluate(() => {
    const svg = document.querySelector('#map-container svg');
    const layer = svg.querySelector('#map-risk-overlay-layer');
    if (!layer) return { hasLayer: false };
    const pins = Array.from(layer.querySelectorAll('.map-risk-pin')).map(g => {
      const store = g.getAttribute('data-store');
      const dot = g.querySelector('.map-risk-dot');
      const texts = Array.from(g.querySelectorAll('.map-risk-text'));
      const matched = currentStores.find(s => s.name === store);
      const tbox = matched && matched.textElement ? matched.textElement.getBBox() : null;
      return {
        store,
        dotFill: dot ? dot.getAttribute('fill') : '',
        dotCompFill: dot ? getComputedStyle(dot).fill : '',
        dotY: dot ? Number(dot.getAttribute('cy')) : 0,
        nameBottomY: tbox ? tbox.y + tbox.height : 0,
        firstTextY: texts[0] ? Number(texts[0].getAttribute('y')) : 0,
        lines: texts.map(t => t.textContent)
      };
    });
    return { hasLayer: true, pins };
  });

  ok(pinInfo.hasLayer && pinInfo.pins.length === 2, '5F 지도 화면에 위험 매장 붉은 점 레이어(#map-risk-overlay-layer) 2곳 표시됨');
  const mk = pinInfo.pins.find(x => x.store === '메종키츠네');
  ok(mk && mk.dotFill === '#B42318', '붉은색 점(#B42318)으로 표시됨');
  ok(mk && mk.dotY > mk.nameBottomY && mk.firstTextY > mk.dotY, '점 위치가 매장명 아래이고, 위험내역이 점 아래에 배치됨');
  ok(mk && mk.lines.some(l => /소화기 1~5일 미점검/.test(l)) && mk.lines.some(l => /리튬배터리/.test(l)), '위험도 내역 텍스트 정상 표시: ' + JSON.stringify(mk && mk.lines));

  await shot(p, 'shot_map_risk_5f.png');

  ok(errs.length === 0, '페이지 JS 오류 없음' + (errs.length ? ': ' + errs.join('; ') : ''));
  await b.close();
  srv.close();
  console.log(fail ? `FAIL (${fail})` : 'ALL OK');
  process.exit(fail ? 1 : 0);
})();
