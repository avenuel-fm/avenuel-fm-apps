@echo off
cd /d "%~dp0"
python -m PyInstaller --noconfirm --onefile --noconsole --name "수광비_자동화" --add-data "preview_ui.html;." --hidden-import "openpyxl" --hidden-import "fitz" --hidden-import "PIL" --hidden-import "playwright.sync_api" app_launcher.py
if exist "dist\수광비_자동화.exe" (
  copy /Y "dist\수광비_자동화.exe" ".\수광비_자동화.exe" >nul
  echo BUILD_OK
) else (
  echo BUILD_FAIL
  exit /b 1
)
