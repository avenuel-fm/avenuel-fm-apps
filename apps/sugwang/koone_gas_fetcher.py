import json
import os
import re
import shutil
import tempfile
import time
import fitz
from playwright.sync_api import sync_playwright
from auto_sugwang_engine import parse_fnb_gas_file

KOONE_LOGIN_URL = "https://www.skens.com/koone/login/login.do"
KOONE_CHARGE_URL = "https://www.skens.com/koone/charge/ask.do"


def load_koone_accounts(base_dir):
    path = os.path.join(base_dir, "koone_accounts.json")
    if not os.path.isfile(path):
        return []
    with open(path, "r", encoding="utf-8") as f:
        data = json.load(f)
    return data if isinstance(data, list) else []


def get_public_koone_accounts(base_dir):
    accounts = load_koone_accounts(base_dir)
    return [
        {
            "store_name": a.get("store_name", ""),
            "code": a.get("code", ""),
            "match_keyword": a.get("match_keyword", a.get("store_name", "")),
            "id": a.get("id", ""),
            "is_staff": bool(a.get("is_staff", False)),
        }
        for a in accounts
    ]


def save_koone_account(base_dir, orig_id, store_name, acc_id, acc_pw=""):
    path = os.path.join(base_dir, "koone_accounts.json")
    accounts = load_koone_accounts(base_dir)
    orig_id = str(orig_id or "").strip()
    store_name = str(store_name or "").strip()
    acc_id = str(acc_id or "").strip()
    acc_pw = str(acc_pw or "").strip()
    if not store_name or not acc_id:
        raise ValueError("매장명과 아이디를 모두 입력해 주세요.")
    updated = False
    if orig_id:
        for a in accounts:
            if str(a.get("id", "")).strip() == orig_id:
                a["store_name"] = store_name
                a["match_keyword"] = a.get("match_keyword") or store_name
                a["id"] = acc_id
                if acc_pw:
                    a["pw"] = acc_pw
                updated = True
                break
    if not updated:
        if not acc_pw:
            raise ValueError("신규 계정은 비밀번호를 입력해 주세요.")
        accounts.append({
            "store_name": store_name,
            "match_keyword": store_name,
            "id": acc_id,
            "pw": acc_pw,
            "is_staff": ("직원식당" in store_name),
        })
    with open(path, "w", encoding="utf-8") as f:
        json.dump(accounts, f, ensure_ascii=False, indent=2)
    return get_public_koone_accounts(base_dir)


def delete_koone_account(base_dir, acc_id):
    path = os.path.join(base_dir, "koone_accounts.json")
    accounts = load_koone_accounts(base_dir)
    target = str(acc_id or "").strip()
    if not target:
        raise ValueError("삭제할 아이디가 비어 있습니다.")
    filtered = [a for a in accounts if str(a.get("id", "")).strip() != target]
    with open(path, "w", encoding="utf-8") as f:
        json.dump(filtered, f, ensure_ascii=False, indent=2)
    return get_public_koone_accounts(base_dir)


def _norm_text(s):
    return re.sub(r"[\s\-_()（）]+", "", str(s or "")).lower()


def _find_matching_fnb_row(account, fnb_stores):
    if not fnb_stores:
        return None
    kw = _norm_text(account.get("match_keyword") or account.get("store_name"))
    name_kw = _norm_text(account.get("store_name"))
    for st in fnb_stores:
        st_norm = _norm_text(st.get("name", ""))
        if kw and (kw in st_norm or st_norm in kw):
            return st
        if name_kw and (name_kw in st_norm or st_norm in name_kw):
            return st
    return None


