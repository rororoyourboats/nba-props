@echo off
cd /d "%~dp0"
git pull --ff-only -q
node daily.js --open
if errorlevel 1 pause
