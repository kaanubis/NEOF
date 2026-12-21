@echo off
setlocal
chcp 65001 >nul

set "SCRIPT_DIR=%~dp0"
cd /d "%SCRIPT_DIR%"

echo Starting Forge Neo Headless API in a separate window...
start "Forge Neo Headless API" cmd /k ""%SCRIPT_DIR%start_forge_headless.bat""

timeout /t 2 /nobreak >nul
start "" "http://127.0.0.1:7870"

echo Starting FNEO Studio GUI server...
call "%SCRIPT_DIR%start_gui_only.bat" %*