def _fetch_single_account(context, account, fnb_dir, tmp_dir, rel_prefix, fnb_stores):
    acc_id = str(account.get("id") or "").strip()
    acc_pw = str(account.get("pw") or "").strip()
    store_name = str(account.get("store_name") or acc_id).strip()
    is_staff = bool(account.get("is_staff", False))
    matched_store = _find_matching_fnb_row(account, fnb_stores)
    matched_row = matched_store.get("row") if matched_store else None
    if matched_row == 6:
        is_staff = True

    fname = f"{acc_id}.pdf"
    dialog_msgs = []
    page = context.new_page()

    def _on_dialog(dialog):
        dialog_msgs.append(dialog.message)
        try:
            dialog.accept()
        except Exception:
            pass

    page.on("dialog", _on_dialog)
    popup = None
    try:
        # 1. 로그인 페이지 접속
        page.goto(KOONE_LOGIN_URL, wait_until="domcontentloaded", timeout=30000)
        page.locator("#id-input").wait_for(state="visible", timeout=15000)
        page.locator("#id-input").fill(acc_id)
        page.locator("#pw-input").fill(acc_pw)
        page.locator("#btnLogin").click()
        try:
            page.wait_for_load_state("networkidle", timeout=15000)
        except Exception:
            pass
        page.wait_for_timeout(1000)

        # 로그인 성공 여부 확인
        if page.locator("a, button").filter(has_text="로그아웃").count() == 0:
            err_msg = dialog_msgs[-1] if dialog_msgs else "로그인 실패 (아이디/비밀번호 확인 필요)"
            return {
                "status": "error",
                "store_name": store_name,
                "id": acc_id,
                "matched_row": matched_row,
                "filename": fname,
                "parsed_ok": False,
                "message": err_msg,
            }, None

        # 2. 요금조회/납부 이동
        page.goto(KOONE_CHARGE_URL, wait_until="domcontentloaded", timeout=30000)
        try:
            page.wait_for_load_state("networkidle", timeout=15000)
        except Exception:
            pass
        page.wait_for_timeout(1200)

        # 3. 청구서 인쇄 팝업 열기
        print_btn = page.locator("a, button, input[type='button']").filter(has_text="청구서 인쇄").first
        if print_btn.count() == 0:
            print_btn = page.locator("a, button, input[type='button']").filter(has_text="인쇄").first
        if print_btn.count() == 0:
            return {
                "status": "error",
                "store_name": store_name,
                "id": acc_id,
                "matched_row": matched_row,
                "filename": fname,
                "parsed_ok": False,
                "message": "청구서 인쇄 버튼을 찾지 못했습니다.",
            }, None

        with context.expect_page(timeout=20000) as popup_info:
            print_btn.click(force=True)
        popup = popup_info.value
        popup.on("dialog", _on_dialog)
        try:
            popup.wait_for_load_state("networkidle", timeout=15000)
        except Exception:
            pass
        popup.wait_for_timeout(1500)

        # 4. 임시 폴더에 1페이지 세로 방향 PDF 저장 (최종 병합 후 개별 파일 삭제)
        os.makedirs(fnb_dir, exist_ok=True)
        os.makedirs(tmp_dir, exist_ok=True)
        tmp_pdf_path = os.path.join(tmp_dir, fname)
        popup.pdf(path=tmp_pdf_path, format="A4", page_ranges="1", print_background=True)

        # 팝업 닫기
        try:
            popup.close()
            popup = None
        except Exception:
            pass

        # 5. 로그아웃
        logout_btn = page.locator("a, button").filter(has_text="로그아웃").first
        if logout_btn.count() > 0:
            try:
                logout_btn.click(force=True)
                page.wait_for_timeout(800)
            except Exception:
                pass

        # 6. 기존 F&B 파서로 수치 추출 및 미리보기 PNG 생성 (개별 PDF는 남기지 않음)
        row_tag = str(matched_row) if matched_row is not None else acc_id
        img_name = f"row_{row_tag}.png"
        img_path = os.path.join(fnb_dir, img_name)

        parsed = parse_fnb_gas_file(tmp_pdf_path, img_path, is_staff=is_staff)
        parsed.pop("raw_text", None)
        img_url = ""
        if os.path.isfile(img_path):
            img_url = f"{rel_prefix}/{img_name}?t={int(os.path.getmtime(img_path))}"

        return {
            "status": "success",
            "store_name": store_name,
            "id": acc_id,
            "matched_row": matched_row,
            "matched_name": matched_store.get("name", store_name) if matched_store else store_name,
            "filename": fname,
            "img_url": img_url,
            "usage": parsed.get("usage"),
            "amount": parsed.get("amount"),
            "parsed_ok": bool(parsed.get("parsed_ok")),
            "message": parsed.get("message") or "수집 완료",
        }, tmp_pdf_path
    except Exception as e:
        return {
            "status": "error",
            "store_name": store_name,
            "id": acc_id,
            "matched_row": matched_row,
            "filename": fname,
            "parsed_ok": False,
            "message": str(e),
        }, None
    finally:
        if popup is not None:
            try:
                popup.close()
            except Exception:
                pass
        try:
            page.close()
        except Exception:
            pass
        try:
            context.clear_cookies()
        except Exception:
            pass


