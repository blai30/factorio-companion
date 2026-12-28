@echo off
title Factorio Companion
node -e "process.exit(parseInt(process.versions.node) >= 26 ? 0 : 1)" >nul 2>nul
if errorlevel 1 (
  echo Factorio Companion needs Node.js 26 or newer: https://nodejs.org
  pause
  exit /b 1
)
node "%~dp0server\index.js" --open %*
if errorlevel 1 pause
