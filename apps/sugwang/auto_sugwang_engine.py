import os, sys, re, math, shutil, json, calendar, html as html_lib, subprocess, tempfile
from datetime import datetime
from decimal import Decimal, ROUND_HALF_UP
import openpyxl
from openpyxl.cell.cell import MergedCell
from openpyxl.drawing.image import Image as XLImage
from openpyxl.utils import get_column_letter, column_index_from_string
import xml.etree.ElementTree as ET

SS_NS = 'urn:schemas-microsoft-com:office:spreadsheet'
AVENUE_DONG_CANDIDATES = {
    '1부-에비뉴엘전용(모)',
    '1부-에비뉴엘전용(모',
    '1부-에비뉴엘전용',
    '1부-에비뉴엘전용(자)',
    '에비뉴엘전용(모)',
}
FNB_EXCLUDED_NORMS = ['브이오슈드레', '크리스탈제이드', '르지우', 'M스테이크']
BAEK_GRAY_NORMS = {
    '겔랑(다비너스)', '조말론', '샤넬(지하)', '고디바', '디올', '벨루티',
    '그라프', '로로피아나', '다미아미', '다미아니', '셀린느', '델보',
    '메시카', '토즈', 'CH케롤리나헤레라', '메종마르지엘라', '질샌더',
    '에트로맨즈', '디올맨즈', '벨로티맨즈', '벨루티맨즈', '라이카',
    '김영모과자점', '알로드', '르지우', 'PECK',
}


ELEC_EXCLUDED_KEYWORDS = ('고디바', '김영모과자점', '르지우', '롯데카드', 'PECK(배율체크)', '알로드')
ELEC_SAVE_RENAME_MAP = {
    '알렉산드르파리': '토니앤가이 갤러리점',
    '브리오슈도레주방': '토니앤가이 갤러리점 휴게실',
    'SWISS-WATCH-비상': '파네라이 비상',
    '포멜라토': '프레드',
    '포멜라토-비상': '프레드-비상',
    '던힐': '에스티듀퐁',
    '벨그라비아': '베르사체',
    '11-55': '291포토그랩스-일반',
    '스페이스눌': '291포토그랩스-비상',
    '쌩메죵': '스시이세이',
    '쌩메죵-비상': '스시이세이-비상',
    '쌩메종': '스시이세이',
    '쌩메종-비상': '스시이세이-비상',
}


def _is_excluded_elec_row(r, raw_b, merged_b_name, type_i, ref_j, is_formula, is_hidden=False):
    """전기검침 UI 및 덮어쓰기에서 제외할 숨김/퇴점/고장/빈 행 여부를 반환한다."""
    if is_hidden:
        return True
    eff_norm = re.sub(r'\s+', '', (raw_b or merged_b_name or ''))
    if any(k in eff_norm for k in ELEC_EXCLUDED_KEYWORDS):
        return True
    if raw_b and raw_b.strip() == '-':
        return True
    ref_norm = re.sub(r'\s+', '', str(ref_j or ''))
    if not raw_b and '계량기고장' in ref_norm:
        return True
    if not raw_b and not merged_b_name:
        return True
    if not raw_b and not type_i and is_formula:
        return True
    return False


def _safe_set_cell(ws, row, col, val, resolve_anchor=True):
    """병합 셀의 비좌상단 셀에 값을 쓰려다 발생하는 MergedCell read-only 오류를 방지한다."""
    cell = ws.cell(row, col)
    if isinstance(cell, MergedCell):
        if not resolve_anchor:
            return
        for rng in ws.merged_cells.ranges:
            if rng.min_row <= row <= rng.max_row and rng.min_col <= col <= rng.max_col:
                ws.cell(rng.min_row, rng.min_col, val)
                return
        return
    cell.value = val


def _lookup_manual_val(candidates, manual_dict):
    """수검침 dict에서 후보 매장명 리스트로 값을 찾는다."""
    if not manual_dict:
        return None
    for cand in candidates:
        if not cand:
            continue
        norm_c = re.sub(r'\s+', '', str(cand))
        if cand in manual_dict:
            return manual_dict[cand]
        if norm_c in manual_dict:
            return manual_dict[norm_c]
    for cand in candidates:
        if not cand:
            continue
        norm_c = re.sub(r'\s+', '', str(cand))
        for mk in manual_dict:
            if mk and (mk in norm_c or norm_c in mk):
                return manual_dict[mk]
    return None


def _get_merged_child_remote_candidates(parent_b):
    """B열 병합 하위 행의 원격검침 판넬명 후보를 반환한다."""
    pb = (parent_b or '').strip()
    if not pb:
        return []
    cands = [f"{pb}-비상", f"{pb}비상"]
    if '벨루티' in pb:
        cands.extend(['벨루티창고', '벨루티-비상', '벨루티비상'])
    return cands


def _floor_display_int(val):
    """소숫점 첫째 자리에서 내림하여 정수로 반환한다."""
    if val is None or val == "":
        return ""
    try:
        return math.floor(round(float(val), 6))
    except Exception:
        return val


def round_half_up_int(val):
    """소숫점 첫째 자리에서 반올림(사사오입)하여 정수로 반환한다."""
    if val is None or val == "":
        return None
    try:
        return int(Decimal(str(float(val))).quantize(Decimal('1'), rounding=ROUND_HALF_UP))
    except Exception:
        return val


def floor_num(val):
    if val is None or val == "":
        return 0
    try:
        f = float(val)
        return math.floor(f)
    except Exception:
        return 0


def _has_file(path):
    return bool(path) and isinstance(path, str) and os.path.isfile(path)


def _image_anchor_rc(img):
    """이미지의 왼쪽 위 기준 셀을 (행, 열) 1부터 시작하는 번호로 반환한다. 알 수 없으면 None."""
    anc = getattr(img, 'anchor', None)
    if isinstance(anc, str):
        try:
            col_letters = re.match(r'([A-Z]+)', anc).group(1)
            row_num = int(re.match(r'[A-Z]+(\d+)', anc).group(1))
            return row_num, column_index_from_string(col_letters)
        except Exception:
            return None
    frm = getattr(anc, '_from', None)
    if frm is None:
        return None
    return frm.row + 1, frm.col + 1


def _remove_images_in_area(ws, min_row, max_row, min_col, max_col):
    """지정한 영역에 왼쪽 위가 걸친 이미지만 삭제한다(다른 위치의 이미지는 보존). 삭제 개수를 반환한다."""
    keep, removed = [], 0
    for img in list(ws._images):
        rc = _image_anchor_rc(img)
        if rc and min_row <= rc[0] <= max_row and min_col <= rc[1] <= max_col:
            removed += 1
        else:
            keep.append(img)
    ws._images[:] = keep
    return removed


def _find_label_row(ws, label, col=1, min_row=1, max_row=60):
    """col 열에서 공백을 뺀 값이 label 인 첫 행 번호를 찾는다."""
    for r in range(min_row, min(max_row, ws.max_row) + 1):
        v = ws.cell(r, col).value
        if v is not None and re.sub(r'\s+', '', str(v)) == label:
            return r
    return None


def extract_elec_bill_info(elec_bill_path):
    """
    전력요금(.xlsx) 파일에서 '15.2 세부내역' 시트 내용을 검증하고
    에비뉴엘 공급가(L17), 전력기금(N17)을 추출한다.
    (에비뉴엘 전기 사용량 kWh는 사용자가 직접 입력)
    """
    if not _has_file(elec_bill_path):
        raise ValueError("전력요금 파일이 업로드되지 않았습니다.")
    wb_elec = openpyxl.load_workbook(elec_bill_path, read_only=True, data_only=True)
    gonggeup = 0
    kigeum = 0
    valid_elec_bill = False

    if '15.2 세부내역' in wb_elec.sheetnames:
        ws_152 = wb_elec['15.2 세부내역']
        ebi_start_idx = None  # 0-based index of '에비뉴엘' column
        total_row = None
        gong_col = 12  # L (1-based)
        kigeum_col = 14  # N (1-based)
        for r_idx, row_vals in enumerate(ws_152.iter_rows(min_row=1, max_row=30, max_col=20, values_only=True), 1):
            row_strs = [str(v or '').strip() for v in row_vals]
            if ebi_start_idx is None:
                for c_idx, s in enumerate(row_strs):
                    if '에비뉴엘' in s:
                        ebi_start_idx = c_idx
                        break
            if ebi_start_idx is not None and total_row is None:
                # '에비뉴엘' 블록 (최대 5열: 금액/공급가/VAT/전력기금/%) 내에서만 공급가/전력기금 열 찾기
                if any(s in ('공급가', '전력기금') for s in row_strs[ebi_start_idx:ebi_start_idx + 5]):
                    for c_idx in range(ebi_start_idx, min(len(row_strs), ebi_start_idx + 5)):
                        if row_strs[c_idx] == '공급가':
                            gong_col = c_idx + 1
                        elif row_strs[c_idx] == '전력기금':
                            kigeum_col = c_idx + 1
            if total_row is None and r_idx >= 10 and any(s == 'Total' for s in row_strs):
                total_row = r_idx
                gonggeup = row_vals[gong_col - 1] or 0
                kigeum = row_vals[kigeum_col - 1] or 0
        valid_elec_bill = bool(ebi_start_idx is not None and total_row is not None)
        if not valid_elec_bill:
            gonggeup = ws_152['L17'].value or 0
            kigeum = ws_152['N17'].value or 0

    wb_elec.close()
    return {
        "status": "success",
        "valid_elec_bill": valid_elec_bill,
        "elec_gonggeup": gonggeup,
        "elec_kigeum": kigeum,
        "elec_kwh": None,
    }


def parse_remote_meter_xls_full(xls_path):
    """
    원격검침 .xls (SpreadsheetML XML 형식) 파싱.
    반환: (에비뉴엘 종료지침 dict, 전체 종료지침 dict, 에비뉴엘 NO dict, 전체 NO dict)
    """
    with open(xls_path, 'r', encoding='utf-8', errors='ignore') as f:
        text = f.read()
    text = re.sub(r'[\x00-\x08\x0b\x0c\x0e-\x1f]', '', text)
    fixed_text = re.sub(r'&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)', '&amp;', text)
    root = ET.fromstring(fixed_text)
    ns = {'ss': SS_NS}
    ws = root.find('ss:Worksheet', ns)
    if ws is None:
        return {}, {}, {}, {}
    table = ws.find('ss:Table', ns)
    if table is None:
        return {}, {}, {}, {}
    rows = table.findall('ss:Row', ns)

    avenuel_data = {}
    all_data = {}
    avenuel_no = {}
    all_no = {}
    for r in rows:
        row_cells = {}
        col_idx = 1
        for c in r.findall('ss:Cell', ns):
            idx_attr = c.attrib.get(f'{{{SS_NS}}}Index')
            if idx_attr:
                try:
                    col_idx = int(idx_attr)
                except ValueError:
                    pass
            d = c.find('ss:Data', ns)
            row_cells[col_idx] = (d.text or '').strip() if d is not None and d.text is not None else ''
            col_idx += 1

        no_str = row_cells.get(1, '').strip()      # Col A (1): NO
        dong = row_cells.get(2, '').strip()
        panel_name = row_cells.get(5, '').strip()  # Col E (5): 판넬/매장명
        end_val_str = row_cells.get(7, '').strip() # Col G (7): 종료지침
        is_avenuel = (dong in AVENUE_DONG_CANDIDATES or '에비뉴엘전용' in dong)
        norm_name = re.sub(r'\s+', '', panel_name)

        if panel_name and no_str.isdigit():
            no_int = int(no_str)
            all_no[panel_name] = no_int
            all_no[norm_name] = no_int
            if is_avenuel:
                avenuel_no[panel_name] = no_int
                avenuel_no[norm_name] = no_int

        if panel_name and end_val_str and end_val_str != '-':
            try:
                val = float(end_val_str)
            except ValueError:
                continue
            all_data[panel_name] = val
            all_data[norm_name] = val
            if is_avenuel:
                avenuel_data[panel_name] = val
                avenuel_data[norm_name] = val
    return avenuel_data, all_data, avenuel_no, all_no


def parse_remote_meter_xls(xls_path):
    """
    원격검침 .xls (SpreadsheetML XML 형식) 파싱.
    반환: (에비뉴엘 우선 dict, 전체 dict)
    """
    avenuel_data, all_data, _, _ = parse_remote_meter_xls_full(xls_path)
    return avenuel_data, all_data


import sys
ENGINE_BASE_DIR = (
    os.path.dirname(os.path.abspath(sys.executable))
    if getattr(sys, "frozen", False)
    else os.path.dirname(os.path.abspath(__file__))
)


def parse_remote_meter_xls_list(xls_path):
    """원격검침 .xls 전체 행 목록 반환 (재연결 검색 모달용)."""
    if not _has_file(xls_path):
        return []
    with open(xls_path, 'r', encoding='utf-8', errors='ignore') as f:
        text = f.read()
    text = re.sub(r'[\x00-\x08\x0b\x0c\x0e-\x1f]', '', text)
    fixed_text = re.sub(r'&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)', '&amp;', text)
    root = ET.fromstring(fixed_text)
    ns = {'ss': SS_NS}
    ws = root.find('ss:Worksheet', ns)
    if ws is None:
        return []
    table = ws.find('ss:Table', ns)
    if table is None:
        return []
    items = []
    for r in table.findall('ss:Row', ns):
        row_cells = {}
        col_idx = 1
        for c in r.findall('ss:Cell', ns):
            idx_attr = c.attrib.get(f'{{{SS_NS}}}Index')
            if idx_attr:
                try:
                    col_idx = int(idx_attr)
                except ValueError:
                    pass
            d = c.find('ss:Data', ns)
            row_cells[col_idx] = (d.text or '').strip() if d is not None and d.text is not None else ''
            col_idx += 1
        no_str = row_cells.get(1, '').strip()
        dong = row_cells.get(2, '').strip()
        panel_name = row_cells.get(5, '').strip()
        end_val_str = row_cells.get(7, '').strip()
        if not panel_name or not no_str.isdigit():
            continue
        end_val = None
        if end_val_str and end_val_str != '-':
            try:
                end_val = round_half_up_int(float(end_val_str))
            except ValueError:
                end_val = None
        is_avenuel = (dong in AVENUE_DONG_CANDIDATES or '에비뉴엘전용' in dong)
        items.append({
            "no": int(no_str),
            "dong": dong,
            "panel": panel_name,
            "end_val": end_val,
            "is_avenuel": is_avenuel,
        })
    items.sort(key=lambda x: (0 if x["is_avenuel"] else 1, x["no"]))
    return items


def load_remote_mapping_overrides(base_dir=None):
    bdir = base_dir or ENGINE_BASE_DIR
    path = os.path.join(bdir, "remote_mapping_overrides.json")
    if not os.path.isfile(path):
        return {}
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def save_remote_mapping_override(store_key, panel_name, dong="", no=None, base_dir=None):
    bdir = base_dir or ENGINE_BASE_DIR
    path = os.path.join(bdir, "remote_mapping_overrides.json")
    data = load_remote_mapping_overrides(bdir)
    norm_key = _norm_label(store_key)
    if not norm_key:
        return data
    if panel_name:
        entry = {
            "panel": str(panel_name).strip(),
            "dong": str(dong or "").strip(),
            "updated_at": datetime.now().strftime("%Y-%m-%d %H:%M"),
        }
        if no is not None and str(no).strip() != "":
            try:
                entry["no"] = int(no)
            except (ValueError, TypeError):
                pass
        data[norm_key] = entry
    else:
        data.pop(norm_key, None)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    return data


def load_manual_mapping_overrides(base_dir=None):
    bdir = base_dir or ENGINE_BASE_DIR
    path = os.path.join(bdir, "manual_mapping_overrides.json")
    if not os.path.isfile(path):
        return {}
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def save_manual_mapping_override(store_key, label, gubun="", floor="", base_dir=None):
    bdir = base_dir or ENGINE_BASE_DIR
    path = os.path.join(bdir, "manual_mapping_overrides.json")
    data = load_manual_mapping_overrides(bdir)
    norm_key = _norm_label(store_key)
    if not norm_key:
        return data
    if label:
        data[norm_key] = {
            "label": str(label).strip(),
            "gubun": str(gubun or "").strip(),
            "floor": str(floor or "").strip(),
            "updated_at": datetime.now().strftime("%Y-%m-%d %H:%M"),
        }
    else:
        data.pop(norm_key, None)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    return data


def _resolve_manual_override_val(ov_entry, manual_items):
    if not isinstance(ov_entry, dict) or not manual_items:
        return None, "", ""
    t_lbl = _norm_label(ov_entry.get("label", ""))
    t_gub = _norm_label(ov_entry.get("gubun", ""))
    if not t_lbl:
        return None, "", ""
    for m in manual_items:
        if _norm_label(m.get("label", "")) == t_lbl:
            if not t_gub or _norm_label(m.get("gubun", "")) == t_gub:
                return m.get("value"), m.get("label", ""), m.get("gubun", "")
    for m in manual_items:
        if t_lbl in _norm_label(m.get("label", "")) or _norm_label(m.get("label", "")) in t_lbl:
            if not t_gub or _norm_label(m.get("gubun", "")) == t_gub:
                return m.get("value"), m.get("label", ""), m.get("gubun", "")
    return None, ov_entry.get("label", ""), ov_entry.get("gubun", "")


def load_elec_mode_overrides(base_dir=None):
    bdir = base_dir or ENGINE_BASE_DIR
    path = os.path.join(bdir, "elec_mode_overrides.json")
    if not os.path.isfile(path):
        return {}
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def save_elec_mode_override(store_key, mode, base_dir=None):
    bdir = base_dir or ENGINE_BASE_DIR
    path = os.path.join(bdir, "elec_mode_overrides.json")
    data = load_elec_mode_overrides(bdir)
    norm_key = _norm_label(store_key)
    if not norm_key:
        return data
    m = str(mode or "").strip().lower()
    if m in ("remote", "manual"):
        data[norm_key] = {"mode": m, "updated_at": datetime.now().strftime("%Y-%m-%d %H:%M")}
    else:
        data.pop(norm_key, None)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    return data


def load_manual_mapping_overrides(base_dir=None):
    bdir = base_dir or ENGINE_BASE_DIR
    path = os.path.join(bdir, "manual_mapping_overrides.json")
    if not os.path.isfile(path):
        return {}
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def save_manual_mapping_override(store_key, label, gubun="", floor="", base_dir=None):
    bdir = base_dir or ENGINE_BASE_DIR
    path = os.path.join(bdir, "manual_mapping_overrides.json")
    data = load_manual_mapping_overrides(bdir)
    norm_key = _norm_label(store_key)
    if not norm_key:
        return data
    if label:
        data[norm_key] = {
            "label": str(label).strip(),
            "gubun": str(gubun or "").strip(),
            "floor": str(floor or "").strip(),
            "updated_at": datetime.now().strftime("%Y-%m-%d %H:%M"),
        }
    else:
        data.pop(norm_key, None)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    return data


def _resolve_manual_override_val(ov_entry, manual_items):
    if not isinstance(ov_entry, dict) or not manual_items:
        return None, "", ""
    t_lbl = _norm_label(ov_entry.get("label", ""))
    t_gub = _norm_label(ov_entry.get("gubun", ""))
    if not t_lbl:
        return None, "", ""
    for m in manual_items:
        if _norm_label(m.get("label", "")) == t_lbl:
            if not t_gub or _norm_label(m.get("gubun", "")) == t_gub:
                return m.get("value"), m.get("label", ""), m.get("gubun", "")
    for m in manual_items:
        if t_lbl in _norm_label(m.get("label", "")) or _norm_label(m.get("label", "")) in t_lbl:
            if not t_gub or _norm_label(m.get("gubun", "")) == t_gub:
                return m.get("value"), m.get("label", ""), m.get("gubun", "")
    return None, ov_entry.get("label", ""), ov_entry.get("gubun", "")


def _resolve_remote_override(ov_entry, xls_items, avenuel_remote, all_remote, avenuel_no, all_no):
    """
    저장된 원격 재연결 정보(panel, dong, no)를 이번 달 .xls 목록과 대조한다.
    - 같은 NO 위치에 동일한 동·판넬명이 있으면 (val, no, panel, relinked=False)
    - 위치(NO)가 달라졌거나 이동했으면 동·판넬명 기준으로 자동 재매칭 후 (val, new_no, new_panel, relinked=True)
    """
    if not ov_entry:
        return None, "", "", False
    if isinstance(ov_entry, str):
        saved_panel = ov_entry.strip()
        saved_dong = ""
        saved_no = None
    elif isinstance(ov_entry, dict):
        saved_panel = str(ov_entry.get("panel") or "").strip()
        saved_dong = str(ov_entry.get("dong") or "").strip()
        saved_no = ov_entry.get("no")
        try:
            saved_no = int(saved_no) if saved_no is not None else None
        except (ValueError, TypeError):
            saved_no = None
    else:
        return None, "", "", False

    if not saved_panel:
        return None, "", "", False

    norm_sp = _norm_label(saved_panel)
    norm_sd = _norm_label(saved_dong)

    if xls_items:
        # 1. 저장된 NO 위치에 동일한 동·판넬명이 그대로 있는지 확인
        if saved_no is not None:
            for it in xls_items:
                if it.get("no") == saved_no:
                    same_panel = (_norm_label(it.get("panel")) == norm_sp)
                    same_dong = (not norm_sd) or (_norm_label(it.get("dong")) == norm_sd)
                    if same_panel and same_dong:
                        return it.get("end_val"), it.get("no"), it.get("panel"), False
                    break

        # 2. 위치(NO)가 달라졌거나 변경된 경우: 동 + 판넬명 정확 일치 우선 재매칭
        matched = None
        if norm_sd:
            for it in xls_items:
                if _norm_label(it.get("dong")) == norm_sd and _norm_label(it.get("panel")) == norm_sp:
                    matched = it
                    break
        # 3. 판넬명 정확 일치 (에비뉴엘 우선 정렬되어 있음)
        if matched is None:
            for it in xls_items:
                if _norm_label(it.get("panel")) == norm_sp:
                    matched = it
                    break
        # 4. 부분 문자열 포함 매칭 (같은 동 우선)
        if matched is None:
            for it in xls_items:
                ip = _norm_label(it.get("panel"))
                if ip and (norm_sp in ip or ip in norm_sp):
                    if not norm_sd or _norm_label(it.get("dong")) == norm_sd:
                        matched = it
                        break
        if matched is None:
            for it in xls_items:
                ip = _norm_label(it.get("panel"))
                if ip and (norm_sp in ip or ip in norm_sp):
                    matched = it
                    break

        if matched is not None:
            relinked = (saved_no is not None and matched.get("no") != saved_no) or (
                bool(norm_sd) and _norm_label(matched.get("dong")) != norm_sd
            )
            return matched.get("end_val"), matched.get("no"), matched.get("panel"), relinked

    # 폴백: dict 조회
    val = _lookup_remote_val(saved_panel, norm_sp, avenuel_remote, all_remote)
    n_val = _lookup_remote_val(saved_panel, norm_sp, avenuel_no, all_no)
    relinked = (saved_no is not None and isinstance(n_val, int) and n_val != saved_no)
    return val, (n_val if isinstance(n_val, int) else ""), saved_panel, relinked


