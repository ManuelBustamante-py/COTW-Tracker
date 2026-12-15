@echo off
setlocal
set "INSTALL_ROOT=%LOCALAPPDATA%\COTW-Tracker-Live-Reader"
set "REPO_DIR=%INSTALL_ROOT%\COTW-Tracker-main"
set "ARCHIVE=%TEMP%\cotw-tracker-main.zip"

if not exist "%REPO_DIR%\tools\live_animals.bat" (
  echo Descargando el lector de COTW Tracker...
  if not exist "%INSTALL_ROOT%" mkdir "%INSTALL_ROOT%"
  powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/ManuelBustamante-py/COTW-Tracker/archive/refs/heads/main.zip' -OutFile '%ARCHIVE%'; Expand-Archive -LiteralPath '%ARCHIVE%' -DestinationPath '%INSTALL_ROOT%' -Force; Remove-Item -LiteralPath '%ARCHIVE%' -Force"
  if errorlevel 1 goto download_failed
)

if not exist "%REPO_DIR%\tools\live_animals.bat" goto download_failed
call "%REPO_DIR%\tools\live_animals.bat" --origin https://cotw-tracker.vercel.app
exit /b %errorlevel%

:download_failed
echo No se pudo descargar el lector. Comprueba tu conexion a internet e intenta otra vez.
pause
exit /b 1
