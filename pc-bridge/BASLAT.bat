@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo === SteamLink-Tesla PC Koprusu Guncelleniyor ===
git pull
if not exist node_modules (
  echo === Paketler yukleniyor ===
  call npm install --no-audit --no-fund
)
echo === SteamLink-Tesla Baslatiliyor ===
node bridge.mjs
pause