def load_elec_usage_history(base_dir=None):
    bdir = base_dir or ENGINE_BASE_DIR
    path = os.path.join(bdir, "elec_usage_history.json")
    if not os.path.isfile(path):
        return {}
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def load_elec_store_states(base_dir=None):
    bdir = base_dir or ENGINE_BASE_DIR
    path = os.path.join(bdir, "elec_store_states.json")
    if not os.path.isfile(path):
        return {}
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _unwrap_state_val(v):
    if isinstance(v, dict):
        return str(v.get("state") or "").strip().lower()
    return str(v or "").strip().lower()


def _unwrap_mode_val(v):
    if isinstance(v, dict):
        return str(v.get("mode") or "").strip().lower()
    return str(v or "").strip().lower()


def save_elec_store_state(store_key, state, base_dir=None):
    bdir = base_dir or ENGINE_BASE_DIR
    path = os.path.join(bdir, "elec_store_states.json")
    data = load_elec_store_states(bdir)
    norm_key = _norm_label(store_key)
    if not norm_key:
        return data
    st = str(state or "").strip().lower()
    if st in ("hidden", "deleted"):
        data[norm_key] = {"state": st, "updated_at": datetime.now().strftime("%Y-%m-%d %H:%M")}
    else:
        data.pop(norm_key, None)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    return data


def load_manual_mapping_overrides(base_dir=None):
    bdir = base_dir or ENGINE_BASE_DIR
    path = os.path.join(bdir, "manual_mapping_overrides.json")
    if not os.path.isfile(path):
        return {}
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def save_manual_mapping_override(store_key, label, gubun="", floor="", base_dir=None):
    bdir = base_dir or ENGINE_BASE_DIR
    path = os.path.join(bdir, "manual_mapping_overrides.json")
    data = load_manual_mapping_overrides(bdir)
    norm_key = _norm_label(store_key)
    if not norm_key:
        return data
    if label:
        data[norm_key] = {
            "label": str(label).strip(),
            "gubun": str(gubun or "").strip(),
            "floor": str(floor or "").strip(),
            "updated_at": datetime.now().strftime("%Y-%m-%d %H:%M"),
        }
    else:
        data.pop(norm_key, None)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    return data


def _resolve_manual_override_val(ov_entry, manual_items):
    if not isinstance(ov_entry, dict) or not manual_items:
        return None, "", ""
    t_lbl = _norm_label(ov_entry.get("label", ""))
    t_gub = _norm_label(ov_entry.get("gubun", ""))
    if not t_lbl:
        return None, "", ""
    for m in manual_items:
        if _norm_label(m.get("label", "")) == t_lbl:
            if not t_gub or _norm_label(m.get("gubun", "")) == t_gub:
                return m.get("value"), m.get("label", ""), m.get("gubun", "")
    for m in manual_items:
        if t_lbl in _norm_label(m.get("label", "")) or _norm_label(m.get("label", "")) in t_lbl:
            if not t_gub or _norm_label(m.get("gubun", "")) == t_gub:
                return m.get("value"), m.get("label", ""), m.get("gubun", "")
    return None, ov_entry.get("label", ""), ov_entry.get("gubun", "")


def load_elec_mode_overrides(base_dir=None):
    bdir = base_dir or ENGINE_BASE_DIR
    path = os.path.join(bdir, "elec_mode_overrides.json")
    if not os.path.isfile(path):
        return {}
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def save_elec_mode_override(store_key, mode, base_dir=None):
    bdir = base_dir or ENGINE_BASE_DIR
    path = os.path.join(bdir, "elec_mode_overrides.json")
    data = load_elec_mode_overrides(bdir)
    norm_key = _norm_label(store_key)
    if not norm_key:
        return data
    m = str(mode or "").strip().lower()
    if m in ("remote", "manual"):
        data[norm_key] = {"mode": m, "updated_at": datetime.now().strftime("%Y-%m-%d %H:%M")}
    else:
        data.pop(norm_key, None)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    return data


def load_manual_mapping_overrides(base_dir=None):
    bdir = base_dir or ENGINE_BASE_DIR
    path = os.path.join(bdir, "manual_mapping_overrides.json")
    if not os.path.isfile(path):
        return {}
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def save_manual_mapping_override(store_key, label, gubun="", floor="", base_dir=None):
    bdir = base_dir or ENGINE_BASE_DIR
    path = os.path.join(bdir, "manual_mapping_overrides.json")
    data = load_manual_mapping_overrides(bdir)
    norm_key = _norm_label(store_key)
    if not norm_key:
        return data
    if label:
        data[norm_key] = {
            "label": str(label).strip(),
            "gubun": str(gubun or "").strip(),
            "floor": str(floor or "").strip(),
            "updated_at": datetime.now().strftime("%Y-%m-%d %H:%M"),
        }
    else:
        data.pop(norm_key, None)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    return data


def _resolve_manual_override_val(ov_entry, manual_items):
    if not isinstance(ov_entry, dict) or not manual_items:
        return None, "", ""
    t_lbl = _norm_label(ov_entry.get("label", ""))
    t_gub = _norm_label(ov_entry.get("gubun", ""))
    if not t_lbl:
        return None, "", ""
    for m in manual_items:
        if _norm_label(m.get("label", "")) == t_lbl:
            if not t_gub or _norm_label(m.get("gubun", "")) == t_gub:
                return m.get("value"), m.get("label", ""), m.get("gubun", "")
    for m in manual_items:
        if t_lbl in _norm_label(m.get("label", "")) or _norm_label(m.get("label", "")) in t_lbl:
            if not t_gub or _norm_label(m.get("gubun", "")) == t_gub:
                return m.get("value"), m.get("label", ""), m.get("gubun", "")
    return None, ov_entry.get("label", ""), ov_entry.get("gubun", "")


def save_elec_usage_history(period, usage_map, base_dir=None):
    if not period or not usage_map:
        return
    bdir = base_dir or ENGINE_BASE_DIR
    path = os.path.join(bdir, "elec_usage_history.json")
    data = load_elec_usage_history(bdir)
    data[period] = usage_map
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)


def _compute_avg_3m(history, current_period, norm_key, prev_month_usage=None):
    vals = []
    if history and norm_key:
        prior_periods = sorted([p for p in history.keys() if p < current_period], reverse=True)
        for p in prior_periods:
            v = (history.get(p) or {}).get(norm_key)
            if isinstance(v, (int, float)) and v >= 0:
                vals.append(float(v))
                if len(vals) >= 3:
                    break
    if not vals and isinstance(prev_month_usage, (int, float)) and prev_month_usage > 0:
        vals.append(float(prev_month_usage))
    if not vals:
        return None
    return round(sum(vals) / len(vals), 1)


def _lookup_remote_val(store_b, norm_b, avenuel_data, all_data):
    for data in (avenuel_data, all_data):
        if store_b in data:
            return data[store_b]
        if norm_b in data:
            return data[norm_b]
    for data in (avenuel_data, all_data):
        for rk in data:
            if norm_b and (norm_b in rk or rk in norm_b):
                return data[rk]
    return None


def _build_merged_col_map(ws, target_col):
    """target_col의 병합 셀에서 첫 행 텍스트를 하위 병합 행에도 매핑한다."""
    merged_parent = {}
    for rng in ws.merged_cells.ranges:
        if rng.min_col <= target_col <= rng.max_col:
            top_val = ws.cell(rng.min_row, rng.min_col).value
            if top_val is not None and str(top_val).strip():
                for r in range(rng.min_row, rng.max_row + 1):
                    merged_parent[r] = str(top_val).strip()
    return merged_parent


def _load_manual_meter_dict(manual_meter_path, use_month):
    manual_dict = {}
    if not _has_file(manual_meter_path):
        return manual_dict
    wb_manual = openpyxl.load_workbook(manual_meter_path, data_only=True)
    man_sheet = '전력사용량 (25.11.07 수정본)'
    if man_sheet not in wb_manual.sheetnames:
        man_sheet = wb_manual.sheetnames[0]
    ws_man_use = wb_manual[man_sheet]
    a_merged_man = _build_merged_col_map(ws_man_use, 1)
    b_merged_man = _build_merged_col_map(ws_man_use, 2)
    man_curr_col = 4 + use_month  # 기본값: 1월=E(5), 8월=L(12), 9월=M(13), 10월=N(14)
    target_hdr_norm = f"{use_month}월지침"
    for c_idx in range(4, ws_man_use.max_column + 1):
        h_val = re.sub(r'\s+', '', str(ws_man_use.cell(3, c_idx).value or ''))
        if h_val == target_hdr_norm or h_val.endswith(target_hdr_norm):
            man_curr_col = c_idx
            break
    for r in range(5, ws_man_use.max_row + 1):
        raw_b = str(ws_man_use.cell(r, 2).value or '').strip()
        merged_b = b_merged_man.get(r, '')
        c_lbl = str(ws_man_use.cell(r, 3).value or '').strip()
        floor_lbl = str(ws_man_use.cell(r, 1).value or a_merged_man.get(r, '') or '').strip()
        if raw_b == '사용량' or c_lbl == '사용량':
            continue
        val = ws_man_use.cell(r, man_curr_col).value
        if val is None or not isinstance(val, (int, float)):
            continue
        eff_b = raw_b or merged_b
        if eff_b:
            norm_s = re.sub(r'\s+', '', eff_b)
            c_norm = re.sub(r'\s+', '', c_lbl)
            if raw_b and '비상' not in c_norm:
                manual_dict[raw_b] = val
                manual_dict[norm_s] = val
            elif raw_b:
                manual_dict.setdefault(raw_b, val)
                manual_dict.setdefault(norm_s, val)
            if floor_lbl:
                fl_norm = re.sub(r'\s+', '', floor_lbl)
                if '비상' in c_norm:
                    manual_dict[f"{fl_norm}{norm_s}-비상"] = val
                    manual_dict[f"{fl_norm}{norm_s}비상"] = val
                elif raw_b or '일반' in c_norm:
                    manual_dict.setdefault(f"{fl_norm}{norm_s}", val)
    wb_manual.close()
    return manual_dict


def parse_manual_meter_xlsx_list(manual_meter_path, use_month):
    """전력량계 수검침(.xlsx) 원본 목록을 추출해 나란히 검수 좌측 표로 반환한다."""
    items = []
    if not _has_file(manual_meter_path):
        return items
    wb_manual = openpyxl.load_workbook(manual_meter_path, data_only=True)
    man_sheet = '전력사용량 (25.11.07 수정본)'
    if man_sheet not in wb_manual.sheetnames:
        man_sheet = wb_manual.sheetnames[0]
    ws_man_use = wb_manual[man_sheet]
    a_merged_man = _build_merged_col_map(ws_man_use, 1)
    b_merged_man = _build_merged_col_map(ws_man_use, 2)
    man_curr_col = 4 + use_month
    target_hdr_norm = f"{use_month}월지침"
    for c_idx in range(4, ws_man_use.max_column + 1):
        h_val = re.sub(r'\s+', '', str(ws_man_use.cell(3, c_idx).value or ''))
        if h_val == target_hdr_norm or h_val.endswith(target_hdr_norm):
            man_curr_col = c_idx
            break
    for r in range(5, ws_man_use.max_row + 1):
        raw_b = str(ws_man_use.cell(r, 2).value or '').strip()
        merged_b = b_merged_man.get(r, '')
        c_lbl = str(ws_man_use.cell(r, 3).value or '').strip()
        floor_lbl = str(ws_man_use.cell(r, 1).value or a_merged_man.get(r, '') or '').strip()
        if raw_b == '사용량' or c_lbl == '사용량':
            continue
        val = ws_man_use.cell(r, man_curr_col).value
        if val is None or not isinstance(val, (int, float)):
            continue
        eff_b = raw_b or merged_b
        if not eff_b:
            continue
        items.append({
            "row": r,
            "floor": floor_lbl,
            "label": eff_b,
            "gubun": c_lbl,
            "value": round_half_up_int(val),
        })
    wb_manual.close()
    return items


def _norm_label(s):
    return re.sub(r'\s+', '', str(s or '')).strip()


def _get_hidden_bounds(ws):
    hidden_cols = set()
    for key, dim in ws.column_dimensions.items():
        if getattr(dim, 'hidden', False):
            if getattr(dim, 'min', None) and getattr(dim, 'max', None):
                for c_idx in range(dim.min, dim.max + 1):
                    hidden_cols.add(c_idx)
            else:
                try:
                    hidden_cols.add(column_index_from_string(str(key)))
                except Exception:
                    pass
    hidden_rows = set()
    for r_idx, dim in ws.row_dimensions.items():
        if getattr(dim, 'hidden', False):
            hidden_rows.add(int(r_idx))
    return hidden_cols, hidden_rows


def _visible_row_values(ws, r, hidden_cols, min_c=1, max_c=None):
    max_c = max_c or ws.max_column
    vals = []
    for c in range(min_c, max_c + 1):
        if c in hidden_cols:
            continue
        vals.append((c, ws.cell(r, c).value))
    return vals


def _extract_row_label(ws, r, cols):
    parts = []
    for c in cols:
        v = ws.cell(r, c).value
        if v is not None and str(v).strip():
            parts.append(_norm_label(v))
    return "".join(parts)


def _match_sugwang_row(label_text, target_rows):
    if not label_text:
        return None
    if label_text in target_rows:
        return target_rows[label_text]
    for k, r_idx in target_rows.items():
        if k and (k in label_text or label_text in k):
            return r_idx
    return None


def _copy_wop_water_to_sugwang(ws_wop_water, ws_su_water):
    """수도광열비 운영사 [수도] 시트에서 숨김 열/행을 절대 제외하고 구분 텍스트 매칭으로 01 수도요금에 값 복사."""
    hidden_cols, hidden_rows = _get_hidden_bounds(ws_wop_water)

    # 활성 표 시작 열 탐색 (오른쪽에 최신 표 M:U가 존재하면 왼쪽 구버전 열 제외)
    active_min_col = 1
    for r in range(1, min(16, ws_wop_water.max_row + 1)):
        if r in hidden_rows:
            continue
        for c, v in _visible_row_values(ws_wop_water, r, hidden_cols, 1, 25):
            nv = _norm_label(v)
            if '수도사용단가' in nv or '운영사별수도' in nv or '수도요금현황' in nv:
                active_min_col = max(active_min_col, c)
    if active_min_col == 1:
        # fallback: '상하수도'가 여러 열에 있으면 가장 오른쪽 열 그룹 선택
        for r in range(1, min(13, ws_wop_water.max_row + 1)):
            for c, v in _visible_row_values(ws_wop_water, r, hidden_cols, 1, 25):
                if _norm_label(v) == '상하수도' and c >= 12:
                    active_min_col = 13  # M

    # 1. 상하수도 / 지하수 단가 (12행 이전)
    for r in range(1, min(13, ws_wop_water.max_row + 1)):
        if r in hidden_rows:
            continue
        vis = _visible_row_values(ws_wop_water, r, hidden_cols, active_min_col, 25)
        for idx, (c, v) in enumerate(vis):
            nv = _norm_label(v)
            if nv in ('상하수도', '지하수'):
                nums = [val for _, val in vis[idx + 1:] if val is not None][:5]
                dst_row = 8 if nv == '상하수도' else 9
                for offset, val in enumerate(nums):
                    _safe_set_cell(ws_su_water, dst_row, 6 + offset, val)  # F..J
                break

    # 2. 운영사별 수도 사용 내역 (01 수도요금 R14..29, 구분 열 C(3)/D(4))
    su_row_map = {}
    for sr in range(14, 30):
        c_lbl = _norm_label(ws_su_water.cell(sr, 3).value)
        d_lbl = _norm_label(ws_su_water.cell(sr, 4).value)
        key = d_lbl or c_lbl
        if key:
            su_row_map[key] = sr
        if c_lbl and d_lbl:
            su_row_map[c_lbl + d_lbl] = sr

    for r in range(12, ws_wop_water.max_row + 1):
        if r in hidden_rows:
            continue
        vis = _visible_row_values(ws_wop_water, r, hidden_cols, active_min_col, 25)
        text_parts = []
        num_start_idx = None
        for idx, (c, v) in enumerate(vis):
            if isinstance(v, (int, float)) or str(v).strip() == '-':
                num_start_idx = idx
                break
            if v is not None and str(v).strip():
                text_parts.append(_norm_label(v))
        if not text_parts or num_start_idx is None:
            continue
        label_primary = text_parts[-1]
        label_full = "".join(text_parts)
        dst_r = su_row_map.get(label_primary) or su_row_map.get(label_full)
        if not dst_r:
            continue
        nums = [val for _, val in vis[num_start_idx:] if val is not None][:6]
        for offset, val in enumerate(nums):
            _safe_set_cell(ws_su_water, dst_r, 5 + offset, val)  # E..J


def _copy_wop_gas_or_heat_to_sugwang(ws_wop, ws_su_gas, is_heat=False):
    """수도광열비 운영사 [가스] 또는 [열] 시트에서 구분 텍스트 매칭으로 01 도시가스 시트에 값 복사."""
    hidden_cols, hidden_rows = _get_hidden_bounds(ws_wop)
    fuel_usage = 0
    fuel_won = 0

    if not is_heat:
        sec1_map = {'보일러': 8, '연료전지': 22}
        sec2_rows = range(13, 17)
        sec3_rows = range(21, 35)
    else:
        sec1_map = {'폐열': 48, '계': 49}
        sec2_rows = range(54, 58)
        sec3_rows = range(62, 75)

    def _build_map(row_rng):
        m = {}
        for sr in row_rng:
            c_lbl = _norm_label(ws_su_gas.cell(sr, 3).value)
            d_lbl = _norm_label(ws_su_gas.cell(sr, 4).value)
            if d_lbl:
                m[d_lbl] = sr
            elif c_lbl:
                m[c_lbl] = sr
            if c_lbl and d_lbl:
                m[c_lbl + d_lbl] = sr
        return m

    sec2_map = _build_map(sec2_rows)
    sec3_map = _build_map(sec3_rows)

    mode = 1
    for r in range(1, ws_wop.max_row + 1):
        if r in hidden_rows:
            continue
        vis = _visible_row_values(ws_wop, r, hidden_cols, 1, 15)
        row_txt = "".join(_norm_label(v) for _, v in vis if isinstance(v, str))
        if '2.용도별' in row_txt:
            mode = 2
            continue
        if '3.운영사별' in row_txt:
            mode = 3
            continue

        text_parts = []
        vals = []
        for c, v in vis:
            if isinstance(v, (int, float)) or str(v).strip() == '-':
                vals.append((c, v))
            elif v is not None and str(v).strip() and not vals:
                text_parts.append(_norm_label(v))
        if not text_parts or not vals:
            continue

        lbl_last = text_parts[-1]
        lbl_full = "".join(text_parts)

        if mode == 1:
            if not is_heat and '연료전지' in lbl_full and len(vals) >= 2:
                fuel_usage = vals[0][1] if isinstance(vals[0][1], (int, float)) else 0
                fuel_won = vals[1][1] if isinstance(vals[1][1], (int, float)) else 0
            dst_r = None
            for k, sr in sec1_map.items():
                if k == lbl_last or (k != '계' and k in lbl_full):
                    dst_r = sr
                    break
            if dst_r:
                for offset, (_, val) in enumerate(vals[:5]):
                    _safe_set_cell(ws_su_gas, dst_r, 5 + offset, val)  # E..I
        elif mode == 2:
            dst_r = sec2_map.get(lbl_last) or sec2_map.get(lbl_full)
            if dst_r and len(vals) >= 3:
                _safe_set_cell(ws_su_gas, dst_r, 5, vals[0][1])  # E: 사용량
                _safe_set_cell(ws_su_gas, dst_r, 7, vals[1][1])  # G: 사용금액
                _safe_set_cell(ws_su_gas, dst_r, 9, vals[2][1])  # I: 비율
        elif mode == 3:
            dst_r = sec3_map.get(lbl_last) or sec3_map.get(lbl_full)
            if dst_r:
                for offset, (_, val) in enumerate(vals[:6]):
                    _safe_set_cell(ws_su_gas, dst_r, 5 + offset, val)  # E..J

    return fuel_usage, fuel_won


