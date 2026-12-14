@echo off
rem Marcador del COTW Tracker: la primera vez prepara un entorno de Python con lo necesario.
chcp 65001 >nul
cd /d "%~dp0"
if not exist ".venv-marcador\Scripts\python.exe" (
  echo Preparando el marcador por primera vez...
  py -3 -m venv .venv-marcador || python -m venv .venv-marcador || (echo Necesitas Python 3 instalado. & pause & exit /b 1)
  ".venv-marcador\Scripts\python.exe" -m pip install -q -r requirements-marcador.txt || (echo No se pudieron instalar los paquetes. & pause & exit /b 1)
)
".venv-marcador\Scripts\python.exe" marcador.py %*
pause
