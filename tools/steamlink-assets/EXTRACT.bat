@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
  echo Node.js bulunamadi.
  pause
  exit /b 1
)
if "%~1"=="" (
  node extract.mjs --out "..\..\web\vendor-steamlink"
) else (
  node extract.mjs --file "%~1" --out "..\..\web\vendor-steamlink"
)
if errorlevel 1 (
  echo Cikarim basarisiz.
  pause
  exit /b 1
)
echo.
echo Klasor: web\vendor-steamlink
echo Bunu Hostinger'da sitenin public kokune vendor-steamlink adiyla yukleyin.
echo Ayrinti: docs\TEMA_YUKLEME.md
pause
