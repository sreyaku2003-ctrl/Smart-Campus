@echo off
title AIVRM Smart CAMPUS Server
cd /d "%~dp0"
echo ==============================================
echo   AIVRM Smart CAMPUS - Report Server
echo ==============================================
echo.
if not exist node_modules (
  echo Installing dependencies (express, cors)...
  npm install
  echo.
)
echo Starting server on port 4000 (Local and LAN enabled)...
echo.
set PORT=4000
node server.js
pause
