// 생성물(Index.html · fm/ws/app.html)이 조각(parts/)과 일치하는지 확인 (3순위 14번)
const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const WS = path.join(__dirname, '..');
const FM_APP = path.join(WS, '..', '..', 'fm', 'ws', 'app.html');
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

let fail = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fail++; };

try {
  execFileSync('python', [path.join(WS, 'tools', 'build_index.py'), '--check'], { cwd: WS, stdio: 'pipe' });
  ok(true, 'src/Index.html ↔ parts/ 조각 일치');
} catch (e) {
  ok(false, 'src/Index.html ↔ parts/ 불일치 (npm run build:index 필요)');
}

const before = sha(FM_APP);
execFileSync('python', [path.join(WS, 'tools', 'build_fm.py')], { cwd: WS, stdio: 'pipe' });
const after = sha(FM_APP);
ok(before === after, 'fm/ws/app.html ↔ 최신 빌드 결과 일치');

// 3순위 16번: ws-api.js 영어 오류 → 한국어 번역 확인
const vm = require('vm');
const fakeWin = { WS_CONFIG: { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'k' }, supabase: { createClient: () => ({}) } };
vm.runInNewContext(fs.readFileSync(path.join(WS, '..', '..', 'fm', 'ws', 'ws-api.js'), 'utf8'), { window: fakeWin, Date, Math, Object, Set, String, Number, Error, Promise });
const koErr = fakeWin.WS_API.koErr;
ok(koErr('LOGIN') === 'LOGIN', 'koErr: LOGIN 트리거 유지');
ok(/인터넷 연결/.test(koErr(new Error('Failed to fetch'))), 'koErr: Failed to fetch → 한국어');
ok(/권한이 없습니다/.test(koErr(new Error('permission denied for table staff'))), 'koErr: permission denied → 한국어');
ok(/크기가 너무 큽니다/.test(koErr(new Error('Payload too large'))), 'koErr: Payload too large → 한국어');
ok(/지원하지 않는 파일/.test(koErr(new Error('mime type text/html is not supported'))), 'koErr: mime type not supported → 한국어');
ok(/이미 같은 내용/.test(koErr(new Error('duplicate key value violates unique constraint'))), 'koErr: duplicate key → 한국어');

console.log(fail ? '\n생성물 일치 시험 실패 ' + fail + '개' : '\n생성물 일치 시험 통과');
process.exit(fail ? 1 : 0);
