@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo Steam Link koprusu Windows oturum acilisina ekleniyor.
powershell -NoProfile -Command ^
  "$node = (Get-Command node -ErrorAction SilentlyContinue).Source; if (-not $node) { Write-Error 'node bulunamadi'; exit 1 }; $startup = [Environment]::GetFolderPath('Startup'); $sc = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $startup 'SteamLink-Tesla.lnk')); $sc.TargetPath = $node; $sc.Arguments = 'bridge.mjs'; $sc.WorkingDirectory = '%CD%'; $sc.WindowStyle = 7; $sc.Description = 'Steam Link Tesla koprusu'; $sc.Save(); Write-Output ('Kisayol: ' + (Join-Path $startup 'SteamLink-Tesla.lnk'))"
if errorlevel 1 (
  echo Otomatik baslat eklenemedi. Node.js kurulu ve PATH icinde olmali.
  pause
  exit /b 1
)
echo Tamam. Oturum acilinca kopru arka planda baslar. Kaldirmak icin Baslangic klasorundeki kisayolu silin.
pause
