import json
import os
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
import webbrowser
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

if sys.stdout is None:
    sys.stdout = open(os.devnull, "w", encoding="utf-8")
if sys.stderr is None:
    sys.stderr = open(os.devnull, "w", encoding="utf-8")

from koone_gas_fetcher import (
    delete_koone_account,
    fetch_koone_bills,
    get_public_koone_accounts,
    load_koone_accounts,
    save_koone_account,
)

PORT = 8091
APP_DIR = (
    os.path.dirname(os.path.abspath(sys.executable))
    if getattr(sys, "frozen", False)
    else os.path.dirname(os.path.abspath(__file__))
)
DESKTOP_DIR = os.path.join(os.path.expanduser("~"), "Desktop")

DEFAULT_ACCOUNTS = [
    {"store_name": "직원식당(a18256024)", "match_keyword": "직원식당", "id": "m18472700", "pw": "m18472700", "is_staff": True},
    {"store_name": "아그라(a18169097)", "match_keyword": "아그라", "id": "m18169097", "pw": "max18169097", "is_staff": False},
    {"store_name": "해남천일관", "match_keyword": "해남천일관", "id": "hncig1924", "pw": "Jung2026!", "is_staff": False},
    {"store_name": "스시이세이(a25297477)", "match_keyword": "스시이세이", "id": "isei2022", "pw": "dltpdl2022@", "is_staff": False},
    {"store_name": "목탄장(A25995913)", "match_keyword": "목탄장", "id": "tmghd0410", "pw": "tmghd2023!", "is_staff": False},
    {"store_name": "한우리(a22888900)", "match_keyword": "한우리", "id": "max22855757", "pw": "@m22855757", "is_staff": False},
    {"store_name": "JS가든", "match_keyword": "JS가든", "id": "jsgarden22", "pw": "JSGARDEN22!", "is_staff": False},
    {"store_name": "라콘차", "match_keyword": "라콘차", "id": "laconcha1", "pw": "fkzhsck1!", "is_staff": False},
    {"store_name": "더페어링", "match_keyword": "더페어링", "id": "thepairing1", "pw": "dhkdlstkfkd1!", "is_staff": False},
    {"store_name": "히츠노야", "match_keyword": "히츠노야", "id": "jtbkorea78", "pw": "jtb97906912!", "is_staff": False},
    {"store_name": "키이로", "match_keyword": "키이로", "id": "jtbkorea77", "pw": "jtb97906912!", "is_staff": False},
]


def ensure_accounts_file():
    path = os.path.join(APP_DIR, "koone_accounts.json")
    if not os.path.isfile(path):
        with open(path, "w", encoding="utf-8") as f:
            json.dump(DEFAULT_ACCOUNTS, f, ensure_ascii=False, indent=2)


JOB_LOCK = threading.Lock()
JOB_STATE = {
    "running": False,
    "phase": "idle",
    "current_index": 0,
    "total": 0,
    "current_store": "",
    "current_id": "",
    "results": [],
    "merged_pdf_path": "",
    "merged_pdf_name": "",
    "error": "",
}


