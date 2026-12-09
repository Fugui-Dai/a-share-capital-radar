@echo off
setlocal enabledelayedexpansion
chcp 65001 >nul 2>&1
title QUANTUM RADAR v6.0 (http://localhost:3000)
cd /d "%~dp0"

where node >nul 2>&1
if errorlevel 1 (
  if exist "D:\nodejs\node.exe" set "PATH=D:\nodejs;%PATH%"
  if exist "C:\Program Files\nodejs\node.exe" set "PATH=C:\Program Files\nodejs;%PATH%"
)

where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js not found in PATH. Please install Node.js 20+.
  pause
  exit /b 1
)

call node scripts\dev-banner.mjs

if not exist "node_modules" (
  call node scripts\dev-banner.mjs --notice=init
  call npm.cmd install
  if errorlevel 1 (
    call node scripts\dev-banner.mjs --notice=init_err
    pause
    exit /b 1
  )
)

set "PORT_BUSY=0"
for /f "tokens=5" %%a in ('netstat -ano ^| findstr "LISTENING" ^| findstr ":3000 "') do (
  set "PORT_BUSY=1"
)

if "!PORT_BUSY!"=="1" (
  call node scripts\dev-banner.mjs --notice=port_busy
  choice /C RO /N /T 4 /D R
  echo.
  if errorlevel 2 (
    start "" "http://localhost:3000"
    timeout /t 2 >nul
    exit /b 0
  )
  call node scripts\dev-banner.mjs --notice=restart
  for /f "tokens=5" %%a in ('netstat -ano ^| findstr "LISTENING" ^| findstr ":3000 "') do (
    if not "%%a"=="0" (
      taskkill /PID %%a /T /F >nul 2>&1
    )
  )
  timeout /t 1 >nul
)

set "RUN_SCRIPT=start"
call node scripts\dev-banner.mjs --check-mode
if errorlevel 10 set "RUN_SCRIPT=dev"

if "!RUN_SCRIPT!"=="start" (
  call node scripts\dev-banner.mjs --notice=mode_select
  choice /C PD /N /T 3 /D P
  echo.
  if errorlevel 2 set "RUN_SCRIPT=dev"
)

if "!RUN_SCRIPT!"=="start" (
  call node scripts\dev-banner.mjs --notice=start_prod
) else (
  if exist ".next\dev\lock" (
    call node scripts\dev-banner.mjs --notice=clean_lock
    del /f /q ".next\dev\lock" >nul 2>&1
  )
  call node scripts\dev-banner.mjs --notice=start_dev
)

start "" /b powershell -NoProfile -ExecutionPolicy Bypass -Command "for($i=0; $i -lt 90; $i++){ Start-Sleep -Milliseconds 400; try { $c = New-Object Net.Sockets.TcpClient; $ar = $c.BeginConnect('127.0.0.1', 3000, $null, $null); if($ar.AsyncWaitHandle.WaitOne(200) -and $c.Connected){ $c.Close(); Start-Process 'http://localhost:3000'; break }; $c.Close() } catch {} }"

set "SKIP_DEV_BANNER=1"
call npm.cmd run !RUN_SCRIPT!
set "SRV_ERR=%errorlevel%"
echo.
call node scripts\dev-banner.mjs --notice=stopped
echo Exit code: !SRV_ERR!
pause
exit /b !SRV_ERR!
