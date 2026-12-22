#!/bin/sh
# Compile ParcDesk-Assistance.exe (cible .NET Framework 4.x, présent sur Windows 10/11)
# Sous Linux : mono-devel (mcs). Sous Windows : C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe avec les mêmes options.
cd "$(dirname "$0")"
mcs -nologo -target:winexe -sdk:4.5 -optimize+ -codepage:utf8 -win32icon:parcdesk.ico \
  -r:System.Windows.Forms.dll -r:System.Drawing.dll -r:System.Web.Extensions.dll -r:System.Management.dll \
  -out:../agent/ParcDesk-Assistance.exe ParcDeskAssistance.cs
