@echo off
setlocal enabledelayedexpansion
chcp 65001 >nul 2>&1
title A-Share Capital Radar (http://localhost:3000)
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
  node -e "console.log('  [Init] node_modules not found, installing dependencies...')"
  call npm.cmd install
  if errorlevel 1 (
    node -e "console.log('\n  [Error] npm install failed. Check network/registry and retry.')"
    pause
    exit /b 1
  )
)

netstat -ano | findstr "LISTENING" | findstr ":3000 " >nul 2>&1
if not errorlevel 1 (
  node -e "console.log('  [Ready] http://localhost:3000 is already running. Opening browser...\n')"
  start "" "http://localhost:3000"
  timeout /t 4 >nul
  exit /b 0
)

if exist ".next\build" (
  node -e "console.log('  [Clean] Removing stale .next build cache to prevent hydration mismatch...')"
  rmdir /s /q ".next" >nul 2>&1
)

node -e "console.log('  [Start] Starting terminal on http://localhost:3000 (browser opens automatically)...\n')"

start "" /b powershell -NoProfile -ExecutionPolicy Bypass -Command "for($i=0; $i -lt 60; $i++){ Start-Sleep -Milliseconds 400; try { $c = New-Object Net.Sockets.TcpClient; $ar = $c.BeginConnect('127.0.0.1', 3000, $null, $null); if($ar.AsyncWaitHandle.WaitOne(200) -and $c.Connected){ $c.Close(); Start-Process 'http://localhost:3000'; break }; $c.Close() } catch {} }"

set "SKIP_DEV_BANNER=1"
call npm.cmd run dev
if errorlevel 1 (
  echo.
  node -e "console.log('  [Stopped] Server exited unexpectedly. Review the log above.')"
  pause
)
