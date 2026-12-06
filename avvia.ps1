# Amerigo's Cinema - avvio con un doppio clic:
# 1) avvia il server sul PC (se non è già acceso)
# 2) prova a svegliare la TV
# 3) apre l'app sulla TV
$ErrorActionPreference = 'SilentlyContinue'
$Host.UI.RawUI.WindowTitle = "Amerigo's Cinema"
$root   = $PSScriptRoot
# IP e MAC della TV: in tv.json (file locale, non pubblicato). Vedi tv.example.json
$cfgFile = Join-Path $root 'tv.json'
if (-not (Test-Path $cfgFile)) { Write-Host "  Manca tv.json: copia tv.example.json in tv.json e inserisci IP e MAC della TV." -ForegroundColor Red; Start-Sleep 8; exit 1 }
$cfg    = Get-Content $cfgFile -Raw | ConvertFrom-Json
$TvIp   = $cfg.tvIp
$TvMac  = $cfg.tvMac
$AppId  = 'StrmBoxTV1.StreamBox'
$Tizen  = 'C:\tizen-studio\tools\ide\bin\tizen.bat'
$Sdb    = 'C:\tizen-studio\tools\sdb.exe'

function Say($msg, $color = 'Gray') { Write-Host "  $msg" -ForegroundColor $color }
function Test-Url($url) { try { (Invoke-WebRequest $url -UseBasicParsing -TimeoutSec 2).StatusCode -eq 200 } catch { $false } }
function Test-Port($ip, $port) { $c = New-Object Net.Sockets.TcpClient; try { $c.ConnectAsync($ip, $port).Wait(1500) } finally { $c.Close() } }

Write-Host ""
Write-Host "  AMERIGO'S CINEMA" -ForegroundColor Red
Write-Host ""

# 1) server
if (Test-Url 'http://127.0.0.1:8484/api/ping') { Say 'Server già acceso.' 'Green' }
else {
  Say 'Avvio del server...'
  Start-Process -FilePath (Join-Path $root 'server\start.bat') -WorkingDirectory (Join-Path $root 'server') -WindowStyle Minimized
  $ok = $false
  for ($i = 0; $i -lt 40 -and -not $ok; $i++) { Start-Sleep -Milliseconds 500; $ok = Test-Url 'http://127.0.0.1:8484/api/ping' }
  if ($ok) { Say 'Server avviato.' 'Green' } else { Say "Il server non risponde: controlla la finestra Amerigo's Cinema - Server." 'Red' }
}

# 2) TV: se è in standby proviamo a svegliarla (Wake-on-LAN)
if (-not (Test-Port $TvIp 8001)) {
  Say 'La TV sembra spenta: provo a svegliarla...'
  $mac = [byte[]]($TvMac -split '[:-]' | ForEach-Object { [Convert]::ToByte($_, 16) })
  $packet = [byte[]](,0xFF * 6) + ($mac * 16)
  $udp = New-Object Net.Sockets.UdpClient
  $udp.EnableBroadcast = $true
  foreach ($target in @('255.255.255.255', ($TvIp -replace '\.\d+$', '.255'), $TvIp)) { 1..3 | ForEach-Object { [void]$udp.Send($packet, $packet.Length, $target, 9) } }
  $udp.Close()
  for ($i = 0; $i -lt 20 -and -not (Test-Port $TvIp 8001); $i++) { Start-Sleep -Seconds 1 }
}

# 3) app sulla TV
if (Test-Port $TvIp 8001) {
  Say 'Apro l''app sulla TV...'
  $launched = $false
  if ((Test-Path $Sdb) -and (Test-Port $TvIp 26101)) {
    & $Sdb connect "${TvIp}:26101" | Out-Null
    Push-Location 'C:\tizen-studio-data'
    $out = & $Tizen run -p $AppId -s "${TvIp}:26101" 2>&1 | Out-String
    Pop-Location
    $launched = $out -match 'successfully launched'
  }
  if (-not $launched) {
    try { Invoke-RestMethod -Method Post -Uri "http://${TvIp}:8001/api/v2/applications/$AppId" -TimeoutSec 5 | Out-Null; $launched = $true } catch { }
  }
  if ($launched) { Say "Fatto! Buona visione." 'Green' } else { Say "Apri tu 'Amerigo's Cinema' dalle app della TV." 'Yellow' }
} else {
  Say "La TV non risponde: accendila e apri 'Amerigo's Cinema' dalle app." 'Yellow'
}
Start-Sleep -Seconds 4
