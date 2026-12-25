// 시험 한 번에 돌리기: npm run test:all
// 1) 서버 시험(가짜 구글 시트) 2) 화면 시험 — 시험마다 가짜 서버를 새로 띄워 서로 섞이지 않게 함
const { spawn, spawnSync } = require('child_process');
const path = require('path');
const T = __dirname;
const UI = ['sign_test.js', 'login_test.js', 'status_test.js', 'label_test.js', 'cam_test.js', 'torch_test.js', 'nw_test.js', 'tbm_test.js', 'att_test.js', 'eh_test.js', 'theme_test.js', 'cs_test.js', 'thermal_launch_test.js', 'cad_test.js', 'set_test.js', 'log_test.js'];
const SQL_SB = ['sql_test.js', 'equip_sql_test.js', 'offline_sql_test.js', 'archive_test.js', 'sb_login_test.js', 'sb_docs_test.js', 'sb_equip_test.js', 'sb_climate_test.js', 'sb_spec_test.js',
  'sb_map_test.js', 'store_book_test.js', 'sb_map_book_test.js', 'sb_map_mobile_test.js', 'route_test.js', 'sb_map_route_test.js', 'sb_map_floor_test.js', 'sb_map_lock_test.js', 'sb_map_util_test.js', 'sb_map_centerline_test.js', 'sb_map_shape_test.js', 'sb_map_wall_test.js', 'sb_map_floor_edit_test.js', 'sb_map_floor_fill_test.js', 'sb_map_eraser_test.js', 'sb_map_corridor_test.js', 'sb_map_hvac_test.js', 'sb_map_fix_test.js', 'back_test.js', 'offline_test.js', 'migrate_test.js'];
let fail = 0;
// 바로가기 페이지(저장소 fm/ 그대로, fm_serve.js) — http://localhost:8124 (카메라·손전등 시험용)
const http = require('http'), net = require('net');
const fmFile = require('./fm_serve.js');
const getFreePort = () => new Promise((ok, no) => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => ok(p)); }); s.on('error', no); });
let FM_PORT = 8124, TEST_PORT = 8123;
const fmSrv = http.createServer((req, res) => {
  let out;
  try { out = fmFile(decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, ''), 'http://localhost:' + TEST_PORT + '/exec'); }
  catch (e) { if (/fm_serve/.test(e.message)) { console.log('ERR ' + e.message); fail++; } res.statusCode = 404; return res.end(); }
  res.setHeader('content-type', out.type); res.end(out.body);
});
function runNode(file, extraEnv) {   // 따로 띄워 돌림 (그동안 위의 바로가기 페이지 흉내가 응답할 수 있게)
  return new Promise(done => {
    const c = spawn(process.execPath, [path.join(T, file)], { cwd: T, env: Object.assign({}, process.env, extraEnv || {}) });
    let out = '';
    c.stdout.on('data', d => out += d); c.stderr.on('data', d => out += d);
    const timer = setTimeout(() => c.kill(), 180000);
    c.on('close', code => {
      clearTimeout(timer);
      const bad = code !== 0 || /^(FAIL|ERR)\b/m.test(out);
      console.log((bad ? '✗ ' : '✓ ') + file);
      if (bad) { fail++; console.log(out.split('\n').filter(l => /FAIL|ERR|Error|오류:/.test(l)).slice(0, 15).join('\n')); }
      done();
    });
  });
}
(async () => {
  await new Promise(ok => fmSrv.listen(0, () => { FM_PORT = fmSrv.address().port; ok(); }));
  TEST_PORT = await getFreePort();
  const portEnv = { WS_TEST_PORT: String(TEST_PORT), WS_FM_PORT: String(FM_PORT) };
  await runNode('build_check_test.js', portEnv);
  await runNode('server_test.js', portEnv);
  for (const f of UI) {
    const srv = spawn(process.execPath, [path.join(T, 'web.js')], { cwd: T, env: Object.assign({}, process.env, portEnv, { REAL_CLOCK: '1' }) });
    await new Promise(ok => { srv.stdout.on('data', d => { if (String(d).indexOf('listening') !== -1) ok(); }); setTimeout(ok, 4000); });
    await runNode(f, portEnv);
    srv.kill();
    await new Promise(ok => setTimeout(ok, 300));
  }
  fmSrv.close();
  // 3) 운영 경로(Supabase SQL · sb_* 화면) 시험 (2순위 7번)
  spawnSync('python', [path.join(T, '..', 'tools', 'build_fm.py')], { cwd: path.join(T, '..') });
  for (const f of SQL_SB) await runNode(f);
  // 시험 중 생긴 임시 캡처(shot_*.png) 정리
  const fs = require('fs');
  for (const dir of [T, path.join(T, '..')]) {
    try { for (const x of fs.readdirSync(dir)) if (/^shot_.*\.png$/.test(x)) fs.unlinkSync(path.join(dir, x)); } catch (e) {}
  }
  console.log(fail ? '\n실패 ' + fail + '개' : '\n모두 통과');
  process.exit(fail ? 1 : 0);
})();
