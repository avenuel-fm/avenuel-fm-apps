const { chromium } = require('playwright');
const fs = require('fs');
const QRLIB = fs.readFileSync(require.resolve('qrcodejs2/qrcode.min.js'), 'utf8');
(async () => {
  await (await fetch('http://localhost:' + (process.env.WS_TEST_PORT || 8123) + '/seed')).json();
  const b = await chromium.launch(); const c = await b.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
  await c.route('https://cdnjs.cloudflare.com/**', r => r.fulfill({ contentType: 'application/javascript', body: QRLIB }));
  await c.route('https://fonts.googleapis.com/**', r => r.fulfill({ contentType: 'text/css', body: '' }));
  const p = await c.newPage(); const errs=[]; p.on('pageerror', e => errs.push(e.message));
  await p.goto('http://localhost:' + (process.env.WS_TEST_PORT || 8123) + '/index');
  await p.locator('#loginStaff option[value="S001"]').waitFor({ state: 'attached' });
  await p.selectOption('#loginStaff', 'S001');
  for (const k of '1234') await p.click(`.key:text-is("${k}")`);
  await p.waitForSelector('.grid6'); await p.click('.tile:has(b:text-is("점검"))'); await p.click('text=소화기/소화전/공기호흡기 점검');
  await p.screenshot({ path: 'shot_fire_menu.png' });   // ③ 소화전·공기호흡기 현황·④⑤ 입력은 sb_equip_test.js 가 시험 (결정 224)
  await p.click('text=① 소화기/소화전/공기호흡기 QR 관리'); await p.waitForSelector('.ac-h'); await p.waitForTimeout(400);   // 층 줄(모두 접힘) — 등록하면 그 층·위치가 펼쳐짐 (결정 224)
  await p.evaluate(() => addDialog()); await p.fill('#aStore', '샤넬'); await p.selectOption('#aFloor', '1F'); await p.click('#aBtn');
  await p.waitForSelector('.fe b:text-is("샤넬-소화기1")');   // 목록 줄이 뜰 때까지 — 'text=' 는 등록창의 이름 미리보기에도 걸려 바로 지나감
  await p.evaluate(() => addDialog()); await p.fill('#aStore', '루이비통 메종 에비뉴엘'); await p.selectOption('#aFloor', '1F'); await p.click('#aBtn');
  await p.waitForSelector('.fe b:text-is("루이비통 메종 에비뉴엘-소화기1")');
  await p.click('button:has-text("모두 펼치기")'); await p.waitForSelector('.fe >> nth=4');
  const boxes = p.locator('.fe input[type=checkbox]'); const n = await boxes.count();
  for (let i = 0; i < n; i++) await boxes.nth(i).check();
  if (n !== 5) console.log('FAIL 고를 소화기가 5대가 아님:', n);
  await p.evaluate(() => loadQr());   // 목록을 다시 불러와도 직접 고른 것은 남음
  if (await p.locator('.fe input:checked').count() !== 5) console.log('FAIL 다시 불러오니 선택이 풀림');
  await p.evaluate(() => { window.print = () => { window.__printed = true; }; });
  await p.click('button:has-text("출력")'); await p.waitForSelector('text=라벨 미리보기');
  await p.screenshot({ path: 'shot_preview.png' });
  await p.click('.pvpre button:has-text("40×40")'); await p.waitForSelector('text=40×40mm');
  await p.click('.pvpre button:has-text("50×50")'); await p.waitForSelector('text=50×50mm');
  await p.screenshot({ path: 'shot_preview.png' });
  await p.click('#pvGo'); await p.waitForFunction(() => window.__printed);
  console.log('인쇄 호출:', await p.evaluate(() => !!window.__printed));
  await p.emulateMedia({ media: 'print' });
  const info = await p.$$eval('#print .label', ls => ls.map(l => { const r=l.getBoundingClientRect(), b=l.querySelector('b'); return [b.textContent, Math.round(r.width)+'x'+Math.round(r.height), b.scrollWidth>b.clientWidth?'잘림':'다 보임']; }));
  console.log(info.slice(0,3));
  const q = await p.$$eval('#print .label img', ims => ims.slice(0,3).map(im => [im.style.width, im.naturalWidth]));
  console.log('QR 크기(mm, 그림px):', q);
  const tokens = await p.evaluate(() => S.qr.items.map(i => i.token.length));
  console.log('고유번호 길이:', [...new Set(tokens)]);
  await p.evaluate(() => { const pr=document.getElementById('print'); pr.style.cssText='display:flex;flex-wrap:wrap;gap:4mm;padding:4mm;background:#ccc'; pr.querySelectorAll('.label').forEach(l=>l.style.background='#fff'); });
  await p.locator('#print').screenshot({ path: 'shot_label.png' });
  console.log('오류:', errs.length ? errs : '없음'); await b.close();
})();