def _shift_formula_cols(formula_str, min_col_idx=140, delta=1):
    """수식 내 min_col_idx 이상인 열 참조를 delta만큼 오른쪽으로 이동한다 (예: ER8+ES7)."""
    if not isinstance(formula_str, str) or not formula_str.startswith('='):
        return formula_str
    pattern = re.compile(r'(\$?)([A-Z]{1,3})(\$?\d+)')

    def _repl(m):
        dollar, col_str, row_part = m.group(1), m.group(2), m.group(3)
        try:
            idx = column_index_from_string(col_str)
            if idx >= min_col_idx:
                return f"{dollar}{get_column_letter(idx + delta)}{row_part}"
        except Exception:
            pass
        return m.group(0)

    return pattern.sub(_repl, formula_str)


def _get_multi_meter_info(ws_v, ws_vals, r, raw_b, raw_c_formula, avenuel_remote, all_remote, manual_dict, remote_overrides=None, xls_items=None, avenuel_no=None, all_no=None):
    """다중 계량기 행(발렌티노1층+실외기, 루이비통맨즈, 디올남성 등)의 하위 계량기 목록과 자동 매칭값을 반환한다."""
    norm_b = _norm_label(raw_b)
    f_upper = str(raw_c_formula or '').upper().replace(' ', '')
    if not f_upper.startswith('='):
        return None
    if remote_overrides is None:
        remote_overrides = load_remote_mapping_overrides()

    if '발렌티노1층+실외기' in norm_b or ('발렌티노' in norm_b and f'=K{r}+L{r}' in f_upper):
        specs = [
            {"col": 11, "col_letter": "K", "label": "발렌티노1층", "lookups": ["발렌티노1층"], "is_manual": False},
            {"col": 12, "col_letter": "L", "label": "발렌티노1층-실외기", "lookups": ["발렌티노1층-실외기"], "is_manual": False},
        ]
    elif '루이비통맨즈' in norm_b or f'SUM(M{r},N{r},O{r})' in f_upper:
        j_lbl = str(ws_v.cell(r, 10).value or "4F루이비통").strip()
        k_lbl = str(ws_v.cell(r, 11).value or "루이비통실외기1").strip()
        l_lbl = str(ws_v.cell(r, 12).value or "루이비통실외기2").strip()
        specs = [
            {"col": 13, "col_letter": "M", "label": j_lbl, "lookups": [j_lbl], "is_manual": False},
            {"col": 14, "col_letter": "N", "label": k_lbl, "lookups": [k_lbl], "is_manual": False},
            {"col": 15, "col_letter": "O", "label": l_lbl, "lookups": [l_lbl], "is_manual": False},
        ]
    elif ('디올남성' in norm_b or '디올맨즈' in norm_b) and f'=J{r}+K{r}' in f_upper:
        specs = [
            {"col": 10, "col_letter": "J", "label": "디올남성(수검침)", "lookups": [raw_b, "디올남성", "디올맨즈"], "is_manual": True},
            {"col": 11, "col_letter": "K", "label": "디올맨즈(원격)", "lookups": ["디올맨즈", "디올남성"], "is_manual": False},
        ]
    else:
        return None

    sub_meters = []
    for sp in specs:
        val = None
        src = "none"
        lookups = sp["lookups"]
        ov_key = _norm_label(f"{raw_b}::{sp['col_letter']}")
        ov_entry = remote_overrides.get(ov_key) if not sp["is_manual"] else None
        linked_panel = ""
        relinked = False
        sub_remote_no = ""
        if sp["is_manual"]:
            val = _lookup_manual_val(lookups, manual_dict)
            if val is not None:
                src = "manual"
        else:
            if ov_entry and (xls_items or avenuel_remote or all_remote):
                val, r_no, linked_panel, relinked = _resolve_remote_override(
                    ov_entry, xls_items or [], avenuel_remote, all_remote, avenuel_no or {}, all_no or {}
                )
                if val is not None:
                    src = "remote_override"
                if isinstance(r_no, int):
                    sub_remote_no = r_no
            elif avenuel_remote or all_remote:
                for lk in lookups:
                    val = _lookup_remote_val(lk, _norm_label(lk), avenuel_remote, all_remote)
                    if val is not None:
                        src = "remote"
                        n_val = _lookup_remote_val(lk, _norm_label(lk), avenuel_no or {}, all_no or {})
                        if isinstance(n_val, int):
                            sub_remote_no = n_val
                        break
        if val is not None:
            val = round_half_up_int(val)
        prev_sub = ws_vals.cell(r, sp["col"]).value if ws_vals is not None else ws_v.cell(r, sp["col"]).value
        sub_meters.append({
            "col": sp["col"],
            "col_letter": sp["col_letter"],
            "label": sp["label"],
            "lookup": linked_panel or lookups[0],
            "linked_panel": linked_panel,
            "relinked": relinked,
            "remote_no": sub_remote_no,
            "prev_val": prev_sub if isinstance(prev_sub, (int, float)) else "",
            "curr_val": val if isinstance(val, (int, float)) else "",
            "is_manual": sp["is_manual"],
            "source": src,
        })
    return sub_meters


def extract_meters_preview(config):
    """
    업로드된 임대업체관리비산정자료, 원격검침, 수검침 파일을 실제로 파싱해
    UI 미리보기 테이블(전기검침, 백 검침, F&B 가스)용 최신 메타데이터를 반환한다.
    """
    if not _has_file(config.get('mgmt_curr_path')):
        raise ValueError("임대업체관리비산정자료 파일이 아직 업로드되지 않았습니다.")

    target_year = int(config.get('target_year') or 2026)
    target_month = int(config.get('target_month') or 11)
    use_month = target_month - 1 if target_month > 1 else 12

    mgmt_path = config['mgmt_curr_path']
    wb_vals = openpyxl.load_workbook(mgmt_path, data_only=True)
    wb_form = openpyxl.load_workbook(mgmt_path, read_only=True, data_only=False)

    avenuel_remote, all_remote, avenuel_no, all_no = ({}, {}, {}, {})
    xls_items = []
    if _has_file(config.get('remote_meter_path')):
        avenuel_remote, all_remote, avenuel_no, all_no = parse_remote_meter_xls_full(config['remote_meter_path'])
        xls_items = parse_remote_meter_xls_list(config['remote_meter_path'])
    manual_dict = _load_manual_meter_dict(config.get('manual_meter_path'), use_month)
    manual_items_list = parse_manual_meter_xlsx_list(config.get('manual_meter_path'), use_month) if _has_file(config.get('manual_meter_path')) else []
    remote_overrides = load_remote_mapping_overrides()
    manual_overrides = load_manual_mapping_overrides()
    elec_store_states = load_elec_store_states()
    elec_mode_overrides = load_elec_mode_overrides()
    elec_history = load_elec_usage_history()
    current_period = f"{target_year:04d}-{target_month:02d}"

    # 1. 전기검침기록-전기팀 입력@
    elec_list = []
    if '전기검침기록-전기팀 입력@' in wb_vals.sheetnames:
        ws_v = wb_vals['전기검침기록-전기팀 입력@']
        ws_f = wb_form['전기검침기록-전기팀 입력@']
        floor_merged = _build_merged_col_map(ws_v, 1)
        b_merged = _build_merged_col_map(ws_v, 2)
        i_merged = _build_merged_col_map(ws_v, 9)
        hidden_elec_rows = {int(r_idx) for r_idx, dim in ws_v.row_dimensions.items() if getattr(dim, 'hidden', False)}

        # read_only 시트에서 C열/F열 수식 여부 수집
        formula_c_map = {}
        stop_row = 180
        for r_idx, row_vals in enumerate(ws_f.iter_rows(min_row=5, max_row=185, max_col=6, values_only=True), 5):
            f_str = str(row_vals[5] or '')
            if '합계' in f_str or f_str.upper().startswith('=SUM('):
                stop_row = r_idx - 1
                break
            if isinstance(row_vals[2], str) and row_vals[2].startswith('='):
                formula_c_map[r_idx] = row_vals[2]

        last_floor = ''
        for r in range(5, min(ws_v.max_row, stop_row) + 1):
            raw_floor = ws_v.cell(r, 1).value
            if raw_floor is not None and str(raw_floor).strip():
                last_floor = str(raw_floor).strip()
            elif r in floor_merged:
                last_floor = floor_merged[r]

            raw_b = str(ws_v.cell(r, 2).value or '').strip()
            type_i = str(ws_v.cell(r, 9).value or i_merged.get(r, '') or '').strip()
            prev_d = ws_v.cell(r, 3).value  # 기존 C열(지난달 금월지침)이 이번달 전월지침(D)으로 이관됨
            ratio = ws_v.cell(r, 5).value
            ref_j = str(ws_v.cell(r, 10).value or '').strip()

            # 완전히 빈 행 및 숨김/퇴점/고장 행 제외
            if not raw_b and prev_d is None and not type_i and r not in b_merged:
                continue
            norm_b = re.sub(r'\s+', '', raw_b)
            is_formula = (r in formula_c_map) and (norm_b != '펜디')
            is_hidden = (r in hidden_elec_rows)
            if _is_excluded_elec_row(r, raw_b, b_merged.get(r, ''), type_i, ref_j, is_formula, is_hidden=is_hidden):
                continue
            store_state = _unwrap_state_val(elec_store_states.get(norm_b, ''))
            if store_state == 'deleted':
                continue

            mode_ov = _unwrap_mode_val(elec_mode_overrides.get(norm_b, ''))
            if mode_ov == 'manual':
                is_manual = True
            elif mode_ov == 'remote':
                is_manual = False
            else:
                is_manual = ('수검침' in type_i) or (norm_b in ('1층구찌', '1층구찌-비상', '다미아니'))
            sub_meters = _get_multi_meter_info(
                ws_v, ws_v, r, raw_b, formula_c_map.get(r, ''),
                avenuel_remote, all_remote, manual_dict,
                remote_overrides=remote_overrides, xls_items=xls_items,
                avenuel_no=avenuel_no, all_no=all_no,
            )
            is_multi_meter = bool(sub_meters)

            prev_d_disp = _floor_display_int(prev_d) if isinstance(prev_d, (int, float)) else (prev_d or "")

            curr_c = None
            match_source = 'none'
            remote_no = ""
            matched_child_label = None
            linked_panel_resolved = ""
            relinked_flag = False
            if is_multi_meter:
                vals_only = [sm['curr_val'] for sm in sub_meters if isinstance(sm['curr_val'], (int, float))]
                curr_c = sum(vals_only) if vals_only else prev_d_disp
                match_source = 'multi_meter'
                if not is_manual and (avenuel_no or all_no):
                    sub_nos = []
                    for sm in sub_meters:
                        if not sm.get('is_manual'):
                            lk = sm.get('lookup') or sm.get('label') or ''
                            n_val = _lookup_remote_val(lk, _norm_label(lk), avenuel_no, all_no)
                            if isinstance(n_val, int):
                                sub_nos.append(n_val)
                    if sub_nos:
                        remote_no = min(sub_nos)
            elif is_formula:
                raw_formula = formula_c_map.get(r, '').strip()
                m_f = re.match(r'^=\s*D\d+\s*([+-])\s*([0-9]+(?:\.[0-9]+)?)\s*$', raw_formula, re.I)
                if m_f and isinstance(prev_d, (int, float)):
                    delta = float(m_f.group(2)) * (-1 if m_f.group(1) == '-' else 1)
                    curr_c = round_half_up_int(prev_d + delta)
                    is_formula = False
                    match_source = 'formula_eval'
                else:
                    curr_c = prev_d_disp
                    match_source = 'formula'
                if not is_manual and (avenuel_no or all_no) and raw_b:
                    n_val = _lookup_remote_val(raw_b, norm_b, avenuel_no, all_no)
                    if isinstance(n_val, int):
                        remote_no = n_val
            elif is_manual:
                man_ov = manual_overrides.get(norm_b)
                linked_manual_label = ""
                linked_manual_gubun = ""
                manual_remembered = False
                if man_ov:
                    ov_m_val, ov_m_lbl, ov_m_gub = _resolve_manual_override_val(man_ov, manual_items_list)
                    linked_manual_label = ov_m_lbl or (man_ov.get("label", "") if isinstance(man_ov, dict) else "")
                    linked_manual_gubun = ov_m_gub or (man_ov.get("gubun", "") if isinstance(man_ov, dict) else "")
                    manual_remembered = bool(linked_manual_label)
                    if ov_m_val is not None:
                        curr_c = ov_m_val
                        match_source = 'manual_override'
                if curr_c is None and manual_dict and raw_b:
                    curr_c = _lookup_manual_val([raw_b], manual_dict)
                    if curr_c is not None:
                        match_source = 'manual'
            else:
                linked_manual_label = ""
                linked_manual_gubun = ""
                manual_remembered = False
                ov_entry = remote_overrides.get(norm_b)
                if ov_entry and (xls_items or avenuel_remote or all_remote):
                    curr_c, r_no, linked_panel_resolved, relinked_flag = _resolve_remote_override(
                        ov_entry, xls_items, avenuel_remote, all_remote, avenuel_no, all_no
                    )
                    if curr_c is not None:
                        match_source = 'remote_override'
                    if isinstance(r_no, int):
                        remote_no = r_no
                else:
                    if (avenuel_remote or all_remote) and raw_b:
                        curr_c = _lookup_remote_val(raw_b, norm_b, avenuel_remote, all_remote)
                        if curr_c is not None:
                            match_source = 'remote'
                    elif (avenuel_remote or all_remote) and not raw_b and r in b_merged:
                        for ck in _get_merged_child_remote_candidates(b_merged[r]):
                            curr_c = _lookup_remote_val(ck, _norm_label(ck), avenuel_remote, all_remote)
                            if curr_c is not None:
                                match_source = 'remote'
                                matched_child_label = ck
                                break
                    if (avenuel_no or all_no) and raw_b:
                        n_val = _lookup_remote_val(raw_b, norm_b, avenuel_no, all_no)
                        if isinstance(n_val, int):
                            remote_no = n_val
                    elif (avenuel_no or all_no) and not raw_b and r in b_merged:
                        for ck in ([matched_child_label] if matched_child_label else _get_merged_child_remote_candidates(b_merged[r])):
                            n_val = _lookup_remote_val(ck, _norm_label(ck), avenuel_no, all_no)
                            if isinstance(n_val, int):
                                remote_no = n_val
                                break

            # 병합 셀로 인해 B열이 비어있던 서브계량기 행은 상위 매장명(또는 매칭된 -비상명) 표시
            if raw_b:
                display_name = raw_b
                is_sub = False
            elif matched_child_label:
                display_name = matched_child_label
                is_sub = True
            elif r in b_merged:
                suffix = f"NO:{type_i}" if type_i else "서브계량기"
                display_name = f"{b_merged[r]} ({suffix})"
                is_sub = True
            else:
                display_name = f"(계량기 미지정 · {type_i})" if type_i else "(빈 행)"
                is_sub = True

            if curr_c is not None and not is_formula and isinstance(curr_c, (int, float)):
                curr_c = round_half_up_int(curr_c)

            rename_to = ELEC_SAVE_RENAME_MAP.get(norm_b, '')
            prev_usage_f = ws_v.cell(r, 6).value
            avg_3m = _compute_avg_3m(elec_history, current_period, norm_b or _norm_label(display_name), prev_usage_f)
            ov_raw = remote_overrides.get(norm_b)
            linked_panel = linked_panel_resolved or (ov_raw.get("panel", "") if isinstance(ov_raw, dict) else str(ov_raw or ""))

            # 그룹별 기간별 .xls 읽어들이기 시 참고(I열) 숫자를 최신 매칭 NO로 자동 최신화
            latest_type_i = type_i
            if is_multi_meter and sub_meters:
                sep_i = '+' if '+' in type_i else ' '
                old_toks = [t for t in re.split(r'[+\s]+', type_i.strip()) if t]
                new_toks = []
                for idx_sm, sm in enumerate(sub_meters):
                    if sm.get('is_manual'):
                        new_toks.append(old_toks[idx_sm] if idx_sm < len(old_toks) else '수검침')
                    elif isinstance(sm.get('remote_no'), int):
                        new_toks.append(str(sm['remote_no']))
                    elif idx_sm < len(old_toks):
                        new_toks.append(old_toks[idx_sm])
                    else:
                        new_toks.append(sm.get('col_letter', ''))
                if any(isinstance(sm.get('remote_no'), int) for sm in sub_meters):
                    latest_type_i = sep_i.join(new_toks)
            elif not is_manual and isinstance(remote_no, int):
                m_suffix = re.match(r'^\s*\d+\s*([가-힣A-Za-z].*)$', type_i)
                latest_type_i = f"{remote_no}{m_suffix.group(1).strip()}" if m_suffix else str(remote_no)

            elec_list.append({
                "row": r,
                "remote_no": remote_no,
                "floor": last_floor,
                "name": display_name,
                "raw_b": raw_b,
                "rename_to": rename_to,
                "is_sub": is_sub,
                "prev_d": prev_d_disp,
                "curr_c": curr_c if isinstance(curr_c, (int, float)) else "",
                "ratio": ratio if ratio is not None else "",
                "avg_3m": avg_3m,
                "linked_panel": linked_panel,
                "remote_remembered": bool(ov_raw),
                "linked_manual_label": locals().get("linked_manual_label", ""),
                "linked_manual_gubun": locals().get("linked_manual_gubun", ""),
                "manual_remembered": bool(locals().get("manual_remembered", False)),
                "relinked": relinked_flag,
                "user_hidden": (store_state == 'hidden'),
                "mode_override": mode_ov or None,
                "is_manual": is_manual,
                "is_formula": is_formula,
                "is_multi_meter": is_multi_meter,
                "sub_meters": sub_meters or [],
                "match_source": match_source,
                "type_i": latest_type_i,
                "ref_j": ref_j,
                "merge_group_name": "",
                "merge_group_size": -1,
                "merge_group_panels": "",
            })

        # MCP-A6-쇼케이스 ~ PECK순환펌프(7행) 그룹 합치기 (더 페어링)
        tp_start_idx = next((i for i, x in enumerate(elec_list) if _norm_label(x['raw_b']) == 'MCP-A6-쇼케이스'), None)
        tp_end_idx = next((i for i, x in enumerate(elec_list) if _norm_label(x['raw_b']) == 'PECK순환펌프'), None)
        if tp_end_idx is None:
            tp_end_idx = next((i for i, x in enumerate(elec_list) if _norm_label(x['raw_b']) == 'MPN-4'), None)
        if tp_start_idx is not None and tp_end_idx is not None and tp_end_idx >= tp_start_idx:
            panels_txt = ", ".join(elec_list[i]['raw_b'] for i in range(tp_start_idx, tp_end_idx + 1))
            elec_list[tp_start_idx]['merge_group_name'] = '더 페어링'
            elec_list[tp_start_idx]['merge_group_size'] = tp_end_idx - tp_start_idx + 1
            elec_list[tp_start_idx]['merge_group_panels'] = panels_txt
            for i in range(tp_start_idx + 1, tp_end_idx + 1):
                elec_list[i]['merge_group_name'] = '더 페어링'
                elec_list[i]['merge_group_size'] = 0

    # 2. 백 검침@ (H, I, J가 이번달 전월 냉/온/환이 됨)
    baek_list = []
    if '백 검침@' in wb_vals.sheetnames:
        ws_b = wb_vals['백 검침@']
        last_b_floor = ''
        for r in range(5, 61):
            fl = ws_b.cell(r, 6).value
            if fl is not None and str(fl).strip():
                last_b_floor = str(fl).strip()
            name = ws_b.cell(r, 7).value or ws_b.cell(r, 2).value
            if not name:
                continue
            name_str = str(name).strip()
            norm_name = re.sub(r'\s+', '', name_str)
            is_gray_baek = norm_name in BAEK_GRAY_NORMS
            baek_list.append({
                "row": r,
                "floor": last_b_floor,
                "name": name_str,
                "is_gray": is_gray_baek,
                "prev_c": 0 if is_gray_baek else (ws_b.cell(r, 8).value if ws_b.cell(r, 8).value is not None else 0),
                "prev_d": 0 if is_gray_baek else (ws_b.cell(r, 9).value if ws_b.cell(r, 9).value is not None else 0),
                "prev_e": 0 if is_gray_baek else (ws_b.cell(r, 10).value if ws_b.cell(r, 10).value is not None else 0),
                "prev_o": ws_b.cell(r, 15).value if ws_b.cell(r, 15).value is not None else 0,
            })

    # 3. 임대업소가스사용량@ (브이오슈드레, 크리스탈 제이드, 르지우, M스테이크 제외)
    fnb_list = []
    if '임대업소가스사용량@' in wb_vals.sheetnames:
        ws_fnb = wb_vals['임대업소가스사용량@']
        for r in range(5, 72):
            idx_val = ws_fnb.cell(r, 2).value
            name_val = ws_fnb.cell(r, 3).value
            label_norm = re.sub(r'\s+', '', str(ws_fnb.cell(r, 4).value or ''))
            if idx_val is not None and name_val and ('사용량' in label_norm or '사용금액' in label_norm):
                # 목탄장-티엠지처럼 매장명이 '사용금액' 행(31행)에 적힌 경우 사용량 행은 r-1(30행)
                usage_row = (r - 1) if '사용금액' in label_norm else r
                name_str = str(name_val).strip()
                norm_fnb = re.sub(r'\s+', '', name_str)
                if any(ex in norm_fnb for ex in FNB_EXCLUDED_NORMS):
                    continue
                fnb_list.append({
                    "row": usage_row,
                    "amount_row": usage_row + 1,
                    "idx": idx_val,
                    "name": name_str,
                })

    wb_vals.close()
    wb_form.close()
    return {
        "status": "success",
        "elec": elec_list,
        "baek": baek_list,
        "fnb": fnb_list,
    }


