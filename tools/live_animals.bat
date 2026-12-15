@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist ".venv-marcador\Scripts\python.exe" (
  echo Preparando Python por primera vez...
  py -3 -m venv .venv-marcador || python -m venv .venv-marcador || (echo Necesitas Python 3 instalado. & pause & exit /b 1)
  ".venv-marcador\Scripts\python.exe" -m pip install -q -r requirements-marcador.txt || (echo No se pudieron instalar los paquetes. & pause & exit /b 1)
)
".venv-marcador\Scripts\python.exe" -c "import numpy" >nul 2>nul || ".venv-marcador\Scripts\python.exe" -m pip install -q numpy || (echo No se pudo instalar NumPy. & pause & exit /b 1)
".venv-marcador\Scripts\python.exe" live_animals.py %*
pause