def _merge_pdfs_to_single_file(pdf_paths, merged_pdf_path):
    if not pdf_paths:
        return ""
    os.makedirs(os.path.dirname(merged_pdf_path), exist_ok=True)
    merged_doc = fitz.open()
    try:
        for p in pdf_paths:
            if not p or not os.path.isfile(p):
                continue
            with fitz.open(p) as src_doc:
                merged_doc.insert_pdf(src_doc)
        if merged_doc.page_count == 0:
            return ""
        merged_doc.save(merged_pdf_path)
    finally:
        merged_doc.close()
    return merged_pdf_path


def fetch_koone_bills(
    base_dir,
    fnb_dir,
    output_dir,
    period,
    rel_prefix,
    fnb_stores=None,
    target_id=None,
    progress_cb=None,
):
    accounts = load_koone_accounts(base_dir)
    if not accounts:
        raise RuntimeError("koone_accounts.json 파일이 없거나 비어 있습니다.")

    if target_id:
        accounts = [a for a in accounts if str(a.get("id", "")).strip() == str(target_id).strip()]
        if not accounts:
            raise RuntimeError(f"지정한 계정({target_id})을 찾을 수 없습니다.")

    total = len(accounts)
    results = []
    collected_pdfs = []
    tmp_dir = tempfile.mkdtemp(prefix="koone_pdf_")
    merged_name = f"F&B_가스_고지서_통합({period or 'default'}).pdf"
    merged_pdf_path = os.path.join(output_dir, merged_name)

    try:
        with sync_playwright() as p:
            try:
                browser = p.chromium.launch(channel="msedge", headless=True)
            except Exception:
                browser = p.chromium.launch(headless=True)
            context = browser.new_context(viewport={"width": 1280, "height": 900})
            try:
                for idx, acc in enumerate(accounts):
                    if progress_cb:
                        progress_cb({
                            "phase": "running",
                            "current_index": idx,
                            "total": total,
                            "current_store": acc.get("store_name", ""),
                            "current_id": acc.get("id", ""),
                            "results": list(results),
                        })
                    res, pdf_path = _fetch_single_account(
                        context=context,
                        account=acc,
                        fnb_dir=fnb_dir,
                        tmp_dir=tmp_dir,
                        rel_prefix=rel_prefix,
                        fnb_stores=fnb_stores or [],
                    )
                    results.append(res)
                    if pdf_path:
                        collected_pdfs.append(pdf_path)
                    if progress_cb:
                        progress_cb({
                            "phase": "running",
                            "current_index": idx + 1,
                            "total": total,
                            "current_store": acc.get("store_name", ""),
                            "current_id": acc.get("id", ""),
                            "results": list(results),
                        })
                    time.sleep(0.3)
            finally:
                try:
                    context.close()
                except Exception:
                    pass
                try:
                    browser.close()
                except Exception:
                    pass

        if target_id and os.path.isfile(merged_pdf_path) and collected_pdfs:
            existing_copy = os.path.join(tmp_dir, "_existing_merged.pdf")
            try:
                shutil.copy2(merged_pdf_path, existing_copy)
                saved_merged = _merge_pdfs_to_single_file([existing_copy] + collected_pdfs, merged_pdf_path)
            except Exception:
                saved_merged = _merge_pdfs_to_single_file(collected_pdfs, merged_pdf_path)
        else:
            saved_merged = _merge_pdfs_to_single_file(collected_pdfs, merged_pdf_path)
    finally:
        # 개별 PDF 임시 폴더 완전 삭제 (최종 통합 PDF 1개만 로컬 보관)
        shutil.rmtree(tmp_dir, ignore_errors=True)
        # 기존 uploads 내 개별 _src.pdf 잔여물도 정리
        if os.path.isdir(fnb_dir):
            for fn in os.listdir(fnb_dir):
                if fn.lower().endswith(".pdf"):
                    try:
                        os.remove(os.path.join(fnb_dir, fn))
                    except OSError:
                        pass

    return {
        "results": results,
        "merged_pdf_path": saved_merged,
        "merged_pdf_name": os.path.basename(saved_merged) if saved_merged else "",
    }