def process_automation(config):
    """
    config:
      - sugwang_prev_path: 지난달 01 수광비 분석 파일 (필수)
      - mgmt_curr_path: 이번달 부서수신 임대업체관리비산정자료 파일 (필수)
      - elec_bill_path: 01 전기 전력요금 파일
      - energy_report_path: 02 에너지 현황보고 파일
      - water_op_path: 04 수도광열비 운영사 파일
      - water_daily_path: 2026년 고가수조실 및 직원식당 일일 물 사용량 파일
      - remote_meter_path: 그룹별 기간별 원격검침 .xls 파일
      - manual_meter_path: 26년 월말 전력량계 수검침.xlsx 파일
      - target_year: int (예: 2026)
      - target_month: int (예: 9) - 청구월 (사용월은 target_month-1 또는 12)
      - user_inputs:
          - sangsu_won: int/float
          - hasu_won: int/float
          - water_fund_won: int/float
          - elec_kwh: float (에비뉴엘 전기 사용량)
          - sangsu_photo_path: str or None
          - jiha_photo_path: str or None
          - ebi_capture_path: str or None
          - elec_meter_inputs: list of dict [ { row: int, c_val: float }, ... ]
          - baek_meter_inputs: list of dict [ { row: int, h: val, i: val, j: val }, ... ]
          - fnb_gas_inputs: list of dict [ { row: int, usage: val, amount: val }, ... ]
      - output_dir: str
    """
    if not _has_file(config.get('sugwang_prev_path')):
        raise ValueError("필수 파일 '01 수광비 분석(지난달 파일)'이 업로드되지 않았습니다.")
    if not _has_file(config.get('mgmt_curr_path')):
        raise ValueError("필수 파일 '임대업체관리비산정자료'가 업로드되지 않았습니다.")

    target_year = int(config['target_year'])
    target_month = int(config['target_month'])
    use_month = target_month - 1 if target_month > 1 else 12
    use_year = target_year if target_month > 1 else target_year - 1

    base_dir = os.path.dirname(os.path.abspath(__file__))
    output_dir = config.get('output_dir') or os.path.join(base_dir, 'output')
    os.makedirs(output_dir, exist_ok=True)

    custom_names = config.get('custom_output_names') or {}

    def _clean_out_name(raw_name, ext, default_name):
        s = os.path.basename(str(raw_name or '').strip())
        s = re.sub(r'[\\/:*?"<>|\x00-\x1f]', '_', s).strip()
        if not s:
            return default_name
        if not s.lower().endswith(ext.lower()):
            s = s + ext
        return s

    out_sugwang_name = _clean_out_name(
        custom_names.get('sugwang'),
        '.xlsx',
        f"01 수광비 분석({target_year}년{target_month:02d}월 청구) - 완.xlsx",
    )
    out_mgmt_name = _clean_out_name(
        custom_names.get('mgmt'),
        '.xlsx',
        f"{target_year}.{target_month:02d}월 요청_임대업체관리비산정자료({use_year}년 {use_month:02d}월 사용분)_완.xlsx",
    )
    out_sugwang_path = os.path.join(output_dir, out_sugwang_name)
    out_mgmt_path = os.path.join(output_dir, out_mgmt_name)
    out_elec_path = None
    pre_elec_out_path = os.path.join(
        output_dir,
        _clean_out_name(custom_names.get('elec'), '.xlsx', f"몰 수도광열비_전기({str(use_year)[-2:]}년 {use_month:02d}월분)_완.xlsx")
    ) if _has_file(config.get('elec_bill_path')) else None
    pre_html_paths = [
        os.path.join(output_dir, f"전기검침기록_전체화면({use_year}.{use_month:02d}월).html"),
        os.path.join(output_dir, f"백검침_전체화면({use_year}.{use_month:02d}월).html"),
        os.path.join(output_dir, f"F&B가스_전체화면({use_year}.{use_month:02d}월).html"),
    ]
    backup_dir, backup_count = _backup_existing_outputs(
        output_dir,
        [out_sugwang_path, out_mgmt_path, pre_elec_out_path] + pre_html_paths
    )

    shutil.copy2(config['sugwang_prev_path'], out_sugwang_path)
    shutil.copy2(config['mgmt_curr_path'], out_mgmt_path)

    warnings = []
    u_in = config.get('user_inputs') or {}
    if _has_file(config.get('energy_report_path')):
        warnings.append("'에너지 현황보고' 파일은 현재 자동 입력에 사용되지 않습니다. 에비뉴엘 계 캡처 이미지와 사용량(kWh)을 화면에 직접 넣어 주세요.")

    # 1. 수도광열비 운영사 파싱 (원본 수정 금지, 읽기 전용)
    wb_wop = None
    ws_wop_water = None
    ws_wop_gas = None
    ws_wop_heat = None
    if _has_file(config.get('water_op_path')):
        wb_wop = openpyxl.load_workbook(config['water_op_path'], data_only=True)
        ws_wop_water = wb_wop['수도'] if '수도' in wb_wop.sheetnames else None
        ws_wop_gas = wb_wop['가스'] if '가스' in wb_wop.sheetnames else None
        ws_wop_heat = wb_wop['열'] if '열' in wb_wop.sheetnames else None
    else:
        warnings.append("수도광열비 운영사 파일이 없어 수도/가스/열 단가 자동 추출을 건너뛰었습니다.")

    # 2. 전기 전력요금 15.2 세부내역 파싱 (공급가/전력기금만 추출, 전기 사용량은 사용자 입력값 사용)
    elec_gonggeup = 0
    elec_kigeum = 0
    if _has_file(config.get('elec_bill_path')):
        elec_info = extract_elec_bill_info(config['elec_bill_path'])
        elec_gonggeup = elec_info['elec_gonggeup']
        elec_kigeum = elec_info['elec_kigeum']
        if not elec_info.get('valid_elec_bill'):
            warnings.append("업로드된 전력요금 파일의 '15.2 세부내역' 시트 구성을 다시 확인해 주세요.")
        if not elec_gonggeup and not elec_kigeum:
            warnings.append("전력요금 파일에서 '15.2 세부내역' 공급가/전력기금을 찾지 못했습니다.")
    else:
        warnings.append("전기 전력요금 파일이 없어 공급가/전력기금 자동 추출을 건너뛰었습니다.")

    # 3. 일일 물 사용량 (MRV E21용: 직원식당 시수 합계 + 직원식당 온수 합계)
    mrv_e21_val = None
    if _has_file(config.get('water_daily_path')):
        wb_wdaily = openpyxl.load_workbook(config['water_daily_path'], data_only=True)
        month_tab_name = f"{use_year}.{use_month:02d}월"
        if month_tab_name not in wb_wdaily.sheetnames:
            for s in wb_wdaily.sheetnames:
                if f"{use_month:02d}월" in s or f"{use_month}월" in s:
                    month_tab_name = s
                    break
        if month_tab_name in wb_wdaily.sheetnames:
            ws_wd = wb_wdaily[month_tab_name]
            # '합계' 행은 달의 일수에 따라 바뀐다(30일 달 38행, 31일 달 39행, 2월 36행).
            # 예전에는 38행으로 고정되어 31일 달에는 마지막 날 하루 사용량이 들어가는 오류가 있었다.
            total_row = _find_label_row(ws_wd, '합계', col=1, min_row=30, max_row=45)
            if total_row is None:
                warnings.append(f"일일 물 사용량 '{month_tab_name}' 탭 A열에서 '합계' 행을 찾지 못해 MRV E21 입력을 건너뛰었습니다.")
            else:
                hdr_sisu = str(ws_wd.cell(4, 42).value or '')   # AP4: 직원식당 시수(ton)
                hdr_onsu = str(ws_wd.cell(4, 49).value or '')   # AW4: 직원식당 온수(ton)
                if '시수' not in hdr_sisu or '온수' not in hdr_onsu:
                    warnings.append(f"일일 물 사용량 '{month_tab_name}' 탭의 직원식당 시수/온수 열 제목(AP4, AW4)이 예상과 다릅니다. MRV E21 값을 확인해 주세요.")
                sisu_sum = ws_wd.cell(total_row, 46).value or 0   # AT: 2026년 시수 사용량 합계
                onsu_sum = ws_wd.cell(total_row, 53).value or 0   # BA: 2026년 온수 사용량 합계
                mrv_e21_val = sisu_sum + onsu_sum
        else:
            warnings.append(f"일일 물 사용량 파일에서 '{use_month}월' 탭을 찾지 못했습니다.")
        wb_wdaily.close()
    else:
        warnings.append("일일 물 사용량 파일이 없어 MRV E21(직원식당 물 사용량) 입력을 건너뛰었습니다.")

    # 4. [파일 1] 01 수광비 분석 작업
    wb_su_vals = openpyxl.load_workbook(out_sugwang_path, data_only=True)
    ws_su_water_vals = wb_su_vals['수도요금'] if '수도요금' in wb_su_vals.sheetnames else None
    wb_su = openpyxl.load_workbook(out_sugwang_path, data_only=False)

    # 4-1. 수도요금 탭 값 복사 (운영사 [수도] 시트 숨김 열/행 절대 제외 + 구분 텍스트 매칭)
    ws_su_water = wb_su['수도요금']
    if ws_wop_water is not None:
        _copy_wop_water_to_sugwang(ws_wop_water, ws_su_water)

    # 사용자 직접 입력 고지서 금액
    sangsu_bill = u_in.get('sangsu_won') or 0
    hasu_bill = u_in.get('hasu_won') or 0
    water_fund_bill = u_in.get('water_fund_won') or 0
    if sangsu_bill or hasu_bill or water_fund_bill:
        ws_su_water['O20'] = sangsu_bill
        ws_su_water['O21'] = hasu_bill
        ws_su_water['O22'] = water_fund_bill

    # 4-2. 도시가스요금-연료전지 전기생산량 탭 값 복사 ([가스] + 하단 [열])
    ws_su_gas = wb_su['도시가스요금-연료전지 전기생산량']
    fuel_usage = 0
    fuel_won = 0
    if ws_wop_gas is not None:
        fuel_usage, fuel_won = _copy_wop_gas_or_heat_to_sugwang(ws_wop_gas, ws_su_gas, is_heat=False)
    if ws_wop_heat is not None:
        _copy_wop_gas_or_heat_to_sugwang(ws_wop_heat, ws_su_gas, is_heat=True)

    if wb_wop is not None:
        wb_wop.close()

    # 4-3. MRV 탭 값 갱신 (날짜는 청구월 target_year/target_month 기준)
    ws_mrv = wb_su['MRV']
    ws_mrv['E3'] = target_year
    ws_mrv['G3'] = target_month
    ws_mrv['E5'] = f"{target_year}-{target_month:02d}-01"
    last_day = calendar.monthrange(target_year, target_month)[1]
    ws_mrv['G5'] = f"{target_year}-{target_month:02d}-{last_day:02d}"

    if mrv_e21_val is not None:
        ws_mrv['E21'] = mrv_e21_val
    elec_kwh_val = u_in.get('elec_kwh') or 0
    if elec_kwh_val:
        ws_mrv['J10'] = elec_kwh_val
    if elec_gonggeup or elec_kigeum:
        ws_mrv['P10'] = elec_gonggeup
        ws_mrv['P13'] = elec_kigeum

    # 수도요금 사진 삽입 (기존 상수도·지하수 고지서 이미지는 첨부 여부와 무관하게 무조건 삭제 후 TwoCellAnchor로 셀 100% 채움)
    try:
        from openpyxl.drawing.spreadsheet_drawing import TwoCellAnchor, AnchorMarker
        _remove_images_in_area(ws_su_water, 5, 13, 13, 17)    # N~Q열, 5~13행 (상수도 고지서 영역)
        _remove_images_in_area(ws_su_water, 5, 13, 18, 23)    # R~W열, 5~13행 (지하수 고지서 영역)
        if _has_file(u_in.get('sangsu_photo_path')):
            img1 = XLImage(u_in['sangsu_photo_path'])
            # N7:Q12 병합 영역 전체에 꽉 채움 (0-indexed: col 13..17, row 6..12)
            img1.anchor = TwoCellAnchor(
                _from=AnchorMarker(col=13, colOff=0, row=6, rowOff=0),
                to=AnchorMarker(col=17, colOff=0, row=12, rowOff=0),
            )
            ws_su_water.add_image(img1)
        if _has_file(u_in.get('jiha_photo_path')):
            img2 = XLImage(u_in['jiha_photo_path'])
            # S7:U12 병합 영역 전체에 꽉 채움 (0-indexed: col 18..21, row 6..12)
            img2.anchor = TwoCellAnchor(
                _from=AnchorMarker(col=18, colOff=0, row=6, rowOff=0),
                to=AnchorMarker(col=21, colOff=0, row=12, rowOff=0),
            )
            ws_su_water.add_image(img2)
    except Exception as e:
        warnings.append(f"수도요금 사진 삽입 경고: {e}")

    wb_su.save(out_sugwang_path)

    # 4-4. [파일 3] 몰 수도광열비_전기 (15.2 세부내역!K21 에비 사용량 + K22 아래 캡처 이미지)
    if _has_file(config.get('elec_bill_path')):
        orig_elec_name = os.path.basename(config['elec_bill_path'])
        stem, ext = os.path.splitext(orig_elec_name)
        if not stem.endswith('_완'):
            default_elec_name = f"몰 수도광열비_전기({str(use_year)[-2:]}년 {use_month:02d}월분)_완.xlsx"
        else:
            default_elec_name = orig_elec_name
        out_elec_name = _clean_out_name(custom_names.get('elec'), '.xlsx', default_elec_name)
        out_elec_path = os.path.join(output_dir, out_elec_name)
        shutil.copy2(config['elec_bill_path'], out_elec_path)
        try:
            wb_elec_out = openpyxl.load_workbook(out_elec_path, data_only=False)
            if '15.2 세부내역' in wb_elec_out.sheetnames:
                ws_152_out = wb_elec_out['15.2 세부내역']
                if elec_kwh_val:
                    ws_152_out['K21'] = elec_kwh_val
                if _has_file(u_in.get('ebi_capture_path')):
                    # 기존 에비뉴엘 하단(K22 아래) 이미지 제거 후 OneCellAnchor로 셀 크기 변경 없이 삽입
                    _remove_images_in_area(ws_152_out, 22, 80, 9, 20)    # I~T열, 22행 아래만
                    img_ebi = XLImage(u_in['ebi_capture_path'])
                    img_ebi.width = 620
                    img_ebi.height = 280
                    ws_152_out.add_image(img_ebi, 'K23')
            wb_elec_out.save(out_elec_path)
        except Exception as e:
            warnings.append(f"전력요금(15.2 세부내역) 출력 파일 생성 경고: {e}")

    # 5. [파일 2] 임대업체관리비산정자료 작업
    # 기존 수식 셀의 계산 결과를 값으로만 안전하게 이관하기 위해 data_only=True 사본도 함께 로드
    wb_mgmt_vals = openpyxl.load_workbook(out_mgmt_path, data_only=True)
    ws_elec_vals = wb_mgmt_vals['전기검침기록-전기팀 입력@'] if '전기검침기록-전기팀 입력@' in wb_mgmt_vals.sheetnames else None
    ws_baek_vals = wb_mgmt_vals['백 검침@'] if '백 검침@' in wb_mgmt_vals.sheetnames else None

    wb_mgmt = openpyxl.load_workbook(out_mgmt_path, data_only=False)

    # 5-0 (1순위). 백 검침@ 탭: 상단 사용기간 월(E1/F1/L2)·부과월(B2)·B3/G3 갱신 + O5:O60 값만 P5:P60으로 이관 + H,I,J -> C,D,E 이관
    ws_baek = wb_mgmt['백 검침@']
    prev_use_month = use_month - 1 if use_month > 1 else 12
    prev_use_year = use_year if use_month > 1 else use_year - 1
    use_last_day = calendar.monthrange(use_year, use_month)[1]
    ws_baek['E1'] = f"{use_year}년"
    ws_baek['F1'] = f"{use_month}월"
    ws_baek['B2'] = f"※ '{str(target_year)[-2:]}.{target_month:02d}월에 부과"
    ws_baek['L2'] = f"{use_year}.{use_month:02d}.01 ~ {use_year}.{use_month:02d}.{use_last_day:02d}"
    ws_baek['B3'] = f"{prev_use_year}년 {prev_use_month:02d}월"
    ws_baek['G3'] = f"{use_year}년 {use_month:02d}월"

    for r in range(5, 61):
        o_val = ws_baek_vals.cell(r, 15).value if ws_baek_vals is not None else ws_baek.cell(r, 15).value
        if isinstance(o_val, str) and o_val.startswith('='):
            o_val = None
        _safe_set_cell(ws_baek, r, 16, o_val)  # P = O의 순수 값만 기록

        b_name_val = ws_baek.cell(r, 7).value or ws_baek.cell(r, 2).value
        b_norm = re.sub(r'\s+', '', str(b_name_val or ''))
        if b_norm in BAEK_GRAY_NORMS:
            # 회색 음영 매장은 전월(C, D, E)과 금월(H, I, J) 모두 0으로 설정
            _safe_set_cell(ws_baek, r, 3, 0)
            _safe_set_cell(ws_baek, r, 4, 0)
            _safe_set_cell(ws_baek, r, 5, 0)
            _safe_set_cell(ws_baek, r, 8, 0)
            _safe_set_cell(ws_baek, r, 9, 0)
            _safe_set_cell(ws_baek, r, 10, 0)
        else:
            h_val = ws_baek_vals.cell(r, 8).value if ws_baek_vals is not None else ws_baek.cell(r, 8).value
            i_val = ws_baek_vals.cell(r, 9).value if ws_baek_vals is not None else ws_baek.cell(r, 9).value
            j_val = ws_baek_vals.cell(r, 10).value if ws_baek_vals is not None else ws_baek.cell(r, 10).value
            _safe_set_cell(ws_baek, r, 3, h_val)    # H -> C
            _safe_set_cell(ws_baek, r, 4, i_val)    # I -> D
            _safe_set_cell(ws_baek, r, 5, j_val)    # J -> E

    baek_inputs = u_in.get('baek_meter_inputs', [])
    for b_item in baek_inputs:
        r = b_item['row']
        if 5 <= r <= 60:
            if b_item.get('prev_c') is not None: _safe_set_cell(ws_baek, r, 3, b_item['prev_c'])
            if b_item.get('prev_d') is not None: _safe_set_cell(ws_baek, r, 4, b_item['prev_d'])
            if b_item.get('prev_e') is not None: _safe_set_cell(ws_baek, r, 5, b_item['prev_e'])
            if 'h' in b_item: _safe_set_cell(ws_baek, r, 8, b_item['h'])
            if 'i' in b_item: _safe_set_cell(ws_baek, r, 9, b_item['i'])
            if 'j' in b_item: _safe_set_cell(ws_baek, r, 10, b_item['j'])

    # 5-1. 전기검침기록-전기팀 입력@ 탭
    ws_elec_rec = wb_mgmt['전기검침기록-전기팀 입력@']
    ws_elec_rec['A1'] = f"{use_year}년"
    ws_elec_rec['B1'] = use_month

    avenuel_remote, all_remote, avenuel_no, all_no = ({}, {}, {}, {})
    xls_items = []
    if _has_file(config.get('remote_meter_path')):
        avenuel_remote, all_remote, avenuel_no, all_no = parse_remote_meter_xls_full(config['remote_meter_path'])
        xls_items = parse_remote_meter_xls_list(config['remote_meter_path'])
    else:
        warnings.append("원격검침(.xls) 파일이 없어 원격 검침값 자동 입력을 건너뛰었습니다.")

    manual_dict = _load_manual_meter_dict(config.get('manual_meter_path'), use_month)
    remote_overrides = load_remote_mapping_overrides()
    manual_overrides = load_manual_mapping_overrides()
    manual_items_list = parse_manual_meter_xlsx_list(config.get('manual_meter_path'), use_month) if _has_file(config.get('manual_meter_path')) else []
    elec_store_states = load_elec_store_states()
    elec_mode_overrides = load_elec_mode_overrides()
    usage_history_curr = {}
    if not _has_file(config.get('manual_meter_path')):
        warnings.append("월말 전력량계 수검침 파일이 없어 수검침 매장 자동 매칭을 건너뛰었습니다.")

    # 사용자 수기 수정값 딕셔너리 구성 (row -> c_val, row -> d_val, row -> i_val, row -> {col_letter: val})
    elec_user_overrides = {}
    elec_prev_overrides = {}
    elec_i_overrides = {}
    elec_sub_overrides = {}
    for e_item in u_in.get('elec_meter_inputs', []):
        r_num = e_item.get('row')
        if not r_num:
            continue
        r_int = int(r_num)
        c_val = e_item.get('c_val')
        if c_val is not None and c_val != "":
            try:
                elec_user_overrides[r_int] = float(c_val)
            except Exception:
                pass
        d_val = e_item.get('d_val')
        if d_val is not None and d_val != "":
            try:
                dv = float(d_val)
                elec_prev_overrides[r_int] = int(dv) if dv.is_integer() else dv
            except Exception:
                pass
        i_val = e_item.get('i_val')
        if i_val is not None and str(i_val).strip() != "":
            elec_i_overrides[r_int] = str(i_val).strip()
        sub_vals = e_item.get('sub_vals')
        if isinstance(sub_vals, dict) and sub_vals:
            elec_sub_overrides[r_int] = sub_vals

    formula_kept_rows = []
    b_merged_rec = _build_merged_col_map(ws_elec_rec, 2)
    i_merged_rec = _build_merged_col_map(ws_elec_rec, 9)
    hidden_rec_rows = {int(r_idx) for r_idx, dim in ws_elec_rec.row_dimensions.items() if getattr(dim, 'hidden', False)}
    tp_start_r = None
    tp_end_r = None
    # 5행 ~ 합계 이전(최대 175행)까지 스캔
    max_elec_scan = min(ws_elec_rec.max_row, 180)
    for r in range(5, max_elec_scan + 1):
        f_val = str(ws_elec_rec.cell(r, 6).value or '')
        if '합계' in f_val or f_val.upper().startswith('=SUM('):
            break
        raw_c_val = ws_elec_rec.cell(r, 3).value
        cached_c_val = ws_elec_vals.cell(r, 3).value if ws_elec_vals is not None else raw_c_val
        is_c_formula = isinstance(raw_c_val, str) and raw_c_val.startswith('=')

        store_b = str(ws_elec_rec.cell(r, 2).value or '').strip()
        type_i = str(ws_elec_rec.cell(r, 9).value or i_merged_rec.get(r, '') or '').strip()
        norm_b = re.sub(r'\s+', '', store_b)
        ref_j = str(ws_elec_rec.cell(r, 10).value or '').strip()

        if norm_b == 'MCP-A6-쇼케이스':
            tp_start_r = r
        if tp_start_r is not None and norm_b in ('PECK순환펌프', 'MPN-4'):
            tp_end_r = r

        is_excluded = _is_excluded_elec_row(
            r, store_b, b_merged_rec.get(r, ''), type_i, ref_j, is_c_formula, is_hidden=(r in hidden_rec_rows)
        ) or (_unwrap_state_val(elec_store_states.get(norm_b)) in ('deleted', 'hidden'))

        # C열 -> D열 이관 (사용자가 웹 화면에서 전월지침 D를 직접 수정한 경우 수정값 우선)
        if not is_excluded and r in elec_prev_overrides:
            _safe_set_cell(ws_elec_rec, r, 4, elec_prev_overrides[r])
        else:
            move_val = cached_c_val if (is_c_formula and cached_c_val is not None) else (None if is_c_formula else raw_c_val)
            if move_val is not None:
                _safe_set_cell(ws_elec_rec, r, 4, move_val)

        # 다중 계량기 행 (발렌티노1층+실외기, 루이비통맨즈, 디올남성 등)
        sub_meters = _get_multi_meter_info(
            ws_elec_rec, ws_elec_vals, r, store_b, raw_c_val,
            avenuel_remote, all_remote, manual_dict,
            remote_overrides=remote_overrides, xls_items=xls_items,
            avenuel_no=avenuel_no, all_no=all_no,
        )

        mode_ov = elec_mode_overrides.get(norm_b, '')
        eff_is_manual = (mode_ov == 'manual') if mode_ov in ('manual', 'remote') else (('수검침' in type_i) or (norm_b in ('1층구찌', '1층구찌-비상', '다미아니')))

        # 사용자가 I열(원격 계량기 번호)을 직접 수정한 경우 반영, 미수정 시 최신 .xls NO 자동 반영
        if not is_excluded and r in elec_i_overrides:
            iv_str = elec_i_overrides[r]
            _safe_set_cell(ws_elec_rec, r, 9, int(iv_str) if iv_str.isdigit() else iv_str)
        elif not is_excluded and (avenuel_no or all_no) and not eff_is_manual:
            if sub_meters and any(isinstance(sm.get('remote_no'), int) for sm in sub_meters):
                sep_i = '+' if '+' in type_i else ' '
                old_toks = [t for t in re.split(r'[+\s]+', type_i.strip()) if t]
                new_toks = []
                for idx_sm, sm in enumerate(sub_meters):
                    if sm.get('is_manual'):
                        new_toks.append(old_toks[idx_sm] if idx_sm < len(old_toks) else '수검침')
                    elif isinstance(sm.get('remote_no'), int):
                        new_toks.append(str(sm['remote_no']))
                    elif idx_sm < len(old_toks):
                        new_toks.append(old_toks[idx_sm])
                _safe_set_cell(ws_elec_rec, r, 9, sep_i.join(new_toks))
            else:
                ov_entry_i = remote_overrides.get(norm_b)
                matched_no_i = None
                if ov_entry_i and (xls_items or avenuel_no or all_no):
                    _, r_no_i, _, _ = _resolve_remote_override(ov_entry_i, xls_items, avenuel_remote, all_remote, avenuel_no, all_no)
                    if isinstance(r_no_i, int):
                        matched_no_i = r_no_i
                elif store_b:
                    n_val_i = _lookup_remote_val(store_b, norm_b, avenuel_no, all_no)
                    if isinstance(n_val_i, int):
                        matched_no_i = n_val_i
                if isinstance(matched_no_i, int):
                    m_suf = re.match(r'^\s*\d+\s*([가-힣A-Za-z].*)$', type_i)
                    _safe_set_cell(ws_elec_rec, r, 9, f"{matched_no_i}{m_suf.group(1).strip()}" if m_suf else matched_no_i)
        if sub_meters:
            sub_ovr = elec_sub_overrides.get(r, {})
            for sm in sub_meters:
                c_let = sm['col_letter']
                val_to_write = None
                if c_let in sub_ovr and sub_ovr[c_let] not in (None, ''):
                    try:
                        val_to_write = round_half_up_int(float(sub_ovr[c_let]))
                    except Exception:
                        val_to_write = None
                elif sm['curr_val'] not in (None, ''):
                    val_to_write = round_half_up_int(sm['curr_val'])
                if val_to_write is not None:
                    _safe_set_cell(ws_elec_rec, r, sm['col'], val_to_write)
            store_label = store_b or f"{r}행"
            formula_kept_rows.append(f"{r}행({store_label}-다중계량기)")
            continue

        # 숨김/퇴점/고장/빈 행은 덮어쓰기 제외
        if is_excluded:
            continue

        # C열이 기타 수식인 행(예: 피아제 등)은 덮어쓰지 않고 알림만 기록 (단, 펜디는 C열 수검침 덮어쓰기)
        if is_c_formula and norm_b != '펜디':
            store_label = store_b or f"{r}행"
            formula_kept_rows.append(f"{r}행({store_label})")
            continue

        # 1순위: 사용자가 웹 화면에서 직접 확인/수정한 값이 있는 경우 (소숫점 첫째 자리 반올림)
        if r in elec_user_overrides:
            _safe_set_cell(ws_elec_rec, r, 3, round_half_up_int(elec_user_overrides[r]))
        else:
            new_c_val = None
            if eff_is_manual:
                man_ov_p = manual_overrides.get(norm_b)
                if man_ov_p and manual_items_list:
                    new_c_val, _, _ = _resolve_manual_override_val(man_ov_p, manual_items_list)
                if new_c_val is None and store_b:
                    new_c_val = _lookup_manual_val([store_b], manual_dict)
            else:
                ov_entry = remote_overrides.get(norm_b)
                if ov_entry and (xls_items or avenuel_remote or all_remote):
                    new_c_val, _, _, _ = _resolve_remote_override(
                        ov_entry, xls_items, avenuel_remote, all_remote, avenuel_no, all_no
                    )
                elif (avenuel_remote or all_remote) and store_b:
                    new_c_val = _lookup_remote_val(store_b, norm_b, avenuel_remote, all_remote)
                elif (avenuel_remote or all_remote) and not store_b and r in b_merged_rec:
                    for ck in _get_merged_child_remote_candidates(b_merged_rec[r]):
                        new_c_val = _lookup_remote_val(ck, _norm_label(ck), avenuel_remote, all_remote)
                        if new_c_val is not None:
                            break

            if new_c_val is not None:
                _safe_set_cell(ws_elec_rec, r, 3, round_half_up_int(new_c_val))

        # 당월 사용량 히스토리 수집 (3개월 평균 계산용)
        try:
            c_final = ws_elec_rec.cell(r, 3).value
            d_final = ws_elec_rec.cell(r, 4).value
            e_ratio = ws_elec_rec.cell(r, 5).value
            if isinstance(c_final, (int, float)) and isinstance(d_final, (int, float)):
                mult = float(e_ratio) if isinstance(e_ratio, (int, float)) and float(e_ratio) > 0 else 1.0
                u_calc = (float(c_final) - float(d_final)) * mult
                if u_calc >= 0 and norm_b:
                    usage_history_curr[norm_b] = round(u_calc, 1)
        except Exception:
            pass

        # 저장 시 매장명 일괄 변경 (브리오슈도레주방, 포멜라토, 던힐, 벨그라비아, 11-55, 스페이스눌, 쌩메죵 등)
        if norm_b in ELEC_SAVE_RENAME_MAP:
            _safe_set_cell(ws_elec_rec, r, 2, ELEC_SAVE_RENAME_MAP[norm_b])

    # MCP-A6-쇼케이스 ~ PECK순환펌프: 엑셀 B열 병합 및 '더 페어링'으로 변경 저장
    save_elec_usage_history(f"{target_year:04d}-{target_month:02d}", usage_history_curr)
    if tp_start_r is not None and tp_end_r is not None and tp_end_r > tp_start_r:
        ws_elec_rec.merge_cells(start_row=tp_start_r, start_column=2, end_row=tp_end_r, end_column=2)
        _safe_set_cell(ws_elec_rec, tp_start_r, 2, '더 페어링')

    if formula_kept_rows:
        warnings.append("전기검침 C열 수식 유지(자동 덮어쓰기 제외): " + ", ".join(formula_kept_rows[:10]))

    wb_mgmt_vals.close()

    # 5-3. 임대업소가스사용량@ 탭 열 확장 복사(수식 열 이동 + 전월 수치 잔존 방지) 및 입력
    ws_fnb = wb_mgmt['임대업소가스사용량@']
    last_col = 146  # default EP
    for c in range(140, 200):
        if ws_fnb.cell(4, c).value is not None:
            last_col = c

    new_col = last_col + 1
    ws_fnb.column_dimensions[get_column_letter(new_col)].width = 20

    # 제외 4개 매장 행 집합 수집 (값 건드리지 않음)
    excluded_gas_rows = set()
    active_gas_usage_rows = set()
    for r in range(5, 54):
        idx_v = ws_fnb.cell(r, 2).value
        name_v = ws_fnb.cell(r, 3).value
        lbl_norm = re.sub(r'\s+', '', str(ws_fnb.cell(r, 4).value or ''))
        if idx_v is not None and name_v and ('사용량' in lbl_norm or '사용금액' in lbl_norm):
            u_r = (r - 1) if '사용금액' in lbl_norm else r
            n_norm = _norm_label(name_v)
            if any(ex in n_norm for ex in FNB_EXCLUDED_NORMS):
                excluded_gas_rows.update([u_r, u_r + 1, u_r + 2])
            else:
                active_gas_usage_rows.add(u_r)

    for r in range(1, 72):
        src_cell = ws_fnb.cell(r, last_col)
        dst_cell = ws_fnb.cell(r, new_col)
        val = src_cell.value
        if isinstance(val, str) and val.startswith('='):
            # 6/7행 직원식당 특수 처리 외 일반 수식(누계, 합계, 상단 날짜 참조 등)은 열 문자 시프트
            dst_cell.value = _shift_formula_cols(val, min_col_idx=max(140, last_col - 2), delta=1)
        elif r in excluded_gas_rows:
            dst_cell.value = val
        elif r in active_gas_usage_rows or (r - 1) in active_gas_usage_rows:
            # 비제외 매장의 사용량/금액 칸은 전월 값이 남지 않도록 0으로 초기화 후 사용자 입력값 반영
            dst_cell.value = 0
        else:
            dst_cell.value = val

        if src_cell.has_style:
            dst_cell.font = src_cell.font.copy()
            dst_cell.border = src_cell.border.copy()
            dst_cell.fill = src_cell.fill.copy()
            dst_cell.number_format = src_cell.number_format
            dst_cell.alignment = src_cell.alignment.copy()

    ws_fnb.cell(4, new_col, f"{str(target_year)[-2:]}.{target_month:02d}월 부과")
    ws_fnb.cell(5, new_col, f"{str(use_year)[-2:]}. {use_month:02d}월 사용분")

    fnb_inputs = u_in.get('fnb_gas_inputs', [])
    staff_gas_orig_amount = 0
    staff_gas_usage = 0
    other_gas_usage_sum = 0
    other_gas_amount_sum = 0
    for f_item in fnb_inputs:
        r = int(f_item['row'])
        if r in excluded_gas_rows:
            continue
        usage = f_item.get('usage', 0) or 0
        amount = f_item.get('amount', 0) or 0
        if r == 6:
            staff_gas_usage = usage
            staff_gas_orig_amount = amount
            ws_fnb.cell(6, new_col, usage)
            ws_fnb.cell(7, new_col, amount if amount else 0)
        else:
            ws_fnb.cell(r, new_col, usage)
            ws_fnb.cell(r + 1, new_col, amount)
            other_gas_usage_sum += usage
            other_gas_amount_sum += amount

    # 5-4. 단가산출-전店用@ 탭 값 주입 및 3중 정합성 검산
    ws_unit = wb_mgmt['단가산출-전店用@']
    ws_unit_prev = wb_mgmt_vals['단가산출-전店用@'] if '단가산출-전店用@' in wb_mgmt_vals.sheetnames else None

    def _prev_unit_num(addr):
        if ws_unit_prev is None:
            return None
        v = ws_unit_prev[addr].value
        return round(float(v), 2) if isinstance(v, (int, float)) else None

    prev_unit_snapshot = {
        a: _prev_unit_num(a)
        for a in ('I20', 'L20', 'O20', 'E37', 'I37', 'E40', 'I40', 'E45', 'I45')
    }

    # 항목 4: 단가산출-전店用@ 상단 제목을 사용기간 월로 자동 갱신
    ws_unit['A1'] = f"에비뉴엘 월드타워점 {use_year}년 {use_month}월 임대매장 수도광열비 단가산출내역"
    ws_unit['I5'] = elec_kwh_val
    ws_unit['E5'] = elec_gonggeup
    ws_unit['E13'] = elec_kigeum

    def _cell_num(ws_f, ws_v, addr, default=0.0):
        v = ws_f[addr].value if ws_f is not None else None
        if isinstance(v, (int, float)):
            return float(v)
        if ws_v is not None:
            vv = ws_v[addr].value
            if isinstance(vv, (int, float)):
                return float(vv)
        return float(default)

    # 항목 5: 수도요금!S20:S22 실제 수식 = O20*(MRV!B10/F8), MRV!B10 = 수도요금!I15 + 수도요금!T25(=I25*S23%)
    tot_water_ton = _cell_num(ws_su_water, ws_su_water_vals, 'F8', 1.0) or 1.0
    i15_water_ton = _cell_num(ws_su_water, ws_su_water_vals, 'I15', 0.0)
    i25_water_ton = _cell_num(ws_su_water, ws_su_water_vals, 'I25', 0.0)
    s23_water_pct = _cell_num(ws_su_water, ws_su_water_vals, 'S23', 0.0)
    t25_water_ton = i25_water_ton * (s23_water_pct / 100.0)
    ebi_water_ton = i15_water_ton + t25_water_ton
    ratio = ebi_water_ton / tot_water_ton if tot_water_ton else 0.0

    py_g10 = int(round(sangsu_bill * ratio))
    py_g11 = int(round(hasu_bill * ratio))
    py_g12 = int(round(water_fund_bill * ratio))
    py_b10 = int(round(ebi_water_ton))

    # 항목 6: MRV 연료고지서(급탕 B117/G117, 난방 B82/G82, 연료전지 B49/G49) 원본 수식 계산
    ws_su_gas = wb_su['도시가스요금-연료전지 전기생산량'] if '도시가스요금-연료전지 전기생산량' in wb_su.sheetnames else None
    ws_su_gas_vals = wb_su_vals['도시가스요금-연료전지 전기생산량'] if '도시가스요금-연료전지 전기생산량' in wb_su_vals.sheetnames else None
    if ws_su_gas is not None:
        r30_pct = _cell_num(ws_su_gas, ws_su_gas_vals, 'R30', 0.0) / 100.0
        r70_pct = _cell_num(ws_su_gas, ws_su_gas_vals, 'R70', 0.0) / 100.0
        e22 = _cell_num(ws_su_gas, ws_su_gas_vals, 'E22', 0.0)
        f22 = _cell_num(ws_su_gas, ws_su_gas_vals, 'F22', 0.0)
        g22 = _cell_num(ws_su_gas, ws_su_gas_vals, 'G22', 0.0)
        h22 = _cell_num(ws_su_gas, ws_su_gas_vals, 'H22', 0.0)
        e31 = _cell_num(ws_su_gas, ws_su_gas_vals, 'E31', 0.0)
        f31 = _cell_num(ws_su_gas, ws_su_gas_vals, 'F31', 0.0)
        g31 = _cell_num(ws_su_gas, ws_su_gas_vals, 'G31', 0.0)
        h31 = _cell_num(ws_su_gas, ws_su_gas_vals, 'H31', 0.0)
        e63 = _cell_num(ws_su_gas, ws_su_gas_vals, 'E63', 0.0)
        f63 = _cell_num(ws_su_gas, ws_su_gas_vals, 'F63', 0.0)
        g63 = _cell_num(ws_su_gas, ws_su_gas_vals, 'G63', 0.0)
        h63 = _cell_num(ws_su_gas, ws_su_gas_vals, 'H63', 0.0)
        i63 = _cell_num(ws_su_gas, ws_su_gas_vals, 'I63', 0.0)
        j63 = _cell_num(ws_su_gas, ws_su_gas_vals, 'J63', 0.0)
        e72 = _cell_num(ws_su_gas, ws_su_gas_vals, 'E72', 0.0)
        f72 = _cell_num(ws_su_gas, ws_su_gas_vals, 'F72', 0.0)
        g72 = _cell_num(ws_su_gas, ws_su_gas_vals, 'G72', 0.0)
        h72 = _cell_num(ws_su_gas, ws_su_gas_vals, 'H72', 0.0)

        s71 = g72 * r70_pct
        v71 = h72 * r70_pct
        y71 = e72 * r70_pct
        ab71 = f72 * r70_pct

        s31 = e31 * r30_pct + s71
        v31 = f31 * r30_pct + v71
        y31 = g31 * r30_pct + y71
        ab31 = h31 * r30_pct + ab71

        v32 = (i63 * r30_pct) / 42.399
        ab32 = j63 * r30_pct

        py_hot_usage = int(round(g22 + y31 + e63))
        py_hot_amt = int(round(h22 + ab31 + f63))
        py_heat_usage = int(round((e22 + s31 + g63) / 42.399))
        py_heat_amt = int(round(f22 + v31 + h63))
        py_fc_usage = int(round(v32))
        py_fc_amt = int(round(ab32))
    else:
        py_hot_usage = py_hot_amt = py_heat_usage = py_heat_amt = py_fc_usage = py_fc_amt = 0

    # G22: 10월 사용분부터 동절기 계수 42 (10, 11, 12, 1, 2, 3월은 42, 그 외는 40)
    ws_unit['G22'] = 42 if use_month in [10, 11, 12, 1, 2, 3] else 40

    # E31 <- 수광비 분석 수도요금 탭 U26 (=SUM(J28*S23%))
    u26_raw = ws_su_water['U26'].value
    if isinstance(u26_raw, (int, float)):
        u26_val = u26_raw
    else:
        j28_val = ws_su_water['J28'].value
        s23_val = ws_su_water['S23'].value
        if isinstance(j28_val, (int, float)) and isinstance(s23_val, (int, float)):
            u26_val = j28_val * (s23_val / 100.0)
        elif ws_su_water_vals is not None and isinstance(ws_su_water_vals['U26'].value, (int, float)):
            u26_val = ws_su_water_vals['U26'].value
        else:
            u26_val = 0
    ws_unit['E31'] = floor_num(u26_val)
    wb_su_vals.close()

    # 5-5. 01 수광비 분석 MRV 역주입: 직원식당(B150, G150: UI 입력금액에서 계량기교체비 16390 제외한 가스사용료) 및 F&B 합계(B183, G183)
    wb_su_reload = openpyxl.load_workbook(out_sugwang_path, data_only=False)
    ws_mrv_re = wb_su_reload['MRV']
    if staff_gas_usage or staff_gas_orig_amount:
        ws_mrv_re['B150'] = staff_gas_usage
        mrv_staff_amt = max(0, int(round(staff_gas_orig_amount)) - 16390) if staff_gas_orig_amount >= 16390 else staff_gas_orig_amount
        ws_mrv_re['G150'] = mrv_staff_amt
    if other_gas_usage_sum or other_gas_amount_sum:
        ws_mrv_re['B183'] = other_gas_usage_sum
        ws_mrv_re['G183'] = other_gas_amount_sum
    wb_su_reload.save(out_sugwang_path)

    # 재발 방지 1단계: PC Excel(COM) 실제 재계산으로 01 수광비 분석 원본 수식 결과 1원 단위 대조
    excel_com_vals = _recalc_sugwang_via_excel_com(out_sugwang_path)
    excel_com_verified = bool(excel_com_vals)

    def _pick_verified(py_val, com_key, label):
        com_v = excel_com_vals.get(com_key)
        if com_v is not None:
            com_int = int(round(com_v))
            if abs(com_int - py_val) > 1:
                warnings.append(f"[단가산출 자동검산] {label}: 수식계산({py_val:,})과 엑셀재계산({com_int:,}) 차이 감지 → 엑셀 실제값({com_int:,}) 적용")
                return com_int, com_int, True
            return com_int, com_int, False
        return py_val, None, False

    g10, com_g10, diff_g10 = _pick_verified(py_g10, 'S20', '상수도요금(I20)')
    g11, com_g11, diff_g11 = _pick_verified(py_g11, 'S21', '하수도요금(L20)')
    g12, com_g12, diff_g12 = _pick_verified(py_g12, 'S22', '물이용부담금(O20)')
    b10 = int(round(excel_com_vals['B10'])) if excel_com_vals.get('B10') is not None else py_b10

    hot_amt, com_hot_amt, diff_hot_amt = _pick_verified(py_hot_amt, 'G117', '급탕 사용요금(E37)')
    hot_usage, com_hot_usage, diff_hot_usage = _pick_verified(py_hot_usage, 'B117', '급탕 사용량(I37)')
    heat_amt, com_heat_amt, diff_heat_amt = _pick_verified(py_heat_amt, 'G82', '보일러2 난방 요금(E40)')
    heat_usage, com_heat_usage, diff_heat_usage = _pick_verified(py_heat_usage, 'B82', '보일러2 난방 사용량(I40)')
    fc_amt, com_fc_amt, diff_fc_amt = _pick_verified(py_fc_amt, 'G49', '연료전지 요금(E45)')
    fc_usage, com_fc_usage, diff_fc_usage = _pick_verified(py_fc_usage, 'B49', '연료전지 사용량(I45)')

    ws_unit['I20'] = g10
    ws_unit['L20'] = g11
    ws_unit['O20'] = g12
    ws_unit['E20'] = g10 + g11 + g12
    ws_unit['G20'] = b10

    ws_unit['E37'] = hot_amt
    ws_unit['I37'] = hot_usage
    ws_unit['E40'] = heat_amt
    ws_unit['I40'] = heat_usage
    ws_unit['E45'] = fc_amt
    ws_unit['I45'] = fc_usage

    # 재발 방지 2~3단계: 전월값 잔존 자동 감지 + 최종 검산표 데이터 생성
    crosscheck_specs = [
        ('수도 - 상수도요금', 'I20', py_g10, g10, com_g10, diff_g10, '원'),
        ('수도 - 하수도요금', 'L20', py_g11, g11, com_g11, diff_g11, '원'),
        ('수도 - 물이용부담금', 'O20', py_g12, g12, com_g12, diff_g12, '원'),
        ('연료 - 급탕용/폐열 요금', 'E37', py_hot_amt, hot_amt, com_hot_amt, diff_hot_amt, '원'),
        ('연료 - 급탕용/폐열 사용량', 'I37', py_hot_usage, hot_usage, com_hot_usage, diff_hot_usage, 'Nm³'),
        ('연료 - 보일러2(난방) 요금', 'E40', py_heat_amt, heat_amt, com_heat_amt, diff_heat_amt, '원'),
        ('연료 - 보일러2(난방) 사용량', 'I40', py_heat_usage, heat_usage, com_heat_usage, diff_heat_usage, 'Nm³'),
        ('연료 - 연료전지 요금', 'E45', py_fc_amt, fc_amt, com_fc_amt, diff_fc_amt, '원'),
        ('연료 - 연료전지 사용량', 'I45', py_fc_usage, fc_usage, com_fc_usage, diff_fc_usage, 'Nm³'),
    ]
    unit_crosscheck = []
    for label, cell_addr, src_v, written_v, com_v, has_diff, unit_str in crosscheck_specs:
        prev_v = prev_unit_snapshot.get(cell_addr)
        same_as_prev = (prev_v is not None and abs(float(written_v) - float(prev_v)) < 0.5 and float(written_v) != 0)
        if same_as_prev:
            warnings.append(f"[전월값 잔존 의심] 단가산출!{cell_addr} ({label}): 전월({int(round(prev_v)):,})과 동일합니다. 확인해 주세요.")
        status = 'warn_diff' if has_diff else ('warn_same_prev' if same_as_prev else 'ok')
        unit_crosscheck.append({
            'label': label,
            'cell': cell_addr,
            'unit': unit_str,
            'prev_val': int(round(prev_v)) if prev_v is not None else None,
            'source_val': com_v if com_v is not None else src_v,
            'written_val': written_v,
            'excel_verified': com_v is not None,
            'status': status,
        })

    wb_mgmt_vals.close()
    wb_mgmt.save(out_mgmt_path)

    # 6. 검침값 분석 통계 및 통합 PDF 생성 (3종 전체화면 HTML은 임시 폴더에만 생성 후 삭제)
    tmp_html_dir = tempfile.mkdtemp(prefix="sugwang_html_")
    pdf_combined_path = ""
    try:
        html_paths = _generate_fullscreen_html_snapshots(
            config, tmp_html_dir, target_year, target_month, use_year, use_month, u_in
        )
        if config.get("generate_combined_pdf", True):
            try:
                pdf_combined_path = _generate_combined_meter_pdf(
                    html_paths, output_dir, use_year, use_month,
                    custom_pdf_name=_clean_out_name(custom_names.get('pdf_combined'), '.pdf', f"수광비_검침표_통합({use_year}-{use_month:02d}).pdf") if custom_names.get('pdf_combined') else None
                )
            except Exception as e:
                warnings.append(f"검침표 통합 PDF 생성 경고: {e}")
    finally:
        shutil.rmtree(tmp_html_dir, ignore_errors=True)

    return {
        "status": "success",
        "target_year": target_year,
        "target_month": target_month,
        "use_year": use_year,
        "use_month": use_month,
        "out_sugwang_path": out_sugwang_path,
        "out_mgmt_path": out_mgmt_path,
        "out_elec_path": out_elec_path,
        "html_elec_path": "",
        "html_baek_path": "",
        "html_fnb_path": "",
        "pdf_combined_path": pdf_combined_path,
        "backup_dir": backup_dir,
        "backup_count": backup_count,
        "warnings": warnings,
        "validation": {
            "mrv_j10_mgmt_i5": (ws_unit['I5'].value == elec_kwh_val),
            "mrv_p10_mgmt_e5": (ws_unit['E5'].value == elec_gonggeup),
            "mrv_p13_mgmt_e13": (ws_unit['E13'].value == elec_kigeum),
            "mgmt_g22_winter_factor": ws_unit['G22'].value,
            "elec_kwh": elec_kwh_val,
            "elec_gonggeup": elec_gonggeup,
            "elec_kigeum": elec_kigeum,
            "water_sum": ws_unit['E20'].value,
            "sangsu_bill": sangsu_bill,
            "hasu_bill": hasu_bill,
            "water_fund_bill": water_fund_bill,
            "ebi_water_ton": round(ebi_water_ton, 2),
            "tot_water_ton": tot_water_ton,
            "excel_com_verified": excel_com_verified,
            "unit_crosscheck": unit_crosscheck,
            "analysis": html_paths.get("analysis") or {},
        }
    }


