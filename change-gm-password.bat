@echo off
rem Change the Game Master password of the live campaign. Double-click, type the new password twice.
rem For the local dev database instead: change-gm-password.bat --local
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed: get it from https://nodejs.org & pause & exit /b 1)
node scripts\change-gm-password.mjs %*
echo.
pause
