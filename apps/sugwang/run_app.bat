@echo off
cd /d "%~dp0"
chcp 65001 > nul
title Avenuel Utility Billing Auto-Input System
where python >nul 2>nul || (echo [ERROR] Python is not installed or not in PATH. & pause & exit /b 1)
python -c "import openpyxl" >nul 2>nul || (echo [ERROR] openpyxl package missing. Run: python -m pip install -r requirements.txt & pause & exit /b 1)
python -c "import fitz" >nul 2>nul || echo [WARN] pymupdf package missing - F^&B gas PDF reading will not work. Run: python -m pip install -r requirements.txt
python -X utf8 -c "print('========================================================\n  \uc5d0\ube44\ub274\uc5d8 \uc2dc\uc124\ud300 \uc218\ub3c4\uad11\uc5f4\ube44 \uc790\ub3d9\uc785\ub825 \uc2dc\uc2a4\ud15c \uc2dc\uc791\n========================================================')"
echo.
python -X utf8 -c "import os; print('작업 폴더:', os.getcwd())"
python -c "import socket, sys; s=socket.socket(); r=s.connect_ex(('127.0.0.1', 8089)); s.close(); sys.exit(0 if r==0 else 1)"
if %errorlevel%==0 (
  python -X utf8 -c "print('1. 이미 웹 서버(8089)가 실행 중입니다. 기존 서버에 연결합니다.')"
) else (
  python -X utf8 -c "print('1. 웹 서버 구동 중...')"
  start /b python server.py > server.log 2>&1
  timeout /t 2 /nobreak > nul
)
python -X utf8 -c "print('2. 브라우저에서 자동화 시스템을 엽니다...')"
start http://127.0.0.1:8089/preview_ui.html
echo.
python -X utf8 -c "print('========================================================\n  \uc2dc\uc2a4\ud15c\uc774 \uc815\uc0c1 \uc2e4\ud589\ub418\uc5c8\uc2b5\ub2c8\ub2e4!\n  \uc791\uc5c5\uc774 \ub05d\ub098\uba74 \uc774 \ucc3d\uc744 \ub2eb\uac70\ub098 \uc544\ubb34 \ud0a4\ub098 \ub204\ub974\uc138\uc694.\n========================================================')"
pause > nul