def _recalc_sugwang_via_excel_com(xlsx_path):
    """Windows Excel COM을 백그라운드 실행해 01 수광비 분석의 실제 수식 계산값(수도 S20:S22, MRV B10/연료 6셀)을 읽어온다."""
    if not xlsx_path or not os.path.isfile(xlsx_path):
        return {}
    ps_code = r'''
param([string]$Path)
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$excel = $null
$wb = $null
try {
  $excel = New-Object -ComObject Excel.Application
  $excel.Visible = $false
  $excel.DisplayAlerts = $false
  $wb = $excel.Workbooks.Open($Path, 0, $true)
  $excel.CalculateFull()
  $out = @{}
  $wsW = $wb.Worksheets.Item("수도요금")
  foreach ($a in @("S20","S21","S22")) {
    $v = $wsW.Range($a).Value2
    if ($v -is [double] -or $v -is [int] -or $v -is [decimal]) { $out[$a] = [double]$v }
  }
  $wsM = $wb.Worksheets.Item("MRV")
  foreach ($a in @("B10","B117","G117","B82","G82","B49","G49")) {
    $v = $wsM.Range($a).Value2
    if ($v -is [double] -or $v -is [int] -or $v -is [decimal]) { $out[$a] = [double]$v }
  }
  $out | ConvertTo-Json -Compress
} catch {
  "{}"
} finally {
  if ($wb -ne $null) { try { $wb.Close($false) } catch {} }
  if ($excel -ne $null) { try { $excel.Quit() } catch {} }
  if ($wb -ne $null) { try { [System.Runtime.Interopservices.Marshal]::ReleaseComObject($wb) | Out-Null } catch {} }
  if ($excel -ne $null) { try { [System.Runtime.Interopservices.Marshal]::ReleaseComObject($excel) | Out-Null } catch {} }
}
'''
    tf = None
    try:
        tf = tempfile.NamedTemporaryFile(mode='w', suffix='.ps1', encoding='utf-8-sig', delete=False)
        tf.write(ps_code)
        tf.close()
        res = subprocess.run(
            ['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', tf.name, '-Path', os.path.abspath(xlsx_path)],
            capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=25
        )
        raw = (res.stdout or '').strip()
        if raw.startswith('{') and raw.endswith('}'):
            parsed = json.loads(raw)
            return {k: float(v) for k, v in parsed.items() if isinstance(v, (int, float))}
    except Exception:
        pass
    finally:
        if tf and os.path.exists(tf.name):
            try:
                os.remove(tf.name)
            except OSError:
                pass
    return {}