HTML_PAGE = """<!DOCTYPE html>
<html lang="ko">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>코원(SK E&S) 고지서 자동 수집기</title>
  <style>
    :root {
      --navy: #1E3A5F;
      --white: #FFFFFF;
      --text-sub: #5F6B7A;
      --line: #D8DDE5;
      --tint: #F1F4F8;
      --error: #B42318;
      --radius: 2px;
      --font: 'Noto Sans KR', 'Malgun Gothic', system-ui, -apple-system, sans-serif;
    }
    * { box-sizing: border-box; }
    html, body {
      margin: 0; padding: 0;
      background: var(--white);
      color: var(--navy);
      font-family: var(--font);
      font-size: 14px;
      line-height: 1.45;
    }
    .top-bar {
      height: 52px;
      background: var(--navy);
      color: var(--white);
      padding: 0 20px;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .top-bar h1 { margin: 0; font-size: 17px; font-weight: 600; }
    .top-bar span { font-size: 12px; color: var(--tint); }
    .wrap { max-width: 920px; margin: 0 auto; padding: 20px; display: flex; flex-direction: column; gap: 14px; }
    .path-box {
      border: 1px solid var(--line);
      border-radius: var(--radius);
      background: var(--tint);
      padding: 10px 14px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
      font-size: 13px;
    }
    .controls { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .btn {
      height: 38px;
      padding: 0 14px;
      border-radius: var(--radius);
      font-family: inherit;
      font-size: 13.5px;
      font-weight: 600;
      cursor: pointer;
      border: 1px solid var(--navy);
      background: var(--white);
      color: var(--navy);
    }
    .btn:hover { background: var(--tint); }
    .btn-pri { background: var(--navy); color: var(--white); }
    .btn-pri:disabled { opacity: 0.55; cursor: not-allowed; }
    .btn-sm { height: 28px; padding: 0 10px; font-size: 12px; }
    .btn-err { border-color: var(--error); color: var(--error); }
    .prog-box {
      border: 1px solid var(--navy);
      border-radius: var(--radius);
      padding: 10px 14px;
      background: var(--white);
      font-size: 13px;
    }
    .prog-bar {
      width: 100%; height: 8px;
      background: var(--tint);
      border: 1px solid var(--line);
      border-radius: var(--radius);
      margin-top: 6px;
      overflow: hidden;
    }
    .prog-fill { height: 100%; width: 0%; background: var(--navy); }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { border: 1px solid var(--line); padding: 7px 8px; }
    th { background: var(--tint); font-weight: 600; text-align: center; }
    .tc { text-align: center; }
    .badge-ok {
      display: inline-block; padding: 2px 8px;
      background: var(--navy); color: var(--white);
      border-radius: var(--radius); font-size: 11.5px;
    }
    .badge-err {
      display: inline-block; padding: 2px 8px;
      border: 1px solid var(--error); color: var(--error);
      border-radius: var(--radius); font-size: 11.5px; font-weight: 600;
    }
    .acct-panel {
      border: 1px solid var(--line);
      border-radius: var(--radius);
      padding: 12px;
      background: var(--tint);
      display: none;
    }
    .inp {
      width: 100%; height: 30px; padding: 0 8px;
      border: 1px solid var(--line); border-radius: var(--radius);
      font-family: inherit; font-size: 12.5px;
    }
  </style>
</head>
<body>
  <header class="top-bar">
    <h1>코원(SK E&amp;S) 고지서 자동 수집기</h1>
    <span>에비뉴엘 시설팀 · 단일 PDF 바탕화면 저장</span>
  </header>
  <main class="wrap">
    <div class="path-box">
      <div><strong>기본 저장 위치:</strong> <span id="desktopPathText">-</span></div>
      <button type="button" class="btn btn-sm" onclick="openDesktopFolder()">바탕화면 폴더 열기</button>
    </div>

    <div class="controls">
      <button type="button" class="btn btn-pri" id="btnStart" onclick="startCollect()">전체 매장 고지서 자동 수집 시작</button>
      <button type="button" class="btn" onclick="toggleAccounts()">계정 목록 관리</button>
      <span id="statusSummary" style="font-size:13px; color:var(--text-sub);">대기 중</span>
    </div>

    <div class="prog-box" id="progBox" style="display:none;">
      <div style="display:flex; justify-content:space-between;">
        <strong id="progTitle">수집 준비 중...</strong>
        <span id="progCount">0 / 0</span>
      </div>
      <div class="prog-bar"><div class="prog-fill" id="progFill"></div></div>
      <div id="progResultFile" style="margin-top:6px; font-size:12.5px;"></div>
    </div>

    <div class="acct-panel" id="acctPanel">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
        <strong>등록된 코원 계정 목록</strong>
        <button type="button" class="btn btn-sm" onclick="toggleAccounts()">닫기</button>
      </div>
      <div style="display:grid; grid-template-columns:1fr 1fr 1fr auto; gap:6px; margin-bottom:10px;">
        <input type="text" class="inp" id="newStoreName" placeholder="매장명 (예: 직원식당)">
        <input type="text" class="inp" id="newId" placeholder="아이디">
        <input type="password" class="inp" id="newPw" placeholder="비밀번호">
        <button type="button" class="btn btn-sm btn-pri" onclick="addAccount()">+ 추가</button>
      </div>
      <table style="background:var(--white);">
        <thead><tr><th>매장명</th><th>아이디</th><th>비밀번호(변경 시 입력)</th><th style="width:130px;">관리</th></tr></thead>
        <tbody id="acctBody"></tbody>
      </table>
    </div>

    <table>
      <thead>
        <tr>
          <th style="width:60px;">순번</th>
          <th style="width:240px;">매장명</th>
          <th style="width:180px;">아이디</th>
          <th style="width:110px;">상태</th>
          <th>비고</th>
        </tr>
      </thead>
      <tbody id="resultBody"></tbody>
    </table>
  </main>

  <script>
    let ACCOUNTS = [];
    let pollTimer = null;

    async function loadInit() {
      const res = await fetch('/api/accounts');
      const data = await res.json();
      ACCOUNTS = data.accounts || [];
      document.getElementById('desktopPathText').textContent = data.desktop_dir || '바탕화면';
      renderAccounts();
      renderResults([]);
    }

    function toggleAccounts() {
      const el = document.getElementById('acctPanel');
      el.style.display = el.style.display === 'none' || !el.style.display ? 'block' : 'none';
    }

    function renderAccounts() {
      const tbody = document.getElementById('acctBody');
      tbody.innerHTML = ACCOUNTS.map((a, idx) => `
        <tr>
          <td><input type="text" class="inp" id="acc_name_${idx}" value="${esc(a.store_name)}"></td>
          <td><input type="text" class="inp" id="acc_id_${idx}" value="${esc(a.id)}"></td>
          <td><input type="password" class="inp" id="acc_pw_${idx}" placeholder="변경 시 입력"></td>
          <td class="tc">
            <button type="button" class="btn btn-sm" onclick="saveAccount(${idx}, '${esc(a.id)}')">저장</button>
            <button type="button" class="btn btn-sm btn-err" onclick="deleteAccount('${esc(a.id)}')">삭제</button>
          </td>
        </tr>
      `).join('');
    }

    async function addAccount() {
      const store_name = document.getElementById('newStoreName').value.trim();
      const id = document.getElementById('newId').value.trim();
      const pw = document.getElementById('newPw').value.trim();
      const res = await fetch('/api/accounts/save', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orig_id: '', store_name, id, pw })
      });
      const data = await res.json();
      if (!res.ok) return alert(data.message || '추가 실패');
      ACCOUNTS = data.accounts || [];
      document.getElementById('newStoreName').value = '';
      document.getElementById('newId').value = '';
      document.getElementById('newPw').value = '';
      renderAccounts();
      renderResults([]);
    }

    async function saveAccount(idx, origId) {
      const store_name = document.getElementById(`acc_name_${idx}`).value.trim();
      const id = document.getElementById(`acc_id_${idx}`).value.trim();
      const pw = document.getElementById(`acc_pw_${idx}`).value.trim();
      const res = await fetch('/api/accounts/save', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orig_id: origId, store_name, id, pw })
      });
      const data = await res.json();
      if (!res.ok) return alert(data.message || '저장 실패');
      ACCOUNTS = data.accounts || [];
      renderAccounts();
      renderResults([]);
      alert('저장되었습니다.');
    }

    async function deleteAccount(id) {
      if (!confirm(`계정 '${id}'를 삭제할까요?`)) return;
      const res = await fetch('/api/accounts/delete', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id })
      });
      const data = await res.json();
      if (!res.ok) return alert(data.message || '삭제 실패');
      ACCOUNTS = data.accounts || [];
      renderAccounts();
      renderResults([]);
    }

    function renderResults(results) {
      const map = {};
      (results || []).forEach(r => { map[r.id] = r; });
      const tbody = document.getElementById('resultBody');
      tbody.innerHTML = ACCOUNTS.map((a, idx) => {
        const r = map[a.id];
        let badge = '<span style="color:var(--text-sub);">대기</span>';
        let note = '-';
        if (r) {
          if (r.status === 'success') {
            badge = '<span class="badge-ok">완료</span>';
            note = `사용량 ${Number(r.usage || 0).toLocaleString()} / 금액 ${Number(r.amount || 0).toLocaleString()}원`;
          } else {
            badge = '<span class="badge-err">실패</span>';
            note = esc(r.message || '오류');
          }
        }
        return `<tr><td class="tc">${idx + 1}</td><td><strong>${esc(a.store_name)}</strong></td><td>${esc(a.id)}</td><td class="tc">${badge}</td><td>${note}</td></tr>`;
      }).join('');
    }

    async function startCollect() {
      const btn = document.getElementById('btnStart');
      btn.disabled = true;
      document.getElementById('progBox').style.display = 'block';
      document.getElementById('progResultFile').textContent = '';
      const res = await fetch('/api/start', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        btn.disabled = false;
        return alert(data.message || '시작 실패');
      }
      if (pollTimer) clearInterval(pollTimer);
      pollTimer = setInterval(pollStatus, 1200);
      pollStatus();
    }

    async function pollStatus() {
      const res = await fetch('/api/status');
      const st = await res.json();
      const total = st.total || ACCOUNTS.length || 1;
      const done = (st.results || []).length;
      const pct = Math.min(100, Math.round((done / total) * 100));
      document.getElementById('progCount').textContent = `${done} / ${total}`;
      document.getElementById('progFill').style.width = `${pct}%`;
      renderResults(st.results || []);

      if (st.running) {
        document.getElementById('progTitle').textContent = `수집 중: ${st.current_store || ''} (${st.current_id || ''})`;
        document.getElementById('statusSummary').textContent = '수집 진행 중...';
        return;
      }
      clearInterval(pollTimer);
      document.getElementById('btnStart').disabled = false;
      if (st.phase === 'done') {
        document.getElementById('progTitle').textContent = '수집 완료 (바탕화면 단일 PDF 저장됨)';
        document.getElementById('statusSummary').textContent = '완료';
        document.getElementById('progResultFile').innerHTML = st.merged_pdf_path
          ? `<strong>저장 파일:</strong> ${esc(st.merged_pdf_path)}`
          : '병합된 PDF가 없습니다.';
      } else if (st.phase === 'error') {
        document.getElementById('progTitle').textContent = '수집 오류';
        document.getElementById('statusSummary').textContent = st.error || '오류';
      }
    }

    async function openDesktopFolder() {
      await fetch('/api/open_desktop', { method: 'POST' });
    }

    function esc(s) {
      return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    loadInit();
  </script>
</body>
</html>
"""


