@echo off
setlocal
chcp 65001 >nul

set "SCRIPT_DIR=%~dp0"
set "FORGE_DIR=T:\_ais\FNEO"

set "PY_BIN="
if exist "%FORGE_DIR%\webui\venv\Scripts\python.exe" set "PY_BIN=%FORGE_DIR%\webui\venv\Scripts\python.exe"
if not defined PY_BIN if exist "%FORGE_DIR%\venv\Scripts\python.exe" set "PY_BIN=%FORGE_DIR%\venv\Scripts\python.exe"
if not defined PY_BIN if exist "%FORGE_DIR%\system\python\python.exe" set "PY_BIN=%FORGE_DIR%\system\python\python.exe"
if not defined PY_BIN set "PY_BIN=python"

cd /d "%SCRIPT_DIR%"
"%PY_BIN%" server.py %*
pause
