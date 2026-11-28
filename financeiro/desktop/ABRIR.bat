@echo off
chcp 65001 >nul
title Big Tricot Financeiro
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [X] Node.js nao encontrado. Instale o LTS em https://nodejs.org e tente de novo.
  echo.
  pause
  exit /b 1
)

if not exist "node_modules\electron\package.json" (
  echo Instalando o necessario ^(so na 1a vez, pode demorar uns minutos^)...
  call npm install --no-audit --no-fund
  echo.
)
if not exist "node_modules\electron\dist\electron.exe" (
  node "node_modules\electron\install.js"
)

echo Abrindo o Big Tricot Financeiro...
call npm start
