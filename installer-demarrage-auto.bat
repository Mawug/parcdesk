@echo off
rem ParcDesk - demarrage automatique avec le serveur Windows (service en arriere-plan)
rem A lancer avec un clic droit > "Executer en tant qu'administrateur".
rem La plateforme tourne sous le compte limite "Service reseau" (NETWORK SERVICE), pas sous SYSTEM.
setlocal
cd /d "%~dp0"
set "PORT=3100"

net session >nul 2>&1
if errorlevel 1 (
  echo Lancez ce fichier avec un clic droit, "Executer en tant qu'administrateur".
  pause
  exit /b 1
)
set "NODE="
for /f "delims=" %%i in ('where node 2^>nul') do if not defined NODE set "NODE=%%i"
if not defined NODE (
  echo Node.js est introuvable. Installez Node.js 22.13 ou plus recent, puis relancez ce fichier.
  pause
  exit /b 1
)
echo Node.js : %NODE%

if not exist "%~dp0data" mkdir "%~dp0data"
rem droits minimaux : lecture du programme, ecriture dans data seulement
icacls "%~dp0." /grant "*S-1-5-20:(OI)(CI)RX" >nul
icacls "%~dp0data" /grant "*S-1-5-20:(OI)(CI)M" >nul

schtasks /End /TN "ParcDesk" >nul 2>&1
schtasks /Create /TN "ParcDesk" /TR "\"%NODE%\" --no-warnings \"%~dp0server.js\"" /SC ONSTART /RU "NT AUTHORITY\NETWORK SERVICE" /F
if errorlevel 1 (
  echo Echec de la creation de la tache planifiee.
  pause
  exit /b 1
)

netsh advfirewall firewall delete rule name="ParcDesk" >nul 2>&1
netsh advfirewall firewall add rule name="ParcDesk" description="Plateforme ParcDesk : acces depuis le reseau local uniquement" dir=in action=allow protocol=TCP localport=%PORT% profile=any remoteip=localsubnet >nul

schtasks /Run /TN "ParcDesk" >nul
echo.
echo Tache "ParcDesk" creee et demarree : la plateforme redemarre automatiquement avec le serveur.
echo Port %PORT% ouvert au reseau local dans le pare-feu Windows.
echo Ne lancez plus demarrer.bat en meme temps (le port serait deja utilise).
echo Pour arreter : schtasks /End /TN "ParcDesk"     Pour supprimer : schtasks /Delete /TN "ParcDesk" /F
pause
