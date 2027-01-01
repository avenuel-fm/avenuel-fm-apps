import http.server
import json
import os
import sys
import re
import shutil
import base64
import socket
import mimetypes
import threading
import urllib.parse
from datetime import datetime
from auto_sugwang_engine import (
    process_automation,
    extract_meters_preview,
    extract_elec_bill_info,
    parse_fnb_gas_file,
    parse_baek_meter_file,
    map_ws_water_stores_to_baek,
    match_fnb_store_from_text,
    parse_sangsu_receipt_image,
    parse_ebi_capture_image,
    parse_remote_meter_xls_list,
    parse_manual_meter_xlsx_list,
    load_remote_mapping_overrides,
    save_remote_mapping_override,
    load_manual_mapping_overrides,
    save_manual_mapping_override,
    load_elec_store_states,
    save_elec_store_state,
    load_elec_mode_overrides,
    save_elec_mode_override,
)
from koone_gas_fetcher import fetch_koone_bills, get_public_koone_accounts, save_koone_account

PORT = 8089
IS_FROZEN = getattr(sys, "frozen", False)
BASE_DIR = os.path.dirname(os.path.abspath(sys.executable)) if IS_FROZEN else os.path.dirname(os.path.abspath(__file__))
RESOURCE_DIR = getattr(sys, "_MEIPASS", BASE_DIR) if IS_FROZEN else BASE_DIR
UPLOAD_DIR = os.path.join(BASE_DIR, "uploads")
def _get_windows_desktop_dir():
    if sys.platform.startswith("win"):
        try:
            import ctypes
            buf = ctypes.create_unicode_buffer(260)
            if ctypes.windll.shell32.SHGetFolderPathW(0, 0x0010, 0, 0, buf) == 0 and buf.value:
                return buf.value
        except Exception:
            pass
    return os.path.join(os.path.expanduser("~"), "Desktop")


OUTPUT_DIR = os.path.join(BASE_DIR, "output")
DESKTOP_DIR = _get_windows_desktop_dir()
LAST_OUTPUT_DIR = DESKTOP_DIR if os.path.isdir(DESKTOP_DIR) else OUTPUT_DIR
HISTORY_DIR = os.path.join(BASE_DIR, "data", "history")


def _resolve_desktop_output_dir(target_year, target_month, desktop_monthly_folder=True):
    ty = int(target_year or 2026)
    tm = int(target_month or 12)
    base_out = DESKTOP_DIR if os.path.isdir(DESKTOP_DIR) else OUTPUT_DIR
    out_dir = os.path.join(base_out, f"{ty}년 {tm:02d}월 수광비") if desktop_monthly_folder else base_out
    os.makedirs(out_dir, exist_ok=True)
    return out_dir

KOONE_LOCK = threading.Lock()
KOONE_JOB = {
    "running": False,
    "phase": "idle",
    "current_index": 0,
    "total": 0,
    "current_store": "",
    "current_id": "",
    "results": [],
    "error": "",
    "merged_pdf_name": "",
    "merged_pdf_path": "",
    "merged_pdf_url": "",
}

ALLOWED_SLOTS = {
    "sugwang_prev",
    "mgmt_curr",
    "elec_bill",
    "energy_report",
    "water_op",
    "water_daily",
    "remote_meter",
    "manual_meter",
    "sangsu_photo",
    "jiha_photo",
    "ebi_capture",
}


def safe_filename(name):
    base = os.path.basename(name or "file")
    base = re.sub(r'[\\/:*?"<>|\x00-\x1f]', "_", base).strip()
    return base or "upload.bin"


def safe_period(period_str):
    p = (period_str or "").strip()
    return p if re.match(r"^\d{4}-\d{2}$", p) else ""


def get_period_upload_dir(period):
    p = safe_period(period)
    return os.path.join(UPLOAD_DIR, p) if p else UPLOAD_DIR


def scan_slot_files(upload_root, period=""):
    found = {}
    if not os.path.isdir(upload_root):
        return found
    prefix = f"/uploads/{period}" if period else "/uploads"
    for slot in ALLOWED_SLOTS:
        slot_dir = os.path.join(upload_root, slot)
        if not os.path.isdir(slot_dir):
            continue
        files = [f for f in os.listdir(slot_dir) if os.path.isfile(os.path.join(slot_dir, f))]
        if files:
            fname = files[0]
            found[slot] = {
                "path": os.path.join(slot_dir, fname),
                "filename": fname,
                "rel_url": f"{prefix}/{slot}/{urllib.parse.quote(fname)}",
            }
    return found


