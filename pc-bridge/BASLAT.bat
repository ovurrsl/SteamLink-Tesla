@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
  echo Node.js bulunamadi. https://nodejs.org adresinden Node 20 veya uzerini kurun.
  pause
  exit /b 1
)
echo === SteamLink-Tesla guncelleniyor ===
git pull
if errorlevel 1 echo git pull basarisiz. Mevcut dosyalarla devam ediliyor.
if not exist node_modules (
  echo === Paketler yukleniyor ===
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo npm install basarisiz.
    pause
    exit /b 1
  )
)
echo === Kopru basliyor. Durum: http://127.0.0.1:47989/ ===
:loop
node bridge.mjs
echo Kopru kapandi. 3 saniye sonra yeniden baslatilacak. Kapatmak icin bu pencereyi kapatin.
timeout /t 3 /nobreak >nul
goto loop
