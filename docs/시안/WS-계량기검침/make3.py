# 저장 후 목록 화면 시안: python docs/시안/WS-계량기검침/make3.py (숫자는 모두 예시)
import pathlib
from playwright.sync_api import sync_playwright
D = pathlib.Path(__file__).parent
css = ''.join((D.parents[2] / f).read_text(encoding='utf-8') for f in ('apps/ws/src/Styles.html', 'apps/ws/parts/10_style.html'))
css += ('<style>.l3{width:100%;border-collapse:collapse;font-size:13px;table-layout:fixed;background:var(--card,#fff)}.l3 td,.l3 th{border-bottom:1px solid #ddd;padding:9px 4px;text-align:right;overflow-wrap:anywhere}'
        '.l3 .n{text-align:left}.l3 small{display:block;opacity:.6;font-size:11px}.no{color:#d33;font-size:12px}</style>')
NO = '<span class="no">미입력</span>'

def screen(title, inner, btn):
    return (f'<meta charset="utf-8">{css}<header class="top"><div class="top-in"><div class="ttl"><small>계량기 검침 ›</small><b>{title}</b></div></div></header><div class="wrap list">'
            '<div class="mtm"><button class="btn">‹</button><b>2026년 12월 검침</b><button class="btn">›</button></div>' + inner
            + f'<div class="nwbar"><span>저장됨</span><button class="btn">{btn}</button><button class="btn pri">수정</button></div></div>')

E = [('노아스', '12,480'), ('샤넬', '8,215'), ('구찌', ''), ('TWG', '3,902')]
elec = '<div class="card"><table class="l3"><tr><th class="n">매장명</th><th style="width:130px">검침값</th></tr>' + ''.join(f'<tr><td class="n">{n}</td><td><b>{v or NO}</b></td></tr>' for n, v in E) + '</table></div>'

def c(p, v): return f'<td><b>{v or NO}</b><small>전 {p or "-"}</small></td>'
W = [('B3F', '직원식당', ('100', '112'), ('50', '55'), ('0', '0'), True), ('B1F', '노아스', ('107', '119'), ('53', '58'), ('0', '0'), False),
     ('B1F', '알렉산드르 드 파리', ('114', ''), ('56', ''), ('0', ''), False), ('1F', '루이비통(좌)', ('121', '133'), ('59', ''), ('0', '0'), False)]
water = ('<div class="mtz"><button class="btn pri">1구역 (B3F~2F) 2/18</button><button class="btn">2구역 (3F~6F) 0/14</button></div><div class="card"><table class="l3">'
         '<tr><th class="n" style="width:36%">매장명</th><th>냉수</th><th>온수</th><th>환수</th><th style="width:44px">서명</th></tr>'
         + ''.join(f'<tr><td class="n">{n}<small>{f}</small></td>{c(*a)}{c(*b)}{c(*d)}<td>{"✓" if s else "–"}</td></tr>' for f, n, a, b, d, s in W) + '</table></div>')

with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={'width': 390, 'height': 640})
    for name, title, inner, btn in (('시안6_전기_저장후목록', '전기계량기 수검침', elec, '엑셀 받기'), ('시안7_수도_저장후목록', '수도계량기 수검침', water, 'PDF 저장')):
        pg.set_content(screen(title, inner, btn), wait_until='networkidle'); pg.wait_for_timeout(500)
        pg.screenshot(path=str(D / (name + '.png')))
    b.close()
