# 계량기 검침 화면 시안 그리기: python docs/시안/WS-계량기검침/make.py (앱 코드와 무관)
import pathlib
from playwright.sync_api import sync_playwright
D = pathlib.Path(__file__).parent
css = ''.join((D.parents[2] / f).read_text(encoding='utf-8') for f in ('apps/ws/src/Styles.html', 'apps/ws/parts/10_style.html'))
cam = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>'
fold = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 6h6l2 2h10v11H3z"/></svg>'
small = 'font-size:var(--size-s);color:var(--muted)'

def top(title):
    return f'<header class="top"><div class="top-in"><div class="ttl"><small>계량기 검침 ›</small><b>{title}</b></div><span class="me">홍길동 · 전방</span></div></header>'
month = f'<div style="display:flex;justify-content:space-between;align-items:center;padding:var(--sp-2) 0"><button class="btn">‹</button><b>2026년 12월 검침</b><button class="btn">›</button></div>'
add = '<button class="btn" style="width:100%">+ 매장 추가</button>'
def bar(st, btn):
    return f'<div style="position:absolute;left:0;right:0;bottom:0;display:flex;gap:8px;align-items:center;padding:12px;border-top:1px solid var(--line);background:#fff"><span style="flex:1;font-size:var(--size-s)">{st}</span><button class="btn">{btn}</button><button class="btn pri">저장</button></div>'
def box(name, body, foot=''):
    return (f'<div style="border:1px solid var(--line);margin-bottom:var(--sp-3)"><div style="display:flex;gap:4px;padding:var(--sp-2);background:var(--tint)"><input class="inp" style="flex:1;min-width:0" value="{name}" placeholder="매장명 입력"><button class="btn">✕</button></div>'
            f'<div style="padding:var(--sp-2)">{body}<button class="btn" style="width:100%;margin-top:var(--sp-2)">+ 계량기 추가</button></div>{foot}</div>')
def meter(v, unit='kWh'):
    return f'<span style="display:flex;flex-direction:column;align-items:center;justify-content:center;width:92%;height:80%;border:3px solid #5F6B7A;background:#fff"><b style="font:700 20px monospace;background:#222;color:#fff;padding:2px 6px">{v}</b><small>{unit}</small></span>'

# 전기: 사진 + 검침값
def ecard(no, val=''):
    ph = (f'<div class="whim">{meter(val)}</div><div class="whbs"><button class="btn">{cam} 다시 찍기</button></div>' if val else
          f'<div class="whim dfph"><button class="btn dfbt dfcam">{cam} 카메라</button></div><div class="whbs"><button class="btn">{fold} 파일</button></div>')
    return (f'<div style="min-width:0"><div style="display:flex;justify-content:space-between;{small}"><b>계량기 {no}</b><span>✕</span></div>{ph}'
            f'<div style="display:flex;align-items:center;gap:4px;margin-top:var(--sp-1)"><input class="inp" style="min-width:0;flex:1;text-align:right" value="{val}" placeholder="검침값">kWh</div></div>')
grid = lambda cs: f'<div style="display:grid;grid-template-columns:1fr 1fr;gap:var(--sp-2)">{"".join(cs)}</div>'
s1 = top('전기계량기 수검침') + '<div class="wrap">' + month + box('예시매장 A', grid([ecard(1, '12512'), ecard(2)])) + box('예시매장 B', grid([ecard(1, '3402')])) + add + '</div>' + bar('입력 2/3 · 저장 안 함', '엑셀 받기')

# 수도: 전월 · 금월 · 서명
def wcard(k, prev, now):
    ph = (f'<div class="whim">{meter(now.replace(",",""), "㎥")}</div><div class="whbs"><button class="btn" style="font-size:var(--size-s)">{cam} 다시</button></div>' if now else
          f'<div class="whim dfph"><button class="btn dfbt dfcam" style="width:92%;padding:0;font-size:var(--size-s)">{cam} 카메라</button></div><div class="whbs"><button class="btn">{fold} 파일</button></div>')
    inp = lambda v, ex='': f'<input class="inp" style="min-width:0;width:100%;text-align:right;{ex}" value="{v}" placeholder="입력">'
    return (f'<div style="min-width:0"><div style="display:flex;justify-content:space-between"><b style="font-size:var(--size-m)">{k}</b><span style="{small}">✕</span></div>{ph}'
            f'<div style="{small};margin-top:4px">전월</div>{inp(prev, "background:var(--tint)")}<div style="{small};margin-top:4px">금월</div>{inp(now)}</div>')
def wrows(rows):
    return f'<div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px">{"".join(wcard(*r) for r in rows)}</div>'
def wfoot(signer=None):
    inner = (f'<span style="font-size:var(--size-s)">매장 서명 <b>{signer}</b> ✓</span><button class="btn sm">다시 받기</button>' if signer else
             '<span style="font-size:var(--size-s)">매장 직원 서명 전</span><button class="btn sm">서명 받기</button>')
    return f'<div style="display:flex;justify-content:space-between;align-items:center;padding:var(--sp-2);border-top:1px solid var(--line)">{inner}</div>'