class CustomHandler(http.server.SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=BASE_DIR, **kwargs)

    def log_message(self, format, *args):
        if sys.stderr is None:
            return
        try:
            super().log_message(format, *args)
        except Exception:
            pass

    def end_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(204)
        self.end_headers()

    def _send_json(self, code, data):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)
        self.wfile.flush()

    def do_GET(self):
        parsed_url = urllib.parse.urlparse(self.path)
        if parsed_url.path in ("/", "/preview_ui.html", "/stores_meta.json"):
            req_name = "preview_ui.html" if parsed_url.path == "/" else os.path.basename(parsed_url.path)
            target_ui = None
            for cand_root in (BASE_DIR, RESOURCE_DIR):
                cand_p = os.path.join(cand_root, req_name)
                if os.path.isfile(cand_p):
                    target_ui = cand_p
                    break
            if target_ui:
                ctype, _ = mimetypes.guess_type(target_ui)
                with open(target_ui, "rb") as f:
                    data = f.read()
                self.send_response(200)
                self.send_header("Content-Type", (ctype or "text/html") + "; charset=utf-8")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                self.wfile.flush()
                return

        if parsed_url.path == "/api/temp_files_summary":
            try:
                def _dir_stats(dpath):
                    cnt, tot = 0, 0
                    for dp, _, fs in os.walk(dpath):
                        for f in fs:
                            fp = os.path.join(dp, f)
                            cnt += 1
                            try:
                                tot += os.path.getsize(fp)
                            except OSError:
                                pass
                    return cnt, tot

                upload_items = []
                if os.path.isdir(UPLOAD_DIR):
                    for name in sorted(os.listdir(UPLOAD_DIR)):
                        full = os.path.join(UPLOAD_DIR, name)
                        if os.path.isdir(full):
                            cnt, tot = _dir_stats(full)
                            upload_items.append({
                                "id": f"upload:{name}",
                                "name": f"uploads/{name}/",
                                "period": name,
                                "file_count": cnt,
                                "size_bytes": tot,
                            })
                backup_root = os.path.join(OUTPUT_DIR, "_backup")
                backup_items = []
                if os.path.isdir(backup_root):
                    for name in sorted(os.listdir(backup_root), reverse=True):
                        full = os.path.join(backup_root, name)
                        if os.path.isdir(full):
                            cnt, tot = _dir_stats(full)
                            backup_items.append({
                                "id": f"backup:{name}",
                                "name": f"output/_backup/{name}/",
                                "ts": name,
                                "file_count": cnt,
                                "size_bytes": tot,
                            })
                self._send_json(200, {
                    "status": "success",
                    "uploads": upload_items,
                    "backups": backup_items,
                })
            except Exception as e:
                self._send_json(500, {"status": "error", "message": str(e)})
            return

        if parsed_url.path == "/api/status":
            qs = urllib.parse.parse_qs(parsed_url.query)
            period = safe_period((qs.get("period") or [""])[0])
            upload_root = get_period_upload_dir(period)
            self._send_json(200, {
                "status": "ok",
                "base_dir": BASE_DIR,
                "output_dir": OUTPUT_DIR,
                "period": period,
                "slots": scan_slot_files(upload_root, period),
            })
            return

        if parsed_url.path == "/api/koone_accounts":
            try:
                self._send_json(200, {
                    "status": "success",
                    "accounts": get_public_koone_accounts(BASE_DIR),
                })
            except Exception as e:
                self._send_json(500, {"status": "error", "message": str(e)})
            return

        if parsed_url.path == "/api/koone_status":
            with KOONE_LOCK:
                snap = dict(KOONE_JOB)
                snap["results"] = list(KOONE_JOB["results"])
            self._send_json(200, snap)
            return

        if parsed_url.path == "/api/elec_settings_summary":
            try:
                self._send_json(200, {
                    "status": "success",
                    "store_states": load_elec_store_states(BASE_DIR),
                    "mode_overrides": load_elec_mode_overrides(BASE_DIR),
                    "remote_mappings": load_remote_mapping_overrides(BASE_DIR),
                    "manual_mappings": load_manual_mapping_overrides(BASE_DIR),
                })
            except Exception as e:
                self._send_json(500, {"status": "error", "message": str(e)})
            return

        if parsed_url.path == "/api/history_list":
            try:
                os.makedirs(HISTORY_DIR, exist_ok=True)
                items = []
                for fn in sorted(os.listdir(HISTORY_DIR), reverse=True):
                    if not fn.endswith(".json"):
                        continue
                    fp = os.path.join(HISTORY_DIR, fn)
                    try:
                        with open(fp, "r", encoding="utf-8") as f:
                            d = json.load(f)
                        items.append({
                            "period": d.get("period") or fn[:-5],
                            "target_year": d.get("target_year"),
                            "target_month": d.get("target_month"),
                            "use_year": d.get("use_year"),
                            "use_month": d.get("use_month"),
                            "saved_at": d.get("saved_at", ""),
                            "files": d.get("files") or [],
                            "excel_com_verified": bool((d.get("validation") or {}).get("excel_com_verified")),
                            "warn_count": len(d.get("warnings") or []),
                        })
                    except Exception:
                        pass
                self._send_json(200, {"status": "success", "items": items})
            except Exception as e:
                self._send_json(500, {"status": "error", "message": str(e)})
            return

        if parsed_url.path == "/api/history_detail":
            qs = urllib.parse.parse_qs(parsed_url.query)
            period = safe_period((qs.get("period") or [""])[0])
            if not period:
                self._send_json(400, {"status": "error", "message": "조회할 월(period)이 필요합니다."})
                return
            fp = os.path.join(HISTORY_DIR, f"{period}.json")
            if not os.path.isfile(fp):
                self._send_json(404, {"status": "error", "message": f"{period} 마감 이력이 없습니다."})
                return
            try:
                with open(fp, "r", encoding="utf-8") as f:
                    d = json.load(f)
                self._send_json(200, {"status": "success", "data": d})
            except Exception as e:
                self._send_json(500, {"status": "error", "message": str(e)})
            return

        if parsed_url.path.startswith("/mockups/"):
            fname = os.path.basename(urllib.parse.unquote(parsed_url.path[len("/mockups/"):]))
            mockup_dir = os.path.abspath(os.path.join(BASE_DIR, "..", "agy-handoff", "시안"))
            target_path = os.path.join(mockup_dir, fname)
            if not fname.lower().endswith(".html") or not os.path.isfile(target_path):
                self._send_json(404, {"status": "error", "message": "시안 파일을 찾을 수 없습니다."})
                return
            with open(target_path, "rb") as f:
                data = f.read()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            self.wfile.flush()
            return

        if parsed_url.path == "/api/download_koone_exe":
            exe_path = os.path.join(BASE_DIR, "코원_고지서_수집기.exe")
            if not os.path.isfile(exe_path):
                self._send_json(404, {"status": "error", "message": "코원_고지서_수집기.exe 파일을 찾을 수 없습니다."})
                return
            with open(exe_path, "rb") as f:
                data = f.read()
            self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Disposition", "attachment; filename=\"koone_collector.exe\"; filename*=UTF-8''%EC%BD%94%EC%9B%90_%EA%B3%A0%EC%A7%80%EC%84%9C_%EC%88%98%EC%A7%91%EA%B8%B0.exe")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            self.wfile.flush()
            return

        if parsed_url.path == "/api/download":
            qs = urllib.parse.parse_qs(parsed_url.query)
            raw_name = (qs.get("file") or [""])[0]
            fname = os.path.basename(raw_name)
            if not fname:
                self._send_json(400, {"status": "error", "message": "파일명이 비어 있습니다."})
                return
            target_path = None
            for cand_dir in (LAST_OUTPUT_DIR, OUTPUT_DIR):
                root_abs = os.path.abspath(cand_dir)
                cand_p = os.path.abspath(os.path.join(root_abs, fname))
                if os.path.commonpath([root_abs, cand_p]) == root_abs and os.path.isfile(cand_p):
                    target_path = cand_p
                    break
            if not target_path:
                self._send_json(404, {"status": "error", "message": f"파일을 찾을 수 없습니다: {fname}"})
                return

            ctype, _ = mimetypes.guess_type(target_path)
            ctype = ctype or "application/octet-stream"
            encoded_name = urllib.parse.quote(fname)
            with open(target_path, "rb") as f:
                data = f.read()
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Content-Disposition", f"attachment; filename*=UTF-8''{encoded_name}")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)
            self.wfile.flush()
            return

        super().do_GET()

    def do_POST(self):
        global LAST_OUTPUT_DIR
        parsed_url = urllib.parse.urlparse(self.path)
        content_length = int(self.headers.get("Content-Length", 0))

        if parsed_url.path == "/api/temp_files_delete":
            post_data = self.rfile.read(content_length) if content_length > 0 else b"{}"
            try:
                payload = json.loads(post_data.decode("utf-8") or "{}")
                items = payload.get("items") or []
                deleted_count = 0
                freed_bytes = 0
                backup_root = os.path.abspath(os.path.join(OUTPUT_DIR, "_backup"))
                upload_root = os.path.abspath(UPLOAD_DIR)
                for item_id in items:
                    s = str(item_id or "")
                    if ":" not in s:
                        continue
                    kind, seg = s.split(":", 1)
                    seg = os.path.basename(seg.strip())
                    if not seg or seg in (".", ".."):
                        continue
                    if kind == "upload":
                        target = os.path.abspath(os.path.join(upload_root, seg))
                        if os.path.commonpath([upload_root, target]) != upload_root or target == upload_root:
                            continue
                    elif kind == "backup":
                        target = os.path.abspath(os.path.join(backup_root, seg))
                        if os.path.commonpath([backup_root, target]) != backup_root or target == backup_root:
                            continue
                    else:
                        continue
                    if os.path.isdir(target):
                        for dp, _, fs in os.walk(target):
                            for f in fs:
                                try:
                                    freed_bytes += os.path.getsize(os.path.join(dp, f))
                                except OSError:
                                    pass
                        shutil.rmtree(target, ignore_errors=True)
                        deleted_count += 1
                self._send_json(200, {
                    "status": "success",
                    "deleted_count": deleted_count,
                    "freed_bytes": freed_bytes,
                })
            except Exception as e:
                self._send_json(500, {"status": "error", "message": str(e)})
            return

        if parsed_url.path == "/api/verify_files":
            post_data = self.rfile.read(content_length)
            try:
                body = json.loads(post_data.decode("utf-8"))
                period = safe_period(body.get("period"))
                paths = body.get("paths") or {}
                exists = {}
                for slot, p in paths.items():
                    exists[slot] = bool(p and os.path.isfile(p))
                upload_root = get_period_upload_dir(period)
                server_files = scan_slot_files(upload_root, period)
                self._send_json(200, {
                    "status": "success",
                    "period": period,
                    "exists": exists,
                    "server_files": server_files,
                })
            except Exception as e:
                self._send_json(500, {"status": "error", "message": str(e)})
            return

        if parsed_url.path == "/api/upload":
            qs = urllib.parse.parse_qs(parsed_url.query)
            slot = (qs.get("slot") or [""])[0].strip()
            period = safe_period((qs.get("period") or [""])[0])
            raw_name = (qs.get("filename") or [""])[0]
            if slot not in ALLOWED_SLOTS:
                self._send_json(400, {"status": "error", "message": f"허용되지 않은 슬롯입니다: {slot}"})
                return
            fname = safe_filename(urllib.parse.unquote(raw_name))
            if "." not in fname:
                ctype = (self.headers.get("Content-Type") or "").split(";")[0].strip()
                ext = mimetypes.guess_extension(ctype) or ".png"
                fname = f"{fname}{ext}"

            upload_root = get_period_upload_dir(period)
            os.makedirs(upload_root, exist_ok=True)
            slot_dir = os.path.join(upload_root, slot)
            os.makedirs(slot_dir, exist_ok=True)
            for old in os.listdir(slot_dir):
                old_p = os.path.join(slot_dir, old)
                if os.path.isfile(old_p):
                    try:
                        os.remove(old_p)
                    except OSError:
                        pass

            save_path = os.path.join(slot_dir, fname)
            data = self.rfile.read(content_length) if content_length > 0 else b""
            with open(save_path, "wb") as f:
                f.write(data)

            rel_prefix = f"/uploads/{period}" if period else "/uploads"
            resp_data = {
                "status": "success",
                "slot": slot,
                "period": period,
                "filename": fname,
                "path": save_path,
                "rel_url": f"{rel_prefix}/{slot}/{urllib.parse.quote(fname)}",
                "size": len(data),
            }
            if slot == "sangsu_photo":
                try:
                    resp_data["parsed_water"] = parse_sangsu_receipt_image(save_path)
                except Exception:
                    resp_data["parsed_water"] = {"parsed_ok": False}
            elif slot == "ebi_capture":
                try:
                    resp_data["parsed_ebi"] = parse_ebi_capture_image(save_path)
                except Exception:
                    resp_data["parsed_ebi"] = {"parsed_ok": False}
            self._send_json(200, resp_data)
            return

        if parsed_url.path == "/api/extract_elec_bill":
            post_data = self.rfile.read(content_length)
            try:
                config = json.loads(post_data.decode("utf-8"))
                result = extract_elec_bill_info(config.get("elec_bill_path"))
                self._send_json(200, result)
            except Exception as e:
                self._send_json(500, {"status": "error", "message": str(e)})
            return

        if parsed_url.path == "/api/preview_meters":
            post_data = self.rfile.read(content_length)
            try:
                config = json.loads(post_data.decode("utf-8"))
                result = extract_meters_preview(config)
                self._send_json(200, result)
            except Exception as e:
                self._send_json(500, {"status": "error", "message": str(e)})
            return

        if parsed_url.path == "/api/import_ws_baek_json":
            post_data = self.rfile.read(content_length) if content_length > 0 else b"{}"
            try:
                payload = json.loads(post_data.decode("utf-8") or "{}")
                ws_stores = payload.get("stores") or []
                baek_stores = payload.get("baek_stores") or []
                res = map_ws_water_stores_to_baek(ws_stores, baek_stores)
                self._send_json(200, res)
            except Exception as e:
                self._send_json(500, {"status": "error", "message": str(e)})
            return

        if parsed_url.path == "/api/parse_baek_pdf":
            qs = urllib.parse.parse_qs(parsed_url.query)
            period = safe_period((qs.get("period") or [""])[0])
            raw_name = (qs.get("filename") or [""])[0]
            fname = safe_filename(urllib.parse.unquote(raw_name) or "baek_meter.pdf")
            try:
                upload_root = get_period_upload_dir(period)
                baek_dir = os.path.join(upload_root, "baek_pdf")
                os.makedirs(baek_dir, exist_ok=True)
                for old in os.listdir(baek_dir):
                    old_p = os.path.join(baek_dir, old)
                    if os.path.isfile(old_p):
                        try:
                            os.remove(old_p)
                        except OSError:
                            pass
                ext = os.path.splitext(fname)[1].lower()
                if not ext:
                    ctype = (self.headers.get("Content-Type") or "").split(";")[0].strip()
                    ext = mimetypes.guess_extension(ctype) or ".pdf"
                src_path = os.path.join(baek_dir, f"baek_src{ext}")
                data = self.rfile.read(content_length) if content_length > 0 else b""
                with open(src_path, "wb") as f:
                    f.write(data)
                stores = []
                hdr = self.headers.get("X-Baek-Stores") or ""
                if hdr:
                    try:
                        stores = json.loads(base64.b64decode(hdr).decode("utf-8"))
                    except Exception:
                        stores = []
                rel_prefix = f"/uploads/{period}/baek_pdf" if period else "/uploads/baek_pdf"
                result = parse_baek_meter_file(src_path, baek_dir, rel_prefix, stores)
                result["filename"] = fname
                self._send_json(200, result)
            except Exception as e:
                self._send_json(500, {"status": "error", "message": str(e)})
            return

        if parsed_url.path == "/api/parse_fnb_pdf":
            qs = urllib.parse.parse_qs(parsed_url.query)
            raw_row = (qs.get("row") or [""])[0].strip()
            period = safe_period((qs.get("period") or [""])[0])
            raw_name = (qs.get("filename") or [""])[0]
            fname = safe_filename(urllib.parse.unquote(raw_name) or "fnb_auto.pdf")
            try:
                upload_root = get_period_upload_dir(period)
                fnb_dir = os.path.join(upload_root, "fnb_pdf")
                os.makedirs(fnb_dir, exist_ok=True)
                ext = os.path.splitext(fname)[1].lower()
                if not ext:
                    ctype = (self.headers.get("Content-Type") or "").split(";")[0].strip()
                    ext = mimetypes.guess_extension(ctype) or ".pdf"
                data = self.rfile.read(content_length) if content_length > 0 else b""
                rel_prefix = f"/uploads/{period}/fnb_pdf" if period else "/uploads/fnb_pdf"

                if raw_row == "auto":
                    tmp_src = os.path.join(fnb_dir, f"_tmp_auto_src{ext}")
                    tmp_img = os.path.join(fnb_dir, "_tmp_auto.png")
                    with open(tmp_src, "wb") as f:
                        f.write(data)
                    stores = []
                    hdr = self.headers.get("X-Fnb-Stores") or ""
                    if hdr:
                        try:
                            stores = json.loads(base64.b64decode(hdr).decode("utf-8"))
                        except Exception:
                            stores = []
                    result = parse_fnb_gas_file(tmp_src, tmp_img, is_staff=False)
                    matched = match_fnb_store_from_text(fname, result.get("raw_text", ""), stores)
                    if not matched:
                        for tp in (tmp_src, tmp_img):
                            if os.path.isfile(tp):
                                try:
                                    os.remove(tp)
                                except OSError:
                                    pass
                        self._send_json(200, {
                            "status": "success",
                            "matched": False,
                            "matched_row": None,
                            "filename": fname,
                            "message": "업소명 자동 매칭 실패",
                        })
                        return
                    row_id = str(matched["row"])
                    src_path = os.path.join(fnb_dir, f"row_{row_id}_src{ext}")
                    img_name = f"row_{row_id}.png"
                    img_path = os.path.join(fnb_dir, img_name)
                    shutil.move(tmp_src, src_path)
                    shutil.move(tmp_img, img_path)
                    if row_id == "6":
                        result = parse_fnb_gas_file(src_path, img_path, is_staff=True)
                    result["matched"] = True
                    result["matched_row"] = matched["row"]
                    result["matched_name"] = matched["name"]
                    result["filename"] = fname
                    result["img_url"] = f"{rel_prefix}/{img_name}?t={int(os.path.getmtime(img_path))}"
                    result.pop("raw_text", None)
                    self._send_json(200, result)
                    return

                row_id = re.sub(r'[^0-9]', '', raw_row) or "0"
                src_path = os.path.join(fnb_dir, f"row_{row_id}_src{ext}")
                img_name = f"row_{row_id}.png"
                img_path = os.path.join(fnb_dir, img_name)
                with open(src_path, "wb") as f:
                    f.write(data)
                result = parse_fnb_gas_file(src_path, img_path, is_staff=(row_id == "6"))
                result["filename"] = fname
                result["img_url"] = f"{rel_prefix}/{img_name}?t={int(os.path.getmtime(img_path))}"
                result.pop("raw_text", None)
                self._send_json(200, result)
            except Exception as e:
                self._send_json(500, {"status": "error", "message": str(e)})
            return

        if parsed_url.path == "/api/reset_period":
            qs = urllib.parse.parse_qs(parsed_url.query)
            period = safe_period((qs.get("period") or [""])[0])
            try:
                upload_root = get_period_upload_dir(period)
                if os.path.isdir(upload_root):
                    for entry in os.listdir(upload_root):
                        ep = os.path.join(upload_root, entry)
                        try:
                            if os.path.isdir(ep):
                                shutil.rmtree(ep, ignore_errors=True)
                            elif os.path.isfile(ep):
                                os.remove(ep)
                        except OSError:
                            pass
                self._send_json(200, {"status": "success", "period": period})
            except Exception as e:
                self._send_json(500, {"status": "error", "message": str(e)})
            return

        if parsed_url.path == "/api/open_output_dir":
            post_data = self.rfile.read(content_length) if content_length > 0 else b"{}"
            try:
                payload = json.loads(post_data.decode("utf-8") or "{}")
            except Exception:
                payload = {}
            try:
                req_dir = (payload.get("output_dir") or "").strip()
                target_dir = None
                if req_dir and os.path.isdir(req_dir):
                    req_abs = os.path.abspath(req_dir)
                    for allowed in (DESKTOP_DIR, OUTPUT_DIR):
                        al_abs = os.path.abspath(allowed)
                        if os.path.commonpath([al_abs, req_abs]) == al_abs:
                            target_dir = req_abs
                            break
                if not target_dir:
                    target_dir = LAST_OUTPUT_DIR if os.path.isdir(LAST_OUTPUT_DIR) else OUTPUT_DIR
                os.makedirs(target_dir, exist_ok=True)
                os.startfile(target_dir)
                self._send_json(200, {"status": "success", "output_dir": target_dir})
            except Exception as e:
                self._send_json(500, {"status": "error", "message": str(e)})
            return

        if parsed_url.path == "/api/remote_meters":
            post_data = self.rfile.read(content_length) if content_length > 0 else b"{}"
            try:
                payload = json.loads(post_data.decode("utf-8") or "{}")
                xls_path = (payload.get("remote_meter_path") or "").strip()
                if not xls_path or not os.path.isfile(xls_path):
                    period = safe_period(payload.get("period") or "")
                    slots = scan_slot_files(get_period_upload_dir(period), period)
                    xls_path = (slots.get("remote_meter") or {}).get("path", "")
                if not xls_path or not os.path.isfile(xls_path):
                    self._send_json(400, {"status": "error", "message": "업로드된 원격검침(.xls) 파일이 없습니다."})
                    return
                items = parse_remote_meter_xls_list(xls_path)
                self._send_json(200, {"status": "success", "items": items})
            except Exception as e:
                self._send_json(500, {"status": "error", "message": str(e)})
            return

        if parsed_url.path == "/api/save_remote_mapping":
            post_data = self.rfile.read(content_length) if content_length > 0 else b"{}"
            try:
                payload = json.loads(post_data.decode("utf-8") or "{}")
                store_key = (payload.get("store_key") or "").strip()
                panel_name = (payload.get("panel_name") or "").strip()
                dong = (payload.get("dong") or "").strip()
                no_val = payload.get("no")
                if not store_key:
                    self._send_json(400, {"status": "error", "message": "매장명이 비어 있습니다."})
                    return
                save_remote_mapping_override(store_key, panel_name, dong=dong, no=no_val, base_dir=BASE_DIR)
                self._send_json(200, {"status": "success", "store_key": store_key, "panel_name": panel_name, "dong": dong, "no": no_val})
            except Exception as e:
                self._send_json(500, {"status": "error", "message": str(e)})
            return

        if parsed_url.path == "/api/save_manual_mapping":
            post_data = self.rfile.read(content_length) if content_length > 0 else b"{}"
            try:
                payload = json.loads(post_data.decode("utf-8") or "{}")
                store_key = (payload.get("store_key") or "").strip()
                label = (payload.get("label") or "").strip()
                gubun = (payload.get("gubun") or "").strip()
                floor = (payload.get("floor") or "").strip()
                if not store_key:
                    self._send_json(400, {"status": "error", "message": "매장명이 비어 있습니다."})
                    return
                save_manual_mapping_override(store_key, label, gubun=gubun, floor=floor, base_dir=BASE_DIR)
                self._send_json(200, {"status": "success", "store_key": store_key, "label": label, "gubun": gubun, "floor": floor})
            except Exception as e:
                self._send_json(500, {"status": "error", "message": str(e)})
            return

        if parsed_url.path == "/api/elec_store_state":
            post_data = self.rfile.read(content_length) if content_length > 0 else b"{}"
            try:
                payload = json.loads(post_data.decode("utf-8") or "{}")
                store_key = (payload.get("store_key") or "").strip()
                state = (payload.get("state") or "").strip().lower()
                if not store_key:
                    self._send_json(400, {"status": "error", "message": "매장명이 비어 있습니다."})
                    return
                states = save_elec_store_state(store_key, state, base_dir=BASE_DIR)
                self._send_json(200, {"status": "success", "store_key": store_key, "state": state, "states": states})
            except Exception as e:
                self._send_json(500, {"status": "error", "message": str(e)})
            return

        if parsed_url.path == "/api/elec_mode_override":
            post_data = self.rfile.read(content_length) if content_length > 0 else b"{}"
            try:
                payload = json.loads(post_data.decode("utf-8") or "{}")
                store_key = (payload.get("store_key") or "").strip()
                mode = (payload.get("mode") or "").strip().lower()
                if not store_key:
                    self._send_json(400, {"status": "error", "message": "매장명이 비어 있습니다."})
                    return
                overrides = save_elec_mode_override(store_key, mode, base_dir=BASE_DIR)
                self._send_json(200, {"status": "success", "store_key": store_key, "mode": mode, "overrides": overrides})
            except Exception as e:
                self._send_json(500, {"status": "error", "message": str(e)})
            return

        if parsed_url.path == "/api/elec_source_preview":
            post_data = self.rfile.read(content_length) if content_length > 0 else b"{}"
            try:
                payload = json.loads(post_data.decode("utf-8") or "{}")
                period = safe_period(payload.get("period") or "")
                use_month = int(payload.get("use_month") or 11)
                slots = scan_slot_files(get_period_upload_dir(period), period)
                r_info = slots.get("remote_meter") or {}
                m_info = slots.get("manual_meter") or {}
                remote_items = parse_remote_meter_xls_list(r_info["path"]) if r_info.get("path") and os.path.isfile(r_info["path"]) else []
                manual_items = parse_manual_meter_xlsx_list(m_info["path"], use_month) if m_info.get("path") and os.path.isfile(m_info["path"]) else []
                self._send_json(200, {
                    "status": "success",
                    "remote_filename": r_info.get("filename", ""),
                    "manual_filename": m_info.get("filename", ""),
                    "remote_items": remote_items,
                    "manual_items": manual_items,
                })
            except Exception as e:
                self._send_json(500, {"status": "error", "message": str(e)})
            return

        if parsed_url.path == "/api/open_file":
            post_data = self.rfile.read(content_length) if content_length > 0 else b"{}"
            try:
                payload = json.loads(post_data.decode("utf-8") or "{}")
                fname = os.path.basename((payload.get("filename") or "").strip())
                req_dir = (payload.get("output_dir") or "").strip()
                if not fname:
                    self._send_json(400, {"status": "error", "message": "파일명이 비어 있습니다."})
                    return
                search_dirs = [req_dir, LAST_OUTPUT_DIR, OUTPUT_DIR] if req_dir else [LAST_OUTPUT_DIR, OUTPUT_DIR]
                target_path = None
                for sd in search_dirs:
                    if not sd or not os.path.isdir(sd):
                        continue
                    sd_abs = os.path.abspath(sd)
                    allowed_ok = any(
                        os.path.commonpath([os.path.abspath(al), sd_abs]) == os.path.abspath(al)
                        for al in (DESKTOP_DIR, OUTPUT_DIR)
                    )
                    if not allowed_ok:
                        continue
                    cand_p = os.path.abspath(os.path.join(sd_abs, fname))
                    if os.path.commonpath([sd_abs, cand_p]) == sd_abs and os.path.isfile(cand_p):
                        target_path = cand_p
                        break
                if not target_path:
                    self._send_json(404, {"status": "error", "message": f"파일을 찾을 수 없습니다: {fname}"})
                    return
                os.startfile(target_path)
                self._send_json(200, {"status": "success", "filename": fname})
            except Exception as e:
                self._send_json(500, {"status": "error", "message": str(e)})
            return

        if parsed_url.path == "/api/koone_account_save":
            post_data = self.rfile.read(content_length) if content_length > 0 else b"{}"
            try:
                payload = json.loads(post_data.decode("utf-8") or "{}")
                accounts = save_koone_account(
                    BASE_DIR,
                    orig_id=payload.get("orig_id", ""),
                    store_name=payload.get("store_name", ""),
                    acc_id=payload.get("id", ""),
                    acc_pw=payload.get("pw", ""),
                )
                self._send_json(200, {"status": "success", "accounts": accounts})
            except Exception as e:
                self._send_json(400, {"status": "error", "message": str(e)})
            return

        if parsed_url.path == "/api/koone_fetch":
            post_data = self.rfile.read(content_length) if content_length > 0 else b"{}"
            try:
                payload = json.loads(post_data.decode("utf-8") or "{}")
            except Exception:
                payload = {}
            period = safe_period(payload.get("period") or "")
            fnb_stores = payload.get("stores") or []
            target_id = (payload.get("target_id") or "").strip() or None
            ty_k = int(payload.get("target_year") or (period.split("-")[0] if "-" in period else 2026))
            tm_k = int(payload.get("target_month") or (period.split("-")[1] if "-" in period else 12))
            desktop_monthly_k = payload.get("desktop_monthly_folder", True)
            koone_out_dir = _resolve_desktop_output_dir(ty_k, tm_k, desktop_monthly_k)
            LAST_OUTPUT_DIR = koone_out_dir

            with KOONE_LOCK:
                if KOONE_JOB["running"]:
                    self._send_json(409, {"status": "error", "message": "이미 코원 고지서 수집이 진행 중입니다."})
                    return
                accounts = get_public_koone_accounts(BASE_DIR)
                if not accounts:
                    self._send_json(400, {"status": "error", "message": "koone_accounts.json 계정 설정 파일이 없습니다."})
                    return
                upload_root = get_period_upload_dir(period)
                fnb_dir = os.path.join(upload_root, "fnb_pdf")
                rel_prefix = f"/uploads/{period}/fnb_pdf" if period else "/uploads/fnb_pdf"
                total_cnt = 1 if target_id else len(accounts)
                KOONE_JOB.update({
                    "running": True,
                    "phase": "running",
                    "current_index": 0,
                    "total": total_cnt,
                    "current_store": "",
                    "current_id": "",
                    "results": [],
                    "error": "",
                    "merged_pdf_name": "",
                    "merged_pdf_path": "",
                    "merged_pdf_url": "",
                })

            def _worker():
                def _on_progress(info):
                    with KOONE_LOCK:
                        KOONE_JOB["phase"] = info.get("phase", "running")
                        KOONE_JOB["current_index"] = info.get("current_index", 0)
                        KOONE_JOB["total"] = info.get("total", total_cnt)
                        KOONE_JOB["current_store"] = info.get("current_store", "")
                        KOONE_JOB["current_id"] = info.get("current_id", "")
                        KOONE_JOB["results"] = list(info.get("results") or [])

                try:
                    os.makedirs(koone_out_dir, exist_ok=True)
                    fetch_res = fetch_koone_bills(
                        base_dir=BASE_DIR,
                        fnb_dir=fnb_dir,
                        output_dir=koone_out_dir,
                        period=period,
                        rel_prefix=rel_prefix,
                        fnb_stores=fnb_stores,
                        target_id=target_id,
                        progress_cb=_on_progress,
                    )
                    results = fetch_res.get("results") or []
                    merged_name = fetch_res.get("merged_pdf_name") or ""
                    merged_path = fetch_res.get("merged_pdf_path") or ""
                    with KOONE_LOCK:
                        KOONE_JOB["results"] = results
                        KOONE_JOB["current_index"] = len(results)
                        KOONE_JOB["merged_pdf_name"] = merged_name
                        KOONE_JOB["merged_pdf_path"] = merged_path
                        KOONE_JOB["merged_pdf_url"] = (
                            "/api/download?file=" + urllib.parse.quote(merged_name)
                            if merged_name else ""
                        )
                        KOONE_JOB["phase"] = "done"
                        KOONE_JOB["running"] = False
                except Exception as ex:
                    with KOONE_LOCK:
                        KOONE_JOB["error"] = str(ex)
                        KOONE_JOB["phase"] = "error"
                        KOONE_JOB["running"] = False

            t = threading.Thread(target=_worker, daemon=True)
            t.start()
            self._send_json(200, {"status": "started", "total": total_cnt})
            return

        if parsed_url.path == "/api/run_automation":
            post_data = self.rfile.read(content_length)
            try:
                config = json.loads(post_data.decode("utf-8"))
                os.makedirs(OUTPUT_DIR, exist_ok=True)
                if not config.get("output_dir"):
                    config["output_dir"] = _resolve_desktop_output_dir(
                        config.get("target_year"),
                        config.get("target_month"),
                        config.get("desktop_monthly_folder", True),
                    )
                os.makedirs(config["output_dir"], exist_ok=True)
                LAST_OUTPUT_DIR = config["output_dir"]
                result = process_automation(config)
                result["output_dir"] = config["output_dir"]
                for path_key, name_key, url_key in [
                    ("out_sugwang_path", "out_sugwang_name", "download_sugwang_url"),
                    ("out_mgmt_path", "out_mgmt_name", "download_mgmt_url"),
                    ("out_elec_path", "out_elec_name", "download_elec_url"),
                    ("html_elec_path", "html_elec_name", "download_html_elec_url"),
                    ("html_baek_path", "html_baek_name", "download_html_baek_url"),
                    ("html_fnb_path", "html_fnb_name", "download_html_fnb_url"),
                    ("pdf_combined_path", "pdf_combined_name", "download_pdf_combined_url"),
                ]:
                    if result.get(path_key):
                        fn = os.path.basename(result[path_key])
                        result[name_key] = fn
                        result[url_key] = "/api/download?file=" + urllib.parse.quote(fn)

                try:
                    os.makedirs(HISTORY_DIR, exist_ok=True)
                    ty = int(result.get("target_year") or 0)
                    tm = int(result.get("target_month") or 0)
                    if ty and tm:
                        p_key = f"{ty:04d}-{tm:02d}"
                        snap = {
                            "period": p_key,
                            "target_year": ty,
                            "target_month": tm,
                            "use_year": result.get("use_year"),
                            "use_month": result.get("use_month"),
                            "saved_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                            "files": [
                                result.get(k) for k in (
                                    "out_sugwang_name", "out_mgmt_name", "out_elec_name", "pdf_combined_name"
                                ) if result.get(k)
                            ],
                            "validation": result.get("validation") or {},
                            "warnings": result.get("warnings") or [],
                        }
                        with open(os.path.join(HISTORY_DIR, f"{p_key}.json"), "w", encoding="utf-8") as hf:
                            json.dump(snap, hf, ensure_ascii=False, indent=2)
                except Exception:
                    pass

                self._send_json(200, result)
            except Exception as e:
                self._send_json(500, {"status": "error", "message": str(e)})
            return

        self._send_json(404, {"status": "error", "message": "Not Found"})


class ReusableTCPServer(http.server.ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True


def run_server():
    os.makedirs(UPLOAD_DIR, exist_ok=True)
    os.makedirs(OUTPUT_DIR, exist_ok=True)
    with ReusableTCPServer(("127.0.0.1", PORT), CustomHandler) as httpd:
        print(f"Serving at http://127.0.0.1:{PORT} (BASE_DIR={BASE_DIR})")
        httpd.serve_forever()


if __name__ == "__main__":
    run_server()
