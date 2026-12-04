# 전기 계량기 이름칸(기본 일반/비상 번갈아) 시안: python docs/시안/WS-계량기검침/make5.py (숫자는 모두 예시)
import pathlib
from playwright.sync_api import sync_playwright
D = pathlib.Path(__file__).parent
css = ''.join((D.parents[2] / f).read_text(encoding='utf-8') for f in ('apps/ws/src/Styles.html', 'apps/ws/parts/10_style.html'))
css += '<style>.mth .inp.nm{flex:1;min-width:0;width:100%}.mth .inp.nm::placeholder{color:#9aa3ad}</style>'
def cell(j, typed, v):
    return (f'<div class="mtc"><div class="mth"><input class="inp nm" value="{typed}" placeholder="{"비상" if j % 2 else "일반"}"><button class="btn sm">✕</button></div>'
            f'<div class="whim dfph"><button class="btn dfbt dfcam" style="width:94%;padding:0">카메라</button></div><div class="whbs"><button class="btn">파일</button></div><input class="inp mtv" value="{v}" placeholder="검침값"></div>')
html = (f'<meta charset="utf-8">{css}<header class="top"><div class="top-in"><div class="ttl"><small>계량기 검침 ›</small><b>전기계량기 수검침</b></div></div></header><div class="wrap list">'
        '<div class="card mts"><div class="mtn"><input class="inp" value="예시매장"></div><div class="mtg">'
        + cell(0, '', '12480') + cell(1, '', '3902') + cell(2, '', '') + cell(3, '냉동고', '') + '</div><button class="btn mtadd">+ 계량기 추가</button></div></div>')
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(viewport={'width': 390, 'height': 700})
    pg.set_content(html, wait_until='networkidle'); pg.wait_for_timeout(500)
    pg.screenshot(path=str(D / '시안9_전기_계량기이름.png'), full_page=True); b.close()
