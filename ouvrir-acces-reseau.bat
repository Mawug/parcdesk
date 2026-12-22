@echo off
rem ParcDesk - autorise les postes du reseau local a joindre la plateforme (pare-feu Windows)
rem A lancer sur le serveur ParcDesk. Demande les droits administrateur si besoin.
setlocal
set "PORT=3100"
if not "%~1"=="" set "PORT=%~1"

net session >nul 2>&1
if errorlevel 1 (
  echo Droits administrateur necessaires : confirmez dans la fenetre qui s'ouvre.
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -ArgumentList '%PORT%' -Verb RunAs"
  exit /b
)

echo.
echo  ParcDesk - ouverture de l'acces reseau (port TCP %PORT%)
echo  =======================================================
netsh advfirewall firewall delete rule name="ParcDesk" >nul 2>&1
netsh advfirewall firewall add rule name="ParcDesk" description="Plateforme ParcDesk : acces depuis le reseau local uniquement" dir=in action=allow protocol=TCP localport=%PORT% profile=any remoteip=localsubnet >nul
if errorlevel 1 (
  echo  ECHEC : la regle de pare-feu n'a pas pu etre creee.
  pause
  exit /b 1
)
echo  Regle de pare-feu "ParcDesk" creee : port %PORT% ouvert au reseau local seulement
echo  (les adresses hors du reseau local restent bloquees).
echo.
echo  Adresses de ce serveur a utiliser depuis les autres postes :
powershell -NoProfile -Command "Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | ForEach-Object { '    http://' + $_.IPAddress + ':%PORT%   (' + $_.InterfaceAlias + ')' }"
echo.
echo  Profil reseau :
powershell -NoProfile -Command "Get-NetConnectionProfile | ForEach-Object { '    ' + $_.InterfaceAlias + ' : ' + $_.NetworkCategory }"
echo.
echo  Si un antivirus avec son propre pare-feu est installe (ESET, Kaspersky, Bitdefender...),
echo  autorisez aussi le port %PORT% dans sa console.
echo  Verification depuis un autre poste :  Test-NetConnection IP_DU_SERVEUR -Port %PORT%
echo.
pause
