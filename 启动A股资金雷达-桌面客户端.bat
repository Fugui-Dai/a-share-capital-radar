@echo off
setlocal
cd /d "%~dp0"

if not exist "node_modules\electron\dist\electron.exe" (
  echo [ERROR] Electron is not installed. Run: npm install
  pause
  exit /b 1
)

if not exist ".next\BUILD_ID" (
  echo [INFO] No production build found. Building now, please wait...
  call npm run build
  if errorlevel 1 goto :fail
)

rem Clear ELECTRON_RUN_AS_NODE so the binary starts as a GUI app, not as Node.
set "ELECTRON_RUN_AS_NODE="

echo [INFO] Starting QUANTUM RADAR desktop client...
start "" "node_modules\electron\dist\electron.exe" .
exit /b 0

:fail
echo [ERROR] Build failed. Run "npm run build" manually to see details.
pause
exit /b 1
