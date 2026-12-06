@echo off
title Amerigo's Cinema - Server
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js non trovato / not found: https://nodejs.org & pause & exit /b 1)
if not exist bin\ffmpeg.exe (
  echo ffmpeg mancante: lo scarico... / ffmpeg missing: downloading...
  powershell -NoProfile -ExecutionPolicy Bypass -File tools\get-ffmpeg.ps1 || (echo Download di ffmpeg non riuscito / ffmpeg download failed & pause & exit /b 1)
)
if not exist bin\audiocap.exe (
  if exist C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe /nologo /optimize /platform:x64 /out:bin\audiocap.exe tools\audiocap.cs
)
:loop
node server.js
echo Server terminato, riavvio tra 3 secondi... / Server stopped, restarting in 3 s...
timeout /t 3 >nul
goto loop
