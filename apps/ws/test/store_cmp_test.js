// 매장명 비교·수정 화면 시험 (WS_매장명비교): 점검 메뉴 맨 아래 진입 · 선택 배지 대비 · 4종 비교 · 원클릭 맞춤 · DB 반영 · 엑셀 내려받기
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');

const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const run = (fn, ...args) => fetch('http://localhost:' + (process.env.WS_TEST_PORT || 8123) + '/run', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json());

// 가짜 SheetJS(XLSX) — 브라우저 안에서 테스트용 엑셀 읽기/내려받기를 인터넷 없이 검증
const FAKE_XLSX = `
window.XLSX = {
  read(buf) {
    const txt = new TextDecoder().decode(new Uint8Array(buf));
    return JSON.parse(txt);
  },
  utils: {
    sheet_to_json(ws) { return ws._aoa || []; },
    encode_cell({ r, c }) { return r + ':' + c; },
    book_new() { return { SheetNames: [], Sheets: {} }; },
    aoa_to_sheet(aoa) { return { _aoa: aoa }; },
    book_append_sheet(wb, ws, name) { wb.SheetNames.push(name); wb.Sheets[name] = ws; }
  },
  writeFile(wb, fname) { window.__lastExport = { fname, wb }; }
};
`;

(async () => {
  await fetch('http://localhost:' + (process.env.WS_TEST_PORT || 8123) + '/seed');
  const SG = fs.readFileSync(path.join(__dirname, 'sig_b64.txt'), 'utf8');
  const lg = await run('login', '1234', 'pc1', SG, 'S001');
  const tok = lg.token;
  // 전열필증 DB에 테스트 매장 3곳 등록
  await run('ehStoreSave', tok, { floor: '1F', name: '루이 비통' });
  await run('ehStoreSave', tok, { floor: '1F', name: '디올' });
  await run('ehStoreSave', tok, { floor: '1F', name: '불가리' });

  const b = await chromium.launch();
  const c = await b.newContext({ viewport: { width: 1280, height: 860 } });
  const errs = [];
  await c.route('https://fonts.googleapis.com/**', r => r.fulfill({ contentType: 'text/css', body: '' }));
  await c.route('https://cdnjs.cloudflare.com/**', r => r.fulfill({ contentType: 'application/javascript', body: FAKE_XLSX }));
  const p = await c.newPage();
  p.on('pageerror', e => errs.push(e.message));
  await p.addInitScript(FAKE_XLSX);

  await p.goto('http://localhost:' + (process.env.WS_TEST_PORT || 8123) + '/index');
  await p.locator('.key').first().waitFor();
  await p.locator('#loginStaff option[value="S001"]').waitFor({ state: 'attached' });
  await p.selectOption('#loginStaff', 'S001');
  for (const k of '1234') await p.click(`.key:text-is("${k}")`);
  await p.waitForSelector('.grid6');
  await p.click('.tile:has(b:text-is("점검"))');
  await p.waitForSelector('.row:has-text("매장명 비교·수정")');

  // 1) 점검 메뉴 맨 아래 위치 확인
  const lastRowTxt = await p.locator('.wrap.list .row').last().innerText();
  ok(/매장명 비교·수정/.test(lastRowTxt), '1) [점검] 메뉴 맨 아래에 「매장명 비교·수정」 위치');

  await p.click('.row:has-text("매장명 비교·수정")');
  await p.waitForSelector('.scmp-tbl');
  await p.waitForFunction(() => document.body.innerText.includes('자동 불러옴'));
  ok(await p.locator('.scmp-tbl tbody tr').count() >= 3, '2) 화면 진입 시 ③ 앱 전열필증 DB 자동 불러옴');

  // 3) ④ 열화상 리포트 「선택」 배지 글자색 vs 배경색 대비 확인
  const optStyle = await p.locator('.scmp-b.opt').evaluate(el => {
    const cs = getComputedStyle(el);
    return { color: cs.color, bg: cs.backgroundColor, text: el.textContent.trim() };
  });
  ok(optStyle.text === '선택' && optStyle.color !== optStyle.bg && optStyle.color !== 'rgba(0, 0, 0, 0)', '3) ④ 열화상 리포트 「선택」 배지 글자·배경 구분 명확 (' + optStyle.color + ' / ' + optStyle.bg + ')');

  // 4) ① 지도 엑셀 + ② 전열 엑셀 + ④ 열화상 파일 업로드
  const mapWb = { SheetNames: ['1층'], Sheets: { '1층': { _aoa: [['순번', '매장명', '비고'], ['1', '루이비통', ''], ['2', '디올 부티크', ''], ['3', '불가리', '']] } } };
  const ehWb = { SheetNames: ['1F'], Sheets: { '1F': { _aoa: [['매장명', '기기명'], ['루이 비통', '히터'], ['크리스챤디올', '포트'], ['불가리', '온풍기']] } } };
  const thWb = { SheetNames: ['1층'], Sheets: { '1층': { _aoa: [['매장명', '온도'], ['루이비통', '25'], ['디올', '28']] } } };

  await p.locator('input[onchange="scmpPickMap(this)"]').setInputFiles({ name: '에비뉴엘_매장대장.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from(JSON.stringify(mapWb), 'utf8') });
  await p.locator('input[onchange="scmpPickEh(this)"]').setInputFiles({ name: '전열기_관리대장.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from(JSON.stringify(ehWb), 'utf8') });
  await p.locator('input[onchange="scmpPickThermal(this)"]').setInputFiles({ name: '열화상_목록.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from(JSON.stringify(thWb), 'utf8') });

  await p.waitForFunction(() => document.body.innerText.includes('표기 다름'));
  const txt = await p.locator('.scmp-tbl').innerText();
  ok(/루이비통/.test(txt) && /표기 다름/.test(txt) && /이름 다름/.test(txt) && /일치/.test(txt), '4) 4종 자료 자동 비교 (일치 · 표기 다름 · 이름 다름 분류)');

  // 5) 스크린샷 저장 (실제 구현 화면 확인용)
  const artShot = 'C:\\Users\\Administrator\\.gemini\\antigravity\\brain\\2cd198a6-e491-40c8-82cb-cf5dd517e933\\WS_매장명비교_실제화면.png';
  await p.screenshot({ path: artShot, fullPage: true });

  // 6) [지도명으로] 원클릭 맞춤 → DB 반영 확인창 → 실제 DB 수정 검증
  await p.locator('tr:has-text("루이비통") button:has-text("지도명으로")').click();
  await p.locator('tr:has-text("디올 부티크") button:has-text("지도명으로")').click();
  ok(await p.locator('#scmpBtnCnt').innerText() === '2', '5) [지도명으로] 원클릭 맞춤 2건 선택 집계');

  await p.click('button:has-text("선택 항목 전열 DB 반영")');
  await p.waitForSelector('.dlg-h:has-text("일괄 변경 확인 (2건)")');
  ok(true, '6) 변경 전·후 확인창 표시');

  await p.click('button:has-text("확인 · DB 반영")');
  await p.waitForFunction(() => document.body.innerText.includes('2건을 반영했습니다'));
  const ehAfter = await run('ehList', tok, '1F');
  const dbNames = (ehAfter.names || []).map(x => x[1]);
  ok(dbNames.includes('루이비통') && dbNames.includes('디올 부티크') && !dbNames.includes('루이 비통'), '7) 전열필증 DB 매장명 실제 반영 완료: ' + dbNames.join(', '));

  // 8) 전열 엑셀 수정본 & 열화상 불일치 표 내려받기
  await p.click('button:has-text("전열 엑셀 수정본 받기")');
  const expEh = await p.evaluate(() => window.__lastExport && window.__lastExport.fname);
  ok(/^전열필증_매장명수정_\d{8}\.xlsx$/.test(expEh || ''), '8) 전열 엑셀 수정본 내려받기: ' + expEh);

  await p.click('button:has-text("열화상 불일치 표 받기")');
  const expTh = await p.evaluate(() => window.__lastExport && window.__lastExport.fname);
  ok(/^열화상_매장명_불일치_\d{8}\.xlsx$/.test(expTh || ''), '9) 열화상 불일치 표 내려받기: ' + expTh);

  ok(!errs.length, '10) 화면 오류 없음 ' + errs.join(' / '));
  await b.close();
})().catch(e => { console.log('FAIL ' + e.message); process.exit(1); });
