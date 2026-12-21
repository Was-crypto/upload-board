@echo off
setlocal
title Upload Board
cd /d "%~dp0"

set "PY="
where python >nul 2>nul && set "PY=python"
if not defined PY (
  where py >nul 2>nul && set "PY=py -3"
)
if not defined PY (
  echo.
  echo Python 3 was not found on this computer.
  echo Install it from https://www.python.org/downloads/
  echo and tick "Add python.exe to PATH" during setup.
  echo.
  pause
  exit /b 1
)

%PY% app.py %*
if errorlevel 1 (
  echo.
  echo Upload Board stopped with an error. Read the message above.
  pause
)
endlocal
