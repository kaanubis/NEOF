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

cd /d "%FORGE_DIR%"

set "PY_BIN="
if exist "%FORGE_DIR%\venv\Scripts\python.exe" set "PY_BIN=%FORGE_DIR%\venv\Scripts\python.exe"
if not defined PY_BIN if exist "%FORGE_DIR%\system\python\python.exe" set "PY_BIN=%FORGE_DIR%\system\python\python.exe"

echo ============================================================
echo  Starting Forge Neo in HEADLESS API mode (NO Gradio)
echo  Folder : %FORGE_DIR%
echo  API    : http://127.0.0.1:%FORGE_PORT%
echo ============================================================

if defined PY_BIN (
    "%PY_BIN%" launch.py --nowebui --api --port %FORGE_PORT% %FORGE_EXTRA_ARGS%
) else (
    set "COMMANDLINE_ARGS=--nowebui --api --port %FORGE_PORT% %FORGE_EXTRA_ARGS%"
    call "%FORGE_DIR%\webui.bat"
)

pause
