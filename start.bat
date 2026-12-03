@echo off
rem Windows: double-click to start JARVIS. Close this window to stop it.
cd /d "%~dp0"
where node >nul 2>nul || (echo JARVIS needs Node.js 20 or newer: https://nodejs.org & pause & exit /b 1)
node server.js
pause
