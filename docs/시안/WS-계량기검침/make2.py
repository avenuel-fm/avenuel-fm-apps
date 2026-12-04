# 수도 검침표(2구역 양식)·매장 미리 입력 화면 시안: python docs/시안/WS-계량기검침/make2.py (숫자는 모두 예시)
import pathlib
from playwright.sync_api import sync_playwright
D = pathlib.Path(__file__).parent
css = ''.join((D.parents[2] / f).read_text(encoding='utf-8') for f in ('apps/ws/src/Styles.html', 'apps/ws/parts/10_style.html'))
Z1 = [('B3F', '직원식당'), ('B1F', '노아스'), ('B1F', '알렉산드르 드 파리')] + [('1F', n) for n in ('루이비통(좌)', '루이비통(우)', '구찌', '에르메스', '까르띠에(좌우 합산)', '샤넬', '롤렉스(좌)', '롤렉스(우)', '보테가베네타', '반 클리프', '불가리')] + [('2F', n) for n in ('에거르쿨트르', '루이비통 창고', '구찌', '에르메스 창고')]
Z2 = [('3F', '알렉산드르 드 파리 미용실'), ('4F', '구찌남성'), ('4F', '루이비통맨즈')] + [('6F', n) for n in ('스시이세이', '해남천일관', 'TWG', '한우리', '아그라', '목탄장', '더페어링', 'JS가든', '라콘차', '히츠노야', '키이로')]
SIG = '<svg width="80" height="22" viewBox="0 0 80 22"><path d="M4 16C12 2 18 22 28 10S40 20 48 8s14 12 28 2" fill="none" stroke="#000" stroke-width="1.6"/></svg>'

def page(title, rows, no):
    body = ''
    for i, (f, n) in enumerate(rows):
        v = [100 + i * 7, 112 + i * 7, 50 + i * 3, 55 + i * 3, 0, 0]
        body += f'<tr><td>{f}</td><td class="l">{n}</td>' + ''.join(f'<td class="r{" b" if j % 2 else ""}">{x:,}</td>' for j, x in enumerate(v)) + f'<td>{SIG if i < 3 else ""}</td></tr>'
    return (f'<div class="pg"><h1>수도계량기 검침표</h1><div class="sub"><span>에비뉴엘 잠실점 시설팀 · 2026년 12월</span><span>확인자 홍길동 · {no}/2쪽</span></div><h3>{title}</h3>'
            '<table><tr><th style="width:52px">층</th><th style="width:230px">매장명</th><th>전냉</th><th>금냉</th><th>전온</th><th>금온</th><th>전환</th><th>금환</th><th style="width:130px">매장 서명</th></tr>' + body + '</table></div>')
PAGE_CSS = ('<style>.pg{width:1043px;height:714px;padding:40px;border:1px solid #999;background:#fff;color:#000;font:13px "Noto Sans KR","Malgun Gothic",sans-serif}'
            'h1{margin:0;text-align:center;font-size:22px}.sub{display:flex;justify-content:space-between;margin:6px 0}h3{margin:4px 0 6px;font-size:14px}'
            'table{width:100%;border-collapse:collapse;table-layout:fixed}td,th{border:1px solid #000;height:28px;padding:0 6px;text-align:center}th{background:#eee}.l{text-align:left}.r{text-align:right}.b{font-weight:700}</style>')

def inp(v, ex=''): return f'<input class="inp mtv" value="{v}" placeholder="입력" style="{ex}">'
def card(f, n, i):
    cells = ''.join(f'<div class="mtc"><div class="mth"><b>{t}</b></div><div class="whim dfph"><button class="btn dfbt dfcam" style="width:94%;padding:0">카메라</button></div><div class="whbs"><button class="btn">파일</button></div><small>전월</small>{inp(p)}<small>금월</small>{inp("")}</div>' for t, p in (('냉수', 100 + i * 7), ('온수', 50 + i * 3), ('환수', 0)))
    return (f'<div class="card mts"><div class="mtn" style="align-items:center"><b style="width:36px">{f}</b><input class="inp" value="{n}"></div><div class="mtg w">{cells}</div>'
            '<button class="btn mtadd">+ 계량기 추가</button><div class="mtf"><span>매장 직원 서명 전</span><button class="btn sm">서명 받기</button></div></div>')
screen = ('<header class="top"><div class="top-in"><div class="ttl"><small>계량기 검침 ›</small><b>수도계량기 수검침</b></div></div></header><div class="wrap list">'
          '<div class="mtm"><button class="btn">‹</button><b>2026년 12월 검침</b><button class="btn">›</button></div>'
          '<div style="display:flex;gap:8px;margin-bottom:8px"><button class="btn pri" style="flex:1">1구역 (B3F~2F) 0/18</button><button class="btn" style="flex:1">2구역 (3F~6F) 0/14</button></div>'
          + card(*Z1[0], 0) + card(*Z1[1], 1) + '</div>')

with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={'width': 1143, 'height': 1620})
    pg.set_content(PAGE_CSS + '<body style="margin:8px;background:#fff">' + page('백 검침 1구역 (B3F ~ 2F)', Z1, 1) + '<div style="height:12px"></div>' + page('백 검침 2구역 (3F ~ 6F)', Z2, 2))
    pg.wait_for_timeout(500); pg.screenshot(path=str(D / '시안4_수도검침표_2구역.png'), full_page=True)
    pg = b.new_page(viewport={'width': 390, 'height': 840})
    pg.set_content('<meta charset="utf-8">' + css + screen, wait_until='networkidle'); pg.wait_for_timeout(800)
    pg.screenshot(path=str(D / '시안5_수도입력_매장미리.png')); b.close()