def _ocr_image_words_windows(img_path):
    """Windows 내장 한국어 OCR 엔진으로 이미지의 단어별 좌표(x0, y0, x1, y1, text)를 추출한다."""
    from PIL import Image
    tmp_scaled = None
    target_img = img_path
    try:
        with Image.open(img_path) as im:
            w, h = im.size
            if w < 1600:
                scale = max(2, int(round(1600 / max(w, 1))))
                im_rgb = im.convert('RGB').resize((w * scale, h * scale), Image.Resampling.LANCZOS)
                tf = tempfile.NamedTemporaryFile(suffix='.png', delete=False)
                tmp_scaled = tf.name
                tf.close()
                im_rgb.save(tmp_scaled)
                target_img = tmp_scaled
                ocr_w, ocr_h = w * scale, h * scale
            else:
                ocr_w, ocr_h = w, h

        ps_script = r'''
param([string]$ImgPath)
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Media, ContentType=WindowsRuntime]
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Await($op, $type) {
  $m = $asTaskGeneric.MakeGenericMethod($type)
  $t = $m.Invoke($null, @($op))
  $t.Wait()
  return $t.Result
}
$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($ImgPath)) ([Windows.Storage.StorageFile])
$stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
$res = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
$words = @()
foreach ($line in $res.Lines) {
  foreach ($w in $line.Words) {
    $r = $w.BoundingRect
    $words += [PSCustomObject]@{ x0=[double]$r.X; y0=[double]$r.Y; x1=[double]($r.X+$r.Width); y1=[double]($r.Y+$r.Height); text=$w.Text }
  }
}
[PSCustomObject]@{ width=$bitmap.PixelWidth; height=$bitmap.PixelHeight; words=$words } | ConvertTo-Json -Depth 4 -Compress
'''
        ps_tf = tempfile.NamedTemporaryFile('w', suffix='.ps1', delete=False, encoding='utf-8')
        ps_tf.write(ps_script)
        ps_path = ps_tf.name
        ps_tf.close()
        try:
            proc = subprocess.run(
                ['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps_path, '-ImgPath', os.path.abspath(target_img)],
                capture_output=True, text=True, timeout=20, encoding='utf-8', errors='replace'
            )
            if proc.returncode != 0 or not proc.stdout.strip():
                return [], ocr_w, ocr_h
            data = json.loads(proc.stdout.strip().splitlines()[-1])
            words = [(w['x0'], w['y0'], w['x1'], w['y1'], w['text']) for w in (data.get('words') or [])]
            return words, float(data.get('width') or ocr_w), float(data.get('height') or ocr_h)
        finally:
            if os.path.exists(ps_path):
                os.remove(ps_path)
    except Exception:
        return [], 1.0, 1.0
    finally:
        if tmp_scaled and os.path.exists(tmp_scaled):
            os.remove(tmp_scaled)


def _clean_krw_digits(text):
    s = str(text or '').strip()
    s = s.replace('O', '0').replace('o', '0').replace('원', '')
    s = re.sub(r'(?<=\d)이(?=\d)', '0', s)
    s = re.sub(r"[,\.\s′'`’·]+", '', s)
    if not s or not re.fullmatch(r'-?\d+', s):
        return None
    try:
        return int(s)
    except ValueError:
        return None


def parse_sangsu_receipt_image(img_path):
    """
    상수도 고지서(납부 상세) 이미지에서 하단 표의 '계' 행
    (상수도요금, 하수도요금, 물이용부담금) 금액을 OCR로 추출.
    """
    result = {"parsed_ok": False, "sangsu": None, "hasu": None, "water_fund": None, "receipt_total": None}
    if not img_path or not os.path.isfile(img_path):
        return result

    words, img_w, img_h = _ocr_image_words_windows(img_path)
    if not words:
        return result

    # 0. 상단 '납부금액(원)' 총액 추출 (검산 기준값)
    total_cands = []
    for x0, y0, x1, y1, txt in words:
        t_strip = str(txt or '').strip()
        if t_strip.endswith('원') and len(re.sub(r'[^0-9]', '', t_strip)) >= 5:
            val = _clean_krw_digits(t_strip)
            if val is not None and val > 0:
                total_cands.append((y0, val))
    if total_cands:
        total_cands.sort(key=lambda item: item[0])
        result["receipt_total"] = total_cands[0][1]

    # 1. 하단 표 헤더(상수도요금 / 하수도요금 / 물이용부담금) 위치 탐색
    sangsu_cands = []
    hasu_cands = []
    fund_cands = []
    for x0, y0, x1, y1, txt in words:
        norm = re.sub(r'\s+', '', txt)
        xc = (x0 + x1) / 2.0
        yc = (y0 + y1) / 2.0
        if '상수도요금' in norm or norm == '상수도':
            sangsu_cands.append((yc, xc, x0, x1))
        if '하수도요금' in norm or norm == '하수도':
            hasu_cands.append((yc, xc, x0, x1))
        if '물이용부담금' in norm or '물이용분담금' in norm or '부담금' in norm or '분담금' in norm:
            fund_cands.append((yc, xc, x0, x1))

    header_y = None
    col_x = {}
    if sangsu_cands and hasu_cands:
        best_pair = None
        for sy, sx, _, _ in sangsu_cands:
            for hy, hx, _, _ in hasu_cands:
                if abs(sy - hy) <= 25 and hx > sx + 80:
                    if best_pair is None or sy > best_pair[0]:
                        best_pair = (sy, sx, hx)
        if best_pair:
            header_y, sx, hx = best_pair
            col_x['sangsu'] = sx
            col_x['hasu'] = hx
            fund_match = [fx for fy, fx, _, _ in fund_cands if abs(fy - header_y) <= 25 and fx > hx + 80]
            col_x['water_fund'] = fund_match[0] if fund_match else (hx + (hx - sx))

    if header_y is None or 'sangsu' not in col_x:
        return result

    # 2. 헤더 아래쪽 단어들을 행(y) 단위로 묶기
    below_words = [w for w in words if ((w[1] + w[3]) / 2.0) > header_y + 15]
    if not below_words:
        return result
    below_words.sort(key=lambda w: ((w[1] + w[3]) / 2.0, w[0]))

    lines = []
    for w in below_words:
        yc = (w[1] + w[3]) / 2.0
        if not lines or abs(yc - lines[-1]['y']) > 22:
            lines.append({'y': yc, 'words': [w]})
        else:
            lines[-1]['words'].append(w)

    def _extract_line_cols(line_words):
        buckets = {'sangsu': [], 'hasu': [], 'water_fund': []}
        col_gap = abs(col_x['hasu'] - col_x['sangsu'])
        max_dist = max(140.0, col_gap * 0.45)
        for x0, y0, x1, y1, txt in sorted(line_words, key=lambda item: item[0]):
            xc = (x0 + x1) / 2.0
            if xc < col_x['sangsu'] - max_dist:
                continue
            best_k = min(col_x.keys(), key=lambda k: abs(xc - col_x[k]))
            if abs(xc - col_x[best_k]) <= max_dist:
                buckets[best_k].append(txt)
        vals = {}
        for k, toks in buckets.items():
            vals[k] = _clean_krw_digits(''.join(toks)) if toks else None
        return vals

    # 3. '계' / '합계' 라벨이 있는 행 우선 탐색
    target_vals = None
    left_limit = col_x['sangsu'] - 100
    for ln in reversed(lines):
        left_texts = [re.sub(r'\s+', '', w[4]) for w in ln['words'] if ((w[0] + w[2]) / 2.0) < left_limit]
        if any(t in ('계', '합계', '소계') for t in left_texts):
            cand = _extract_line_cols(ln['words'])
            if sum(1 for v in cand.values() if v is not None) >= 2:
                target_vals = cand
                break

    # 4. OCR이 '계' 글자를 누락한 경우: 표 가장 아래쪽 숫자 행 사용
    if target_vals is None:
        for ln in reversed(lines):
            cand = _extract_line_cols(ln['words'])
            if sum(1 for v in cand.values() if v is not None and v >= 0) >= 2:
                target_vals = cand
                break

    if target_vals:
        result['sangsu'] = target_vals.get('sangsu')
        result['hasu'] = target_vals.get('hasu')
        result['water_fund'] = target_vals.get('water_fund')
        result['parsed_ok'] = any(v is not None for v in target_vals.values())

    return result

def parse_ebi_capture_image(img_path):
    """
    에너지 현황보고 [에비뉴엘 계] 캡처 이미지에서 하단 '계' 행의 에비뉴엘 합계(kWh)를 OCR로 추출한다.
    """
    result = {"parsed_ok": False, "elec_kwh": None}
    if not img_path or not os.path.isfile(img_path):
        return result

    words, img_w, img_h = _ocr_image_words_windows(img_path)
    if not words:
        return result

    # 1. '에비뉴엘' 헤더의 x 좌표 탐색 (우측 끝 열인 경우가 많음)
    ebi_x_cands = []
    for x0, y0, x1, y1, txt in words:
        norm = re.sub(r'\s+', '', str(txt or ''))
        if '에비뉴엘' in norm:
            ebi_x_cands.append(((x0 + x1) / 2.0, y0))
    ebi_xc = None
    if ebi_x_cands:
        ebi_x_cands.sort(key=lambda t: t[1])
        ebi_xc = ebi_x_cands[0][0]

    # 2. y 좌표 기준 행 그룹화
    sorted_w = sorted(words, key=lambda w: ((w[1] + w[3]) / 2.0, w[0]))
    lines = []
    for w in sorted_w:
        yc = (w[1] + w[3]) / 2.0
        if not lines or abs(yc - lines[-1]['y']) > 18:
            lines.append({'y': yc, 'words': [w]})
        else:
            lines[-1]['words'].append(w)

    def _pick_kwh_from_row(rw):
        nums = []
        for x0, y0, x1, y1, txt in rw:
            v = _clean_krw_digits(txt)
            if v is not None and 10000 <= v <= 50000000:
                nums.append((((x0 + x1) / 2.0), v))
        if not nums:
            return None
        if ebi_xc is not None:
            nums.sort(key=lambda t: abs(t[0] - ebi_xc))
            if abs(nums[0][0] - ebi_xc) <= max(img_w * 0.15, 120):
                return nums[0][1]
        nums.sort(key=lambda t: t[0])
        return nums[-1][1]

    # 3. '계'/'합계'/'총계' 행 우선 탐색 (아래쪽부터)
    for ln in reversed(lines):
        row_txt = "".join(re.sub(r'\s+', '', str(w[4] or '')) for w in ln['words'])
        if '계' in row_txt and not any(k in row_txt for k in ('소계', '공용', '일반', '사용량')):
            val = _pick_kwh_from_row(ln['words'])
            if val is not None:
                return {"parsed_ok": True, "elec_kwh": int(val)}

    # 4. 폴백: 가장 아래쪽 5자리 이상 숫자 행
    for ln in reversed(lines):
        val = _pick_kwh_from_row(ln['words'])
        if val is not None:
            return {"parsed_ok": True, "elec_kwh": int(val)}

    return result



def _extract_gas_fields_from_words(words, page_w, page_h, is_staff=False):
    """단어 좌표 목록에서 코원에너지서비스 도시가스 고지서의 사용량(소수 3자리)과 소계 금액을 추출한다."""
    if not words:
        return None, None

    def _group_rows(word_list, y_tol=None):
        tol = y_tol if y_tol is not None else max(6.0, page_h * 0.008)
        rows = []
        for w in sorted(word_list, key=lambda x: ((x[1] + x[3]) / 2.0, x[0])):
            cy = (w[1] + w[3]) / 2.0
            if rows and abs(rows[-1]['cy'] - cy) <= tol:
                rows[-1]['words'].append(w)
            else:
                rows.append({'cy': cy, 'words': [w]})
        return rows

    def _parse_num_token(s):
        s_clean = s.replace(',', '').replace(' ', '').strip()
        if not re.fullmatch(r'\d+(?:\.\d+)?', s_clean):
            return None
        return float(s_clean)

    # 1. '사용량(㎥)' 헤더 좌표 탐색
    usage_header = None
    for w in words:
        txt = re.sub(r'\s+', '', w[4])
        if '사용량' in txt and w[1] > page_h * 0.35:
            usage_header = w
            break

    # 2. 행 단위 텍스트로 '가스사용료' 행 Y 좌표 및 '소계' 행 Y 좌표 탐색
    min_y = usage_header[3] if usage_header else page_h * 0.40
    rows = _group_rows([w for w in words if w[1] > min_y])
    gas_row_ys = []
    subtotal_row_ys = []
    for row_obj in rows:
        left_txt = "".join(re.sub(r'\s+', '', w[4]) for w in sorted(row_obj['words'], key=lambda x: x[0]) if w[0] < page_w * 0.28)
        if any(k in left_txt for k in ('가스사용료', '가스사', '사용료')) or (left_txt.startswith('BM') and page_h * 0.45 < row_obj['cy'] < page_h * 0.72):
            gas_row_ys.append(row_obj['cy'])
        if '소계' in left_txt and row_obj['cy'] < page_h * 0.93:
            subtotal_row_ys.append(row_obj['cy'])

    usage_val = None
    y_tol_row = max(18.0, page_h * 0.022)
    if usage_header and gas_row_ys:
        ux0, ux1 = usage_header[0] - page_w * 0.04, usage_header[2] + page_w * 0.05
        gy_min, gy_max = min(gas_row_ys) - y_tol_row, max(gas_row_ys) + y_tol_row
        candidates = []
        for w in words:
            cx = (w[0] + w[2]) / 2.0
            cy = (w[1] + w[3]) / 2.0
            if ux0 <= cx <= ux1 and gy_min <= cy <= gy_max:
                val = _parse_num_token(w[4])
                if val is not None:
                    candidates.append(val)
        if candidates:
            usage_val = candidates[0]

    # OCR에서 '사용량' 헤더만 누락되고 표 데이터는 읽힌 경우 좌표 대역 보조 탐색
    if usage_val is None and gas_row_ys:
        gy_min, gy_max = min(gas_row_ys) - y_tol_row, max(gas_row_ys) + y_tol_row
        for w in words:
            cx = (w[0] + w[2]) / 2.0
            cy = (w[1] + w[3]) / 2.0
            if page_w * 0.48 <= cx <= page_w * 0.64 and gy_min <= cy <= gy_max and '.' in w[4]:
                val = _parse_num_token(w[4])
                if val is not None:
                    usage_val = val
                    break

    if usage_val is not None:
        # 사용량은 소수점 세자리까지만 입력받도록 절삭 처리
        usage_str = f"{usage_val:.6f}"
        int_p, dec_p = usage_str.split('.')
        dec_3 = dec_p[:3].rstrip('0')
        usage_val = float(f"{int_p}.{dec_3}") if dec_3 else float(int_p)

    amount_val = None
    if is_staff and gas_row_ys:
        # 직원식당: 첫 행(가스사용료) 소계 금액에 계량기교체비용 16,390원을 합산하여 추출
        gy = gas_row_ys[0]
        row_nums = []
        for w in words:
            cy = (w[1] + w[3]) / 2.0
            if abs(cy - gy) <= y_tol_row and w[0] > page_w * 0.5:
                val = _parse_num_token(w[4])
                if val is not None:
                    row_nums.append((w[2], val))
        if row_nums:
            row_nums.sort(key=lambda t: t[0])
            amount_val = int(round(row_nums[-1][1])) + 16390
    elif subtotal_row_ys:
        sy = subtotal_row_ys[-1]
        row_nums = []
        for w in words:
            cy = (w[1] + w[3]) / 2.0
            if abs(cy - sy) <= y_tol_row and w[0] > page_w * 0.5:
                val = _parse_num_token(w[4])
                if val is not None:
                    row_nums.append((w[2], val))
        if row_nums:
            row_nums.sort(key=lambda t: t[0])
            amount_val = int(round(row_nums[-1][1]))
    else:
        # OCR에서 좌측 '소계' 라벨만 빠진 경우 청구내역 표 하단(y: 78~93%, x > 78%) 우측 끝 정수 금액 탐색
        tail_nums = []
        for w in words:
            cy = (w[1] + w[3]) / 2.0
            if page_h * 0.78 <= cy <= page_h * 0.93 and w[0] > page_w * 0.78 and '.' not in w[4]:
                val = _parse_num_token(w[4])
                if val is not None and val >= 1000:
                    tail_nums.append((cy, w[2], val))
        if tail_nums:
            tail_nums.sort(key=lambda t: (t[0], t[1]))
            amount_val = int(round(tail_nums[-1][2]))

    return usage_val, amount_val


def parse_fnb_gas_file(file_path, img_out_path, is_staff=False):
    """코원에너지서비스 도시가스 고지서(PDF 또는 이미지)를 PNG로 저장하고 사용량(㎥, 소수 3자리) 및 금액(원)을 추출한다."""
    os.makedirs(os.path.dirname(img_out_path), exist_ok=True)
    ext = os.path.splitext(file_path)[1].lower()
    usage_val = None
    amount_val = None
    raw_text_parts = []

    if ext == '.pdf':
        try:
            import pymupdf as fitz
        except ImportError:
            import fitz
        doc = fitz.open(file_path)
        if len(doc) == 0:
            doc.close()
            return {"status": "success", "parsed_ok": False, "usage": None, "amount": None, "raw_text": "", "message": "빈 PDF 파일입니다."}
        page = doc[0]
        page_rect = page.rect
        pix = page.get_pixmap(matrix=fitz.Matrix(2.0, 2.0), alpha=False)
        pix.save(img_out_path)
        words = page.get_text("words") or []
        page_text = page.get_text("text") or ""
        if page_text:
            raw_text_parts.append(page_text)
        doc.close()
        if words:
            usage_val, amount_val = _extract_gas_fields_from_words(words, page_rect.width, page_rect.height, is_staff=is_staff)
        # 텍스트 레이어가 없거나 추출 실패 시 이미지 OCR로 2차 시도
        if usage_val is None or amount_val is None or not page_text.strip():
            ocr_words, ow, oh = _ocr_image_words_windows(img_out_path)
            if ocr_words:
                raw_text_parts.append(" ".join(w[4] for w in ocr_words if len(w) >= 5))
            if usage_val is None or amount_val is None:
                u2, a2 = _extract_gas_fields_from_words(ocr_words, ow, oh, is_staff=is_staff)
                if usage_val is None:
                    usage_val = u2
                if amount_val is None:
                    amount_val = a2
    else:
        from PIL import Image
        with Image.open(file_path) as im:
            im.convert('RGB').save(img_out_path, format='PNG')
        ocr_words, ow, oh = _ocr_image_words_windows(img_out_path)
        if ocr_words:
            raw_text_parts.append(" ".join(w[4] for w in ocr_words if len(w) >= 5))
        usage_val, amount_val = _extract_gas_fields_from_words(ocr_words, ow, oh, is_staff=is_staff)

    parsed_ok = (usage_val is not None) and (amount_val is not None)
    return {
        "status": "success",
        "parsed_ok": parsed_ok,
        "usage": usage_val,
        "amount": amount_val,
        "raw_text": "\n".join(raw_text_parts),
        "message": "수치 추출 완료" if parsed_ok else "수치 인식 실패",
    }


def _extract_baek_rows_from_words(words, page_w, page_h):
    """수도계량기 검침표 페이지의 단어 좌표에서 (층, 매장명, 금냉, 금온, 금환) 행 목록을 추출한다."""
    if not words or page_w <= 0 or page_h <= 0:
        return []

    def _norm_hdr(t):
        s = re.sub(r'\s+', '', str(t or ''))
        alias = {
            '충': '층',
            '전월냉수': '전냉',
            '금월냉수': '금냉',
            '전월온수': '전온',
            '전월은수': '전온',
            '금월온수': '금온',
            '금월은수': '금온',
            '전월환수': '전환',
            '금월환수': '금환',
            '매장서명': '서명',
        }
        return alias.get(s, s)

    # 헤더 행 탐색: 구 양식(전냉/금냉 등) 및 신 양식(전월냉수/금월냉수/사용량/매장서명) 모두 지원
    hdr_candidates = []
    for w in words:
        tok = _norm_hdr(w[4])
        if tok in ('층', '매장명', '전냉', '금냉', '전온', '금온', '전환', '금환', '사용량', '서명'):
            cx = (w[0] + w[2]) / 2.0
            cy = (w[1] + w[3]) / 2.0
            hdr_candidates.append((tok, cx, cy, w[0], w[2]))

    header_y = None
    col_x0 = {}
    col_centers = {}
    if hdr_candidates:
        y_tol_hdr = max(page_h * 0.02, 12.0)
        best_group = []
        for hc in hdr_candidates:
            grp = [x for x in hdr_candidates if abs(x[2] - hc[2]) <= y_tol_hdr]
            if len(grp) > len(best_group):
                best_group = grp
        if len(best_group) >= 3:
            header_y = sum(x[2] for x in best_group) / len(best_group)
            usage_items = sorted([x for x in best_group if x[0] == '사용량'], key=lambda x: x[1])
            for tok, cx, _, x0, _ in best_group:
                if tok != '사용량':
                    col_centers[tok] = cx
                    col_x0[tok] = x0
            for u_idx, u_item in enumerate(usage_items[:3], start=1):
                col_centers[f'사용{u_idx}'] = u_item[1]
                col_x0[f'사용{u_idx}'] = u_item[3]

    # 열 경계 계산 (숫자 열은 오른쪽 정렬이므로 헤더 왼쪽 경계 x0 기준으로 분리해 인접 열 혼입 방지)
    default_ratios = {
        '층': 0.045, '매장명': 0.080,
        '전냉': 0.233, '금냉': 0.307, '사용1': 0.386,
        '전온': 0.456, '금온': 0.530, '사용2': 0.610,
        '전환': 0.680, '금환': 0.754, '사용3': 0.833,
        '서명': 0.906,
    }
    ordered_keys = ['층', '매장명', '전냉', '금냉', '사용1', '전온', '금온', '사용2', '전환', '금환', '사용3', '서명']
    starts = {}
    for k in ordered_keys:
        if k in col_x0:
            starts[k] = col_x0[k]
        elif k in col_centers:
            starts[k] = col_centers[k] - page_w * 0.02
        else:
            starts[k] = default_ratios[k] * page_w

    bounds = {}
    pad = page_w * 0.008
    for idx, k in enumerate(ordered_keys):
        if idx == 0:
            left = 0.0
        elif k == '매장명':
            left = starts['매장명'] - pad * 1.5
        else:
            left = starts[k] - pad
        if idx == len(ordered_keys) - 1:
            right = page_w
        elif ordered_keys[idx + 1] == '매장명':
            right = starts['매장명'] - pad * 1.5
        else:
            right = starts[ordered_keys[idx + 1]] - pad
        bounds[k] = (left, right)

    min_y = (header_y + max(page_h * 0.015, 10.0)) if header_y is not None else page_h * 0.14
    body_words = [w for w in words if ((w[1] + w[3]) / 2.0) >= min_y]
    if not body_words:
        return []

    # y 좌표 기준 행 클러스터링
    body_words.sort(key=lambda w: ((w[1] + w[3]) / 2.0, w[0]))
    y_tol_row = max(page_h * 0.013, 8.0)
    rows = []
    cur_row = []
    cur_y = None
    for w in body_words:
        cy = (w[1] + w[3]) / 2.0
        if cur_y is None or abs(cy - cur_y) <= y_tol_row:
            cur_row.append(w)
            cur_y = cy if cur_y is None else (cur_y * 0.7 + cy * 0.3)
        else:
            rows.append(cur_row)
            cur_row = [w]
            cur_y = cy
    if cur_row:
        rows.append(cur_row)

    extracted = []
    for rw in rows:
        buckets = {k: [] for k in ('층', '매장명', '전냉', '금냉', '사용1', '전온', '금온', '사용2', '전환', '금환', '사용3')}
        for w in sorted(rw, key=lambda x: x[0]):
            cx = (w[0] + w[2]) / 2.0
            for k in buckets:
                l, r = bounds[k]
                if l <= cx < r:
                    buckets[k].append(w[4])
                    break
        floor_txt = "".join(buckets['층']).strip()
        name_txt = " ".join(buckets['매장명']).strip()
        if not name_txt and not floor_txt:
            continue

        def _parse_cell_int(tokens):
            if not tokens:
                return None
            def _to_num(s):
                txt = str(s or '').strip()
                if any(ch in txt for ch in ('고장', '미설치', '없음')):
                    return None
                cleaned = re.sub(r'[^0-9.\-]', '', txt)
                if not cleaned or cleaned in ('.', '-', '-.'):
                    return None
                try:
                    return float(cleaned)
                except ValueError:
                    return None
            joined = "".join(tokens)
            val = _to_num(joined)
            if val is not None:
                return int(round(val))
            for tok in tokens:
                v2 = _to_num(tok)
                if v2 is not None:
                    return int(round(v2))
            return None

        def _parse_meter_channel(prev_toks, curr_toks, usage_toks):
            curr_v = _parse_cell_int(curr_toks)
            usage_only = None
            note = None
            if curr_v is None:
                p_v = _parse_cell_int(prev_toks)
                u_v = _parse_cell_int(usage_toks)
                if u_v is not None and u_v >= 0:
                    if p_v is not None:
                        curr_v = p_v + u_v
                    else:
                        usage_only = u_v
                        curr_joined = "".join(curr_toks)
                        if any(k in curr_joined for k in ('고장', '교체')):
                            note = '고장·사용량 적용'
                        else:
                            note = '사용량 적용'
            return curr_v, usage_only, note

        h_val, h_usage, h_note = _parse_meter_channel(buckets['전냉'], buckets['금냉'], buckets['사용1'])
        i_val, i_usage, i_note = _parse_meter_channel(buckets['전온'], buckets['금온'], buckets['사용2'])
        j_val, j_usage, j_note = _parse_meter_channel(buckets['전환'], buckets['금환'], buckets['사용3'])

        extracted.append({
            "floor": floor_txt,
            "name": name_txt,
            "h": h_val,
            "i": i_val,
            "j": j_val,
            "h_usage": h_usage,
            "i_usage": i_usage,
            "j_usage": j_usage,
            "h_note": h_note,
            "i_note": i_note,
            "j_note": j_note,
        })
    return extracted


def parse_baek_meter_file(file_path, img_out_dir, url_prefix, baek_stores):
    """수도계량기 검침표(다중 페이지 PDF 또는 이미지)를 PNG로 변환하고 활성 매장의 금냉·금온·금환 값을 추출한다."""
    import difflib
    os.makedirs(img_out_dir, exist_ok=True)
    ext = os.path.splitext(file_path)[1].lower()
    page_img_urls = []
    all_rows = []
    ts_tag = int(datetime.now().timestamp())

    if ext == '.pdf':
        try:
            import pymupdf as fitz
        except ImportError:
            import fitz
        doc = fitz.open(file_path)
        for p_idx in range(len(doc)):
            page = doc[p_idx]
            page_rect = page.rect
            img_name = f"baek_p{p_idx + 1}.png"
            img_path = os.path.join(img_out_dir, img_name)
            pix = page.get_pixmap(matrix=fitz.Matrix(3.0, 3.0), alpha=False)
            pix.save(img_path)
            page_img_urls.append(f"{url_prefix}/{img_name}?t={ts_tag}")

            words = page.get_text("words") or []
            rows_p = _extract_baek_rows_from_words(words, page_rect.width, page_rect.height) if words else []
            has_any_num = any((r['h'] is not None or r['i'] is not None or r['j'] is not None) for r in rows_p)
            if not rows_p or not has_any_num:
                ocr_words, ow, oh = _ocr_image_words_windows(img_path)
                if ocr_words:
                    rows_ocr = _extract_baek_rows_from_words(ocr_words, ow, oh)
                    if len(rows_ocr) >= len(rows_p):
                        rows_p = rows_ocr
            all_rows.extend(rows_p)
        doc.close()
    else:
        from PIL import Image
        img_name = "baek_p1.png"
        img_path = os.path.join(img_out_dir, img_name)
        with Image.open(file_path) as im:
            im.convert('RGB').save(img_path, format='PNG')
        page_img_urls.append(f"{url_prefix}/{img_name}?t={ts_tag}")
        ocr_words, ow, oh = _ocr_image_words_windows(img_path)
        if ocr_words:
            all_rows.extend(_extract_baek_rows_from_words(ocr_words, ow, oh))

    def _fix_ocr_store_name(s):
        txt = str(s or '')
        repls = [
            ('」S', 'JS'), ('」s', 'JS'), ('｣S', 'JS'),
            ('를렉스', '롤렉스'), ('를랙스', '롤렉스'),
            ('물가리', '불가리'),
            ('까르따에', '까르띠에'), ('까르떠에', '까르띠에'), ('까르피에', '까르띠에'),
            ('해남전일관', '해남천일관'),
            ('기이로', '키이로'), ('카이로', '키이로'),
            ('장고', '창고'),
            ('(위', '(우)'),
        ]
        for a, b in repls:
            txt = txt.replace(a, b)
        return txt

    def _norm_b_name(s, strip_parens=False):
        txt = _fix_ocr_store_name(s)
        if strip_parens:
            txt = re.sub(r'\([^)]*\)', '', txt)
        return re.sub(r'[^0-9A-Za-z가-힣]', '', txt).lower()

    def _norm_b_floor(s):
        f = re.sub(r'\s+', '', str(s or '')).upper()
        f = f.replace('BIF', 'B1F').replace('BLF', 'B1F')
        if f in ('IF', 'LF', '1층'):
            f = '1F'
        return f

    active_stores = [st for st in (baek_stores or []) if not st.get('is_gray')]

    # 까르띠에(좌) + 까르띠에(우) -> 까르띠에(좌우 합산) 자동 합산 지원
    cartier_combined = next(
        (st for st in active_stores if '까르띠에' in _norm_b_name(st.get('name')) and '합산' in _norm_b_name(st.get('name'))),
        None,
    )
    cartier_parts = []

    matched_values = {}
    for row_item in all_rows:
        rf = _norm_b_floor(row_item.get('floor'))
        rn = _norm_b_name(row_item.get('name'))
        rn_clean = _norm_b_name(row_item.get('name'), strip_parens=True)
        if not rn:
            continue
        if (
            row_item['h'] is None and row_item['i'] is None and row_item['j'] is None
            and row_item.get('h_usage') is None and row_item.get('i_usage') is None and row_item.get('j_usage') is None
        ):
            continue

        if cartier_combined and rf == _norm_b_floor(cartier_combined.get('floor')) and rn_clean == '까르띠에':
            cartier_parts.append(row_item)
            continue

        # 층이 인식된 경우 반드시 같은 층의 매장만 후보로 제한 (B1F vs 3F 등 교차 덮어쓰기 원천 차단)
        same_floor_stores = [st for st in active_stores if (not rf or not _norm_b_floor(st.get('floor')) or _norm_b_floor(st.get('floor')) == rf)]
        if not same_floor_stores:
            continue

        target_st = None
        # 1순위: 같은 층 + 매장명 정확 일치
        for st in same_floor_stores:
            if _norm_b_name(st.get('name')) == rn:
                target_st = st
                break
        # 2순위: 같은 층 + 괄호 제거 후 매장명 일치
        if target_st is None and rn_clean:
            cands = [st for st in same_floor_stores if _norm_b_name(st.get('name'), strip_parens=True) == rn_clean]
            if len(cands) == 1:
                target_st = cands[0]
        # 3순위: 같은 층 + 부분 문자열 포함 매칭
        if target_st is None:
            cands = [st for st in same_floor_stores if _norm_b_name(st.get('name')) and (_norm_b_name(st.get('name')) in rn or rn in _norm_b_name(st.get('name')))]
            if len(cands) == 1:
                target_st = cands[0]
        # 4순위: 같은 층 + 유사도 매칭 (OCR 미세 오타 대응)
        if target_st is None:
            best_score = 0.0
            best_st = None
            for st in same_floor_stores:
                sn = _norm_b_name(st.get('name'))
                if not sn:
                    continue
                score = difflib.SequenceMatcher(None, rn, sn).ratio()
                if score > best_score:
                    best_score = score
                    best_st = st
            if best_st is not None and best_score >= 0.68:
                target_st = best_st

        if target_st is not None:
            r_key = str(target_st['row'])
            entry = {}
            for k in ('h', 'i', 'j', 'h_usage', 'i_usage', 'j_usage', 'h_note', 'i_note', 'j_note'):
                if row_item.get(k) is not None:
                    entry[k] = row_item[k]
            if entry:
                matched_values[r_key] = entry

    if cartier_combined and cartier_parts:
        r_key = str(cartier_combined['row'])
        h_sum = sum(p['h'] for p in cartier_parts if p.get('h') is not None)
        i_vals = [p['i'] for p in cartier_parts if p.get('i') is not None]
        j_vals = [p['j'] for p in cartier_parts if p.get('j') is not None]
        entry = {'h': h_sum}
        if i_vals:
            entry['i'] = sum(i_vals)
        if j_vals:
            entry['j'] = sum(j_vals)
        matched_values[r_key] = entry

    return {
        "status": "success",
        "img_urls": page_img_urls,
        "matched_count": len(matched_values),
        "values": matched_values,
        "message": f"{len(matched_values)}개소 검침값 추출 완료" if matched_values else "추출된 금냉·금온·금환 수치가 없습니다",
    }


def map_ws_water_stores_to_baek(ws_stores, baek_stores):
    """업무지원앱(apps/ws) 수도계량기 수검침(ws_mt_get) stores JSON을 백 검침 행(row)별 h/i/j 수치로 변환한다."""
    import difflib

    def _norm_ws_name(s, strip_parens=False):
        txt = str(s or '')
        if strip_parens:
            txt = re.sub(r'\([^)]*\)', '', txt)
        return re.sub(r'[^0-9A-Za-z가-힣]', '', txt).lower()

    def _norm_ws_floor(s):
        return re.sub(r'\s+', '', str(s or '')).upper()

    def _to_num(v):
        if v is None or v == '':
            return None
        if isinstance(v, (int, float)):
            return int(round(v))
        cleaned = re.sub(r'[^0-9.\-]', '', str(v))
        if not cleaned or cleaned in ('.', '-', '-.'):
            return None
        try:
            return int(round(float(cleaned)))
        except ValueError:
            return None

    active_stores = [st for st in (baek_stores or []) if not st.get('is_gray')]
    cartier_combined = next(
        (st for st in active_stores if '까르띠에' in _norm_ws_name(st.get('name')) and '합산' in _norm_ws_name(st.get('name'))),
        None,
    )
    cartier_parts = []
    matched_values = {}

    for ws_item in (ws_stores or []):
        if not isinstance(ws_item, dict):
            continue
        rf = _norm_ws_floor(ws_item.get('floor'))
        rn = _norm_ws_name(ws_item.get('name'))
        rn_clean = _norm_ws_name(ws_item.get('name'), strip_parens=True)
        if not rn:
            continue

        row_entry = {}
        for m in (ws_item.get('meters') or []):
            t = str(m.get('t') or '').strip()
            ch = 'h' if '냉' in t else ('i' if '온' in t else ('j' if '환' in t else ''))
            if not ch:
                continue
            v_num = _to_num(m.get('v'))
            p_num = _to_num(m.get('prev'))
            u_num = _to_num(m.get('use'))
            broken = bool(m.get('broken'))
            if v_num is not None and not broken:
                row_entry[ch] = v_num
            elif u_num is not None and u_num >= 0:
                if p_num is not None:
                    row_entry[ch] = p_num + u_num
                else:
                    row_entry[f"{ch}_usage"] = u_num
                    row_entry[f"{ch}_note"] = '고장·사용량 적용' if broken else '사용량 적용'

        if not row_entry:
            continue

        if cartier_combined and (not rf or rf == _norm_ws_floor(cartier_combined.get('floor'))) and rn_clean == '까르띠에':
            cartier_parts.append(row_entry)
            continue

        same_floor = [st for st in active_stores if (not rf or not _norm_ws_floor(st.get('floor')) or _norm_ws_floor(st.get('floor')) == rf)]
        if not same_floor:
            same_floor = active_stores

        target_st = None
        for st in same_floor:
            if _norm_ws_name(st.get('name')) == rn:
                target_st = st
                break
        if target_st is None and rn_clean:
            cands = [st for st in same_floor if _norm_ws_name(st.get('name'), strip_parens=True) == rn_clean]
            if len(cands) == 1:
                target_st = cands[0]
        if target_st is None:
            cands = [st for st in same_floor if _norm_ws_name(st.get('name')) and (_norm_ws_name(st.get('name')) in rn or rn in _norm_ws_name(st.get('name')))]
            if len(cands) == 1:
                target_st = cands[0]
        if target_st is None:
            best_score, best_st = 0.0, None
            for st in same_floor:
                sn = _norm_ws_name(st.get('name'))
                if not sn:
                    continue
                sc = difflib.SequenceMatcher(None, rn, sn).ratio()
                if sc > best_score:
                    best_score, best_st = sc, st
            if best_st is not None and best_score >= 0.68:
                target_st = best_st

        if target_st is not None:
            matched_values[str(target_st['row'])] = row_entry

    if cartier_combined and cartier_parts:
        c_entry = {}
        for ch in ('h', 'i', 'j'):
            vals = [p[ch] for p in cartier_parts if p.get(ch) is not None]
            if vals:
                c_entry[ch] = sum(vals)
        if c_entry:
            matched_values[str(cartier_combined['row'])] = c_entry

    return {
        "status": "success",
        "matched_count": len(matched_values),
        "values": matched_values,
        "message": f"업무지원앱 수도검침 {len(matched_values)}개소 반영 완료",
    }


def _backup_existing_outputs(output_dir, candidate_paths):
    """덮어쓰기 전 기존 결과물 파일이 있으면 output/_backup/타임스탬프 폴더로 백업한다."""
    existing = [p for p in (candidate_paths or []) if p and os.path.isfile(p)]
    if not existing:
        return None, 0
    ts = datetime.now().strftime("%Y%m%d_%H%M%S")
    backup_dir = os.path.join(output_dir, "_backup", ts)
    os.makedirs(backup_dir, exist_ok=True)
    count = 0
    for p in existing:
        try:
            shutil.copy2(p, os.path.join(backup_dir, os.path.basename(p)))
            count += 1
        except OSError:
            pass
    return (backup_dir if count else None), count


def _norm_fnb_token(s, strip_parens=True):
    txt = str(s or '')
    if strip_parens:
        txt = re.sub(r'\([^)]*\)', ' ', txt)
    txt = re.sub(r'[^0-9A-Za-z가-힣]', '', txt)
    return txt.lower()


def match_fnb_store_from_text(filename, raw_text, fnb_stores):
    """파일명과 고지서 본문 텍스트에서 F&B 가스 업소 행을 자동 매칭한다."""
    if not fnb_stores:
        return None
    haystack_raw = f"{filename or ''}\n{raw_text or ''}"
    haystack_norm = _norm_fnb_token(haystack_raw, strip_parens=False)
    fname_norm = _norm_fnb_token(os.path.splitext(filename or '')[0], strip_parens=False)
    if not haystack_norm:
        return None

    alias_map = {
        '직원식당': ['직원식당', '직원식당2'],
        '해남천일관': ['해남천일관', '유한'],
        '스시이세이': ['스시이세이', '세인트메종'],
        '목탄장': ['목탄장', '티엠지'],
        'js가든': ['js가든', '제이에스가든'],
        '더페어링': ['더페어링', '페어링'],
    }

    best = None
    best_score = 0
    for st in fnb_stores:
        name = str(st.get('name') or '')
        idx = str(st.get('idx') or '').strip()
        row = st.get('row')
        base_clean = re.sub(r'\([^)]*\)', '', name).split('-')[0].strip()
        base_norm = _norm_fnb_token(base_clean)
        full_norm = _norm_fnb_token(name)

        tokens = []
        if base_norm and len(base_norm) >= 2:
            tokens.append(base_norm)
        if full_norm and len(full_norm) >= 2 and full_norm != base_norm:
            tokens.append(full_norm)
        for k, alts in alias_map.items():
            if k in base_norm or k in full_norm:
                tokens.extend(_norm_fnb_token(a) for a in alts)

        score = 0
        for tok in dict.fromkeys(tokens):
            if not tok or len(tok) < 2:
                continue
            if tok in fname_norm:
                score = max(score, 100 + len(tok))
            if tok in haystack_norm:
                score = max(score, 80 + len(tok))
        # 파일명이 '1.pdf', '4.pdf'처럼 No 번호로 되어 있는 경우 보조 매칭
        if idx and re.match(rf'^{re.escape(idx)}(?:[^0-9]|$)', os.path.splitext(filename or '')[0].strip()):
            score = max(score, 60)

        if score > best_score:
            best_score = score
            best = {"row": row, "idx": idx, "name": name, "score": score}

    return best if best_score >= 60 else None


def parse_fnb_gas_pdf(pdf_path, img_out_path):
    return parse_fnb_gas_file(pdf_path, img_out_path)


def _fmt_num(val):
    if val is None or val == '':
        return '-'
    try:
        f = float(val)
        if f.is_integer():
            return f"{int(f):,}"
        return f"{f:,.4f}".rstrip('0').rstrip('.')
    except Exception:
        return html_lib.escape(str(val))


def _render_html_shell(title, subtitle, body_html):
    return f"""<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8">
<title>{html_lib.escape(title)}</title>
<style>
  :root {{ --navy:#1E3A5F; --white:#FFFFFF; --text-sub:#5F6B7A; --line:#D8DDE5; --tint:#F1F4F8; --error:#B42318; --radius:2px; }}
  * {{ box-sizing:border-box; margin:0; padding:0; }}
  body {{ font-family:'Noto Sans KR','Malgun Gothic',system-ui,sans-serif; background:var(--white); color:#18202B; font-size:13px; }}
  .hdr {{ background:var(--navy); color:var(--white); padding:12px 20px; display:flex; justify-content:space-between; align-items:center; }}
  .hdr h1 {{ font-size:16px; font-weight:700; }}
  .hdr span {{ font-size:12px; opacity:0.85; }}
  .wrap {{ padding:16px 20px; }}
  .grid-2 {{ display:grid; grid-template-columns:1fr 1fr; gap:16px; align-items:start; }}
  .panel {{ border:1px solid var(--line); border-radius:var(--radius); background:var(--white); }}
  .panel-title {{ background:var(--tint); color:var(--navy); font-weight:700; font-size:13px; padding:8px 12px; border-bottom:1px solid var(--line); }}
  table {{ width:100%; border-collapse:collapse; font-size:12px; }}
  th {{ background:var(--tint); color:var(--navy); font-weight:600; padding:6px 5px; border-bottom:1px solid var(--line); text-align:center; white-space:nowrap; }}
  td {{ padding:5px 6px; border-bottom:1px solid #EDF0F3; text-align:center; }}
  td.left {{ text-align:left; font-weight:500; }}
  td.prev {{ color:#64748B; border-left:1px solid var(--line); border-right:1px solid var(--line); }}
  td.curr {{ background:#E8EEF6; font-weight:600; border-right:1px solid var(--line); }}
  td.usage {{ font-weight:600; color:var(--navy); }}
  .badge {{ display:inline-block; padding:2px 6px; border-radius:var(--radius); font-size:11px; border:1px solid var(--line); background:var(--tint); color:var(--navy); }}
  .badge.err {{ color:var(--error); border-color:var(--error); background:var(--white); }}
  tr.gray {{ background:#E5E7EB; color:var(--text-sub); }}
  @media (max-width:1100px) {{ .grid-2 {{ grid-template-columns:1fr; }} }}
</style>
</head>
<body>
  <div class="hdr">
    <h1>{html_lib.escape(title)}</h1>
    <span>{html_lib.escape(subtitle)}</span>
  </div>
  <div class="wrap">{body_html}</div>
</body>
</html>"""


def _generate_fullscreen_html_snapshots(config, output_dir, target_year, target_month, use_year, use_month, u_in):
    meta = extract_meters_preview(config)
    period_tag = f"{use_year}.{use_month:02d}월"
    subtitle = f"{target_year}년 {target_month:02d}월 청구 ({use_year}년 {use_month:02d}월 사용분)"

    # 1. 전기검침기록 HTML (저장 시 매장명 변경 및 더 페어링 병합 반영)
    elec_ov = {e['row']: e for e in (u_in.get('elec_meter_inputs') or [])}
    elec_items = meta.get('elec') or []
    elec_rows_html = []
    elec_stats = {"total": len(elec_items), "normal": 0, "equal": 0, "lower": 0, "empty": 0, "formula": 0, "usage_sum": 0.0, "lower_stores": []}
    i = 0
    while i < len(elec_items):
        item = elec_items[i]
        r = item['row']
        ov = elec_ov.get(r, {})
        prev_v = ov.get('d_val', item.get('prev_d'))
        type_i = ov.get('i_val', item.get('type_i', ''))
        if item.get('is_multi_meter') and item.get('sub_meters'):
            sub_ov = ov.get('sub_vals') or {}
            cur_v = sum(float(sub_ov.get(sm['col_letter'], sm.get('curr_val') or 0) or 0) for sm in item['sub_meters'])
        else:
            cur_v = ov.get('c_val', item.get('curr_c'))

        # 저장 시 변경되는 매장명 적용
        disp_name = item.get('rename_to') or item.get('name') or ''
        mg_size = item.get('merge_group_size', -1)
        if mg_size and mg_size > 1:
            disp_name = item.get('merge_group_name') or '더 페어링'

        try:
            diff = float(cur_v) - float(prev_v) if (cur_v not in (None, '') and prev_v not in (None, '')) else None
        except Exception:
            diff = None
        if item.get('is_formula') and not item.get('is_multi_meter'):
            st_html = '<span class="badge">수식유지</span>'
            elec_stats["formula"] += 1
        elif diff is None:
            st_html = '<span class="badge">미입력</span>'
            elec_stats["empty"] += 1
        elif diff < 0:
            st_html = '<span class="badge err">전월미만</span>'
            elec_stats["lower"] += 1
            if len(elec_stats["lower_stores"]) < 8:
                elec_stats["lower_stores"].append(disp_name)
        elif diff == 0:
            st_html = '<span class="badge">동일</span>'
            elec_stats["equal"] += 1
        else:
            st_html = '<span class="badge">정상</span>'
            elec_stats["normal"] += 1
            ratio_v = item.get('ratio')
            try:
                mul = float(ratio_v) if ratio_v not in (None, '', '-') else 1.0
            except Exception:
                mul = 1.0
            elec_stats["usage_sum"] += diff * mul

        name_cell = f'<td class="left" rowspan="{mg_size}">{html_lib.escape(disp_name)}</td>' if (mg_size and mg_size > 1) else ('' if mg_size == 0 else f'<td class="left">{html_lib.escape(disp_name)}</td>')
        type_lbl = '수검침' if item.get('is_manual') else '원격'
        no_lbl = html_lib.escape(str(item.get('remote_no') or '-'))
        ref_lbl = '-' if item.get('is_manual') else html_lib.escape(str(type_i or '-'))
        elec_rows_html.append(
            f"<tr><td>{no_lbl}</td><td>{html_lib.escape(str(item.get('floor') or '-'))}</td>"
            f"{name_cell}<td><span class='badge'>{type_lbl}</span></td>"
            f"<td class='prev'>{_fmt_num(prev_v)}</td><td class='curr'>{_fmt_num(cur_v)}</td>"
            f"<td>{html_lib.escape(str(item.get('ratio') or '-'))}</td><td>{st_html}</td>"
            f"<td class='usage'>{_fmt_num(diff)}</td><td>{ref_lbl}</td></tr>"
        )
        i += 1

    mid_e = math.ceil(len(elec_rows_html) / 2)
    while mid_e < len(elec_items) and elec_items[mid_e].get('merge_group_size') == 0:
        mid_e += 1
    e_thead = "<thead><tr><th>NO</th><th>층</th><th>구분 (판넬/매장명)</th><th>구분</th><th>전월지침(D)</th><th>금월지침(C)</th><th>배율</th><th>상태</th><th>사용량</th><th>참고</th></tr></thead>"
    elec_body = (
        '<div class="grid-2">'
        f'<div class="panel"><div class="panel-title">전기검침 (1구역)</div><table>{e_thead}<tbody>{"".join(elec_rows_html[:mid_e])}</tbody></table></div>'
        f'<div class="panel"><div class="panel-title">전기검침 (2구역)</div><table>{e_thead}<tbody>{"".join(elec_rows_html[mid_e:])}</tbody></table></div>'
        '</div>'
    )
    html_elec_path = os.path.join(output_dir, f"전기검침기록_전체화면({period_tag}).html")
    with open(html_elec_path, 'w', encoding='utf-8') as f:
        f.write(_render_html_shell(f"전기검침기록 전체화면 ({period_tag})", subtitle, elec_body))

    # 2. 백 검침 HTML (회색 음영 매장 제외)
    baek_ov = {b['row']: b for b in (u_in.get('baek_meter_inputs') or [])}
    baek_items = meta.get('baek') or []
    baek_rows_html = []
    baek_stats = {"active": 0, "gray": 0, "cold_sum": 0.0, "hot_sum": 0.0, "ret_sum": 0.0}
    for item in baek_items:
        if item.get('is_gray'):
            baek_stats["gray"] += 1
            continue
        baek_stats["active"] += 1
        ov = baek_ov.get(item['row'], {})
        pc = ov.get('prev_c', item.get('prev_c'))
        pd = ov.get('prev_d', item.get('prev_d'))
        pe = ov.get('prev_e', item.get('prev_e'))
        vh = ov.get('h', '')
        vi = ov.get('i', '')
        vj = ov.get('j', '')
        for val_c, prev_val, key in [(vh, pc, 'cold_sum'), (vi, pd, 'hot_sum'), (vj, pe, 'ret_sum')]:
            try:
                if val_c not in (None, '') and prev_val not in (None, ''):
                    baek_stats[key] += max(0.0, float(val_c) - float(prev_val))
            except Exception:
                pass
        baek_rows_html.append(
            f"<tr><td>{html_lib.escape(str(item.get('floor') or '-'))}</td>"
            f"<td class='left'>{html_lib.escape(item.get('name') or '')}</td>"
            f"<td class='prev'>{_fmt_num(pc)}</td><td class='curr'>{_fmt_num(vh)}</td>"
            f"<td class='prev'>{_fmt_num(pd)}</td><td class='curr'>{_fmt_num(vi)}</td>"
            f"<td class='prev'>{_fmt_num(pe)}</td><td class='curr'>{_fmt_num(vj)}</td></tr>"
        )
    mid_b = math.ceil(len(baek_rows_html) / 2)
    b_thead = "<thead><tr><th>층</th><th>매장명</th><th>전월냉수</th><th>금월냉수(H)</th><th>전월온수</th><th>금월온수(I)</th><th>전월환수</th><th>금월환수(J)</th></tr></thead>"
    baek_body = (
        '<div class="grid-2">'
        f'<div class="panel"><div class="panel-title">백 검침 1구역 (일반 매장)</div><table>{b_thead}<tbody>{"".join(baek_rows_html[:mid_b])}</tbody></table></div>'
        f'<div class="panel"><div class="panel-title">백 검침 2구역 (일반 매장)</div><table>{b_thead}<tbody>{"".join(baek_rows_html[mid_b:])}</tbody></table></div>'
        '</div>'
    )
    html_baek_path = os.path.join(output_dir, f"백검침_전체화면({period_tag}).html")
    with open(html_baek_path, 'w', encoding='utf-8') as f:
        f.write(_render_html_shell(f"백 검침 전체화면 ({period_tag})", subtitle, baek_body))

    # 3. F&B 가스 HTML (비고 열 제외)
    fnb_ov = {x['row']: x for x in (u_in.get('fnb_gas_inputs') or [])}
    fnb_items = meta.get('fnb') or []
    fnb_rows_html = []
    fnb_stats = {"count": len(fnb_items), "usage_sum": 0.0, "amount_sum": 0.0, "staff_usage": 0.0, "staff_amount": 0.0}
    for seq_no, item in enumerate(fnb_items, start=1):
        ov = fnb_ov.get(item['row'], {})
        u_val = ov.get('usage', 0) or 0
        a_val = ov.get('amount', 0) or 0
        try:
            fnb_stats["usage_sum"] += float(u_val)
            fnb_stats["amount_sum"] += float(a_val)
            if '직원식당' in (item.get('name') or ''):
                fnb_stats["staff_usage"] = float(u_val)
                fnb_stats["staff_amount"] = float(a_val)
        except Exception:
            pass
        fnb_rows_html.append(
            f"<tr><td>{seq_no}</td>"
            f"<td class='left'>{html_lib.escape(item.get('name') or '')}</td>"
            f"<td class='curr'>{_fmt_num(u_val)}</td>"
            f"<td class='curr'>{_fmt_num(a_val)}</td></tr>"
        )
    f_thead = "<thead><tr><th>No</th><th>업소명</th><th>사용량(㎥)</th><th>사용금액(원)</th></tr></thead>"
    fnb_body = f'<div class="panel" style="max-width:860px; margin:0 auto;"><div class="panel-title">F&B 식당가 가스 사용량</div><table>{f_thead}<tbody>{"".join(fnb_rows_html)}</tbody></table></div>'
    html_fnb_path = os.path.join(output_dir, f"F&B가스_전체화면({period_tag}).html")
    with open(html_fnb_path, 'w', encoding='utf-8') as f:
        f.write(_render_html_shell(f"F&B 가스 전체화면 ({period_tag})", subtitle, fnb_body))

    return {
        "elec": html_elec_path,
        "baek": html_baek_path,
        "fnb": html_fnb_path,
        "analysis": {
            "elec": {**elec_stats, "usage_sum": round(elec_stats["usage_sum"], 1)},
            "baek": {k: (round(v, 1) if isinstance(v, float) else v) for k, v in baek_stats.items()},
            "fnb": {
                "count": fnb_stats["count"],
                "usage_sum": round(fnb_stats["usage_sum"], 3),
                "amount_sum": int(round(fnb_stats["amount_sum"])),
                "staff_usage": round(fnb_stats["staff_usage"], 3),
                "staff_amount": int(round(fnb_stats["staff_amount"])),
            },
        },
    }


def _generate_combined_meter_pdf(html_paths, output_dir, use_year, use_month, custom_pdf_name=None):
    """전기·백검침·F&B 가스 전체화면 HTML 3종을 A4 가로 1권 통합 PDF로 출력한다."""
    import html as html_lib
    ordered_keys = ["elec", "baek", "fnb"]
    existing_paths = [html_paths.get(k) for k in ordered_keys if html_paths.get(k) and os.path.isfile(html_paths.get(k))]
    if not existing_paths:
        return ""

    style_block = ""
    bodies = []
    for p in existing_paths:
        with open(p, "r", encoding="utf-8") as f:
            txt = f.read()
        if not style_block:
            m_st = re.search(r"<style[^>]*>([\s\S]*?)</style>", txt, re.I)
            if m_st:
                style_block = m_st.group(1)
        m_bd = re.search(r"<body[^>]*>([\s\S]*?)</body>", txt, re.I)
        if m_bd:
            bodies.append(f'<div class="pdf-page-section">{m_bd.group(1)}</div>')

    if not bodies:
        return ""

    combined_html = f"""<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="UTF-8">
<title>수광비 검침표 통합 ({use_year}-{use_month:02d})</title>
<style>
{style_block}
@page {{ size: A4 landscape; margin: 8mm; }}
.pdf-page-section {{ page-break-after: always; }}
.pdf-page-section:last-child {{ page-break-after: auto; }}
.no-print {{ display: none !important; }}
</style>
</head>
<body>
{"".join(bodies)}
</body>
</html>"""

    os.makedirs(output_dir, exist_ok=True)
    pdf_name = custom_pdf_name or f"수광비_검침표_통합({use_year}-{use_month:02d}).pdf"
    pdf_path = os.path.join(output_dir, pdf_name)
    tmp_html_path = os.path.join(output_dir, f"_tmp_combined_{use_year}_{use_month:02d}.html")
    with open(tmp_html_path, "w", encoding="utf-8") as f:
        f.write(combined_html)

    try:
        from playwright.sync_api import sync_playwright
        file_url = "file:///" + os.path.abspath(tmp_html_path).replace("\\", "/")
        with sync_playwright() as pw:
            try:
                browser = pw.chromium.launch(channel="msedge", headless=True)
            except Exception:
                browser = pw.chromium.launch(headless=True)
            try:
                page = browser.new_page()
                page.goto(file_url, wait_until="load", timeout=30000)
                page.pdf(
                    path=pdf_path,
                    format="A4",
                    landscape=True,
                    print_background=True,
                    margin={"top": "8mm", "bottom": "8mm", "left": "8mm", "right": "8mm"},
                )
            finally:
                try:
                    browser.close()
                except Exception:
                    pass
    finally:
        if os.path.isfile(tmp_html_path):
            try:
                os.remove(tmp_html_path)
            except OSError:
                pass
    return pdf_path if os.path.isfile(pdf_path) else ""


if __name__ == "__main__":
    print("Automation engine compiled successfully.")
