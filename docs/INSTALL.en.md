# Installation guide (English)

This guide takes you from zero to watching your movies on a Samsung TV. Expect 30–45 minutes the first time.

- [1. Requirements](#1-requirements)
- [2. Get the project](#2-get-the-project)
- [3. Start the server on the PC](#3-start-the-server-on-the-pc)
- [4. Add movies and TV shows](#4-add-movies-and-tv-shows)
- [5. Prepare the TV (Developer Mode)](#5-prepare-the-tv-developer-mode)
- [6. Install Tizen Studio](#6-install-tizen-studio)
- [7. Install the app on the TV](#7-install-the-app-on-the-tv)
- [8. Authorize the TV](#8-authorize-the-tv)
- [9. Desktop shortcut](#9-desktop-shortcut)
- [10. Everyday use](#10-everyday-use)
- [11. Updating](#11-updating)
- [12. Troubleshooting](#12-troubleshooting)
- [13. Security](#13-security)

> The app's user interface is in Italian. Menu names below are given in Italian with the English meaning in brackets.

---

## 1. Requirements

| | Minimum | Recommended |
|---|---|---|
| PC | Windows 10/11 64-bit | — |
| Node.js | 18 or newer ([nodejs.org](https://nodejs.org), LTS) | 22 / 24 |
| Graphics | any (re-encoding falls back to the CPU) | NVIDIA GTX 10xx or newer (NVENC, 10-bit HEVC) |
| TV | Samsung Tizen Smart TV (2017 or newer) | — |
| Network | PC and TV on the same network | PC wired, TV on 5 GHz Wi-Fi or Ethernet |

**.NET Framework 4** (built into Windows 10/11) is used to compile the small helper that captures PC audio.

> About TV models: 2017–2022 TVs (Tizen 3–6.5) install with a Tizen developer certificate that the script creates automatically. 2023+ TVs (Tizen 7+) need a Samsung certificate (see [6.3](#63-tizen-7-tvs-only-samsung-certificate)).

## 2. Get the project

- **Without git:** on the GitHub page click **Code → Download ZIP** and extract it, e.g. to `C:\AmerigosCinema`.
- **With git:**
  ```powershell
  git clone https://github.com/meko90/amerigos-cinema.git C:\AmerigosCinema
  ```

Spaces in the project path are fine.

## 3. Start the server on the PC

1. Open the `server` folder and double-click **`start.bat`**.
2. On first start the script:
   - downloads **ffmpeg** (about 100 MB, from gyan.dev) to `server\bin\ffmpeg.exe`;
   - compiles **`audiocap.exe`** (PC audio capture) from `server\tools\audiocap.cs`;
   - creates `server\config.json` with default settings.
3. If Windows asks whether **Node.js** may access the network, allow **private networks**. If your network profile is "Public", add the rule manually from an **elevated** PowerShell:
   ```powershell
   New-NetFirewallRule -DisplayName "Amerigo's Cinema" -Direction Inbound -Protocol TCP -LocalPort 8484 -Action Allow -Profile Any
   ```
4. The server window prints the addresses to use, e.g.:
   ```
   TV / browser:  http://192.168.1.20:8484/app/
   Amministrazione: http://localhost:8484/admin
   ```
   Keep the window open (you can minimize it): closing it stops the server.

## 4. Add movies and TV shows

1. On the PC open **http://localhost:8484/admin**.
2. Under **Librerie** (libraries) click **+ Cartella** (add folder) under *Film* and pick your movies folder; do the same for *Serie TV* (TV shows).
3. Click **Salva e scansiona** (save and scan). The first scan probes every file (a few seconds per 100 files), then fetches plots and posters in the background (about 1 second per title, Wikipedia rate limits).

Recommended layout:

```
Movies\
  Dunkirk (2017)\Dunkirk.2017.2160p.mkv
  Inception (2010).mkv
TV Shows\
  Breaking Bad\Season 01\Breaking.Bad.S01E01.mkv
  Breaking Bad\Season 2\Breaking Bad 2x01.mkv
```

- Episodes (`S01E02`, `1x02`) are detected even inside the movies folder.
- A `poster.jpg`, `folder.jpg` or `fanart.jpg` next to the video is used instead of the downloaded image.
- Optional: a free [TMDB](https://www.themoviedb.org/settings/api) key (*Metadati* field) adds backdrops and ratings. Plots are fetched in Italian by default; change *Lingua dei metadati* (e.g. `en-US`) when using TMDB.

You can already try the app in the PC browser: **http://localhost:8484/app/** (arrow keys, Enter, Esc). It will ask to be authorized first (see [8](#8-authorize-the-tv)).

## 5. Prepare the TV (Developer Mode)

1. Find the **PC's IP address**: in the server window ("TV / browser" line) or with `ipconfig`.
2. On the TV open **Apps** (the apps screen itself, not a specific app).
3. Type **1 2 3 4 5** on the remote (number keys, or the on-screen keypad of the smart remote).
4. In the *Developer mode* dialog set **On**, enter the **PC IP** in *Host PC IP*, press **OK**.
5. **Fully power-cycle the TV** (hold the power button until the logo appears, or unplug it for 30 seconds).
6. Note the TV's **IP** and **Wi-Fi MAC**: *Settings → General → Network → Network Status → IP Settings* (IP) and *Settings → Support → About This TV* (MAC).
7. In the project folder copy **`tv.example.json`** to **`tv.json`** and fill in your values:
   ```json
   {
     "tvIp": "192.168.1.50",
     "tvMac": "AA:BB:CC:DD:EE:FF"
   }
   ```
   `tv.json` stays on your PC only (it is git-ignored).

## 6. Install Tizen Studio

Tizen Studio is only needed to sign and install the app on the TV.

### 6.1 Installation

1. Download the Windows **CLI** installer from [download.tizen.org/sdk/Installer](https://download.tizen.org/sdk/Installer/) (latest version folder, file `web-cli_Tizen_Studio_<version>_windows-64.exe`). It is signed by Samsung Electronics.
2. Run it as administrator and install to **`C:\tizen-studio`** (exact path, no spaces) with data folder **`C:\tizen-studio-data`**. From the command line:
   ```powershell
   Start-Process .\web-cli_Tizen_Studio_6.1_windows-64.exe -ArgumentList '--accept-license','C:\tizen-studio' -Verb RunAs -Wait
   ```
3. Check: `C:\tizen-studio\tools\ide\bin\tizen.bat version` must print `Tizen CLI ...`.

> Tizen 3–6.5 TVs need no extra packages.

### 6.2 If Tizen's Package Manager fails

If your Windows user folder contains spaces (e.g. `C:\Users\John Smith`), Tizen's Package Manager may fail while updating and break the bundled Java. Reinstall with the installer (6.1) and **don't** use the Package Manager: it isn't needed for Tizen < 7 TVs.

### 6.3 Tizen 7+ TVs only: Samsung certificate

1. Install the *Certificate Manager* and *Samsung Certificate Extension* packages (Package Manager, or by extracting the packages from the official repository as described in [AI_REBUILD.md](../AI_REBUILD.md#tizen-quirks)).
2. Connect the TV: `C:\tizen-studio\tools\sdb.exe connect <TV-IP>:26101`.
3. Open Certificate Manager (`certificate-manager.bat` in the project folder), click **+**, choose **Samsung → TV**, profile `StreamBoxSamsung`, create the author certificate by signing in with your Samsung account, then the distributor certificate with **Public** privilege and the TV's DUID (`sdb shell 0 getduid`).
4. Use that profile in step 7: `.\installa-tv.ps1 -Profile StreamBoxSamsung`.

## 7. Install the app on the TV

With the TV on, open PowerShell in the project folder and run:

```powershell
powershell -ExecutionPolicy Bypass -File .\installa-tv.ps1
```

The script:

1. on first use creates a local Tizen author certificate and the `StreamBoxTizen` signing profile (random password stored in `C:\tizen-studio-data\tizen-author`);
2. connects to the TV (`sdb`, port 26101);
3. builds `AmerigosCinema.wgt`, signs and installs it;
4. launches the app.

You'll then find **Amerigo's Cinema** among the TV's apps.

## 8. Authorize the TV

For security, only authorized devices can access your content.

1. On first launch the TV app shows a **4-digit code**; a Windows notification also appears on the PC.
2. On the PC open **http://localhost:8484/admin**, section **Dispositivi collegati** (connected devices).
3. Check the code matches and click **Autorizza** (authorize). The TV opens the home screen right away.

You can **revoke** (*Revoca accesso*) any device at any time from the same section.

## 9. Desktop shortcut

Create an icon that starts the server, tries to wake the TV and opens the app. In PowerShell, from the project folder:

```powershell
$root = (Get-Location).Path
$ws = New-Object -ComObject WScript.Shell
$lnk = $ws.CreateShortcut("$([Environment]::GetFolderPath('Desktop'))\Amerigo's Cinema.lnk")
$lnk.TargetPath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
$lnk.Arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$root\avvia.ps1`""
$lnk.WorkingDirectory = $root
$lnk.IconLocation = "$root\server\public\amerigo.ico,0"
$lnk.Save()
```

The TV is woken with Wake-on-LAN if the model supports it over Wi-Fi; otherwise turn it on with the remote.

## 10. Everyday use

| Key | Browsing | During playback |
|---|---|---|
| Arrows | move | ◀ ▶ back/forward (hold to speed up) |
| OK | open | pause / confirm position |
| ▲ | — | quality (original / light), audio and subtitles |
| ▼ | — | playback strategy (direct / remux / GPU) |
| Back | back | exit (position is saved) |
| ⏯ ⏩ ⏪ ⏭ | — | play/pause, ±30 s, next episode |

- **Continua a guardare** (continue watching): position saved every 10 seconds on both PC and TV.
- **Episodes**: *Prossimo episodio* (next episode) appears on the end credits and starts by itself after 15 seconds (can be disabled in *Impostazioni*).
- **Desktop del PC** (PC desktop): ▲ selects quality and mode: *Fluida* (smooth, default, hardware player, 1–2 s delay) or *Bassa latenza* (low latency, ~0.3 s, for mouse use).
- **Impostazioni** (settings): measured Wi-Fi speed, subtitle size, auto next episode, server.

## 11. Updating

1. Download the new version (or `git pull`) **keeping** `server\config.json`, `server\data\` and `tv.json`.
2. Restart the server (`start.bat` or the desktop icon).
3. With the TV on, run `installa-tv.ps1` again.

## 12. Troubleshooting

| Problem | Fix |
|---|---|
| The TV can't find the server | Is the server running? Firewall (step 3)? Same network? Enter the address manually: *PC-IP:8484*. |
| `sdb connect` fails | Developer Mode on with the correct PC IP? TV power-cycled afterwards? TV fully on (not standby)? |
| Install error **118012** | Certificate problem. On Tizen < 7 TVs use the default `StreamBoxTizen` profile; Tizen 7+ needs the Samsung profile (6.3). |
| Movie stalls / buffers | The video is always sent in original quality. Press ▲ and pick *Leggera* (light version); pick *Originale* to go back. Check the Wi-Fi speed in *Impostazioni*. Everything is logged in `server\data\server.log`. |
| No posters | Wait for metadata download (see the log) or put `poster.jpg` in the movie folder. |
| Desktop doesn't start | NVIDIA GPU? Otherwise set *Encoder: CPU (x264)* in the admin panel. |
| The TV asks for a code again | Access was revoked or server data was deleted: authorize it again (step 8). |

## 13. Security

- Only authorized devices get access; each device key is random and the PC stores only its SHA-256 fingerprint.
- The admin panel only answers requests from the PC itself.
- A Windows notification appears whenever the desktop is streamed.
- Limits: LAN traffic is not encrypted; a program already running on the PC with your permissions can see the server's processes or capture the screen by itself.
