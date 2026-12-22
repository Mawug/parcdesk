@echo off
rem ParcDesk - demarrage de la plateforme (fenetre a laisser ouverte)
cd /d "%~dp0"
title ParcDesk - plateforme de gestion du parc informatique
set "PORT=3100"

where node >nul 2>&1
if errorlevel 1 (
  echo Node.js est introuvable. Installez Node.js 22.13 ou plus recent ^(https://nodejs.org^), puis relancez ce fichier.
  pause
  exit /b 1
)
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)"
if errorlevel 1 (
  echo Node.js est trop ancien. Version 22.13 ou plus recente necessaire.
  node -v
  pause
  exit /b 1
)

netsh advfirewall firewall show rule name="ParcDesk" >nul 2>&1
if errorlevel 1 (
  echo.
  echo Le port %PORT% n'est pas encore ouvert dans le pare-feu : les autres postes ne pourront pas joindre la plateforme.
  choice /C ON /M "Ouvrir l'acces au reseau local maintenant (O = oui, N = plus tard)"
  if not errorlevel 2 call "%~dp0ouvrir-acces-reseau.bat" %PORT%
)

start "" /min cmd /c "timeout /t 2 >nul & start http://localhost:%PORT%"
node --no-warnings server.js
pause
