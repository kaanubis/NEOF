@echo off
setlocal
chcp 65001 >nul

set "FORGE_DIR=T:\_ais\FNEO"
set "FORGE_PORT=7861"
set "FORGE_EXTRA_ARGS="

if not exist "%FORGE_DIR%" (
    echo [ERROR] Folder not found: %FORGE_DIR%
    echo Edit FORGE_DIR in this file or config.json.
    pause
    exit /b 1
)

rem Detect layout: standard git clone (launch.py in root) vs portable One-Click package (launch.py in webui\)
set "WEBUI_DIR="
if exist "%FORGE_DIR%\launch.py" set "WEBUI_DIR=%FORGE_DIR%"
if not defined WEBUI_DIR if exist "%FORGE_DIR%\webui\launch.py" set "WEBUI_DIR=%FORGE_DIR%\webui"

if not defined WEBUI_DIR (
    echo [ERROR] launch.py not found in:
    echo   %FORGE_DIR%\launch.py
    echo   %FORGE_DIR%\webui\launch.py
    echo Check your Forge Neo folder structure and update FORGE_DIR.
    pause
    exit /b 1
)

rem Load portable package environment (git, python, DLL paths) if present
if exist "%FORGE_DIR%\environment.bat" (
    call "%FORGE_DIR%\environment.bat"
)
if exist "%FORGE_DIR%\system\git\bin" set "PATH=%FORGE_DIR%\system\git\bin;%PATH%"
if exist "%FORGE_DIR%\system\python\Scripts" set "PATH=%FORGE_DIR%\system\python\Scripts;%PATH%"
if exist "%FORGE_DIR%\system\python" set "PATH=%FORGE_DIR%\system\python;%PATH%"

set "PY_BIN="
if exist "%WEBUI_DIR%\venv\Scripts\python.exe" set "PY_BIN=%WEBUI_DIR%\venv\Scripts\python.exe"
if not defined PY_BIN if exist "%FORGE_DIR%\venv\Scripts\python.exe" set "PY_BIN=%FORGE_DIR%\venv\Scripts\python.exe"
if not defined PY_BIN if exist "%FORGE_DIR%\system\python\python.exe" set "PY_BIN=%FORGE_DIR%\system\python\python.exe"

cd /d "%WEBUI_DIR%"

echo ============================================================
echo  Starting Forge Neo in HEADLESS API mode (NO Gradio)
echo  Root   : %FORGE_DIR%
echo  WebUI  : %WEBUI_DIR%
echo  Python : %PY_BIN%
echo  API    : http://127.0.0.1:%FORGE_PORT%
echo ============================================================

if defined PY_BIN (
    "%PY_BIN%" launch.py --nowebui --api --port %FORGE_PORT% %FORGE_EXTRA_ARGS%
) else (
    set "COMMANDLINE_ARGS=--nowebui --api --port %FORGE_PORT% %FORGE_EXTRA_ARGS%"
    call "%WEBUI_DIR%\webui.bat"
)

pause