s2 = (top('수도계량기 수검침') + '<div class="wrap">' + month
      + box('예시매장 A', wrows([('냉수', '4,120', '4,188'), ('온수', '771', '790'), ('환수', '512', '')]), wfoot())
      + box('예시매장 B', wrows([('냉수', '1,035', ''), ('온수', '220', ''), ('환수', '140', '')]), wfoot()) + add + '</div>' + bar('입력 3/6 · 저장 안 함', 'PDF 저장'))
s3 = ('<div class="dsheet" style="position:absolute;inset:0;background:#fff"><div class="dh"><div class="fname"><b style="font-size:var(--size-l)">매장 직원 서명</b><small>예시매장 A · 2026년 12월 수도</small></div><button class="back">✕</button></div><div class="db">'
      '<table style="width:100%;text-align:right;margin:12px 0"><tr><th style="text-align:left">구분</th><th>전월</th><th>금월</th></tr><tr><td style="text-align:left">냉수</td><td>4,120</td><td><b>4,188</b></td></tr><tr><td style="text-align:left">온수</td><td>771</td><td><b>790</b></td></tr><tr><td style="text-align:left">환수</td><td>512</td><td><b>524</b></td></tr></table>'
      '<label class="ocbx"><span>매장 직원 이름</span><input class="inp" style="width:100%" placeholder="이름"></label><div style="margin-top:12px;height:220px;border:1px solid var(--navy);display:flex;align-items:center;justify-content:center;color:var(--muted)">여기에 손가락이나 펜으로 서명</div></div>'
      '<div class="df"><button class="btn big" style="flex:1">지우기</button><button class="btn big pri" style="flex:1">서명 완료</button></div></div>')

# 전기 엑셀 모양
xl = ('<style>table{border-collapse:collapse;font:14px sans-serif;margin:8px}td{border:1px solid #bbb;padding:4px 10px;height:20px}.h{background:#eee;text-align:center;color:#555}</style>'
      '<b style="font:600 16px sans-serif;margin:8px;display:block">전기검침_2026-12.xlsx</b><table><tr><td class="h"></td><td class="h" style="width:200px">A</td><td class="h" style="width:120px">B</td></tr>'
      + ''.join(f'<tr><td class="h">{i}</td><td>{a}</td><td style="text-align:right">{b}</td></tr>' for i, (a, b) in enumerate([('<b>매장명</b>', '<b>검침값</b>'), ('예시매장 A', '12512'), ('예시매장 A', '8190'), ('예시매장 B', '3402')], 1)) + '</table>')

# 수도 인쇄·PDF (A4 세로)
def a4():
    body = ''
    for name, rows in (('예시매장 A', [('냉수', '4,120', '4,188'), ('온수', '771', '790'), ('환수', '512', '524')]), ('예시매장 B', [('냉수', '1,035', '1,060'), ('온수', '220', '231'), ('환수', '140', '147')])):
        for i, (k, a, b) in enumerate(rows):
            span = lambda x: f'<td rowspan="3">{x}</td>' if i == 0 else ''
            body += f'<tr>{span(name)}<td>{k}</td><td>{a}</td><td>{b}</td>{span("김매장<br><span style=\'font:italic 20px cursive\'>김매장</span>")}</tr>'
    return ('<div style="width:714px;height:1043px;padding:40px;border:1px solid #999;font:14px sans-serif">'
            '<h2 style="text-align:center">에비뉴엘 잠실점 수도계량기 검침표</h2><p style="display:flex;justify-content:space-between"><span>검침월: 2026년 12월</span><span>확인자: 시설팀 홍길동</span></p>'
            '<style>table{width:100%;border-collapse:collapse;text-align:center}td,th{border:1px solid #000;padding:9px}th{background:#eee}</style>'
            f'<table><tr><th>매장명</th><th>구분</th><th>전월 검침값</th><th>금월 검침값</th><th>매장 확인(서명)</th></tr>{body}</table></div>')

def doc(h):
    return (f'<!doctype html><meta charset="utf-8">{css}<body style="position:relative;height:720px;overflow:hidden">{h}</body>').replace('&', '&amp;').replace('"', '&quot;')
with sync_playwright() as p:
    b = p.chromium.launch()
    def shot(html, w, h, out):
        pg = b.new_page(viewport={'width': w, 'height': h})
        pg.set_content(f'<body style="margin:8px;background:#fff">{html}</body>', wait_until='networkidle'); pg.wait_for_timeout(800)
        pg.screenshot(path=str(D / out)); pg.close()
    frames = ''.join(f'<figure style="margin:0"><figcaption style="font:600 16px sans-serif;padding:6px 0">{t}</figcaption><iframe width="375" height="720" style="border:1px solid #999" srcdoc="{doc(h)}"></iframe></figure>'
                     for t, h in (('1. 전기: 사진 + 검침값', s1), ('2. 수도: 사진·전월·금월·서명', s2), ('3. 수도: 매장 직원 서명', s3)))
    shot(f'<div style="display:flex;gap:16px">{frames}</div>', 1190, 780, '시안1_검침화면.png')
    shot(xl, 440, 220, '시안2_전기엑셀.png')
    shot(a4(), 812, 1145, '시안3_수도인쇄.png')
    b.close()
