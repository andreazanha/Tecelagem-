@echo off
chcp 65001 >nul
title Big Tricot Financeiro - Gerar instalador (.exe)
cd /d "%~dp0"

REM  Protecao contra loop de elevacao (mesma logica do ERP).
if "%~1"=="elevated" goto :run
fsutil dirty query %SystemDrive% >nul 2>nul
if not errorlevel 1 goto :run

echo.
echo  Pra gerar o instalador .exe o Windows precisa de permissao de Administrador.
echo  Vai abrir uma janela pedindo permissao - clique em SIM.
echo.
powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -ArgumentList 'elevated' -Verb RunAs" 2>nul
exit /b 0

:run
echo ==================================================
echo    BIG TRICOT FINANCEIRO - Gerar instalador Windows
echo ==================================================
echo.

fsutil dirty query %SystemDrive% >nul 2>nul
if errorlevel 1 (
  echo [!] Voce nao esta como Administrador ^(clicou NAO na permissao?^).
  echo     Clique com o botao DIREITO neste arquivo e escolha
  echo     "Executar como administrador" pra tentar de novo.
  echo.
  pause
  exit /b 1
)

where node >nul 2>nul
if errorlevel 1 (
  echo [X] Node.js nao encontrado. Instale o LTS em https://nodejs.org e tente de novo.
  echo.
  pause
  exit /b 1
)

echo Na 1a vez pode DEMORAR bastante ^(baixa ferramentas de build^).
echo.

if not exist "node_modules\electron\package.json" (
  echo Instalando dependencias...
  call npm install --no-audit --no-fund
  echo.
)
if not exist "node_modules\electron\dist\electron.exe" (
  node "node_modules\electron\install.js"
)

echo Gerando o instalador... aguarde.
echo.
call npm run dist:win
set "CODE=%errorlevel%"
if not "%CODE%"=="0" goto :falhou

echo.
echo ==================================================
echo  [OK] PRONTO! O instalador esta em:
echo       %cd%\dist
echo  Procure um arquivo tipo:  Big Tricot Financeiro Setup 0.1.0.exe
echo  De 2 cliques nele pra instalar ^(cria atalho na area de trabalho^).
echo ==================================================
echo.
pause
exit /b 0

:falhou
echo.
echo ==================== NAO DEU ====================
echo  [X] Falhou ao gerar o instalador. Codigo: %CODE%
echo.
echo  MAS voce ainda pode usar o programa sem instalador:
echo  abra a pasta:  %cd%\dist\win-unpacked
echo  e de 2 cliques em:  "Big Tricot Financeiro.exe"
echo.
echo  Se quiser que eu resolva, tire um print desta tela e me envie.
echo ==================================================
echo.
pause
exit /b 1
