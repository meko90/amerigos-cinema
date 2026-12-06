# Crea il pacchetto .wgt dell'app, lo firma e lo installa sulla TV Samsung.
# Requisiti: Tizen Studio (CLI) in C:\tizen-studio, TV in Developer Mode con l'IP di questo PC, tv.json con l'IP della TV.
# Le TV con Tizen < 7 (2017-2022) accettano il certificato di sviluppo Tizen, creato qui in automatico.
# Le TV con Tizen 7 o successivo richiedono un profilo "Samsung" creato con Certificate Manager: passalo con -Profile.
param(
  [string]$TvIp = "",
  [string]$Profile = "StreamBoxTizen",
  [string]$TizenStudio = "C:\tizen-studio"
)
$ErrorActionPreference = "Stop"
if (-not $TvIp) {
  $cfgFile = Join-Path $PSScriptRoot "tv.json"
  if (-not (Test-Path $cfgFile)) { throw "Manca tv.json: copia tv.example.json in tv.json e inserisci l'IP della TV (oppure usa -TvIp)" }
  $TvIp = (Get-Content $cfgFile -Raw | ConvertFrom-Json).tvIp
}
$tizen = Join-Path $TizenStudio "tools\ide\bin\tizen.bat"
$sdb = Join-Path $TizenStudio "tools\sdb.exe"
if (-not (Test-Path $tizen)) { throw "Tizen Studio non trovato in $TizenStudio" }
$dataDir = "C:\tizen-studio-data"   # percorso senza spazi: alcuni strumenti Tizen non li gestiscono
New-Item -ItemType Directory -Force $dataDir | Out-Null

# Primo utilizzo: certificato autore Tizen locale + profilo di firma
Push-Location $dataDir
$profiles = & $tizen security-profiles list 2>&1 | Out-String
if ($profiles -notmatch [regex]::Escape($Profile)) {
  if ($Profile -ne "StreamBoxTizen") { Pop-Location; throw "Profilo '$Profile' non trovato: crealo con Certificate Manager" }
  Write-Host "Creo il certificato di firma '$Profile'..." -ForegroundColor Cyan
  $keyDir = Join-Path $dataDir "tizen-author"
  New-Item -ItemType Directory -Force $keyDir | Out-Null
  $pw = -join ((48..57) + (65..90) + (97..122) | Get-Random -Count 24 | ForEach-Object { [char]$_ })
  Set-Content (Join-Path $keyDir "password.txt") $pw -NoNewline
  & $tizen certificate -a $Profile -n $Profile -p $pw -f author -- $keyDir | Out-Null
  & $tizen security-profiles add -n $Profile -a (Join-Path $keyDir "author.p12") -p $pw | Out-Null
}
Pop-Location

$src = Join-Path $PSScriptRoot "tizen"
$build = Join-Path $dataDir "build\StreamBox"
if (Test-Path $build) { Remove-Item $build -Recurse -Force }
New-Item -ItemType Directory -Force (Split-Path $build) | Out-Null
Copy-Item $src $build -Recurse

Write-Host "Connessione alla TV $TvIp..." -ForegroundColor Cyan
& $sdb connect "${TvIp}:26101"
& $sdb devices

Write-Host "Creazione e firma del pacchetto (profilo '$Profile')..." -ForegroundColor Cyan
Push-Location $dataDir
& $tizen package -t wgt -s $Profile -- $build
$wgt = Get-ChildItem $build -Filter *.wgt | Select-Object -First 1
if (-not $wgt) { Pop-Location; throw "Pacchetto .wgt non creato: controlla il profilo certificato" }
# nome senza spazi né apostrofi, altrimenti l'installazione fallisce
$wgt = Rename-Item $wgt.FullName 'AmerigosCinema.wgt' -PassThru
Copy-Item $wgt.FullName (Join-Path $PSScriptRoot "AmerigosCinema.wgt") -Force

Write-Host "Installazione sulla TV..." -ForegroundColor Cyan
$res = & $tizen install -n $wgt.Name -s "${TvIp}:26101" -- $build 2>&1 | Out-String
Write-Host $res
if ($res -notmatch 'successfully installed') { Pop-Location; throw "Installazione non riuscita (se l'errore è 118012 su una TV con Tizen 7+, serve un profilo Samsung)" }
Write-Host "Avvio dell'app..." -ForegroundColor Cyan
& $tizen run -p StrmBoxTV1.StreamBox -s "${TvIp}:26101"
Pop-Location
Write-Host "Fatto. L'app Amerigo's Cinema si trova tra le App della TV." -ForegroundColor Green