class KooneCollectorHandler(BaseHTTPRequestHandler):
    def _send_json(self, code, data):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path in ("/", "/index.html"):
            body = HTML_PAGE.encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if parsed.path == "/api/accounts":
            ensure_accounts_file()
            self._send_json(200, {
                "status": "success",
                "desktop_dir": DESKTOP_DIR,
                "accounts": get_public_koone_accounts(APP_DIR),
            })
            return
        if parsed.path == "/api/status":
            with JOB_LOCK:
                self._send_json(200, dict(JOB_STATE))
            return
        self._send_json(404, {"status": "error", "message": "Not Found"})

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        length = int(self.headers.get("Content-Length", "0") or 0)
        raw = self.rfile.read(length) if length > 0 else b"{}"
        try:
            payload = json.loads(raw.decode("utf-8") or "{}")
        except Exception:
            payload = {}

        if parsed.path == "/api/accounts/save":
            try:
                accs = save_koone_account(
                    APP_DIR,
                    payload.get("orig_id", ""),
                    payload.get("store_name", ""),
                    payload.get("id", ""),
                    payload.get("pw", ""),
                )
                self._send_json(200, {"status": "success", "accounts": accs})
            except Exception as e:
                self._send_json(400, {"status": "error", "message": str(e)})
            return

        if parsed.path == "/api/accounts/delete":
            try:
                accs = delete_koone_account(APP_DIR, payload.get("id", ""))
                self._send_json(200, {"status": "success", "accounts": accs})
            except Exception as e:
                self._send_json(400, {"status": "error", "message": str(e)})
            return

        if parsed.path == "/api/open_desktop":
            try:
                os.makedirs(DESKTOP_DIR, exist_ok=True)
                if sys.platform.startswith("win"):
                    os.startfile(DESKTOP_DIR)
                else:
                    subprocess.Popen(["xdg-open", DESKTOP_DIR])
                self._send_json(200, {"status": "success"})
            except Exception as e:
                self._send_json(500, {"status": "error", "message": str(e)})
            return

        if parsed.path == "/api/start":
            ensure_accounts_file()
            with JOB_LOCK:
                if JOB_STATE["running"]:
                    self._send_json(409, {"status": "error", "message": "이미 수집이 진행 중입니다."})
                    return
                accs = load_koone_accounts(APP_DIR)
                JOB_STATE.update({
                    "running": True,
                    "phase": "running",
                    "current_index": 0,
                    "total": len(accs),
                    "current_store": "",
                    "current_id": "",
                    "results": [],
                    "merged_pdf_path": "",
                    "merged_pdf_name": "",
                    "error": "",
                })

            def _worker():
                tmp_fnb_dir = tempfile.mkdtemp(prefix="koone_standalone_")
                try:
                    period = datetime.now().strftime("%Y.%m")
                    def _cb(info):
                        with JOB_LOCK:
                            JOB_STATE.update({
                                "current_index": info.get("current_index", 0),
                                "total": info.get("total", 0),
                                "current_store": info.get("current_store", ""),
                                "current_id": info.get("current_id", ""),
                                "results": info.get("results", []),
                            })

                    res = fetch_koone_bills(
                        base_dir=APP_DIR,
                        fnb_dir=tmp_fnb_dir,
                        output_dir=DESKTOP_DIR,
                        period=period,
                        rel_prefix="",
                        fnb_stores=[],
                        progress_cb=_cb,
                    )
                    with JOB_LOCK:
                        JOB_STATE.update({
                            "running": False,
                            "phase": "done",
                            "results": res.get("results") or [],
                            "merged_pdf_path": res.get("merged_pdf_path") or "",
                            "merged_pdf_name": res.get("merged_pdf_name") or "",
                        })
                except Exception as ex:
                    with JOB_LOCK:
                        JOB_STATE.update({
                            "running": False,
                            "phase": "error",
                            "error": str(ex),
                        })
                finally:
                    import shutil
                    shutil.rmtree(tmp_fnb_dir, ignore_errors=True)

            threading.Thread(target=_worker, daemon=True).start()
            self._send_json(200, {"status": "started"})
            return

        self._send_json(404, {"status": "error", "message": "Not Found"})

    def log_message(self, format, *args):
        return


def _is_port_open(host="127.0.0.1", port=PORT, timeout=0.4):
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


def main():
    ensure_accounts_file()
    url = f"http://127.0.0.1:{PORT}/"
    if _is_port_open("127.0.0.1", PORT):
        webbrowser.open(url)
        return
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), KooneCollectorHandler)
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    for _ in range(30):
        if _is_port_open("127.0.0.1", PORT, timeout=0.2):
            break
        time.sleep(0.1)
    webbrowser.open(url)
    try:
        threading.Event().wait()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
