# 수도 입력 카드 안 서명칸 시안(소화기 점검의 서명칸 모양): python docs/시안/WS-계량기검침/make4.py (숫자는 모두 예시)
import pathlib
from playwright.sync_api import sync_playwright
D = pathlib.Path(__file__).parent
css = ''.join((D.parents[2] / f).read_text(encoding='utf-8') for f in ('apps/ws/src/Styles.html', 'apps/ws/parts/10_style.html'))
css += ('<style>.lbl{display:block;font-size:var(--size-l);font-weight:600;margin:12px 0 6px}.pad{position:relative;height:150px;border-radius:var(--radius);border:1px solid var(--line);background:var(--white);display:flex;align-items:center;justify-content:center}'
        '.pad.inked{border-color:var(--navy)}.pad i{font-style:normal;font-size:44px;color:#ccc}.pad .clr{position:absolute;right:4px;top:4px;min-height:32px;padding:0 8px;border-radius:var(--radius);border:1px solid var(--line);background:var(--white);font-size:var(--size-s);color:var(--navy)}'
        '.hint{display:block;font-size:var(--size-s);color:var(--text-sub);margin-top:6px}</style>')
SIG = '<svg width="200" height="70" viewBox="0 0 80 22"><path d="M4 16C12 2 18 22 28 10S40 20 48 8s14 12 28 2" fill="none" stroke="#000" stroke-width="1"/></svg>'
def card(f, n, vals, signed):
    cells = ''.join(f'<div class="mtc"><div class="mth"><b>{t}</b></div><div class="whim dfph"><button class="btn dfbt dfcam" style="width:94%;padding:0">카메라</button></div><div class="whbs"><button class="btn">파일</button></div>'
                    f'<small>전월</small><input class="inp mtv" value="{p}" placeholder="전월"><small>금월</small><input class="inp mtv" value="{v}" placeholder="금월"></div>' for t, p, v in vals)
    pad = f'<div class="pad inked">{SIG}<button class="clr">지우기</button></div>' if signed else '<div class="pad"><i>서명</i></div>'
    return (f'<div class="card mts"><div class="mtn" style="align-items:center"><b style="width:36px">{f}</b><input class="inp" value="{n}"></div><div class="mtg w">{cells}</div>'
            f'<button class="btn mtadd">+ 계량기 추가</button><span class="lbl">매장 직원 서명</span>{pad}<small class="hint">칸 안에 손가락으로 서명해 주세요.</small></div>')
html = (f'<meta charset="utf-8">{css}<header class="top"><div class="top-in"><div class="ttl"><small>계량기 검침 ›</small><b>수도계량기 수검침</b></div></div></header><div class="wrap list">'
        + card('B3F', '직원식당', [('냉수', '100', '112'), ('온수', '50', ''), ('환수', '0', '')], False)
        + card('B1F', '노아스', [('냉수', '107', '119'), ('온수', '53', '58'), ('환수', '0', '0')], True) + '</div>')
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(viewport={'width': 390, 'height': 800})
    pg.set_content(html, wait_until='networkidle'); pg.wait_for_timeout(500)
    pg.screenshot(path=str(D / '시안8_수도_카드안서명.png'), full_page=True); b.close()
