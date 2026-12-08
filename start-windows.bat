@echo off
cd /d "%~dp0"
node --version >nul 2>&1
if errorlevel 1 (
  echo Node.js 18 veya uzeri kurulu olmali.
  pause
  exit /b 1
)
start "GAU MARINE CLUB" cmd /c "timeout /t 2 >nul & start http://localhost:3000"
node server.js
pause
