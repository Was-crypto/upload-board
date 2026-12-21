@echo off
setlocal
title Upload Board (Phone + PC)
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

echo.
echo Starting Upload Board for this PC and your phone...
echo Keep this window open. Look for the "From your phone" address below.
echo On your phone, open the Upload Board app and tap "Find my PC".
echo No app yet? Install UploadBoard-Phone.apk, or type the address in your phone browser.
echo If Windows asks about the firewall, allow it on Private networks.
echo.
%PY% app.py --host 0.0.0.0 %*
if errorlevel 1 (
  echo.
  echo Upload Board stopped with an error. Read the message above.
  pause
)
endlocal