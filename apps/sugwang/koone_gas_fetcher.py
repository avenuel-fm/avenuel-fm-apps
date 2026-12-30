import json
import os
import re
import shutil
import time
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


def _fetch_single_account(context, account, fnb_dir, archive_dir, rel_prefix, fnb_stores):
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
            }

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
            }

        with context.expect_page(timeout=20000) as popup_info:
            print_btn.click(force=True)
        popup = popup_info.value
        popup.on("dialog", _on_dialog)
        try:
            popup.wait_for_load_state("networkidle", timeout=15000)
        except Exception:
            pass
        popup.wait_for_timeout(1500)

        # 4. 1페이지 세로 방향 PDF 저장
        os.makedirs(fnb_dir, exist_ok=True)
        os.makedirs(archive_dir, exist_ok=True)
        archive_pdf_path = os.path.join(archive_dir, fname)
        popup.pdf(path=archive_pdf_path, format="A4", page_ranges="1", print_background=True)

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

        # 6. 업로드 폴더 복사 + 기존 F&B 파서로 수치/미리보기 추출
        row_tag = str(matched_row) if matched_row is not None else acc_id
        src_pdf_path = os.path.join(fnb_dir, f"row_{row_tag}_src.pdf")
        img_name = f"row_{row_tag}.png"
        img_path = os.path.join(fnb_dir, img_name)
        shutil.copy2(archive_pdf_path, src_pdf_path)

        parsed = parse_fnb_gas_file(src_pdf_path, img_path, is_staff=is_staff)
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
            "archive_path": archive_pdf_path,
            "img_url": img_url,
            "usage": parsed.get("usage"),
            "amount": parsed.get("amount"),
            "parsed_ok": bool(parsed.get("parsed_ok")),
            "message": parsed.get("message") or "수집 완료",
        }
    except Exception as e:
        return {
            "status": "error",
            "store_name": store_name,
            "id": acc_id,
            "matched_row": matched_row,
            "filename": fname,
            "parsed_ok": False,
            "message": str(e),
        }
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


def fetch_koone_bills(
    base_dir,
    fnb_dir,
    archive_dir,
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
    with sync_playwright() as p:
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
                res = _fetch_single_account(
                    context=context,
                    account=acc,
                    fnb_dir=fnb_dir,
                    archive_dir=archive_dir,
                    rel_prefix=rel_prefix,
                    fnb_stores=fnb_stores or [],
                )
                results.append(res)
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

    return results
