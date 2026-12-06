# Scarica ffmpeg (build "essentials" per Windows di gyan.dev, con NVENC, ddagrab, zscale) in server\bin\ffmpeg.exe
# Download ffmpeg (gyan.dev Windows "essentials" build: NVENC, ddagrab, zscale) into server\bin\ffmpeg.exe
$ErrorActionPreference = 'Stop'
$bin = Join-Path (Split-Path $PSScriptRoot) 'bin'
New-Item -ItemType Directory -Force $bin | Out-Null
if (Test-Path (Join-Path $bin 'ffmpeg.exe')) { Write-Host 'ffmpeg.exe already present / già presente.'; exit 0 }
$url = 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip'
$tmp = Join-Path $env:TEMP ('ffmpeg-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force $tmp | Out-Null
Write-Host "Downloading / Scarico $url ..."
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
Invoke-WebRequest $url -OutFile (Join-Path $tmp 'ffmpeg.zip') -UseBasicParsing
Expand-Archive (Join-Path $tmp 'ffmpeg.zip') -DestinationPath $tmp
$exe = Get-ChildItem $tmp -Recurse -Filter ffmpeg.exe | Select-Object -First 1
Copy-Item $exe.FullName (Join-Path $bin 'ffmpeg.exe')
$lic = Get-ChildItem $tmp -Recurse -Filter LICENSE* | Select-Object -First 1
if ($lic) { Copy-Item $lic.FullName (Join-Path $bin 'ffmpeg.LICENSE.txt') }
Remove-Item $tmp -Recurse -Force
Write-Host 'ffmpeg ready / pronto:' (Join-Path $bin 'ffmpeg.exe')
