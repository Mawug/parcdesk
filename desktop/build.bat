@echo off
rem Compile ParcDesk-Assistance.exe avec le compilateur fourni par Windows (.NET Framework 4)
cd /d "%~dp0"
"%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /optimize+ /win32icon:parcdesk.ico /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.Web.Extensions.dll /r:System.Management.dll /out:..\agent\ParcDesk-Assistance.exe ParcDeskAssistance.cs
pause
