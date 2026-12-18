@echo off
cd /d "%~dp0"
node -e "process.exit(Number(process.versions.node.split('.')[0])>=24?0:1)"
if errorlevel 1 (
  echo Instale Node.js 24 LTS ou superior em https://nodejs.org/
  pause
  exit /b 1
)
call npm ci --ignore-scripts --no-audit --no-fund
if errorlevel 1 (
  pause
  exit /b 1
)
node bot.mjs
pause
