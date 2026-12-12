@echo off
setlocal
cd /d "%~dp0"
if exist ".venv\Scripts\python.exe" goto dependencies
py -3 -c "import sys; assert sys.version_info >= (3,11)" >nul 2>nul
if not errorlevel 1 (
  py -3 -m venv .venv
) else (
  python -c "import sys; assert sys.version_info >= (3,11)" >nul 2>nul
  if errorlevel 1 goto missing_python
  python -m venv .venv
)
if errorlevel 1 goto failed
:dependencies
".venv\Scripts\python.exe" -c "import cryptography; assert cryptography.__version__ == '51.0.1'" >nul 2>nul
if not errorlevel 1 goto run
echo First launch: downloading the certificate library. Internet is needed once.
".venv\Scripts\python.exe" -m pip install --only-binary=:all: -r requirements-windows.txt
if errorlevel 1 goto failed
:run
set PYTHONUTF8=1
".venv\Scripts\python.exe" serve.py
if errorlevel 1 goto failed
exit /b 0
:missing_python
echo Install 64-bit Python 3.11 or newer from https://www.python.org/downloads/windows/
echo Enable "Add Python to PATH", then run this file again.
pause
exit /b 1
:failed
echo Pocket Cards could not start. See the error above. No compiler is required.
pause
exit /b 1
