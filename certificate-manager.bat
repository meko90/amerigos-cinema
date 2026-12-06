@echo off
rem Apre il Tizen Certificate Manager (il suo .exe non parte su questo PC)
cd /d C:\tizen-studio\tools\certificate-manager
start "" C:\tizen-studio\jdk\bin\javaw.exe -Xmx512m -jar plugins\org.eclipse.equinox.launcher_1.4.0.v20161219-1356.jar
